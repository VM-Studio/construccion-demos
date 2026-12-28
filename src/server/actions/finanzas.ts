"use server";
/** Server actions del módulo finanzas (validación zod → actor de la sesión → servicio → revalidación). */
import type { AccionesNegocio } from "@/store/negocio";
import { correr } from "./correr";

export async function registrarCobranza(...args: Parameters<AccionesNegocio["registrarCobranza"]>) {
  return correr("registrarCobranza", args);
}

export async function registrarPagoProveedor(...args: Parameters<AccionesNegocio["registrarPagoProveedor"]>) {
  return correr("registrarPagoProveedor", args);
}

export async function cargarSaldoInicial(...args: Parameters<AccionesNegocio["cargarSaldoInicial"]>) {
  return correr("cargarSaldoInicial", args);
}

export async function ajustarSaldoBanco(...args: Parameters<AccionesNegocio["ajustarSaldoBanco"]>) {
  return correr("ajustarSaldoBanco", args);
}

export async function cambiarEstadoCheque(...args: Parameters<AccionesNegocio["cambiarEstadoCheque"]>) {
  return correr("cambiarEstadoCheque", args);
}

export async function anularCobranza(...args: Parameters<AccionesNegocio["anularCobranza"]>) {
  return correr("anularCobranza", args);
}

export async function modificarCobranza(...args: Parameters<AccionesNegocio["modificarCobranza"]>) {
  return correr("modificarCobranza", args);
}

export async function compensarCuentas(...args: Parameters<AccionesNegocio["compensarCuentas"]>) {
  return correr("compensarCuentas", args);
}

export async function anularPagoProveedor(...args: Parameters<AccionesNegocio["anularPagoProveedor"]>) {
  return correr("anularPagoProveedor", args);
}

export async function aplicarSaldoAFavor(...args: Parameters<AccionesNegocio["aplicarSaldoAFavor"]>) {
  return correr("aplicarSaldoAFavor", args);
}

export async function guardarCaja(...args: Parameters<AccionesNegocio["guardarCaja"]>) {
  return correr("guardarCaja", args);
}

export async function registrarMovimientoCaja(...args: Parameters<AccionesNegocio["registrarMovimientoCaja"]>) {
  return correr("registrarMovimientoCaja", args);
}

export async function transferirEntreCajas(...args: Parameters<AccionesNegocio["transferirEntreCajas"]>) {
  return correr("transferirEntreCajas", args);
}

export async function anularMovimientoCaja(...args: Parameters<AccionesNegocio["anularMovimientoCaja"]>) {
  return correr("anularMovimientoCaja", args);
}

export async function registrarArqueo(...args: Parameters<AccionesNegocio["registrarArqueo"]>) {
  return correr("registrarArqueo", args);
}

export async function registrarMovimientoBanco(...args: Parameters<AccionesNegocio["registrarMovimientoBanco"]>) {
  return correr("registrarMovimientoBanco", args);
}

export async function transferenciaTesoreria(...args: Parameters<AccionesNegocio["transferenciaTesoreria"]>) {
  return correr("transferenciaTesoreria", args);
}

export async function anularMovimientoBanco(...args: Parameters<AccionesNegocio["anularMovimientoBanco"]>) {
  return correr("anularMovimientoBanco", args);
}

export async function registrarConciliacion(...args: Parameters<AccionesNegocio["registrarConciliacion"]>) {
  return correr("registrarConciliacion", args);
}

export async function guardarPrestamo(...args: Parameters<AccionesNegocio["guardarPrestamo"]>) {
  return correr("guardarPrestamo", args);
}

export async function precancelarPrestamo(...args: Parameters<AccionesNegocio["precancelarPrestamo"]>) {
  return correr("precancelarPrestamo", args);
}

export async function anularPrestamo(...args: Parameters<AccionesNegocio["anularPrestamo"]>) {
  return correr("anularPrestamo", args);
}

export async function guardarVencimiento(...args: Parameters<AccionesNegocio["guardarVencimiento"]>) {
  return correr("guardarVencimiento", args);
}

export async function pagarVencimiento(...args: Parameters<AccionesNegocio["pagarVencimiento"]>) {
  return correr("pagarVencimiento", args);
}

export async function anularPagoVencimiento(...args: Parameters<AccionesNegocio["anularPagoVencimiento"]>) {
  return correr("anularPagoVencimiento", args);
}

export async function eliminarVencimiento(...args: Parameters<AccionesNegocio["eliminarVencimiento"]>) {
  return correr("eliminarVencimiento", args);
}

export async function pagarDesdeLista(...args: Parameters<AccionesNegocio["pagarDesdeLista"]>) {
  return correr("pagarDesdeLista", args);
}

export async function cobrarDesdeLista(...args: Parameters<AccionesNegocio["cobrarDesdeLista"]>) {
  return correr("cobrarDesdeLista", args);
}

export async function aplicarSaldoAFavorProveedor(...args: Parameters<AccionesNegocio["aplicarSaldoAFavorProveedor"]>) {
  return correr("aplicarSaldoAFavorProveedor", args);
}
