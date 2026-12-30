/**
 * Lectura de facturas de proveedores (PDF o foto): datos que se proponen en la carga para que el
 * usuario los controle. La lectura la hace el servidor (IA si está configurada; si no, el texto del
 * PDF con las reglas de este archivo). Acá: el formato del resultado, el parseo del texto y el
 * cruce de las líneas con los artículos del sistema.
 */
import { round2 } from "@/lib/redondeo";
import type { Percepcion } from "./types";

export interface LineaLeida {
  codigo?: string;
  descripcion: string;
  cantidad: number;
  unidad?: string;
  precioUnitario: number;
  bonificacionPct?: number;
  total?: number;
}

export interface FacturaLeida {
  /** "FC A 0007-00649572" o lo que se pudo leer. */
  numero?: string;
  letra?: string;
  fecha?: string;
  vencimiento?: string;
  plazoPagoDias?: number;
  cuitEmisor?: string;
  razonSocialEmisor?: string;
  remito?: string;
  items: LineaLeida[];
  /** Flete, seguro y otros conceptos gravados. */
  otrosConceptos?: number;
  /** Neto gravado (subtotal antes de IVA). */
  netoGravado?: number;
  ivaPct?: number;
  iva?: number;
  percepciones: Percepcion[];
  total?: number;
}

export interface ResultadoLectura {
  fuente: "IA" | "TEXTO";
  datos: FacturaLeida;
  /** Campos que no se pudieron leer o avisos para revisar. */
  avisos: string[];
}

/** Número en cualquier formato de factura: "1.992.674,68", "1992674.68", "418.461,68", "0,10". */
export function numeroFactura(s: string): number | undefined {
  const t = s.replace(/[^\d.,-]/g, "");
  if (!/\d/.test(t)) return undefined;
  const coma = t.lastIndexOf(",");
  const punto = t.lastIndexOf(".");
  let n: number;
  if (coma >= 0 && punto >= 0) n = coma > punto ? Number(t.replace(/\./g, "").replace(",", ".")) : Number(t.replace(/,/g, ""));
  else if (coma >= 0) n = Number(t.replace(/\./g, "").replace(",", "."));
  else if (punto >= 0) {
    const partes = t.split(".");
    // Un solo punto con 1-2 decimales: decimal ("1992674.68"); si no, separador de miles ("5.900").
    n = partes.length === 2 && partes[1].length <= 2 ? Number(t) : Number(t.replace(/\./g, ""));
  } else n = Number(t);
  return Number.isFinite(n) ? n : undefined;
}

const NUM = String.raw`(-?\d[\d.,]*\d|\d)`;

function fechaISO(d: string, m: string, y: string): string | undefined {
  const yy = Number(y.length === 2 ? `20${y}` : y);
  const f = new Date(yy, Number(m) - 1, Number(d), 12);
  return f.getMonth() === Number(m) - 1 ? f.toISOString() : undefined;
}

function buscar(texto: string, re: RegExp): RegExpExecArray | null {
  return re.exec(texto);
}

function ultimo(texto: string, re: RegExp): RegExpExecArray | null {
  const g = new RegExp(re.source, re.flags.includes("g") ? re.flags : `${re.flags}g`);
  let m: RegExpExecArray | null;
  let u: RegExpExecArray | null = null;
  while ((m = g.exec(texto))) u = m;
  return u;
}

/**
 * Lee los datos de una factura argentina desde el texto de su PDF (sin IA). Encuentra los totales
 * (subtotal, IVA, percepciones IIBB, flete, total), número, fechas y plazo; las líneas, si el PDF
 * las trae en orden.
 */
