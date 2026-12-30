/**
 * Posición financiera: el "pantallazo" que los dueños armaban a mano todas las semanas en el Excel,
 * ahora calculado en vivo con lo que hay en el sistema:
 * - cuenta corriente de clientes (de mayor a menor deuda);
 * - saldo de cada banco agrupado por empresa (titular), cajas en pesos y dólares;
 * - eCheqs en custodia y cheques físicos en cartera; cheques rechazados pendientes de cobrar;
 * - saldos con proveedores (cuenta corriente con sus vencimientos y acopios);
 * - préstamos vigentes.
 * También arma los "movimientos de fondos": cada entrada y salida de plata por cuenta (cada banco,
 * efectivo, dólares, cheques y eCheqs), como la planilla de movimientos. Funciones puras.
 */
import { round2 as r2 } from "@/lib/redondeo";
import type { Banco, Cheque, Comprobante, EstadoInicial, Prestamo, RazonSocial, Vencimiento } from "./types";
import { esComprobanteDeuda, saldoCliente } from "./cuentasCorrientes";
import { deudaConProveedor, pendienteRetirar } from "./acopiosProveedor";
import { movimientosDeBanco, resumenBancos, type ResumenBanco } from "./tesoreria";
import { saldoCaja } from "./caja";
import { estadoPrestamo, type EstadoPrestamo } from "./prestamos";


export interface GrupoEmpresa {
  razonSocial?: RazonSocial;
  bancos: ResumenBanco[];
  total: number;
  aDebitar: number;
}

export interface ChequeRechazado {
  cheque: Cheque;
  clienteNombre: string;
  /** Lo que falta cobrar (saldo de la nota de débito; sin nota, el importe del cheque). */
  pendiente: number;
  notaDebito?: Comprobante;
}

export interface SaldoProveedor {
  proveedorId: string;
  nombre: string;
  /** Cuenta corriente: facturas con saldo menos saldos a favor. */
  saldo: number;
  vencido: number;
  /** Facturas con saldo, por vencimiento. */
  facturas: { id: string; numero: string; vencimiento: string; saldo: number }[];
  /** Acopios con el proveedor: lo que le debemos y lo que nos falta retirar (en pesos). */
  /** Parte del saldo que viene de acopios en cuenta corriente (ya está incluida en `saldo`). */
  acopioDeuda: number;
  acopioARetirar: number;
}

export interface PosicionFinanciera {
  empresas: GrupoEmpresa[];
  totalBancos: number;
  aDebitar: number;
  cajasPesos: number;
  cajasDolares: number;
  echeqCustodia: { total: number; cheques: Cheque[] };
  chequesFisicos: { total: number; cheques: Cheque[] };
  rechazados: { total: number; lista: ChequeRechazado[] };
  clientes: { clienteId: string; nombre: string; saldo: number }[];
  totalClientes: number;
  proveedores: SaldoProveedor[];
  totalProveedores: number;
  /** Cheques depositados que todavía no se acreditaron. */
  aAcreditar: number;
  prestamos: { prestamo: Prestamo; estado: EstadoPrestamo }[];
  totalPrestamos: number;
  /** Disponible en pesos: bancos − a debitar + a acreditar + cajas en pesos + cheques en cartera. */
  disponible: number;
}

type Datos = Pick<EstadoInicial, "cobranzas" | "pagosProveedores" | "cheques" | "movimientosBanco" | "clientes" | "proveedores" | "comprobantes" | "cajas" | "movimientosCaja" | "acopiosProveedor" | "ordenesCompra"> & {
  bancos: Banco[];
  razonesSociales: RazonSocial[];
  prestamos?: Prestamo[];
  vencimientos?: Vencimiento[];
};

