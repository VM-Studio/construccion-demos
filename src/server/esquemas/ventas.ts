/** Esquemas de entrada (tupla de argumentos) de las acciones del módulo ventas. */
import { z } from "zod";
import { cantidad, circuito, condicionIVA, estadoCotizacion, fecha, fechaOpcional, formaPagoVenta, id, itemVenta, lineaEntrega, lista, medioCobro, modalidadEntrega, moneda, monto, origenVenta, porcentaje, ref, texto, unidad } from "./comunes";

const itemNPInput = z.object({
  id: ref.optional(),
  productoId: ref,
  obraId: ref.optional(),
  cantidad,
  precioUnitario: monto,
  descuentoPct: porcentaje.optional(),
  unidadVenta: unidad.optional(),
  cantidadVenta: cantidad.optional(),
  observacion: z.string().max(200).optional(),
});

const notaPedidoInput = z.object({
  clienteId: ref,
  sucursalId: ref,
  depositoId: ref,
  vendedorId: ref.optional(),
  fecha,
  circuito,
  origen: origenVenta,
  acopioId: ref.optional(),
  formaPago: formaPagoVenta,
  items: lista(itemNPInput),
  descuentoPct: porcentaje,
  pendienteEntrega: z.boolean(),
  modalidadEntrega,
  fechaEntregaProgramada: fechaOpcional,
  direccionEntrega: texto.optional(),
  contactoEntrega: texto.optional(),
  observaciones: texto.optional(),
  cotizacionId: ref.optional(),
  moneda: moneda.optional(),
  razonSocialId: ref.optional(),
  tipoCambio: z.number().finite().positive().max(1e7).optional(),
});

const opcionesConfirmacion = z.object({
  forzarSinDisponible: z.boolean().optional(),
  autorizarSaldoNegativo: z.boolean().optional(),
  excepcionCredito: z.boolean().optional(),
  pendienteSinStock: z.boolean().optional(),
});

const cotizacionInput = z.object({
  clienteId: ref.optional(),
  prospectoNombre: texto.optional(),
  prospectoTelefono: texto.optional(),
  tipoCliente: z.string().max(40).optional(),
  estado: z.enum(["BORRADOR", "PENDIENTE"]).optional(),
  obraId: ref.optional(),
  sucursalId: ref,
  circuito,
  fecha,
  validezDias: z.number().int().nonnegative().max(3650),
  items: lista(itemVenta.extend({ observacion: z.string().trim().max(60, "La observación de cada artículo es de hasta 60 caracteres.").optional() })),
  descuentoPct: porcentaje,
  observaciones: texto.optional(),
  moneda: moneda.optional(),
});

const devolucionInput = z.object({
  notaPedidoId: id,
  items: lista(lineaEntrega),
  motivo: texto,
  fecha: fecha.optional(),
});

export const guardarNotaPedido = z.tuple([notaPedidoInput, id.optional()]);
export const confirmarNotaPedido = z.tuple([id, opcionesConfirmacion.optional()]);
export const crearNotaPedido = z.tuple([notaPedidoInput, opcionesConfirmacion.optional(), id.optional()]);
export const eliminarBorradorNP = z.tuple([id]);
export const anularNotaPedido = z.tuple([id, texto]);
export const facturarNotaPedido = z.tuple([id]);
export const modificarVenta = z.tuple([
  id,
  z.object({ items: lista(itemNPInput), descuentoPct: porcentaje.optional(), observaciones: texto.optional(), motivoDevolucion: texto.optional() }),
  z.object({ facturar: z.boolean().optional(), entregarAhora: z.boolean().optional(), corregir: z.boolean().optional() }).optional(),
]);
export const registrarDevolucion = z.tuple([devolucionInput]);
export const guardarCotizacion = z.tuple([cotizacionInput, id.optional()]);
export const cambiarEstadoCotizacion = z.tuple([id, estadoCotizacion]);

const datosClienteVenta = z.object({
  razonSocial: texto,
  cuit: texto.optional(),
  condicionIVA: condicionIVA.optional(),
  telefono: texto.optional(),
  email: texto.optional(),
  direccion: texto.optional(),
  localidad: texto.optional(),
  tipo: z.string().max(40).optional(),
});

const cobroVenta = z.object({ medios: lista(medioCobro, 20) });

const extrasVenta = z.object({
  retiraAhora: z.boolean().optional(),
  facturar: z.boolean().optional(),
  cobro: cobroVenta.optional(),
  datosFactura: z.object({ ventaML: texto.optional(), compradorNombre: texto.optional(), compradorDoc: texto.optional() }).optional(),
  comprobanteExterno: z.object({ numeroFactura: z.string().trim().max(30).optional(), numeroRemito: z.string().trim().max(30).optional(), descontarStock: z.boolean().optional() }).optional(),
});

const aceptacion = z.object({
  cliente: datosClienteVenta.optional(),
  circuito,
  formaPago: z.enum(["CONTADO", "CUENTA_CORRIENTE"]),
  sucursalId: ref.optional(),
  depositoId: ref.optional(),
  entrega: z.enum(["RETIRA_AHORA", "RETIRA_DESPUES", "ENVIO"]),
  fechaEntregaProgramada: fechaOpcional,
  direccionEntrega: texto.optional(),
  contactoEntrega: texto.optional(),
  facturar: z.boolean(),
  cobro: cobroVenta.optional(),
  observaciones: texto.optional(),
  opciones: opcionesConfirmacion.optional(),
  razonSocialId: ref.optional(),
});


export const crearVenta = z.tuple([notaPedidoInput, opcionesConfirmacion.optional(), extrasVenta, id.optional()]);
export const anularVenta = z.tuple([id, texto.optional()]);
export const recuperarVenta = z.tuple([id]);
export const anularFactura = z.tuple([id, texto.optional()]);
export const cambiarFechaComprobante = z.tuple([id, z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Elegí la fecha."), z.boolean().optional()]);
export const cambiarFechaVenta = z.tuple([id, z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Elegí la fecha."), z.boolean().optional()]);
export const aceptarCotizacion = z.tuple([id, aceptacion]);
export const rechazarCotizacion = z.tuple([id, texto.optional()]);
export const recuperarCotizacion = z.tuple([id]);
export const eliminarCotizacion = z.tuple([id]);
