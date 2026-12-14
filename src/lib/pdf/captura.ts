/**
 * PDF A4 a partir de un documento ya dibujado en pantalla (el mismo de la vista previa de
 * impresión): se clona fuera de la vista a 210 mm de ancho, se copian los estilos calculados,
 * las imágenes y la tipografía, se dibuja con SVG foreignObject en un canvas y se arma el PDF
 * cortando las páginas entre filas o bloques (nunca por la mitad de un renglón).
 * Sin dependencias nuevas: jsPDF ya está en el proyecto. Se carga con import dinámico.
 */
import { jsPDF } from "jspdf";
import { tramosDePagina } from "./paginas";

/** 210 mm a 96 ppp. */
const ANCHO_PX = 794;
const ESCALA = 2;
const MARGEN_MM = 8;

export async function pdfDesdeElemento(origen: HTMLElement): Promise<Blob> {
  const contenedor = document.createElement("div");
  contenedor.setAttribute("aria-hidden", "true");
  Object.assign(contenedor.style, { position: "fixed", left: "-100000px", top: "0", width: `${ANCHO_PX}px`, pointerEvents: "none", zIndex: "-1" });
  const clon = origen.cloneNode(true) as HTMLElement;
  clon.removeAttribute("class");
  Object.assign(clon.style, { width: `${ANCHO_PX}px`, maxWidth: "none", margin: "0", background: "#fff" });
  contenedor.appendChild(clon);
  document.body.appendChild(contenedor);
  try {
    await esperarImagenes(clon);
    fijarInterlineados(clon);
    // Marca al final (fuera de las páginas): sirve para medir dónde la dibuja de verdad el navegador.
    const marca = document.createElement("div");
    Object.assign(marca.style, { height: "4px", margin: "0", padding: "0", border: "0", background: COLOR_MARCA });
    clon.appendChild(marca);
    await new Promise((r) => requestAnimationFrame(() => r(null)));
    const alto = Math.ceil(clon.getBoundingClientRect().height);
    const marcaVivo = marca.getBoundingClientRect().top - clon.getBoundingClientRect().top;
    const { cortes, finContenido } = posiblesCortes(clon);
    const familias = new Set<string>();
    const base = new EstilosBase();
    const clases = new Map<string, string>();
    let copia: Node;
    try {
      copia = copiarConEstilos(clon, familias, base, clases);
    } finally {
      base.cerrar();
    }
    const hojaDeEstilos = [...clases].map(([css, c]) => `.${c}{${css}}`).join("\n");
    const imagenes = separarImagenes(clon, copia);
    const fuentes = await cssFuentes(familias);
    // Margen extra abajo: si el navegador dibuja el documento un poco más largo, la marca entra igual.
    const altoSvg = Math.ceil(alto * 1.03) + 100;
    const svg = prepararSvg(copia, ANCHO_PX, altoSvg, `${fuentes}\n${hojaDeEstilos}`);
    try {
      const factor = await calibrar(svg, ANCHO_PX, altoSvg, marcaVivo);
      // Se pagina hasta el último texto o imagen: el margen de abajo no abre una hoja en blanco.
      return await armarPdf(svg, imagenes, ANCHO_PX, altoSvg, Math.min(alto, finContenido), cortes, factor);
    } finally {
      svg.liberar();
    }
  } finally {
    contenedor.remove();
  }
}

async function esperarImagenes(raiz: HTMLElement) {
  await Promise.all(
    [...raiz.querySelectorAll("img")].map((img) => {
      img.loading = "eager";
      return img.complete ? Promise.resolve() : img.decode().catch(() => undefined);
    }),
  );
}

/**
 * Posiciones (px desde arriba) donde se puede cortar la página sin partir un renglón, y dónde
 * termina el contenido visible (último texto o imagen, con un poco de aire).
 */
