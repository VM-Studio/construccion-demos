/**
 * Ejercita los flujos de negocio de Aceros RNF sobre el store y verifica la integridad
 * al final: `pnpm flujos:check`.
 */
import { crearMotorMemoria } from "./motor-memoria";
import { crearSeed } from "../src/data/seed";
import { verificarIntegridad } from "../src/domain/integridad";
import { articulosAcopiados, saldoDisponible } from "../src/domain/acopios";
import { pendienteRetirar } from "../src/domain/acopiosProveedor";
import { posicionesDe, acopiosResumenDe, entregasClientesDe } from "../src/store/calculos";
import { minutosPreparacion } from "../src/domain/despachos";
import { readFileSync } from "node:fs";
import Papa from "papaparse";
import { generarCUIT } from "../src/domain/cuit";
import { seedBase } from "../src/data/seed";
import { mapearColumnas, validarArchivo } from "../src/domain/importacion";
import { calcularActualizacionMasiva } from "../src/domain/precios";
import { pasosCargaInicial } from "../src/domain/cargaInicial";
import { prerequisitos } from "../src/domain/prerequisitos";
import { saldoCaja, prestamosPendientes } from "../src/domain/caja";
import { saldoCliente } from "../src/domain/cuentasCorrientes";
import { extracto } from "../src/domain/extracto";
const r2 = (n: number) => Math.round(n * 100) / 100;
import { movimientosDeBanco, saldoBanco } from "../src/domain/tesoreria";
import { movimientosMercaderia, resumenSucursal, stockSucursal } from "../src/domain/sucursales";
import { estadoPrestamo } from "../src/domain/prestamos";
import { calendarioVencimientos, proyeccionBancos } from "../src/domain/vencimientos";
import { movimientosDeFondos, posicionFinanciera } from "../src/domain/posicion";
import { listaCobros, listaPagos } from "../src/domain/listas";
import { barrasPorTonelada, baseDesdeBarras } from "../src/domain/unidades";
import { presentarLinea, presentarItemRemito } from "../src/lib/lineas";
import { saldoProveedor } from "../src/domain/cuentasCorrientes";
import { proveedorDeCliente } from "../src/domain/compensaciones";
import { porRazonSocial } from "../src/domain/tesoreria";

import { depositoSalidaSugerido } from "../src/domain/stock";
import { ventasPorDiaYSucursal } from "../src/domain/metricas";
import { filtrarPorCliente } from "../src/domain/visibilidad";
const diaDe = (f: string) => new Date(f).toDateString();
const clienteNuevo = { tipo: "CONSUMIDOR_FINAL", cuit: "", condicionIVA: "CF", circuitoHabitual: 2, email: "", telefono: "", direccion: "", localidad: "", listaPreciosId: "lst_pub", condicionPago: "CONTADO", limiteCredito: 0, sucursalPreferidaId: "suc_central", facturaEnUSD: false, activo: true };

const motor = crearMotorMemoria(crearSeed(new Date()));
const s = () => motor;
let fallas = 0;
function paso<T>(nombre: string, r: { ok: true; data: T } | { ok: false; error: string; codigo?: string }, esperaError?: string): T {
  if (esperaError) {
    const ok = !r.ok && (r as { codigo?: string }).codigo === esperaError;
    if (!ok) fallas++;
    console.log(`  ${ok ? "✔" : "✘"} ${nombre}${!r.ok ? ` — ${r.error}` : " — no bloqueó"}`);
    return undefined as T;
  }
  if (!r.ok) {
    fallas++;
    console.log(`  ✘ ${nombre}: ${r.error}`);
    return undefined as T;
  }
  console.log(`  ✔ ${nombre}`);
  return r.data;
}
/** La acción tiene que rechazarse (con cualquier motivo de negocio). */
function rechaza(nombre: string, r: { ok: boolean; error?: string }) {
  if (r.ok) fallas++;
  console.log(`  ${r.ok ? "✘" : "✔"} ${nombre}${r.ok ? " — no bloqueó" : ` — ${r.error}`}`);
}
function check(nombre: string, cond: boolean, detalle = "") {
  if (!cond) fallas++;
  console.log(`  ${cond ? "✔" : "✘"} ${nombre}${detalle ? ` — ${detalle}` : ""}`);
}

s().login("usr_felipe");
const hoy = new Date().toISOString();
const pos = (pid: string, dep: string) => posicionesDe(s().db).get(pid)!.porDeposito[dep];
const saldoAco = (id: string) => saldoDisponible(s().db.acopios.find((a) => a.id === id)!, s().db.notasPedido, s().db.devoluciones, s().db.ajustesAcopio);
const HOLCIM = "prod_50104";

console.log("\n1) Retiro de acopio (Ramos): 40 bolsas Holcim a precio congelado → saldo → remito picking → hecho → remito firmado");
{
  const ramos = s().db.acopios.find((a) => a.numero === "AC2 0001-00003633")!;
  const antes = saldoAco(ramos.id);
  const input = {
    clienteId: ramos.clienteId, sucursalId: ramos.sucursalId, depositoId: ramos.depositoId, fecha: hoy, circuito: 2 as const, origen: "ACOPIO" as const, acopioId: ramos.id, formaPago: "ACOPIO" as const,
    items: [{ productoId: HOLCIM, obraId: "obra_ramos_2", cantidad: 40, precioUnitario: 1 }], descuentoPct: 0, pendienteEntrega: false, modalidadEntrega: "ENVIO" as const,
  };
  s().login("usr_lucas");
  paso("Vendedor: retiro que supera el saldo se bloquea", s().crearNotaPedido(input), "SALDO_ACOPIO");
  s().login("usr_felipe");
  const npId = paso("Dueño: confirma con autorización", s().crearNotaPedido(input, { autorizarSaldoNegativo: true }));
  const np = s().db.notasPedido.find((n) => n.id === npId)!;
  check("Precio congelado $ 982,87 y circuito AC2", np.items[0].precioUnitario === 982.87 && np.circuito === 2, np.numero);
  check("Saldo baja 40 × 982,87", Math.abs(saldoAco(ramos.id) - (antes - 39314.8)) < 0.01, `${antes} → ${saldoAco(ramos.id)}`);
  const fis = pos(HOLCIM, "dep_central").fisico;
  const rem = paso("Generar remito (picking)", s().generarRemito(npId, { estado: "PICKING" }));
  check("Reservado +40", pos(HOLCIM, "dep_central").reservado >= 40);
  paso("Marcar hecho", s().marcarRemitoHecho(rem.id));
  check("Físico −40", pos(HOLCIM, "dep_central").fisico === fis - 40);
  check("NP entregada", s().db.notasPedido.find((n) => n.id === npId)!.estado === "ENTREGADA");
  paso("Subir remito firmado (metadata)", s().registrarAdjunto({ entidadTipo: "REMITO", entidadId: rem.id, nombre: "firmado.jpg", tamanoBytes: 120_000, tipoMime: "image/jpeg", categoria: "REMITO_FIRMADO", blobKey: "test" }));
  check("Remito con firmado", !!s().db.remitos.find((r) => r.id === rem.id)!.firmadoAdjuntoId);
}

console.log("\n2) Control de sobreventa: físico 500, pendiente 420 → disponible 80");
{
  // Se repone el caso: el paso 1 consumió 40 de disponible. Medimos el disponible actual.
  const d0 = pos(HOLCIM, "dep_central");
  check("Disponible = físico − pendiente − reservado", d0.disponible === d0.fisico - d0.pendiente - d0.reservado, `físico ${d0.fisico} · pendiente ${d0.pendiente} · disponible ${d0.disponible}`);
  const venta = {
    clienteId: "cli_bencen", sucursalId: "suc_central", depositoId: "dep_central", fecha: hoy, circuito: 1 as const, origen: "NUEVA" as const, formaPago: "CUENTA_CORRIENTE" as const,
    items: [{ productoId: HOLCIM, obraId: "obra_bencen_1", cantidad: d0.disponible + 20, precioUnitario: 14000 }], descuentoPct: 0, pendienteEntrega: true, modalidadEntrega: "ENVIO" as const,
  };
  s().login("usr_lucas");
  const sobre = paso("Vendedor: venta mayor al disponible se confirma igual (queda pendiente de entrega)", s().crearNotaPedido(venta));
  check("Marcada vendida sin disponible", !!s().db.notasPedido.find((n) => n.id === sobre)?.forzadoSinDisponible);
  s().login("usr_felipe");
  paso("Se anula para seguir con el caso", s().anularNotaPedido(sobre, "Prueba"));
  // Programar la entrega de una NP pendiente (Enjinia, 300 bolsas) → espera → preparación → finalizado
  const np = s().db.notasPedido.find((n) => n.clienteId === "cli_enjinia" && n.items.some((i) => i.productoId === HOLCIM && i.cantidad === 300))!;
  const des = paso("Programar entrega", s().crearDespacho({ notaPedidoId: np.id, modalidad: "RETIRA" }));
  check("Despacho en ESPERA", s().db.despachos.find((d) => d.id === des.id)!.estado === "ESPERA");
  const disp = pos(HOLCIM, "dep_central").disponible;
  paso("Iniciar preparación", s().iniciarPreparacion(des.id, "Playa 1"));
  check("Remito en picking (reservado 300)", pos(HOLCIM, "dep_central").reservado >= 300);
  paso("Finalizar", s().finalizarDespacho(des.id));
  const d1 = pos(HOLCIM, "dep_central");
  check("Pendiente baja, físico baja, disponible igual", d1.disponible === disp, `físico ${d1.fisico} · pendiente ${d1.pendiente} · disponible ${d1.disponible}`);
  const d = s().db.despachos.find((x) => x.id === des.id)!;
  check("Despacho FINALIZADO con tiempos", d.estado === "FINALIZADO" && minutosPreparacion(d) !== null);
}

console.log("\n3) Venta nueva contado → remito hecho (retira) → factura F1 → cobro");
{
  const prod = "prod_81001";
  const npId = paso("Confirmar venta", s().crearNotaPedido({ clienteId: "cli_ortiz", sucursalId: "suc_central", depositoId: "dep_central", fecha: hoy, circuito: 1, origen: "NUEVA", formaPago: "CONTADO", items: [{ productoId: prod, obraId: "obra_ortiz_1", cantidad: 2, precioUnitario: 26000 }], descuentoPct: 0, pendienteEntrega: false, modalidadEntrega: "RETIRA" }));
  paso("Retiro en mostrador", s().retiroEnMostrador(npId));
  const fac = paso("Facturar F1", s().facturarNotaPedido(npId));
  check("Factura F1 con letra B (consumidor final)", fac?.numero.startsWith("F1 ") && s().db.comprobantes.find((c) => c.id === fac.id)!.letra === "B", fac?.numero);
  const c = s().db.comprobantes.find((x) => x.id === fac.id)!;
  paso("Cobro", s().registrarCobranza({ clienteId: "cli_ortiz", circuito: 1, fecha: hoy, medios: [{ medio: "EFECTIVO", importe: c.total }], imputaciones: [{ comprobanteId: c.id, importe: c.total }] }));
  check("Factura pagada", s().db.comprobantes.find((x) => x.id === fac.id)!.estado === "PAGADO");
  paso("Facturar retiro de acopio se bloquea", s().facturarNotaPedido(s().db.notasPedido.find((n) => n.origen === "ACOPIO")!.id).ok ? { ok: false, error: "no bloqueó" } : { ok: true, data: null });
}

console.log("\n4) Devolución: DP + RD (reingresa stock) + NC; en acopio el saldo vuelve");
{
  const np = s().db.notasPedido.find((n) => n.origen === "ACOPIO" && n.acopioId !== "aco_ramos_3633" && n.estado === "ENTREGADA" && n.items.some((i) => i.entregados >= 2))!;
  const it = np.items.find((i) => i.entregados >= 2)!;
  const saldo0 = saldoAco(np.acopioId!);
  const fis0 = pos(it.productoId, np.depositoId).fisico;
  const r = paso("Registrar devolución", s().registrarDevolucion({ notaPedidoId: np.id, items: [{ itemId: it.id, cantidad: 2 }], motivo: "Sobrante de obra" }));
  check("Número DP heredado de la NP", r?.numero.startsWith(`DP${np.circuito} ${np.numero.split(" ")[1]}-`), r?.numero);
  check("Stock reingresa", pos(it.productoId, np.depositoId).fisico === fis0 + 2);
  check("Saldo del acopio sube", Math.abs(saldoAco(np.acopioId!) - (saldo0 + 2 * it.precioUnitario)) < 0.01);
}

console.log("\n5) Acopio nuevo (anticipo) + traspaso de saldo");
{
  const a = paso("Crear acopio SP2 por $ 5M", s().crearAcopio({ clienteId: "cli_sp2", sucursalId: "suc_central", depositoId: "dep_central", fechaCreacion: hoy, fechaVencimiento: new Date(Date.now() + 180 * 86400000).toISOString(), circuito: 1, obraIds: ["obra_sp2_1"], importe: 5_000_000, alicuotaIIBBPct: 0, formaPago: "ANTICIPO", listaPreciosBaseId: "lst_may", unidadNegocioId: "un_cor", medios: [{ medio: "TRANSFERENCIA", importe: 5_000_000 }] }));
  const nuevo = s().db.acopios.find((x) => x.id === a.id)!;
  check("Congela toda la lista de la unidad", nuevo.preciosCongelados.length === s().db.productos.filter((p) => p.unidadNegocioId === "un_cor").length, `${nuevo.preciosCongelados.length} precios`);
  check("Factura y recibo pagados", s().db.comprobantes.find((c) => c.id === nuevo.comprobanteIds[0])!.estado === "PAGADO" && nuevo.reciboIds.length === 1);
  const viejo = s().db.acopios.find((x) => x.clienteId === "cli_sp2" && x.id !== a.id)!;
  const s0 = saldoAco(viejo.id);
  const t = paso("Traspasar $ 1.000.000", s().traspasarSaldo(viejo.id, a.id, 1_000_000));
  check("ACD de salida y entrada", Math.abs(saldoAco(viejo.id) - (s0 - 1_000_000)) < 0.01 && Math.abs(saldoAco(a.id) - 6_000_000) < 0.01, `${t?.salida} / ${t?.entrada}`);
  check("Descripción automática", s().db.ajustesAcopio.at(-1)!.descripcion.includes("Se traspasa el saldo del"), s().db.ajustesAcopio.at(-1)!.descripcion);
}

console.log("\n6) Acopio con proveedor (Loma Negra): OC origen acopio 400 bolsas → recepción → pendiente baja, sin deuda nueva");
{
  const acp = s().db.acopiosProveedor.find((a) => a.proveedorId === "prov_01")!;
  const pend0 = pendienteRetirar(acp, s().db.ordenesCompra).porProducto[0].pendiente;
  const deuda0 = s().db.comprobantes.filter((c) => c.proveedorId === "prov_01").reduce((x, c) => x + c.saldoPendiente, 0);
  const fis0 = pos("prod_50101", "dep_central").fisico;
  const ocId = paso("Crear OC origen acopio", s().guardarOC({ proveedorId: "prov_01", circuito: 1, origen: "ACOPIO", acopioProveedorId: acp.id, depositoDestinoId: "dep_central", sucursalId: "suc_central", fechaEmision: hoy, fechaEntregaEstimada: hoy, items: [{ id: "i1", productoId: "prod_50101", cantidadPedida: 400, cantidadRecibida: 0, costoUnitario: 1, descuentoPct: 0 }] }));
  const oc = s().db.ordenesCompra.find((o) => o.id === ocId)!;
  check("Costo congelado aplicado", oc.items[0].costoUnitario === acp.preciosCongelados.find((c) => c.productoId === "prod_50101")!.costo);
  paso("Enviar", s().cambiarEstadoOC(ocId, "ENVIADA"));
  paso("Confirmar", s().cambiarEstadoOC(ocId, "CONFIRMADA"));
  paso("Recepción", s().recibirMercaderia({ ordenCompraId: ocId, remitoProveedor: "R 0004-00099887", fecha: hoy, depositoId: "dep_central", items: [{ itemOCId: oc.items[0].id, cantidad: 400, costoUnitario: oc.items[0].costoUnitario, diferencia: "OK" }] }));
  const acp1 = s().db.acopiosProveedor.find((a) => a.id === acp.id)!;
  check("Pendiente de retirar −400", pendienteRetirar(acp1, s().db.ordenesCompra).porProducto[0].pendiente === pend0 - 400);
  check("Stock +400", pos("prod_50101", "dep_central").fisico === fis0 + 400);
  check("Sin deuda nueva", Math.abs(s().db.comprobantes.filter((c) => c.proveedorId === "prov_01").reduce((x, c) => x + c.saldoPendiente, 0) - deuda0) < 0.01);
  paso("Excede lo pactado se bloquea", s().guardarOC({ proveedorId: "prov_01", circuito: 1, origen: "ACOPIO", acopioProveedorId: acp.id, depositoDestinoId: "dep_central", sucursalId: "suc_central", fechaEmision: hoy, fechaEntregaEstimada: hoy, items: [{ id: "i1", productoId: "prod_50101", cantidadPedida: 5000, cantidadRecibida: 0, costoUnitario: 1, descuentoPct: 0 }] }).ok ? { ok: false, error: "no bloqueó" } : { ok: true, data: null });
}

console.log("\n7) Acopio con proveedor en cuenta corriente → orden de pago parcial");
{
  const acp = s().db.acopiosProveedor.find((a) => a.proveedorId === "prov_02")!;
  const fac = s().db.comprobantes.find((c) => c.id === acp.comprobanteCompraIds[0])!;
  const pagado0 = acp.pagado;
  paso("Orden de pago $ 2M", s().registrarPagoProveedor({ proveedorId: "prov_02", circuito: 1, fecha: hoy, medios: [{ medio: "TRANSFERENCIA", importe: 2_000_000 }], imputaciones: [{ comprobanteId: fac.id, importe: 2_000_000 }] }));
  check("Pagado sube y deuda baja", s().db.acopiosProveedor.find((a) => a.id === acp.id)!.pagado === pagado0 + 2_000_000);
}

console.log("\n8) Cobro de cuota de acopio en cuenta corriente (Naku)");
{
  const r = acopiosResumenDe(s().db).find((x) => x.acopio.clienteId === "cli_naku")!;
  const fac = s().db.comprobantes.find((c) => c.id === r.acopio.comprobanteIds[0])!;
  paso("Recibo RC2", s().registrarCobranza({ clienteId: "cli_naku", circuito: 2, fecha: hoy, medios: [{ medio: "TRANSFERENCIA", importe: 1_000_000 }], imputaciones: [{ comprobanteId: fac.id, importe: 1_000_000 }] }));
  check("Pagado del acopio sube", acopiosResumenDe(s().db).find((x) => x.acopio.id === r.acopio.id)!.pagado === r.pagado + 1_000_000);
}

console.log("\n9) Integridad final");
{
  const res = verificarIntegridad(s().db);
  for (const c of res.chequeos) {
    check(c.nombre, c.ok, c.detalle);
    for (const e of c.errores.slice(0, 5)) console.log(`      · ${e}`);
  }
}

