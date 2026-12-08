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
export const anularPagoProveedor = z.tuple([id, texto]);
export const cargarSaldoInicial = z.tuple([saldoInicialInput]);
export const cambiarEstadoCheque = z.tuple([id, estadoCheque, ref.optional()]);

export const aplicarSaldoAFavor = z.tuple([id, lista(imputacion)]);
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
