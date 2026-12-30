/**
 * Registro de las acciones de negocio expuestas: módulo, permiso que exige el servicio
 * (además de los que verifica cada regla del dominio), id del diccionario de impactos
 * (modo capacitación), rutas a revalidar y filas a bloquear con FOR UPDATE.
 */
import type { Permiso } from "@/domain/permisos";
import type { EstadoInicial } from "@/domain/types";
import type { AccionesNegocio, NombreAccion } from "@/store/negocio";
import type { Bloqueos } from "../motor";

export type Modulo = "catalogo" | "stock" | "compras" | "proveedores" | "clientes" | "ventas" | "acopios" | "remitos" | "despachos" | "finanzas" | "configuracion";

export interface DefinicionAccion<N extends NombreAccion> {
  modulo: Modulo;
  /** Alcanza con tener alguno. */
  permiso: Permiso | Permiso[];
  accionId?: string;
  rutas: string[];
  bloqueos?: (args: Parameters<AccionesNegocio[N]>, db: EstadoInicial) => Bloqueos;
}

type Registro = { [N in Exclude<NombreAccion, NoExpuestas>]: DefinicionAccion<N> };

/** Acciones del demo que no existen en el sistema real. */
/** `registrarResultadoArca` solo lo corre el servidor (facturacionArca.ts), nunca el navegador. */
export type NoExpuestas = "refrescarEstadosAcopios" | "registrarResultadoArca";

const npDeposito = (db: EstadoInicial, npId: string) => db.notasPedido.find((n) => n.id === npId);
const remitoDe = (db: EstadoInicial, id: string) => db.remitos.find((r) => r.id === id);
const stockDe = (productoIds: string[], depositoIds: (string | undefined)[]): Bloqueos => ({ stock: { productoIds: [...new Set(productoIds)], depositoIds: [...new Set(depositoIds.filter(Boolean) as string[])] } });

/** Artículos y depósitos que puede tocar una venta: el suyo y los de los artículos que salen siempre de otro (CD). */
const stockVenta = (db: EstadoInicial, items: { productoId: string }[], depositoId: string | undefined, npId?: string): Bloqueos => {
  const np = npId ? npDeposito(db, npId) : undefined;
  const ids = new Set([...items, ...(np?.items ?? [])].map((i) => i.productoId));
  return stockDe([...ids], [depositoId, np?.depositoId, ...(np?.items ?? []).map((i) => i.depositoId), ...db.productos.filter((p) => ids.has(p.id)).map((p) => p.depositoSalidaId)]);
};

const R = {
  ventas: ["/ventas", "/pendientes-entrega", "/stock", "/tablero", "/inicio"],
  stock: ["/stock", "/productos", "/tablero"],
  compras: ["/compras", "/proveedores", "/stock", "/tablero"],
  acopios: ["/acopios", "/clientes", "/tablero"],
  remitos: ["/remitos", "/ventas", "/stock", "/despachos"],
  despachos: ["/despachos", "/remitos", "/pendientes-entrega"],
  finanzas: ["/cuentas-corrientes", "/ventas", "/compras", "/tablero"],
  catalogo: ["/productos", "/ventas/listas-precios", "/stock"],
  clientes: ["/clientes", "/cuentas-corrientes"],
  proveedores: ["/proveedores", "/cuentas-corrientes"],
  config: ["/configuracion"],
};