function posiblesCortes(raiz: HTMLElement): { cortes: number[]; finContenido: number } {
  const top = raiz.getBoundingClientRect().top;
  const ys = new Set<number>();
  raiz.querySelectorAll("tr, header, footer, p, li, h1, h2, h3, table, section, div").forEach((el) => {
    const r = el.getBoundingClientRect();
    if (r.height > 0) {
      ys.add(Math.round(r.top - top));
      ys.add(Math.round(r.bottom - top));
    }
  });
  // Un corte solo vale si no queda texto partido: ningún renglón de texto lo cruza.
  const renglones: [number, number][] = [];
  const walker = document.createTreeWalker(raiz, NodeFilter.SHOW_TEXT);
  const rango = document.createRange();
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (!n.textContent?.trim()) continue;
    rango.selectNodeContents(n);
    for (const r of rango.getClientRects()) renglones.push([r.top - top, r.bottom - top]);
  }
  let fin = renglones.reduce((m, [, b]) => Math.max(m, b), 0);
  raiz.querySelectorAll("img, svg, hr").forEach((el) => {
    const r = el.getBoundingClientRect();
    if (r.height > 0) fin = Math.max(fin, r.bottom - top);
  });
  const cortes = [...ys].filter((y) => !renglones.some(([a, b]) => a < y - 0.5 && b > y + 0.5)).sort((a, b) => a - b);
  return { cortes, finContenido: Math.ceil(fin + 12) };
}

/**
 * Estilos por defecto de cada etiqueta, leídos en un iframe vacío (sin las hojas de la app).
 * Sirven para copiar solo lo que cambia: con todo inline, un reporte largo pesa decenas de MB
 * y Firefox o una compu con poca memoria no lo dibuja.
 */
class EstilosBase {
  private marco: HTMLIFrameElement;
  private cache = new Map<string, Map<string, string>>();
  constructor() {
    this.marco = document.createElement("iframe");
    this.marco.setAttribute("aria-hidden", "true");
    Object.assign(this.marco.style, { position: "fixed", left: "-100000px", top: "0", width: `${ANCHO_PX}px`, height: "100px", visibility: "hidden" });
    document.body.appendChild(this.marco);
  }
  de(el: Element): Map<string, string> {
    const clave = `${el.namespaceURI}|${el.localName}`;
    let base = this.cache.get(clave);
    if (!base) {
      base = new Map();
      const doc = this.marco.contentDocument;
      if (doc?.body) {
        const muestra = doc.createElementNS(el.namespaceURI ?? "http://www.w3.org/1999/xhtml", el.localName);
        const padre = el.namespaceURI === "http://www.w3.org/2000/svg" && el.localName !== "svg" ? doc.createElementNS(el.namespaceURI, "svg") : doc.body;
        if (padre !== doc.body) doc.body.appendChild(padre);
        padre.appendChild(muestra);
        const cs = this.marco.contentWindow!.getComputedStyle(muestra);
        for (let i = 0; i < cs.length; i++) base.set(cs[i], cs.getPropertyValue(cs[i]));
        (padre === doc.body ? muestra : padre).remove();
      }
      this.cache.set(clave, base);
    }
    return base;
  }
  cerrar() {
    this.marco.remove();
  }
}

/**
 * Propiedades que se copian siempre: el ancho calculado de un borde o contorno vale 0 cuando su
 * estilo es "none", así que coincide con el valor por defecto; pero si el estilo se copia (la app
 * pone `border-style: solid` en todo), sin el ancho el navegador usa "medium" (3 px).
 */
const SIEMPRE = new Set(
  ["top", "right", "bottom", "left"].flatMap((l) => [`border-${l}-width`, `border-${l}-style`, `border-${l}-color`]).concat([
    "border-block-start-width", "border-block-end-width", "border-inline-start-width", "border-inline-end-width",
    "outline-width", "outline-style", "column-rule-width", "column-rule-style", "box-sizing",
  ]),
);

const interlineados = new Map<string, string>();

/**
 * Interlineado en px tal como se ve en pantalla. "normal" depende de las medidas internas de la
 * letra y cada navegador lo resuelve distinto al dibujar el SVG (Chrome suma un píxel por renglón;
 * en Windows la letra de respaldo es otra): fijado en px, el documento sale igual en todos.
 */
