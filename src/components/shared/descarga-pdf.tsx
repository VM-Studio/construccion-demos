"use client";
/**
 * Descarga directa en PDF de un documento (factura, recibo…) sin abrir la vista previa: se dibuja
 * fuera de la pantalla, se arma el PDF con el mismo motor que "Descargar PDF" y se baja.
 * Uso: const pdf = useDescargaPdf(); … pdf.descargar(<ComprobanteDocumento … />, "Factura F2 0001-00000055"); {pdf.portal}
 */
import * as React from "react";
import { createPortal } from "react-dom";
import { toast } from "sonner";
import { Download, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";

interface Trabajo {
  nodo: React.ReactNode;
  nombre: string;
  clave: string;
}

const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms));
const cuadro = () => new Promise((r) => requestAnimationFrame(() => r(null)));

/** Baja un archivo desde el navegador (en el documento: Firefox no descarga desde un enlace suelto). */
export function bajarArchivo(blob: Blob, nombre: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = nombre;
  a.rel = "noopener";
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export function useDescargaPdf() {
  const [trabajo, setTrabajo] = React.useState<Trabajo | null>(null);
  const hoja = React.useRef<HTMLDivElement>(null);
  const [montado, setMontado] = React.useState(false);
  React.useEffect(() => setMontado(true), []);

  React.useEffect(() => {
    if (!trabajo) return;
    let vigente = true;
    (async () => {
      await cuadro();
      await cuadro();
      // Lo que se dibuja después de montar (el QR de ARCA) avisa con data-cargando.
      for (let i = 0; i < 40 && hoja.current?.querySelector("[data-cargando]"); i++) await esperar(75);
      await document.fonts?.ready;
      if (!vigente || !hoja.current) return;
      const { pdfDesdeElemento, nombreArchivoPdf } = await import("@/lib/pdf/captura");
      const blob = await pdfDesdeElemento(hoja.current);
      if (vigente) bajarArchivo(blob, nombreArchivoPdf(trabajo.nombre));
    })()
      .catch(() => toast.error("No se pudo generar el PDF. Abrí el comprobante y usá Imprimir → Guardar como PDF."))
      .finally(() => vigente && setTrabajo(null));
    return () => {
      vigente = false;
    };
  }, [trabajo]);

  const descargar = React.useCallback((nodo: React.ReactNode, nombre: string, clave = nombre) => {
    setTrabajo((t) => t ?? { nodo, nombre, clave });
  }, []);

  const portal =
    montado && trabajo
      ? createPortal(
          <div aria-hidden style={{ position: "fixed", left: -100000, top: 0, width: 794, pointerEvents: "none", zIndex: -1 }}>
            <div ref={hoja} className="bg-white">{trabajo.nodo}</div>
          </div>,
          document.body,
        )
      : null;

  return { descargar, portal, generando: trabajo?.clave ?? null };
}

/**
 * Número de comprobante que al tocarlo baja el PDF (con el ícono de descarga al lado).
 * `documento` se arma recién al tocar.
 */
export function NumeroDescargable({
  numero,
  nombre,
  documento,
  descarga,
  className,
}: {
  numero: string;
  nombre: string;
  documento: () => React.ReactNode;
  descarga: ReturnType<typeof useDescargaPdf>;
  className?: string;
}) {
  const generando = descarga.generando === nombre;
  return (
    <button
      type="button"
      title={`Descargar ${nombre} en PDF`}
      aria-label={`Descargar ${nombre} en PDF`}
      disabled={!!descarga.generando}
      onClick={(e) => {
        e.stopPropagation();
        e.preventDefault();
        descarga.descargar(documento(), nombre);
      }}
      className={cn("group inline-flex items-center gap-1 whitespace-nowrap font-mono text-[12px] underline-offset-2 hover:underline disabled:cursor-wait", className)}
    >
      {numero}
      {generando ? <Loader2 className="size-3.5 animate-spin text-muted" /> : <Download className="size-3.5 text-muted opacity-60 group-hover:opacity-100" />}
    </button>
  );
}