console.log("\n10) Desde el sistema vacío: importar → precios → proveedor → OC → ingreso → cliente y obra → acopio → retiro → remito → hecho → cobro");
{
  motor.setDb(seedBase(new Date()));
  s().login("usr_felipe");
  check("Arranca vacío y NP pide cliente y artículo con precio", prerequisitos("notasPedido", s().db).length === 2);
  const csv = (f: string) => Papa.parse<Record<string, unknown>>(readFileSync(`public/plantillas/${f}`, "utf8").replace(/^\uFEFF/, ""), { header: true, skipEmptyLines: true });
  for (const [archivo, n] of [["articulos-ejemplo-corralon.csv", 40], ["articulos-ejemplo-ferreteria.csv", 30]] as const) {
    const p = csv(archivo);
    const filas = validarArchivo("articulos", p.data, mapearColumnas("articulos", p.meta.fields ?? []), s().db);
    check(`${archivo}: ${n} filas válidas`, filas.length === n && filas.every((f) => f.ok), filas.filter((f) => !f.ok).map((f) => f.errores.join(" ")).slice(0, 2).join(" | "));
    paso(`Importar ${n} artículos`, s().importarArticulos(filas.map((f) => f.datos!)));
  }
  check("70 artículos y stock en 0", s().db.productos.length === 70 && s().db.stock.every((x) => x.cantidadFisica === 0));
  const listas = s().db.listasPrecios.map((l) => l.id);
  const cambios = calcularActualizacionMasiva(s().db.precios, s().db.productos, { productoIds: s().db.productos.map((p) => p.id), listaIds: listas }, { tipo: "MARKUP", markups: Object.fromEntries(s().db.listasPrecios.map((l) => [l.id, l.markupPorDefecto])) }, 10);
  paso("Calcular precios desde costo + markup", s().aplicarCambiosPrecios(cambios, "Recalculado desde costo + markup"));
  check("Paso «Precios» de la guía tildado", pasosCargaInicial(s().db).find((x) => x.id === "precios")!.hecho);
  const provId = paso("Crear proveedor", s().guardarProveedor({ codigo: "", razonSocial: "Cementos del Plata S.A.", tipo: "FABRICANTE", cuit: generarCUIT("30", 52087399), condicionIVA: "RI", circuitoHabitual: 1, email: "", telefono: "", direccion: "", contacto: "", plazoEntregaDias: 5, condicionPago: "CTA_CTE_30", unidadNegocioIds: ["un_cor"], activo: true }));
  const cemento = s().db.productos.find((p) => p.unidad === "BOLSA" && p.unidadNegocioId === "un_cor")!;
  const ocId = paso("OC por 400 bolsas", s().guardarOC({ proveedorId: provId, circuito: 1, origen: "NUEVA", depositoDestinoId: "dep_central", sucursalId: "suc_central", fechaEmision: hoy, fechaEntregaEstimada: hoy, items: [{ id: "i1", productoId: cemento.id, cantidadPedida: 400, cantidadRecibida: 0, costoUnitario: 9800, descuentoPct: 0 }] }));
  paso("Enviar OC", s().cambiarEstadoOC(ocId, "ENVIADA"));
  paso("Confirmar OC", s().cambiarEstadoOC(ocId, "CONFIRMADA"));
  check("En tránsito 0 → 400", pos(cemento.id, "dep_central").enTransito === 400);
  const oc = s().db.ordenesCompra.find((o) => o.id === ocId)!;
  paso("Ingreso de mercadería", s().recibirMercaderia({ ordenCompraId: ocId, remitoProveedor: "R 0001-00000001", facturaProveedor: "A 0001-00000001", fecha: hoy, depositoId: "dep_central", items: [{ itemOCId: oc.items[0].id, cantidad: 400, costoUnitario: 9800, diferencia: "OK" }] }));
  check("Físico 400, en tránsito 0", pos(cemento.id, "dep_central").fisico === 400 && pos(cemento.id, "dep_central").enTransito === 0);
  const deuda = s().db.comprobantes.filter((c) => c.proveedorId === provId).reduce((a, c) => a + c.saldoPendiente, 0);
  check("Le debemos = $ 3.920.000 + IVA", Math.abs(deuda - 400 * 9800 * 1.21) < 1, String(deuda));
  paso("Inventario inicial con costo en Sucursal 2", s().crearAjuste({ depositoId: "dep_2", items: [{ productoId: cemento.id, cantidad: 100, signo: 1, motivo: "INVENTARIO_INICIAL", costoUnitario: 9500 }] }));
  check("Físico en Sucursal 2 = 100", pos(cemento.id, "dep_2").fisico === 100);
  const cliId = paso("Crear cliente", s().guardarCliente({ codigo: "", razonSocial: "Constructora del Sur S.R.L.", tipo: "CONSTRUCTORA", cuit: generarCUIT("30", 71234599), condicionIVA: "RI", circuitoHabitual: 2, email: "", telefono: "", direccion: "", localidad: "", listaPreciosId: "lst_may", condicionPago: "CTA_CTE_30", limiteCredito: 10_000_000, sucursalPreferidaId: "suc_central", activo: true }));
  const obraId = paso("Crear obra", s().guardarObra({ clienteId: cliId, nombre: "Edificio Boedo", activa: true }));
  const acoId = paso("Acopio por $ 4.500.000", s().crearAcopio({ clienteId: cliId, sucursalId: "suc_central", depositoId: "dep_central", fechaCreacion: hoy, fechaVencimiento: new Date(Date.now() + 180 * 86400000).toISOString(), circuito: 2, obraIds: [obraId], importe: 4_500_000, alicuotaIIBBPct: 0, formaPago: "ANTICIPO", listaPreciosBaseId: "lst_may", unidadNegocioId: "un_cor", medios: [{ medio: "TRANSFERENCIA", importe: 4_500_000 }] })).id;
  check("Saldo del acopio $ 4.500.000", saldoAco(acoId) === 4_500_000);
  const npId = paso("Retiro de 40 bolsas", s().crearNotaPedido({ clienteId: cliId, sucursalId: "suc_central", depositoId: "dep_central", fecha: hoy, circuito: 2, origen: "ACOPIO", acopioId: acoId, formaPago: "ACOPIO", items: [{ productoId: cemento.id, obraId, cantidad: 40, precioUnitario: 1 }], descuentoPct: 0, pendienteEntrega: false, modalidadEntrega: "RETIRA" }));
  check("Pendiente +40 y disponible 400 → 360", pos(cemento.id, "dep_central").pendiente === 40 && pos(cemento.id, "dep_central").disponible === 360);
  check("Saldo del acopio baja", saldoAco(acoId) < 4_500_000);
  const rem = paso("Remito en picking", s().generarRemito(npId, { estado: "PICKING" }));
  check("Reservado +40", pos(cemento.id, "dep_central").reservado === 40);
  paso("Remito hecho", s().marcarRemitoHecho(rem.id));
  const p2 = pos(cemento.id, "dep_central");
  check("Físico 400 → 360, pendiente y reservado en 0", p2.fisico === 360 && p2.pendiente === 0 && p2.reservado === 0);
  paso("Saldo inicial de cliente", s().cargarSaldoInicial({ tipo: "cliente", entidadId: cliId, importe: 250_000, fecha: hoy, circuito: 1 }));
  const si = s().db.comprobantes.find((c) => c.tipo === "SALDO_INICIAL")!;
  paso("Cobro del saldo inicial", s().registrarCobranza({ clienteId: cliId, circuito: 1, fecha: hoy, medios: [{ medio: "EFECTIVO", importe: 250_000 }], imputaciones: [{ comprobanteId: si.id, importe: 250_000 }] }));
  check("Guía de carga inicial completa", pasosCargaInicial(s().db).every((x) => x.hecho), pasosCargaInicial(s().db).filter((x) => !x.hecho).map((x) => x.titulo).join(", "));
  const res = verificarIntegridad(s().db);
  check("Integridad desde vacío", res.ok, res.chequeos.filter((c) => !c.ok).map((c) => c.errores[0]).join(" | "));
  // (Vaciar y cargar datos de ejemplo no existen en el sistema real.)
}

console.log("\n9) Reunión con los dueños: cotización rápida → venta en un paso → anular en cascada → recuperar; dólares, caja chica y saldo a favor");
{
  const m = crearMotorMemoria(crearSeed(new Date()));
  m.login("usr_felipe");
  const HIERRO6 = "prod_20102";
  const dep = "dep_central";
  const fis0 = posicionesDe(m.db).get(HIERRO6)!.porDeposito[dep].fisico;
  const precio = 1500;
  const borrador = paso("Guardar borrador de cotización rápida (sin cliente)", m.guardarCotizacion({ prospectoNombre: "Juan Pérez", prospectoTelefono: "11 5555-1234", sucursalId: "suc_central", circuito: 1, fecha: hoy, validezDias: 7, items: [{ id: "", productoId: HIERRO6, cantidad: 10, precioUnitario: precio, costoUnitarioSnapshot: 0, descuentoPct: 0 }], descuentoPct: 0, estado: "BORRADOR" }));
  check("Queda en borrador y sin cliente", m.db.cotizaciones.find((c) => c.id === borrador)?.estado === "BORRADOR" && !m.db.cotizaciones.find((c) => c.id === borrador)?.clienteId);
  paso("Crear (pasa a pendiente)", m.guardarCotizacion({ prospectoNombre: "Juan Pérez", prospectoTelefono: "11 5555-1234", sucursalId: "suc_central", circuito: 1, fecha: hoy, validezDias: 7, items: [{ id: "", productoId: HIERRO6, cantidad: 10, precioUnitario: precio, costoUnitarioSnapshot: 0, descuentoPct: 0 }], descuentoPct: 0 }, borrador));
  check("Pendiente", m.db.cotizaciones.find((c) => c.id === borrador)?.estado === "PENDIENTE");
  const clientesAntes = m.db.clientes.length;
  const total = m.db.cotizaciones.find((c) => c.id === borrador)!.total;
  const caja = m.db.cajas[0];
  const v = paso(
    "Aceptar: crea el cliente, retira ahora, factura y cobra US$ 10 + resto en pesos",
    m.aceptarCotizacion(borrador, { cliente: { razonSocial: "Juan Pérez", condicionIVA: "CF" }, circuito: 1, formaPago: "CONTADO", entrega: "RETIRA_AHORA", facturar: true, cobro: { medios: [{ medio: "EFECTIVO", importe: 0, moneda: "USD", importeME: 10, tipoCambio: 1000, cajaId: caja.id }, { medio: "EFECTIVO", importe: Math.round((total - 10_000) * 100) / 100, cajaId: caja.id }] } }),
  );
  check("Se sumó el cliente", m.db.clientes.length === clientesAntes + 1);
  const fac = m.db.comprobantes.find((c) => c.id === v?.facturaId);
  check("Factura cobrada completa (saldo 0) y pendiente de ARCA", !!fac && fac.saldoPendiente === 0 && fac.arcaEstado === "PENDIENTE", `${fac?.saldoPendiente}`);
  check("Stock bajó 10", posicionesDe(m.db).get(HIERRO6)!.porDeposito[dep].fisico === fis0 - 10);

  check("Caja: US$ 10 y pesos del resto", saldoCaja(caja.id, "USD", m.db.movimientosCaja) === 10 && Math.abs(saldoCaja(caja.id, "ARS", m.db.movimientosCaja) - (total - 10_000)) < 0.01);
  check("Cotización aceptada con NP", m.db.cotizaciones.find((c) => c.id === borrador)?.estado === "ACEPTADA" && !!m.db.cotizaciones.find((c) => c.id === borrador)?.notaPedidoId);
  paso("Anular la venta", m.anularVenta(v.npId, "El cliente se arrepintió"));
  check("NP anulada, factura anulada, recibo anulado", m.db.notasPedido.find((n) => n.id === v.npId)?.estado === "ANULADA" && m.db.comprobantes.find((c) => c.id === v.facturaId)?.estado === "ANULADO" && !!m.db.cobranzas.find((c) => c.id === v.reciboId)?.anulado);
  check("Stock vuelve", posicionesDe(m.db).get(HIERRO6)!.porDeposito[dep].fisico === fis0);
  check("Caja vuelve a 0", saldoCaja(caja.id, "USD", m.db.movimientosCaja) === 0 && saldoCaja(caja.id, "ARS", m.db.movimientosCaja) === 0);
  paso("Recuperar la venta (vuelve la cotización a pendiente)", m.recuperarVenta(v.npId));
  check("Cotización de nuevo pendiente", m.db.cotizaciones.find((c) => c.id === borrador)?.estado === "PENDIENTE");
  paso("Anular cotización (cruz)", m.rechazarCotizacion(borrador, "No contestó"));
  paso("Recuperar cotización", m.recuperarCotizacion(borrador));
  // Pago a cuenta sin imputar y después aplicado a la factura.
  const cli = m.db.clientes.find((c) => c.razonSocial === "Juan Pérez")!;
  const v2 = paso("Venta en cuenta corriente con factura, sin cobro", m.crearVenta({ clienteId: cli.id, sucursalId: "suc_central", depositoId: dep, fecha: hoy, circuito: 2, origen: "NUEVA", formaPago: "CUENTA_CORRIENTE", items: [{ productoId: HIERRO6, cantidad: 2, precioUnitario: 1000 }], descuentoPct: 0, pendienteEntrega: true, modalidadEntrega: "RETIRA" }, undefined, { facturar: true }));
  paso("Pago a cuenta de $ 5.000 por transferencia, sin aplicar", m.registrarCobranza({ clienteId: cli.id, circuito: 2, fecha: hoy, medios: [{ medio: "TRANSFERENCIA", importe: 5000 }], imputaciones: [] }));
  const saf = m.db.comprobantes.find((c) => c.tipo === "SALDO_A_FAVOR" && c.clienteId === cli.id && c.estado !== "ANULADO")!;
  paso("Aplicar el pago a la factura", m.aplicarSaldoAFavor(saf.id, [{ comprobanteId: v2.facturaId!, importe: 2000 }]));
  check("Factura saldada y quedan $ 3.000 a favor", m.db.comprobantes.find((c) => c.id === v2.facturaId)?.saldoPendiente === 0 && m.db.comprobantes.find((c) => c.id === saf.id)?.saldoPendiente === -3000);
  // Cajas: nueva caja, préstamo y devolución.
  const c2 = paso("Crear otra caja", m.guardarCaja({ nombre: "Caja Sucursal 2", activa: true }));
  paso("Ingreso manual", m.registrarMovimientoCaja({ cajaId: caja.id, fecha: hoy, tipo: "INGRESO", moneda: "ARS", importe: 100_000, concepto: "Aporte de socios" }));
  paso("Egreso: flete", m.registrarMovimientoCaja({ cajaId: caja.id, fecha: hoy, tipo: "EGRESO", moneda: "ARS", importe: 28_000, concepto: "Pago Gabriel flete" }));
  paso("Préstamo de $ 50.000 a la otra caja", m.transferirEntreCajas({ origenId: caja.id, destinoId: c2, fecha: hoy, moneda: "ARS", importe: 50_000, tipo: "PRESTAMO" }));
  check("Deuda entre cajas $ 50.000", prestamosPendientes(m.db.movimientosCaja)[0]?.saldo === 50_000);
  paso("Devolución parcial $ 20.000", m.transferirEntreCajas({ origenId: c2, destinoId: caja.id, fecha: hoy, moneda: "ARS", importe: 20_000, tipo: "DEVOLUCION_PRESTAMO" }));
  check("Deuda $ 30.000 y saldo caja $ 42.000", prestamosPendientes(m.db.movimientosCaja)[0]?.saldo === 30_000 && saldoCaja(caja.id, "ARS", m.db.movimientosCaja) === 42_000);
  const arq = paso("Arqueo con faltante y ajuste", m.registrarArqueo({ cajaId: caja.id, moneda: "ARS", contado: 41_000, ajustar: true }));
  check("Diferencia −1.000 y caja ajustada", arq?.diferencia === -1000 && saldoCaja(caja.id, "ARS", m.db.movimientosCaja) === 41_000);
  const res = verificarIntegridad(m.db);
  check("Integridad", res.ok, res.chequeos.filter((c) => !c.ok).map((c) => c.errores[0]).join(" | "));
}

