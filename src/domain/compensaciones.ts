/**
 * Compensación entre cuentas corrientes de una misma persona o empresa que es cliente y proveedor
 * (ej. NAHUEL GUZMAN nos compra hierro y nos vende mallas). Se elige qué deudas del cliente y qué
 * facturas del proveedor se cancelan entre sí, por el mismo importe: queda un recibo (RC) y una orden
 * de pago (OP) con medio COMPENSACION, vinculados, que no mueven plata (ni caja ni bancos).
 */
import type { Cliente, Comprobante, Imputacion, MedioCobro, Proveedor } from "./types";

const soloDigitos = (cuit?: string) => (cuit ?? "").replace(/\D/g, "");

/** Proveedor que es el mismo cliente: el vinculado a mano o, si no, el de igual CUIT. */
export function proveedorDeCliente(c: Pick<Cliente, "proveedorId" | "cuit"> | undefined, proveedores: Proveedor[]): Proveedor | undefined {
  if (!c) return undefined;
  if (c.proveedorId) {
    const p = proveedores.find((x) => x.id === c.proveedorId);
    if (p) return p;
  }
  const cuit = soloDigitos(c.cuit);
  return cuit.length === 11 ? proveedores.find((p) => p.activo && soloDigitos(p.cuit) === cuit) : undefined;
}

/** Cliente que es el mismo proveedor: el que lo tiene vinculado o, si no, el de igual CUIT. */
export function clienteDeProveedor(p: Pick<Proveedor, "id" | "cuit"> | undefined, clientes: Cliente[]): Cliente | undefined {
  if (!p) return undefined;
  const vinculado = clientes.find((c) => c.proveedorId === p.id);
  if (vinculado) return vinculado;
  const cuit = soloDigitos(p.cuit);
  return cuit.length === 11 ? clientes.find((c) => c.activo && !c.proveedorId && soloDigitos(c.cuit) === cuit) : undefined;
}

const TIPOS_DEUDA = new Set(["FACTURA", "NOTA_DEBITO", "SALDO_INICIAL"]);

/** Lo que nos debe el cliente: facturas, notas de débito y saldos iniciales con saldo, de la más vieja a la más nueva. */
export function deudasDeCliente(clienteId: string, comprobantes: Comprobante[]): Comprobante[] {
  return comprobantes
    .filter((c) => c.clienteId === clienteId && c.estado !== "ANULADO" && TIPOS_DEUDA.has(c.tipo) && c.saldoPendiente > 0.009)
    .sort((a, b) => (a.vencimiento ?? a.fecha).localeCompare(b.vencimiento ?? b.fecha) || a.fecha.localeCompare(b.fecha));
}

/** Lo que le debemos al proveedor: sus facturas (y saldos iniciales) con saldo, de la más vieja a la más nueva. */
export function deudasConProveedor(proveedorId: string, comprobantes: Comprobante[]): Comprobante[] {
  return comprobantes
    .filter((c) => c.proveedorId === proveedorId && c.estado !== "ANULADO" && TIPOS_DEUDA.has(c.tipo) && c.saldoPendiente > 0.009)
    .sort((a, b) => (a.vencimiento ?? a.fecha).localeCompare(b.vencimiento ?? b.fecha) || a.fecha.localeCompare(b.fecha));
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/** Reparte un importe entre deudas, de la primera a la última (la más vieja primero). */
export function repartir(importe: number, deudas: Pick<Comprobante, "id" | "saldoPendiente">[]): Imputacion[] {
  const out: Imputacion[] = [];
  let resto = r2(importe);
  for (const d of deudas) {
    if (resto < 0.01) break;
    const imp = r2(Math.min(resto, d.saldoPendiente));
    if (imp > 0) out.push({ comprobanteId: d.id, importe: imp });
    resto = r2(resto - imp);
  }
  return out;
}

/** ¿El recibo u orden de pago es (o tiene) una compensación? */
export function esCompensacion(d: { medios: MedioCobro[] }): boolean {
  return d.medios.some((m) => m.medio === "COMPENSACION");
}

/** Lo que de verdad entró o salió de plata en un recibo / orden de pago (sin compensaciones ni comisiones retenidas). */
export function importeEnFondos(d: { medios: MedioCobro[] }): number {
  return r2(d.medios.filter((m) => m.medio !== "COMPENSACION" && m.medio !== "COMISION").reduce((a, m) => a + m.importe, 0));
}
