/**
 * Tesorería: bancos (y billeteras) y cajas en un solo lugar. Funciones puras.
 *
 * Los movimientos de un banco salen de tres lados:
 * - los medios de recibos (entra) y órdenes de pago (sale) que tienen ese banco elegido;
 * - los cheques de terceros depositados en ese banco;
 * - los movimientos cargados a mano (gastos e impuestos bancarios, depósitos de efectivo,
 *   extracciones, transferencias entre bancos y lo registrado desde la conciliación).
 * Cada movimiento sabe de qué documento viene, para ir a la venta o compra que lo originó.
 */
import type { Banco, Caja, Cheque, Cobranza, EstadoInicial, MovimientoBanco, MovimientoCaja, PagoProveedor, Prestamo } from "./types";
import { saldoCaja } from "./caja";

const r2 = (n: number) => Math.round(n * 100) / 100;

export type OrigenMovBanco = "RECIBO" | "ORDEN_PAGO" | "CHEQUE" | "MANUAL" | "CONCILIACION" | "PRESTAMO" | "VENCIMIENTO";

export interface MovBanco {
  /** Clave estable: `${origen}:${id}:${n}` (la usa la conciliación). */
  clave: string;
  bancoId: string;
  fecha: string;
  /** 1 entra, -1 sale. */
  signo: 1 | -1;
  importe: number;
  concepto: string;
  origen: OrigenMovBanco;
  /** Documento que lo originó (recibo, orden de pago, cheque o movimiento manual). */
  referenciaId: string;
  razonSocialId?: string;
  categoria?: string;
  /** Movimiento manual (se puede anular desde Tesorería). */
  manualId?: string;
  /** Cheque propio / eCheq que todavía no se debitó (fecha de cobro futura). */
  aDebitar?: boolean;
  /** Fecha futura (ej. cheque depositado que se acredita más adelante): todavía no está en el saldo. */
  futuro?: boolean;
}

/** Día en Argentina (UTC−3) de una fecha ISO. */
const diaAR = (iso: string) => new Date(Date.parse(iso) - 3 * 3_600_000).toISOString().slice(0, 10);

type Datos = Pick<EstadoInicial, "cobranzas" | "pagosProveedores" | "cheques" | "movimientosBanco" | "clientes" | "proveedores"> & { prestamos?: Prestamo[] };