console.log("\n10) Auditoría: anulaciones con devoluciones, recibos que pagan varias facturas y acopios");
{
  const nueva = () => {
    const m = crearMotorMemoria(crearSeed(new Date()));
    m.login("usr_felipe");
    return m;
  };
  const HIERRO6 = "prod_20102";
  const vender = (m: ReturnType<typeof nueva>, cli: string, cant: number, forma: "CONTADO" | "CUENTA_CORRIENTE", cobro?: number) =>
    paso(
      "Venta",
      m.crearVenta({ clienteId: cli, sucursalId: "suc_central", depositoId: "dep_central", fecha: hoy, circuito: 2, origen: "NUEVA", formaPago: forma, items: [{ productoId: HIERRO6, cantidad: cant, precioUnitario: 1000 }], descuentoPct: 0, pendienteEntrega: false, modalidadEntrega: "RETIRA" }, { forzarSinDisponible: true, excepcionCredito: true }, { retiraAhora: true, facturar: true, cobro: cobro ? { medios: [{ medio: "TRANSFERENCIA", importe: cobro }] } : undefined }),
    );
  const saldoExt = (m: ReturnType<typeof nueva>, cli: string) => extracto(m.db, "cliente", cli).at(-1)?.saldo ?? 0;
  {
    const m = nueva();
    const cli = m.db.clientes.find((c) => c.activo)!.id;
    const s0 = saldoCliente(cli, m.db.comprobantes);
    const a = vender(m, cli, 1, "CUENTA_CORRIENTE");
    const b = vender(m, cli, 2, "CUENTA_CORRIENTE");
    const rc = paso("Un recibo paga las dos facturas", m.registrarCobranza({ clienteId: cli, circuito: 2, fecha: hoy, medios: [{ medio: "TRANSFERENCIA", importe: 3000 }], imputaciones: [{ comprobanteId: a.facturaId!, importe: 1000 }, { comprobanteId: b.facturaId!, importe: 2000 }] }));
    paso("Anular la venta A", m.anularVenta(a.npId, "x"));
    paso("Anular el recibo", m.anularCobranza(rc.cobranzaId, "error"));
    check("Queda debiendo solo B (2.000)", Math.abs(saldoCliente(cli, m.db.comprobantes) - s0 - 2000) < 0.01, String(saldoCliente(cli, m.db.comprobantes) - s0));
  }
  {
    const m = nueva();
    const cli = m.db.clientes.find((c) => c.activo)!.id;
    const s0 = saldoCliente(cli, m.db.comprobantes);
    const e0 = saldoExt(m, cli);
    const v = vender(m, cli, 10, "CONTADO", 10000);
    const np = m.db.notasPedido.find((n) => n.id === v.npId)!;
    paso("Devolución de 3", m.registrarDevolucion({ notaPedidoId: np.id, items: [{ itemId: np.items[0].id, cantidad: 3 }], motivo: "sobró" }));
    paso("Anular la venta cobrada con devolución", m.anularVenta(v.npId, "x"));
    check("Saldo y extracto vuelven a cero", Math.abs(saldoCliente(cli, m.db.comprobantes) - s0) < 0.01 && Math.abs(saldoExt(m, cli) - e0) < 0.01, `${saldoCliente(cli, m.db.comprobantes) - s0} / ${saldoExt(m, cli) - e0}`);
  }
  {
    const m = nueva();
    const cli = m.db.clientes.find((c) => c.activo)!.id;
    const s0 = saldoCliente(cli, m.db.comprobantes);
    const e0 = saldoExt(m, cli);
    const v = vender(m, cli, 10, "CUENTA_CORRIENTE");
    const np = m.db.notasPedido.find((n) => n.id === v.npId)!;
    paso("Devolución de 3 en cuenta corriente", m.registrarDevolucion({ notaPedidoId: np.id, items: [{ itemId: np.items[0].id, cantidad: 3 }], motivo: "sobró" }));
    paso("Anular la venta", m.anularVenta(v.npId, "x"));
    check("Saldo y extracto coinciden en cero", Math.abs(saldoCliente(cli, m.db.comprobantes) - s0) < 0.01 && Math.abs(saldoExt(m, cli) - e0) < 0.01, `${saldoCliente(cli, m.db.comprobantes) - s0} / ${saldoExt(m, cli) - e0}`);
  }
  {
    const m = nueva();
    const cli = m.db.clientes.find((c) => c.activo && c.condicionIVA === "RI")!.id;
    const s0 = saldoCliente(cli, m.db.comprobantes);
    const e0 = saldoExt(m, cli);
    const v = paso("Venta F1", m.crearVenta({ clienteId: cli, sucursalId: "suc_central", depositoId: "dep_central", fecha: hoy, circuito: 1, origen: "NUEVA", formaPago: "CONTADO", items: [{ productoId: HIERRO6, cantidad: 10, precioUnitario: 1000 }], descuentoPct: 0, pendienteEntrega: false, modalidadEntrega: "RETIRA" }, { forzarSinDisponible: true, excepcionCredito: true }, { retiraAhora: true, facturar: true, cobro: { medios: [{ medio: "EFECTIVO", importe: 12100 }] } }));
    paso("ARCA autoriza la factura", m.registrarResultadoArca(v.facturaId!, { ok: true, cae: "12345678901234", caeVencimiento: hoy, puntoVenta: 3, numero: 1, tipo: 1 }));
    const np = m.db.notasPedido.find((n) => n.id === v.npId)!;
    paso("Devolución de 3 con NC", m.registrarDevolucion({ notaPedidoId: np.id, items: [{ itemId: np.items[0].id, cantidad: 3 }], motivo: "sobró" }));
    paso("Anular la venta con CAE", m.anularVenta(v.npId, "x"));
    const ncs = m.db.comprobantes.filter((c) => c.tipo === "NOTA_CREDITO" && c.comprobanteOrigenId === v.facturaId);
    check("NC de anulación solo por el resto (12.100 − 3.630)", ncs.length === 2 && Math.abs(ncs.reduce((a, c) => a + c.total, 0) - 12100) < 0.01, ncs.map((c) => c.total).join(" + "));
    check("Saldo y extracto vuelven a cero", Math.abs(saldoCliente(cli, m.db.comprobantes) - s0) < 0.01 && Math.abs(saldoExt(m, cli) - e0) < 0.01, `${saldoCliente(cli, m.db.comprobantes) - s0} / ${saldoExt(m, cli) - e0}`);
  }
  {
    const m = nueva();
    const sd = (id: string) => saldoDisponible(m.db.acopios.find((a) => a.id === id)!, m.db.notasPedido, m.db.devoluciones, m.db.ajustesAcopio);
    const ac = m.db.acopios.find((a) => a.estado === "VIGENTE" && sd(a.id) > 100000 && a.preciosCongelados.some((p) => p.precio > 0 && p.precio < 50000))!;
    const pc = ac.preciosCongelados.find((p) => p.precio > 0 && p.precio < 50000)!;
    const s0 = sd(ac.id);
    const id = paso("Retiro de acopio pendiente", m.crearNotaPedido({ clienteId: ac.clienteId, sucursalId: ac.sucursalId, depositoId: ac.depositoId, fecha: hoy, circuito: ac.circuito, origen: "ACOPIO", acopioId: ac.id, formaPago: "ACOPIO", items: [{ productoId: pc.productoId, obraId: ac.obraIds[0], cantidad: 2, precioUnitario: 1 }], descuentoPct: 0, pendienteEntrega: true, modalidadEntrega: "RETIRA" }, { forzarSinDisponible: true, autorizarSaldoNegativo: true }));
    const np = m.db.notasPedido.find((n) => n.id === id)!;
    paso("Devolución de 1", m.registrarDevolucion({ notaPedidoId: id, items: [{ itemId: np.items[0].id, cantidad: 1 }], motivo: "no va" }));
    paso("Anular el retiro", m.anularVenta(id, "x"));
    check("El saldo del acopio vuelve exacto", Math.abs(sd(ac.id) - s0) < 0.01, `${sd(ac.id) - s0}`);
  }
}

console.log("\n11) Pedido de los dueños (11/2026): contacto en el remito, venta sin stock pendiente y descuento en la factura");
{
  const m = crearMotorMemoria(crearSeed(new Date()));
  m.login("usr_lucas"); // vendedor: no puede forzar ventas
  const dep = "dep_central";
  const prod = m.db.productos.find((p) => p.activo && (posicionesDe(m.db).get(p.id)?.porDeposito[dep]?.disponible ?? 0) > 0)!;
  const disp = posicionesDe(m.db).get(prod.id)!.porDeposito[dep].disponible;
  const cant = disp + 25;
  const cot = paso("Cotización rápida con más de lo que hay, descuento por línea 10 % y general 5 %", m.guardarCotizacion({ prospectoNombre: "Obra Gómez", prospectoTelefono: "11 4444-0000", sucursalId: "suc_central", circuito: 1, fecha: hoy, validezDias: 7, items: [{ id: "", productoId: prod.id, cantidad: cant, precioUnitario: 1000, costoUnitarioSnapshot: 0, descuentoPct: 10 }], descuentoPct: 5 }));
  const aceptar = { cliente: { razonSocial: "Obra Gómez", condicionIVA: "CF" as const, telefono: "11 4444-0000" }, circuito: 1 as const, formaPago: "CONTADO" as const, entrega: "RETIRA_AHORA" as const, facturar: false };
  const v = paso("Envío sin stock: se acepta igual (vendedor), sin pedir nada especial", m.aceptarCotizacion(cot, { ...aceptar, entrega: "ENVIO", direccionEntrega: "Av. Siempreviva 742", contactoEntrega: "Carlos (capataz) 11 3333-2222", facturar: false }));
  check("Informa lo que quedó sin stock", (v?.sinStock?.length ?? 0) === 1);
  const np = m.db.notasPedido.find((n) => n.id === v?.npId);
  check("NP pendiente de entrega, marcada sin stock", !!np && np.pendienteEntrega && np.estado === "PENDIENTE" && !!np.forzadoSinDisponible);
  check("NP guarda el contacto de entrega", np?.contactoEntrega === "Carlos (capataz) 11 3333-2222");
  check("Disponible queda negativo (mercadería a reponer)", posicionesDe(m.db).get(prod.id)!.porDeposito[dep].disponible < 0);
  check("El nuevo cliente quedó con el teléfono", m.db.clientes.find((c) => c.id === np?.clienteId)?.telefono === "11 4444-0000");
  m.login("usr_felipe");
  const f = paso("Administración factura la venta", m.facturarNotaPedido(np!.id));
  m.login("usr_lucas");
  const fac = m.db.comprobantes.find((c) => c.id === f?.id);
  const esperadoNeto = Math.round(cant * 1000 * 0.9 * 0.95 * 100) / 100;
  check("Factura con los dos descuentos aplicados", !!fac && Math.abs(fac.subtotal - esperadoNeto) < 0.01 && Math.abs(fac.total - Math.round(esperadoNeto * 1.21 * 100) / 100) < 0.02, `${fac?.subtotal} vs ${esperadoNeto}`);
  check("Factura conserva el descuento de línea", fac?.items?.[0]?.descuentoPct === 10);
  paso("Sin stock físico no se puede entregar todavía", m.retiroEnMostrador(np!.id), "SIN_STOCK");
  m.login("usr_felipe");
  paso("Ingresa la mercadería", m.crearAjuste({ depositoId: dep, items: [{ productoId: prod.id, cantidad: cant + 10, signo: 1, motivo: "SOBRANTE" }], observacion: "Reposición" }));
  const rem = paso("Remito de la entrega", m.generarRemito(np!.id, { estado: "PICKING" }));
  check("El remito lleva el contacto y la dirección", m.db.remitos.find((r) => r.id === rem?.id)?.contactoEntrega === "Carlos (capataz) 11 3333-2222" && m.db.remitos.find((r) => r.id === rem?.id)?.direccionEntrega === "Av. Siempreviva 742");
  paso("Entregado", m.marcarRemitoHecho(rem.id));
  check("NP entregada", m.db.notasPedido.find((n) => n.id === np!.id)?.estado === "ENTREGADA");
  // Venta inmediata sin disponible desde la nota de pedido: el vendedor la deja pendiente.
  m.login("usr_lucas");
  const p2 = m.db.productos.find((p) => p.activo && p.id !== prod.id && (posicionesDe(m.db).get(p.id)?.porDeposito[dep]?.disponible ?? 0) > 0)!;
  const venta = { clienteId: "cli_bencen", sucursalId: "suc_central", depositoId: dep, fecha: hoy, circuito: 2 as const, origen: "NUEVA" as const, formaPago: "CUENTA_CORRIENTE" as const, items: [{ productoId: p2.id, obraId: "obra_bencen_1", cantidad: posicionesDe(m.db).get(p2.id)!.porDeposito[dep].disponible + 5, precioUnitario: 100 }], descuentoPct: 0, pendienteEntrega: false, modalidadEntrega: "RETIRA" as const };
  // "Se lo lleva ahora" con un artículo sin stock y otro con stock: se lleva lo que hay, el resto queda pendiente.
  const p3 = m.db.productos.find((p) => p.activo && p.id !== prod.id && p.id !== p2.id && (posicionesDe(m.db).get(p.id)?.porDeposito[dep]?.disponible ?? 0) >= 2)!;
  const v1 = paso("Se lo lleva ahora con un artículo sin disponible: se confirma igual", m.crearVenta({ ...venta, items: [...venta.items, { productoId: p3.id, obraId: "obra_bencen_1", cantidad: 1, precioUnitario: 50 }] }, undefined, { retiraAhora: true }));
  const np1 = m.db.notasPedido.find((n) => n.id === v1?.npId);
  check("Queda pendiente de entrega lo que no hay", !!np1 && np1.pendienteEntrega && np1.items.find((i) => i.productoId === p2.id)?.entregados === 0);
  check("Lo que hay se entregó con remito", !!v1?.remitoId && np1?.items.find((i) => i.productoId === p3.id)?.entregados === 1);
  check("Estado entregada parcial", np1?.estado === "ENTREGADA_PARCIAL");
  const v2 = paso("Pendiente de entrega sin stock: se confirma", m.crearVenta({ ...venta, pendienteEntrega: true }, undefined, {}));
  check("Queda pendiente", m.db.notasPedido.find((n) => n.id === v2?.npId)?.pendienteEntrega === true);
  m.login("usr_felipe");
  const integ = verificarIntegridad(m.db).chequeos;
  check("Integridad sin errores", integ.every((c) => c.ok), integ.filter((c) => !c.ok).map((c) => `${c.nombre}: ${c.errores.slice(0, 2).join("; ")}`).join(" | "));
}

console.log("\n12) Pedido de los dueños (12/2026): OC confirmada en un paso, modificar venta, repetir y vender sin stock");
{
  const m = crearMotorMemoria(crearSeed(new Date()));
  m.login("usr_felipe");
  const dep = "dep_central";
  const disp = (pid: string) => posicionesDe(m.db).get(pid)?.porDeposito[dep]?.disponible ?? 0;
  // OC: se confirma sin "enviarla" (antes quedaba trabada en borrador).
  const prodOC = m.db.productos.find((p) => p.activo)!;
  const datosOC = { proveedorId: "prov_01", circuito: 1 as const, origen: "NUEVA" as const, depositoDestinoId: dep, sucursalId: "suc_central", fechaEmision: hoy, fechaEntregaEstimada: hoy, items: [{ id: "i1", productoId: prodOC.id, cantidadPedida: 10, cantidadRecibida: 0, costoUnitario: 100, descuentoPct: 0 }] };
  const ocId = paso("OC nueva confirmada en un paso", m.confirmarOC(datosOC));
  check("OC confirmada (en tránsito)", m.db.ordenesCompra.find((o) => o.id === ocId)?.estado === "CONFIRMADA");
  const borr = paso("OC en borrador", m.guardarOC(datosOC));
  paso("Borrador confirmado sin enviar", m.cambiarEstadoOC(borr, "CONFIRMADA"));
  paso("Confirmada sin recibir vuelve a borrador para editar", m.cambiarEstadoOC(borr, "BORRADOR"));
  paso("Se edita y se confirma de nuevo", m.confirmarOC({ ...datosOC, items: [{ ...datosOC.items[0], cantidadPedida: 12 }] }, borr));
  check("Quedó con la cantidad nueva", m.db.ordenesCompra.find((o) => o.id === borr)?.items[0].cantidadPedida === 12);
  m.login("usr_martin");
  paso("Depósito no puede confirmar OC", m.confirmarOC(datosOC), "PERMISO");
  m.login("usr_felipe");

  // Venta facturada y cobrada: se le agrega una línea → factura complementaria por lo agregado.
  const [pa, pb] = m.db.productos.filter((p) => p.activo && disp(p.id) >= 5);
  const venta = { clienteId: "cli_bencen", sucursalId: "suc_central", depositoId: dep, fecha: hoy, circuito: 1 as const, origen: "NUEVA" as const, formaPago: "CONTADO" as const, items: [{ productoId: pa.id, obraId: "obra_bencen_1", cantidad: 2, precioUnitario: 1000 }], descuentoPct: 0, pendienteEntrega: false, modalidadEntrega: "RETIRA" as const };
  const v = paso("Venta F1 entregada, facturada y cobrada", m.crearVenta(venta, undefined, { retiraAhora: true, facturar: true, cobro: { medios: [{ medio: "EFECTIVO", importe: 2420 }] } }));
  const np0 = m.db.notasPedido.find((n) => n.id === v.npId)!;
  const linea = np0.items[0];
  m.login("usr_lucas");
  const mod = paso("Vendedor agrega una línea", m.modificarVenta(np0.id, { items: [{ id: linea.id, productoId: pa.id, obraId: linea.obraId, cantidad: 2, precioUnitario: 1000 }, { productoId: pb.id, obraId: "obra_bencen_1", cantidad: 3, precioUnitario: 500 }] }));
  check("El vendedor factura lo que agrega", !!mod?.facturaId && !mod.porFacturar);
  m.login("usr_felipe");
  const np1 = m.db.notasPedido.find((n) => n.id === np0.id)!;
  check("Totales recalculados", np1.monto === 3500 && Math.abs(np1.total - 4235) < 0.01, `${np1.monto} / ${np1.total}`);
  check("La línea nueva queda pendiente de entrega", np1.pendienteEntrega && np1.estado === "ENTREGADA_PARCIAL");
  check("Costo snapshot de la línea vieja intacto", np1.items[0].costoUnitarioSnapshot === linea.costoUnitarioSnapshot);
  const comp = m.db.comprobantes.find((c) => c.id === mod?.facturaId);
  check("Factura complementaria solo por lo agregado", !!comp && Math.abs(comp.total - 1815) < 0.01 && comp.items?.length === 1 && comp.items[0].productoId === pb.id, `${comp?.total}`);
  rechaza("No se factura dos veces", m.facturarNotaPedido(np0.id));
  check("Total facturado = total de la venta", Math.abs(m.db.comprobantes.filter((c) => c.notaPedidoId === np0.id && c.tipo === "FACTURA" && c.estado !== "ANULADO").reduce((a, c) => a + c.total, 0) - np1.total) < 0.02);
  // Con permiso de facturar se emite en el mismo paso.
  const mod2 = paso("Subir cantidad de la línea nueva factura la diferencia", m.modificarVenta(np0.id, { items: m.db.notasPedido.find((n) => n.id === np0.id)!.items.map((i) => ({ id: i.id, productoId: i.productoId, obraId: i.obraId, cantidad: i.productoId === pb.id ? 4 : i.cantidad, precioUnitario: i.precioUnitario })) }));
  check("Factura por 1 unidad más", !!mod2?.facturaId && Math.abs((m.db.comprobantes.find((c) => c.id === mod2.facturaId)?.total ?? 0) - 605) < 0.01);
  const np2 = m.db.notasPedido.find((n) => n.id === np0.id)!;
  const itemsDe = (f: (i: (typeof np2.items)[number]) => Partial<{ cantidad: number; precioUnitario: number }>) => np2.items.map((i) => ({ id: i.id, productoId: i.productoId, obraId: i.obraId, cantidad: i.cantidad, precioUnitario: i.precioUnitario, ...f(i) }));
  rechaza("No se cambia el precio de lo facturado", m.modificarVenta(np0.id, { items: itemsDe((i) => (i.productoId === pb.id ? { precioUnitario: 1 } : {})) }));
  // Lo agregado sin stock queda pendiente; con stock se puede llevar en el momento.
  const sinStock = m.db.productos.find((p) => p.activo && disp(p.id) <= 0 && p.id !== pa.id && p.id !== pb.id) ?? m.db.productos.find((p) => p.activo && p.id !== pa.id && p.id !== pb.id)!;
  const cant = Math.max(1, disp(sinStock.id) + 5);
  const mod3 = paso("Agregar algo sin stock y entregar ahora", m.modificarVenta(np0.id, { items: [...itemsDe(() => ({})), { productoId: sinStock.id, obraId: "obra_bencen_1", cantidad: cant, precioUnitario: 10 }] }, { entregarAhora: true }));
  check("Avisa sin stock y no lo entrega", (mod3?.sinStock?.length ?? 0) === 1 && m.db.notasPedido.find((n) => n.id === np0.id)!.items.find((i) => i.productoId === sinStock.id)?.entregados === 0);
  // Bajar lo entregado (o quitar una línea entregada) registra la devolución sola (reunión 12/2026).
  const itemsAhora = (f: (i: (typeof np2.items)[number]) => Partial<{ cantidad: number }> | null) =>
    m.db.notasPedido.find((n) => n.id === np0.id)!.items.flatMap((i) => { const x = f(i); return x === null ? [] : [{ id: i.id, productoId: i.productoId, obraId: i.obraId, cantidad: i.cantidad - (i.devueltos ?? 0), precioUnitario: i.precioUnitario, ...x }]; });
  const devs0 = m.db.devoluciones.length;
  paso("Bajar lo entregado devuelve la diferencia", m.modificarVenta(np0.id, { items: itemsAhora((i) => (i.productoId === pa.id ? { cantidad: 1 } : {})) }));
  check("Queda una devolución de 1 unidad", m.db.devoluciones.length === devs0 + 1 && (m.db.notasPedido.find((n) => n.id === np0.id)!.items.find((i) => i.productoId === pa.id)?.devueltos ?? 0) === 1);
  paso("Quitar la línea entregada devuelve el resto", m.modificarVenta(np0.id, { items: itemsAhora((i) => (i.productoId === pa.id ? null : {})) }));
  check("Lo entregado de esa línea vuelve entero", (() => { const it = m.db.notasPedido.find((n) => n.id === np0.id)!.items.find((i) => i.productoId === pa.id); return !it || it.entregados - (it.devueltos ?? 0) <= 0; })());
  // Anular la venta modificada anula todas sus facturas.
  paso("Anular la venta modificada", m.anularVenta(np0.id, "Prueba"));
  check("Todas sus facturas anuladas", m.db.comprobantes.filter((c) => c.notaPedidoId === np0.id && c.tipo === "FACTURA").every((c) => c.estado === "ANULADO"));
  rechaza("Una venta anulada no se modifica", m.modificarVenta(np0.id, { items: itemsDe(() => ({})) }));

  // Venta sin facturar: se puede cambiar precio, bajar y quitar lo no entregado.
  const v2 = paso("Venta pendiente sin facturar", m.crearVenta({ ...venta, pendienteEntrega: true, formaPago: "CUENTA_CORRIENTE", items: [{ productoId: pa.id, obraId: "obra_bencen_1", cantidad: 2, precioUnitario: 1000 }, { productoId: pb.id, obraId: "obra_bencen_1", cantidad: 2, precioUnitario: 1000 }] }, undefined, {}));
  const n2 = m.db.notasPedido.find((n) => n.id === v2.npId)!;
  paso("Quitar una línea y cambiar precio", m.modificarVenta(n2.id, { items: [{ id: n2.items[0].id, productoId: pa.id, obraId: "obra_bencen_1", cantidad: 1, precioUnitario: 900 }] }));
  const n3 = m.db.notasPedido.find((n) => n.id === v2.npId)!;
  check("Queda una línea con el precio nuevo", n3.items.length === 1 && n3.items[0].precioUnitario === 900 && n3.monto === 900);
  const f2 = paso("Se factura completa", m.facturarNotaPedido(n2.id));
  check("Factura por el total de la venta", Math.abs((m.db.comprobantes.find((c) => c.id === f2?.id)?.total ?? 0) - n3.total) < 0.01);
  const integ = verificarIntegridad(m.db).chequeos;
  check("Integridad sin errores", integ.every((c) => c.ok), integ.filter((c) => !c.ok).map((c) => `${c.nombre}: ${c.errores.slice(0, 2).join("; ")}`).join(" | "));
}