export function posicionFinanciera(db: Datos, hoy: string = new Date().toISOString()): PosicionFinanciera {
  const movs = movimientosDeBanco(db, undefined, hoy);
  const bancos = db.bancos.filter((b) => b.activo || movs.some((m) => m.bancoId === b.id && !m.aDebitar)).sort((a, b) => a.orden - b.orden);
  const resumen = resumenBancos(bancos, movs);
  const razones = [...db.razonesSociales].sort((a, b) => a.orden - b.orden);
  const grupos: GrupoEmpresa[] = [...razones.map((r) => ({ razonSocial: r as RazonSocial | undefined })), { razonSocial: undefined }]
    .map((g) => {
      const bs = resumen.filter((r) => (r.banco.razonSocialId ?? undefined) === g.razonSocial?.id || (!g.razonSocial && r.banco.razonSocialId && !razones.some((x) => x.id === r.banco.razonSocialId)));
      return { razonSocial: g.razonSocial, bancos: bs, total: r2(bs.reduce((a, r) => a + r.saldo, 0)), aDebitar: r2(bs.reduce((a, r) => a + r.aDebitar, 0)) };
    })
    .filter((g) => g.bancos.length > 0);

  const cajas = db.cajas.filter((c) => c.activa);
  const cajasPesos = r2(cajas.reduce((a, c) => a + saldoCaja(c.id, "ARS", db.movimientosCaja), 0));
  const cajasDolares = r2(cajas.reduce((a, c) => a + saldoCaja(c.id, "USD", db.movimientosCaja), 0));
  const cartera = db.cheques.filter((c) => c.estado === "EN_CARTERA").sort((a, b) => a.fechaCobro.localeCompare(b.fechaCobro));
  const echeqs = cartera.filter((c) => c.tipo === "ECHEQ");
  const fisicos = cartera.filter((c) => c.tipo !== "ECHEQ");
  const cliente = (id: string) => db.clientes.find((c) => c.id === id);

  const rechazados: ChequeRechazado[] = db.cheques
    .filter((c) => c.estado === "RECHAZADO")
    .map((c) => {
      const nd = c.notaDebitoId ? db.comprobantes.find((x) => x.id === c.notaDebitoId) : undefined;
      return { cheque: c, clienteNombre: cliente(c.clienteId)?.razonSocial ?? "", pendiente: r2(nd ? (nd.estado === "ANULADO" ? 0 : nd.saldoPendiente) : c.importe), notaDebito: nd };
    })
    .filter((r) => r.pendiente > 0.009)
    .sort((a, b) => (b.cheque.fechaRechazo ?? b.cheque.fechaCobro).localeCompare(a.cheque.fechaRechazo ?? a.cheque.fechaCobro));

  const clientes = db.clientes
    .map((c) => ({ clienteId: c.id, nombre: c.razonSocial, saldo: r2(saldoCliente(c.id, db.comprobantes)) }))
    .filter((c) => c.saldo > 0.009)
    .sort((a, b) => b.saldo - a.saldo);

  const proveedores: SaldoProveedor[] = db.proveedores
    .map((p) => {
      const comps = db.comprobantes.filter((c) => c.proveedorId === p.id && c.estado !== "ANULADO");
      const facturas = comps
        .filter((c) => esComprobanteDeuda(c) && c.saldoPendiente > 0.009)
        .map((c) => ({ id: c.id, numero: c.numero, vencimiento: c.vencimiento ?? c.fecha, saldo: r2(c.saldoPendiente) }))
        .sort((a, b) => a.vencimiento.localeCompare(b.vencimiento));
      const acps = db.acopiosProveedor.filter((a) => a.proveedorId === p.id && a.estado !== "CANCELADO");
      return {
        proveedorId: p.id,
        nombre: p.razonSocial,
        saldo: r2(comps.reduce((a, c) => a + c.saldoPendiente, 0)),
        vencido: r2(facturas.filter((f) => f.vencimiento < hoy).reduce((a, f) => a + f.saldo, 0)),
        facturas,
        acopioDeuda: r2(acps.reduce((a, x) => a + deudaConProveedor(x), 0)),
        acopioARetirar: r2(acps.reduce((a, x) => a + pendienteRetirar(x, db.ordenesCompra).pesos, 0)),
      };
    })
    .filter((p) => Math.abs(p.saldo) > 0.009 || p.acopioDeuda > 0.009 || p.acopioARetirar > 0.009)
    .sort((a, b) => b.saldo - a.saldo);

  const prestamos = (db.prestamos ?? []).filter((p) => !p.anulado).map((p) => ({ prestamo: p, estado: estadoPrestamo(p, hoy) })).filter((p) => p.estado.estado === "VIGENTE");

  const totalBancos = r2(resumen.reduce((a, r) => a + r.saldo, 0));
  const aDebitar = r2(resumen.reduce((a, r) => a + r.aDebitar, 0));
  const aAcreditar = r2(resumen.reduce((a, r) => a + r.aAcreditar, 0));
  const total = (cs: Cheque[]) => r2(cs.reduce((a, c) => a + c.importe, 0));
  return {
    empresas: grupos,
    totalBancos,
    aDebitar,
    aAcreditar,
    cajasPesos,
    cajasDolares,
    echeqCustodia: { total: total(echeqs), cheques: echeqs },
    chequesFisicos: { total: total(fisicos), cheques: fisicos },
    rechazados: { total: r2(rechazados.reduce((a, r) => a + r.pendiente, 0)), lista: rechazados },
    clientes,
    totalClientes: r2(clientes.reduce((a, c) => a + c.saldo, 0)),
    proveedores,
    totalProveedores: r2(proveedores.reduce((a, p) => a + Math.max(0, p.saldo), 0)),
    prestamos,
    totalPrestamos: r2(prestamos.reduce((a, p) => a + p.estado.saldoCuotas, 0)),
    disponible: r2(totalBancos - aDebitar + aAcreditar + cajasPesos + total(cartera)),
  };
}

// ───────────────────────── Movimientos de fondos ─────────────────────────

/** Cuenta de la planilla de movimientos: un banco, o efectivo / dólares / cheques / eCheqs. */
export type CuentaFondos = string;
export const CUENTA_EFECTIVO = "EFECTIVO";
export const CUENTA_USD = "USD";
export const CUENTA_CHEQUES = "CHEQUES";
export const CUENTA_ECHEQ = "ECHEQ";