/** Todos los movimientos de bancos (o de uno), sin los anulados, en orden cronológico. */
export function movimientosDeBanco(db: Datos, bancoId?: string, hoy: string = new Date().toISOString()): MovBanco[] {
  const out: MovBanco[] = [];
  const cliente = (id: string) => db.clientes.find((c) => c.id === id)?.razonSocial ?? "";
  const prov = (id: string) => db.proveedores.find((p) => p.id === id)?.razonSocial ?? "";
  for (const c of db.cobranzas as Cobranza[]) {
    if (c.anulado) continue;
    c.medios.forEach((m, i) => {
      if (!m.bancoId || (bancoId && m.bancoId !== bancoId) || m.medio === "EFECTIVO" || m.medio === "CHEQUE" || m.medio === "ECHEQ" || m.medio === "COMISION") return;
      out.push({ clave: `RECIBO:${c.id}:${i}`, bancoId: m.bancoId, fecha: c.fecha, signo: 1, importe: r2(m.importe), concepto: `Cobro ${c.numero} · ${cliente(c.clienteId)}${m.referencia ? ` · ${m.referencia}` : ""}`, origen: "RECIBO", referenciaId: c.id, razonSocialId: m.razonSocialId ?? c.razonSocialId });
    });
  }
  for (const p of db.pagosProveedores as PagoProveedor[]) {
    if (p.anulado) continue;
    p.medios.forEach((m, i) => {
      if (!m.bancoId || (bancoId && m.bancoId !== bancoId) || m.chequeId || m.medio === "EFECTIVO") return;
      // Cheque / eCheq propio: sale del banco el día que se cobra.
      const propio = m.medio === "CHEQUE" || m.medio === "ECHEQ";
      const fecha = propio && m.fechaCobro ? m.fechaCobro : p.fecha;
      out.push({
        clave: `ORDEN_PAGO:${p.id}:${i}`,
        bancoId: m.bancoId,
        fecha,
        signo: -1,
        importe: r2(m.importe),
        concepto: `Pago ${p.numero} · ${prov(p.proveedorId)}${propio ? ` · ${m.medio === "ECHEQ" ? "eCheq" : "cheque"} ${m.numeroCheque ?? ""}`.trimEnd() : m.referencia ? ` · ${m.referencia}` : ""}`,
        origen: "ORDEN_PAGO",
        referenciaId: p.id,
        razonSocialId: m.razonSocialId ?? p.razonSocialId,
        aDebitar: propio && fecha > hoy,
      });
    });
  }
  for (const m of db.movimientosBanco as MovimientoBanco[]) {
    if (m.anulado || (bancoId && m.bancoId !== bancoId)) continue;
    const origen: OrigenMovBanco = m.referenciaTipo === "CONCILIACION" || m.referenciaTipo === "CHEQUE" || m.referenciaTipo === "PRESTAMO" || m.referenciaTipo === "VENCIMIENTO" ? m.referenciaTipo : "MANUAL";
    out.push({ clave: `${origen}:${m.id}:0`, bancoId: m.bancoId, fecha: m.fecha, signo: m.signo, importe: r2(m.importe), concepto: m.concepto, origen, referenciaId: m.referenciaId ?? m.id, razonSocialId: m.razonSocialId, categoria: m.categoria, manualId: m.id });
  }
  // Cuotas de préstamos: el banco las debita solo el día del vencimiento. Las que vienen no se
  // restan como "a debitar" (serían todo el préstamo): están en el calendario y en la proyección.
  for (const p of db.prestamos ?? []) {
    if (p.anulado || (bancoId && p.bancoId !== bancoId)) continue;
    for (const c of p.cuotas) {
      if (c.cancelada || c.vencimiento > hoy) continue;
      out.push({ clave: `PRESTAMO:${p.id}:${c.numero}`, bancoId: p.bancoId, fecha: c.vencimiento, signo: -1, importe: r2(c.importe), concepto: `Cuota ${c.numero}/${p.cuotas.length} · ${p.descripcion}`, origen: "PRESTAMO", referenciaId: p.id, razonSocialId: p.razonSocialId, categoria: "Préstamos" });
    }
  }
  const diaHoy = diaAR(hoy);
  for (const m of out) if (!m.aDebitar && diaAR(m.fecha) > diaHoy) m.futuro = true;
  return out.sort((a, b) => a.fecha.localeCompare(b.fecha) || a.clave.localeCompare(b.clave));
}

/** ¿El movimiento cuenta para el saldo? (después del saldo inicial y ya debitado o acreditado). */
function cuenta(b: Pick<Banco, "saldoInicialFecha">, m: MovBanco, hasta?: string) {
  if (m.aDebitar || m.futuro) return false;
  if (b.saldoInicialFecha && m.fecha < b.saldoInicialFecha) return false;
  return !hasta || m.fecha <= hasta;
}

/** Saldo de un banco: saldo inicial + lo que entró − lo que salió (hasta una fecha, opcional). */
export function saldoBanco(b: Banco, movs: MovBanco[], hasta?: string): number {
  return r2(movs.filter((m) => m.bancoId === b.id && cuenta(b, m, hasta)).reduce((a, m) => a + m.signo * m.importe, b.saldoInicial || 0));
}

/** Movimientos de un banco con el saldo corrido (los anteriores al saldo inicial no suman). */
export function movimientosConSaldoBanco(b: Banco, movs: MovBanco[]): (MovBanco & { saldo: number | null })[] {
  let s = b.saldoInicial || 0;
  return movs
    .filter((m) => m.bancoId === b.id)
    .map((m) => {
      if (!cuenta(b, m)) return { ...m, saldo: null };
      s = r2(s + m.signo * m.importe);
      return { ...m, saldo: s };
    });
}

export interface ResumenBanco {
  banco: Banco;
  saldo: number;
  /** Cheques y eCheqs propios emitidos que todavía no se debitaron. */
  aDebitar: number;
  /** Con fecha futura, sobre todo cheques depositados que todavía no se acreditaron (neto). */
  aAcreditar: number;
  /** Saldo esperado = saldo − lo que se va a debitar + lo que se va a acreditar. */
  esperado: number;
  ingresosPeriodo: number;
  egresosPeriodo: number;
}