console.log("\n13) Reunión de los dueños (07/12/2026): multiempresa, bancos y caja chica en dólares");
{
  const m = crearMotorMemoria(crearSeed(new Date()));
  m.login("usr_felipe");
  const sc = paso("Nueva razón social", m.guardarRazonSocial({ nombre: "Prueba S.A.", cuit: generarCUIT("30", 70111222), condicionIVA: "RI", activa: true }));
  rechaza("CUIT inválido", m.guardarRazonSocial({ nombre: "Otra", cuit: "30-11111111-1", activa: true }));
  const bco = paso("Nuevo banco", m.guardarBanco({ nombre: "Banco Prueba", saldoInicial: 0, activo: true }));
  const cli = m.db.clientes.find((c) => c.activo && c.condicionIVA === "RI")!.id;
  const prod = m.db.productos.find((p) => p.activo && p.unidad === "UN")!.id;
  const v = paso("Venta de la razón social nueva, cobrada por transferencia a un banco", m.crearVenta({ clienteId: cli, sucursalId: "suc_central", depositoId: "dep_central", fecha: hoy, circuito: 2, origen: "NUEVA", formaPago: "CONTADO", items: [{ productoId: prod, cantidad: 1, precioUnitario: 1000 }], descuentoPct: 0, pendienteEntrega: false, modalidadEntrega: "RETIRA", razonSocialId: sc }, { forzarSinDisponible: true, excepcionCredito: true }, { retiraAhora: true, facturar: true, cobro: { medios: [{ medio: "TRANSFERENCIA", importe: 1000, bancoId: bco }] } }));
  const fac = m.db.comprobantes.find((c) => c.id === v.facturaId);
  const rc = m.db.cobranzas.find((c) => c.id === v.reciboId);
  check("La factura y el recibo son de la razón social de la venta", fac?.razonSocialId === sc && rc?.razonSocialId === sc);
  check("El medio queda con su banco y la razón social", rc?.medios[0].bancoId === bco && rc?.medios[0].razonSocialId === sc);
  rechaza("Una razón social con documentos no se elimina", m.eliminarRazonSocial(sc));
  rechaza("Un banco con movimientos no se elimina", m.eliminarBanco(bco));
  paso("Darla de baja sí", m.guardarRazonSocial({ nombre: "Prueba S.A.", activa: false }, sc));
  rechaza("Una razón social de baja no se elige", m.crearVenta({ clienteId: cli, sucursalId: "suc_central", depositoId: "dep_central", fecha: hoy, circuito: 2, origen: "NUEVA", formaPago: "CONTADO", items: [{ productoId: prod, cantidad: 1, precioUnitario: 1000 }], descuentoPct: 0, pendienteEntrega: false, modalidadEntrega: "RETIRA", razonSocialId: sc }, { forzarSinDisponible: true, excepcionCredito: true }, { retiraAhora: true }));
  // Caja chica en dólares: 300 US$ × 1.660 cancelan $ 498.000 y los dólares van a la caja en dólares.
  const cajaUsd = paso("Caja chica en dólares", m.guardarCaja({ nombre: "Caja USD", moneda: "USD", activa: true }));
  const v2 = paso("Venta de $ 498.000 en cuenta corriente", m.crearVenta({ clienteId: cli, sucursalId: "suc_central", depositoId: "dep_central", fecha: hoy, circuito: 2, origen: "NUEVA", formaPago: "CUENTA_CORRIENTE", items: [{ productoId: prod, cantidad: 1, precioUnitario: 498_000 }], descuentoPct: 0, pendienteEntrega: false, modalidadEntrega: "RETIRA" }, { forzarSinDisponible: true, excepcionCredito: true }, { retiraAhora: true, facturar: true }));
  paso("Cobra US$ 300 a $ 1.660", m.registrarCobranza({ clienteId: cli, circuito: 2, fecha: hoy, medios: [{ medio: "EFECTIVO", importe: 0, moneda: "USD", importeME: 300, tipoCambio: 1660, cajaId: cajaUsd }], imputaciones: [{ comprobanteId: v2.facturaId!, importe: 498_000 }] }));
  check("La factura en pesos queda cancelada", m.db.comprobantes.find((c) => c.id === v2.facturaId)?.saldoPendiente === 0);
  const movUsd = m.db.movimientosCaja.filter((x) => x.cajaId === cajaUsd);
  check("Entran US$ 300 a la caja en dólares con su tipo de cambio", saldoCaja(cajaUsd, "USD", m.db.movimientosCaja) === 300 && movUsd[0]?.tipoCambio === 1660 && saldoCaja(cajaUsd, "ARS", m.db.movimientosCaja) === 0);
  rechaza("Pesos a una caja en dólares no", m.registrarCobranza({ clienteId: cli, circuito: 2, fecha: hoy, medios: [{ medio: "EFECTIVO", importe: 1000, cajaId: cajaUsd }], imputaciones: [] }));
  // Tesorería: el banco suma el cobro por transferencia; impuestos, depósitos de caja, cheques y conciliación.
  const banco = () => m.db.bancos.find((b) => b.id === bco)!;
  const movs = () => movimientosDeBanco(m.db, bco);
  check("El banco suma el cobro por transferencia", saldoBanco(banco(), movs()) === 1000);
  paso("Impuesto al cheque cargado a mano", m.registrarMovimientoBanco({ bancoId: bco, fecha: hoy, tipo: "EGRESO", importe: 6, concepto: "Ley 25413", categoria: "Impuesto a los débitos y créditos" }));
  check("Baja el saldo del banco", saldoBanco(banco(), movs()) === 994);
  const caja = m.db.cajas.find((c) => c.activa && c.moneda !== "USD")!.id;
  paso("Entra efectivo a la caja", m.registrarMovimientoCaja({ cajaId: caja, fecha: hoy, tipo: "INGRESO", moneda: "ARS", importe: 5000, concepto: "Aporte" }));
  const cajaAntes = saldoCaja(caja, "ARS", m.db.movimientosCaja);
  const dep = paso("Depósito de caja en el banco", m.transferenciaTesoreria({ tipo: "DEPOSITO", fecha: hoy, importe: 2000, destinoBancoId: bco, cajaId: caja }));
  check("Sale de la caja y entra al banco", saldoCaja(caja, "ARS", m.db.movimientosCaja) === cajaAntes - 2000 && saldoBanco(banco(), movs()) === 2994);
  rechaza("No se deposita más de lo que hay en la caja", m.transferenciaTesoreria({ tipo: "DEPOSITO", fecha: hoy, importe: 1e9, destinoBancoId: bco, cajaId: caja }));
  rechaza("El banco no mueve pesos con una caja en dólares", m.transferenciaTesoreria({ tipo: "EXTRACCION", fecha: hoy, importe: 10, origenBancoId: bco, cajaId: cajaUsd }));
  const movDep = m.db.movimientosBanco.find((x) => x.grupoId === dep)!;
  paso("Anular el depósito", m.anularMovimientoBanco(movDep.id, "Error"));
  check("Se anulan las dos patas", saldoCaja(caja, "ARS", m.db.movimientosCaja) === cajaAntes && saldoBanco(banco(), movs()) === 994);
  const ch = m.db.cheques.find((c) => c.estado === "EN_CARTERA");
  if (ch) {
    paso("Cheque de terceros depositado en el banco", m.cambiarEstadoCheque(ch.id, "DEPOSITADO", bco));
    check("Entra al banco", saldoBanco(banco(), movimientosDeBanco(m.db, bco, "2099-01-01")) === r2(994 + ch.importe));
    paso("Y después rechazado", m.cambiarEstadoCheque(ch.id, "RECHAZADO"));
    check("Sale del banco", saldoBanco(banco(), movs()) === 994);
  }
  const conc = paso("Conciliar extracto", m.registrarConciliacion({ bancoId: bco, archivoNombre: "extracto.csv", lineas: [{ fecha: hoy, descripcion: "TRANSF RECIBIDA", importe: 1000 }, { fecha: hoy, descripcion: "IMP LEY 25413", importe: -6 }, { fecha: hoy, descripcion: "COMISION MANTENIMIENTO", importe: -3500 }], registrar: [{ indice: 2 }] }));
  check("Coinciden 2 y queda 1 solo del banco", conc.coinciden === 2 && conc.soloBanco === 1 && conc.registrados === 1);
  check("La comisión registrada baja el saldo", saldoBanco(banco(), movs()) === -2506 && m.db.conciliaciones.length === 1);
  const res = verificarIntegridad(m.db);
  check("Integridad", res.ok, res.chequeos.filter((c) => !c.ok).map((c) => c.errores[0]).join(" | "));
}

console.log("\n14) Sucursales: depósito de enfrente, stock e ingresos / egresos por sucursal");
{
  const m = crearMotorMemoria(crearSeed(new Date()));
  m.login("usr_felipe");
  const suc = m.db.sucursales.find((s) => s.id === "suc_central")!;
  const dep = paso("Depósito nuevo en la sucursal (el de enfrente)", m.guardarDeposito({ sucursalId: suc.id, nombre: "Galpón enfrente", direccion: "Frente a Casa Central", posiciones: ["Playa"] }));
  rechaza("No se repite el nombre", m.guardarDeposito({ sucursalId: suc.id, nombre: "galpón enfrente", direccion: "", posiciones: [] }));
  const prod = m.db.stock.find((s) => s.depositoId === suc.depositoId && s.cantidadFisica >= 10)!.productoId;
  const antes = stockSucursal(m.db, [suc.depositoId, dep]).find((x) => x.producto.id === prod)!.total;
  const t = paso("Se llevan 6 al galpón de enfrente", m.crearTransferencia({ depositoOrigenId: suc.depositoId, depositoDestinoId: dep, items: [{ productoId: prod, cantidad: 6 }] }));
  paso("Despacho", m.despacharTransferencia(t.id));
  paso("Recepción", m.recibirTransferencia(t.id));
  const st = stockSucursal(m.db, [suc.depositoId, dep]).find((x) => x.producto.id === prod)!;
  check("El stock de la sucursal queda igual y el galpón tiene 6", st.total === antes && st.porDeposito[dep] === 6);
  const movs = movimientosMercaderia(m.db, [dep]);
  check("El galpón muestra la transferencia recibida", movs.some((x) => x.tipo === "TRANSFERENCIA_ENTRADA" && x.cantidad === 6));
  const r = resumenSucursal(m.db, suc, "2000-01-01", "2100-01-01");
  check("Resumen de la sucursal con dos depósitos y ventas", r.depositos === 2 && r.cantidadVentas > 0 && r.facturado > 0);
}

