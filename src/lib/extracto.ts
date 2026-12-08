/**
 * Lee el archivo de un extracto bancario tal como lo baja cada banco: CSV / TXT (con coma, punto y
 * coma o tabulador, en UTF-8 o Latin-1) o Excel .xlsx. Devuelve las filas como celdas sueltas; la
 * ubicación de los títulos y el reconocimiento de columnas está en `@/domain/conciliacion`.
 */
import Papa from "papaparse";

export type Fila = unknown[];

async function leerTexto(file: File): Promise<string> {
  const buf = await file.arrayBuffer();
  const utf8 = new TextDecoder("utf-8").decode(buf);
  // Muchos bancos exportan en Latin-1: si UTF-8 deja caracteres inválidos, se relee.
  return utf8.includes("�") ? new TextDecoder("latin1").decode(buf) : utf8;
}

function celda(v: unknown): unknown {
  if (v === null || v === undefined) return "";
  if (v instanceof Date) return v;
  if (typeof v === "object") {
    const o = v as { result?: unknown; text?: unknown; richText?: { text: string }[] };
    if (o.result !== undefined) return celda(o.result);
    if (Array.isArray(o.richText)) return o.richText.map((r) => r.text).join("");
    if (o.text !== undefined) return String(o.text);
  }
  return v;
}

/**
 * Separador del CSV. Los bancos suelen poner líneas de encabezado (nombre del banco, cuenta) antes
 * de los títulos y usan coma decimal, así que se elige el separador que más líneas parte en la
 * misma cantidad de columnas.
 */
export function detectarSeparador(texto: string): string {
  const lineas = texto.split(/\r?\n/).slice(0, 200).filter((l) => l.trim());
  let mejor = ",";
  let puntaje = -1;
  for (const sep of [";", "\t", ",", "|"]) {
    const cuentas = new Map<number, number>();
    for (const l of lineas) {
      const n = l.split(sep).length - 1;
      if (n > 0) cuentas.set(n, (cuentas.get(n) ?? 0) + 1);
    }
    const p = Math.max(0, ...[...cuentas].map(([n, veces]) => n * veces));
    if (p > puntaje) {
      puntaje = p;
      mejor = sep;
    }
  }
  return mejor;
}

export async function leerExtracto(file: File): Promise<Fila[]> {
  const nombre = file.name.toLowerCase();
  if (nombre.endsWith(".xls")) throw new Error("El archivo es .xls (Excel viejo): abrilo y guardalo como .xlsx o .csv.");
  if (nombre.endsWith(".xlsx") || nombre.endsWith(".xlsm")) {
    const ExcelJS = (await import("exceljs")).default;
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await file.arrayBuffer());
    const ws = wb.worksheets.find((w) => w.rowCount > 0);
    if (!ws) return [];
    const filas: Fila[] = [];
    ws.eachRow({ includeEmpty: true }, (row) => {
      const vals = Array.isArray(row.values) ? row.values.slice(1) : [];
      filas.push(vals.map(celda));
    });
    return filas;
  }
  const texto = (await leerTexto(file)).replace(/^﻿/, "");
  const r = Papa.parse<string[]>(texto, { skipEmptyLines: "greedy", delimiter: detectarSeparador(texto) });
  return r.data;
}
