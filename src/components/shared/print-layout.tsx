"use client";
import * as React from "react";
import { createPortal } from "react-dom";
import { Download, Loader2, Printer, Share2 } from "lucide-react";
import { toast } from "sonner";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { useDb, useEmpresa } from "@/store/selectors";
import { formatearCUIT } from "@/domain/cuit";
import { formatDateTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { LogoEmpresa } from "./logo-empresa";

/**
 * Documento imprimible A4: encabezado con la empresa (logo textual y datos),
 * título y número, cuerpo y pie. Se usa para remitos, OC, presupuestos, recibos…
 */
export function PrintLayout({
  titulo,
  numero,
  fecha,
  subtitulo,
  leyenda,
  children,
  pie,
  className,
  razonSocialId,
}: {
  titulo: string;
  numero?: string;
  fecha?: string;
  subtitulo?: React.ReactNode;
  /** Leyenda destacada, p. ej. "Comprobante no fiscal · Demo". */
  leyenda?: string;
  children: React.ReactNode;
  pie?: React.ReactNode;
  className?: string;
  /** Multiempresa: el documento sale a nombre de esta razón social (nombre, CUIT y dirección). */
  razonSocialId?: string;
}) {
  const empresa = useEmpresa();
  const rs = useDb().razonesSociales?.find((r) => r.id === razonSocialId);
  const e = rs ? { ...empresa, razonSocial: rs.nombre, cuit: rs.cuit ? formatearCUIT(rs.cuit) : empresa.cuit, direccion: rs.direccion || empresa.direccion } : empresa;
  return (
    <div className={cn("print-area mx-auto w-full max-w-[210mm] bg-white p-8 text-[12px] leading-snug text-ink", className)}>
      <header className="flex items-start justify-between gap-6 border-b-2 border-ink pb-4">
        <div>
          <LogoEmpresa nombre={e.empresa} />
          <div className="mt-2 text-[11px] text-muted">
            {e.razonSocial} · CUIT {e.cuit}
            <br />
            {e.direccion}
            <br />
            {e.telefono} · {e.email}
          </div>
        </div>
        <div className="text-right">
          <div className="text-[16px] font-semibold uppercase tracking-wide">{titulo}</div>
          {numero && <div className="mt-0.5 text-[14px] font-semibold tnum">{numero}</div>}
          {fecha && <div className="mt-0.5 text-[11px] text-muted">Fecha: {fecha}</div>}
          {leyenda && <div className="mt-1.5 inline-block rounded-[4px] border border-ink px-1.5 py-0.5 text-[10px] font-semibold uppercase">{leyenda}</div>}
        </div>
      </header>
      {subtitulo && <div className="border-b border-border py-3">{subtitulo}</div>}
      <div className="py-4">{children}</div>
      <footer className="mt-6 flex items-end justify-between border-t border-border pt-3 text-[10px] text-muted">
        <div>{pie}</div>
        <div>Emitido {formatDateTime(new Date())}</div>
      </footer>
    </div>
  );
}

/** Nombre del artículo con su comentario debajo (ej. "Precinto 5514"), como en las facturas de Colppy. */
export function ArticuloImpreso({ nombre, comentario }: { nombre?: React.ReactNode; comentario?: string }) {
  return (
    <>
      {nombre}
      {comentario && <span className="block text-[10px] font-medium">{comentario}</span>}
    </>
  );
}

/** Tabla limpia para documentos impresos. */
export function PrintTable({ head, rows, foot, className }: { head: React.ReactNode[]; rows: React.ReactNode[][]; foot?: React.ReactNode[]; className?: string }) {
  return (
    <table className={cn("w-full border-collapse text-[11px]", className)}>
      <thead>
        <tr className="border-b border-ink">
          {head.map((h, i) => (
            <th key={i} className="py-1.5 pr-2 text-left font-semibold last:pr-0 [&.r]:text-right">
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={i} className="border-b border-border">
            {r.map((c, j) => (
              <td key={j} className="py-1.5 pr-2 align-top last:pr-0">
                {c}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
      {foot && (
        <tfoot>
          <tr className="border-t border-ink font-semibold">
            {foot.map((c, i) => (
              <td key={i} className="py-1.5 pr-2 last:pr-0">
                {c}
              </td>
            ))}
          </tr>
        </tfoot>
      )}
    </table>
  );
}

/**
 * Vista previa + impresión: muestra el documento en un diálogo y lo imprime
 * desde un portal propio (el resto de la app se oculta con @media print).
 * "Descargar PDF" baja el archivo directo (sin el diálogo de impresión) y "Compartir"
 * abre el menú del sistema (WhatsApp, mail…) con el PDF adjunto, donde el navegador lo permite.
 */
export function PrintPreview({
  open,
  onOpenChange,
  titulo,
  children,
  onPrint,
  acciones,
  pdf,
  archivo,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  titulo: string;
  children: React.ReactNode;
  onPrint?: () => void;
  /** Acciones extra a la izquierda del pie (ej. "Anular recibo"). */
  acciones?: React.ReactNode;
  /** PDF propio del documento (ej. cotización); si no, se arma desde la vista previa. */
  pdf?: () => Promise<Blob>;
  /** Nombre del archivo sin extensión; por defecto, el título. */
  archivo?: string;
}) {
  const [montado, setMontado] = React.useState(false);
  React.useEffect(() => setMontado(true), []);
  const hoja = React.useRef<HTMLDivElement>(null);
  const cache = React.useRef<Promise<File> | null>(null);
  const [ocupado, setOcupado] = React.useState<"descargar" | "compartir" | null>(null);
  const [puedeCompartir, setPuedeCompartir] = React.useState(false);
  const nombre = archivo ?? titulo;
  const pdfPropio = React.useRef(pdf);
  pdfPropio.current = pdf;

  React.useEffect(() => {
    try {
      const prueba = new File([new Blob(["%PDF"])], "prueba.pdf", { type: "application/pdf" });
      setPuedeCompartir(typeof navigator.share === "function" && !!navigator.canShare?.({ files: [prueba] }));
    } catch {
      setPuedeCompartir(false);
    }
  }, []);

  const generar = React.useCallback((): Promise<File> => {
    cache.current ??= (async () => {
      const { pdfDesdeElemento, nombreArchivoPdf } = await import("@/lib/pdf/captura");
      const blob = pdfPropio.current ? await pdfPropio.current() : await pdfDesdeElemento(hoja.current!);
      return new File([blob], nombreArchivoPdf(nombre), { type: "application/pdf" });
    })();
    cache.current.catch(() => (cache.current = null));
    return cache.current;
  }, [nombre]);

  // El PDF se prepara apenas se abre la vista previa (así "Compartir" sale al toque, que los
  // navegadores exigen) y se descarta si el documento cambia mientras está abierto.
  React.useEffect(() => {
    cache.current = null;
    if (!open) return;
    let obs: MutationObserver | undefined;
    const t = setTimeout(() => {
      if (!hoja.current) return;
      obs = new MutationObserver(() => (cache.current = null));
      obs.observe(hoja.current, { subtree: true, childList: true, characterData: true, attributes: true });
      if (puedeCompartir) generar().catch(() => undefined);
    }, 400);
    return () => {
      clearTimeout(t);
      obs?.disconnect();
      cache.current = null;
    };
  }, [open, generar, puedeCompartir]);

  const descargar = async () => {
    setOcupado("descargar");
    try {
      const file = await generar();
      const url = URL.createObjectURL(file);
      const a = document.createElement("a");
      a.href = url;
      a.download = file.name;
      a.rel = "noopener";
      a.style.display = "none";
      // En el documento (Firefox no descarga desde un enlace suelto) y la URL se libera tarde:
      // en una compu lenta la descarga puede tardar en arrancar.
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch {
      toast.error("No se pudo generar el PDF. Probá con Imprimir → Guardar como PDF.");
    } finally {
      setOcupado(null);
    }
  };

  const compartir = async () => {
    setOcupado("compartir");
    try {
      const file = await generar();
      await navigator.share({ files: [file], title: nombre });
    } catch (e) {
      if ((e as Error)?.name === "AbortError") return;
      // Si el navegador no deja compartir (p. ej. tardó en armarse), se descarga.
      await descargar();
    } finally {
      setOcupado(null);
    }
  };

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent
          size="xl"
          title={titulo}
          description="Vista previa (A4): descargá el PDF para mandarlo o imprimilo"
          footer={
            <>
              {acciones}
              <Button variant="secondary" onClick={() => onOpenChange(false)}>
                Cerrar
              </Button>
              <Button
                variant="secondary"
                onClick={() => {
                  onPrint?.();
                  window.print();
                }}
              >
                <Printer />
                Imprimir
              </Button>
              {puedeCompartir && (
                <Button variant="secondary" disabled={!!ocupado} onClick={() => void compartir()}>
                  {ocupado === "compartir" ? <Loader2 className="animate-spin" /> : <Share2 />}
                  Compartir
                </Button>
              )}
              <Button disabled={!!ocupado} onClick={() => void descargar()}>
                {ocupado === "descargar" ? <Loader2 className="animate-spin" /> : <Download />}
                Descargar PDF
              </Button>
            </>
          }
        >
          <HojaA4>
            <div ref={hoja} className="border border-border bg-white shadow-pop">{children}</div>
          </HojaA4>
        </DialogContent>
      </Dialog>
      {montado && open && createPortal(<div className="print-portal">{children}</div>, document.body)}
    </>
  );
}

/** 210 mm a 96 ppp: el ancho real de la hoja. */
const ANCHO_A4 = 794;

/**
 * La hoja siempre se arma a su ancho real (A4) y, si la pantalla es más angosta (celular,
 * notebook chica), se muestra entera achicada: lo que se ve es exactamente lo que sale en el PDF.
 */
function HojaA4({ children }: { children: React.ReactNode }) {
  const marco = React.useRef<HTMLDivElement>(null);
  const contenido = React.useRef<HTMLDivElement>(null);
  const [escala, setEscala] = React.useState(1);
  const [alto, setAlto] = React.useState<number>();
  React.useLayoutEffect(() => {
    const m = marco.current;
    const c = contenido.current;
    if (!m || !c) return;
    const medir = () => {
      const e = Math.min(1, m.clientWidth / ANCHO_A4);
      setEscala(e);
      setAlto(c.offsetHeight * e);
    };
    medir();
    const obs = new ResizeObserver(medir);
    obs.observe(m);
    obs.observe(c);
    return () => obs.disconnect();
  }, []);
  return (
    <div className="rounded-card bg-subtle p-2 sm:p-6">
      <div ref={marco} className="mx-auto w-full max-w-[210mm] overflow-hidden" style={{ height: alto }}>
        <div ref={contenido} style={{ width: ANCHO_A4, transform: escala < 1 ? `scale(${escala})` : undefined, transformOrigin: "top left" }}>
          {children}
        </div>
      </div>
    </div>
  );
}

/** Hook de conveniencia para manejar el estado de una vista imprimible. */
export function usePrint() {
  const [open, setOpen] = React.useState(false);
  return { open, setOpen, abrir: () => setOpen(true) };
}
