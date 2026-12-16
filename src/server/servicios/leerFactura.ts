import "server-only";
/**
 * Lee una factura de proveedor (PDF o foto) para proponer los datos de la carga.
 *
 * - Con `ANTHROPIC_API_KEY` configurada: Claude lee el documento (PDF o imagen) y devuelve los
 *   datos estructurados, líneas incluidas.
 * - Sin IA: se extrae el texto del PDF y se leen los totales, impuestos, número y fechas con las
 *   reglas de `src/domain/lecturaFactura.ts` (las fotos necesitan la IA).
 *
 * Nunca se guarda nada: el usuario revisa lo leído antes de cargar la factura.
 */
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { parsearTextoFactura, type FacturaLeida, type ResultadoLectura } from "@/domain/lecturaFactura";

export const TIPOS_LECTURA = ["application/pdf", "image/jpeg", "image/png", "image/webp", "image/gif"] as const;
export const MAX_BYTES_LECTURA = 15 * 1024 * 1024;

export class ErrorLectura extends Error {}

const esquema = z.object({
  numero: z.string().nullable().describe('Número completo, ej. "FC A 0007-00649572" (tipo, letra, punto de venta y número). null si no figura.'),
  letra: z.string().nullable().describe("Letra del comprobante: A, B, C o M."),
  fecha: z.string().nullable().describe("Fecha de emisión en formato AAAA-MM-DD."),
  vencimiento: z.string().nullable().describe("Fecha de vencimiento de pago en formato AAAA-MM-DD, si figura."),
  plazoPagoDias: z.number().nullable().describe('Plazo de pago en días si figura (ej. "Pago a 50 días fecha" → 50).'),
  cuitEmisor: z.string().nullable().describe("CUIT del emisor (el proveedor que factura), no el del cliente."),
  razonSocialEmisor: z.string().nullable().describe("Razón social del emisor."),
  remito: z.string().nullable().describe("Número de remito asociado si figura."),
  items: z
    .array(
      z.object({
        codigo: z.string().nullable().describe("Código del artículo del proveedor."),
        descripcion: z.string(),
        cantidad: z.number().describe("Cantidad en la unidad principal de la línea (ej. 20 UN)."),
        unidad: z.string().nullable(),
        precioUnitario: z.number().describe("Precio unitario neto, sin IVA."),
        bonificacionPct: z.number().nullable(),
        total: z.number().nullable().describe("Importe de la línea sin IVA."),
      }),
    )
    .describe("Líneas de artículos facturados."),
  otrosConceptos: z.number().nullable().describe("Flete, seguro u otros conceptos gravados que suman al neto (no IVA ni percepciones)."),
  netoGravado: z.number().nullable().describe("Subtotal neto gravado antes de IVA (artículos + flete y otros)."),
  ivaPct: z.number().nullable().describe("Alícuota de IVA, ej. 21."),
  iva: z.number().nullable().describe("Importe de IVA."),
  percepciones: z
    .array(
      z.object({
        concepto: z.enum(["IIBB_BA", "IIBB_CABA", "IIBB_OTRA", "IVA", "GANANCIAS", "OTRO"]).describe("IIBB_BA = Ingresos Brutos Provincia de Buenos Aires (BsAs, ARBA); IIBB_CABA = Ingresos Brutos Capital Federal (CapFed, AGIP); IVA = percepción de IVA."),
        alicuota: z.number().nullable().describe("Alícuota en %, ej. 0.10 o 1.00."),
        importe: z.number(),
      }),
    )
    .describe("Percepciones e impuestos que suman al total además del IVA."),
  total: z.number().nullable().describe("Total final de la factura."),
});

const INSTRUCCIONES = `Sos un asistente administrativo de un corralón de materiales argentino. Te paso la factura de un proveedor y tenés que leer sus datos para cargarla en el sistema.
Leé los importes tal como figuran (los números argentinos usan punto de miles y coma decimal; devolvelos como números). Los precios de las líneas van sin IVA.
Si un dato no figura, devolvé null. No inventes artículos ni importes.
Controlá que neto gravado + IVA + percepciones = total; si no da, igual devolvé lo que dice la factura.`;

