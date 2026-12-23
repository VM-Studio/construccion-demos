/** Caja chica: saldos por caja y moneda, préstamos entre cajas y arqueos (funciones puras). */
import type { Banco, Caja, MedioCobro, Moneda, MovimientoCaja } from "./types";

const r2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Vuelto en un recibo: el cliente paga de más en efectivo (ej. US$ 900 para una deuda de US$ 887,50)
 * y se le devuelve la diferencia (en pesos o en dólares). Es un medio EFECTIVO con importe negativo:
 * sale de la caja y descuenta del total del recibo.
 */
export function esVuelto(m: Pick<MedioCobro, "importe">): boolean {
  return m.importe < 0;
}

/** Pesos de un medio con su signo (en dólares: dólares × tipo de cambio; el vuelto, negativo). */
export function pesosMedio(m: Pick<MedioCobro, "medio" | "importe" | "moneda" | "importeME" | "tipoCambio">): number {
  const base = m.medio === "EFECTIVO" && m.moneda === "USD" ? r2((m.importeME ?? 0) * (m.tipoCambio ?? 0)) : Math.abs(m.importe || 0);
  return esVuelto(m) ? -base : base;
}

/** Lo que entregó el cliente (sin el vuelto) y el vuelto que se le dio, en pesos. */
export function entregadoYVuelto(medios: Pick<MedioCobro, "medio" | "importe" | "moneda" | "importeME" | "tipoCambio">[]): { entregado: number; vuelto: number } {
  let entregado = 0;
  let vuelto = 0;
  for (const m of medios) {
    const p = pesosMedio(m);
    if (p < 0) vuelto -= p;
    else entregado += p;
  }
  return { entregado: r2(entregado), vuelto: r2(vuelto) };
}

export const TIPO_MOVIMIENTO_CAJA_LABEL: Record<MovimientoCaja["tipo"], string> = {
  INGRESO: "Ingreso",
  EGRESO: "Egreso",
  TRANSFERENCIA: "Transferencia",
  PRESTAMO: "Préstamo",
  DEVOLUCION_PRESTAMO: "Devolución de préstamo",
  APERTURA: "Saldo inicial",
  AJUSTE: "Ajuste de arqueo",
};

/** Categorías sugeridas para ingresos y egresos manuales. */
export const CATEGORIAS_CAJA = ["Fletes", "Compras varias", "Combustible", "Sueldos y adelantos", "Servicios", "Comida y limpieza", "Retiro de socios", "Aporte de socios", "Depósito en banco", "Extracción del banco", "Otros"];

/** Saldo de una caja en una moneda (movimientos no anulados). */
export function saldoCaja(cajaId: string, moneda: Moneda, movimientos: MovimientoCaja[], hasta?: string): number {
  let s = 0;
  for (const m of movimientos) if (m.cajaId === cajaId && m.moneda === moneda && !m.anulado && (!hasta || m.fecha <= hasta)) s += m.signo * m.importe;
  return r2(s);
}

/** Movimientos de una caja con saldo corrido por moneda (orden cronológico). */
export function movimientosConSaldo(cajaId: string, movimientos: MovimientoCaja[]): (MovimientoCaja & { saldo: number })[] {
  const saldo: Record<Moneda, number> = { ARS: 0, USD: 0 };
  return movimientos
    .filter((m) => m.cajaId === cajaId)
    .sort((a, b) => a.fecha.localeCompare(b.fecha) || a.creadoEn.localeCompare(b.creadoEn))
    .map((m) => {
      if (!m.anulado) saldo[m.moneda] = r2(saldo[m.moneda] + m.signo * m.importe);
      return { ...m, saldo: saldo[m.moneda] };
    });
}

export interface PrestamoEntreCajas {
  /** Caja que prestó (le deben). */
  acreedorId: string;
  /** Caja que recibió el préstamo (debe). */
  deudorId: string;
  moneda: Moneda;
  saldo: number;
}

