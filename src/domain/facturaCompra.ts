/**
 * Facturas de proveedores: plazo de pago pactado, impuestos (IVA y percepciones) y totales.
 *
 * Una factura de compra tiene:
 *   subtotal = neto gravado (artículos + otros conceptos gravados como flete o seguro)
 *   iva      = IVA de la factura (por defecto la alícuota sobre el neto, editable)
 *   percepciones = IIBB Bs. As., IIBB CABA, percepción de IVA, etc. (no son costo de la mercadería)
 *   total    = subtotal + iva + Σ percepciones
 */
import { addDays, parseISO } from "date-fns";
import type { CondicionPago, Percepcion, Proveedor } from "./types";
import { diasCondicionPago } from "./ventas";

export const CONCEPTO_PERCEPCION_LABEL: Record<Percepcion["concepto"], string> = {
  IIBB_BA: "Percepción IIBB Bs. As.",
  IIBB_CABA: "Percepción IIBB CABA",
  IIBB_OTRA: "Percepción IIBB otra provincia",
  IVA: "Percepción de IVA",
  GANANCIAS: "Percepción de Ganancias",
  OTRO: "Otro impuesto",
};

export const CONCEPTOS_PERCEPCION = Object.keys(CONCEPTO_PERCEPCION_LABEL) as Percepcion["concepto"][];

const r2 = (n: number) => Math.round(n * 100) / 100;

/** Días de plazo de pago con el proveedor: el pactado a mano (ej. 50) o el de su condición de pago. */
export function diasPagoProveedor(p: Pick<Proveedor, "condicionPago" | "plazoPagoDias">): number {
  if (p.condicionPago === "CONTADO" || p.condicionPago === "ANTICIPO") return 0;
  return p.plazoPagoDias ?? diasCondicionPago(p.condicionPago);
}

/** "Cta. cte. 50 días", "Contado"… */
export function textoCondicionPago(p: { condicionPago: CondicionPago; plazoPagoDias?: number }): string {
  if (p.condicionPago === "CONTADO") return "Contado";
  if (p.condicionPago === "ANTICIPO") return "Anticipo";
  return `Cta. cte. ${diasPagoProveedor(p)} días`;
}

/** Fecha (ISO) de vencimiento: fecha de la factura + días de plazo. */
export function vencimientoPorPlazo(fecha: string, dias: number): string {
  return addDays(parseISO(fecha), Math.max(0, Math.round(dias))).toISOString();
}

/** Importe de una percepción por su alícuota sobre la base (neto gravado). */
export function importePorAlicuota(alicuota: number, base: number): number {
  return r2((base * alicuota) / 100);
}

export interface TotalesFacturaCompra {
  netoArticulos: number;
  otrosConceptos: number;
  subtotal: number;
  iva: number;
  percepciones: Percepcion[];
  totalPercepciones: number;
  total: number;
}

/**
 * Totales de una factura de compra. `iva` explícito manda (es lo que dice la factura); si no viene,
 * la alícuota sobre el neto gravado.
 */
export function totalesFacturaCompra(input: { netoArticulos: number; otrosConceptos?: number; ivaPct?: number; iva?: number; percepciones?: Percepcion[] }): TotalesFacturaCompra {
  const netoArticulos = r2(input.netoArticulos);
  const otrosConceptos = r2(input.otrosConceptos ?? 0);
  const subtotal = r2(netoArticulos + otrosConceptos);
  const iva = input.iva !== undefined ? r2(input.iva) : r2((subtotal * (input.ivaPct ?? 0)) / 100);
  // El importe de cada percepción es el que dice la factura (la alícuota es informativa).
  const percepciones = (input.percepciones ?? []).map((p) => ({ ...p, importe: r2(p.importe) })).filter((p) => p.importe > 0.004);
  const totalPercepciones = r2(percepciones.reduce((a, p) => a + p.importe, 0));
  return { netoArticulos, otrosConceptos, subtotal, iva, percepciones, totalPercepciones, total: r2(subtotal + iva + totalPercepciones) };
}

/**
 * Recalcula los impuestos de una factura cuando cambia su neto de artículos (ej. se corrige el costo
 * en la OC): el IVA sigue la misma alícuota efectiva y las percepciones con alícuota, la nueva base.
 */
export function recalcularFacturaCompra(
  fac: { subtotal: number; iva: number; otrosConceptos?: number; percepciones?: Percepcion[] },
  netoArticulos: number,
  ivaPctPorDefecto: number,
): TotalesFacturaCompra {
  const ivaPct = fac.subtotal > 0.009 ? (fac.iva / fac.subtotal) * 100 : ivaPctPorDefecto;
  const base = r2(netoArticulos + (fac.otrosConceptos ?? 0));
  const percepciones = (fac.percepciones ?? []).map((p) => {
    if (p.alicuota !== undefined && p.alicuota > 0) return { ...p, importe: importePorAlicuota(p.alicuota, base) };
    // Sin alícuota: proporcional al cambio de base.
    return { ...p, importe: fac.subtotal > 0.009 ? r2((p.importe * base) / fac.subtotal) : p.importe };
  });
  return totalesFacturaCompra({ netoArticulos, otrosConceptos: fac.otrosConceptos, ivaPct, percepciones });
}

/** Alícuotas de percepción que usó el proveedor en su última factura (para proponerlas en la próxima). */
export function percepcionesHabituales(
  proveedorId: string,
  comprobantes: { proveedorId?: string; tipo: string; estado: string; fecha: string; percepciones?: Percepcion[] }[],
): Percepcion[] {
  const ultima = comprobantes
    .filter((c) => c.proveedorId === proveedorId && c.tipo === "FACTURA" && c.estado !== "ANULADO" && c.percepciones?.length)
    .sort((a, b) => b.fecha.localeCompare(a.fecha))[0];
  return (ultima?.percepciones ?? []).map((p) => ({ concepto: p.concepto, alicuota: p.alicuota, importe: 0, detalle: p.detalle }));
}
