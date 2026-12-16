/**
 * POST /api/compras/leer-factura — lee una factura de proveedor (PDF o foto, multipart `archivo`)
 * y devuelve los datos propuestos para la carga. Exige sesión y permiso de recibir compras.
 * No guarda nada (el archivo se adjunta aparte, al confirmar la carga).
 */
import { NextResponse } from "next/server";
import { puede } from "@/domain/permisos";
import { obtenerActor } from "@/server/auth/actor";
import { ErrorLectura, leerFacturaProveedor, MAX_BYTES_LECTURA } from "@/server/servicios/leerFactura";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

const LIMITE = 20;
const ventanas = new Map<string, number[]>();

export async function POST(request: Request): Promise<NextResponse> {
  const actor = await obtenerActor();
  if (!actor) return NextResponse.json({ error: "Tu sesión terminó. Volvé a ingresar." }, { status: 401 });
  if (!puede(actor, "compras.recibir")) return NextResponse.json({ error: "No tenés permiso para cargar facturas de proveedores." }, { status: 403 });
  const ahora = Date.now();
  const v = (ventanas.get(actor.id) ?? []).filter((t) => ahora - t < 60_000);
  if (v.length >= LIMITE) return NextResponse.json({ error: "Leíste muchas facturas seguidas: esperá un minuto." }, { status: 429 });
  v.push(ahora);
  ventanas.set(actor.id, v);
  let archivo: File | null = null;
  try {
    const form = await request.formData();
    const a = form.get("archivo");
    archivo = a instanceof File ? a : null;
  } catch {
    return NextResponse.json({ error: "Pedido inválido." }, { status: 400 });
  }
  if (!archivo) return NextResponse.json({ error: "Elegí el archivo de la factura." }, { status: 400 });
  if (archivo.size > MAX_BYTES_LECTURA) return NextResponse.json({ error: "El archivo es demasiado grande para leerlo (máximo 15 MB)." }, { status: 413 });
  try {
    const r = await leerFacturaProveedor(Buffer.from(await archivo.arrayBuffer()), archivo.type);
    return NextResponse.json(r);
  } catch (e) {
    if (e instanceof ErrorLectura) return NextResponse.json({ error: e.message }, { status: 422 });
    console.error("[leer-factura]", e);
    return NextResponse.json({ error: "No se pudo leer la factura. Cargá los datos a mano." }, { status: 500 });
  }
}