console.log("\n15) Préstamos, calendario de vencimientos, posición financiera, cheques rechazados y alta / baja de sucursales");
{
  const m = crearMotorMemoria(crearSeed(new Date()));
  m.login("usr_felipe");
  const base = new Date();
  const dia = (d: number) => new Date(base.getFullYear(), base.getMonth(), base.getDate() + d, 12).toISOString();
  const rnf = paso("Razón social RNF", m.guardarRazonSocial({ nombre: "Aceros RNF", activa: true }));
  const bco = paso("Banco con titular", m.guardarBanco({ nombre: "BAPRO", saldoInicial: 100_000, saldoInicialFecha: dia(-60), razonSocialId: rnf, activo: true }));
  const banco = () => m.db.bancos.find((b) => b.id === bco)!;
  const saldo = (hasta = dia(0)) => saldoBanco(banco(), movimientosDeBanco(m.db, bco, hasta), hasta);
  check("El banco queda con su titular", banco().razonSocialId === rnf);

  // Préstamo de 60.000 en 3 cuotas: la primera venció hace 5 días, las otras dos vienen.
  rechaza("Sin capital no", m.guardarPrestamo({ bancoId: bco, descripcion: "X", capital: 0, tasaNominalAnual: 50, sistema: "FRANCES", cantidadCuotas: 3, fechaOtorgamiento: dia(-40), fechaPrimeraCuota: dia(-5), acreditar: true }));
  const pre = paso("Préstamo 60K BAPRO, 3 cuotas, TNA 60 %", m.guardarPrestamo({ bancoId: bco, razonSocialId: rnf, descripcion: "Préstamo 60K BAPRO", capital: 60_000, tasaNominalAnual: 60, sistema: "FRANCES", cantidadCuotas: 3, fechaOtorgamiento: dia(-40), fechaPrimeraCuota: dia(-5), acreditar: true }));
  const p = () => m.db.prestamos.find((x) => x.id === pre)!;
  const cap = r2(p().cuotas.reduce((a, c) => a + c.capital, 0));
  check("El cuadro devuelve exacto el capital, con cuota fija", cap === 60_000 && Math.abs(p().cuotas[0].importe - p().cuotas[1].importe) < 0.02, `capital ${cap}`);
  check("Primera cuota francesa: interés = 60.000 × 5 %", p().cuotas[0].interes === 3000);
  const c1 = p().cuotas[0].importe;
  check("Entra la acreditación y sale la primera cuota (ya vencida)", saldo() === r2(100_000 + 60_000 - c1));
  const cal = calendarioVencimientos(m.db, dia(0));
  check("Las 3 cuotas están en el calendario; la primera pagada", cal.filter((i) => i.tipo === "CUOTA_PRESTAMO").length === 3 && cal.find((i) => i.clave === `PR:${pre}:1`)?.estado === "PAGADO");
  check("Al banco solo bajan las cuotas vencidas; las que vienen están en el calendario", movimientosDeBanco(m.db, bco, dia(0)).filter((x) => x.origen === "PRESTAMO" && x.signo === -1).length === 1 && movimientosDeBanco(m.db, bco, dia(100)).filter((x) => x.origen === "PRESTAMO" && x.signo === -1).length === 3);
  check("Estado del préstamo: 1 pagada, 2 restantes", estadoPrestamo(p(), dia(0)).pagadas === 1 && estadoPrestamo(p(), dia(0)).restantes === 2);
  rechaza("No se cambia una cuota que ya debitó el banco", m.guardarPrestamo({ bancoId: bco, descripcion: "Préstamo 60K BAPRO", capital: 60_000, tasaNominalAnual: 60, sistema: "FRANCES", cantidadCuotas: 3, fechaOtorgamiento: dia(-40), fechaPrimeraCuota: dia(-5), cuotas: p().cuotas.map((c, i) => (i === 0 ? { ...c, importe: c.importe + 100 } : c)), acreditar: true }, pre));
  paso("Corregir el importe de la cuota 3 (IVA sobre intereses)", m.guardarPrestamo({ bancoId: bco, descripcion: "Préstamo 60K BAPRO", capital: 60_000, tasaNominalAnual: 60, sistema: "FRANCES", cantidadCuotas: 3, fechaOtorgamiento: dia(-40), fechaPrimeraCuota: dia(-5), cuotas: p().cuotas.map((c, i) => (i === 2 ? { ...c, importe: r2(c.importe + 210) } : c)), acreditar: true }, pre));
  check("La cuota 3 queda con el importe corregido", p().cuotas[2].importe === r2(p().cuotas[2].capital + p().cuotas[2].interes + 210));
  rechaza("La acreditación del préstamo no se anula desde el banco", m.anularMovimientoBanco(p().acreditacionId!));

  // Pagos programados: alquiler mensual (3 meses) y cargas sociales en efectivo.
  const alq = paso("Alquiler todos los meses (3 veces) por BAPRO", m.guardarVencimiento({ fecha: dia(2), concepto: "Alquiler depósito", categoria: "Alquiler", importe: 20_000, medio: "BANCO", bancoId: bco, repetir: { cada: "MENSUAL", veces: 3 } }));
  check("Se crean 3 vencimientos de la misma serie", m.db.vencimientos.filter((v) => v.serieId && v.serieId === m.db.vencimientos.find((x) => x.id === alq)!.serieId).length === 3);
  rechaza("Sin banco no se programa un débito", m.guardarVencimiento({ fecha: dia(1), concepto: "X", categoria: "Otros", importe: 10, medio: "BANCO" }));
  const proy = proyeccionBancos(m.db, dia(7), dia(0)).find((x) => x.banco.id === bco)!;
  const cuota2 = p().cuotas[1];
  const esperado = r2(saldo() - 20_000 - (cuota2.vencimiento <= dia(7) ? cuota2.importe : 0));
  check("La proyección de 7 días descuenta el alquiler", proy.saldoFinal === esperado, `${proy.saldoFinal} vs ${esperado}`);
  const antes = saldo(dia(3));
  paso("Pagar el alquiler (hoy, adelantado)", m.pagarVencimiento(alq, { fecha: dia(0), importe: 20_000 }));
  rechaza("No se marca pagado con fecha futura", m.pagarVencimiento(alq, { fecha: dia(2), importe: 20_000 }));
  check("Sale del banco y queda pagado", saldo(dia(3)) === r2(antes - 20_000) && m.db.vencimientos.find((v) => v.id === alq)?.estado === "PAGADO");
  rechaza("No se paga dos veces", m.pagarVencimiento(alq, { fecha: dia(2), importe: 20_000 }));
  rechaza("El movimiento del pago no se anula desde el banco", m.anularMovimientoBanco(m.db.vencimientos.find((v) => v.id === alq)!.movimientoBancoId!));
  paso("Anular el pago", m.anularPagoVencimiento(alq));
  check("Vuelve a pendiente y el banco a como estaba", saldo(dia(3)) === antes && m.db.vencimientos.find((v) => v.id === alq)?.estado === "PENDIENTE");
  const eliminados = paso("Eliminar el alquiler y los siguientes de la serie", m.eliminarVencimiento(alq, true));
  check("Se eliminan los 3", eliminados === 3);
  const caja = m.db.cajas.find((c) => c.activa && c.moneda !== "USD")!.id;
  paso("Entra efectivo a la caja", m.registrarMovimientoCaja({ cajaId: caja, fecha: dia(0), tipo: "INGRESO", moneda: "ARS", importe: 50_000, concepto: "Aporte" }));
  const efe = paso("Cargas sociales en efectivo", m.guardarVencimiento({ fecha: dia(-1), concepto: "Cargas sociales noviembre", categoria: "Cargas sociales", importe: 15_000, medio: "EFECTIVO", cajaId: caja }));
  check("Vencido sin pagar figura como vencido", calendarioVencimientos(m.db, dia(0)).find((i) => i.vencimientoId === efe)?.estado === "VENCIDO");
  const cajaAntes = saldoCaja(caja, "ARS", m.db.movimientosCaja);
  rechaza("No se paga más efectivo del que hay", m.pagarVencimiento(efe, { fecha: dia(0), importe: 1e9, cajaId: caja }));
  paso("Pagarlo de la caja", m.pagarVencimiento(efe, { fecha: dia(0), importe: 15_000, cajaId: caja }));
  check("Sale de la caja", saldoCaja(caja, "ARS", m.db.movimientosCaja) === cajaAntes - 15_000);
  check("Y aparece en los movimientos de fondos (efectivo)", movimientosDeFondos(m.db, dia(1)).some((x) => x.cuenta === "EFECTIVO" && x.signo === -1 && x.importe === 15_000));

  // Cheque rechazado: nota de débito al cliente y pendiente de cobrar.
  const cli = m.db.clientes.find((c) => c.activo && c.condicionIVA === "RI")!;
  const saldoCli = saldoCliente(cli.id, m.db.comprobantes);
  const rc = paso("Cobro con un cheque", m.registrarCobranza({ clienteId: cli.id, circuito: 2, fecha: dia(0), medios: [{ medio: "CHEQUE", importe: 8_000, banco: "Galicia", numeroCheque: "331", fechaCobro: dia(10) }], imputaciones: [] }));
  const ch = m.db.cheques.find((c) => c.cobranzaId === rc.cobranzaId)!;
  paso("Depositado en BAPRO", m.cambiarEstadoCheque(ch.id, "DEPOSITADO", bco));
  paso("Rechazado", m.cambiarEstadoCheque(ch.id, "RECHAZADO"));
  const chR = m.db.cheques.find((c) => c.id === ch.id)!;
  const nd = m.db.comprobantes.find((c) => c.id === chR.notaDebitoId);
  check("Se carga una nota de débito al cliente por el importe", nd?.tipo === "NOTA_DEBITO" && nd.total === 8_000 && nd.clienteId === cli.id && nd.numero.startsWith("ND2"));
  check("La deuda vuelve a la cuenta del cliente", r2(saldoCliente(cli.id, m.db.comprobantes) - saldoCli) === 0, "el cheque a cuenta queda compensado por la ND");
  const pos = posicionFinanciera(m.db, dia(0));
  check("Figura en rechazados pendientes de cobrar", pos.rechazados.lista.some((r) => r.cheque.id === ch.id && r.pendiente === 8_000));
  check("La posición agrupa el banco en su empresa", pos.empresas.some((g) => g.razonSocial?.id === rnf && g.bancos.some((b) => b.banco.id === bco)));
  check("Y muestra el préstamo vigente", pos.prestamos.some((x) => x.prestamo.id === pre));
  paso("Cobrar la nota de débito", m.registrarCobranza({ clienteId: cli.id, circuito: 2, fecha: dia(0), medios: [{ medio: "EFECTIVO", importe: 8_000, cajaId: caja }], imputaciones: [{ comprobanteId: nd!.id, importe: 8_000 }] }));
  check("Ya no figura como pendiente", !posicionFinanciera(m.db, dia(0)).rechazados.lista.some((r) => r.cheque.id === ch.id));
  rechaza("Con la ND cobrada el cheque no vuelve a la cartera", m.cambiarEstadoCheque(ch.id, "EN_CARTERA"));

  // Precancelación y anulación del préstamo.
  const antesPre = saldo(dia(100));
  paso("Precancelar el préstamo hoy", m.precancelarPrestamo(pre, { fecha: dia(0), importe: 40_000 }));
  check("Las cuotas que venían ya no se debitan y sale la precancelación", estadoPrestamo(p(), dia(100)).estado === "CANCELADO" && r2(saldo(dia(100)) - antesPre) === r2(-40_000 + p().cuotas.filter((c) => c.cancelada).reduce((a, c) => a + c.importe, 0)));
  paso("Anular el préstamo", m.anularPrestamo(pre, "Cargado de prueba"));
  check("El banco vuelve a su saldo inicial sin el préstamo", saldo(dia(100)) === r2(saldoBanco(banco(), movimientosDeBanco({ ...m.db, prestamos: [] }, bco, dia(100)), dia(100))));
  rechaza("Un banco con préstamos no se elimina", m.eliminarBanco(bco));

  // Sucursales: alta y baja desde el módulo.
  const suc = paso("Nueva sucursal", m.guardarSucursal({ nombre: "Sucursal Boca", direccion: "", telefono: "", puntoVenta: "9", puntoVentaRemito: "90", depositoNombre: "", depositoDireccion: "", posiciones: [] }));
  const depNuevo = m.db.sucursales.find((s) => s.id === suc)!.depositoId;
  check("Se crea con su depósito (el stock se crea con el primer movimiento)", m.db.depositos.some((d) => d.id === depNuevo));
  const extra = paso("Depósito adicional", m.guardarDeposito({ sucursalId: suc, nombre: "Galpón Boca", direccion: "", posiciones: [] }));
  rechaza("El depósito principal no se borra solo", m.eliminarDeposito(depNuevo));
  paso("Eliminar el depósito adicional sin uso", m.eliminarDeposito(extra));
  const prod = m.db.stock.find((s) => s.depositoId === "dep_central" && s.cantidadFisica >= 5)!.productoId;
  const t = paso("Transferencia a la sucursal nueva", m.crearTransferencia({ depositoOrigenId: "dep_central", depositoDestinoId: depNuevo, items: [{ productoId: prod, cantidad: 1 }] }));
  rechaza("Con documentos no se elimina", m.eliminarSucursal(suc));
  paso("Cancelar la transferencia", m.cancelarTransferencia(t.id));
  rechaza("Tampoco con la transferencia cancelada (queda en la historia)", m.eliminarSucursal(suc));
  const suc2 = paso("Otra sucursal sin uso", m.guardarSucursal({ nombre: "Prueba", direccion: "", telefono: "", puntoVenta: "8", puntoVentaRemito: "80", depositoNombre: "", depositoDireccion: "", posiciones: [] }));
  const dep2 = m.db.sucursales.find((s) => s.id === suc2)!.depositoId;
  paso("Eliminarla", m.eliminarSucursal(suc2));
  check("Se van la sucursal, su depósito y su stock", !m.db.sucursales.some((s) => s.id === suc2) && !m.db.depositos.some((d) => d.id === dep2) && !m.db.stock.some((s) => s.depositoId === dep2));
  rechaza("Casa Central (con ventas) no se elimina", m.eliminarSucursal("suc_central"));
  const res = verificarIntegridad(m.db);
  check("Integridad", res.ok, res.chequeos.filter((c) => !c.ok).map((c) => c.errores[0]).join(" | "));
}

console.log("\n16) Lista de pagos y lista de cobros: marcar pagado / cobrado con banco o efectivo (pesos y dólares)");
{
  const m = crearMotorMemoria(crearSeed(new Date()));
  m.login("usr_felipe");
  const base = new Date();
  const dia = (d: number) => new Date(base.getFullYear(), base.getMonth(), base.getDate() + d, 12).toISOString();
  const bco = paso("Banco Galicia", m.guardarBanco({ nombre: "Galicia lista", saldoInicial: 5_000_000, saldoInicialFecha: dia(-400), activo: true }));
  const banco = () => m.db.bancos.find((b) => b.id === bco)!;
  const saldo = () => saldoBanco(banco(), movimientosDeBanco(m.db, bco, dia(0)), dia(0));
  const caja = m.db.cajas.find((c) => c.activa && c.moneda !== "USD")!.id;
  const cajaUsd = m.db.cajas.find((c) => c.activa && c.moneda !== "ARS")!.id;
  paso("Fondear la caja en dólares", m.registrarMovimientoCaja({ cajaId: cajaUsd, fecha: dia(-1), tipo: "INGRESO", moneda: "USD", importe: 5_000, tipoCambio: 1000, concepto: "Aporte" }));
  const hoy = dia(0);

  // ── Cobros ──
  const lc = listaCobros(m.db, hoy);
  const facts = lc.pendientes.filter((x) => x.tipo === "FACTURA" && x.importe > 1_000);
  check("La lista de cobros trae facturas con saldo", facts.length >= 2);
  const f1 = facts[0];
  const cli = f1.clienteId;
  const deudaAntes = saldoCliente(cli, m.db.comprobantes);
  const s0 = saldo();
  rechaza("No se cobra con fecha futura", m.cobrarDesdeLista({ fecha: dia(2), destino: { tipo: "BANCO", bancoId: bco }, items: [{ tipo: "COMPROBANTE", id: f1.refId, importe: f1.importe }] }));
  rechaza("Ni más que el saldo", m.cobrarDesdeLista({ fecha: hoy, destino: { tipo: "BANCO", bancoId: bco }, items: [{ tipo: "COMPROBANTE", id: f1.refId, importe: f1.importe + 100 }] }));
  const com = 150;
  const r1 = paso("Cobrar la factura al banco con comisión", m.cobrarDesdeLista({ fecha: hoy, destino: { tipo: "BANCO", bancoId: bco }, items: [{ tipo: "COMPROBANTE", id: f1.refId, importe: f1.importe, comision: com }], referencia: "Transf 123" }));
  const rc = m.db.cobranzas.find((x) => x.numero === r1.documentos[0])!;
  check("Se crea un recibo imputado a la factura", !!rc && rc.imputaciones[0]?.comprobanteId === f1.refId && rc.total === f1.importe);
  check("La factura queda cancelada completa", m.db.comprobantes.find((c) => c.id === f1.refId)!.saldoPendiente < 0.01);
  check("Al banco entra lo cobrado menos la comisión", r2(saldo() - s0) === r2(f1.importe - com), `${r2(saldo() - s0)}`);
  check("La cuenta corriente del cliente baja lo cobrado", r2(deudaAntes - saldoCliente(cli, m.db.comprobantes)) === f1.importe);
  check("Pasa a «Cobrados» con su banco y la comisión", listaCobros(m.db, hoy).cobrados.some((x) => x.refId === rc.id && x.destinos.some((d) => d.bancoId === bco) && x.destinos.some((d) => d.cuenta.startsWith("Comisión"))));
  check("Y sale de pendientes", !listaCobros(m.db, hoy).pendientes.some((x) => x.refId === f1.refId));
  check("Movimientos de fondos lo muestra en el banco", movimientosDeFondos(m.db, hoy).some((x) => x.cuenta === bco && x.signo === 1 && x.importe === r2(f1.importe - com)));

  // Efectivo en dólares: lo que sobra queda a favor del cliente.
  const f2 = facts.find((x) => x.refId !== f1.refId)!;
  const usdAntes = saldoCaja(cajaUsd, "USD", m.db.movimientosCaja);
  const usd = Math.ceil(f2.importe / 1000) + 1;
  const r2c = paso("Cobrar otra en dólares (sobra)", m.cobrarDesdeLista({ fecha: hoy, destino: { tipo: "EFECTIVO", cajaId: cajaUsd, moneda: "USD", importeME: usd, tipoCambio: 1000 }, items: [{ tipo: "COMPROBANTE", id: f2.refId, importe: f2.importe }] }));
  check("Entran los dólares a la caja", r2(saldoCaja(cajaUsd, "USD", m.db.movimientosCaja) - usdAntes) === usd);
  check("La factura se cancela y el sobrante queda a favor", m.db.comprobantes.find((c) => c.id === f2.refId)!.saldoPendiente < 0.01 && (m.db.cobranzas.find((x) => x.numero === r2c.documentos[0])!.saldoAFavor ?? 0) > 0);
  rechaza("Dólares de dos clientes distintos en una sola vez", (() => {
    const otros = listaCobros(m.db, hoy).pendientes.filter((x) => x.tipo === "FACTURA");
    const a = otros[0];
    const b = otros.find((x) => x.clienteId !== a.clienteId)!;
    return m.cobrarDesdeLista({ fecha: hoy, destino: { tipo: "EFECTIVO", cajaId: cajaUsd, moneda: "USD", importeME: 10, tipoCambio: 1000 }, items: [{ tipo: "COMPROBANTE", id: a.refId, importe: a.importe }, { tipo: "COMPROBANTE", id: b.refId, importe: b.importe }] });
  })());

  // Deshacer: anular el recibo devuelve todo.
  paso("Deshacer el cobro con comisión (anular el recibo)", m.anularCobranza(rc.id, "Marcado por error"));
  check("La factura vuelve a pendiente y el banco a como estaba", m.db.comprobantes.find((c) => c.id === f1.refId)!.saldoPendiente === f1.importe && saldo() === s0);

  // Cheque en cartera → depositar desde la lista.
  const rcCh = paso("Recibo con cheque", m.registrarCobranza({ clienteId: cli, circuito: 1, fecha: dia(-2), medios: [{ medio: "CHEQUE", importe: 70_000, banco: "Macro", numeroCheque: "777", fechaCobro: dia(-1) }], imputaciones: [] }));
  const ch = m.db.cheques.find((c) => c.cobranzaId === rcCh.cobranzaId)!;
  check("El cheque figura para depositar", listaCobros(m.db, hoy).pendientes.some((x) => x.refId === ch.id && x.tipo === "CHEQUE"));
  rechaza("Un cheque no se cobra en efectivo desde la lista", m.cobrarDesdeLista({ fecha: hoy, destino: { tipo: "EFECTIVO", cajaId: caja, moneda: "ARS" }, items: [{ tipo: "CHEQUE", id: ch.id, importe: 70_000 }] }));
  const s1 = saldo();
  paso("Depositarlo en el banco", m.cobrarDesdeLista({ fecha: hoy, destino: { tipo: "BANCO", bancoId: bco }, items: [{ tipo: "CHEQUE", id: ch.id, importe: 70_000 }] }));
  check("Entra al banco y queda depositado", r2(saldo() - s1) === 70_000 && m.db.cheques.find((c) => c.id === ch.id)!.estado === "DEPOSITADO");
  check("Figura en «Cobrados» como depósito", listaCobros(m.db, hoy).cobrados.some((x) => x.tipo === "DEPOSITO_CHEQUE" && x.refId === ch.id));
  paso("Deshacer el depósito", m.cambiarEstadoCheque(ch.id, "EN_CARTERA"));
  check("Vuelve a la cartera y sale del banco", saldo() === s1 && m.db.cheques.find((c) => c.id === ch.id)!.estado === "EN_CARTERA");

  // ── Pagos ──
  const lp = listaPagos(m.db, hoy);
  const fp = lp.pendientes.filter((x) => x.tipo === "FACTURA_PROVEEDOR" && x.importe > 1_000);
  check("La lista de pagos trae facturas de proveedores", fp.length >= 1);
  const venc = paso("Pago programado: alquiler", m.guardarVencimiento({ fecha: dia(3), concepto: "Alquiler galpón", categoria: "Alquiler", importe: 200_000, medio: "BANCO", bancoId: bco }));
  const vId = Array.isArray(venc) ? venc[0] : (venc as unknown as string);
  const vPend = listaPagos(m.db, hoy).pendientes.find((x) => x.tipo === "PROGRAMADO" && x.concepto === "Alquiler galpón")!;
  check("El pago programado está en la lista con su banco", !!vPend && vPend.bancoId === bco);
  const p1 = fp[0];
  const deudaProv = m.db.comprobantes.find((c) => c.id === p1.refId)!.saldoPendiente;
  const s2 = saldo();
  const parcial = r2(Math.min(p1.importe, 1_000));
  const rp = paso("Pagar parte de una factura y el alquiler desde el banco", m.pagarDesdeLista({ fecha: hoy, destino: { tipo: "BANCO", bancoId: bco }, items: [{ tipo: "FACTURA_PROVEEDOR", id: p1.refId, importe: parcial }, { tipo: "PROGRAMADO", id: vPend.refId, importe: 200_000 }] }));
  check("Sale del banco la suma de los dos", r2(s2 - saldo()) === r2(parcial + 200_000), `${r2(s2 - saldo())}`);
  check("La factura baja el saldo pagado (queda el resto pendiente)", r2(deudaProv - m.db.comprobantes.find((c) => c.id === p1.refId)!.saldoPendiente) === parcial);
  check("Se crea la orden de pago", m.db.pagosProveedores.some((o) => o.numero === rp.documentos[0] && o.imputaciones[0]?.comprobanteId === p1.refId));
  check("El alquiler queda pagado", m.db.vencimientos.find((v) => v.id === vPend.refId)!.estado === "PAGADO");
  void vId;
  rechaza("No se paga dos veces el mismo vencimiento", m.pagarDesdeLista({ fecha: hoy, destino: { tipo: "BANCO", bancoId: bco }, items: [{ tipo: "PROGRAMADO", id: vPend.refId, importe: 200_000 }] }));
  rechaza("En efectivo no se paga más de lo que hay en la caja", m.pagarDesdeLista({ fecha: hoy, destino: { tipo: "EFECTIVO", cajaId: caja, moneda: "ARS" }, items: [{ tipo: "FACTURA_PROVEEDOR", id: p1.refId, importe: r2(saldoCaja(caja, "ARS", m.db.movimientosCaja) + 1) }] }));
  // Pagar en dólares el resto de una factura.
  const resto = m.db.comprobantes.find((c) => c.id === p1.refId)!.saldoPendiente;
  const dolares = Math.min(1_000, Math.floor(resto / 1000));
  if (dolares >= 1 && dolares <= 5000) {
    const usdA = saldoCaja(cajaUsd, "USD", m.db.movimientosCaja);
    paso("Pagar en dólares", m.pagarDesdeLista({ fecha: hoy, destino: { tipo: "EFECTIVO", cajaId: cajaUsd, moneda: "USD", importeME: dolares, tipoCambio: 1000 }, items: [{ tipo: "FACTURA_PROVEEDOR", id: p1.refId, importe: resto }] }));
    check("Salen los dólares y baja la deuda en pesos", r2(usdA - saldoCaja(cajaUsd, "USD", m.db.movimientosCaja)) === dolares && r2(resto - m.db.comprobantes.find((c) => c.id === p1.refId)!.saldoPendiente) === dolares * 1000);
  }
  rechaza("Dólares de más que la deuda no", m.pagarDesdeLista({ fecha: hoy, destino: { tipo: "EFECTIVO", cajaId: cajaUsd, moneda: "USD", importeME: 4_999, tipoCambio: 100_000 }, items: [{ tipo: "FACTURA_PROVEEDOR", id: fp[fp.length - 1].refId, importe: fp[fp.length - 1].importe }] }));
  // Redondeo de dólares: US$ 95,65 a 1.045,5 = $ 100.002,08 para una deuda de $ 100.000 → se cancela exacto.
  const provId = m.db.proveedores[0].id;
  const siP = paso("Deuda de $ 100.000 con un proveedor", m.cargarSaldoInicial({ tipo: "proveedor", entidadId: provId, importe: 100_000, fecha: dia(-5), circuito: 1 }));
  paso("Pagarla con US$ 95,65 a 1.045,5", m.pagarDesdeLista({ fecha: hoy, destino: { tipo: "EFECTIVO", cajaId: cajaUsd, moneda: "USD", importeME: 95.65, tipoCambio: 1045.5 }, items: [{ tipo: "FACTURA_PROVEEDOR", id: siP.comprobanteId, importe: 100_000 }] }));
  check("Queda cancelada exacta (sin pesos de más ni de menos)", m.db.comprobantes.find((c) => c.id === siP.comprobanteId)!.saldoPendiente === 0);
  const cliId = m.db.clientes.find((c) => c.activo)!.id;
  const siC = paso("Deuda de $ 100.000 de un cliente", m.cargarSaldoInicial({ tipo: "cliente", entidadId: cliId, importe: 100_000, fecha: dia(-5), circuito: 1 }));
  const rcU = paso("Cobrarla con US$ 95,65 a 1.045,5", m.cobrarDesdeLista({ fecha: hoy, destino: { tipo: "EFECTIVO", cajaId: cajaUsd, moneda: "USD", importeME: 95.65, tipoCambio: 1045.5 }, items: [{ tipo: "COMPROBANTE", id: siC.comprobanteId, importe: 100_000 }] }));
  check("Cancelada exacta y sin saldo a favor de centavos", m.db.comprobantes.find((c) => c.id === siC.comprobanteId)!.saldoPendiente === 0 && !m.db.cobranzas.find((x) => x.numero === rcU.documentos[0])!.saldoAFavor);
  const op = m.db.pagosProveedores.find((o) => o.numero === rp.documentos[0])!;
  check("«Pagados» muestra la OP y el alquiler", listaPagos(m.db, hoy).pagados.some((x) => x.refId === op.id) && listaPagos(m.db, hoy).pagados.some((x) => x.refId === vPend.refId));
  const s3 = saldo();
  paso("Deshacer la OP", m.anularPagoProveedor(op.id, "Error"));
  paso("Deshacer el alquiler", m.anularPagoVencimiento(vPend.refId));
  check("El banco recupera los dos pagos", r2(saldo() - s3) === r2(parcial + 200_000));
  const res = verificarIntegridad(m.db);
  check("Integridad", res.ok, res.chequeos.filter((c) => !c.ok).map((c) => c.errores[0]).join(" | "));
}

