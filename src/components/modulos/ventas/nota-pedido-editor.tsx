"use client";
import { presentarAcopiado } from "@/lib/lineas";
import { round2 } from "@/lib/redondeo";
import { faltaCuenta } from "@/domain/caja";
import { esConsumidorFinalGenerico } from "@/domain/visibilidad";
import { depositoSalida } from "@/domain/stock";
import { opcionesVendedor } from "@/domain/vendedores";
import * as React from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { AlertTriangle, Calculator, CheckCircle2, Clock, Info, Plus, Save, ShieldAlert, Users } from "lucide-react";
import { useStore } from "@/store";
import { posicionEn, useAcopiosResumen, useDb, usePendientes, usePosiciones, usePuede, useUnidadNegocio, useSucursalPropia, useUsuario } from "@/store/selectors";
import type { Circuito, FormaPagoVenta, ModalidadEntrega, Moneda, NotaPedido, OrigenVenta, Producto } from "@/domain/types";
import { precioLista } from "@/domain/precios";
import { calcularTotales, ventaNeta } from "@/domain/ventas";
import { articulosAcopiados, precioCongelado } from "@/domain/acopios";
import { textoAcopiado } from "@/components/modulos/acopios/articulos-acopiados";
import { puede } from "@/domain/permisos";
import type { OpcionesConfirmacion } from "@/store/slices/ventas";
import { PageHeader } from "@/components/shared/page-header";
import { ItemsGrid, type LineaBase } from "@/components/shared/items-grid";
import { SelectorCliente } from "@/components/shared/alta-rapida";
import { NuevaObraDialog, ObraSelect } from "@/components/shared/obra-select";
import { prerequisitos } from "@/domain/prerequisitos";
import { saldoAFavorCliente } from "@/domain/cuentasCorrientes";
import { CircuitoBadge } from "@/components/shared/circuito-badge";
import { SelectorRazonSocial, nombreRazonSocial } from "@/components/shared/multiempresa";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, DateInput } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Segmented } from "@/components/ui/tabs";
import { Switch } from "@/components/ui/switch";
import { FormField } from "@/components/ui/form-field";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Sheet, SheetContent, SheetBody, SheetHeader } from "@/components/ui/sheet";
import { formatDate, formatMoney, formatPercent } from "@/lib/format";
import { diaLocal } from "@/lib/periodos";
import { cn, newId } from "@/lib/utils";
import { AvisoFaltantes } from "@/components/shared/aviso-faltantes";
import { medir } from "@/capacitacion";
import { PendientesTabla } from "./pendientes-tabla";
import { CalculadoraHierros } from "./cotizaciones";
import { baseDesdeBarras, cantidadExacta, esBarraDeHierro, precioABase, precioEn } from "@/domain/unidades";
import { obtenerDb } from "@/lib/datos/almacen";
import { CobroRapido, MediosEditor, mediosParaEnviar, nuevoMedio, pesosDe, type FilaMedio } from "@/components/shared/medios-editor";
import { aDolares, formatUSD, useTipoCambio, useTipoCambioFecha } from "@/lib/tipo-cambio";
import { NumberInput } from "@/components/ui/input";

interface Linea extends LineaBase {
  obraId?: string;
  /** Precio en USD cargado a mano (por unidad de venta): si cambia el tipo de cambio, se recalcula el precio en pesos. */
  precioUSD?: number;
}

const deInput = (v: string, hora = 9) => {
  const [y, m, d] = v.split("-").map(Number);
  const n = new Date();
  return new Date(y, m - 1, d, v === diaLocal(n) ? n.getHours() : hora, v === diaLocal(n) ? n.getMinutes() : 0).toISOString();
};

