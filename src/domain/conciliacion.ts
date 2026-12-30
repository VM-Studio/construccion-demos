/**
 * Conciliación bancaria: el extracto que se baja del banco (Excel o CSV) contra lo registrado en
 * el sistema. Cada banco exporta con otro formato, así que primero se ubica la fila de títulos y
 * se reconocen las columnas (fecha, concepto, importe o débito / crédito, saldo); si no se
 * reconocen se eligen a mano. Después cada línea del extracto se busca en los movimientos del
 * banco en el sistema:
 * - OK: mismo sentido e importe, con fecha cercana;
 * - DIFERENCIA: mismo sentido y fecha cercana pero otro importe (ej. entraron 18,8 de 20: el banco
 *   descontó un impuesto) — se muestra el desvío;
 * - SOLO_BANCO: no está en el sistema (impuesto al cheque, comisiones, IVA…) — se puede registrar.
 * Lo del sistema que no aparece en el extracto queda en "sin extracto". Todo en funciones puras.
 */
import { round2 as r2 } from "@/lib/redondeo";
import type { EstadoLineaConciliacion } from "./types";
import type { MovBanco } from "./tesoreria";

const sinAcentos = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();

export interface LineaExtracto {
  /** ISO (mediodía, hora local). */
  fecha: string;
  descripcion: string;
  /** Con signo: positivo entra, negativo sale. */
  importe: number;
  saldo?: number;
}

export interface MapeoColumnas {
  fecha: number;
  descripcion: number;
  /** Una sola columna con signo… */
  importe?: number;
  /** …o débito y crédito por separado. */
  debito?: number;
  credito?: number;
  saldo?: number;
}

const SINONIMOS: Record<keyof MapeoColumnas, string[]> = {
  fecha: ["fecha", "fecha mov", "fecha movimiento", "fecha de movimiento", "fecha operacion", "fecha valor", "release_date", "date", "dia"],
  descripcion: ["descripcion", "concepto", "detalle", "movimiento", "leyenda", "referencia", "transaction_type", "description", "descripcion del movimiento", "observaciones"],
  importe: ["importe", "monto", "importe en pesos", "transaction_net_amount", "net_amount", "amount", "valor", "importe $"],
  debito: ["debito", "debitos", "debe", "egreso", "egresos", "salida", "retiro", "importe debito", "debito $"],
  credito: ["credito", "creditos", "haber", "ingreso", "ingresos", "entrada", "deposito", "importe credito", "credito $"],
  saldo: ["saldo", "saldo parcial", "partial_balance", "balance", "saldo $"],
};

/** Reconoce las columnas por su título (con o sin acentos, mayúsculas, etc.). */
export function detectarColumnas(titulos: string[]): Partial<MapeoColumnas> {
  const t = titulos.map((x) => sinAcentos(String(x ?? "")));
  const out: Partial<MapeoColumnas> = {};
  const usada = new Set<number>();
  // Primero coincidencias exactas, después "contiene".
  for (const modo of ["exacto", "contiene"] as const)
    for (const k of Object.keys(SINONIMOS) as (keyof MapeoColumnas)[]) {
      if (out[k] !== undefined) continue;
      const i = t.findIndex((x, j) => !usada.has(j) && x && SINONIMOS[k].some((s) => (modo === "exacto" ? x === s : x.includes(s))));
      if (i >= 0) {
        out[k] = i;
        usada.add(i);
      }
    }
  return out;
}

/** ¿Alcanza el mapeo para leer el extracto? */
export function mapeoCompleto(m: Partial<MapeoColumnas>): m is MapeoColumnas {
  return m.fecha !== undefined && m.descripcion !== undefined && (m.importe !== undefined || m.debito !== undefined || m.credito !== undefined);
}

/** Fila de títulos: la primera (de las 40 primeras) donde se reconocen fecha e importe. */
export function encontrarEncabezado(filas: unknown[][]): number {
  for (let i = 0; i < Math.min(filas.length, 40); i++) if (mapeoCompleto(detectarColumnas(filas[i].map((x) => String(x ?? ""))))) return i;
  return -1;
}