function interlineado(cs: CSSStyleDeclaration): string {
  if (cs.lineHeight !== "normal") return cs.lineHeight;
  const clave = [cs.fontFamily, cs.fontSize, cs.fontWeight, cs.fontStyle, cs.fontStretch].join("|");
  let v = interlineados.get(clave);
  if (!v) {
    const sonda = document.createElement("span");
    sonda.textContent = "Hgjyp ÁÑ";
    Object.assign(sonda.style, {
      position: "fixed", left: "-100000px", top: "0", display: "inline-block", whiteSpace: "nowrap", lineHeight: "normal",
      fontFamily: cs.fontFamily, fontSize: cs.fontSize, fontWeight: cs.fontWeight, fontStyle: cs.fontStyle, fontStretch: cs.fontStretch,
    });
    document.body.appendChild(sonda);
    v = `${sonda.getBoundingClientRect().height}px`;
    sonda.remove();
    interlineados.set(clave, v);
  }
  return v;
}

/**
 * Fija el interlineado de cada elemento del clon en px enteros antes de medir. Con fracciones
 * (13,3 px) cada navegador redondea distinto al dibujar el SVG y en un documento largo las filas
 * se van corriendo respecto de los cortes de página. La diferencia con la pantalla es invisible.
 */
function fijarInterlineados(raiz: HTMLElement) {
  const elementos = [raiz, ...raiz.querySelectorAll<HTMLElement>("*")];
  const valores = elementos.map((el) => {
    const cs = getComputedStyle(el);
    return Math.max(1, Math.round(parseFloat(interlineado(cs))));
  });
  elementos.forEach((el, i) => {
    if (el.style) el.style.lineHeight = `${valores[i]}px`;
  });
}

/** Elementos con tamaño propio (no lo da su contenido). */
const REEMPLAZADOS = new Set(["img", "svg", "canvas", "video", "iframe", "input", "select", "textarea", "progress", "meter"]);

/**
 * Copia profunda con los estilos calculados inline (el SVG no ve las hojas de estilo de la página).
 * Se omite una propiedad solo si vale lo mismo que por defecto Y lo mismo que en el padre: así lo
 * heredado sigue llegando bien y lo no heredado queda en su valor por defecto.
 */
