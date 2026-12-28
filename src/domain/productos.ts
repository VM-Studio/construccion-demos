import { normalizar } from "@/lib/utils";
import type { Producto, Rubro } from "./types";

/** Próximo código numérico de artículo para un rubro (prefijo del rubro + correlativo): `50319`. */
export function siguienteCodigoProducto(rubroId: string, productos: Producto[], rubros: Rubro[]): string {
  const r = rubros.find((x) => x.id === rubroId);
  if (!r) return "";
  const max = productos
    .filter((p) => p.rubroId === rubroId && /^\d+$/.test(p.codigo) && p.codigo.startsWith(r.prefijo))
    .reduce((m, p) => Math.max(m, Number(p.codigo)), 0);
  return max ? String(max + 1) : `${r.prefijo}001`;
}

/** Cantidad sugerida de reposición: mínimo × 2 − disponible, redondeado a pallet si corresponde. */
export function cantidadReposicion(p: Pick<Producto, "stockMinimo" | "unidadesPorPallet">, disponible: number, enTransito = 0): number {
  const base = p.stockMinimo * 2 - disponible - enTransito;
  if (base <= 0) return 0;
  if (p.unidadesPorPallet) return Math.ceil(base / p.unidadesPorPallet) * p.unidadesPorPallet;
  return Math.ceil(base);
}

/**
 * Qué tan bien coincide un artículo con lo buscado (0 = no va, 1 = todas las palabras exactas).
 * La palabra entera pesa más que un pedazo: "hierro 10" trae primero el HIERRO 10 MM y no el
 * código 20103 (que contiene "10").
 */
export function puntajeBusqueda(texto: string, busqueda: string): number {
  const t = normalizar(texto);
  const palabras = t.split(/\s+/);
  const buscadas = normalizar(busqueda).split(/\s+/).filter(Boolean);
  if (!buscadas.length) return 1;
  let suma = 0;
  for (const b of buscadas) {
    if (!t.includes(b)) return 0;
    suma += palabras.includes(b) ? 1 : palabras.some((p) => p.startsWith(b)) ? 0.8 : 0.5;
  }
  return suma / buscadas.length;
}
