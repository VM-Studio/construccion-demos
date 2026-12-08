/**
 * Calendario de vencimientos: todo lo que hay que pagar, por fecha, con el banco del que sale.
 * Se arma solo con lo que ya está en el sistema y se actualiza con cada cambio:
 * - cheques y eCheqs propios emitidos en órdenes de pago (salen del banco el día de cobro);
 * - cuotas de préstamos (el banco las debita en cada vencimiento);
 * - pagos programados cargados a mano (alquileres, sueldos, aguinaldo, cargas sociales, VEP…);
 * - facturas de proveedores con saldo, por su vencimiento (cuenta corriente con proveedores).
 * Con eso se proyecta el saldo de cada banco día por día para saber si alcanza ("que no entre un
 * cheque sin tener la plata"). Funciones puras.
 */
import type { Banco, Comprobante, EstadoInicial, MedioVencimiento, Prestamo, Vencimiento } from "./types";
import { esComprobanteDeuda } from "./cuentasCorrientes";
import { movimientosDeBanco, saldoBanco } from "./tesoreria";

const r2 = (n: number) => Math.round(n * 100) / 100;
const dia = (iso: string) => {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

export type TipoItemCalendario = "CHEQUE_PROPIO" | "CUOTA_PRESTAMO" | "PROGRAMADO" | "FACTURA_PROVEEDOR";
export type EstadoItemCalendario = "PENDIENTE" | "VENCIDO" | "PAGADO";

export const TIPO_ITEM_LABEL: Record<TipoItemCalendario, string> = {
  CHEQUE_PROPIO: "Cheque / eCheq propio",
  CUOTA_PRESTAMO: "Cuota de préstamo",
  PROGRAMADO: "Pago programado",
  FACTURA_PROVEEDOR: "Factura de proveedor",
};

export const CATEGORIAS_VENCIMIENTO = ["Alquiler", "Sueldos", "Aguinaldo", "Cargas sociales", "Impuestos (VEP)", "Ingresos brutos", "Servicios", "Honorarios", "Seguros", "Proveedores", "Tarjetas", "Retiro de socios", "Otros"];

export const MEDIO_VENCIMIENTO_LABEL: Record<MedioVencimiento, string> = { BANCO: "Débito / transferencia", EFECTIVO: "Efectivo", VEP: "VEP", CHEQUE: "Cheque propio", OTRO: "Otro" };

export interface ItemCalendario {
  clave: string;
  tipo: TipoItemCalendario;
  fecha: string;
  concepto: string;
  /** Proveedor, préstamo o categoría. */
  detalle?: string;
  categoria: string;
  numeroCheque?: string;
  importe: number;
  bancoId?: string;
  /** Efectivo, VEP, etc. cuando no sale de un banco. */
  medio?: string;
  razonSocialId?: string;
  proveedorId?: string;
  estado: EstadoItemCalendario;
  href: string;
  vencimientoId?: string;
}

type Datos = Pick<EstadoInicial, "pagosProveedores" | "proveedores" | "comprobantes"> & { prestamos?: Prestamo[]; vencimientos?: Vencimiento[] };

export interface OpcionesCalendario {
  /** Incluir las facturas de proveedores con saldo (cuenta corriente). Por defecto sí. */
  facturasProveedor?: boolean;
}

/** Todos los vencimientos (pagados y pendientes), ordenados por fecha. */
export function calendarioVencimientos(db: Datos, hoy: string = new Date().toISOString(), opts: OpcionesCalendario = {}): ItemCalendario[] {
  const out: ItemCalendario[] = [];
  const hoyDia = dia(hoy);
  const prov = (id?: string) => db.proveedores.find((p) => p.id === id)?.razonSocial ?? "";
  const estadoPorFecha = (fecha: string): EstadoItemCalendario => (dia(fecha) < hoyDia ? "VENCIDO" : "PENDIENTE");

  // Cheques y eCheqs propios (no los de terceros endosados): se debitan el día de cobro.
  for (const p of db.pagosProveedores) {
    if (p.anulado) continue;
    p.medios.forEach((m, i) => {
      if (m.chequeId || (m.medio !== "CHEQUE" && m.medio !== "ECHEQ")) return;
      const fecha = m.fechaCobro ?? p.fecha;
      out.push({
        clave: `CH:${p.id}:${i}`,
        tipo: "CHEQUE_PROPIO",
        fecha,
        concepto: prov(p.proveedorId) || "Proveedor",
        detalle: `${m.medio === "ECHEQ" ? "eCheq" : "Cheque"} · ${p.numero}`,
        categoria: "Proveedores",
        numeroCheque: m.numeroCheque,
        importe: r2(m.importe),
        bancoId: m.bancoId,
        medio: m.bancoId ? undefined : "Cheque",
        razonSocialId: m.razonSocialId ?? p.razonSocialId,
        proveedorId: p.proveedorId,
        estado: fecha <= hoy ? "PAGADO" : "PENDIENTE",
        href: `/compras/ordenes-pago?id=${p.id}`,
      });
    });
  }

  // Cuotas de préstamos.
  for (const p of db.prestamos ?? []) {
    if (p.anulado) continue;
    for (const c of p.cuotas) {
      if (c.cancelada) continue;
      out.push({ clave: `PR:${p.id}:${c.numero}`, tipo: "CUOTA_PRESTAMO", fecha: c.vencimiento, concepto: `Cuota ${c.numero}/${p.cuotas.length} · ${p.descripcion}`, detalle: "Débito automático", categoria: "Préstamos", importe: r2(c.importe), bancoId: p.bancoId, razonSocialId: p.razonSocialId, estado: c.vencimiento <= hoy ? "PAGADO" : "PENDIENTE", href: `/tesoreria/prestamos?id=${p.id}` });
    }
  }

  // Pagos programados.
  for (const v of db.vencimientos ?? []) {
    if (v.estado === "ANULADO") continue;
    out.push({
      clave: `VN:${v.id}`,
      tipo: "PROGRAMADO",
      fecha: v.fecha,
      concepto: v.concepto,
      detalle: [v.categoria, v.proveedorId ? prov(v.proveedorId) : ""].filter(Boolean).join(" · "),
      categoria: v.categoria,
      numeroCheque: v.numeroCheque,
      importe: r2(v.estado === "PAGADO" ? (v.importePagado ?? v.importe) : v.importe),
      bancoId: v.medio === "EFECTIVO" ? undefined : v.bancoId,
      medio: v.medio === "EFECTIVO" ? "Efectivo" : v.medio === "VEP" && !v.bancoId ? "VEP" : v.bancoId ? undefined : MEDIO_VENCIMIENTO_LABEL[v.medio],
      razonSocialId: v.razonSocialId,
      estado: v.estado === "PAGADO" ? "PAGADO" : estadoPorFecha(v.fecha),
      href: `/tesoreria/vencimientos?id=${v.id}`,
      vencimientoId: v.id,
    });
  }

  // Facturas de proveedores con saldo (lo que todavía no se pagó ni se cubrió con cheques).
  if (opts.facturasProveedor !== false)
    for (const c of db.comprobantes as Comprobante[]) {
      if (!c.proveedorId || c.estado === "ANULADO" || !esComprobanteDeuda(c) || c.saldoPendiente <= 0.009) continue;
      const fecha = c.vencimiento ?? c.fecha;
      out.push({ clave: `FP:${c.id}`, tipo: "FACTURA_PROVEEDOR", fecha, concepto: prov(c.proveedorId), detalle: `${c.numero}${c.saldoPendiente < c.total - 0.009 ? " · saldo" : ""}`, categoria: "Proveedores", importe: r2(c.saldoPendiente), medio: "A definir", razonSocialId: c.razonSocialId, proveedorId: c.proveedorId, estado: estadoPorFecha(fecha), href: `/compras/comprobantes?id=${c.id}` });
    }

  return out.sort((a, b) => a.fecha.localeCompare(b.fecha) || a.clave.localeCompare(b.clave));
}

export interface DiaCalendario {
  dia: string;
  items: ItemCalendario[];
  total: number;
}

/** Agrupa por día (fecha local), con el total a pagar de cada día. */
export function porDia(items: ItemCalendario[]): DiaCalendario[] {
  const m = new Map<string, ItemCalendario[]>();
  for (const i of items) {
    const k = dia(i.fecha);
    m.set(k, [...(m.get(k) ?? []), i]);
  }
  return [...m.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([d, items]) => ({ dia: d, items, total: r2(items.reduce((a, i) => a + i.importe, 0)) }));
}

export interface ProyeccionBanco {
  banco: Banco;
  /** Saldo de hoy (lo ya debitado y acreditado). */
  saldoHoy: number;
  /** Lo que sale de este banco en el período, día por día. */
  porDia: { dia: string; egresos: number; saldo: number }[];
  /** Saldo al final del período si no entra nada más. */
  saldoFinal: number;
  /** Primer día en que el saldo no alcanza (si pasa). */
  primerDiaEnRojo?: string;
}

/**
 * Proyección del saldo de cada banco: saldo de hoy menos lo que se va a debitar (cheques propios,
 * cuotas y pagos programados con ese banco) hasta `hasta`. Lo vencido sin pagar también resta.
 */
export function proyeccionBancos(db: Datos & Pick<EstadoInicial, "cobranzas" | "cheques" | "movimientosBanco" | "clientes"> & { bancos: Banco[] }, hasta: string, hoy: string = new Date().toISOString()): ProyeccionBanco[] {
  const items = calendarioVencimientos(db, hoy, { facturasProveedor: false }).filter((i) => i.bancoId && i.estado !== "PAGADO" && i.fecha <= hasta);
  const movs = movimientosDeBanco(db, undefined, hoy);
  return db.bancos
    .filter((b) => b.activo)
    .map((b) => {
      const saldoHoy = saldoBanco(b, movs, hoy);
      let s = saldoHoy;
      let rojo: string | undefined;
      const dias = porDia(items.filter((i) => i.bancoId === b.id)).map((d) => {
        s = r2(s - d.total);
        if (s < 0 && !rojo) rojo = d.dia;
        return { dia: d.dia, egresos: d.total, saldo: s };
      });
      return { banco: b, saldoHoy, porDia: dias, saldoFinal: s, primerDiaEnRojo: rojo };
    });
}