console.log("\n17) Pedido de los dueños (11/12/2026): 50 barras, dólar a mano, facturas de Colppy, vendedores y compensación de cuentas");
{
  const m = crearMotorMemoria(crearSeed(new Date()));
  m.login("usr_felipe");
  const hoy = new Date().toISOString();
  const cli = m.db.clientes.find((c) => c.activo && c.codigo !== "MELI")!;
  const base = { clienteId: cli.id, sucursalId: "suc_central", depositoId: "dep_central", fecha: hoy, origen: "NUEVA" as const, descuentoPct: 0, modalidadEntrega: "RETIRA" as const };
  const forzar = { forzarSinDisponible: true, excepcionCredito: true };

  // Punto 6: 50 barras de hierro del 10 (en toneladas) con la calculadora → se ven y facturan 50 barras.
  // Como el de Corralon Parra: hierro del 10 que se lleva en toneladas (135 barras por tn).
  const hId = paso("Hierro del 10 por tonelada", m.duplicarProducto("prod_20104", { codigo: "HTN10", nombre: "HIERRO 10 MM (TN)", unidad: "TN" }));
  const hierro = m.db.productos.find((p) => p.id === hId)!;
  paso("Inventario inicial: 5 tn", m.crearAjuste({ depositoId: "dep_central", items: [{ productoId: hId, cantidad: 5, signo: 1, motivo: "INVENTARIO_INICIAL", costoUnitario: 1_500_000 }] }));
  const bpt = barrasPorTonelada(hierro)!;
  const porBarra = 15154.41;
  const l = baseDesdeBarras(50, hierro);
  const v = paso(`Venta de 50 barras de ${hierro.nombre} (${bpt} por tn)`, m.crearVenta({ ...base, circuito: 1, formaPago: "CUENTA_CORRIENTE", pendienteEntrega: false, items: [{ productoId: hierro.id, cantidad: l.cantidad, unidadVenta: l.unidadVenta, cantidadVenta: l.cantidadVenta, precioUnitario: r2(porBarra * bpt) }] }, forzar, { retiraAhora: true, facturar: true }));
  const np = m.db.notasPedido.find((n) => n.id === v.npId)!;
  const it = np.items[0];
  const pl = presentarLinea(it, hierro);
  check("La NP muestra 50 barras a $ 15.154,41", pl.cantidad === 50 && Math.abs(pl.precio - porBarra) < 0.01, `${pl.cantidad} × ${pl.precio}`);
  check("El importe es 50 × 15.154,41 = $ 757.720,50", Math.abs(pl.importe - 757720.5) < 0.01 && Math.abs(np.monto - 757720.5) < 0.01, `${pl.importe} / ${np.monto}`);
  const fac = m.db.comprobantes.find((c) => c.id === v.facturaId)!;
  check("La factura lleva 50 barras y el neto exacto", fac.items?.[0]?.cantidadVenta === 50 && Math.abs(fac.subtotal - 757720.5) < 0.01, `${fac.items?.[0]?.cantidadVenta} · ${fac.subtotal}`);
  const rm = m.db.remitos.find((r) => r.id === v.remitoId)!;
  const pr = presentarItemRemito(rm.items[0], np, hierro);
  check("El remito dice 50 barras (no 0,37 tn)", pr.cantidad === 50 && pr.texto.includes("barras"), pr.texto);

  paso("El cliente factura en USD", m.guardarCliente({ ...cli, facturaEnUSD: true }, cli.id));
  // Punto 3: venta en dólares con el tipo de cambio cargado a mano.
  const vUsd = paso("Venta en dólares con tipo de cambio $ 1.234,56 cargado a mano", m.crearVenta({ ...base, circuito: 2, formaPago: "CUENTA_CORRIENTE", pendienteEntrega: true, moneda: "USD", tipoCambio: 1234.56, items: [{ productoId: hierro.id, cantidad: 1, precioUnitario: 1234.56 * 100 }] }, forzar, {}));
  check("La venta guarda el dólar elegido", m.db.notasPedido.find((n) => n.id === vUsd.npId)!.tipoCambioAplicado === 1234.56);

  // Punto 4: factura y remito emitidos en Colppy, con su número, sin ARCA y sin mover stock.
  const posM = (pid: string) => posicionesDe(m.db).get(pid)!.porDeposito["dep_central"];
  const fis = posM(hierro.id).fisico;
  const ext = paso("Copiar una venta de Colppy con su factura y remito", m.crearVenta({ ...base, circuito: 1, formaPago: "CUENTA_CORRIENTE", pendienteEntrega: false, items: [{ productoId: hierro.id, cantidad: 1, precioUnitario: 1000 }] }, forzar, { retiraAhora: true, facturar: true, comprobanteExterno: { numeroFactura: "A 0003-00001234", numeroRemito: "0003-00000555" } }));
  const fx = m.db.comprobantes.find((c) => c.id === ext.facturaId)!;
  check("Factura con el número de Colppy y sin enviar a ARCA", fx.numero === "F1 0003-00001234" && fx.arcaEstado === "NO_APLICA", `${fx.numero} · ${fx.arcaEstado}`);
  check("Remito con el número de Colppy", (ext.remitoNumero ?? "").endsWith("-00000555"), ext.remitoNumero);
  check("No descuenta stock (ya salió en el otro sistema)", posM(hierro.id).fisico === fis, `${fis} → ${posM(hierro.id).fisico}`);
  rechaza("El mismo número de factura no se repite", m.crearVenta({ ...base, circuito: 1, formaPago: "CUENTA_CORRIENTE", pendienteEntrega: true, items: [{ productoId: hierro.id, cantidad: 1, precioUnitario: 1000 }] }, forzar, { facturar: true, comprobanteExterno: { numeroFactura: "0003-00001234" } }));
  const vUsdExt = paso("Factura en dólares de Colppy con su tipo de cambio", m.crearVenta({ ...base, circuito: 1, formaPago: "CUENTA_CORRIENTE", pendienteEntrega: true, moneda: "USD", tipoCambio: 1111, items: [{ productoId: hierro.id, cantidad: 1, precioUnitario: 1111 * 10 }] }, forzar, { facturar: true, comprobanteExterno: { numeroFactura: "0003-00001300" } }));
  check("Guarda número y tipo de cambio", m.db.comprobantes.find((c) => c.id === vUsdExt.facturaId)!.numero === "F1 0003-00001300" && m.db.notasPedido.find((n) => n.id === vUsdExt.npId)!.tipoCambioAplicado === 1111);

  // Punto 2: vendedores con sus clientes.
  const u = m.db.usuarios.find((x) => x.activo && x.rol !== "VENTAS" && x.id !== "usr_felipe")!;
  paso(`Marcar a ${u.nombre} como vendedor`, m.marcarVendedor(u.id, true));
  const otros = m.db.clientes.filter((c) => c.activo).slice(0, 3).map((c) => c.id);
  paso("Asignarle 3 clientes", m.asignarClientesVendedor(u.id, otros));
  check("Los 3 clientes quedan con su vendedor", otros.every((id) => m.db.clientes.find((c) => c.id === id)!.vendedorId === u.id));
  rechaza("No se desmarca un vendedor con clientes", m.marcarVendedor(u.id, false));
  paso("Quitarle los clientes", m.asignarClientesVendedor(null, otros));
  paso("Ahora sí se desmarca", m.marcarVendedor(u.id, false));

  // Punto 5: cliente que también es proveedor (mismo CUIT) → compensar cuentas.
  const cuit = generarCUIT("20", 31555777);
  const nahuel = paso("Cliente NAHUEL GUZMAN", m.guardarCliente({ ...cli, codigo: "", razonSocial: "NAHUEL GUZMAN", nombreFantasia: undefined, cuit, vendedorId: undefined, proveedorId: undefined }));
  const provN = paso("El mismo como proveedor", m.guardarProveedor({ codigo: "", razonSocial: "NAHUEL GUZMAN", tipo: "DISTRIBUIDOR", cuit, condicionIVA: "RI", circuitoHabitual: 1, email: "", telefono: "", direccion: "", contacto: "", plazoEntregaDias: 5, condicionPago: "CTA_CTE_30", unidadNegocioIds: ["un_cor"], activo: true }));
  check("Se reconocen por el CUIT", proveedorDeCliente(m.db.clientes.find((c) => c.id === nahuel), m.db.proveedores)?.id === provN);
  const d1 = paso("Nos debe $ 300.000", m.cargarSaldoInicial({ tipo: "cliente", entidadId: nahuel, importe: 300_000, fecha: hoy, circuito: 1 }));
  const d2 = paso("Nos debe $ 50.000 más", m.cargarSaldoInicial({ tipo: "cliente", entidadId: nahuel, importe: 50_000, fecha: hoy, circuito: 2 }));
  const p1 = paso("Le debemos $ 120.000", m.cargarSaldoInicial({ tipo: "proveedor", entidadId: provN, importe: 120_000, fecha: hoy, circuito: 1 }));
  const cajaAntes = m.db.movimientosCaja.length;
  const bancosAntes = movimientosDeBanco(m.db).length;
  rechaza("Si no son iguales los dos lados, no", m.compensarCuentas({ clienteId: nahuel, proveedorId: provN, deudasCliente: [{ comprobanteId: d1.comprobanteId, importe: 100_000 }], deudasProveedor: [{ comprobanteId: p1.comprobanteId, importe: 90_000 }] }));
  rechaza("No más que el saldo de la factura", m.compensarCuentas({ clienteId: nahuel, proveedorId: provN, deudasCliente: [{ comprobanteId: d1.comprobanteId, importe: 130_000 }], deudasProveedor: [{ comprobanteId: p1.comprobanteId, importe: 130_000 }] }));
  rechaza("La compensación no se carga como un cobro común", m.registrarCobranza({ clienteId: nahuel, circuito: 1, fecha: hoy, medios: [{ medio: "COMPENSACION", importe: 1000 }], imputaciones: [] }));
  const cmp = paso("Compensar $ 100.000 contra la deuda de $ 50.000 y parte de la de $ 300.000", m.compensarCuentas({ clienteId: nahuel, proveedorId: provN, deudasCliente: [{ comprobanteId: d2.comprobanteId, importe: 50_000 }, { comprobanteId: d1.comprobanteId, importe: 50_000 }], deudasProveedor: [{ comprobanteId: p1.comprobanteId, importe: 100_000 }] }));
  const sCli = () => saldoCliente(nahuel, m.db.comprobantes);
  const sProv = () => saldoProveedor(provN, m.db.comprobantes);
  check("El cliente pasa a deber $ 250.000", r2(sCli()) === 250_000, `${sCli()}`);
  check("Le debemos $ 20.000", r2(sProv()) === 20_000, `${sProv()}`);
  const rc = m.db.cobranzas.find((c) => c.id === cmp.reciboId)!;
  const op = m.db.pagosProveedores.find((o) => o.id === cmp.ordenPagoId)!;
  check("Recibo y orden de pago vinculados", rc.medios[0].referencia === op.numero && op.medios[0].referencia === rc.numero, `${rc.numero} ↔ ${op.numero}`);
  check("No se mueve plata (ni caja ni bancos)", m.db.movimientosCaja.length === cajaAntes && movimientosDeBanco(m.db).length === bancosAntes);
  const porRs = porRazonSocial(m.db, hoy.slice(0, 10), "9999");
  check("No cuenta como cobrado ni pagado en tesorería", [...porRs.values()].every((x) => x.cobrado === 0 && x.pagado === 0) || ![...porRs.values()].some((x) => x.cobrado === 100_000 || x.pagado === 100_000));
  paso("Anular el recibo", m.anularCobranza(rc.id, "Prueba"));
  check("Se anula también la orden de pago", m.db.pagosProveedores.find((o) => o.id === op.id)!.anulado === true);
  check("Las dos cuentas vuelven a deber lo de antes", r2(sCli()) === 350_000 && r2(sProv()) === 120_000, `${sCli()} / ${sProv()}`);
  const cmp2 = paso("Compensar de nuevo, desde compras", m.compensarCuentas({ clienteId: nahuel, proveedorId: provN, deudasCliente: [{ comprobanteId: d1.comprobanteId, importe: 120_000 }], deudasProveedor: [{ comprobanteId: p1.comprobanteId, importe: 120_000 }], vincular: true }));
  check("Quedan vinculados", m.db.clientes.find((c) => c.id === nahuel)!.proveedorId === provN);
  paso("Anular desde la orden de pago", m.anularPagoProveedor(cmp2.ordenPagoId, "Prueba"));
  check("Se anula también el recibo", m.db.cobranzas.find((c) => c.id === cmp2.reciboId)!.anulado === true && r2(sCli()) === 350_000 && r2(sProv()) === 120_000);
  const res = verificarIntegridad(m.db);
  check("Integridad", res.ok, res.chequeos.filter((c) => !c.ok).map((c) => c.errores[0]).join(" | "));
}

