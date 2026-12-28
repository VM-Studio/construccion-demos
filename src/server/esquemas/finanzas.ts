/** Esquemas de entrada (tupla de argumentos) de las acciones del módulo finanzas. */
import { z } from "zod";
import { circuito, estadoCheque, fecha, fechaOpcional, id, imputacion, lista, medioCobro, moneda, monto, ref, texto } from "./comunes";

const cobranzaInput = z.object({
  clienteId: ref,
  circuito,
  fecha,
  sucursalId: ref.optional(),
  medios: lista(medioCobro, 50),
  imputaciones: lista(imputacion),
  observaciones: texto.optional(),
  razonSocialId: ref.optional(),
});

const pagoInput = z.object({
  proveedorId: ref,
  circuito,
  fecha,
  medios: lista(medioCobro, 50),
  imputaciones: lista(imputacion),
  observaciones: texto.optional(),
  razonSocialId: ref.optional(),
});

const saldoInicialInput = z.object({
  tipo: z.enum(["cliente", "proveedor"]),
  entidadId: id,
  importe: monto,
  fecha,
  circuito,
  aFavor: z.boolean().optional(),
  vencimiento: fechaOpcional,
  observaciones: texto.optional(),
});

export const registrarCobranza = z.tuple([cobranzaInput]);
export const registrarPagoProveedor = z.tuple([pagoInput]);
export const anularCobranza = z.tuple([id, texto]);
export const modificarCobranza = z.tuple([id, cobranzaInput]);
export const anularPagoProveedor = z.tuple([id, texto]);
export const compensarCuentas = z.tuple([
  z.object({
    clienteId: id,
    proveedorId: id,
    fecha: fechaOpcional,
    deudasCliente: lista(imputacion),
    deudasProveedor: lista(imputacion),
    observaciones: texto.optional(),
    vincular: z.boolean().optional(),
  }),
]);
export const cargarSaldoInicial = z.tuple([saldoInicialInput]);
export const cambiarEstadoCheque = z.tuple([id, estadoCheque, ref.optional(), fecha.optional()]);

export const aplicarSaldoAFavor = z.tuple([id, lista(imputacion)]);
export const aplicarSaldoAFavorProveedor = z.tuple([ref, circuito]);
export const guardarCaja = z.tuple([z.object({ nombre: texto, descripcion: texto.optional(), sucursalId: ref.optional(), activa: z.boolean(), moneda: moneda.optional() }), id.optional()]);
export const registrarMovimientoCaja = z.tuple([
  z.object({ cajaId: id, fecha, tipo: z.enum(["INGRESO", "EGRESO", "APERTURA"]), moneda, importe: monto, tipoCambio: z.number().finite().positive().max(1e7).optional(), concepto: texto, categoria: texto.optional(), observaciones: texto.optional() }),
]);
export const transferirEntreCajas = z.tuple([
  z.object({ origenId: id, destinoId: id, fecha, moneda, importe: monto, tipo: z.enum(["TRANSFERENCIA", "PRESTAMO", "DEVOLUCION_PRESTAMO"]), concepto: texto.optional() }),
]);
export const anularMovimientoCaja = z.tuple([id, texto]);
export const registrarArqueo = z.tuple([
  z.object({
    cajaId: id,
    moneda,
    contado: monto,
    billetes: lista(z.object({ denominacion: monto, cantidad: z.number().int().nonnegative() }), 30).optional(),
    observaciones: texto.optional(),
    ajustar: z.boolean().optional(),
  }),
]);

