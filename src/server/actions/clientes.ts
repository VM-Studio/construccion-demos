"use server";
/** Server actions del módulo clientes (validación zod → actor de la sesión → servicio → revalidación). */
import type { AccionesNegocio } from "@/store/negocio";
import { correr } from "./correr";

export async function guardarCliente(...args: Parameters<AccionesNegocio["guardarCliente"]>) {
  return correr("guardarCliente", args);
}

export async function guardarObra(...args: Parameters<AccionesNegocio["guardarObra"]>) {
  return correr("guardarObra", args);
}

export async function importarClientes(...args: Parameters<AccionesNegocio["importarClientes"]>) {
  return correr("importarClientes", args);
}

export async function asignarClientesVendedor(...args: Parameters<AccionesNegocio["asignarClientesVendedor"]>) {
  return correr("asignarClientesVendedor", args);
}

export async function marcarVendedor(...args: Parameters<AccionesNegocio["marcarVendedor"]>) {
  return correr("marcarVendedor", args);
}

export async function eliminarCliente(...args: Parameters<AccionesNegocio["eliminarCliente"]>) {
  return correr("eliminarCliente", args);
}