export interface MovFondos {
  clave: string;
  fecha: string;
  concepto: string;
  cuenta: CuentaFondos;
  signo: 1 | -1;
  /** En pesos, salvo la cuenta USD (en dólares). */
  importe: number;
  razonSocialId?: string;
  href?: string;
}

/**
 * Cada entrada y salida de plata, por cuenta. Bancos: cobros, pagos, cheques depositados, cuotas
 * debitadas y movimientos manuales. Efectivo y dólares: los movimientos de las cajas. Cheques y
 * eCheqs de terceros: entran con el recibo y salen al endosarlos, depositarlos o si se rechazan.
 */
export function movimientosDeFondos(db: Pick<EstadoInicial, "cobranzas" | "pagosProveedores" | "cheques" | "movimientosBanco" | "clientes" | "proveedores" | "movimientosCaja"> & { prestamos?: Prestamo[] }, hoy: string = new Date().toISOString()): MovFondos[] {
  const out: MovFondos[] = [];
  for (const m of movimientosDeBanco(db, undefined, hoy)) {
    if (m.aDebitar) continue;
    const href = m.origen === "RECIBO" ? `/ventas/recibos?id=${m.referenciaId}` : m.origen === "ORDEN_PAGO" ? `/compras/ordenes-pago?id=${m.referenciaId}` : m.origen === "PRESTAMO" ? `/tesoreria/prestamos?id=${m.referenciaId}` : m.origen === "VENCIMIENTO" ? `/tesoreria/vencimientos?id=${m.referenciaId}` : `/tesoreria/movimientos?banco=${m.bancoId}`;
    out.push({ clave: m.clave, fecha: m.fecha, concepto: m.concepto, cuenta: m.bancoId, signo: m.signo, importe: m.importe, razonSocialId: m.razonSocialId, href });
  }
  for (const m of db.movimientosCaja) {
    if (m.anulado) continue;
    const href = m.referenciaTipo === "RECIBO" ? `/ventas/recibos?id=${m.referenciaId}` : m.referenciaTipo === "ORDEN_PAGO" ? `/compras/ordenes-pago?id=${m.referenciaId}` : "/caja";
    out.push({ clave: `CJ:${m.id}`, fecha: m.fecha, concepto: m.concepto, cuenta: m.moneda === "USD" ? CUENTA_USD : CUENTA_EFECTIVO, signo: m.signo, importe: r2(m.importe), href });
  }
  const cliente = (id: string) => db.clientes.find((c) => c.id === id)?.razonSocial ?? "";
  for (const ch of db.cheques) {
    const rc = db.cobranzas.find((c) => c.id === ch.cobranzaId);
    const cuenta = ch.tipo === "ECHEQ" ? CUENTA_ECHEQ : CUENTA_CHEQUES;
    const nombre = `${ch.tipo === "ECHEQ" ? "eCheq" : "Cheque"} ${ch.banco} Nº ${ch.numero}`;
    if (rc && !rc.anulado) out.push({ clave: `CHE:${ch.id}`, fecha: rc.fecha, concepto: `${nombre} · ${cliente(ch.clienteId)}`, cuenta, signo: 1, importe: r2(ch.importe), razonSocialId: rc.razonSocialId, href: `/ventas/recibos?id=${rc.id}` });
    let salida: string | undefined;
    let destino = "";
    if (ch.estado === "ENTREGADO" && ch.pagoProveedorId) {
      const op = db.pagosProveedores.find((p) => p.id === ch.pagoProveedorId);
      if (op && !op.anulado) {
        salida = op.fecha;
        destino = `Endosado a ${db.proveedores.find((p) => p.id === op.proveedorId)?.razonSocial ?? ""}`;
      }
    } else if (ch.estado === "DEPOSITADO") {
      const dep = db.movimientosBanco.find((m) => m.referenciaTipo === "CHEQUE" && m.referenciaId === ch.id && !m.anulado);
      salida = dep?.fecha ?? ch.fechaCobro;
      destino = "Depositado";
    } else if (ch.estado === "RECHAZADO") {
      salida = ch.fechaRechazo ?? ch.fechaCobro;
      destino = "Rechazado";
    }
    if (salida && rc && !rc.anulado) out.push({ clave: `CHS:${ch.id}`, fecha: salida, concepto: `${nombre} · ${destino}`, cuenta, signo: -1, importe: r2(ch.importe), href: ch.pagoProveedorId ? `/compras/ordenes-pago?id=${ch.pagoProveedorId}` : "/cuentas-corrientes/cheques" });
  }
  return out.sort((a, b) => b.fecha.localeCompare(a.fecha) || a.clave.localeCompare(b.clave));
}

/** Saldo de cada cuenta con los movimientos hasta una fecha (para la fila de saldos). */
export function saldosPorCuenta(movs: MovFondos[], hasta?: string): Map<CuentaFondos, number> {
  const m = new Map<CuentaFondos, number>();
  for (const x of movs) if (!hasta || x.fecha <= hasta) m.set(x.cuenta, r2((m.get(x.cuenta) ?? 0) + x.signo * x.importe));
  return m;
}
