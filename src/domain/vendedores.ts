/**
 * Vendedores: los usuarios con rol Ventas y los que se marcan como vendedores (un dueño o alguien de
 * administración que también vende). A cada vendedor se le asignan clientes (`Cliente.vendedorId`):
 * las ventas nuevas de esos clientes salen a su nombre.
 */
import type { Cliente, NotaPedido, Usuario } from "./types";
import { ventaNeta } from "./ventas";

export function esVendedor(u: Pick<Usuario, "rol" | "esVendedor">): boolean {
  return u.rol === "VENTAS" || !!u.esVendedor;
}

/** Vendedores activos y, además, los usuarios de `incluir` (el elegido actualmente, quien carga la venta). */
export function vendedores(usuarios: Usuario[], incluir?: string | (string | undefined)[]): Usuario[] {
  const extra = new Set((Array.isArray(incluir) ? incluir : [incluir]).filter(Boolean) as string[]);
  return usuarios.filter((u) => (u.activo && esVendedor(u)) || extra.has(u.id)).sort((a, b) => a.nombre.localeCompare(b.nombre));
}

/** Opciones de selector de vendedor: "Sin asignar" (o el texto de `vacio`) + vendedores. */
export function opcionesVendedor(usuarios: Usuario[], incluir?: string | (string | undefined)[], vacio = "Sin asignar"): { value: string; label: string }[] {
  return [{ value: "", label: vacio }, ...vendedores(usuarios, incluir).map((u) => ({ value: u.id, label: [u.nombre, u.apellido].filter(Boolean).join(" ") }))];
}

export interface ResumenVendedor {
  vendedor: Usuario;
  clientes: Cliente[];
  /** Ventas del período (notas de pedido confirmadas, no anuladas). */
  ventas: number;
  cantidadVentas: number;
}

/** Clientes asignados y ventas de cada vendedor en el período [desde, hasta] (fechas ISO). */
export function resumenVendedores(usuarios: Usuario[], clientes: Cliente[], notas: NotaPedido[], desde: string, hasta: string): ResumenVendedor[] {
  return vendedores(usuarios).map((v) => {
    const vs = notas.filter((n) => n.vendedorId === v.id && n.estado !== "BORRADOR" && n.estado !== "ANULADA" && n.fecha >= desde && n.fecha <= hasta);
    return { vendedor: v, clientes: clientes.filter((c) => c.vendedorId === v.id), ventas: vs.reduce((a, n) => a + ventaNeta(n).total, 0), cantidadVentas: vs.length };
  });
}