export function parsearTextoFactura(textoOriginal: string): FacturaLeida {
  const texto = textoOriginal.replace(/ /g, " ").replace(/[ \t]+/g, " ");
  const plano = texto.replace(/\s*\n\s*/g, " ");
  const r: FacturaLeida = { items: [], percepciones: [] };

  const nro = buscar(plano, /(?:FACTURA|Factura|FC|Comprobante)[^\d]{0,40}?\b([ABCM])?\b[^\d]{0,15}?(\d{4,5})\s*-\s*(\d{8})/) ?? buscar(plano, /N[º°o]?\s*(?:de\s*)?(?:Factura|Comp\.?)[^\d]{0,15}(\d{4,5})\s*-\s*(\d{8})/i);
  if (nro) {
    const [pv, num] = nro.length === 4 ? [nro[2], nro[3]] : [nro[1], nro[2]];
    const letra = nro.length === 4 ? nro[1] : undefined;
    if (letra) r.letra = letra;
    r.numero = `FC ${letra ? `${letra} ` : ""}${pv.padStart(4, "0")}-${num}`;
  }
  const letraSuelta = buscar(plano, /\bFACTURA\s+([ABCM])\b/);
  if (!r.letra && letraSuelta) r.letra = letraSuelta[1];

  const remito = buscar(plano, /Remito\s*(?:N[º°o]?)?\s*:?\s*(\d{4,5}\s*-\s*\d{8})/i);
  if (remito) r.remito = remito[1].replace(/\s/g, "");

  const fecha = buscar(plano, /Fecha(?:\s*de\s*emisi[oó]n)?\s*:?\s*(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})/i);
  if (fecha) r.fecha = fechaISO(fecha[1], fecha[2], fecha[3]);
  const vto = buscar(plano, /(?:F\.?\s*Vto|Vencimiento|Vto\.?)\s*:?\s*(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})/i);
  if (vto) r.vencimiento = fechaISO(vto[1], vto[2], vto[3]);
  const plazo = buscar(plano, /(\d{1,3})\s*d[ií]as(?:\s*(?:fecha|f\.?\s*f\.?|de\s*fecha))?/i);
  if (plazo && /pago|condici/i.test(plano.slice(Math.max(0, plazo.index - 60), plazo.index))) r.plazoPagoDias = Number(plazo[1]);

  const cuits = [...plano.matchAll(/\b(\d{2})-?(\d{8})-?(\d)\b/g)].map((m) => `${m[1]}-${m[2]}-${m[3]}`);
  if (cuits.length) r.cuitEmisor = cuits[0];

  const sub = ultimo(plano, new RegExp(String.raw`Sub\s*-?\s*Total(?:\s*(?:ARS|\$))?\s*${NUM}`, "i"));
  if (sub) r.netoGravado = numeroFactura(sub[1]);
  const neto = buscar(plano, new RegExp(String.raw`(?:Importe\s*)?Neto\s*Gravado\s*:?\s*(?:\$\s*)?${NUM}`, "i"));
  if (neto) r.netoGravado = numeroFactura(neto[1]);

  const iva = buscar(plano, new RegExp(String.raw`\bI\.?V\.?A\.?(?:\s*Inscripto)?\s*${NUM}\s*%\s*(?:\$\s*)?${NUM}`, "i"));
  if (iva) {
    r.ivaPct = numeroFactura(iva[1]);
    r.iva = numeroFactura(iva[2]);
  }

  const flete = buscar(plano, new RegExp(String.raw`Flete\s*(?:ARS|\$)?\s*${NUM}`, "i"));
  const fleteImp = flete ? numeroFactura(flete[1]) : undefined;
  if (fleteImp && fleteImp > 0) r.otrosConceptos = fleteImp;

  const perc = (concepto: Percepcion["concepto"], nombre: string) => {
    const m = buscar(plano, new RegExp(String.raw`Perc(?:ep)?(?:ci[oó]n)?\.?\s*(?:de\s*)?(?:I\.?I\.?B\.?B\.?|Ing(?:resos)?\.?\s*Brutos)\s*(?:${nombre})\s*:?\s*(?:${NUM}\s*%\s*)?(?:\$\s*)?${NUM}`, "i"));
    if (!m) return;
    const importe = numeroFactura(m[2]);
    if (importe && importe > 0) r.percepciones.push({ concepto, alicuota: m[1] ? numeroFactura(m[1]) : undefined, importe });
  };
  perc("IIBB_BA", String.raw`Bs\.?\s*As\.?|BA\b|PBA|Buenos\s*Aires|ARBA`);
  perc("IIBB_CABA", String.raw`Cap\.?\s*Fed\.?|CABA|C\.A\.B\.A\.|AGIP|Capital`);
  const percIva = buscar(plano, new RegExp(String.raw`Perc(?:ep)?(?:ci[oó]n)?\.?\s*(?:de\s*)?I\.?V\.?A\.?\s*:?\s*(?:${NUM}\s*%\s*)?(?:\$\s*)?${NUM}`, "i"));
  if (percIva) {
    const importe = numeroFactura(percIva[2]);
    if (importe && importe > 0) r.percepciones.push({ concepto: "IVA", alicuota: percIva[1] ? numeroFactura(percIva[1]) : undefined, importe });
  }

  const total = ultimo(plano, new RegExp(String.raw`\bTOTAL\b(?!\s*(?:neto|gravado|bonif))\s*(?:ARS)?\s*\$?\s*${NUM}`, "i"));
  if (total) r.total = numeroFactura(total[1]);

  // Líneas: código, cantidad, unidad, descripción, precio unitario, total.
  // El total de la línea es opcional (a veces viene cortado): solo se usa si cierra con cantidad × precio.
  for (const m of texto.matchAll(/(?:^|\n)\s*(\d{3,})\s+(\d[\d.,]*)\s+(UN|U|KG|TN|M|ML|M2|M3|BOL|LT|BL|PZA|CJ)\s+(.+?)\s+(\d[\d.,]*\d)(?:\s+(\d[\d.,]*))?\s*(?=\n|$)/gi)) {
    const cantidad = numeroFactura(m[2]);
    const precioUnitario = numeroFactura(m[5]);
    const tot = m[6] ? numeroFactura(m[6]) : undefined;
    const cierra = tot !== undefined && cantidad !== undefined && precioUnitario !== undefined && Math.abs(cantidad * precioUnitario - tot) <= Math.max(1, tot * 0.02);
    if (cantidad && precioUnitario) r.items.push({ codigo: m[1], cantidad, unidad: m[3].toUpperCase(), descripcion: m[4].trim(), precioUnitario, total: cierra ? tot : undefined });
  }

  // Si falta el neto pero están el total y los impuestos, se deduce.
  if (r.netoGravado === undefined && r.total !== undefined) {
    const imp = (r.iva ?? 0) + r.percepciones.reduce((a, p) => a + p.importe, 0);
    if (imp > 0) r.netoGravado = round2(r.total - imp);
  }
  return r;
}

