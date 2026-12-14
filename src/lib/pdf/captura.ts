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
    await new Promise((r) => requestAnimationFrame(() => r(null)));
    const alto = Math.ceil(clon.getBoundingClientRect().height);
    const cortes = posiblesCortes(clon);
    const familias = new Set<string>();
    const copia = copiarConEstilos(clon, familias);
    await incrustarImagenes(clon, copia);
    const fuentes = await cssFuentes(familias);
    const canvas = await dibujar(copia, ANCHO_PX, alto, fuentes);
    return armarPdf(canvas, alto, cortes);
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

/** Posiciones (px desde arriba) donde se puede cortar la página sin partir un renglón. */
function posiblesCortes(raiz: HTMLElement): number[] {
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
  return [...ys].filter((y) => !renglones.some(([a, b]) => a < y - 0.5 && b > y + 0.5)).sort((a, b) => a - b);
}

/** Copia profunda con cada estilo calculado inline (el SVG no ve las hojas de estilo de la página). */
function copiarConEstilos(nodo: Node, familias: Set<string>): Node {
  if (nodo.nodeType === Node.TEXT_NODE) return document.createTextNode(nodo.textContent ?? "");
  if (!(nodo instanceof Element)) return document.createTextNode("");
  const copia = nodo.cloneNode(false) as Element;
  const cs = getComputedStyle(nodo);
  let css = "";
  for (let i = 0; i < cs.length; i++) {
    const p = cs[i];
    if (p.startsWith("--")) continue;
    css += `${p}:${cs.getPropertyValue(p)};`;
  }
  copia.setAttribute("style", css);
  copia.removeAttribute("class");
  cs.fontFamily.split(",").forEach((f) => familias.add(f.trim().replace(/^["']|["']$/g, "")));
  for (const hijo of nodo.childNodes) copia.appendChild(copiarConEstilos(hijo, familias));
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

async function incrustarImagenes(original: HTMLElement, copia: Node) {
  const origs = [...original.querySelectorAll("img")];
  const copias = [...(copia as Element).querySelectorAll("img")];
  await Promise.all(
    origs.map(async (img, i) => {
      const c = copias[i];
      if (!c) return;
      c.removeAttribute("srcset");
      c.removeAttribute("loading");
      try {
        c.setAttribute("src", await aDataUrl(img.currentSrc || img.src));
      } catch {
        c.remove();
      }
    }),
  );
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

async function dibujar(nodo: Node, ancho: number, alto: number, fuentes: string): Promise<HTMLCanvasElement> {
  const xhtml = new XMLSerializer().serializeToString(nodo);
  const estilo = fuentes ? `<style>${fuentes.replace(/]]>/g, "")}</style>` : "";
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${ancho}" height="${alto}">` +
    `<foreignObject x="0" y="0" width="100%" height="100%">` +
    `<div xmlns="http://www.w3.org/1999/xhtml">${estilo}${xhtml}</div>` +
    `</foreignObject></svg>`;
  const img = new Image();
  img.decoding = "sync";
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await img.decode();
  // Safari a veces dibuja antes de terminar de leer las fuentes incrustadas.
  await new Promise((r) => setTimeout(r, 60));
  const canvas = document.createElement("canvas");
  canvas.width = ancho * ESCALA;
  canvas.height = alto * ESCALA;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.scale(ESCALA, ESCALA);
  ctx.drawImage(img, 0, 0, ancho, alto);
  return canvas;
}

function armarPdf(canvas: HTMLCanvasElement, alto: number, cortes: number[]): Blob {
  const pdf = new jsPDF({ unit: "mm", format: "a4", compress: true });
  const anchoMm = pdf.internal.pageSize.getWidth();
  const altoMm = pdf.internal.pageSize.getHeight();
  const mmPorPx = anchoMm / ANCHO_PX;
  // La primera página ya trae el margen de arriba del documento (padding); las demás, el del PDF.
  const porPagina = (i: number) => Math.floor((altoMm - (i === 0 ? 1 : 2) * MARGEN_MM) / mmPorPx);
  tramosDePagina(alto, cortes, porPagina).forEach(([desde, hasta], i) => {
    const tramo = document.createElement("canvas");
    tramo.width = canvas.width;
    tramo.height = Math.ceil((hasta - desde) * ESCALA);
    const ctx = tramo.getContext("2d")!;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, tramo.width, tramo.height);
    ctx.drawImage(canvas, 0, desde * ESCALA, canvas.width, tramo.height, 0, 0, tramo.width, tramo.height);
    if (i > 0) pdf.addPage();
    // JPEG de alta calidad: se arma bastante más rápido que PNG con la misma nitidez a 2x.
    pdf.addImage(tramo.toDataURL("image/jpeg", 0.92), "JPEG", 0, i === 0 ? 0 : MARGEN_MM, anchoMm, (hasta - desde) * mmPorPx);
  });
  return pdf.output("blob");
}

export { nombreArchivoPdf } from "./paginas";