/**
 * Lo que una caja le debe a otra: préstamos (salida de la acreedora) menos devoluciones. Se
 * calcula sobre la pata de salida de cada operación.
 */
export function prestamosPendientes(movimientos: MovimientoCaja[]): PrestamoEntreCajas[] {
  const m = new Map<string, PrestamoEntreCajas>();
  for (const x of movimientos) {
    if (x.anulado || x.signo !== -1 || !x.cajaRelacionadaId) continue;
    if (x.tipo === "PRESTAMO") {
      const k = `${x.cajaId}|${x.cajaRelacionadaId}|${x.moneda}`;
      const p = m.get(k) ?? { acreedorId: x.cajaId, deudorId: x.cajaRelacionadaId, moneda: x.moneda, saldo: 0 };
      p.saldo = r2(p.saldo + x.importe);
      m.set(k, p);
    } else if (x.tipo === "DEVOLUCION_PRESTAMO") {
      const k = `${x.cajaRelacionadaId}|${x.cajaId}|${x.moneda}`;
      const p = m.get(k) ?? { acreedorId: x.cajaRelacionadaId, deudorId: x.cajaId, moneda: x.moneda, saldo: 0 };
      p.saldo = r2(p.saldo - x.importe);
      m.set(k, p);
    }
  }
  return [...m.values()].filter((p) => Math.abs(p.saldo) > 0.009);
}

/** Caja por defecto para un cobro/pago en efectivo: la de la sucursal o la primera activa. */
export function cajaPorDefecto(cajas: Caja[], sucursalId?: string, moneda: Moneda = "ARS"): Caja | undefined {
  const activas = [...cajas].filter((c) => c.activa && aceptaMoneda(c, moneda)).sort((a, b) => a.orden - b.orden);
  // Dólares: primero las cajas exclusivas en dólares (caja chica en dólares).
  const pref = moneda === "USD" ? activas.filter((c) => c.moneda === "USD") : activas.filter((c) => c.moneda === "ARS" || !c.moneda);
  const lista = pref.length ? pref : activas;
  return lista.find((c) => c.sucursalId && c.sucursalId === sucursalId) ?? lista.find((c) => !c.sucursalId) ?? lista[0];
}

/** Cuenta de Mercado Pago (billetera propia cargada como banco). */
export function cuentaMercadoPago(bancos: Banco[]): Banco | undefined {
  return [...bancos].filter((b) => b.activo && /mercado\s*pago/i.test(b.nombre)).sort((a, b) => a.orden - b.orden)[0];
}

/** Aviso si falta decir a qué banco entró una transferencia o a qué cuenta un cobro de Mercado Pago (si hay cuentas cargadas). */
export function faltaCuenta(medios: Pick<MedioCobro, "medio" | "bancoId" | "importe">[], bancos: Banco[]): string | undefined {
  if (!bancos.some((b) => b.activo)) return undefined;
  if (medios.some((m) => m.medio === "TRANSFERENCIA" && m.importe !== 0 && !m.bancoId)) return "Elegí a qué banco entró la transferencia.";
  if (medios.some((m) => m.medio === "MERCADOPAGO" && m.importe !== 0 && !m.bancoId) && !cuentaMercadoPago(bancos)) return "Elegí a qué cuenta entró el cobro de Mercado Pago.";
  return undefined;
}

/** ¿La caja guarda esta moneda? (sin moneda propia guarda pesos y dólares). */
export function aceptaMoneda(caja: Pick<Caja, "moneda">, moneda: Moneda): boolean {
  return !caja.moneda || caja.moneda === moneda;
}

/** Billetes para el arqueo (calculadora de billetes). */
export const DENOMINACIONES: Record<Moneda, number[]> = {
  ARS: [20000, 10000, 2000, 1000, 500, 200, 100, 50, 20, 10],
  USD: [100, 50, 20, 10, 5, 2, 1],
};

export function totalBilletes(billetes: { denominacion: number; cantidad: number }[]): number {
  return r2(billetes.reduce((a, b) => a + b.denominacion * (b.cantidad || 0), 0));
}
