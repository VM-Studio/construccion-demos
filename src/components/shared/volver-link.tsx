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
  // Una página de módulo: su nombre (la que mejor coincide con la dirección).
  const paginas = MODULOS.flatMap((m) => m.paginas).filter((p) => sinQuery(p.href) === path);
  const exacta = paginas.find((p) => p.href === url) ?? paginas.find((p) => !p.href.includes("?")) ?? paginas[0];
  return exacta?.nombre ?? "Volver";
}

export function VolverLink({ href, children }: { href: string; children: React.ReactNode }) {
  const db = useDb();
  const pathname = usePathname();
  const [anterior, setAnterior] = React.useState<string | null>(null);
  React.useEffect(() => {
    let pila = leer();
    // Si esta pantalla todavía no quedó registrada, se calcula la pila como quedará.
    if (sinQuery(pila.at(-1) ?? "") !== pathname) pila = aplicarVisita(pila, pathname, pathname + window.location.search);
    // La última es esta misma pantalla; la anterior es de donde se vino.
    const prev = pila.length > 1 ? pila[pila.length - 2] : undefined;
    setAnterior(prev && sinQuery(prev) !== pathname ? prev : null);
  }, [pathname]);
  const destino = anterior ?? href;
  return (
    <Link href={destino} className="mb-3 inline-flex items-center gap-1 text-[13px] text-muted hover:text-ink">
      <ArrowLeft className="size-4" /> {anterior ? etiqueta(anterior, db) : children}
    </Link>
  );
}