/** "1.234,56" · "-1.234,56" · "(1.234,56)" · "1,234.56" · "$ 1.234" · número → número. */
export function parsearImporte(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  let s = String(v ?? "").trim();
  if (!s) return null;
  let neg = false;
  if (/^\(.*\)$/.test(s)) {
    neg = true;
    s = s.slice(1, -1);
  }
  if (s.endsWith("-")) {
    neg = true;
    s = s.slice(0, -1);
  }
  s = s.replace(/[^\d,.-]/g, "");
  if (s.startsWith("-")) {
    neg = !neg;
    s = s.slice(1);
  }
  if (!s) return null;
  const coma = s.lastIndexOf(",");
  const punto = s.lastIndexOf(".");
  if (coma > punto) s = s.replace(/\./g, "").replace(",", ".");
  else if (punto > coma && coma >= 0) s = s.replace(/,/g, "");
  else if (punto >= 0 && coma < 0 && /^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, "");
  const n = Number(s);
  return Number.isFinite(n) ? (neg ? -n : n) : null;
}

/** dd/mm/aaaa, dd-mm-aa, aaaa-mm-dd (con hora o sin), serial de Excel o Date → ISO al mediodía. */
export function parsearFecha(v: unknown): string | null {
  const mediodia = (y: number, m: number, d: number) => {
    if (!(y > 1900 && m >= 1 && m <= 12 && d >= 1 && d <= 31)) return null;
    return new Date(y, m - 1, d, 12).toISOString();
  };
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : mediodia(v.getFullYear(), v.getMonth() + 1, v.getDate());
  if (typeof v === "number" && v > 20000 && v < 80000) {
    const d = new Date(Date.UTC(1899, 11, 30) + Math.floor(v) * 86_400_000);
    return mediodia(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
  }
  const s = String(v ?? "").trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return mediodia(+m[1], +m[2], +m[3]);
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})/);
  if (m) return mediodia(m[3].length === 2 ? 2000 + +m[3] : +m[3], +m[2], +m[1]);
  return null;
}

/** Arma las líneas del extracto desde las filas (después de la de títulos). Las que no se pueden leer se cuentan. */
export function lineasDesdeFilas(filas: unknown[][], encabezado: number, mapeo: MapeoColumnas): { lineas: LineaExtracto[]; descartadas: number } {
  const lineas: LineaExtracto[] = [];
  let descartadas = 0;
  for (const f of filas.slice(encabezado + 1)) {
    if (!f || f.every((x) => String(x ?? "").trim() === "")) continue;
    const fecha = parsearFecha(f[mapeo.fecha]);
    let importe: number | null = null;
    if (mapeo.importe !== undefined) importe = parsearImporte(f[mapeo.importe]);
    else {
      const deb = mapeo.debito !== undefined ? parsearImporte(f[mapeo.debito]) : null;
      const cre = mapeo.credito !== undefined ? parsearImporte(f[mapeo.credito]) : null;
      if (deb !== null || cre !== null) importe = (cre ? Math.abs(cre) : 0) - (deb ? Math.abs(deb) : 0);
    }
    if (!fecha || importe === null || Math.abs(importe) < 0.005) {
      descartadas++;
      continue;
    }
    const saldo = mapeo.saldo !== undefined ? parsearImporte(f[mapeo.saldo]) : null;
    lineas.push({ fecha, descripcion: String(f[mapeo.descripcion] ?? "").trim() || "(sin concepto)", importe: r2(importe), ...(saldo !== null ? { saldo: r2(saldo) } : {}) });
  }
  return { lineas: lineas.sort((a, b) => a.fecha.localeCompare(b.fecha)), descartadas };
}

/** Categoría sugerida para lo que está en el banco y no en el sistema. */
export function categoriaSugerida(descripcion: string, importe: number): string {
  const d = sinAcentos(descripcion);
  if (/25\.?413|imp.*(deb|cred)|impuesto.*(cheque|debito|credito)|idc|ley 25/.test(d)) return "Impuesto a los débitos y créditos";
  if (/iva/.test(d)) return "IVA bancario";
  if (/percep|retenc|iibb|ingresos brutos|sircreb/.test(d)) return "Percepciones y retenciones";
  if (/sello/.test(d)) return "Impuesto de sellos";
  if (/comis|mantenim|cargo|servicio|paquete/.test(d)) return "Comisiones bancarias";
  if (/interes/.test(d)) return importe > 0 ? "Intereses ganados" : "Intereses";
  return importe > 0 ? "Ingreso sin identificar" : "Gastos bancarios";
}

export interface ResultadoLinea extends LineaExtracto {
  estado: EstadoLineaConciliacion;
  movimientoClave?: string;
  /** Extracto − sistema (DIFERENCIA). */
  diferencia?: number;
  categoria?: string;
}

export interface ResultadoConciliacion {
  lineas: ResultadoLinea[];
  /** Del sistema, en el período del extracto, sin línea en el extracto. */
  sinExtracto: MovBanco[];
  totalExtracto: number;
  totalSistema: number;
  desde: string;
  hasta: string;
}