export const REGISTRO: Registro = {
  // ── Catálogo ──
  guardarProducto: { modulo: "catalogo", permiso: "productos.editar", accionId: "crearArticulo", rutas: R.catalogo },
  duplicarProducto: { modulo: "catalogo", permiso: "productos.editar", accionId: "duplicarProducto", rutas: R.catalogo },
  eliminarProducto: { modulo: "catalogo", permiso: "productos.editar", accionId: "eliminarProducto", rutas: [...R.catalogo, ...R.acopios, ...R.compras] },
  crearSerieProductos: { modulo: "catalogo", permiso: "productos.editar", accionId: "crearSerieProductos", rutas: R.catalogo },
  actualizarPrecio: { modulo: "catalogo", permiso: "precios.editar", accionId: "actualizarPrecio", rutas: R.catalogo },
  aplicarCambiosPrecios: { modulo: "catalogo", permiso: "precios.editar", accionId: "actualizarPreciosMasivo", rutas: R.catalogo },
  guardarLista: { modulo: "catalogo", permiso: "precios.editar", rutas: [...R.catalogo, ...R.clientes] },
  quitarPrecioLista: { modulo: "catalogo", permiso: "precios.editar", rutas: R.catalogo },
  guardarRubro: { modulo: "catalogo", permiso: "productos.editar", rutas: R.catalogo },
  importarArticulos: { modulo: "catalogo", permiso: "productos.editar", accionId: "importarArticulos", rutas: R.catalogo },
  // ── Clientes y proveedores ──
  guardarCliente: { modulo: "clientes", permiso: "clientes.editar", accionId: "crearCliente", rutas: R.clientes },
  eliminarCliente: { modulo: "clientes", permiso: "clientes.editar", accionId: "eliminarCliente", rutas: R.clientes },
  guardarObra: { modulo: "clientes", permiso: ["ventas.editar", "clientes.editar"], accionId: "crearObra", rutas: R.clientes },
  importarClientes: { modulo: "clientes", permiso: "clientes.editar", accionId: "importarClientes", rutas: R.clientes },
  asignarClientesVendedor: { modulo: "clientes", permiso: "clientes.editar", accionId: "asignarClientesVendedor", rutas: [...R.clientes, "/ventas/vendedores"] },
  marcarVendedor: { modulo: "clientes", permiso: "config.ver", accionId: "marcarVendedor", rutas: ["/ventas/vendedores"] },
  guardarProveedor: { modulo: "proveedores", permiso: "proveedores.editar", accionId: "crearProveedor", rutas: R.proveedores },
  importarProveedores: { modulo: "proveedores", permiso: "proveedores.editar", accionId: "importarProveedores", rutas: R.proveedores },
  // ── Compras ──
  guardarOC: { modulo: "compras", permiso: "compras.editar", accionId: "crearOrdenCompra", rutas: R.compras },
  confirmarOC: { modulo: "compras", permiso: "compras.confirmar", accionId: "confirmarOrdenCompra", rutas: R.compras },
  modificarOC: {
    modulo: "compras",
    permiso: "compras.editar",
    accionId: "modificarOrdenCompra",
    rutas: R.compras,
    bloqueos: ([id, data], db) => stockDe([...(db.ordenesCompra.find((o) => o.id === id)?.items ?? []).map((i) => i.productoId), ...data.items.map((i) => i.productoId)], [data.depositoDestinoId]),
  },
  cambiarEstadoOC: { modulo: "compras", permiso: ["compras.editar", "compras.confirmar"], accionId: "confirmarOrdenCompra", rutas: R.compras },
  cancelarSaldoOC: { modulo: "compras", permiso: "compras.editar", accionId: "cancelarOrdenCompra", rutas: R.compras },
  eliminarOC: { modulo: "compras", permiso: "compras.editar", accionId: "eliminarOrdenCompra", rutas: R.compras },
  recibirMercaderia: {
    modulo: "compras",
    permiso: "compras.recibir",
    accionId: "registrarRecepcion",
    rutas: R.compras,
    bloqueos: ([data], db) => stockDe((db.ordenesCompra.find((o) => o.id === data.ordenCompraId)?.items ?? []).map((i) => i.productoId), [data.depositoId]),
  },
  reclamarOC: { modulo: "compras", permiso: "compras.editar", accionId: "reclamarOC", rutas: R.compras },
  cargarFacturaProveedor: {
    modulo: "compras",
    permiso: "compras.recibir",
    accionId: "cargarFacturaProveedor",
    rutas: R.compras,
    bloqueos: ([data], db) => stockDe([...data.items.map((i) => i.productoId), ...(data.ordenCompraId ? (db.ordenesCompra.find((o) => o.id === data.ordenCompraId)?.items ?? []).map((i) => i.productoId) : [])], [data.depositoId]),
  },
  crearAcopioProveedor: { modulo: "proveedores", permiso: "acopiosProveedor.editar", accionId: "crearAcopioProveedor", rutas: R.compras },
  extenderVencimientoACP: { modulo: "proveedores", permiso: "acopiosProveedor.editar", accionId: "extenderVencimientoAcopioProveedor", rutas: R.compras },
  cancelarACP: { modulo: "proveedores", permiso: "acopiosProveedor.editar", accionId: "cancelarAcopioProveedor", rutas: R.compras },
  // ── Stock ──
  crearTransferencia: { modulo: "stock", permiso: "stock.transferir", accionId: "transferirStock", rutas: R.stock, bloqueos: ([d]) => stockDe(d.items.map((i) => i.productoId), [d.depositoOrigenId, d.depositoDestinoId]) },
  despacharTransferencia: {
    modulo: "stock",
    permiso: "stock.transferir",
    accionId: "transferirStock",
    rutas: R.stock,
    bloqueos: ([id], db) => {
      const t = db.transferencias.find((x) => x.id === id);
      return stockDe(t?.items.map((i) => i.productoId) ?? [], [t?.depositoOrigenId]);
    },
  },
  recibirTransferencia: {
    modulo: "stock",
    permiso: "stock.transferir",
    accionId: "recibirTransferencia",
    rutas: R.stock,
    bloqueos: ([id], db) => {
      const t = db.transferencias.find((x) => x.id === id);
      return stockDe(t?.items.map((i) => i.productoId) ?? [], [t?.depositoDestinoId]);
    },
  },
  cancelarTransferencia: { modulo: "stock", permiso: "stock.transferir", accionId: "cancelarTransferencia", rutas: R.stock },
  armarPresentaciones: { modulo: "stock", permiso: "stock.ajustar", accionId: "armarPresentaciones", rutas: R.stock, bloqueos: ([d]) => stockDe([d.materialId, ...d.items.map((i) => i.productoId)], [d.depositoId]) },
  crearAjuste: { modulo: "stock", permiso: "stock.ajustar", accionId: "crearAjuste", rutas: R.stock, bloqueos: ([d]) => stockDe(d.items.map((i) => i.productoId), [d.depositoId]) },
  // ── Ventas ──
  guardarNotaPedido: { modulo: "ventas", permiso: "ventas.editar", accionId: "guardarBorradorNotaPedido", rutas: R.ventas },
  confirmarNotaPedido: {
    modulo: "ventas",
    permiso: ["ventas.editar", "ventas.confirmar"],
    accionId: "confirmarNotaPedidoNueva",
    rutas: [...R.ventas, ...R.acopios],
    bloqueos: ([id], db) => {
      const np = npDeposito(db, id);
      return { ...stockVenta(db, [], np?.depositoId, np?.id), acopioIds: np?.acopioId ? [np.acopioId] : [] };
    },
  },
  crearNotaPedido: {
    modulo: "ventas",
    permiso: ["ventas.editar", "ventas.confirmar"],
    accionId: "confirmarNotaPedidoNueva",
    rutas: [...R.ventas, ...R.acopios],
    bloqueos: ([d], db) => ({ ...stockVenta(db, d.items, d.acopioId ? (db.acopios.find((a) => a.id === d.acopioId)?.depositoId ?? d.depositoId) : d.depositoId), acopioIds: d.acopioId ? [d.acopioId] : [] }),
  },
  eliminarBorradorNP: { modulo: "ventas", permiso: "ventas.editar", rutas: R.ventas },
  anularNotaPedido: { modulo: "ventas", permiso: "ventas.anular", accionId: "anularNotaPedido", rutas: [...R.ventas, ...R.acopios], bloqueos: ([id], db) => ({ acopioIds: npDeposito(db, id)?.acopioId ? [npDeposito(db, id)!.acopioId!] : [] }) },
  generarRemito: { modulo: "remitos", permiso: "ventas.editar", accionId: "generarRemito", rutas: R.remitos, bloqueos: ([id], db) => stockVenta(db, [], undefined, id) },
  rehacerRemitos: {
    modulo: "remitos",
    permiso: ["ventas.editar", "acopios.editar"],
    accionId: "rehacerRemitos",
    rutas: [...R.remitos, ...R.acopios, ...R.despachos],
    bloqueos: ([id], db) => {
      const np = npDeposito(db, id);
      return { ...stockVenta(db, [], np?.depositoId, id), acopioIds: np?.acopioId ? [np.acopioId] : [] };
    },
  },
  retiroEnMostrador: { modulo: "remitos", permiso: "ventas.editar", accionId: "retiroEnMostrador", rutas: R.remitos, bloqueos: ([id], db) => stockVenta(db, [], undefined, id) },
  facturarNotaPedido: { modulo: "ventas", permiso: "ventas.facturar", accionId: "facturarNotaPedido", rutas: [...R.ventas, ...R.finanzas] },
  modificarVenta: {
    modulo: "ventas",
    permiso: ["ventas.editar", "acopios.editar"],
    accionId: "modificarVenta",
    rutas: [...R.ventas, ...R.finanzas, ...R.acopios],
    bloqueos: ([id, d], db) => {
      const np = npDeposito(db, id);
      return { ...stockVenta(db, d.items, np?.depositoId, id), acopioIds: np?.acopioId ? [np.acopioId] : [] };
    },
  },
  registrarDevolucion: {
    modulo: "ventas",
    permiso: "ventas.editar",
    accionId: "crearDevolucion",
    rutas: [...R.ventas, ...R.acopios, ...R.remitos],
    bloqueos: ([d], db) => {
      const np = npDeposito(db, d.notaPedidoId);
      return { ...stockVenta(db, [], np?.depositoId, np?.id), acopioIds: np?.acopioId ? [np.acopioId] : [] };
    },
  },
  guardarCotizacion: { modulo: "ventas", permiso: "ventas.editar", accionId: "crearCotizacion", rutas: R.ventas },
  cambiarEstadoCotizacion: { modulo: "ventas", permiso: "ventas.editar", accionId: "crearCotizacion", rutas: R.ventas },
  crearVenta: {
    modulo: "ventas",
    permiso: ["ventas.editar", "ventas.confirmar"],
    accionId: "confirmarNotaPedidoNueva",
    rutas: [...R.ventas, ...R.finanzas],
    bloqueos: ([d], db) => ({ ...stockVenta(db, d.items, d.acopioId ? (db.acopios.find((a) => a.id === d.acopioId)?.depositoId ?? d.depositoId) : d.depositoId), acopioIds: d.acopioId ? [d.acopioId] : [] }),
  },
  aceptarCotizacion: {
    modulo: "ventas",
    permiso: "ventas.confirmar",
    accionId: "aceptarCotizacion",
    rutas: [...R.ventas, ...R.finanzas, ...R.clientes],
    bloqueos: ([id, a], db) => {
      const c = db.cotizaciones.find((x) => x.id === id);
      const suc = a.sucursalId ?? c?.sucursalId;
      return stockVenta(db, c?.items ?? [], a.depositoId ?? db.sucursales.find((s) => s.id === suc)?.depositoId);
    },
  },
  rechazarCotizacion: { modulo: "ventas", permiso: "ventas.editar", accionId: "rechazarCotizacion", rutas: R.ventas },
  recuperarCotizacion: { modulo: "ventas", permiso: "ventas.editar", accionId: "recuperarCotizacion", rutas: R.ventas },
  eliminarCotizacion: { modulo: "ventas", permiso: "ventas.editar", accionId: "eliminarCotizacion", rutas: R.ventas },
  anularVenta: {
    modulo: "ventas",
    permiso: "ventas.anular",
    accionId: "anularVenta",
    rutas: [...R.ventas, ...R.finanzas, ...R.remitos],
    bloqueos: ([id], db) => {
      const np = npDeposito(db, id);
      return { ...stockVenta(db, [], np?.depositoId, np?.id), acopioIds: np?.acopioId ? [np.acopioId] : [] };
    },
  },
  cambiarFechaComprobante: { modulo: "ventas", permiso: "ventas.editar", accionId: "cambiarFechaComprobante", rutas: [...R.ventas, ...R.finanzas] },
  cambiarFechaVenta: { modulo: "ventas", permiso: "ventas.editar", accionId: "cambiarFechaVenta", rutas: [...R.ventas, ...R.finanzas] },
  recuperarVenta: { modulo: "ventas", permiso: "ventas.editar", accionId: "recuperarVenta", rutas: R.ventas },
  anularFactura: {
    modulo: "ventas",
    permiso: "ventas.anular",
    accionId: "anularFactura",
    rutas: [...R.ventas, ...R.finanzas],
    bloqueos: ([id], db) => {
      const np = npDeposito(db, db.comprobantes.find((c) => c.id === id)?.notaPedidoId ?? "");
      return { ...stockVenta(db, [], np?.depositoId, np?.id), acopioIds: np?.acopioId ? [np.acopioId] : [] };
    },
  },
  // ── Acopios ──
  crearAcopio: { modulo: "acopios", permiso: "acopios.editar", accionId: "crearAcopio", rutas: [...R.acopios, ...R.finanzas] },
  modificarAcopio: { modulo: "acopios", permiso: "acopios.editar", accionId: "modificarAcopio", rutas: [...R.acopios, ...R.finanzas], bloqueos: ([id]) => ({ acopioIds: [id] }) },
  traspasarSaldo: { modulo: "acopios", permiso: "acopios.traspasar", accionId: "traspasarSaldoAcopio", rutas: R.acopios, bloqueos: ([o, d]) => ({ acopioIds: [o, d] }) },
  ajustarSaldoAcopio: { modulo: "acopios", permiso: "acopios.autorizar", accionId: "ajustarSaldoAcopio", rutas: R.acopios, bloqueos: ([id]) => ({ acopioIds: [id] }) },
  extenderVencimientoAcopio: { modulo: "acopios", permiso: "acopios.autorizar", accionId: "extenderVencimientoAcopio", rutas: R.acopios, bloqueos: ([id]) => ({ acopioIds: [id] }) },
  eliminarAcopio: { modulo: "acopios", permiso: "acopios.autorizar", accionId: "eliminarAcopio", rutas: [...R.acopios, ...R.finanzas], bloqueos: ([id]) => ({ acopioIds: [id] }) },
  cancelarAcopio: { modulo: "acopios", permiso: "acopios.autorizar", accionId: "cancelarAcopio", rutas: [...R.acopios, ...R.finanzas], bloqueos: ([id]) => ({ acopioIds: [id] }) },
  // ── Remitos y adjuntos ──
  iniciarPicking: { modulo: "remitos", permiso: "remitos.operar", accionId: "iniciarPicking", rutas: R.remitos, bloqueos: ([id], db) => stockDe(remitoDe(db, id)?.items.map((i) => i.productoId) ?? [], [remitoDe(db, id)?.depositoId]) },
  marcarRemitoHecho: { modulo: "remitos", permiso: "remitos.operar", accionId: "marcarRemitoHecho", rutas: [...R.remitos, ...R.acopios], bloqueos: ([id], db) => stockDe(remitoDe(db, id)?.items.map((i) => i.productoId) ?? [], [remitoDe(db, id)?.depositoId]) },
  anularRemito: { modulo: "remitos", permiso: "ventas.anular", accionId: "anularRemito", rutas: R.remitos },
  comentarRemito: { modulo: "remitos", permiso: "remitos.ver", accionId: "comentarRemito", rutas: R.remitos },
  registrarAdjunto: { modulo: "remitos", permiso: "remitos.ver", accionId: "subirRemitoFirmado", rutas: R.remitos },
  eliminarAdjuntoMeta: { modulo: "remitos", permiso: "remitos.ver", rutas: R.remitos },
  // ── Despachos ──
  crearDespacho: { modulo: "despachos", permiso: "ventas.editar", accionId: "programarEntrega", rutas: R.despachos },
  programarEntregas: { modulo: "despachos", permiso: "ventas.editar", accionId: "programarEntrega", rutas: R.despachos },
  iniciarPreparacion: { modulo: "despachos", permiso: "despachos.operar", accionId: "iniciarPreparacion", rutas: R.despachos },
  finalizarDespacho: { modulo: "despachos", permiso: "despachos.operar", accionId: "finalizarDespacho", rutas: [...R.despachos, ...R.stock] },
  asignarPosicion: { modulo: "despachos", permiso: "despachos.operar", accionId: "asignarPosicion", rutas: R.despachos },
  reprogramarDespacho: { modulo: "despachos", permiso: "ventas.editar", accionId: "reprogramarDespacho", rutas: R.despachos },
  cancelarDespacho: { modulo: "despachos", permiso: "despachos.operar", accionId: "cancelarDespacho", rutas: R.despachos },
  marcarEntregado: { modulo: "despachos", permiso: "despachos.operar", accionId: "marcarEntregado", rutas: R.despachos },
  asignarAHojaRuta: { modulo: "despachos", permiso: "despachos.operar", accionId: "armarHojaRuta", rutas: R.despachos },
  quitarDeHojaRuta: { modulo: "despachos", permiso: "despachos.operar", accionId: "armarHojaRuta", rutas: R.despachos },
  moverEnHojaRuta: { modulo: "despachos", permiso: "despachos.operar", accionId: "armarHojaRuta", rutas: R.despachos },
  cambiarChoferHoja: { modulo: "despachos", permiso: "despachos.operar", accionId: "armarHojaRuta", rutas: R.despachos },
  iniciarRecorrido: { modulo: "despachos", permiso: "despachos.operar", accionId: "iniciarRecorrido", rutas: [...R.despachos, ...R.stock] },
  cerrarHojaRuta: { modulo: "despachos", permiso: "despachos.operar", accionId: "cerrarHojaRuta", rutas: R.despachos },
  guardarVehiculo: { modulo: "despachos", permiso: "vehiculos.editar", accionId: "crearVehiculo", rutas: R.despachos },
  guardarChofer: { modulo: "despachos", permiso: "vehiculos.editar", accionId: "crearChofer", rutas: R.despachos },
  // ── Finanzas ──
  registrarCobranza: { modulo: "finanzas", permiso: "ctacte.cobrar", accionId: "registrarCobro", rutas: [...R.finanzas, ...R.acopios] },
  registrarPagoProveedor: { modulo: "finanzas", permiso: "ctacte.pagar", accionId: "crearOrdenPago", rutas: R.finanzas },
  anularCobranza: { modulo: "finanzas", permiso: "ctacte.cobrar", accionId: "anularRecibo", rutas: [...R.finanzas, ...R.acopios] },
  modificarCobranza: { modulo: "finanzas", permiso: "ctacte.cobrar", accionId: "modificarRecibo", rutas: [...R.finanzas, ...R.acopios] },
  anularPagoProveedor: { modulo: "finanzas", permiso: "ctacte.pagar", accionId: "anularOrdenPago", rutas: R.finanzas },
  compensarCuentas: { modulo: "finanzas", permiso: "ctacte.cobrar", accionId: "compensarCuentas", rutas: [...R.finanzas, ...R.clientes, ...R.proveedores] },
  cargarSaldoInicial: { modulo: "finanzas", permiso: ["ctacte.cobrar", "ctacte.pagar"], accionId: "cargarSaldoInicial", rutas: R.finanzas },
  cambiarEstadoCheque: { modulo: "finanzas", permiso: "ctacte.cobrar", accionId: "cambiarEstadoCheque", rutas: [...R.finanzas, "/tesoreria"] },
  aplicarSaldoAFavor: { modulo: "finanzas", permiso: "ctacte.cobrar", accionId: "aplicarSaldoAFavor", rutas: R.finanzas },
  aplicarSaldoAFavorProveedor: { modulo: "finanzas", permiso: "ctacte.pagar", accionId: "aplicarSaldoAFavorProveedor", rutas: R.finanzas },
  guardarCaja: { modulo: "finanzas", permiso: "caja.administrar", accionId: "guardarCaja", rutas: ["/caja", "/tesoreria"] },
  registrarMovimientoCaja: { modulo: "finanzas", permiso: "caja.operar", accionId: "movimientoCaja", rutas: ["/caja"] },
  transferirEntreCajas: { modulo: "finanzas", permiso: "caja.operar", accionId: "transferenciaCaja", rutas: ["/caja"] },
  anularMovimientoCaja: { modulo: "finanzas", permiso: "caja.operar", accionId: "anularMovimientoCaja", rutas: ["/caja"] },
  registrarArqueo: { modulo: "finanzas", permiso: "caja.operar", accionId: "arqueoCaja", rutas: ["/caja"] },
  registrarMovimientoBanco: { modulo: "finanzas", permiso: "caja.operar", accionId: "movimientoBanco", rutas: ["/tesoreria", "/caja"] },
  ajustarSaldoBanco: { modulo: "finanzas", permiso: "caja.administrar", accionId: "ajustarSaldoBanco", rutas: ["/tesoreria", "/caja", ...R.config] },
  transferenciaTesoreria: { modulo: "finanzas", permiso: "caja.operar", accionId: "transferenciaTesoreria", rutas: ["/tesoreria", "/caja"] },
  anularMovimientoBanco: { modulo: "finanzas", permiso: "caja.operar", accionId: "anularMovimientoBanco", rutas: ["/tesoreria", "/caja"] },
  registrarConciliacion: { modulo: "finanzas", permiso: "caja.administrar", accionId: "conciliacionBancaria", rutas: ["/tesoreria"] },
  guardarPrestamo: { modulo: "finanzas", permiso: "caja.administrar", accionId: "guardarPrestamo", rutas: ["/tesoreria", "/inicio"] },
  precancelarPrestamo: { modulo: "finanzas", permiso: "caja.administrar", accionId: "precancelarPrestamo", rutas: ["/tesoreria"] },
  anularPrestamo: { modulo: "finanzas", permiso: "caja.administrar", accionId: "anularPrestamo", rutas: ["/tesoreria"] },
  guardarVencimiento: { modulo: "finanzas", permiso: "caja.operar", accionId: "guardarVencimiento", rutas: ["/tesoreria", "/inicio"] },
  pagarVencimiento: { modulo: "finanzas", permiso: "caja.operar", accionId: "pagarVencimiento", rutas: ["/tesoreria", "/caja", "/inicio"] },
  anularPagoVencimiento: { modulo: "finanzas", permiso: "caja.operar", accionId: "anularPagoVencimiento", rutas: ["/tesoreria", "/caja"] },
  eliminarVencimiento: { modulo: "finanzas", permiso: "caja.operar", accionId: "eliminarVencimiento", rutas: ["/tesoreria"] },
  pagarDesdeLista: { modulo: "finanzas", permiso: ["ctacte.pagar", "caja.operar"], accionId: "pagarDesdeLista", rutas: ["/tesoreria", "/caja", "/inicio", ...R.finanzas] },
  cobrarDesdeLista: { modulo: "finanzas", permiso: "ctacte.cobrar", accionId: "cobrarDesdeLista", rutas: ["/tesoreria", "/caja", "/inicio", ...R.finanzas] },
  // ── Configuración ──
  actualizarConfig: { modulo: "configuracion", permiso: "config.ver", rutas: R.config },
  actualizarEmpresa: { modulo: "configuracion", permiso: "config.ver", rutas: R.config },
  guardarSucursal: { modulo: "configuracion", permiso: "config.ver", accionId: "guardarSucursal", rutas: [...R.config, "/sucursales"] },
  guardarDeposito: { modulo: "configuracion", permiso: "config.ver", accionId: "guardarDeposito", rutas: [...R.config, "/sucursales"] },
  eliminarSucursal: { modulo: "configuracion", permiso: "config.ver", accionId: "eliminarSucursal", rutas: [...R.config, "/sucursales"] },
  eliminarDeposito: { modulo: "configuracion", permiso: "config.ver", accionId: "eliminarDeposito", rutas: [...R.config, "/sucursales"] },
  guardarUsuario: { modulo: "configuracion", permiso: "config.usuarios", rutas: R.config },
  guardarUnidadNegocio: { modulo: "configuracion", permiso: "config.ver", rutas: R.config },
  establecerNumeroInicial: { modulo: "configuracion", permiso: "config.usuarios", accionId: "establecerNumeroInicial", rutas: R.config },
  guardarMotivosAjuste: { modulo: "configuracion", permiso: "config.ver", rutas: R.config },
  guardarTiposCliente: { modulo: "configuracion", permiso: "config.ver", rutas: R.config },
  guardarRazonSocial: { modulo: "configuracion", permiso: "config.ver", accionId: "guardarRazonSocial", rutas: [...R.config, "/tesoreria"] },
  eliminarRazonSocial: { modulo: "configuracion", permiso: "config.ver", rutas: [...R.config, "/tesoreria"] },
  guardarBanco: { modulo: "configuracion", permiso: "config.ver", accionId: "guardarBanco", rutas: [...R.config, "/tesoreria"] },
  eliminarBanco: { modulo: "configuracion", permiso: "config.ver", rutas: [...R.config, "/tesoreria"] },
  registrarEvento: { modulo: "configuracion", permiso: "tablero.ver", rutas: [] },
};

export type NombreExpuesto = keyof typeof REGISTRO;
export const NOMBRES_EXPUESTOS = Object.keys(REGISTRO) as NombreExpuesto[];
