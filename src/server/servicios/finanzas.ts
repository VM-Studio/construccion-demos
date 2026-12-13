/** Servicios del módulo finanzas: cada función recibe el actor y corre la acción en el motor transaccional. */
import { servicio } from "./base";

export const registrarCobranza = servicio("registrarCobranza");
export const registrarPagoProveedor = servicio("registrarPagoProveedor");
export const anularCobranza = servicio("anularCobranza");
export const anularPagoProveedor = servicio("anularPagoProveedor");
export const compensarCuentas = servicio("compensarCuentas");
export const cargarSaldoInicial = servicio("cargarSaldoInicial");
export const cambiarEstadoCheque = servicio("cambiarEstadoCheque");
export const aplicarSaldoAFavor = servicio("aplicarSaldoAFavor");
export const guardarCaja = servicio("guardarCaja");
export const registrarMovimientoCaja = servicio("registrarMovimientoCaja");
export const transferirEntreCajas = servicio("transferirEntreCajas");
export const anularMovimientoCaja = servicio("anularMovimientoCaja");
export const registrarArqueo = servicio("registrarArqueo");
export const registrarMovimientoBanco = servicio("registrarMovimientoBanco");
export const transferenciaTesoreria = servicio("transferenciaTesoreria");
export const anularMovimientoBanco = servicio("anularMovimientoBanco");
export const registrarConciliacion = servicio("registrarConciliacion");
export const guardarPrestamo = servicio("guardarPrestamo");
export const precancelarPrestamo = servicio("precancelarPrestamo");
export const anularPrestamo = servicio("anularPrestamo");
export const guardarVencimiento = servicio("guardarVencimiento");
export const pagarVencimiento = servicio("pagarVencimiento");
export const anularPagoVencimiento = servicio("anularPagoVencimiento");
export const eliminarVencimiento = servicio("eliminarVencimiento");
export const pagarDesdeLista = servicio("pagarDesdeLista");
export const cobrarDesdeLista = servicio("cobrarDesdeLista");