const dias = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / 86_400_000;

/**
 * Cruza el extracto con los movimientos del banco en el sistema. `toleranciaDias`: cuántos días
 * de diferencia se aceptan (acreditaciones del día siguiente); `toleranciaPct`: hasta qué
 * desvío de importe se considera el mismo movimiento con diferencia (impuestos, comisiones).
 */
export function conciliar(lineas: LineaExtracto[], movimientos: MovBanco[], opts: { toleranciaDias?: number; toleranciaPct?: number } = {}): ResultadoConciliacion {
  const tolD = opts.toleranciaDias ?? 3;
  const tolP = opts.toleranciaPct ?? 0.1;
  const orden = [...lineas].sort((a, b) => a.fecha.localeCompare(b.fecha));
  const desde = orden[0]?.fecha ?? "";
  const hasta = orden.at(-1)?.fecha ?? "";
  const desdeDia = desde ? new Date(Date.parse(desde) - tolD * 86_400_000).toISOString() : "";
  const hastaDia = hasta ? new Date(Date.parse(hasta) + tolD * 86_400_000).toISOString() : "";
  const candidatos = movimientos.filter((m) => !m.aDebitar && (!desdeDia || m.fecha >= desdeDia) && (!hastaDia || m.fecha <= hastaDia));
  const usados = new Set<string>();
  const res: ResultadoLinea[] = orden.map((l) => ({ ...l, estado: "SOLO_BANCO" as EstadoLineaConciliacion }));

  const buscar = (l: LineaExtracto, ok: (m: MovBanco) => boolean) =>
    candidatos
      .filter((m) => !usados.has(m.clave) && Math.sign(l.importe) === m.signo && dias(l.fecha, m.fecha) <= tolD && ok(m))
      .sort((a, b) => dias(l.fecha, a.fecha) - dias(l.fecha, b.fecha) || Math.abs(Math.abs(l.importe) - a.importe) - Math.abs(Math.abs(l.importe) - b.importe))[0];

  // 1. Mismo importe.
  res.forEach((l) => {
    const m = buscar(l, (x) => Math.abs(Math.abs(l.importe) - x.importe) <= 0.01);
    if (!m) return;
    usados.add(m.clave);
    Object.assign(l, { estado: "OK", movimientoClave: m.clave });
  });
  // 2. Importe parecido: mismo movimiento con desvío.
  res.forEach((l) => {
    if (l.estado !== "SOLO_BANCO") return;
    const m = buscar(l, (x) => Math.abs(Math.abs(l.importe) - x.importe) <= Math.max(1, x.importe * tolP));
    if (!m) return;
    usados.add(m.clave);
    Object.assign(l, { estado: "DIFERENCIA", movimientoClave: m.clave, diferencia: r2(l.importe - m.signo * m.importe) });
  });
  for (const l of res) if (l.estado === "SOLO_BANCO") l.categoria = categoriaSugerida(l.descripcion, l.importe);

  // Lo cruzado con una línea del extracto cuenta aunque en el sistema tenga fecha de un día antes o después.
  const enPeriodo = movimientos.filter((m) => usados.has(m.clave) || !m.aDebitar && (!desde || m.fecha.slice(0, 10) >= desde.slice(0, 10)) && (!hasta || m.fecha.slice(0, 10) <= hasta.slice(0, 10)));
  return {
    lineas: res,
    sinExtracto: enPeriodo.filter((m) => !usados.has(m.clave)),
    totalExtracto: r2(res.reduce((a, l) => a + l.importe, 0)),
    totalSistema: r2(enPeriodo.reduce((a, m) => a + m.signo * m.importe, 0)),
    desde,
    hasta,
  };
}

/** Lo que se registraría en el sistema para que coincida: diferencias y líneas solo del banco. */
export function ajustesSugeridos(r: ResultadoConciliacion): { indice: number; importe: number; concepto: string; categoria: string }[] {
  return r.lineas.flatMap((l, i) =>
    l.estado === "SOLO_BANCO"
      ? [{ indice: i, importe: l.importe, concepto: l.descripcion, categoria: l.categoria ?? categoriaSugerida(l.descripcion, l.importe) }]
      : l.estado === "DIFERENCIA" && l.diferencia
        ? [{ indice: i, importe: l.diferencia, concepto: `Diferencia: ${l.descripcion}`, categoria: categoriaSugerida(l.descripcion, l.diferencia) }]
        : [],
  );
}