export function resumenBancos(bancos: Banco[], movs: MovBanco[], desde?: string, hasta?: string): ResumenBanco[] {
  return bancos.map((b) => {
    const propios = movs.filter((m) => m.bancoId === b.id);
    const aDebitar = r2(propios.filter((m) => m.aDebitar).reduce((a, m) => a + m.importe, 0));
    const aAcreditar = r2(propios.filter((m) => m.futuro).reduce((a, m) => a + m.signo * m.importe, 0));
    const saldo = saldoBanco(b, movs);
    const enPeriodo = propios.filter((m) => !m.aDebitar && !m.futuro && (!desde || m.fecha >= desde) && (!hasta || m.fecha <= hasta));
    return {
      banco: b,
      saldo,
      aDebitar,
      aAcreditar,
      esperado: r2(saldo - aDebitar + aAcreditar),
      ingresosPeriodo: r2(enPeriodo.filter((m) => m.signo === 1).reduce((a, m) => a + m.importe, 0)),
      egresosPeriodo: r2(enPeriodo.filter((m) => m.signo === -1).reduce((a, m) => a + m.importe, 0)),
    };
  });
}

export interface ResumenTesoreria {
  bancos: number;
  aDebitar: number;
  aAcreditar: number;
  cajasPesos: number;
  cajasDolares: number;
  /** Cheques de terceros en cartera (a depositar o endosar). */
  cartera: number;
  /** Disponible esperado en pesos: bancos − a debitar + a acreditar + cajas en pesos + cheques en cartera. */
  esperado: number;
}

export function resumenTesoreria(bancos: ResumenBanco[], cajas: Caja[], movimientosCaja: MovimientoCaja[], cheques: Cheque[]): ResumenTesoreria {
  const activas = cajas.filter((c) => c.activa);
  const total = (f: (r: ResumenBanco) => number) => r2(bancos.reduce((a, r) => a + f(r), 0));
  const cajasPesos = r2(activas.reduce((a, c) => a + saldoCaja(c.id, "ARS", movimientosCaja), 0));
  const cajasDolares = r2(activas.reduce((a, c) => a + saldoCaja(c.id, "USD", movimientosCaja), 0));
  const cartera = r2(cheques.filter((c) => c.estado === "EN_CARTERA").reduce((a, c) => a + c.importe, 0));
  const b = total((r) => r.saldo);
  const d = total((r) => r.aDebitar);
  const ac = total((r) => r.aAcreditar);
  return { bancos: b, aDebitar: d, aAcreditar: ac, cajasPesos, cajasDolares, cartera, esperado: r2(b - d + ac + cajasPesos + cartera) };
}

/** Lo cobrado y pagado por razón social en un período (bancos + efectivo de recibos y pagos). */
export function porRazonSocial(db: Pick<EstadoInicial, "cobranzas" | "pagosProveedores">, desde: string, hasta: string): Map<string, { cobrado: number; pagado: number }> {
  const out = new Map<string, { cobrado: number; pagado: number }>();
  const sumar = (id: string | undefined, k: "cobrado" | "pagado", imp: number) => {
    const key = id ?? "";
    const x = out.get(key) ?? { cobrado: 0, pagado: 0 };
    x[k] = r2(x[k] + imp);
    out.set(key, x);
  };
  for (const c of db.cobranzas) if (!c.anulado && c.fecha >= desde && c.fecha <= hasta) for (const m of c.medios) if (m.medio !== "COMISION" && m.medio !== "COMPENSACION") sumar(m.razonSocialId ?? c.razonSocialId, "cobrado", m.importe);
  // Las compensaciones de cuentas no son plata que entra o sale.
  for (const p of db.pagosProveedores) if (!p.anulado && p.fecha >= desde && p.fecha <= hasta) for (const m of p.medios) if (m.medio !== "COMPENSACION") sumar(m.razonSocialId ?? p.razonSocialId, "pagado", m.importe);
  return out;
}
