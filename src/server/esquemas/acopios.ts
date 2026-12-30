/** Esquemas de entrada (tupla de argumentos) de las acciones del módulo acopios (clientes). */
import { z } from "zod";
import { cantidad, circuito, fecha, formaPagoAcopio, id, lista, MAX_ITEMS, medioCobro, monto, montoNoNegativo, porcentaje, ref, texto, unidad } from "./comunes";

const itemAcopio = z.object({ productoId: ref, cantidad, precio: montoNoNegativo, unidadVenta: unidad.optional(), cantidadVenta: cantidad.optional(), observacion: texto.optional() });

const acopioInput = z.object({
  clienteId: ref,
  sucursalId: ref,
  depositoId: ref,
  vendedorId: ref.optional(),
  fechaCreacion: fecha,
  fechaVencimiento: fecha,
  circuito,
  obraIds: lista(ref, 200),
  importe: montoNoNegativo,
  alicuotaIIBBPct: porcentaje,
  formaPago: formaPagoAcopio,
  listaPreciosBaseId: ref,
  unidadNegocioId: ref,
  ajustesPrecio: z.record(z.string().max(100), montoNoNegativo).refine((r) => Object.keys(r).length <= MAX_ITEMS * 20, { message: "Demasiados ajustes" }).optional(),
  items: lista(itemAcopio).optional(),
  observaciones: texto.optional(),
  medios: lista(medioCobro, 50).optional(),
  razonSocialId: ref.optional(),
});

export const crearAcopio = z.tuple([acopioInput]);
export const modificarAcopio = z.tuple([
  id,
  z.object({
    obraIds: lista(ref, 200),
    observaciones: texto.optional(),
    items: lista(itemAcopio).optional(),
    importe: montoNoNegativo.optional(),
  }),
]);
export const traspasarSaldo = z.tuple([id, id, monto, texto.optional()]);
export const ajustarSaldoAcopio = z.tuple([id, monto, texto]);
export const extenderVencimientoAcopio = z.tuple([id, fecha]);
export const cancelarAcopio = z.tuple([id, texto]);
export const eliminarAcopio = z.tuple([id, texto, z.enum(["ANULAR", "A_FAVOR"])]);
