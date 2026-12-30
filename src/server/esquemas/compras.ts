/** Esquemas de entrada (tupla de argumentos) de las acciones del módulo compras. */
import { z } from "zod";
import { cantidad, circuito, diferenciaRecepcion, estadoOC, fecha, id, lista, moneda, montoNoNegativo, origenVenta, porcentaje, ref, texto, unidad } from "./comunes";

const itemOC = z.object({
  id: ref,
  productoId: ref,
  cantidadPedida: cantidad,
  cantidadRecibida: cantidad,
  costoUnitario: montoNoNegativo,
  costoUSD: montoNoNegativo.optional(),
  unidadVenta: unidad.optional(),
  cantidadVenta: cantidad.optional(),
  descuentoPct: porcentaje,
});

const ocInput = z.object({
  proveedorId: ref,
  circuito,
  origen: origenVenta,
  acopioProveedorId: ref.optional(),
  depositoDestinoId: ref,
  sucursalId: ref,
  fechaEmision: fecha,
  fechaEntregaEstimada: fecha,
  items: lista(itemOC),
  observaciones: texto.optional(),
  moneda: moneda.optional(),
  razonSocialId: ref.optional(),
});

const percepcion = z.object({
  concepto: z.enum(["IIBB_BA", "IIBB_CABA", "IIBB_OTRA", "IVA", "GANANCIAS", "OTRO"]),
  alicuota: z.number().finite().min(0).max(100).optional(),
  importe: montoNoNegativo,
  detalle: texto.optional(),
});

const datosFactura = z.object({
  fecha: fecha.optional(),
  vencimiento: fecha.optional(),
  plazoPagoDias: z.number().int().min(0).max(3650).optional(),
  otrosConceptos: montoNoNegativo.optional(),
  iva: montoNoNegativo.optional(),
  percepciones: z.array(percepcion).max(20).optional(),
  observaciones: texto.optional(),
});

const facturaProveedorInput = z.object({
  proveedorId: ref,
  circuito,
  sucursalId: ref,
  depositoId: ref,
  numero: texto,
  fecha,
  vencimiento: fecha.optional(),
  plazoPagoDias: z.number().int().min(0).max(3650).optional(),
  ordenCompraId: id.optional(),
  remitoProveedor: texto.optional(),
  items: z.array(z.object({ itemOCId: id.optional(), productoId: ref, cantidad, unidadVenta: unidad.optional(), cantidadVenta: cantidad.optional(), costoUnitario: montoNoNegativo, descuentoPct: porcentaje.optional() })).max(500),
  otrosConceptos: montoNoNegativo.optional(),
  iva: montoNoNegativo,
  percepciones: z.array(percepcion).max(20).optional(),
  observaciones: texto.optional(),
  razonSocialId: ref.optional(),
});

const recepcionInput = z.object({
  ordenCompraId: id,
  remitoProveedor: texto,
  facturaProveedor: texto.optional(),
  factura: datosFactura.optional(),
  fecha,
  depositoId: ref,
  observaciones: texto.optional(),
  items: lista(
    z.object({
      itemOCId: id,
      cantidad,
      costoUnitario: montoNoNegativo,
      costoUSD: montoNoNegativo.optional(),
      diferencia: diferenciaRecepcion,
      observacion: texto.optional(),
    }),
  ),
});

export const guardarOC = z.tuple([ocInput, id.optional()]);
export const confirmarOC = z.tuple([ocInput, id.optional()]);
export const modificarOC = z.tuple([id, ocInput]);
export const cambiarEstadoOC = z.tuple([id, estadoOC]);
export const cancelarSaldoOC = z.tuple([id]);
export const eliminarOC = z.tuple([id]);
export const recibirMercaderia = z.tuple([recepcionInput]);
export const reclamarOC = z.tuple([id, texto]);
export const cargarFacturaProveedor = z.tuple([facturaProveedorInput]);