/** Alta / edición de nota de pedido: venta nueva o retiro de acopio, con forma de pago, circuito y entrega. */
export function NotaPedidoEditor({ borrador }: { borrador?: NotaPedido }) {
  const db = useDb();
  const router = useRouter();
  const params = useSearchParams();
  const usuario = useUsuario();
  const unActiva = useUnidadNegocio();
  const acopiosRes = useAcopiosResumen();
  const posiciones = usePosiciones();
  const verMargen = usePuede("margenes.ver");
  const cotizacion = params.get("cotizacion") ? db.cotizaciones.find((c) => c.id === params.get("cotizacion")) : undefined;
  // Repetir una venta anterior: mismo cliente, artículos, cantidades y obras, a precios de hoy.
  const repetir = !borrador && params.get("repetir") ? db.notasPedido.find((n) => n.id === params.get("repetir")) : undefined;
  const base = borrador ?? repetir;
  /** «Entregar» desde el acopio (pestaña Pendiente de entrega): la nota arranca con lo que le queda de ese artículo. */
  const articuloDelAcopio = () => {
    const ac = !base && params.get("articulo") ? db.acopios.find((a) => a.id === params.get("acopio")) : undefined;
    const art = ac ? articulosAcopiados(ac, db.notasPedido, db.devoluciones, db.productos).find((a) => a.productoId === params.get("articulo")) : undefined;
    if (!ac || !art || art.queda <= 0) return undefined;
    return [{ id: newId("l"), productoId: art.productoId, obraId: ac.obraIds[0], cantidad: art.queda, unidadVenta: art.unidadVenta, cantidadVenta: art.enVenta?.queda, precio: art.precio, descuentoPct: 0, observacion: art.observacion }];
  };

  // La venta arranca en la sucursal (y el depósito) de quien la carga.
  const sucPropia = useSucursalPropia();
  const [clienteId, setClienteId] = React.useState(base?.clienteId ?? params.get("cliente") ?? cotizacion?.clienteId ?? "");
  const cliente = db.clientes.find((c) => c.id === clienteId);
  const aFavor = clienteId ? saldoAFavorCliente(clienteId, db.comprobantes) : 0;
  const [sucursalId, setSucursalId] = React.useState(base?.sucursalId ?? sucPropia ?? cliente?.sucursalPreferidaId ?? db.sucursales[0]?.id ?? "suc_central");
  const [depositoId, setDepositoId] = React.useState(base?.depositoId ?? db.sucursales.find((s) => s.id === sucursalId)?.depositoId ?? "dep_central");
  const [vendedorId, setVendedorId] = React.useState(base?.vendedorId ?? (usuario?.rol === "VENTAS" ? usuario.id : (cliente?.vendedorId ?? "")));
  const [fecha, setFecha] = React.useState(diaLocal(borrador?.fecha ?? new Date()));
  const [origen, setOrigen] = React.useState<OrigenVenta>(base?.origen ?? (params.get("origen") === "acopio" || params.get("acopio") ? "ACOPIO" : "NUEVA"));
  const [acopioId, setAcopioId] = React.useState(base?.acopioId ?? params.get("acopio") ?? "");
  const [formaPago, setFormaPago] = React.useState<FormaPagoVenta>(base?.formaPago ?? (cliente?.condicionPago === "CONTADO" || !cliente ? "CONTADO" : "CUENTA_CORRIENTE"));
  const [circuito, setCircuito] = React.useState<Circuito>(base?.circuito ?? cotizacion?.circuito ?? cliente?.circuitoHabitual ?? 1);
  const [razonSocialId, setRazonSocialId] = React.useState<string | undefined>(base?.razonSocialId);
  const [pendiente, setPendiente] = React.useState(borrador?.pendienteEntrega ?? false);
  const [modalidad, setModalidad] = React.useState<ModalidadEntrega>(borrador?.modalidadEntrega ?? "RETIRA");
  const [fechaEntrega, setFechaEntrega] = React.useState(diaLocal(borrador?.fechaEntregaProgramada ?? new Date(Date.now() + 86_400_000)));
  const [obraEntrega, setObraEntrega] = React.useState("");
  const [direccion, setDireccion] = React.useState(borrador?.direccionEntrega ?? "");
  const [contacto, setContacto] = React.useState(borrador?.contactoEntrega ?? "");
  const [descuento, setDescuento] = React.useState(base?.descuentoPct ?? cotizacion?.descuentoPct ?? 0);
  const [obs, setObs] = React.useState(borrador?.observaciones ?? "");
  const [moneda, setMoneda] = React.useState<Moneda>(base?.moneda ?? cotizacion?.moneda ?? "ARS");
  const { valor: dolarHoy } = useTipoCambio();
  // Tipo de cambio editable (hay veces que se toma otro): null = el del día.
  const [tcManual, setTcManual] = React.useState<number | null>(borrador?.moneda === "USD" && borrador.tipoCambioAplicado ? borrador.tipoCambioAplicado : null);
  const dolar = tcManual ?? dolarHoy;
  const [items, setItems] = React.useState<Linea[]>(
    () =>
      borrador?.items.map((i) => ({ id: i.id, productoId: i.productoId, obraId: i.obraId, cantidad: i.cantidad, precio: i.precioUnitario, descuentoPct: i.descuentoPct ?? 0, unidadVenta: i.unidadVenta, cantidadVenta: i.cantidadVenta, observacion: i.observacion })) ??
      (repetir && ventaNeta(repetir))?.items
        .filter((i) => db.productos.some((p) => p.id === i.productoId && p.activo))
        .map((i) => {
          const listaRep = db.clientes.find((c) => c.id === repetir.clienteId)?.listaPreciosId ?? "lst_gen";
          const hoy = repetir.origen === "ACOPIO" ? 0 : precioLista(i.productoId, listaRep, db);
          return { id: newId("l"), productoId: i.productoId, obraId: i.obraId, cantidad: i.cantidad, precio: hoy > 0 ? hoy : i.precioUnitario, descuentoPct: i.descuentoPct ?? 0, unidadVenta: i.unidadVenta, cantidadVenta: i.cantidadVenta, observacion: i.observacion };
        }) ??
      cotizacion?.items.map((i) => ({ id: newId("l"), productoId: i.productoId, obraId: i.obraId ?? cotizacion.obraId, cantidad: i.cantidad, precio: i.precioUnitario, descuentoPct: i.descuentoPct, unidadVenta: i.unidadVenta, cantidadVenta: i.cantidadVenta, observacion: i.observacion })) ??
      articuloDelAcopio() ??
      [],
  );
  const [nuevaObra, setNuevaObra] = React.useState(false);
  const [bloqueo, setBloqueo] = React.useState<{ codigo: string; error: string; opts: OpcionesConfirmacion } | null>(null);
  const [verPendientes, setVerPendientes] = React.useState<string | null>(null);

  const acopiosCliente = acopiosRes.filter((a) => a.acopio.clienteId === clienteId && a.estado === "VIGENTE" && a.saldo > 0.009);
  const acopioRes = acopiosRes.find((a) => a.acopio.id === acopioId);
  const acopio = origen === "ACOPIO" ? acopioRes?.acopio : undefined;

  /** Cargando a nombre de otro vendedor: la venta sale de la sucursal de ese vendedor. */
  const elegirVendedor = (id: string) => {
    setVendedorId(id);
    const suya = db.usuarios.find((u) => u.id === id)?.sucursalId;
    if (acopio || usuario?.sucursalId || !suya) return;
    setSucursalId(suya);
    setDepositoId(db.sucursales.find((s) => s.id === suya)?.depositoId ?? depositoId);
  };
  // Al elegir cliente: precarga lista, condición, circuito, vendedor, sucursal y acopio único.
  const elegirCliente = (id: string) => {
    setClienteId(id);
    // Se lee del store en el momento: si el cliente se acaba de crear con el alta rápida, todavía no está en `db`.
    const c = obtenerDb().clientes.find((x) => x.id === id);
    if (!c) return;
    setCircuito(c.circuitoHabitual);
    if (!c.facturaEnUSD) setMoneda("ARS");
    setFormaPago(c.condicionPago === "CONTADO" ? "CONTADO" : "CUENTA_CORRIENTE");
    if (c.vendedorId && usuario?.rol !== "VENTAS") setVendedorId(c.vendedorId);
    if (!sucPropia) {
      setSucursalId(c.sucursalPreferidaId);
      setDepositoId(db.sucursales.find((s) => s.id === c.sucursalPreferidaId)?.depositoId ?? depositoId);
    }
    setAcopioId("");
    setItems([]);
  };
  // Acopio: circuito, depósito y obras del acopio; un único acopio se preselecciona.
  React.useEffect(() => {
    if (origen !== "ACOPIO") return;
    if (!acopioId && acopiosCliente.length === 1) setAcopioId(acopiosCliente[0].acopio.id);
  }, [origen, acopioId, acopiosCliente]);
  React.useEffect(() => {
    if (!acopio) return;
    setCircuito(acopio.circuito);
    setDepositoId(acopio.depositoId);
    setSucursalId(acopio.sucursalId);
    setFormaPago("ACOPIO");
    setItems((its) => its.filter((i) => acopio.preciosCongelados.some((p) => p.productoId === i.productoId)).map((i) => ({ ...i, precio: precioCongelado(acopio, i.productoId)?.precio ?? i.precio, descuentoPct: 0, obraId: i.obraId && acopio.obraIds.includes(i.obraId) ? i.obraId : acopio.obraIds[0] })));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [acopio?.id]);
  React.useEffect(() => {
    if (origen === "NUEVA" && formaPago === "ACOPIO") setFormaPago(cliente?.condicionPago === "CONTADO" ? "CONTADO" : "CUENTA_CORRIENTE");
  }, [origen, formaPago, cliente]);

  const lista = cliente?.listaPreciosId ?? "lst_gen";
  const prod = React.useCallback((id: string) => db.productos.find((p) => p.id === id), [db.productos]);
  const obrasPermitidas = acopio ? acopio.obraIds : undefined;
  const crearItem = (p: Producto): Linea => ({
    id: newId("l"),
    productoId: p.id,
    obraId: items.at(-1)?.obraId ?? obrasPermitidas?.[0] ?? db.obras.find((o) => o.clienteId === clienteId && o.activa)?.id,
    cantidad: 1,
    precio: acopio ? (precioCongelado(acopio, p.id)?.precio ?? 0) : precioLista(p.id, lista, db),
    descuentoPct: 0,
  });
  // Acopio por artículos: lo que le queda por retirar de cada uno (sin contar esta misma nota si se está modificando).
  const acopiados = React.useMemo(() => (acopio ? articulosAcopiados(acopio, db.notasPedido.filter((n) => n.id !== borrador?.id), db.devoluciones, db.productos) : []), [acopio, db.notasPedido, db.devoluciones, db.productos, borrador?.id]);
  const congelados = React.useMemo(() => new Set(acopio?.preciosCongelados.map((p) => p.productoId) ?? []), [acopio]);
  const filtroProductos = React.useCallback((p: Producto) => (acopio ? congelados.has(p.id) : !unActiva || p.unidadNegocioId === unActiva), [acopio, congelados, unActiva]);

  const ivaPct = acopio || circuito === 2 ? 0 : db.config.ivaPct;
  const t = calcularTotales(items.map((i) => ({ cantidad: cantidadExacta(i, db.productos.find((p) => p.id === i.productoId)), precioUnitario: i.precio ?? 0, descuentoPct: i.descuentoPct })), acopio ? 0 : descuento, ivaPct);
  // Venta en un paso: facturar y cobrar en el momento (como en el sistema anterior).
  const puedeFacturar = puede(usuario, "ventas.facturar");
  const puedeCobrar = puede(usuario, "ventas.cobrar");
  const [facturar, setFacturar] = React.useState(puedeFacturar);
  const [cobrar, setCobrar] = React.useState(puedeFacturar && puedeCobrar && formaPago === "CONTADO");
  const [medios, setMedios] = React.useState<FilaMedio[]>(() => [nuevoMedio("EFECTIVO", 0)]);
  // Venta ya facturada en otro sistema (ej. facturas impagas de Colppy): factura y remito con su número.
  const [externo, setExterno] = React.useState(false);
  const [nroFactura, setNroFactura] = React.useState("");
  const [nroRemito, setNroRemito] = React.useState("");
  const [descontarStock, setDescontarStock] = React.useState(false);
  const cobrado = medios.reduce((a, m) => a + pesosDe(m), 0);
  React.useEffect(() => {
    setMedios((ms) => (ms.length === 1 && ms[0].moneda !== "USD" ? [{ ...ms[0], importe: t.total }] : ms));
  }, [t.total]);
  React.useEffect(() => {
    setCobrar(puedeFacturar && puedeCobrar && formaPago === "CONTADO");
  }, [formaPago, puedeFacturar, puedeCobrar]);
  const monto = acopio ? t.subtotal : t.total;
  const costo = items.reduce((a, i) => a + cantidadExacta(i, prod(i.productoId)) * (acopio ? (precioCongelado(acopio, i.productoId)?.costoSnapshot ?? 0) : (prod(i.productoId)?.costoPromedio ?? 0)), 0);
  const margen = t.neto - costo;
  const saldoAntes = acopioRes?.saldo ?? 0;
  const saldoDespues = round2(saldoAntes - t.subtotal);

  // Precios en USD: solo clientes con facturaEnUSD y venta nueva. Vista previa con el dólar de hoy;
  // los importes se guardan en pesos y el servidor fija el tipo de cambio al confirmar.
  const usdHabilitado = !!cliente?.facturaEnUSD && origen === "NUEVA";
  const enUSD = usdHabilitado && moneda === "USD";
  const usd = (pesos: number) => formatUSD(aDolares(pesos, dolar));
  const { cotizacion: cotizacionFecha } = useTipoCambioFecha(enUSD && fecha < diaLocal(new Date()) ? fecha : null);
  /** Nuevo tipo de cambio: las líneas con precio cargado en USD recalculan su precio en pesos. */
  const aplicarTipoCambio = (v: number | null) => {
    setTcManual(v && v > 0 ? v : null);
    const tc = v && v > 0 ? v : dolarHoy;
    if (tc) setItems((its) => its.map((i) => (i.precioUSD != null ? { ...i, precio: precioABase(round2(i.precioUSD * tc), prod(i.productoId), i.unidadVenta) } : i)));
  };
  // Venta con fecha anterior (p. ej. copiar una factura de Colppy): el dólar arranca con el de esa
  // fecha, como en el otro sistema; si después se carga otro a mano, ese queda.
  const [tcDeFecha, setTcDeFecha] = React.useState(false);
  const cambiarTipoCambio = (v: number) => {
    setTcDeFecha(false);
    aplicarTipoCambio(v);
  };
  const fechaPasada = fecha < diaLocal(new Date());
  React.useEffect(() => {
    if (!enUSD) return;
    if (fechaPasada && cotizacionFecha && (tcManual == null || tcDeFecha)) {
      if (tcManual !== cotizacionFecha.venta) aplicarTipoCambio(cotizacionFecha.venta);
      if (!tcDeFecha) setTcDeFecha(true);
    } else if (!fechaPasada && tcDeFecha) {
      setTcDeFecha(false);
      aplicarTipoCambio(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enUSD, fechaPasada, cotizacionFecha?.venta, cotizacionFecha?.fecha]);
  /** Cambios de la grilla: si se toca el precio en pesos, deja de valer el precio en USD cargado. */
  const cambiarItems = (nuevos: Linea[]) =>
    setItems((prev) => nuevos.map((n) => { const a = prev.find((x) => x.id === n.id); return a && n.precioUSD != null && ((a.precio !== n.precio && a.precioUSD === n.precioUSD) || a.unidadVenta !== n.unidadVenta) ? { ...n, precioUSD: undefined } : n; }));

  const datos = (pend = pendiente) => ({
    clienteId,
    sucursalId,
    depositoId,
    vendedorId: vendedorId || undefined,
    fecha: deInput(fecha),
    circuito,
    origen,
    acopioId: acopio?.id,
    formaPago: (acopio ? "ACOPIO" : formaPago) as FormaPagoVenta,
    items: items.map((i) => ({ id: i.id, productoId: i.productoId, obraId: i.obraId, cantidad: i.cantidad, precioUnitario: i.precio ?? 0, descuentoPct: i.descuentoPct, unidadVenta: i.unidadVenta, cantidadVenta: i.cantidadVenta, observacion: i.observacion?.trim() || undefined })),
    descuentoPct: acopio ? 0 : descuento,
    pendienteEntrega: pend,
    modalidadEntrega: pend ? modalidad : "RETIRA",
    fechaEntregaProgramada: pend ? deInput(fechaEntrega) : undefined,
    direccionEntrega: pend && modalidad === "ENVIO" ? direccion || [db.obras.find((o) => o.id === obraEntrega)?.direccion, db.obras.find((o) => o.id === obraEntrega)?.localidad].filter(Boolean).join(", ") || undefined : undefined,
    contactoEntrega: pend && modalidad === "ENVIO" ? contacto.trim() || undefined : undefined,
    observaciones: obs || undefined,
    cotizacionId: cotizacion?.id,
    moneda: (enUSD ? "USD" : "ARS") as Moneda,
    razonSocialId: acopio ? undefined : razonSocialId,
    tipoCambio: enUSD && tcManual ? tcManual : undefined,
  });

  const contextoMedir = () => ({ clienteId, productoIds: items.map((i) => i.productoId), depositoIds: [depositoId], acopioId: acopio?.id, notaPedidoId: borrador?.id });

  const guardarBorrador = async () => {
    const r = await medir("guardarBorradorNotaPedido", contextoMedir(), () => useStore.getState().guardarNotaPedido(datos(), borrador?.id));
    if (!r.ok) return toast.error(r.error);
    toast.success("Borrador guardado");
    if (!borrador) router.replace(`/ventas/notas-pedido/${r.data}`);
  };

  /** `dejarPendiente`: lo que no tiene stock se vende igual y la NP queda pendiente de entrega. */
  const confirmar = async (opts: OpcionesConfirmacion = {}, dejarPendiente = false) => {
    if (!clienteId) return toast.error("Elegí un cliente.");
    if (!items.length) return toast.error("Agregá al menos un artículo.");
    if (origen === "ACOPIO" && !acopio) return toast.error("Elegí el acopio del que se retira.");
    if (cobrar && cobrado <= 0) return toast.error("Cargá el importe cobrado o desactivá el cobro.");
    const sinCuenta = !acopio && facturar && cobrar ? faltaCuenta(mediosParaEnviar(medios), db.bancos ?? []) : undefined;
    if (sinCuenta) return toast.error(sinCuenta);
    const pend = pendiente || dejarPendiente;
    if (pend !== pendiente) setPendiente(true);
    // Nunca se bloquea por stock: lo que no tiene disponible queda pendiente de entrega (lo decide el servidor).
    const opciones: OpcionesConfirmacion = { ...opts };
    const conExterno = !acopio && facturar && externo;
    if (conExterno && !nroFactura.trim()) return toast.error("Cargá el número de la factura emitida en el otro sistema.");
    const extras = {
      retiraAhora: !pend,
      facturar: !acopio && facturar,
      cobro: !acopio && facturar && cobrar ? { medios: mediosParaEnviar(medios) } : undefined,
      comprobanteExterno: conExterno ? { numeroFactura: nroFactura.trim(), numeroRemito: !pend ? nroRemito.trim() || undefined : undefined, descontarStock } : undefined,
    };
    const r = await medir(origen === "ACOPIO" ? "confirmarNotaPedidoAcopio" : "confirmarNotaPedidoNueva", contextoMedir(), () => useStore.getState().crearVenta(datos(pend), opciones, extras, borrador?.id));
    if (!r.ok) {
      if (r.codigo && ["SIN_DISPONIBLE", "SIN_STOCK", "SALDO_ACOPIO", "IMPAGO", "CREDITO"].includes(r.codigo)) setBloqueo({ codigo: r.codigo, error: r.error, opts });
      else toast.error(r.error);
      return;
    }
    setBloqueo(null);
    if (r.data.sinStock?.length)
      toast.warning(`Venta ${r.data.numero} confirmada`, { description: `Sin stock ahora: ${r.data.sinStock.join(", ")}. Queda pendiente de entrega hasta que ingrese la mercadería.`, duration: 10_000 });
    if (r.data.saldoAFavorAplicado) toast.success("Saldo a favor aplicado", { description: `Se descontaron ${formatMoney(r.data.saldoAFavorAplicado)} que el cliente tenía a favor.`, duration: 8000 });
    router.replace(`/ventas/notas-pedido/${r.data.npId}`);
  };

  // Calculadora de hierros: barras → cantidad del artículo (en toneladas si se vende por TN).
  const [calc, setCalc] = React.useState(false);
  const hayHierros = React.useMemo(() => db.productos.some((p) => p.activo && esBarraDeHierro(p, db.rubros)), [db.productos, db.rubros]);
  const agregarDeCalculadora = (lineas: { productoId: string; barras: number }[]) => {
    setItems((its) => {
      const out = its.map((x) => ({ ...x }));
      for (const l of lineas) {
        const p = db.productos.find((x) => x.id === l.productoId);
        if (!p) continue;
        const b = baseDesdeBarras(l.barras, p);
        const ex = out.find((i) => i.productoId === l.productoId);
        if (ex) Object.assign(ex, b);
        else out.push({ ...crearItem(p), ...b });
      }
      return out;
    });
    setCalc(false);
  };

  const faltante = React.useMemo(() => {
    const m = new Map<string, number>();
    for (const i of items) m.set(i.productoId, (m.get(i.productoId) ?? 0) + i.cantidad);
    return m;
  }, [items]);
  const productoBloqueo = bloqueo?.codigo === "SIN_DISPONIBLE" ? db.productos.find((p) => bloqueo.error.includes(p.codigo)) : undefined;
  const lineasProductoBloqueo = usePendientes().filter((l) => l.productoId === (verPendientes ?? "") && l.depositoId === depositoSalida(prod(verPendientes ?? ""), depositoId));

  const sel = "grid gap-3 sm:grid-cols-2 lg:grid-cols-5";
  const faltan = borrador ? [] : prerequisitos("notasPedido", db);
  const obrasCliente = db.obras.filter((o) => o.clienteId === clienteId && o.activa);
  const obraCreada = (id: string) => setItems((its) => its.map((i) => (i.obraId ? i : { ...i, obraId: id })));
  return (
    <div>
      <PageHeader
        titulo={borrador ? "Nota de pedido (borrador)" : repetir ? `Repetir venta ${repetir.numero}` : "Nueva nota de pedido"}
        descripcion={acopio ? "Retiro de acopio a precios congelados: descuenta del saldo disponible." : "Venta nueva: precios de lista del cliente. Si algo no tiene stock se vende igual y queda pendiente de entrega."}
        favorito={false}
      />
      {faltan.length > 0 && (
        <AvisoFaltantes
          className="mb-4"
          faltan={faltan}
          titulo="Para vender falta cargar datos"
          texto={`Necesitás ${faltan.map((f) => f.nombre).join(" y ")}. Podés crearlos desde los buscadores de abajo sin perder lo cargado, o ir a su pantalla.`}
        />
      )}
      {clienteId && !acopio && obrasCliente.length === 0 && !(cliente && esConsumidorFinalGenerico(cliente)) && (
        <AvisoFaltantes
          className="mb-4"
          faltan={[]}
          titulo="El cliente no tiene obras"
          texto="Cada línea de la nota de pedido indica a qué obra va. Creá la primera obra del cliente para poder imputar los artículos."
          acciones={<Button size="sm" variant="secondary" onClick={() => setNuevaObra(true)}><Plus /> Nueva obra</Button>}
        />
      )}
      <div className="grid gap-4 lg:grid-cols-[1fr_340px]">
        <div className="min-w-0 space-y-4">
          <Card>
            <CardContent className="space-y-4 pt-4">
              <div className={sel}>
                <FormField label="Cliente" required className="sm:col-span-2">
                  <SelectorCliente value={clienteId} onChange={elegirCliente} placeholder="Buscar cliente por nombre, código o CUIT…" />
                  {aFavor > 0 && (
                    <p className="mt-1.5 rounded-control bg-success-soft px-2.5 py-1.5 text-[12px] text-success">
                      Tiene <span className="font-semibold tnum">{formatMoney(aFavor)}</span> a favor: se descuentan solos de lo que quede debiendo de esta venta.
                    </p>
                  )}
                </FormField>
                <FormField label="Sucursal">
                  <Select aria-label="Sucursal" value={sucursalId} disabled={!!acopio} onValueChange={(v) => { setSucursalId(v); setDepositoId(db.sucursales.find((s) => s.id === v)?.depositoId ?? depositoId); }} options={db.sucursales.map((s) => ({ value: s.id, label: s.nombre }))} />
                </FormField>
                <FormField label="Depósito">
                  <Select aria-label="Depósito" value={depositoId} disabled={!!acopio} onValueChange={setDepositoId} options={db.depositos.map((d) => ({ value: d.id, label: d.nombre }))} />
                </FormField>
                <FormField label="Fecha" htmlFor="np-f">
                  <DateInput id="np-f" value={fecha} onChange={(e) => setFecha(e.target.value)} />
                </FormField>
                <FormField label="Vendedor">
                  <Select aria-label="Vendedor" value={vendedorId} onValueChange={elegirVendedor} options={opcionesVendedor(db.usuarios, [vendedorId, usuario?.id])} />
                </FormField>
              </div>

              <div className="border-t border-border pt-4" data-tour="np-origen">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="text-[13px] font-medium">Origen</span>
                  <Segmented value={origen} onChange={(v) => { setOrigen(v); if (v === "NUEVA") setAcopioId(""); }} options={[{ value: "NUEVA", label: "Nueva" }, { value: "ACOPIO", label: "Acopio" }]} />
                </div>
                {origen === "ACOPIO" && (
                  <div className="mt-3">
                    {!clienteId ? (
                      <p className="text-[13px] text-muted">Elegí el cliente para ver sus acopios.</p>
                    ) : acopiosCliente.length === 0 ? (
                      <p className="flex items-center gap-2 text-[13px] text-warning"><AlertTriangle className="size-4" /> El cliente no tiene acopios vigentes con saldo.</p>
                    ) : (
                      <div className="grid gap-2 sm:grid-cols-2">
                        {acopiosCliente.map((a) => (
                          <button
                            key={a.acopio.id}
                            onClick={() => setAcopioId(a.acopio.id)}
                            className={cn("rounded-card border p-3 text-left transition-colors", a.acopio.id === acopioId ? "border-ink bg-subtle" : "border-border hover:border-border-strong")}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-mono text-[12px] font-medium">{a.acopio.numero}</span>
                              <CircuitoBadge circuito={a.acopio.circuito} corto />
                            </div>
                            <div className="mt-1 truncate text-[12px] text-muted">{db.obras.filter((o) => a.acopio.obraIds.includes(o.id)).map((o) => o.nombre).join(" · ")}</div>
                            {a.acopio.items?.length ? <div className="mt-1 text-[12px] text-ink">{textoAcopiado(a.acopio, db)}</div> : null}
                            <div className="mt-1.5 flex items-baseline justify-between text-[12px]">
                              <span>Saldo <span className="font-semibold tnum">{formatMoney(a.saldo)}</span></span>
                              <span className={cn("text-muted", a.diasParaVencer <= 30 && "text-warning")}>vence {formatDate(a.acopio.fechaVencimiento)}</span>
                            </div>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className="grid gap-4 border-t border-border pt-4 sm:grid-cols-2">
                <FormField label="Forma de pago">
                  {acopio ? (
                    <div className="flex h-9 items-center text-[13px] text-muted"><Info className="mr-1.5 size-4" /> Acopio (ya facturado y cobrado)</div>
                  ) : (
                    <Segmented value={formaPago} onChange={setFormaPago} options={[{ value: "CONTADO", label: "Contado" }, { value: "CUENTA_CORRIENTE", label: "Cuenta corriente" }]} />
                  )}
                </FormField>
                <FormField label="Circuito">
                  {acopio ? (
                    <div className="flex h-9 items-center"><CircuitoBadge circuito={acopio.circuito} /></div>
                  ) : (
                    <Segmented value={String(circuito) as "1" | "2"} onChange={(v) => setCircuito(Number(v) as Circuito)} options={[{ value: "1", label: "AC1 · Fiscal" }, { value: "2", label: "AC2 · Interno" }]} />
                  )}
                </FormField>
                {acopio ? (
                  acopio.razonSocialId && <FormField label="Razón social"><div className="flex h-9 items-center text-[13px]">{nombreRazonSocial(db, acopio.razonSocialId)}</div></FormField>
                ) : (
                  <SelectorRazonSocial label="Vende la razón social" value={razonSocialId} onChange={setRazonSocialId} />
                )}
                <FormField label="Entrega">
                  <Segmented value={pendiente ? "P" : "I"} onChange={(v) => setPendiente(v === "P")} options={[{ value: "I", label: "Entrega inmediata" }, { value: "P", label: "Pendiente de entrega" }]} />
                </FormField>
              </div>
              {usdHabilitado && (
                <div className="border-t border-border pt-4">
                  <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
                    <label className="flex items-center gap-3 text-[13px] font-medium">
                      <Switch checked={enUSD} onCheckedChange={(v) => setMoneda(v ? "USD" : "ARS")} /> Precios en USD
                    </label>
                    {enUSD && (
                      <label className="flex items-center gap-2 text-[13px]">
                        <span className="text-muted">Tipo de cambio $</span>
                        <NumberInput aria-label="Tipo de cambio" value={dolar ?? 0} min={0} onValueChange={cambiarTipoCambio} className="h-8 w-28" />
                        {tcManual != null && dolarHoy != null && Math.abs(tcManual - dolarHoy) > 0.004 && (
                          <button type="button" className="text-[12px] text-muted underline underline-offset-2" onClick={() => cambiarTipoCambio(dolarHoy)}>Usar el de hoy ({formatMoney(dolarHoy)})</button>
                        )}
                        {cotizacionFecha && fechaPasada && Math.abs(cotizacionFecha.venta - (dolar ?? 0)) > 0.004 && (
                          <button type="button" className="text-[12px] text-muted underline underline-offset-2" onClick={() => cambiarTipoCambio(cotizacionFecha.venta)}>Usar el del {formatDate(cotizacionFecha.fecha)} ({formatMoney(cotizacionFecha.venta)})</button>
                        )}
                      </label>
                    )}
                  </div>
                  {enUSD && (
                    <p className="mt-1.5 flex items-center gap-1.5 text-[12px] text-muted">
                      <Info className="size-3.5" /> {tcDeFecha && cotizacionFecha ? `Dólar del ${formatDate(deInput(fecha))}, fecha de la venta${cotizacionFecha.fecha.slice(0, 10) !== fecha ? ` (última cotización, del ${formatDate(cotizacionFecha.fecha)})` : ""}: se puede cambiar.` : tcManual == null ? `Dólar de hoy${dolarHoy ? ` (${formatMoney(dolarHoy)})` : ""}: se puede cambiar.` : "Tipo de cambio cargado a mano: queda fijo en la venta."} Se guarda en pesos; los precios se pueden cargar en USD en cada línea.
                    </p>
                  )}
                </div>
              )}
              {pendiente && (
                <div className="grid gap-3 rounded-card border border-border bg-[#FAFAF8] p-3 sm:grid-cols-2 lg:grid-cols-4">
                  <FormField label="Modalidad">
                    <Segmented value={modalidad} onChange={setModalidad} options={[{ value: "RETIRA", label: "Cliente retira" }, { value: "ENVIO", label: "Envío a obra" }]} />
                  </FormField>
                  <FormField label="Fecha programada" htmlFor="np-fe">
                    <DateInput id="np-fe" value={fechaEntrega} onChange={(e) => setFechaEntrega(e.target.value)} />
                  </FormField>
                  {modalidad === "ENVIO" && (
                    <>
                      <FormField label="Obra de entrega">
                        <ObraSelect clienteId={clienteId} value={obraEntrega} onChange={setObraEntrega} permitidas={obrasPermitidas} />
                      </FormField>
                      <FormField label="Dirección" htmlFor="np-dir">
                        <Input id="np-dir" value={direccion} placeholder={db.obras.find((o) => o.id === obraEntrega)?.direccion ?? cliente?.direccion} onChange={(e) => setDireccion(e.target.value)} />
                      </FormField>
                      <FormField label="Contacto para la entrega" htmlFor="np-con" className="sm:col-span-2" hint={`Sale impreso en el remito.${cliente?.telefono ? ` Si queda vacío sale ${db.obras.find((o) => o.id === obraEntrega)?.contacto ? "el contacto de la obra" : `el teléfono del cliente (${cliente.telefono})`}.` : ""}`}>
                        <Input id="np-con" value={contacto} placeholder="Nombre y teléfono de quien recibe" onChange={(e) => setContacto(e.target.value)} />
                      </FormField>
                    </>
                  )}
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Artículos</CardTitle>
              <span className="text-[12px] text-muted">
                {acopio ? `Lista congelada del ${formatDate(acopio.fechaCreacion)}` : `${db.listasPrecios.find((l) => l.id === lista)?.nombre ?? ""}${unActiva ? ` · ${db.unidadesNegocio.find((u) => u.id === unActiva)?.nombre}` : ""}`} · disponible en {db.depositos.find((d) => d.id === depositoId)?.nombre}
              </span>
            </CardHeader>
            <CardContent>
              {!acopio && hayHierros && (
                <div className="mb-3">
                  <Button size="sm" variant={calc ? "primary" : "secondary"} onClick={() => setCalc(!calc)}>
                    <Calculator /> Calculadora de hierros
                  </Button>
                  {calc && <CalculadoraHierros unidadNegocioId={unActiva} onAgregar={agregarDeCalculadora} destino="la nota de pedido" />}
                </div>
              )}
              {acopiados.length > 0 && (
                <div className="mb-3 flex flex-wrap items-center gap-2 rounded-control border border-border bg-subtle px-3 py-2 text-[12.5px]">
                  <span className="font-medium">Acopiado:</span>
                  {acopiados.map((a) => {
                    const p = prod(a.productoId);
                    const ya = items.some((i) => i.productoId === a.productoId);
                    return (
                      <span key={a.productoId} className="flex items-center gap-1.5">
                        {p?.nombre} · <b className="tnum">quedan {presentarAcopiado(a, p).queda}</b> de {presentarAcopiado(a, p).acopiado}
                        {p && a.queda > 0 && !ya && (
                          <Button size="sm" variant="secondary" className="h-6 px-2 text-[12px]" onClick={() => setItems((its) => [...its, { ...crearItem(p), cantidad: a.queda, ...(a.enVenta ? { unidadVenta: a.unidadVenta, cantidadVenta: a.enVenta.queda } : {}) }])}>
                            <Plus /> Agregar
                          </Button>
                        )}
                      </span>
                    );
                  })}
                </div>
              )}
              <ItemsGrid<Linea>
                items={items}
                onChange={cambiarItems}
                crearItem={crearItem}
                depositoId={depositoId}
                venta
                listaId={acopio ? undefined : lista}
                conDescuento={!acopio}
                ocultarTotales
                observacionLinea={{ max: 200, plegable: true, etiqueta: "Comentario", placeholder: "Comentario que sale debajo del artículo (ej. Precinto 5514)" }}
                filtroProductos={filtroProductos}
                precioDe={acopio ? (p) => precioCongelado(acopio, p.id)?.precio : undefined}
                precioFijo={acopio ? () => `Precio congelado del acopio el ${formatDate(acopio.fechaCreacion)}` : undefined}
                extras={[
                  {
                    header: "Obra",
                    width: 200,
                    cell: (i, up) => <ObraSelect clienteId={clienteId} value={i.obraId} onChange={(v) => up({ obraId: v })} permitidas={obrasPermitidas} className="h-8 text-[12px]" />,
                  },
                  ...(enUSD
                    ? [
                        {
                          header: "Precio USD",
                          width: 120,
                          cell: (i: Linea, up: (patch: Partial<Linea>) => void) => {
                            const p = prod(i.productoId);
                            const enVenta = precioEn(i.precio ?? 0, p, i.unidadVenta);
                            return (
                              <NumberInput
                                aria-label={`Precio en USD de ${p?.nombre ?? ""}`}
                                value={i.precioUSD ?? (dolar ? round2(enVenta / dolar) : 0)}
                                min={0}
                                disabled={!!acopio || !dolar}
                                onValueChange={(v) => up({ precioUSD: v, precio: precioABase(round2(v * (dolar ?? 0)), p, i.unidadVenta) })}
                                className="h-8 min-w-[96px]"
                              />
                            );
                          },
                        },
                        {
                          header: "Subtotal USD",
                          width: 110,
                          cell: (i: Linea) => <span className="block whitespace-nowrap text-right text-[12px] text-muted tnum">{usd(cantidadExacta(i, db.productos.find((p) => p.id === i.productoId)) * (i.precio ?? 0) * (1 - (i.descuentoPct ?? 0) / 100))}</span>,
                        },
                      ]
                    : []),
                ]}
                avisoLinea={(i, p) => {
                  const ac = acopiados.find((a) => a.productoId === p.id);
                  if (ac && i.cantidad > ac.queda + 0.0006) return { texto: `Supera lo acopiado: le quedan ${presentarAcopiado(ac, p).queda} (la diferencia se descuenta del saldo en pesos del acopio)`, tono: "warning" };
                  const disp = posicionEn(posiciones.get(p.id), depositoSalida(p, depositoId)).disponible;
                  if (i.cantidad > disp + 0.0006) return { texto: pendiente ? "Sin disponible suficiente: se vende igual y queda pendiente de entrega hasta que ingrese mercadería" : "Sin disponible suficiente: se vende igual; lo que no hay queda pendiente de entrega (se lleva ahora solo lo que hay)", tono: "warning" };
                  const costoU = acopio ? precioCongelado(acopio, p.id)?.costoSnapshot : p.costoPromedio;
                  if (!acopio && verMargen && costoU && (i.precio ?? 0) * (1 - (i.descuentoPct ?? 0) / 100) < costoU) return { texto: "Precio por debajo del costo", tono: "warning" };
                  return undefined;
                }}
                vacio={acopio ? "Agregá artículos de la lista congelada del acopio." : "Agregá artículos con el buscador."}
              />
            </CardContent>
          </Card>
          <FormField label="Observaciones" htmlFor="np-obs">
            <textarea id="np-obs" value={obs} onChange={(e) => setObs(e.target.value)} rows={2} className="w-full rounded-control border border-border-strong bg-surface p-2.5 text-[13px] outline-none focus:border-ink" />
          </FormField>
        </div>

        <aside className="space-y-4 lg:sticky lg:top-20 lg:self-start">
          {acopio && acopioRes && (
            <Card>
              <CardHeader><CardTitle>Datos del acopio</CardTitle><CircuitoBadge circuito={acopio.circuito} corto /></CardHeader>
              <CardContent>
                <dl className="grid grid-cols-[1fr_auto] gap-y-1.5 text-[13px]">
                  <dt className="text-muted">Importe</dt><dd className="text-right tnum">{formatMoney(acopio.importe)}</dd>
                  <dt className="text-muted">Retirado</dt><dd className="text-right tnum">{formatMoney(acopioRes.retirado)}</dd>
                  <dt className="text-muted">Saldo disponible</dt><dd className="text-right font-medium tnum">{formatMoney(acopioRes.saldo)}</dd>
                  <dt className="text-muted">Pendiente de entrega</dt><dd className="text-right tnum">{formatMoney(acopioRes.porEntregar)}</dd>
                  {acopio.formaPago === "CUENTA_CORRIENTE" && (<><dt className="text-muted">Pagado</dt><dd className="text-right tnum">{formatMoney(acopioRes.pagado)}</dd></>)}
                  <dt className="text-muted">Vencimiento</dt><dd className={cn("text-right", acopioRes.diasParaVencer <= 30 && "font-medium text-warning")}>{formatDate(acopio.fechaVencimiento)}</dd>
                </dl>
              </CardContent>
            </Card>
          )}
          <Card>
            <CardHeader><CardTitle>Resumen</CardTitle></CardHeader>
            <CardContent className="space-y-4">
              <dl className="grid grid-cols-[1fr_auto] gap-y-1.5 text-[13px]">
                <dt className="text-muted">Subtotal</dt>
                <dd className="text-right tnum">{formatMoney(t.subtotal)}</dd>
                {!acopio && (
                  <>
                    <dt className="flex items-center gap-2 text-muted">
                      Descuento
                      <Input aria-label="Descuento general" type="number" min={0} max={100} value={descuento} onChange={(e) => setDescuento(Math.min(100, Math.max(0, Number(e.target.value) || 0)))} className="h-7 w-16" />
                      %
                    </dt>
                    <dd className="text-right tnum">− {formatMoney(t.descuento)}</dd>
                    <dt className="text-muted">IVA {ivaPct} %{circuito === 2 && " (AC2)"}</dt>
                    <dd className="text-right tnum">{formatMoney(t.iva)}</dd>
                  </>
                )}
                <dt className="border-t border-border pt-1.5 font-semibold">{acopio ? "Monto del retiro" : "Total"}</dt>
                <dd className="border-t border-border pt-1.5 text-right text-[16px] font-semibold tnum">{formatMoney(monto)}</dd>
                {enUSD && (
                  <>
                    <dt className="text-muted">Total en USD</dt>
                    <dd className="text-right font-medium tnum">{usd(monto)}</dd>
                    <dt className="col-span-2 text-[11px] text-muted">{tcDeFecha && cotizacionFecha ? `Con el dólar del ${formatDate(deInput(fecha))} (${formatMoney(cotizacionFecha.venta)}).` : tcManual == null ? `Con el dólar de hoy${dolar ? ` (${formatMoney(dolar)})` : ""}; queda fijo al confirmar.` : `Con el tipo de cambio cargado (${formatMoney(tcManual)}).`}</dt>
                  </>
                )}
              </dl>
              {acopio && (
                <div className={cn("rounded-control border p-3 text-[13px]", saldoDespues < 0 ? "border-danger/30 bg-danger-soft" : "border-accent/30 bg-accent-soft")} data-tour="np-saldo">
                  <div className="text-[12px] text-muted">Saldo disponible del acopio</div>
                  <div className="mt-0.5 flex flex-wrap items-baseline gap-1.5">
                    <span className="font-semibold tnum">{formatMoney(saldoAntes)}</span>
                    <span className="text-muted">→ luego de este retiro</span>
                    <span className={cn("font-semibold tnum", saldoDespues < 0 ? "text-danger" : "text-ink")}>{formatMoney(saldoDespues)}</span>
                  </div>
                  {saldoDespues < 0 && <p className="mt-1 text-[12px] text-danger">Supera el saldo: requiere autorización de Dueño o Administración.</p>}
                </div>
              )}
              {verMargen && items.length > 0 && (
                <div className="rounded-control border border-border p-3">
                  <div className="text-[12px] text-muted">{acopio ? "Margen al costo congelado" : "Margen estimado (costo promedio)"}</div>
                  <div className="mt-0.5 flex items-baseline justify-between">
                    <span className="text-[16px] font-semibold tnum">{formatMoney(margen)}</span>
                    <span className={cn("text-[13px] font-semibold tnum", margen < 0 ? "text-danger" : "text-muted")}>{formatPercent(t.neto ? margen / t.neto : 0)}</span>
                  </div>
                </div>
              )}
              <div className="flex flex-col gap-2">
                {!acopio && puedeFacturar && (
                  <div className="space-y-2 rounded-control border border-border p-3 text-[13px]">
                    <label className="flex items-center gap-2"><Switch checked={facturar} onCheckedChange={(v) => { setFacturar(v); if (!v) { setCobrar(false); setExterno(false); } }} /> Emitir {circuito === 1 ? "factura F1" : "comprobante F2"}</label>
                    {facturar && (
                      <label className="flex items-center gap-2"><Switch checked={externo} onCheckedChange={setExterno} /> Ya emitida en otro sistema</label>
                    )}
                    {facturar && externo && (
                      <div className="space-y-2 rounded-control bg-subtle p-2.5">
                        <FormField label={`Número de factura${circuito === 1 ? "" : " (F2)"}`} htmlFor="np-nf" required>
                          <Input id="np-nf" value={nroFactura} onChange={(e) => setNroFactura(e.target.value)} placeholder="0001-00001234" className="h-8" />
                        </FormField>
                        {!pendiente && (
                          <FormField label="Número de remito" htmlFor="np-nr" hint="Vacío: sale con el número que sigue del sistema.">
                            <Input id="np-nr" value={nroRemito} onChange={(e) => setNroRemito(e.target.value)} placeholder="00016-00001234" className="h-8" />
                          </FormField>
                        )}
                        {!pendiente && <label className="flex items-center gap-2 text-[12px]"><Switch checked={descontarStock} onCheckedChange={setDescontarStock} /> Descontar del stock</label>}
                        <p className="text-[11px] text-muted">
                          {circuito === 1 ? "No se manda a ARCA (ya tiene su CAE en el otro sistema). " : ""}La factura{!pendiente ? " y el remito quedan" : " queda"} con la fecha de la venta ({formatDate(deInput(fecha))}).
                          {!pendiente && !descontarStock ? " La mercadería ya se entregó antes: no se descuenta del stock." : ""}
                        </p>
                      </div>
                    )}
                    {facturar && puedeCobrar && <label className="flex items-center gap-2"><Switch checked={cobrar} onCheckedChange={setCobrar} /> Registrar el cobro ahora</label>}
                    {facturar && cobrar && (
                      <>
                        <CobroRapido medios={medios} onChange={setMedios} total={t.total} sucursalId={sucursalId} />
                        <MediosEditor medios={medios} onChange={setMedios} sucursalId={sucursalId} razonSocialId={razonSocialId} aCobrar={t.total} />
                        <p className={cn("text-right text-[12px]", Math.abs(cobrado - t.total) > 0.01 ? "text-warning" : "text-muted")}>Cobrado {formatMoney(cobrado)} de {formatMoney(t.total)}</p>
                      </>
                    )}
                  </div>
                )}
                <Button onClick={() => confirmar()} disabled={!clienteId || !items.length}>
                  <CheckCircle2 /> {pendiente ? "Confirmar venta" : "Confirmar y entregar"}
                </Button>
                <Button variant="secondary" onClick={guardarBorrador} disabled={!clienteId || !items.length}>
                  <Save /> Guardar borrador
                </Button>
              </div>
            </CardContent>
          </Card>
        </aside>
      </div>

      {clienteId && <NuevaObraDialog clienteId={clienteId} open={nuevaObra} onOpenChange={setNuevaObra} onCreada={obraCreada} />}

      <Dialog open={!!bloqueo} onOpenChange={(v) => !v && setBloqueo(null)}>
        {bloqueo && (
          <DialogContent
            size="md"
            title={bloqueo.codigo === "SIN_DISPONIBLE" ? "No hay disponible suficiente" : bloqueo.codigo === "SIN_STOCK" ? "No hay stock para entregar ahora" : bloqueo.codigo === "CREDITO" ? "Supera el límite de crédito" : "Supera el saldo del acopio"}
            footer={
              <>
                <Button variant="secondary" onClick={() => setBloqueo(null)}>Volver</Button>
                {(bloqueo.codigo === "SIN_DISPONIBLE" || bloqueo.codigo === "SIN_STOCK") && (
                  <Button onClick={() => confirmar(bloqueo.opts, true)}><Clock /> Dejarla pendiente de entrega</Button>
                )}
                {bloqueo.codigo === "SIN_DISPONIBLE" && !pendiente && puede(usuario, "stock.forzarVenta") && (
                  <Button variant="danger" onClick={() => confirmar({ ...bloqueo.opts, forzarSinDisponible: true })}><ShieldAlert /> Forzar venta (queda auditado)</Button>
                )}
                {(bloqueo.codigo === "SALDO_ACOPIO" || bloqueo.codigo === "IMPAGO") && puede(usuario, "acopios.autorizar") && (
                  <Button variant="danger" onClick={() => confirmar({ ...bloqueo.opts, autorizarSaldoNegativo: true })}><ShieldAlert /> Autorizar y confirmar</Button>
                )}
                {bloqueo.codigo === "CREDITO" && puede(usuario, "credito.autorizar") && (
                  <Button variant="danger" onClick={() => confirmar({ ...bloqueo.opts, excepcionCredito: true })}><ShieldAlert /> Autorizar excepción</Button>
                )}
              </>
            }
          >
            <div className="space-y-3 text-[13px]">
              <p className="flex gap-2"><AlertTriangle className="mt-0.5 size-4 shrink-0 text-danger" /> {bloqueo.error}</p>
              {bloqueo.codigo === "SIN_DISPONIBLE" && productoBloqueo && (
                <Button size="sm" variant="secondary" onClick={() => setVerPendientes(productoBloqueo.id)}>
                  <Users /> Ver quién tiene pendiente
                </Button>
              )}
              {(bloqueo.codigo === "SIN_DISPONIBLE" || bloqueo.codigo === "SIN_STOCK") && (
                <p className="text-muted">Podés dejar la venta cargada como <b>pendiente de entrega</b>: queda confirmada (y facturada si corresponde) y se entrega cuando ingrese la mercadería.</p>
              )}
              {bloqueo.codigo !== "SIN_DISPONIBLE" && bloqueo.codigo !== "SIN_STOCK" && !puede(usuario, bloqueo.codigo === "CREDITO" ? "credito.autorizar" : "acopios.autorizar") && (
                <p className="text-muted">Solo Dueño o Administración pueden autorizarlo. Pediles que confirmen esta nota de pedido.</p>
              )}
              {faltante.size > 0 && bloqueo.codigo === "SIN_DISPONIBLE" && <p className="text-[12px] text-muted">El disponible descuenta lo vendido o retirado de acopio que todavía no se entregó.</p>}
            </div>
          </DialogContent>
        )}
      </Dialog>
      <Sheet open={!!verPendientes} onOpenChange={(v) => !v && setVerPendientes(null)}>
        <SheetContent side="right" width={960} title={`Pendiente de entrega · ${prod(verPendientes ?? "")?.nombre ?? ""} · ${db.depositos.find((d) => d.id === depositoId)?.nombre}`}>
          <SheetHeader titulo="Pendiente de entrega" subtitulo={`${prod(verPendientes ?? "")?.nombre ?? ""} · ${db.depositos.find((d) => d.id === depositoId)?.nombre ?? ""}`} />
          <SheetBody className="p-4">
            <PendientesTabla lineas={lineasProductoBloqueo} mostrarCliente bare />
            <p className="mt-3 text-[12px] text-muted">
              Para liberar disponible podés entregar estas ventas o <Link href="/compras/ordenes" className="underline">reponer mercadería</Link>.
            </p>
          </SheetBody>
        </SheetContent>
      </Sheet>
    </div>
  );
}
