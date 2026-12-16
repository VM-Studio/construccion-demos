"use client";
/**
 * "← Volver" de las fichas y documentos: lleva a la pantalla de la que se vino en ESTA pestaña
 * (por ejemplo, la ficha del cliente en la solapa en la que estaba) y, si se entró directo, al
 * listado del módulo. El recorrido se guarda por pestaña (sessionStorage).
 */
import * as React from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { useDb } from "@/store/selectors";
import { MODULOS } from "@/config/modulos";
import type { EstadoInicial } from "@/domain/types";

const CLAVE = "aceros-rnf-recorrido";
const MAX = 30;

function leer(): string[] {
  try {
    return JSON.parse(sessionStorage.getItem(CLAVE) ?? "[]") as string[];
  } catch {
    return [];
  }
}

const sinQuery = (u: string) => u.split("?")[0];

/**
 * Aplica una visita a la pila: misma pantalla → reemplaza (cambió una solapa o un filtro); volver a
 * la anterior → la saca; si no, la agrega. Pura: la usan el registro y el link (que puede correr antes).
 */
function aplicarVisita(pila: string[], pathname: string, url: string): string[] {
  const p = [...pila];
  const ultima = p.at(-1);
  if (ultima && sinQuery(ultima) === pathname) p[p.length - 1] = url;
  else if (p.length > 1 && sinQuery(p[p.length - 2]) === pathname) {
    p.pop();
    p[p.length - 1] = url;
  } else p.push(url);
  return p.slice(-MAX);
}

/**
 * Registra cada pantalla visitada; volver a la anterior la saca de la pila (así "volver" encadena bien).
 * Con useLayoutEffect: corre antes que los efectos de la página (si la página venía de la caché del
 * navegador se montaba en el mismo instante y el "← Volver" leía la pila sin la pantalla actual).
 */
export function RegistroRecorrido() {
  const pathname = usePathname();
  const params = useSearchParams();
  const url = pathname + (params.size ? `?${params.toString()}` : "");
  React.useLayoutEffect(() => {
    try {
      sessionStorage.setItem(CLAVE, JSON.stringify(aplicarVisita(leer(), pathname, url)));
    } catch {}
  }, [pathname, url]);
  return null;
}

/** Nombre legible de una pantalla del sistema para el link de volver. */
function etiqueta(url: string, db: EstadoInicial): string {
  const [path, query = ""] = url.split("?");
  const seg = path.split("/").filter(Boolean);
  const q = new URLSearchParams(query);
  const id = seg[1] && seg.length === 2 ? seg[1] : seg[2];
  if (seg[0] === "clientes" && seg.length === 2 && seg[1] !== "obras") {
    const c = db.clientes.find((x) => x.id === seg[1]);
    const solapa: Record<string, string> = { ventas: "ventas", ctacte: "cuenta corriente", acopios: "acopios", remitos: "remitos", pendiente: "pendientes", precios: "precios", adjuntos: "adjuntos", historial: "historial" };
    return `${c?.nombreFantasia || c?.razonSocial || "Cliente"}${q.get("tab") && solapa[q.get("tab")!] ? ` · ${solapa[q.get("tab")!]}` : ""}`;
  }
  if (seg[0] === "proveedores" && seg.length === 2 && seg[1] !== "acopios" && seg[1] !== "pendientes") return db.proveedores.find((x) => x.id === seg[1])?.razonSocial ?? "Proveedor";
  if (seg[0] === "cuentas-corrientes" && seg.length === 3) return `Cuenta de ${(seg[1] === "clientes" ? db.clientes : db.proveedores).find((x) => x.id === seg[2])?.razonSocial ?? ""}`;
  if (seg[0] === "ventas" && seg[1] === "notas-pedido" && seg[2] && seg[2] !== "nueva") return db.notasPedido.find((x) => x.id === seg[2])?.numero ?? "Nota de pedido";
  if (seg[0] === "remitos" && seg[1]) return db.remitos.find((x) => x.id === seg[1])?.numero ?? "Remito";
  if (seg[0] === "acopios" && seg[1] && seg[1] !== "nuevo" && seg[1] !== "desacopio") return db.acopios.find((x) => x.id === seg[1])?.numero ?? "Acopio";
  if (seg[0] === "compras" && seg[1] === "oc" && id) return db.ordenesCompra.find((x) => x.id === seg[2])?.numero ?? "Orden de compra";
  if (seg[0] === "proveedores" && seg[1] === "acopios" && seg[2]) return db.acopiosProveedor.find((x) => x.id === seg[2])?.numero ?? "Acopio con proveedor";
  if (seg[0] === "sucursales" && seg[1]) return db.sucursales.find((x) => x.id === seg[1])?.nombre ?? "Sucursal";
  if (path === "/inicio") return "Módulos";
  // Una página de módulo: su nombre (la que mejor coincide con la dirección).
  const paginas = MODULOS.flatMap((m) => m.paginas).filter((p) => sinQuery(p.href) === path);
  const exacta = paginas.find((p) => p.href === url) ?? paginas.find((p) => !p.href.includes("?")) ?? paginas[0];
  return exacta?.nombre ?? "Volver";
}

/** La pila del recorrido con la pantalla actual ya registrada (aunque el registro todavía no haya corrido). */
function pilaActual(pathname: string): string[] {
  const pila = leer();
  return sinQuery(pila.at(-1) ?? "") !== pathname ? aplicarVisita(pila, pathname, pathname + window.location.search) : pila;
}