const normalizar = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9/ ]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 1);

/**
 * Artículo del sistema que mejor coincide con una línea leída: por código (propio o del proveedor)
 * o por palabras de la descripción. Devuelve undefined si nada se parece lo suficiente.
 */
export function emparejarArticulo<P extends { id: string; codigo: string; nombre: string; codigoProveedor?: string; proveedorHabitualId?: string; activo?: boolean }>(
  linea: Pick<LineaLeida, "codigo" | "descripcion">,
  productos: P[],
  proveedorId?: string,
): P | undefined {
  const activos = productos.filter((p) => p.activo !== false);
  if (linea.codigo) {
    const c = linea.codigo.trim().toLowerCase();
    const porCodigo = activos.find((p) => p.codigoProveedor?.trim().toLowerCase() === c) ?? activos.find((p) => p.codigo.trim().toLowerCase() === c);
    if (porCodigo) return porCodigo;
  }
  const palabras = normalizar(linea.descripcion);
  if (!palabras.length) return undefined;
  let mejor: { p: P; score: number } | undefined;
  for (const p of activos) {
    const nombre = new Set(normalizar(p.nombre));
    let comunes = 0;
    for (const w of palabras) if (nombre.has(w)) comunes++;
    if (!comunes) continue;
    let score = comunes / Math.max(palabras.length, nombre.size);
    if (proveedorId && p.proveedorHabitualId === proveedorId) score += 0.15;
    if (!mejor || score > mejor.score) mejor = { p, score };
  }
  return mejor && mejor.score >= 0.34 ? mejor.p : undefined;
}
