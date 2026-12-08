/**
 * Materiales sueltos (arena, piedra, cascote, tierra, tosca…) y sus presentaciones.
 *
 * El material llega a granel (volquete / batea, se compra en toneladas) y se guarda en su unidad
 * base (por ejemplo m³). De ese granel se arman presentaciones —bolsones, bolsitas— que son
 * artículos propios con `presentacionDeId` = el material y lo que contienen (900 kg, 1 m³, 50 kg…).
 * Armar 30 bolsones descuenta del granel lo que contienen y suma 30 bolsones al stock; lo que se
 * vende de cada uno sale de su propio stock. Todo en funciones puras (calculadora incluida).
 */
import type { Producto, Unidad } from "./types";
import { factorUnidad, unidadesDe } from "./unidades";

const r4 = (n: number) => Math.round(n * 10000) / 10000;

type ConUnidades = Pick<Producto, "id" | "nombre" | "unidad" | "unidadAlternativa" | "factorAlternativa" | "pesoKg" | "conversiones">;
type Presentacion = ConUnidades & Pick<Producto, "presentacionDeId" | "presentacionCantidad" | "presentacionUnidad" | "activo">;

/** Unidades en las que se expresa el contenido de una presentación o se usa la calculadora. */
export const UNIDADES_CONTENIDO: Unidad[] = ["KG", "TN", "M3", "LT", "BOLSA", "UN"];

/**
 * Cuántas unidades base del material son `cantidad` `unidad` (null si no se puede convertir).
 * Además de las unidades del artículo, entiende litros ↔ m³.
 */
export function aUnidadBase(material: ConUnidades, cantidad: number, unidad: Unidad): number | null {
  const f = factorUnidad(material, unidad);
  if (f !== null) return cantidad * f;
  if (unidad === "LT") {
    const m3 = factorUnidad(material, "M3");
    if (m3 !== null) return (cantidad / 1000) * m3;
  }
  if (unidad === "M3") {
    const lt = factorUnidad(material, "LT");
    if (lt !== null) return cantidad * 1000 * lt;
  }
  return null;
}

/** Unidades base del material que ocupa 1 presentación (0,643 m³ para un bolsón de 900 kg de arena). */
export function contenidoEnBase(presentacion: Pick<Producto, "presentacionCantidad" | "presentacionUnidad">, material: ConUnidades): number | null {
  if (!presentacion.presentacionCantidad || !presentacion.presentacionUnidad) return null;
  const v = aUnidadBase(material, presentacion.presentacionCantidad, presentacion.presentacionUnidad);
  return v !== null && v > 0 ? v : null;
}

/** Presentaciones (activas) armadas desde un material. */
export function presentacionesDe<T extends Presentacion>(materialId: string, productos: T[]): T[] {
  return productos.filter((p) => p.presentacionDeId === materialId && p.activo !== false);
}

/** ¿Es un material del que se arman presentaciones? */
export function esMaterialSuelto(p: Pick<Producto, "id">, productos: Pick<Producto, "presentacionDeId" | "activo">[]): boolean {
  return productos.some((x) => x.presentacionDeId === p.id && x.activo !== false);
}

export interface OpcionUnidadCalc {
  /** Clave única: una unidad ("TN") o una presentación ("p:<productoId>") o una a medida ("c:<n>"). */
  clave: string;
  nombre: string;
  /** Unidades base del material por 1 de esta opción. */
  factor: number;
  esPresentacion?: boolean;
  productoId?: string;
}

const NOMBRE_UNIDAD: Partial<Record<Unidad, string>> = { UN: "unidades", BOLSA: "bolsas", M3: "m³", M2: "m²", ML: "metros", KG: "kg", LT: "litros", PALLET: "pallets", CAJA: "cajas", ROLLO: "rollos", PLACA: "placas", TN: "toneladas" };
export const nombreUnidad = (u: Unidad) => NOMBRE_UNIDAD[u] ?? u;

/** Todas las formas de expresar una cantidad del material: sus unidades y sus presentaciones. */
export function opcionesCalculadora(material: ConUnidades, productos: Presentacion[]): OpcionUnidadCalc[] {
  const out: OpcionUnidadCalc[] = [];
  const unidades = new Set<Unidad>(unidadesDe(material));
  if (aUnidadBase(material, 1, "LT") !== null) unidades.add("LT");
  if (aUnidadBase(material, 1, "M3") !== null) unidades.add("M3");
  for (const u of unidades) {
    const f = aUnidadBase(material, 1, u);
    if (f) out.push({ clave: u, nombre: u === material.unidad ? `${nombreUnidad(u)} (a granel)` : nombreUnidad(u), factor: f });
  }
  for (const pr of presentacionesDe(material.id, productos)) {
    const f = contenidoEnBase(pr, material);
    if (f) out.push({ clave: `p:${pr.id}`, nombre: pr.nombre, factor: f, esPresentacion: true, productoId: pr.id });
  }
  return out;
}