console.log("\nPedido 16/12: acopio por artículos, comentario por línea y recibo a cuenta / modificado");
{
  const m = crearMotorMemoria(crearSeed(new Date()));
  m.login("usr_felipe");
  const saldoAco = (id: string) => saldoDisponible(m.db.acopios.find((a) => a.id === id)!, m.db.notasPedido, m.db.devoluciones, m.db.ajustesAcopio);
  const precioHolcim = m.db.precios.find((x) => x.productoId === HOLCIM && x.listaPreciosId === "lst_may")?.precio ?? 0;
  const base = { clienteId: "cli_sp2", sucursalId: "suc_central", depositoId: "dep_central", fechaCreacion: hoy, fechaVencimiento: new Date(Date.now() + 180 * 86400000).toISOString(), circuito: 2 as const, obraIds: ["obra_sp2_1"], alicuotaIIBBPct: 0, formaPago: "CUENTA_CORRIENTE" as const, listaPreciosBaseId: "lst_may", unidadNegocioId: "un_cor" };
  rechaza("Artículo sin cantidad no", m.crearAcopio({ ...base, importe: 0, items: [{ productoId: HOLCIM, cantidad: 0, precio: 100 }] }));
  const ac = paso("Acopio de 200 bolsas de cemento a $ 9.000", m.crearAcopio({ ...base, importe: 1, items: [{ productoId: HOLCIM, cantidad: 200, precio: 9000 }] }));
  const aco = m.db.acopios.find((a) => a.id === ac.id)!;
  check("Importe = 200 × 9.000 (no el que vino)", aco.importe === 1_800_000, `${aco.importe}`);
  check("Guarda el artículo acopiado", aco.items?.length === 1 && aco.items[0].cantidad === 200);
  check("Congela el precio del artículo acopiado (no el de lista)", aco.preciosCongelados.find((p) => p.productoId === HOLCIM)?.precio === 9000, `lista ${precioHolcim}`);
  paso("Retira 50 bolsas", m.crearNotaPedido({ clienteId: "cli_sp2", sucursalId: "suc_central", depositoId: "dep_central", fecha: hoy, circuito: 2, origen: "ACOPIO", acopioId: aco.id, formaPago: "ACOPIO", items: [{ productoId: HOLCIM, obraId: "obra_sp2_1", cantidad: 50, precioUnitario: 1 }], descuentoPct: 0, pendienteEntrega: true, modalidadEntrega: "RETIRA" }));
  const arts = articulosAcopiados(m.db.acopios.find((a) => a.id === aco.id)!, m.db.notasPedido, m.db.devoluciones, m.db.productos);
  check("Le quedan 150 bolsas por retirar", arts[0]?.retirado === 50 && arts[0]?.queda === 150, JSON.stringify(arts[0]));
  check("Saldo del acopio $ 1.350.000", r2(saldoAco(aco.id)) === 1_350_000, `${saldoAco(aco.id)}`);

  const v = paso("Venta con comentario en la línea", m.crearVenta({ clienteId: "cli_sp2", sucursalId: "suc_central", depositoId: "dep_central", fecha: hoy, circuito: 2, origen: "NUEVA", formaPago: "CUENTA_CORRIENTE", items: [{ productoId: HOLCIM, cantidad: 2, precioUnitario: 1000, observacion: "Precinto 5514" }], descuentoPct: 0, pendienteEntrega: true, modalidadEntrega: "RETIRA" }, { forzarSinDisponible: true, excepcionCredito: true }, { facturar: true }));
  const np = m.db.notasPedido.find((n) => n.id === v.npId)!;
  const fac = m.db.comprobantes.find((c) => c.id === v.facturaId)!;
  check("La NP guarda el comentario", np.items[0].observacion === "Precinto 5514");
  check("La factura lo copia", fac.items?.[0].observacion === "Precinto 5514");
  paso("Cambiar el comentario con Modificar (ya facturada)", m.modificarVenta(np.id, { items: np.items.map((i) => ({ id: i.id, productoId: i.productoId, obraId: i.obraId, cantidad: i.cantidad, precioUnitario: i.precioUnitario, descuentoPct: i.descuentoPct, observacion: "Precinto 811" })) }));
  check("La factura toma el comentario nuevo", m.db.comprobantes.find((c) => c.id === fac.id)!.items?.[0].observacion === "Precinto 811");

  const saldo0 = saldoCliente("cli_sp2", m.db.comprobantes);
  const rc = paso("Pago a cuenta de $ 1.500 sin aplicar a ninguna factura", m.registrarCobranza({ clienteId: "cli_sp2", circuito: 2, fecha: hoy, medios: [{ medio: "EFECTIVO", importe: 1500 }], imputaciones: [] }));
  check("Baja el saldo $ 1.500 y la factura sigue pendiente", r2(saldoCliente("cli_sp2", m.db.comprobantes)) === r2(saldo0 - 1500) && m.db.comprobantes.find((c) => c.id === fac.id)!.saldoPendiente === 2000);
  const cajaAntes = m.db.movimientosCaja.filter((x) => !x.anulado && x.referenciaId === rc.cobranzaId).reduce((a, x) => a + x.importe, 0);
  const mod = paso("Modificar el recibo: eran $ 2.000 y paga la factura", m.modificarCobranza(rc.cobranzaId, { clienteId: "cli_sp2", circuito: 2, fecha: hoy, medios: [{ medio: "EFECTIVO", importe: 2000 }], imputaciones: [{ comprobanteId: fac.id, importe: 2000 }] }));
  const rc2 = m.db.cobranzas.find((c) => c.id === rc.cobranzaId)!;
  check("Mismo recibo y mismo número", mod.numero === rc.numero && !rc2.anulado && rc2.total === 2000);
  check("La factura queda pagada", m.db.comprobantes.find((c) => c.id === fac.id)!.saldoPendiente === 0);
  check("Ya no queda saldo a favor del recibo", !m.db.comprobantes.some((c) => c.tipo === "SALDO_A_FAVOR" && c.numero === `${rc.numero} (a favor)` && c.estado !== "ANULADO" && c.saldoPendiente < 0));
  check("Saldo del cliente: baja $ 2.000 en total", r2(saldoCliente("cli_sp2", m.db.comprobantes)) === r2(saldo0 - 2000), `${saldoCliente("cli_sp2", m.db.comprobantes)}`);
  check("Caja: queda solo el efectivo nuevo", m.db.movimientosCaja.filter((x) => !x.anulado && x.referenciaId === rc.cobranzaId).reduce((a, x) => a + x.importe, 0) === 2000, `antes ${cajaAntes}`);
  paso("Volver a modificarlo a cuenta otra vez", m.modificarCobranza(rc.cobranzaId, { clienteId: "cli_sp2", circuito: 2, fecha: hoy, medios: [{ medio: "EFECTIVO", importe: 1500 }], imputaciones: [] }));
  check("La factura vuelve a deber y el recibo queda a cuenta (reutiliza su saldo a favor)", m.db.comprobantes.find((c) => c.id === fac.id)!.saldoPendiente === 2000 && m.db.comprobantes.filter((c) => c.numero === `${rc.numero} (a favor)`).length === 1 && m.db.comprobantes.find((c) => c.numero === `${rc.numero} (a favor)`)!.saldoPendiente === -1500);
  rechaza("No se puede pasar a otro cliente", m.modificarCobranza(rc.cobranzaId, { clienteId: "cli_ortiz", circuito: 2, fecha: hoy, medios: [{ medio: "EFECTIVO", importe: 1500 }], imputaciones: [] }));
  const res = verificarIntegridad(m.db);
  check("Integridad", res.ok, res.chequeos.filter((c) => !c.ok).map((c) => c.errores[0]).join(" | "));
}

console.log("\nAjustes 16/12: factura de proveedor con IVA, percepciones y plazo de 50 días; pagos a cuenta");
{
  const m = crearMotorMemoria(crearSeed(new Date()));
  m.login("usr_felipe");
  const hoy = new Date().toISOString();
  const prov = m.db.proveedores.find((p) => p.id === "prov_03")!;
  paso("Proveedor a 50 días", m.guardarProveedor({ ...prov, plazoPagoDias: 50 }, prov.id));
  check("Guarda el plazo pactado", m.db.proveedores.find((p) => p.id === "prov_03")!.plazoPagoDias === 50);

  // Pago a cuenta sin facturas: queda a favor.
  const saldo0 = saldoProveedor("prov_03", m.db.comprobantes);
  const op = paso("Orden de pago a cuenta (sin facturas)", m.registrarPagoProveedor({ proveedorId: "prov_03", circuito: 1, fecha: hoy, medios: [{ medio: "TRANSFERENCIA", importe: 500_000 }], imputaciones: [] }));
  const opDoc = m.db.pagosProveedores.find((o) => o.id === op.pagoId)!;
  check("La OP queda a cuenta", opDoc.saldoAFavor === 500_000);
  check("Le debemos baja $ 500.000", r2(saldoProveedor("prov_03", m.db.comprobantes)) === r2(saldo0 - 500_000));

  // Factura con artículos, sin OC previa: Acerbrag (20 × 96.752,34 + flete, IVA 21 %, IIBB Bs. As. 0,10 %, CABA 1 %).
  const prod = m.db.productos.find((p) => p.proveedorHabitualId === "prov_03")!;
  const fis0 = (posicionesDe(m.db).get(prod.id)?.porDeposito["dep_central"]?.fisico ?? 0);
  const fac = paso("Cargar factura con artículos", m.cargarFacturaProveedor({
    proveedorId: "prov_03", circuito: 1, sucursalId: "suc_central", depositoId: "dep_central", numero: "FC A 0007-00649572", fecha: "2026-12-16T12:00:00.000Z",
    items: [{ productoId: prod.id, cantidad: 20, costoUnitario: 96752.3375 }],
    otrosConceptos: 57627.93, iva: 418461.68,
    percepciones: [{ concepto: "IIBB_BA", alicuota: 0.1, importe: 1992.67 }, { concepto: "IIBB_CABA", alicuota: 1, importe: 19926.75 }],
  }));
  const fc = m.db.comprobantes.find((c) => c.id === fac.comprobanteId)!;
  check("Total igual al de la factura ($ 2.433.055,78)", fc.total === 2433055.78, String(fc.total));
  check("Subtotal neto con flete", fc.subtotal === 1992674.68, String(fc.subtotal));
  check("Vence a los 50 días (04/02/2027)", fc.vencimiento!.slice(0, 10) === "2027-02-04", fc.vencimiento);
  check("Guarda las percepciones", fc.percepciones?.length === 2);
  check("Ingresa al stock", (posicionesDe(m.db).get(prod.id)?.porDeposito["dep_central"]?.fisico ?? 0) === fis0 + 20);
  check("El costo del artículo es sin IVA ni percepciones (4 decimales)", m.db.productos.find((p) => p.id === prod.id)!.costoUltimo === 96752.3375);
  check("Descuenta solo el pago a cuenta", fc.saldoPendiente === r2(2433055.78 - 500_000), String(fc.saldoPendiente));
  rechaza("No se carga dos veces la misma factura", m.cargarFacturaProveedor({ proveedorId: "prov_03", circuito: 1, sucursalId: "suc_central", depositoId: "dep_central", numero: "FC A 0007-00649572", fecha: hoy, items: [], otrosConceptos: 1000, iva: 210 }));

  // Factura sin artículos (flete) con vencimiento a mano.
  const flete = paso("Cargar factura de servicio", m.cargarFacturaProveedor({ proveedorId: "prov_03", circuito: 1, sucursalId: "suc_central", depositoId: "dep_central", numero: "FC A 0002-00000123", fecha: hoy, vencimiento: "2027-01-20T12:00:00.000Z", items: [], otrosConceptos: 100_000, iva: 21_000, percepciones: [{ concepto: "IIBB_BA", importe: 100 }] }));
  const fl = m.db.comprobantes.find((c) => c.id === flete.comprobanteId)!;
  check("Factura de servicio: total y vencimiento", fl.total === 121_100 && fl.vencimiento!.slice(0, 10) === "2027-01-20");

  // Recepción contra OC con IVA y percepciones de la factura.
  const ocId = paso("OC confirmada", m.confirmarOC({ proveedorId: "prov_03", circuito: 1, origen: "NUEVA", depositoDestinoId: "dep_central", sucursalId: "suc_central", fechaEmision: hoy, fechaEntregaEstimada: hoy, items: [{ id: "x1", productoId: prod.id, cantidadPedida: 10, cantidadRecibida: 0, costoUnitario: 1000, descuentoPct: 0 }] }));
  const oc = m.db.ordenesCompra.find((o) => o.id === ocId)!;
  const rec = paso("Recepción con percepción", m.recibirMercaderia({ ordenCompraId: ocId, remitoProveedor: "R 1", facturaProveedor: "FC A 0007-00000001", factura: { iva: 2100, percepciones: [{ concepto: "IIBB_CABA", alicuota: 1, importe: 100 }], plazoPagoDias: 45 }, fecha: "2026-12-16T12:00:00.000Z", depositoId: "dep_central", items: [{ itemOCId: oc.items[0].id, cantidad: 10, costoUnitario: 1000, diferencia: "OK" }] }));
  const frec = m.db.comprobantes.find((c) => c.id === rec.facturaId)!;
  check("Factura de la recepción: 10.000 + 2.100 + 100", frec.total === 12_200 && frec.vencimiento!.slice(0, 10) === "2027-01-30", `${frec.total} ${frec.vencimiento}`);
  paso("Corregir el costo en la OC recalcula IVA y percepción", m.modificarOC(ocId, { proveedorId: "prov_03", circuito: 1, origen: "NUEVA", depositoDestinoId: "dep_central", sucursalId: "suc_central", fechaEmision: hoy, fechaEntregaEstimada: hoy, items: [{ ...m.db.ordenesCompra.find((o) => o.id === ocId)!.items[0], costoUnitario: 2000 }] }));
  const frec2 = m.db.comprobantes.find((c) => c.id === rec.facturaId)!;
  check("Factura recalculada: 20.000 + 4.200 + 200", frec2.total === 24_400, String(frec2.total));

  // Pago mayor a lo adeudado: lo imputado + el resto a cuenta.
  const op2 = paso("Pagar la factura de servicio y $ 50.000 a cuenta", m.registrarPagoProveedor({ proveedorId: "prov_03", circuito: 1, fecha: hoy, medios: [{ medio: "TRANSFERENCIA", importe: 171_100 }], imputaciones: [{ comprobanteId: fl.id, importe: 121_100 }] }));
  check("Quedan $ 50.000 a favor", m.db.comprobantes.find((c) => c.numero === `${op2.numero} (a favor)`)!.saldoPendiente === -50_000);
  rechaza("Imputar más de lo pagado", m.registrarPagoProveedor({ proveedorId: "prov_03", circuito: 1, fecha: hoy, medios: [{ medio: "TRANSFERENCIA", importe: 1000 }], imputaciones: [{ comprobanteId: fc.id, importe: 2000 }] }));
  const aplicado = paso("Descontar lo a favor de las facturas pendientes", m.aplicarSaldoAFavorProveedor("prov_03", 1));
  check("Se descuentan los $ 50.000", aplicado === 50_000, String(aplicado));
  paso("Anular la primera OP (a cuenta)", m.anularPagoProveedor(op.pagoId, "prueba"));
  // Los $ 50.000 a favor fueron primero a la factura que vence antes (24.400) y el resto a la grande.
  const deLaOP2 = m.db.comprobantes.find((c) => c.numero === `${op2.numero} (a favor)`)!.aplicadoA?.find((x) => x.comprobanteId === fc.id)?.importe ?? 0;
  check("Primero se cancela la que vence antes", m.db.comprobantes.find((c) => c.id === rec.facturaId)!.saldoPendiente === 0 && deLaOP2 === 25_600, String(deLaOP2));
  check("La factura vuelve a deber lo que se había descontado del pago anulado", m.db.comprobantes.find((c) => c.id === fc.id)!.saldoPendiente === r2(2433055.78 - deLaOP2), String(m.db.comprobantes.find((c) => c.id === fc.id)!.saldoPendiente));
  check("El pago anulado ya no deja saldo a favor", m.db.comprobantes.find((c) => c.numero === `${opDoc.numero} (a favor)`)!.estado === "ANULADO");

  // Carga masiva de proveedores con plazo libre.
  const csv = Papa.parse<Record<string, string>>(readFileSync("public/plantillas/plantilla-proveedores.csv", "utf8"), { header: true, skipEmptyLines: true });
  const val = validarArchivo("proveedores", csv.data, mapearColumnas("proveedores", csv.meta.fields ?? []), m.db);
  check("Plantilla de proveedores válida, con plazo de 50 días y dirección", val.every((f) => f.ok) && val[1].datos?.plazoPagoDias === 50 && val[0].datos?.direccion === "Av. Pte. Perón 1200", JSON.stringify(val.map((f) => f.errores)));
  const res = verificarIntegridad(m.db);
  check("Integridad", res.ok, res.chequeos.filter((c) => !c.ok).map((c) => c.errores[0]).join(" | "));
}

console.log("\nAjustes 19/12: vincular bolsones desde la ficha del material a granel");
{
  const m = crearMotorMemoria(crearSeed(new Date()));
  m.login("usr_felipe");
  const base = m.db.productos.find((p) => p.unidadNegocioId === "un_cor")!;
  const comun = { rubroId: base.rubroId, unidadNegocioId: base.unidadNegocioId, costoUltimo: 1000, costoPromedio: 1000, fechaUltimoCosto: new Date().toISOString(), stockMinimo: 0, activo: true };
  const bolsonId = paso("Alta del bolsón (unidad)", m.guardarProducto({ ...comun, codigo: "TEST-BOL", nombre: "Bolsón piedra prueba", unidad: "UN" }));
  const piedraId = paso("Alta de la piedra a granel con su bolsón", m.guardarProducto({ ...comun, codigo: "TEST-PIE", nombre: "Piedra a granel prueba", unidad: "M3", pesoKg: 1400 }, undefined, [{ productoId: bolsonId, cantidad: 900, unidad: "KG" }]));
  const bol = () => m.db.productos.find((p) => p.id === bolsonId)!;
  check("El bolsón queda vinculado a la piedra (900 kg)", bol().presentacionDeId === piedraId && bol().presentacionCantidad === 900 && bol().presentacionUnidad === "KG");
  const piedra = m.db.productos.find((p) => p.id === piedraId)!;
  paso("Cambiar el contenido a 1 m³", m.guardarProducto(piedra, piedraId, [{ productoId: bolsonId, cantidad: 1, unidad: "M3" }]));
  check("Contenido actualizado", bol().presentacionCantidad === 1 && bol().presentacionUnidad === "M3");
  rechaza("No se vincula el mismo material", m.guardarProducto(piedra, piedraId, [{ productoId: piedraId, cantidad: 1, unidad: "M3" }]));
  rechaza("Sin el peso por m³ no se pasa de kg a m³", m.guardarProducto({ ...piedra, pesoKg: undefined }, piedraId, [{ productoId: bolsonId, cantidad: 900, unidad: "KG" }]));
  paso("Guardar sin tocar los bolsones no los cambia", m.guardarProducto(piedra, piedraId));
  check("Sigue vinculado", bol().presentacionDeId === piedraId);
  paso("Quitar el bolsón", m.guardarProducto(piedra, piedraId, []));
  check("El bolsón queda suelto", !bol().presentacionDeId && bol().presentacionCantidad === undefined);
  const res = verificarIntegridad(m.db);
  check("Integridad", res.ok, res.chequeos.filter((c) => !c.ok).map((c) => c.errores[0]).join(" | "));
}