function copiarConEstilos(nodo: Node, familias: Set<string>, base: EstilosBase, clases: Map<string, string>, padre?: CSSStyleDeclaration): Node {
  if (nodo.nodeType === Node.TEXT_NODE) return document.createTextNode(nodo.textContent ?? "");
  if (!(nodo instanceof Element)) return document.createTextNode("");
  const copia = nodo.cloneNode(false) as Element;
  const cs = getComputedStyle(nodo);
  const defecto = base.de(nodo);
  const reemplazado = REEMPLAZADOS.has(nodo.localName);
  let css = "";
  for (let i = 0; i < cs.length; i++) {
    const p = cs[i];
    if (p.startsWith("--")) continue;
    // El alto lo da el contenido (copiarlo fijo hace que Chrome sume fracciones de píxel por
    // fila en las tablas y un documento largo termine corrido); salvo imágenes e íconos.
    if (!reemplazado && (p === "height" || p === "block-size")) continue;
    if (p === "line-height") {
      css += `line-height:${interlineado(cs)};`;
      continue;
    }
    const v = cs.getPropertyValue(p);
    if (!SIEMPRE.has(p) && v === defecto.get(p) && (!padre || v === padre.getPropertyValue(p))) continue;
    css += `${p}:${v};`;
  }
  // Los elementos con los mismos estilos (las celdas de una tabla) comparten una clase: el
  // documento intermedio pesa una fracción y ningún navegador lo corta por largo.
  let clase = clases.get(css);
  if (!clase) {
    clase = `e${clases.size}`;
    clases.set(css, clase);
  }
  copia.removeAttribute("style");
  copia.setAttribute("class", clase);
  cs.fontFamily.split(",").forEach((f) => familias.add(f.trim().replace(/^["']|["']$/g, "")));
  for (const hijo of nodo.childNodes) copia.appendChild(copiarConEstilos(hijo, familias, base, clases, cs));
  return copia;
}

async function aDataUrl(url: string): Promise<string> {
  const blob = await (await fetch(url)).blob();
  return new Promise((ok, mal) => {
    const lector = new FileReader();
    lector.onload = () => ok(String(lector.result));
    lector.onerror = mal;
    lector.readAsDataURL(blob);
  });
}

interface ImagenUbicada {
  img: HTMLImageElement;
  x: number;
  y: number;
  w: number;
  h: number;
}

const PIXEL_TRANSPARENTE = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";

/**
 * Las imágenes (el logo) no van dentro del SVG: Safari y los navegadores de iPhone/iPad no las
 * dibujan ahí. En la copia queda un hueco del mismo tamaño y después se pintan directo en el
 * canvas, en su lugar. Así sale igual en todos los navegadores.
 */
function separarImagenes(original: HTMLElement, copia: Node): ImagenUbicada[] {
  const top = original.getBoundingClientRect();
  const origs = [...original.querySelectorAll("img")];
  const copias = [...(copia as Element).querySelectorAll("img")];
  const ubicadas: ImagenUbicada[] = [];
  origs.forEach((img, i) => {
    const c = copias[i];
    if (!c) return;
    c.removeAttribute("srcset");
    c.removeAttribute("sizes");
    c.removeAttribute("loading");
    c.setAttribute("src", PIXEL_TRANSPARENTE);
    const r = img.getBoundingClientRect();
    if (!img.complete || !img.naturalWidth || !r.width || !r.height) return;
    let { width: w, height: h } = r;
    let x = r.left - top.left;
    let y = r.top - top.top;
    // object-fit: contain (logo dentro de una caja): se respeta la proporción.
    if (getComputedStyle(img).objectFit === "contain") {
      const k = Math.min(w / img.naturalWidth, h / img.naturalHeight);
      x += (w - img.naturalWidth * k) / 2;
      y += (h - img.naturalHeight * k) / 2;
      w = img.naturalWidth * k;
      h = img.naturalHeight * k;
    }
    ubicadas.push({ img, x, y, w, h });
  });
  return ubicadas;
}

let cacheFuentes: Promise<string> | null = null;
let familiasCacheadas = "";

/** @font-face de las familias usadas, con los archivos incrustados (fuentes propias, mismo origen). */
async function cssFuentes(familias: Set<string>): Promise<string> {
  const clave = [...familias].sort().join("|");
  if (cacheFuentes && clave === familiasCacheadas) return cacheFuentes;
  familiasCacheadas = clave;
  cacheFuentes = (async () => {
    const reglas: Promise<string>[] = [];
    for (const hoja of document.styleSheets) {
      let lista: CSSRuleList;
      try {
        lista = hoja.cssRules;
      } catch {
        continue;
      }
      for (const regla of lista) {
        if (!(regla instanceof CSSFontFaceRule)) continue;
        const familia = regla.style.getPropertyValue("font-family").trim().replace(/^["']|["']$/g, "");
        if (!familias.has(familia)) continue;
        const rango = regla.style.getPropertyValue("unicode-range");
        // Solo latín (castellano): los demás alfabetos no se usan en los documentos.
        if (rango && !/U\+0(000)?-/i.test(rango) && !/U\+0100/i.test(rango)) continue;
        const base = hoja.href ?? location.href;
        reglas.push(
          (async () => {
            let texto = regla.cssText;
            for (const [, url] of texto.matchAll(/url\(["']?([^"')]+)["']?\)/g)) {
              if (url.startsWith("data:")) continue;
              try {
                texto = texto.replace(url, await aDataUrl(new URL(url, base).href));
              } catch {
                /* sin esa fuente: el navegador usa la de respaldo */
              }
            }
            return texto;
          })(),
        );
      }
    }
    return (await Promise.all(reglas)).join("\n");
  })().catch(() => "");
  return cacheFuentes;
}

/** Safari (Mac) y cualquier navegador de iPhone/iPad, que por dentro son WebKit. */
function esWebKit(): boolean {
  const ua = navigator.userAgent;
  return (/AppleWebKit/.test(ua) && !/Chrome\/|Chromium\//.test(ua)) || /iPad|iPhone|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}

/**
 * Alto de cada bloque que se rasteriza de una vez. Ningún navegador dibuja una imagen SVG
 * arbitrariamente alta (Chrome corta cerca de los 37.000 px y el iPhone tiene un tope de
 * memoria por canvas), así que el documento se dibuja por bloques de este alto.
 */
const BLOQUE_PX = 4000;

/**
 * Prepara el documento como imágenes SVG (vectoriales) por bloques: cada bloque es el mismo
 * documento visto por una ventana (viewBox) de BLOQUE_PX de alto.
 */
function prepararSvg(nodo: Node, ancho: number, alto: number, css: string) {
  const xhtml = new XMLSerializer().serializeToString(nodo);
  // Es XML: & y < se escriben como entidades (el parser las devuelve tal cual al CSS).
  const estilo = `<style>${css.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</style>`;
  const cuerpo =
    `<foreignObject x="0" y="0" width="${ancho}" height="${alto}">` +
    `<div xmlns="http://www.w3.org/1999/xhtml">${estilo}${xhtml}</div>` +
    `</foreignObject></svg>`;
  // data: URL: es la única forma de que el navegador dibuje el SVG en el canvas sin marcarlo como
  // inseguro (con una URL de blob Chrome no deja exportarlo).
  const webkit = esWebKit();
  const cuerpoCodificado = encodeURIComponent(cuerpo);
  const cache = new Map<number, Promise<HTMLImageElement>>();
  const cargar = async (k: number) => {
    const y = k * BLOQUE_PX;
    const h = Math.min(BLOQUE_PX, alto - y);
    const cabecera = `<svg xmlns="http://www.w3.org/2000/svg" width="${ancho}" height="${h}" viewBox="0 ${y} ${ancho} ${h}">`;
    const url = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(cabecera)}${cuerpoCodificado}`;
    const abrir = async () => {
      const img = new Image();
      img.decoding = "sync";
      img.src = url;
      await img.decode();
      return img;
    };
    let img = await abrir();
    // WebKit (Safari y todos los navegadores de iPhone/iPad) a veces termina de leer las fuentes
    // incrustadas en el SVG recién después de dibujarlo una vez: se dibuja de prueba y se recarga.
    if (webkit) {
      const prueba = document.createElement("canvas");
      prueba.width = ancho;
      prueba.height = Math.min(h, 400);
      for (let i = 0; i < 2; i++) {
        prueba.getContext("2d")!.drawImage(img, 0, 0);
        await new Promise((r) => setTimeout(r, 150));
        img = await abrir();
      }
      prueba.width = prueba.height = 0;
    }
    return img;
  };
  return {
    /** Imagen del bloque k (y = k × BLOQUE_PX); quedan en memoria solo los dos últimos. */
    bloque(k: number) {
      let p = cache.get(k);
      if (!p) {
        p = cargar(k);
        cache.set(k, p);
        for (const viejo of cache.keys()) if (viejo < k - 1) cache.delete(viejo);
      }
      return p;
    },
    liberar() {
      cache.clear();
    },
  };
}

const COLOR_MARCA = "rgb(255, 0, 255)";

/**
 * Cuánto más largo (o corto) dibuja el navegador el documento respecto de lo medido en pantalla.
 * Cada navegador redondea distinto cada fila (Chrome en 1/64 de píxel, y cambia con la escala de
 * Windows: 100 %, 125 %, 150 %) y en un documento largo eso corre los cortes de página. Se busca
 * la marca del final en lo dibujado y se corrigen los cortes en esa proporción.
 */
async function calibrar(svg: ReturnType<typeof prepararSvg>, ancho: number, altoSvg: number, marcaVivo: number): Promise<number> {
  if (marcaVivo < 200) return 1;
  try {
    const y0 = Math.max(0, Math.floor(marcaVivo * 0.97) - 60);
    const y1 = Math.min(altoSvg, Math.ceil(marcaVivo * 1.03) + 80);
    const lienzo = document.createElement("canvas");
    lienzo.width = 8;
    lienzo.height = y1 - y0;
    const ctx = lienzo.getContext("2d", { willReadFrequently: true })!;
    ctx.translate(-ancho / 2, -y0);
    for (let k = Math.floor(y0 / BLOQUE_PX); k * BLOQUE_PX < y1; k++) {
      ctx.drawImage(await svg.bloque(k), 0, k * BLOQUE_PX, ancho, Math.min(BLOQUE_PX, altoSvg - k * BLOQUE_PX));
    }
    const datos = ctx.getImageData(0, 0, lienzo.width, lienzo.height).data;
    for (let y = 0; y < lienzo.height; y++) {
      const i = (y * lienzo.width + 4) * 4;
      if (datos[i] > 220 && datos[i + 1] < 40 && datos[i + 2] > 220) {
        const factor = (y0 + y) / marcaVivo;
        return Math.abs(factor - 1) < 0.03 ? factor : 1;
      }
    }
  } catch {
    /* sin calibrar: se usan las medidas de pantalla */
  }
  return 1;
}

/**
 * Arma el PDF dibujando hoja por hoja: la memoria no crece con el largo del documento y un
 * reporte de miles de renglones sale completo en cualquier navegador.
 */
async function armarPdf(
  svg: ReturnType<typeof prepararSvg>,
  imagenes: ImagenUbicada[],
  ancho: number,
  altoSvg: number,
  alto: number,
  cortes: number[],
  factor: number,
): Promise<Blob> {
  const pdf = new jsPDF({ unit: "mm", format: "a4", compress: true });
  const anchoMm = pdf.internal.pageSize.getWidth();
  const altoMm = pdf.internal.pageSize.getHeight();
  const mmPorPx = anchoMm / ancho;
  // La primera página ya trae el margen de arriba del documento (padding); las demás, el del PDF.
  // Los cortes se calculan con lo medido en pantalla y se pasan a lo dibujado con el factor.
  const porPagina = (i: number) => Math.floor((altoMm - (i === 0 ? 1 : 2) * MARGEN_MM) / mmPorPx / factor);
  const hoja = document.createElement("canvas");
  const tramos = tramosDePagina(alto, cortes, porPagina);
  for (const [i, [desdeVivo, hastaVivo]] of tramos.entries()) {
    const desde = desdeVivo * factor;
    const hasta = hastaVivo * factor;
    hoja.width = ancho * ESCALA;
    hoja.height = Math.ceil((hasta - desde) * ESCALA);
    const ctx = hoja.getContext("2d")!;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, hoja.width, hoja.height);
    ctx.save();
    ctx.scale(ESCALA, ESCALA);
    ctx.translate(0, -desde);
    ctx.beginPath();
    ctx.rect(0, desde, ancho, hasta - desde);
    ctx.clip();
    for (let k = Math.floor(desde / BLOQUE_PX); k * BLOQUE_PX < hasta; k++) {
      ctx.drawImage(await svg.bloque(k), 0, k * BLOQUE_PX, ancho, Math.min(BLOQUE_PX, altoSvg - k * BLOQUE_PX));
    }
    for (const im of imagenes) {
      const y = im.y * factor;
      if (y < hasta && y + im.h > desde) ctx.drawImage(im.img, im.x, y, im.w, im.h);
    }
    ctx.restore();
    if (i > 0) pdf.addPage();
    // JPEG: se arma mucho más rápido que PNG y a 2x el texto queda nítido.
    pdf.addImage(hoja.toDataURL("image/jpeg", 0.82), "JPEG", 0, i === 0 ? 0 : MARGEN_MM, anchoMm, (hasta - desde) * mmPorPx);
  }
  hoja.width = hoja.height = 0;
  return pdf.output("blob");
}

export { nombreArchivoPdf } from "./paginas";
