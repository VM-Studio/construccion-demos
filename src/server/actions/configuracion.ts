"use server";
/** Server actions del módulo configuracion (validación zod → actor de la sesión → servicio → revalidación). */
import type { AccionesNegocio } from "@/store/negocio";
import { correr } from "./correr";

export async function actualizarConfig(...args: Parameters<AccionesNegocio["actualizarConfig"]>) {
  return correr("actualizarConfig", args);
}

export async function actualizarEmpresa(...args: Parameters<AccionesNegocio["actualizarEmpresa"]>) {
  return correr("actualizarEmpresa", args);
}

export async function guardarSucursal(...args: Parameters<AccionesNegocio["guardarSucursal"]>) {
  return correr("guardarSucursal", args);
}

export async function guardarUsuario(...args: Parameters<AccionesNegocio["guardarUsuario"]>) {
  return correr("guardarUsuario", args);
}

export async function guardarUnidadNegocio(...args: Parameters<AccionesNegocio["guardarUnidadNegocio"]>) {
  return correr("guardarUnidadNegocio", args);
}

export async function establecerNumeroInicial(...args: Parameters<AccionesNegocio["establecerNumeroInicial"]>) {
  return correr("establecerNumeroInicial", args);
}

export async function guardarMotivosAjuste(...args: Parameters<AccionesNegocio["guardarMotivosAjuste"]>) {
  return correr("guardarMotivosAjuste", args);
}

export async function registrarEvento(...args: Parameters<AccionesNegocio["registrarEvento"]>) {
  return correr("registrarEvento", args);
}

export async function guardarTiposCliente(...args: Parameters<AccionesNegocio["guardarTiposCliente"]>) {
  return correr("guardarTiposCliente", args);
}

export async function guardarRazonSocial(...args: Parameters<AccionesNegocio["guardarRazonSocial"]>) {
  return correr("guardarRazonSocial", args);
}

export async function eliminarRazonSocial(...args: Parameters<AccionesNegocio["eliminarRazonSocial"]>) {
  return correr("eliminarRazonSocial", args);
}

export async function guardarBanco(...args: Parameters<AccionesNegocio["guardarBanco"]>) {
  return correr("guardarBanco", args);
}

export async function eliminarBanco(...args: Parameters<AccionesNegocio["eliminarBanco"]>) {
  return correr("eliminarBanco", args);
}

export async function guardarDeposito(...args: Parameters<AccionesNegocio["guardarDeposito"]>) {
  return correr("guardarDeposito", args);
}

export async function eliminarSucursal(...args: Parameters<AccionesNegocio["eliminarSucursal"]>) {
  return correr("eliminarSucursal", args);
}

export async function eliminarDeposito(...args: Parameters<AccionesNegocio["eliminarDeposito"]>) {
  return correr("eliminarDeposito", args);
}