console.log("\nAjustes 21/12: modificar el acopio (comentarios, cantidades), pendiente de entrega y vuelto en el recibo");
{
  const m = crearMotorMemoria(crearSeed(new Date()));
  m.login("usr_felipe");
  const vence = new Date(Date.now() + 180 * 86400000).toISOString();
  const precioMay = (pid: string) => m.db.precios.find((p) => p.productoId === pid && p.listaPreciosId === "lst_may")?.precio ?? 0;
  const otro = m.db.productos.find((p) => p.activo && p.unidadNegocioId === "un_cor" && p.id !== HOLCIM && precioMay(p.id) > 0)!;
  const pH = precioMay(HOLCIM) || 1000;
  const pO = precioMay(otro.id);
  const creado = paso("Acopio AC2 por artículos en cuenta corriente (100 Holcim + 10 de otro)", m.crearAcopio({ clienteId: "cli_sp2", sucursalId: "suc_central", depositoId: "dep_central", fechaCreacion: hoy, fechaVencimiento: vence, circuito: 2, obraIds: ["obra_sp2_1"], importe: 0, alicuotaIIBBPct: 0, formaPago: "CUENTA_CORRIENTE", listaPreciosBaseId: "lst_may", unidadNegocioId: "un_cor", items: [{ productoId: HOLCIM, cantidad: 100, precio: pH, observacion: "Para la losa" }, { productoId: otro.id, cantidad: 10, precio: pO }] }));
  const a = () => m.db.acopios.find((x) => x.id === creado.id)!;
  const fac = () => m.db.comprobantes.find((c) => c.id === a().comprobanteIds[0])!;
  check("El comentario del artículo se guarda al crear", a().items?.[0].observacion === "Para la losa");
  const npId = paso("Retiro de 30 bolsas entregadas en el momento", m.crearNotaPedido({ clienteId: "cli_sp2", sucursalId: "suc_central", depositoId: "dep_central", fecha: hoy, circuito: 2, origen: "ACOPIO", acopioId: a().id, formaPago: "ACOPIO", items: [{ productoId: HOLCIM, obraId: "obra_sp2_1", cantidad: 30, precioUnitario: pH }], descuentoPct: 0, pendienteEntrega: false, modalidadEntrega: "RETIRA" }, { forzarSinDisponible: true }));
  const rem = paso("Remito", m.generarRemito(npId, { estado: "PICKING" }));
  paso("Remito hecho", m.marcarRemitoHecho(rem.id));
  const art = () => articulosAcopiados(a(), m.db.notasPedido, m.db.devoluciones, m.db.productos).find((x) => x.productoId === HOLCIM)!;
  check("Pendiente de entrega = lo que queda en el acopio (70), aunque lo retirado ya se entregó", art().porEntregar === 70 && art().queda === 70 && art().pendienteRemitir === 0, JSON.stringify(art()));
  paso("Modificar: comentario en el otro artículo y obras", m.modificarAcopio(a().id, { obraIds: ["obra_sp2_1"], observaciones: "Entregar por la mañana", items: [{ productoId: HOLCIM, cantidad: 100, precio: pH, observacion: "Para la losa" }, { productoId: otro.id, cantidad: 10, precio: pO, observacion: "Precinto 5514" }] }));
  check("Comentarios y observaciones guardados, importe igual", a().items?.find((i) => i.productoId === otro.id)?.observacion === "Precinto 5514" && a().observaciones === "Entregar por la mañana" && a().importe === r2(100 * pH + 10 * pO));
  rechaza("No se puede bajar por debajo de lo retirado (30)", m.modificarAcopio(a().id, { obraIds: ["obra_sp2_1"], items: [{ productoId: HOLCIM, cantidad: 20, precio: pH }, { productoId: otro.id, cantidad: 10, precio: pO }] }));
  rechaza("No se puede cambiar el precio de lo que ya tiene retiros", m.modificarAcopio(a().id, { obraIds: ["obra_sp2_1"], items: [{ productoId: HOLCIM, cantidad: 100, precio: pH + 1 }, { productoId: otro.id, cantidad: 10, precio: pO }] }));
  rechaza("No se puede quitar lo que ya tiene retiros", m.modificarAcopio(a().id, { obraIds: ["obra_sp2_1"], items: [{ productoId: otro.id, cantidad: 10, precio: pO }] }));
  const saldoAntes = saldoDisponible(a(), m.db.notasPedido, m.db.devoluciones, m.db.ajustesAcopio);
  const totalAntes = fac().total;
  paso("Modificar: sube a 120 bolsas", m.modificarAcopio(a().id, { obraIds: ["obra_sp2_1"], items: [{ productoId: HOLCIM, cantidad: 120, precio: pH, observacion: "Para la losa" }, { productoId: otro.id, cantidad: 10, precio: pO }] }));
  const saldoDespues = saldoDisponible(a(), m.db.notasPedido, m.db.devoluciones, m.db.ajustesAcopio);
  check("Saldo sube 20 bolsas y la factura interna se corrige", Math.abs(saldoDespues - saldoAntes - 20 * pH) < 0.01 && Math.abs(fac().total - totalAntes - 20 * pH) < 0.01 && a().comprobanteIds.length === 1);
  paso("Modificar: baja a 90 bolsas", m.modificarAcopio(a().id, { obraIds: ["obra_sp2_1"], items: [{ productoId: HOLCIM, cantidad: 90, precio: pH }, { productoId: otro.id, cantidad: 10, precio: pO }] }));
  check("La factura baja y la deuda del cliente acompaña", Math.abs(fac().total - (totalAntes - 10 * pH)) < 0.01 && Math.abs(fac().saldoPendiente - fac().total) < 0.01);
  check("Por entregar = 60", art().porEntregar === 60);
  // Vuelto: paga en dólares de más y se le devuelven pesos.
  const cajaUsd = paso("Caja chica en dólares", m.guardarCaja({ nombre: "Caja USD vuelto", moneda: "USD", activa: true }));
  const cajaArs = m.db.cajas.find((c) => c.activa && c.moneda !== "USD")!.id;
  const arsAntes = saldoCaja(cajaArs, "ARS", m.db.movimientosCaja);
  const tc = 1000;
  const deuda = 887_500; // US$ 887,50 a $ 1.000
  rechaza("Vuelto mayor que lo entregado no", m.registrarCobranza({ clienteId: "cli_sp2", circuito: 2, fecha: hoy, medios: [{ medio: "EFECTIVO", importe: 0, moneda: "USD", importeME: 900, tipoCambio: tc, cajaId: cajaUsd }, { medio: "EFECTIVO", importe: -950_000, cajaId: cajaArs }], imputaciones: [] }));
  rechaza("Vuelto por transferencia no", m.registrarCobranza({ clienteId: "cli_sp2", circuito: 2, fecha: hoy, medios: [{ medio: "EFECTIVO", importe: 0, moneda: "USD", importeME: 900, tipoCambio: tc, cajaId: cajaUsd }, { medio: "TRANSFERENCIA", importe: -12_500 }], imputaciones: [] }));
  const rc = paso("Recibo: entrega US$ 900 y se le dan $ 12.500 de vuelto", m.registrarCobranza({ clienteId: "cli_sp2", circuito: 2, fecha: hoy, medios: [{ medio: "EFECTIVO", importe: 0, moneda: "USD", importeME: 900, tipoCambio: tc, cajaId: cajaUsd }, { medio: "EFECTIVO", importe: -12_500, cajaId: cajaArs }], imputaciones: [{ comprobanteId: fac().id, importe: deuda }] }));
  const cob = m.db.cobranzas.find((c) => c.id === rc.cobranzaId)!;
  check("Total del recibo = US$ 887,50 en pesos, sin saldo a favor", cob.total === deuda && !cob.saldoAFavor, String(cob.total));
  check("Entran US$ 900 a la caja en dólares", saldoCaja(cajaUsd, "USD", m.db.movimientosCaja) === 900);
  check("Salen $ 12.500 de la caja en pesos (egreso de vuelto)", Math.abs(saldoCaja(cajaArs, "ARS", m.db.movimientosCaja) - (arsAntes - 12_500)) < 0.01 && m.db.movimientosCaja.some((x) => x.referenciaId === cob.id && x.tipo === "EGRESO" && x.importe === 12_500));
  paso("Modificar el recibo conserva el vuelto", m.modificarCobranza(cob.id, { clienteId: "cli_sp2", circuito: 2, fecha: hoy, medios: cob.medios, imputaciones: [{ comprobanteId: fac().id, importe: deuda }] }));
  check("Caja igual luego de modificar", saldoCaja(cajaUsd, "USD", m.db.movimientosCaja) === 900 && Math.abs(saldoCaja(cajaArs, "ARS", m.db.movimientosCaja) - (arsAntes - 12_500)) < 0.01);
  paso("Anular el recibo", m.anularCobranza(cob.id, "Prueba"));
  check("Anulado: las cajas vuelven", saldoCaja(cajaUsd, "USD", m.db.movimientosCaja) === 0 && Math.abs(saldoCaja(cajaArs, "ARS", m.db.movimientosCaja) - arsAntes) < 0.01);
  const res = verificarIntegridad(m.db);
  check("Integridad", res.ok, res.chequeos.filter((c) => !c.ok).map((c) => c.errores[0]).join(" | "));
}

console.log("\nAjustes 21/12: modificar un acopio fiscal (AC1) por importe → factura complementaria / nota de crédito");
{
  const m = crearMotorMemoria(crearSeed(new Date()));
  m.login("usr_felipe");
  const creado = paso("Acopio AC1 por $ 1.000.000 en cuenta corriente", m.crearAcopio({ clienteId: "cli_sp2", sucursalId: "suc_central", depositoId: "dep_central", fechaCreacion: hoy, fechaVencimiento: new Date(Date.now() + 180 * 86400000).toISOString(), circuito: 1, obraIds: ["obra_sp2_1"], importe: 1_000_000, alicuotaIIBBPct: 0, formaPago: "CUENTA_CORRIENTE", listaPreciosBaseId: "lst_may", unidadNegocioId: "un_cor" }));
  const a = () => m.db.acopios.find((x) => x.id === creado.id)!;
  const r1 = paso("Sube a $ 1.200.000", m.modificarAcopio(a().id, { obraIds: ["obra_sp2_1"], importe: 1_200_000 }));
  const comp = m.db.comprobantes.find((c) => c.numero === r1.facturaNumero);
  check("Factura complementaria por $ 200.000 asociada al acopio", !!comp && comp.total === 200_000 && a().comprobanteIds.includes(comp.id) && a().importe === 1_200_000);
  const r2_ = paso("Baja a $ 900.000", m.modificarAcopio(a().id, { obraIds: ["obra_sp2_1"], importe: 900_000 }));
  const nc = m.db.comprobantes.find((c) => c.numero === r2_.notaCreditoNumero);
  const deuda = m.db.comprobantes.filter((c) => a().comprobanteIds.includes(c.id)).reduce((s2, c) => s2 + c.saldoPendiente, 0);
  check("Nota de crédito por $ 300.000 aplicada a lo impago: debe $ 900.000", !!nc && nc.total === 300_000 && Math.abs(deuda - 900_000) < 0.01, String(deuda));
  const res0 = acopiosResumenDe(m.db).find((r) => r.acopio.id === a().id)!;
  check("Pagado sigue en 0 (la NC no es un pago)", res0.pagado === 0, String(res0.pagado));
  const res = verificarIntegridad(m.db);
  check("Integridad", res.ok, res.chequeos.filter((c) => !c.ok).map((c) => c.errores[0]).join(" | "));
}

console.log("\nAjustes 23/12: CD, cobro en mostrador, bancos, pendiente de entrega y clientes de cada vendedor");
{
  const m = crearMotorMemoria(crearSeed(new Date()));
  m.login("usr_felipe");
  const disp = (id: string, d: string) => posicionesDe(m.db).get(id)?.porDeposito[d]?.disponible ?? 0;
  // Arena (o el primero de la lista) sale siempre de CD.
  const arena = m.db.productos.find((p) => depositoSalidaSugerido(p, m.db.sucursales, m.db.unidadesNegocio) === "dep_cd")!;
  check("Arena, piedra, tosca, cascote y ladrillos se sugieren para CD", !!arena, arena?.nombre);
  arena.depositoSalidaId = "dep_cd";
  const comun = m.db.productos.find((p) => p.id !== arena.id && p.activo && !p.depositoSalidaId && disp(p.id, "dep_2") >= 5)!;
  paso("Inventario inicial en CD", m.crearAjuste({ depositoId: "dep_cd", items: [{ productoId: arena.id, cantidad: 50, signo: 1, motivo: "INVENTARIO_INICIAL", costoUnitario: 100 }] }));
  check("CD tiene 50", disp(arena.id, "dep_cd") === 50, String(disp(arena.id, "dep_cd")));
  const arena2 = disp(arena.id, "dep_2");
  const base = { clienteId: "cli_bencen", sucursalId: "suc_2", depositoId: "dep_2", fecha: hoy, circuito: 2 as const, origen: "NUEVA" as const, formaPago: "CONTADO" as const, items: [{ productoId: arena.id, obraId: "obra_bencen_1", cantidad: 3, precioUnitario: 1000 }, { productoId: comun.id, obraId: "obra_bencen_1", cantidad: 2, precioUnitario: 500 }], descuentoPct: 0, pendienteEntrega: false, modalidadEntrega: "RETIRA" as const };
  const v = paso("Venta de Sucursal 2 con arena y otro artículo, cobrada por Mercado Pago sin elegir cuenta", m.crearVenta(base, undefined, { retiraAhora: true, facturar: true, cobro: { medios: [{ medio: "MERCADOPAGO", importe: 4000, referencia: "QR" }] } }));
  const rms = m.db.remitos.filter((r) => r.notaPedidoId === v.npId);
  check("Dos remitos: uno de CD y otro de Sucursal 2", rms.length === 2 && new Set(rms.map((r) => r.depositoId)).size === 2 && rms.every((r) => r.estado === "HECHO"), rms.map((r) => `${r.numero} ${r.depositoId}`).join(" · "));
  check("La arena bajó de CD y no de Sucursal 2", disp(arena.id, "dep_cd") === 47 && disp(arena.id, "dep_2") === arena2);
  const rc = m.db.cobranzas.find((c) => c.medios.some((x) => x.medio === "MERCADOPAGO" && x.referencia === "QR" && c.total === 4000));
  check("El cobro entró a la cuenta de Mercado Pago", rc?.medios[0].bancoId === "bco_mp" && movimientosDeBanco(m.db, "bco_mp").some((x) => x.importe === 4000));
  paso("Anular el recibo de Mercado Pago", m.anularCobranza(rc!.id, "Prueba"));
  const npV = m.db.notasPedido.find((n) => n.id === v.npId)!;
  paso("Devolución de los dos artículos", m.registrarDevolucion({ notaPedidoId: npV.id, items: npV.items.map((i) => ({ itemId: i.id, cantidad: i.cantidad })), motivo: "Prueba" }));
  check("La arena volvió a CD y lo otro a Sucursal 2", disp(arena.id, "dep_cd") === 50 && disp(arena.id, "dep_2") === arena2, String(disp(arena.id, "dep_cd")));
  // Ventas por día de la sucursal
  const v2 = paso("Venta en efectivo", m.crearVenta({ ...base, items: [base.items[1]] }, undefined, { retiraAhora: true, facturar: true, cobro: { medios: [{ medio: "EFECTIVO", importe: 1000 }] } }));
  const dia = ventasPorDiaYSucursal(m.db, hoy.slice(0, 10), hoy.slice(0, 10))[0];
  const esperado = m.db.notasPedido.filter((n) => n.sucursalId === "suc_2" && n.origen !== "ACOPIO" && !["BORRADOR", "ANULADA"].includes(n.estado) && diaDe(n.fecha) === diaDe(hoy));
  check("Ventas del día de Sucursal 2", dia.porSucursal.suc_2.cantidad === esperado.length && esperado.some((n) => n.id === v2.npId), JSON.stringify(dia.porSucursal.suc_2));

  // Pendiente de entrega: acopio por importe sin retiros = todo el saldo.
  const antes = entregasClientesDe(m.db).get("cli_sp2")?.total ?? 0;
  const ac = paso("Acopio por $ 1.200.000", m.crearAcopio({ clienteId: "cli_sp2", sucursalId: "suc_central", depositoId: "dep_central", fechaCreacion: hoy, fechaVencimiento: new Date(Date.now() + 180 * 86400000).toISOString(), circuito: 2, obraIds: ["obra_sp2_1"], importe: 1_200_000, alicuotaIIBBPct: 0, formaPago: "CUENTA_CORRIENTE", listaPreciosBaseId: "lst_may", unidadNegocioId: "un_cor" }));
  check("Lo acopiado sin retirar se le debe al cliente", Math.abs((entregasClientesDe(m.db).get("cli_sp2")?.total ?? 0) - antes - 1_200_000) < 0.01);
  const pc = m.db.acopios.find((a) => a.id === ac.id)!.preciosCongelados.find((p) => p.productoId === comun.id) ?? m.db.acopios.find((a) => a.id === ac.id)!.preciosCongelados[0];
  paso("Retiro pendiente de entrega", m.guardarNotaPedido({ clienteId: "cli_sp2", sucursalId: "suc_central", depositoId: "dep_central", fecha: hoy, circuito: 2, origen: "ACOPIO", acopioId: ac.id, formaPago: "ACOPIO", items: [{ productoId: pc.productoId, obraId: "obra_sp2_1", cantidad: 1, precioUnitario: pc.precio }], descuentoPct: 0, pendienteEntrega: true, modalidadEntrega: "RETIRA" }));
  check("Pedir un retiro no cambia lo que se le debe (baja al entregar)", Math.abs((entregasClientesDe(m.db).get("cli_sp2")?.total ?? 0) - antes - 1_200_000) < 0.01, String((entregasClientesDe(m.db).get("cli_sp2")?.total ?? 0) - antes));

  // Cada vendedor ve Consumidor final y sus clientes.
  const cf = paso("Consumidor final", m.guardarCliente({ ...clienteNuevo, razonSocial: "CONSUMIDOR FINAL" } as never)) as unknown as { id: string };
  m.login("usr_rocio");
  const propio = paso("Rocío crea un cliente", m.guardarCliente({ ...clienteNuevo, razonSocial: "Cliente de Rocío" } as never)) as unknown as { id: string };
  const rocio = m.db.usuarios.find((u) => u.id === "usr_rocio")!;
  const ve = filtrarPorCliente(m.db, rocio);
  const idDe = (x: unknown) => (typeof x === "string" ? x : (x as { id: string }).id);
  check("Ve Consumidor final y los suyos, nada más", ve.clientes.some((c) => c.id === idDe(cf)) && ve.clientes.some((c) => c.id === idDe(propio)) && ve.clientes.every((c) => c.vendedorId === "usr_rocio" || c.id === idDe(cf)), `${ve.clientes.length} de ${m.db.clientes.length}`);
  check("No recibe ventas ni comprobantes de otros clientes", ve.notasPedido.every((n) => ve.clientes.some((c) => c.id === n.clienteId)) && ve.comprobantes.every((c) => !c.clienteId || ve.clientes.some((x) => x.id === c.clienteId)));
  const todo = posicionesDe(m.db), suyo = posicionesDe(ve);
  const dif = [...todo.values()].filter((p) => m.db.depositos.some((d) => Math.abs((p.porDeposito[d.id]?.disponible ?? 0) - (suyo.get(p.producto.id)?.porDeposito[d.id]?.disponible ?? 0)) > 0.001));
  check("El stock disponible que ve es el real", dif.length === 0, dif.slice(0, 3).map((p) => p.producto.nombre).join(" · "));
  const res = verificarIntegridad(m.db);
  check("Integridad", res.ok, res.chequeos.filter((c) => !c.ok).map((c) => c.errores[0]).join(" | "));
}

if (fallas) {
  console.error(`\n✘ ${fallas} verificaciones fallaron.\n`);
  process.exit(1);
}
console.log("\n✔ Todos los flujos verificados.\n");