/** Convierte una cantidad entre dos opciones del mismo material. */
export function convertir(cantidad: number, desde: Pick<OpcionUnidadCalc, "factor">, hacia: Pick<OpcionUnidadCalc, "factor">): number {
  return (cantidad * desde.factor) / hacia.factor;
}

export interface LineaReparto {
  clave: string;
  /** Unidades base del material por 1 presentación. */
  factor: number;
  /** Cantidad pedida; `null` = "lo máximo que alcance con lo que queda". */
  cantidad: number | null;
}

export interface ResultadoReparto {
  lineas: { clave: string; cantidad: number; consumo: number }[];
  /** Lo que queda a granel (unidades base). Negativo = no alcanza. */
  sobrante: number;
  consumo: number;
  alcanza: boolean;
}

/**
 * Reparte una cantidad de material en presentaciones: las de cantidad fija primero, y las de
 * "lo máximo" se llenan en orden con lo que queda (número entero). Lo que sobra queda a granel.
 * Ej.: 35,46 m³ de arena → 30 bolsones de 900 kg + 100 bolsitas de 50 kg y quedan 12,6 m³ a granel.
 */
export function repartir(totalBase: number, lineas: LineaReparto[]): ResultadoReparto {
  let resto = totalBase;
  const out = lineas.map((l) => ({ clave: l.clave, cantidad: l.cantidad ?? 0, consumo: 0 }));
  lineas.forEach((l, i) => {
    if (l.cantidad === null || !(l.factor > 0)) return;
    out[i].consumo = r4(l.cantidad * l.factor);
    resto -= out[i].consumo;
  });
  lineas.forEach((l, i) => {
    if (l.cantidad !== null || !(l.factor > 0)) return;
    const n = resto > 0 ? Math.floor(r4(resto / l.factor) + 1e-9) : 0;
    out[i].cantidad = n;
    out[i].consumo = r4(n * l.factor);
    resto -= out[i].consumo;
  });
  const consumo = r4(out.reduce((a, l) => a + l.consumo, 0));
  return { lineas: out, sobrante: r4(totalBase - consumo), consumo, alcanza: totalBase - consumo > -1e-6 };
}

/** Cuántas presentaciones se pueden armar con una cantidad a granel (entero). */
export function alcanzaPara(totalBase: number, factor: number): number {
  return factor > 0 && totalBase > 0 ? Math.floor(r4(totalBase / factor) + 1e-9) : 0;
}

/** Valida las otras unidades y la presentación de un artículo antes de guardarlo. */
export function errorConversiones(
  data: Pick<Producto, "unidad" | "unidadAlternativa" | "conversiones" | "presentacionDeId" | "presentacionCantidad" | "presentacionUnidad"> & { id?: string },
  productos: (ConUnidades & Pick<Producto, "presentacionDeId">)[],
): string | null {
  const vistas = new Set<Unidad>();
  for (const c of data.conversiones ?? []) {
    if (c.unidad === data.unidad) return `La unidad ${nombreUnidad(c.unidad)} es la del artículo: no hace falta cargarla como otra unidad.`;
    if (c.unidad === data.unidadAlternativa) return `${nombreUnidad(c.unidad)} ya está cargada como la otra unidad del artículo.`;
    if (vistas.has(c.unidad)) return `La unidad ${nombreUnidad(c.unidad)} está repetida.`;
    if (!(c.equivale > 0)) return `Indicá cuánto equivale 1 ${nombreUnidad(c.unidad)}.`;
    vistas.add(c.unidad);
  }
  if (!data.presentacionDeId) return null;
  if (data.id && data.presentacionDeId === data.id) return "Un artículo no puede ser presentación de sí mismo.";
  const material = productos.find((p) => p.id === data.presentacionDeId);
  if (!material) return "El material a granel de la presentación no existe.";
  if (material.presentacionDeId) return `${material.nombre} ya es una presentación: elegí el material a granel.`;
  if (data.id && productos.some((p) => p.presentacionDeId === data.id)) return "Este artículo tiene presentaciones propias: no puede ser a la vez presentación de otro.";
  if (!(data.presentacionCantidad && data.presentacionCantidad > 0) || !data.presentacionUnidad) return "Indicá cuánto material contiene la presentación (ej. 900 kg).";
  if (aUnidadBase(material, data.presentacionCantidad, data.presentacionUnidad) === null)
    return `No se puede pasar ${nombreUnidad(data.presentacionUnidad)} a ${nombreUnidad(material.unidad)} de ${material.nombre}: cargá en ese artículo cuánto pesa 1 ${nombreUnidad(material.unidad)} o una equivalencia.`;
  return null;
}
