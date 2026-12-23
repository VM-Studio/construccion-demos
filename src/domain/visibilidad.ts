/**
 * Qué clientes ve cada usuario. Los de rol VENTAS trabajan solo con "Consumidor final" y con sus
 * clientes (los que crean ellos y los que se les asignan en Vendedores): el resto de la cartera, con
 * sus ventas, acopios, remitos y cuentas, no les llega. Los demás roles ven todo.
 */
import type { EstadoInicial, Usuario } from "./types";
import { calcularReservado, lineasPendientes } from "./stock";

/** ¿El usuario ve solo sus clientes? */
export const soloSusClientes = (u: Pick<Usuario, "rol">) => u.rol === "VENTAS";

/** Cliente genérico de mostrador ("Consumidor final" / "CF"), sin importar el tipo de cliente. */
export const esConsumidorFinalGenerico = (c: { razonSocial: string }) => /^\s*(consumidor(es)?\s+final(es)?|c\.?\s?f\.?)\s*$/i.test(c.razonSocial);

export const veCliente = (u: Pick<Usuario, "id" | "rol">, c: { razonSocial: string; vendedorId?: string }) => !soloSusClientes(u) || c.vendedorId === u.id || esConsumidorFinalGenerico(c);

/** Stock comprometido con ventas que el usuario no ve: va anónimo, solo para que el disponible dé bien. */
export interface ComprometidoOculto {
  id: string;
  productoId: string;
  depositoId: string;
  pendiente: number;
  reservado: number;
}

/** Estado que recibe el navegador: el de siempre más lo comprometido que el usuario no ve. */
export type EstadoVisible = EstadoInicial & { comprometidoOculto?: ComprometidoOculto[] };

/** Colecciones que dependen de qué clientes se ven (si cambia un cliente, hay que volver a mandarlas). */
export const COLECCIONES_POR_CLIENTE = ["clientes", "obras", "cotizaciones", "notasPedido", "devoluciones", "ajustesAcopio", "acopios", "remitos", "adjuntos", "comprobantes", "despachos", "hojasRuta", "cobranzas", "cheques", "listasPrecios", "precios"] as const;

/** Estado con solo los clientes del usuario y sus documentos. */
export function filtrarPorCliente(db: EstadoInicial, u: Pick<Usuario, "id" | "rol">): EstadoVisible {
  if (!soloSusClientes(u)) return db;
  const cli = new Set(db.clientes.filter((c) => veCliente(u, c)).map((c) => c.id));
  // Sin cliente: cotizaciones rápidas propias; el resto de los documentos sin cliente (transferencias) se ve.
  const de = <T extends { clienteId?: string }>(xs: T[]) => xs.filter((x) => !x.clienteId || cli.has(x.clienteId));
  const notasPedido = de(db.notasPedido);
  const remitos = de(db.remitos);
  const acopios = de(db.acopios);
  const despachos = de(db.despachos);
  const visAcopio = new Set(acopios.map((a) => a.id));
  const visDespacho = new Set(despachos.map((d) => d.id));
  const listasPrecios = db.listasPrecios.filter((l) => !l.clienteId || cli.has(l.clienteId));
  const visLista = new Set(listasPrecios.map((l) => l.id));
  const v: EstadoInicial = {
    ...db,
    clientes: db.clientes.filter((c) => cli.has(c.id)),
    obras: de(db.obras),
    cotizaciones: db.cotizaciones.filter((c) => (c.clienteId ? cli.has(c.clienteId) : c.vendedorId === u.id)),
    notasPedido,
    remitos,
    acopios,
    despachos,
    devoluciones: de(db.devoluciones),
    ajustesAcopio: db.ajustesAcopio.filter((a) => visAcopio.has(a.acopioId)),
    hojasRuta: db.hojasRuta.map((h) => (h.despachoIds.every((d) => visDespacho.has(d)) ? h : { ...h, despachoIds: h.despachoIds.filter((d) => visDespacho.has(d)) })),
    comprobantes: de(db.comprobantes),
    cobranzas: de(db.cobranzas),
    cheques: de(db.cheques),
    listasPrecios,
    precios: listasPrecios.length === db.listasPrecios.length ? db.precios : db.precios.filter((p) => visLista.has(p.listaPreciosId)),
  };
  const ocultos = idsOcultos(db, v);
  // Los adjuntos y el stock comprometido salen de comparar con todo.
  return { ...v, adjuntos: db.adjuntos.filter((a) => !ocultos.has(a.entidadId)), comprometidoOculto: comprometidoOculto(db, v) };
}

/** Ids de clientes y documentos que están en `todo` y el usuario no ve. */
export function idsOcultos(todo: EstadoInicial, visible: EstadoInicial): Set<string> {
  const out = new Set<string>();
  for (const k of ["clientes", "obras", "cotizaciones", "notasPedido", "devoluciones", "ajustesAcopio", "acopios", "remitos", "comprobantes", "despachos", "cobranzas", "cheques", "listasPrecios"] as const) {
    if (todo[k] === visible[k]) continue;
    const vis = new Set((visible[k] as { id: string }[]).map((x) => x.id));
    for (const x of todo[k] as { id: string }[]) if (!vis.has(x.id)) out.add(x.id);
  }
  return out;
}

function comprometidoOculto(todo: EstadoInicial, v: EstadoInicial): ComprometidoOculto[] {
  const vis = new Set(v.notasPedido.map((n) => n.id));
  const m = new Map<string, ComprometidoOculto>();
  const en = (productoId: string, depositoId: string) => {
    const id = `${productoId}|${depositoId}`;
    const x = m.get(id) ?? { id, productoId, depositoId, pendiente: 0, reservado: 0 };
    m.set(id, x);
    return x;
  };
  for (const l of lineasPendientes(todo.notasPedido.filter((n) => !vis.has(n.id)), todo.remitos)) en(l.productoId, l.depositoId).pendiente += l.pendiente;
  const remVis = new Set(v.remitos.map((r) => r.id));
  const ocultos = todo.remitos.filter((r) => r.estado === "PICKING" && !remVis.has(r.id));
  for (const r of ocultos) for (const pid of new Set(r.items.map((i) => i.productoId))) en(pid, r.depositoId).reservado = calcularReservado(pid, r.depositoId, ocultos);
  return [...m.values()];
}

/** ¿El cliente va en los listados de esta sucursal? Consumidor final va en todas, y a un vendedor no se le esconde ninguno de los suyos. */
export const enListadoDeSucursal = (u: Pick<Usuario, "rol"> | undefined, c: { razonSocial: string; sucursalPreferidaId: string }, sucursalId: string | null | undefined) =>
  !sucursalId || c.sucursalPreferidaId === sucursalId || (!!u && soloSusClientes(u)) || esConsumidorFinalGenerico(c);
