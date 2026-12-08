/**
 * Préstamos bancarios. Se acreditan en un banco y se devuelven en cuotas que el banco debita solo
 * el día de cada vencimiento: las vencidas ya restan del saldo del banco y las que vienen están en el
 * calendario de vencimientos y en la proyección de cada banco. Funciones puras.
 */
import { addMonths, lastDayOfMonth } from "date-fns";
import type { CuotaPrestamo, Prestamo, SistemaAmortizacion } from "./types";

const r2 = (n: number) => Math.round(n * 100) / 100;

export const SISTEMA_LABEL: Record<SistemaAmortizacion, string> = {
  FRANCES: "Francés (cuota fija)",
  ALEMAN: "Alemán (capital fijo)",
  MANUAL: "Cuotas cargadas a mano",
};

/** Vencimiento de la cuota n (1 = primera): mismo día de cada mes; si el mes es más corto, el último día. */
export function vencimientoCuota(primera: string, n: number): string {
  const base = new Date(primera);
  const dia = base.getDate();
  const mes = addMonths(new Date(base.getFullYear(), base.getMonth(), 1, 12), n - 1);
  const ultimo = lastDayOfMonth(mes).getDate();
  return new Date(mes.getFullYear(), mes.getMonth(), Math.min(dia, ultimo), 12).toISOString();
}

/**
 * Arma el cuadro de cuotas. Francés: cuota fija con tasa nominal anual / 12. Alemán: capital fijo
 * e interés sobre el saldo. La última cuota absorbe el redondeo para que el capital cierre exacto.
 */
export function generarCuotas(capital: number, tasaNominalAnual: number, cantidad: number, primeraCuota: string, sistema: Exclude<SistemaAmortizacion, "MANUAL">): CuotaPrestamo[] {
  const n = Math.max(1, Math.floor(cantidad));
  const i = tasaNominalAnual / 100 / 12;
  const cuotas: CuotaPrestamo[] = [];
  let saldo = capital;
  const fija = sistema === "FRANCES" ? (i === 0 ? capital / n : (capital * i) / (1 - Math.pow(1 + i, -n))) : 0;
  for (let k = 1; k <= n; k++) {
    const interes = r2(saldo * i);
    let amort = sistema === "FRANCES" ? r2(fija - interes) : r2(capital / n);
    if (k === n) amort = r2(saldo);
    saldo = r2(saldo - amort);
    cuotas.push({ numero: k, vencimiento: vencimientoCuota(primeraCuota, k), capital: amort, interes, importe: r2(amort + interes) });
  }
  return cuotas;
}

/** ¿La cuota ya se debitó? (venció y no fue precancelada). */
export const cuotaDebitada = (c: CuotaPrestamo, hoy: string) => !c.cancelada && c.vencimiento <= hoy;

export interface EstadoPrestamo {
  /** Capital que falta devolver. */
  saldoCapital: number;
  /** Lo que falta pagar (cuotas no debitadas ni canceladas). */
  saldoCuotas: number;
  pagadas: number;
  restantes: number;
  proxima?: CuotaPrestamo;
  /** Intereses totales del préstamo (costo financiero). */
  interesTotal: number;
  estado: "VIGENTE" | "CANCELADO" | "ANULADO";
}

export function estadoPrestamo(p: Prestamo, hoy: string = new Date().toISOString()): EstadoPrestamo {
  const vivas = p.cuotas.filter((c) => !c.cancelada);
  const pendientes = vivas.filter((c) => !cuotaDebitada(c, hoy));
  const pagadas = vivas.filter((c) => cuotaDebitada(c, hoy)).length;
  return {
    saldoCapital: r2(pendientes.reduce((a, c) => a + c.capital, 0)),
    saldoCuotas: r2(pendientes.reduce((a, c) => a + c.importe, 0)),
    pagadas,
    restantes: pendientes.length,
    proxima: pendientes[0],
    interesTotal: r2(vivas.reduce((a, c) => a + c.interes, 0)),
    estado: p.anulado ? "ANULADO" : pendientes.length === 0 ? "CANCELADO" : "VIGENTE",
  };
}

/** Valida un cuadro de cuotas cargado a mano o editado. Devuelve el error o null. */
export function validarCuotas(cuotas: CuotaPrestamo[], capital: number): string | null {
  if (!cuotas.length) return "El préstamo necesita al menos una cuota.";
  for (const c of cuotas) {
    if (!(c.importe > 0)) return `La cuota ${c.numero} tiene que tener un importe mayor a cero.`;
    if (!c.vencimiento) return `Falta el vencimiento de la cuota ${c.numero}.`;
  }
  const cap = r2(cuotas.reduce((a, c) => a + c.capital, 0));
  if (Math.abs(cap - capital) > 1) return `Las cuotas devuelven ${cap.toFixed(2)} de capital y el préstamo es de ${capital.toFixed(2)}: revisá el capital de cada cuota.`;
  return null;
}