export const registrarMovimientoBanco = z.tuple([
  z.object({ bancoId: ref, fecha, tipo: z.enum(["INGRESO", "EGRESO"]), importe: monto, concepto: texto, categoria: texto.optional(), razonSocialId: ref.optional(), observaciones: texto.optional() }),
]);
export const ajustarSaldoBanco = z.tuple([id, z.object({ saldo: monto, modo: z.enum(["INICIAL", "AJUSTE"]), motivo: texto.optional() })]);
export const transferenciaTesoreria = z.tuple([
  z.object({ tipo: z.enum(["TRANSFERENCIA", "DEPOSITO", "EXTRACCION"]), fecha, importe: monto, origenBancoId: ref.optional(), destinoBancoId: ref.optional(), cajaId: ref.optional(), razonSocialId: ref.optional(), concepto: texto.optional() }),
]);
export const anularMovimientoBanco = z.tuple([id, texto.optional()]);
export const registrarConciliacion = z.tuple([
  z.object({
    bancoId: ref,
    archivoNombre: texto,
    lineas: lista(z.object({ fecha, descripcion: z.string().max(500), importe: monto, saldo: monto.optional() }), 5000),
    registrar: lista(z.object({ indice: z.number().int().nonnegative(), categoria: texto.optional() }), 5000),
    toleranciaDias: z.number().int().min(0).max(15).optional(),
    razonSocialId: ref.optional(),
    observaciones: texto.optional(),
  }),
]);

// ── Préstamos y calendario de vencimientos ──
const cuotaPrestamo = z.object({ numero: z.number().int().positive(), vencimiento: fecha, capital: monto, interes: monto, importe: monto, cancelada: z.boolean().optional() });
export const guardarPrestamo = z.tuple([
  z.object({
    bancoId: ref,
    razonSocialId: ref.optional(),
    descripcion: texto,
    capital: monto,
    tasaNominalAnual: z.number().finite().min(0).max(1000),
    sistema: z.enum(["FRANCES", "ALEMAN", "MANUAL"]),
    cantidadCuotas: z.number().int().min(1).max(360),
    fechaOtorgamiento: fecha,
    fechaPrimeraCuota: fecha,
    cuotas: lista(cuotaPrestamo, 360).optional(),
    acreditar: z.boolean(),
    observaciones: texto.optional(),
  }),
  id.optional(),
]);
export const precancelarPrestamo = z.tuple([id, z.object({ fecha, importe: monto })]);
export const anularPrestamo = z.tuple([id, texto.optional()]);
const medioVencimiento = z.enum(["BANCO", "EFECTIVO", "VEP", "CHEQUE", "OTRO"]);
export const guardarVencimiento = z.tuple([
  z.object({
    fecha,
    concepto: texto,
    categoria: texto,
    importe: monto,
    medio: medioVencimiento,
    bancoId: ref.optional(),
    cajaId: ref.optional(),
    razonSocialId: ref.optional(),
    numeroCheque: texto.optional(),
    observaciones: texto.optional(),
    repetir: z.object({ cada: z.enum(["MENSUAL", "SEMANAL"]), veces: z.number().int().min(1).max(60) }).optional(),
  }),
  id.optional(),
]);
const tipoCambio = z.number().finite().positive().max(1e7);
const pagoVencimiento = z.object({ fecha, importe: monto, bancoId: ref.optional(), cajaId: ref.optional(), moneda: moneda.optional(), importeME: monto.optional(), tipoCambio: tipoCambio.optional() });
export const pagarVencimiento = z.tuple([id, pagoVencimiento]);
export const anularPagoVencimiento = z.tuple([id]);

// ── Lista de pagos y lista de cobros ──
const destinoLista = z.object({ tipo: z.enum(["BANCO", "EFECTIVO"]), bancoId: ref.optional(), cajaId: ref.optional(), moneda: moneda.optional(), importeME: monto.optional(), tipoCambio: tipoCambio.optional() });
export const pagarDesdeLista = z.tuple([
  z.object({ fecha, destino: destinoLista, items: lista(z.object({ tipo: z.enum(["FACTURA_PROVEEDOR", "PROGRAMADO"]), id, importe: monto }), 300), referencia: texto.optional(), observaciones: texto.optional() }),
]);
export const cobrarDesdeLista = z.tuple([
  z.object({ fecha, destino: destinoLista, items: lista(z.object({ tipo: z.enum(["COMPROBANTE", "CHEQUE"]), id, importe: monto, comision: monto.optional() }), 300), referencia: texto.optional(), observaciones: texto.optional() }),
]);
export const eliminarVencimiento = z.tuple([id, z.boolean().optional()]);