function limpiar(d: z.infer<typeof esquema>): FacturaLeida {
  const fecha = (s: string | null) => (s && /^\d{4}-\d{2}-\d{2}/.test(s) ? new Date(`${s.slice(0, 10)}T12:00:00`).toISOString() : undefined);
  const num = (n: number | null) => (n === null || !Number.isFinite(n) ? undefined : n);
  return {
    numero: d.numero ?? undefined,
    letra: d.letra ?? undefined,
    fecha: fecha(d.fecha),
    vencimiento: fecha(d.vencimiento),
    plazoPagoDias: num(d.plazoPagoDias),
    cuitEmisor: d.cuitEmisor ?? undefined,
    razonSocialEmisor: d.razonSocialEmisor ?? undefined,
    remito: d.remito ?? undefined,
    items: d.items.map((i) => ({ codigo: i.codigo ?? undefined, descripcion: i.descripcion, cantidad: i.cantidad, unidad: i.unidad ?? undefined, precioUnitario: i.precioUnitario, bonificacionPct: num(i.bonificacionPct), total: num(i.total) })),
    otrosConceptos: num(d.otrosConceptos),
    netoGravado: num(d.netoGravado),
    ivaPct: num(d.ivaPct),
    iva: num(d.iva),
    percepciones: d.percepciones.filter((p) => p.importe > 0).map((p) => ({ concepto: p.concepto, alicuota: num(p.alicuota), importe: p.importe })),
    total: num(d.total),
  };
}

/** True si el servidor tiene configurada la lectura con IA. */
export function lecturaConIA(): boolean {
  return !!process.env.ANTHROPIC_API_KEY;
}

async function leerConIA(bytes: Buffer, tipo: string): Promise<FacturaLeida> {
  const client = new Anthropic();
  const data = bytes.toString("base64");
  const documento: Anthropic.Beta.BetaContentBlockParam =
    tipo === "application/pdf"
      ? { type: "document", source: { type: "base64", media_type: "application/pdf", data } }
      : { type: "image", source: { type: "base64", media_type: tipo as "image/jpeg" | "image/png" | "image/webp" | "image/gif", data } };
  const r = await client.beta.messages.parse(
    {
      model: "claude-opus-5-5",
      max_tokens: 16000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "low", format: betaZodOutputFormat(esquema) },
      system: INSTRUCCIONES,
      messages: [{ role: "user", content: [documento, { type: "text", text: "Leé esta factura de proveedor." }] }],
    },
    { timeout: 120_000 },
  );
  if (r.stop_reason === "refusal" || !r.parsed_output) throw new ErrorLectura("No se pudo leer la factura: cargá los datos a mano.");
  return limpiar(r.parsed_output);
}

async function textoDePdf(bytes: Buffer): Promise<string> {
  const { extractText, getDocumentProxy } = await import("unpdf");
  const pdf = await getDocumentProxy(new Uint8Array(bytes));
  const { text } = await extractText(pdf, { mergePages: true });
  return text;
}

export async function leerFacturaProveedor(bytes: Buffer, tipo: string): Promise<ResultadoLectura> {
  if (!(TIPOS_LECTURA as readonly string[]).includes(tipo)) throw new ErrorLectura("Subí la factura en PDF o como foto (JPG o PNG).");
  if (bytes.length > MAX_BYTES_LECTURA) throw new ErrorLectura("El archivo es demasiado grande para leerlo (máximo 15 MB).");
  const avisos: string[] = [];
  if (lecturaConIA()) {
    try {
      return { fuente: "IA", datos: await leerConIA(bytes, tipo), avisos };
    } catch (e) {
      if (e instanceof ErrorLectura) throw e;
      console.warn("[leer-factura] IA", e);
      avisos.push("La lectura con IA no respondió: se leyó solo el texto del PDF.");
    }
  }
  if (tipo !== "application/pdf") throw new ErrorLectura("Para leer fotos de facturas hace falta activar la lectura con IA. Cargá los datos a mano o subí el PDF.");
  let texto = "";
  try {
    texto = await textoDePdf(bytes);
  } catch (e) {
    console.warn("[leer-factura] pdf", e);
    throw new ErrorLectura("No se pudo abrir el PDF. Cargá los datos a mano.");
  }
  if (texto.replace(/\s/g, "").length < 30) throw new ErrorLectura("El PDF es una imagen escaneada, sin texto: para leerlo hace falta activar la lectura con IA. Cargá los datos a mano.");
  const datos = parsearTextoFactura(texto);
  if (!datos.items.length) avisos.push("No se pudieron leer las líneas de artículos: agregalas a mano.");
  if (datos.total === undefined) avisos.push("No se encontró el total de la factura.");
  return { fuente: "TEXTO", datos, avisos };
}