/** Alta (venta nueva, acopio nuevo…): a un formulario ya enviado no se vuelve. */
function esFormulario(url: string): boolean {
  const [path, query = ""] = url.split("?");
  return /\/(nueva|nuevo)$/.test(path) || new URLSearchParams(query).get("nuevo") === "1";
}

/** Ficha o cuenta corriente de un cliente: /clientes/:id o /cuentas-corrientes/clientes/:id. */
function clienteDeUrl(url: string): string | undefined {
  const seg = sinQuery(url).split("/").filter(Boolean);
  if (seg[0] === "clientes" && seg.length === 2 && seg[1] !== "obras") return seg[1];
  if (seg[0] === "cuentas-corrientes" && seg[1] === "clientes" && seg.length === 3) return seg[2];
  return undefined;
}

/** Documento o pantalla que se abre desde un cliente (venta, remito, acopio, recibo, comprobante, alta con ?cliente=). */
function esDocumento(url: string): boolean {
  const [path, query = ""] = url.split("?");
  const seg = path.split("/").filter(Boolean);
  const q = new URLSearchParams(query);
  if (seg[0] === "ventas" && seg[1] === "notas-pedido" && seg[2]) return true;
  if (seg[0] === "remitos" && seg[1]) return true;
  if (seg[0] === "acopios" && seg[1]) return true;
  if (seg[0] === "ventas" && (seg[1] === "recibos" || seg[1] === "comprobantes" || seg[1] === "cotizaciones") && (q.get("id") || q.get("cliente"))) return true;
  if (seg[0] === "ventas" && seg[1] === "devoluciones" && q.get("id")) return true;
  return false;
}

export interface ContextoCliente {
  clienteId: string;
  /** A dónde volver: la ficha (con su solapa) o la cuenta corriente del cliente. */
  url: string;
  nombre: string;
  solapa?: string;
}

/**
 * Si la pantalla actual es un documento al que se llegó desde un cliente (ficha o cuenta corriente),
 * directo o pasando por otros documentos (venta → remito), devuelve ese cliente: así la barra lateral,
 * la ubicación de arriba y el "volver" siguen en el cliente en vez de saltar a Ventas.
 */
export function useContextoCliente(): ContextoCliente | null {
  const db = useDb();
  const pathname = usePathname();
  const params = useSearchParams();
  const url = pathname + (params.size ? `?${params.toString()}` : "");
  const [ctx, setCtx] = React.useState<{ clienteId: string; url: string } | null>(null);
  React.useEffect(() => {
    if (!esDocumento(url)) return setCtx(null);
    const pila = pilaActual(pathname);
    for (let i = pila.length - 2; i >= 0; i--) {
      const cid = clienteDeUrl(pila[i]);
      if (cid) return setCtx({ clienteId: cid, url: pila[i] });
      if (!esDocumento(pila[i])) break;
    }
    setCtx(null);
  }, [pathname, url]);
  if (!ctx) return null;
  const c = db.clientes.find((x) => x.id === ctx.clienteId);
  if (!c) return null;
  // El documento tiene que ser de ese cliente (si se puede saber).
  const seg = pathname.split("/").filter(Boolean);
  const duenio =
    seg[0] === "ventas" && seg[1] === "notas-pedido" ? db.notasPedido.find((n) => n.id === seg[2])?.clienteId : seg[0] === "remitos" ? db.remitos.find((r) => r.id === seg[1])?.clienteId : seg[0] === "acopios" ? db.acopios.find((a) => a.id === seg[1])?.clienteId : undefined;
  if (duenio && duenio !== c.id) return null;
  const solapa = new URLSearchParams(ctx.url.split("?")[1] ?? "").get("tab") ?? undefined;
  return { clienteId: c.id, url: ctx.url, nombre: c.nombreFantasia || c.razonSocial, solapa: ctx.url.startsWith("/cuentas-corrientes") ? "ctacte" : solapa };
}

export function VolverLink({ href, children }: { href: string; children: React.ReactNode }) {
  const db = useDb();
  const pathname = usePathname();
  const [anterior, setAnterior] = React.useState<string | null>(null);
  React.useEffect(() => {
    const pila = pilaActual(pathname);
    // La última es esta misma pantalla; la anterior es de donde se vino. Los formularios de alta ya
    // usados (la venta nueva que se acaba de confirmar) se saltean: se vuelve a la pantalla de antes.
    let prev: string | undefined;
    for (let i = pila.length - 2; i >= 0; i--) {
      if (sinQuery(pila[i]) === pathname || esFormulario(pila[i])) continue;
      prev = pila[i];
      break;
    }
    setAnterior(prev ?? null);
  }, [pathname]);
  const destino = anterior ?? href;
  // Volver a un cliente (o a un documento abierto desde él) es lo que más se usa: va como botón visible.
  const aCliente = !!anterior && (!!clienteDeUrl(anterior) || esDocumento(anterior));
  return (
    <Link
      href={destino}
      className={
        aCliente
          ? "mb-3 inline-flex h-8 max-w-full items-center gap-1.5 rounded-control border border-border-strong bg-surface px-2.5 text-[13px] font-medium text-ink shadow-sm hover:bg-subtle"
          : "mb-3 inline-flex items-center gap-1 text-[13px] text-muted hover:text-ink"
      }
    >
      <ArrowLeft className="size-4 shrink-0" /> <span className="truncate">{anterior ? `${aCliente ? "Volver a " : ""}${etiqueta(anterior, db)}` : children}</span>
    </Link>
  );
}
