/**
 * Reunión con los dueños (07/12/2026) contra la base real: los cambios pedidos punto por punto.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/server/db-base";
import { invalidarCache, obtenerEstado } from "@/server/estado";
import { confirmarOC, modificarOC, recibirMercaderia } from "@/server/servicios/compras";
import type { ItemOC, Usuario } from "@/domain/types";

const HOLCIM = "prod_50104";
const estado = async () => {
  invalidarCache();
  return (await obtenerEstado()).db;
};
let dueno: Usuario;
const hoy = new Date().toISOString();

beforeAll(async () => {
  dueno = (await estado()).usuarios.find((u) => u.rol === "DUENO" && u.activo)!;
});
afterAll(async () => {
  await prisma.$disconnect();
});

describe("2 · Modificar una orden de compra confirmada", () => {
  it("corrige cantidades y costos, agrega y quita lo pendiente y ajusta la factura de lo recibido", async () => {
    const db = await estado();
    const [otro, tercero] = db.productos.filter((p) => p.activo && p.id !== HOLCIM);
    const prov = db.proveedores.find((p) => p.activo)!;
    const base = { proveedorId: prov.id, circuito: 1 as const, origen: "NUEVA" as const, depositoDestinoId: "dep_central", sucursalId: "suc_central", fechaEmision: hoy, fechaEntregaEstimada: hoy };
    const r = await confirmarOC(dueno, { ...base, items: [{ id: "a", productoId: HOLCIM, cantidadPedida: 10, cantidadRecibida: 0, costoUnitario: 100, descuentoPct: 0 }, { id: "b", productoId: otro.id, cantidadPedida: 5, cantidadRecibida: 0, costoUnitario: 50, descuentoPct: 0 }] });
    expect(r.ok, r.ok ? "" : r.error).toBe(true);
    const ocId = (r as { data: string }).data;
    const oc = (await estado()).ordenesCompra.find((o) => o.id === ocId)!;
    const itA = oc.items.find((i) => i.productoId === HOLCIM)!;
    const rec = await recibirMercaderia(dueno, { ordenCompraId: ocId, remitoProveedor: "R 0001-99", fecha: hoy, depositoId: "dep_central", items: [{ itemOCId: itA.id, cantidad: 4, costoUnitario: 100, diferencia: "OK" }] });
    expect(rec.ok, rec.ok ? "" : rec.error).toBe(true);
    const costoAntes = (await estado()).productos.find((p) => p.id === HOLCIM)!.costoUltimo;
    expect(costoAntes).toBe(100);

    const items = (await estado()).ordenesCompra.find((o) => o.id === ocId)!.items;
    const a = items.find((i) => i.productoId === HOLCIM)!;
    // Lo recibido no se quita ni se pide por debajo.
    const sinA = await modificarOC(dueno, ocId, { ...base, items: items.filter((i) => i.id !== a.id) });
    expect(sinA.ok).toBe(false);
    const menos = await modificarOC(dueno, ocId, { ...base, items: items.map((i) => (i.id === a.id ? { ...i, cantidadPedida: 3 } : i)) });
    expect(menos.ok).toBe(false);
    const otroProv = await modificarOC(dueno, ocId, { ...base, proveedorId: db.proveedores.find((p) => p.id !== prov.id)!.id, items });
    expect(otroProv.ok).toBe(false);

    // Costo corregido de lo recibido, se quita lo pendiente y se agrega lo que faltaba.
    const nuevos: ItemOC[] = [{ ...a, cantidadPedida: 6, costoUnitario: 120 }, { id: "c", productoId: tercero.id, cantidadPedida: 3, cantidadRecibida: 99, costoUnitario: 10, descuentoPct: 0 }];
    const m = await modificarOC(dueno, ocId, { ...base, items: nuevos });
    expect(m.ok, m.ok ? "" : m.error).toBe(true);
    const db2 = await estado();
    const oc2 = db2.ordenesCompra.find((o) => o.id === ocId)!;
    expect(oc2.estado).toBe("RECIBIDA_PARCIAL");
    expect(oc2.items.map((i) => i.productoId).sort()).toEqual([HOLCIM, tercero.id].sort());
    expect(oc2.items.find((i) => i.productoId === tercero.id)!.cantidadRecibida).toBe(0);
    expect(oc2.total).toBeCloseTo((6 * 120 + 3 * 10) * 1.21, 2);
    const rcp = db2.recepciones.find((x) => x.ordenCompraId === ocId)!;
    const fac = db2.comprobantes.find((c) => c.id === rcp.comprobanteId)!;
    expect(fac.total).toBeCloseTo(4 * 120 * 1.21, 2);
    expect(fac.saldoPendiente).toBeCloseTo(fac.total, 2);
    expect(db2.productos.find((p) => p.id === HOLCIM)!.costoUltimo).toBe(120);
    // En la base quedó igual que en memoria.
    const enBase = await prisma.comprobante.findUnique({ where: { id: fac.id } });
    expect(Number(enBase?.total)).toBeCloseTo(fac.total, 2);

    // Pedir justo lo recibido cierra la orden.
    const cierre = await modificarOC(dueno, ocId, { ...base, items: [{ ...oc2.items.find((i) => i.productoId === HOLCIM)!, cantidadPedida: 4 }] });
    expect(cierre.ok, cierre.ok ? "" : cierre.error).toBe(true);
    expect((await estado()).ordenesCompra.find((o) => o.id === ocId)!.estado).toBe("RECIBIDA");
  });
});

describe("3 · Saldo a favor de una devolución y devolución al modificar una venta", () => {
  it("la nota de crédito se descuenta sola de la deuda y lo que sobra queda a favor para la próxima venta", async () => {
    const { crearVenta, registrarDevolucion, modificarVenta } = await import("@/server/servicios/ventas");
    const { crearAjuste } = await import("@/server/servicios/stock");
    const { posicionesDe } = await import("@/store/calculos");
    const disp = posicionesDe(await estado()).get(HOLCIM)?.porDeposito["dep_central"]?.disponible ?? 0;
    const aj = await crearAjuste(dueno, { depositoId: "dep_central", items: [{ productoId: HOLCIM, cantidad: Math.max(0, -disp) + 50, signo: 1, motivo: "SOBRANTE" }], observacion: "Prueba reunión" });
    expect(aj.ok).toBe(true);
    const cli = "cli_bencen";
    const venta = (cantidad: number) =>
      crearVenta(dueno, { clienteId: cli, sucursalId: "suc_central", depositoId: "dep_central", fecha: hoy, circuito: 2, origen: "NUEVA", formaPago: "CUENTA_CORRIENTE", items: [{ productoId: HOLCIM, obraId: "obra_bencen_1", cantidad, precioUnitario: 1000 }], descuentoPct: 0, pendienteEntrega: false, modalidadEntrega: "RETIRA" }, { excepcionCredito: true }, { retiraAhora: true, facturar: true });
    // Venta A cobrada entera (su NC no tiene dónde aplicarse) y venta B en cuenta corriente.
    const a = await venta(5);
    expect(a.ok, a.ok ? "" : a.error).toBe(true);
    const npA = (a as { data: { npId: string; facturaId: string } }).data;
    const db0 = await estado();
    const { registrarCobranza } = await import("@/server/servicios/finanzas");
    const cob = await registrarCobranza(dueno, { clienteId: cli, circuito: 2, fecha: hoy, sucursalId: "suc_central", medios: [{ medio: "EFECTIVO", importe: 5000, cajaId: db0.cajas[0]?.id }], imputaciones: [{ comprobanteId: npA.facturaId, importe: 5000 }] });
    expect(cob.ok, cob.ok ? "" : cob.error).toBe(true);
    const deudaAntes = (await estado()).comprobantes.filter((c) => c.clienteId === cli && c.estado !== "ANULADO" && c.saldoPendiente > 0.009);
    const debiaAntes = deudaAntes.reduce((x, c) => x + c.saldoPendiente, 0);
    const npAObj = (await estado()).notasPedido.find((n) => n.id === npA.npId)!;
    const dev = await registrarDevolucion(dueno, { notaPedidoId: npA.npId, items: [{ itemId: npAObj.items[0].id, cantidad: 2 }], motivo: "Prueba" });
    expect(dev.ok, dev.ok ? "" : dev.error).toBe(true);
    const d = (dev as { data: { aplicadoDeuda?: number; aFavor?: number } }).data;
    const db1 = await estado();
    const debiaDespues = db1.comprobantes.filter((c) => c.clienteId === cli && c.estado !== "ANULADO" && c.saldoPendiente > 0.009).reduce((x, c) => x + c.saldoPendiente, 0);
    // $2.000 de NC: se descuentan de lo que debía (hasta donde alcance) y el resto queda a favor.
    expect((d.aplicadoDeuda ?? 0) + (d.aFavor ?? 0)).toBeCloseTo(2000, 2);
    expect(debiaAntes - debiaDespues).toBeCloseTo(d.aplicadoDeuda ?? 0, 2);
    if (debiaAntes > 2000) expect(d.aplicadoDeuda).toBeCloseTo(2000, 2);

    // Modificar una venta entregada y facturada bajando la cantidad: devolución automática.
    const b = await venta(4);
    expect(b.ok, b.ok ? "" : b.error).toBe(true);
    const npB = (await estado()).notasPedido.find((n) => n.id === (b as { data: { npId: string } }).data.npId)!;
    const stockAntes = (await estado()).stock.find((s) => s.productoId === HOLCIM && s.depositoId === "dep_central")!.cantidadFisica;
    const m = await modificarVenta(dueno, npB.id, { items: [{ id: npB.items[0].id, productoId: HOLCIM, obraId: "obra_bencen_1", cantidad: 1, precioUnitario: 1000 }] });
    expect(m.ok, m.ok ? "" : m.error).toBe(true);
    const db2 = await estado();
    const np2 = db2.notasPedido.find((n) => n.id === npB.id)!;
    expect(np2.items[0].devueltos).toBe(3);
    expect(np2.items[0].entregados).toBe(1);
    expect(db2.stock.find((s) => s.productoId === HOLCIM && s.depositoId === "dep_central")!.cantidadFisica).toBeCloseTo(stockAntes + 3, 3);
    const nc = db2.comprobantes.find((c) => c.tipo === "NOTA_CREDITO" && c.notaPedidoId === npB.id)!;
    expect(nc.total).toBeCloseTo(3000, 2);
    // Quitar la línea del todo (lo que queda entregado) también se devuelve solo.
    const m2 = await modificarVenta(dueno, npB.id, { items: [] as never[] });
    expect(m2.ok).toBe(false); // sin artículos: para eso está Anular
  });
});

describe("5 y 6 · Materiales sueltos y presentaciones", () => {
  it("un bolsón de 900 kg arma desde la arena a granel: baja el granel y sube el bolsón; desarmar lo devuelve", async () => {
    const { guardarProducto } = await import("@/server/servicios/catalogo");
    const { armarPresentaciones, crearAjuste } = await import("@/server/servicios/stock");
    const db = await estado();
    const arena = db.productos.find((p) => p.id === "prod_10102")!;
    const bolson = db.productos.find((p) => p.id === "prod_10127")!;
    const sinMeta = (p: typeof arena) => {
      const r: Partial<typeof arena> = { ...p };
      delete r.id;
      delete r.creadoEn;
      delete r.actualizadoEn;
      return r as Omit<typeof arena, "id" | "creadoEn" | "actualizadoEn">;
    };
    const datosArena = sinMeta(arena);
    const datosBolson = sinMeta(bolson);
    // Arena en m³ que pesa 1.400 kg y además se vende por "batea" (30 TN).
    const g1 = await guardarProducto(dueno, { ...datosArena, pesoKg: 1400, conversiones: [{ unidad: "PALLET", equivale: 10 }] }, arena.id);
    expect(g1.ok, g1.ok ? "" : g1.error).toBe(true);
    // Una presentación de sí misma o sin contenido se rechaza.
    expect((await guardarProducto(dueno, { ...datosBolson, presentacionDeId: bolson.id, presentacionCantidad: 900, presentacionUnidad: "KG" }, bolson.id)).ok).toBe(false);
    expect((await guardarProducto(dueno, { ...datosBolson, presentacionDeId: arena.id }, bolson.id)).ok).toBe(false);
    const g2 = await guardarProducto(dueno, { ...datosBolson, presentacionDeId: arena.id, presentacionCantidad: 900, presentacionUnidad: "KG" }, bolson.id);
    expect(g2.ok, g2.ok ? "" : g2.error).toBe(true);
    let db2 = await estado();
    expect(db2.productos.find((p) => p.id === arena.id)!.conversiones).toEqual([{ unidad: "PALLET", equivale: 10 }]);
    expect(db2.productos.find((p) => p.id === bolson.id)!.presentacionDeId).toBe(arena.id);

    // Granel suficiente en el depósito central.
    const fis = (d: typeof db2, id: string) => d.stock.find((s) => s.productoId === id && s.depositoId === "dep_central")?.cantidadFisica ?? 0;
    if (fis(db2, arena.id) < 10)
      await crearAjuste(dueno, { depositoId: "dep_central", items: [{ productoId: arena.id, cantidad: 20, signo: 1, motivo: "SOBRANTE" }], observacion: "test sueltos" });
    db2 = await estado();
    const granel0 = fis(db2, arena.id);
    const bolsones0 = fis(db2, bolson.id);
    const r = await armarPresentaciones(dueno, { depositoId: "dep_central", materialId: arena.id, items: [{ productoId: bolson.id, cantidad: 7 }] });
    expect(r.ok, r.ok ? "" : r.error).toBe(true);
    let db3 = await estado();
    // 7 × 900 kg = 6,3 t = 4,5 m³
    expect(fis(db3, arena.id)).toBeCloseTo(granel0 - 4.5, 3);
    expect(fis(db3, bolson.id)).toBeCloseTo(bolsones0 + 7, 3);
    // No se arma más de lo que hay a granel.
    const mucho = await armarPresentaciones(dueno, { depositoId: "dep_central", materialId: arena.id, items: [{ productoId: bolson.id, cantidad: 100000 }] });
    expect(mucho.ok).toBe(false);
    // Desarmar vuelve al granel.
    const d = await armarPresentaciones(dueno, { depositoId: "dep_central", materialId: arena.id, items: [{ productoId: bolson.id, cantidad: 7 }], desarmar: true });
    expect(d.ok, d.ok ? "" : d.error).toBe(true);
    db3 = await estado();
    expect(fis(db3, arena.id)).toBeCloseTo(granel0, 3);
    expect(fis(db3, bolson.id)).toBeCloseTo(bolsones0, 3);

    // Quitar la presentación y las conversiones deja los campos vacíos (Json NULL).
    const g3 = await guardarProducto(dueno, { ...datosArena, conversiones: [] }, arena.id);
    expect(g3.ok, g3.ok ? "" : g3.error).toBe(true);
    const g4 = await guardarProducto(dueno, { ...datosBolson }, bolson.id);
    expect(g4.ok, g4.ok ? "" : g4.error).toBe(true);
    const db4 = await estado();
    expect(db4.productos.find((p) => p.id === arena.id)!.conversiones).toBeUndefined();
    expect(db4.productos.find((p) => p.id === bolson.id)!.presentacionDeId).toBeUndefined();
  });
});

describe("13 · Cambiar la fecha de una factura", () => {
  it("mueve la factura (y su vencimiento) con la venta, los remitos y los recibos del mismo día; no acepta fechas futuras", async () => {
    const { cambiarFechaComprobante } = await import("@/server/servicios/ventas");
    const db = await estado();
    const dia = (iso: string) => new Date(new Date(iso).getTime() - 3 * 3_600_000).toISOString().slice(0, 10);
    const f = db.comprobantes.find((c) => {
      if (c.tipo !== "FACTURA" || c.estado === "ANULADO" || c.arcaEstado === "AUTORIZADO" || !c.notaPedidoId) return false;
      const np = db.notasPedido.find((n) => n.id === c.notaPedidoId);
      return !!np && np.estado !== "ANULADA" && dia(np.fecha) === dia(c.fecha);
    })!;
    expect(f).toBeTruthy();
    const np = db.notasPedido.find((n) => n.id === f.notaPedidoId)!;
    const recibos = db.cobranzas.filter((c) => !c.anulado && dia(c.fecha) === dia(f.fecha) && c.imputaciones.length > 0 && c.imputaciones.every((i) => i.comprobanteId === f.id));
    const nueva = new Date(new Date(f.fecha).getTime() - 3 * 86_400_000);
    const nuevaDia = dia(nueva.toISOString());
    const futura = await cambiarFechaComprobante(dueno, f.id, "2099-01-01", true);
    expect(futura.ok).toBe(false);
    const r = await cambiarFechaComprobante(dueno, f.id, nuevaDia, true);
    expect(r.ok, r.ok ? "" : r.error).toBe(true);
    const db2 = await estado();
    const f2 = db2.comprobantes.find((c) => c.id === f.id)!;
    expect(dia(f2.fecha)).toBe(nuevaDia);
    if (f.vencimiento) expect(new Date(f2.vencimiento!).getTime() - new Date(f.vencimiento).getTime()).toBe(-3 * 86_400_000);
    expect(dia(db2.notasPedido.find((n) => n.id === np.id)!.fecha)).toBe(nuevaDia);
    for (const rc of recibos) expect(dia(db2.cobranzas.find((c) => c.id === rc.id)!.fecha)).toBe(nuevaDia);
    // Volver a la fecha original deja todo como estaba.
    const atras = await cambiarFechaComprobante(dueno, f.id, dia(f.fecha), true);
    expect(atras.ok, atras.ok ? "" : atras.error).toBe(true);
    expect((await estado()).comprobantes.find((c) => c.id === f.id)!.fecha).toBe(f.fecha);
  });
});

describe("7, 8, 9 y 11 · Multiempresa, bancos, caja en dólares y tesorería", () => {
  it("la venta lleva la razón social elegida a mano, el cobro entra al banco elegido y la tesorería lo refleja", async () => {
    const { guardarRazonSocial, guardarBanco, eliminarBanco } = await import("@/server/servicios/configuracion");
    const { crearVenta } = await import("@/server/servicios/ventas");
    const { guardarCaja, registrarCobranza, registrarMovimientoBanco, transferenciaTesoreria, anularMovimientoBanco, registrarConciliacion } = await import("@/server/servicios/finanzas");
    const { generarCUIT } = await import("@/domain/cuit");
    const { movimientosDeBanco, saldoBanco } = await import("@/domain/tesoreria");
    const { saldoCaja } = await import("@/domain/caja");
    const sufijo = Date.now().toString(36);
    const rs = await guardarRazonSocial(dueno, { nombre: `San Cayetano ${sufijo}`, cuit: generarCUIT("30", 70000000 + (Date.now() % 9_999_999)), condicionIVA: "RI", activa: true });
    expect(rs.ok, rs.ok ? "" : rs.error).toBe(true);
    const rsId = (rs as { data: string }).data;
    const bco = await guardarBanco(dueno, { nombre: `Banco prueba ${sufijo}`, saldoInicial: 1000, activo: true });
    expect(bco.ok, bco.ok ? "" : bco.error).toBe(true);
    const bcoId = (bco as { data: string }).data;

    const db = await estado();
    const cli = db.clientes.find((c) => c.activo)!.id;
    const prod = db.stock.find((s) => s.depositoId === "dep_central" && s.cantidadFisica >= 5 && db.productos.some((p) => p.id === s.productoId && p.activo))!.productoId;
    const venta = { clienteId: cli, sucursalId: "suc_central", depositoId: "dep_central", fecha: hoy, circuito: 2 as const, origen: "NUEVA" as const, descuentoPct: 0, pendienteEntrega: false, modalidadEntrega: "RETIRA" as const, items: [{ productoId: prod, cantidad: 1, precioUnitario: 2000 }] };
    const v = await crearVenta(dueno, { ...venta, formaPago: "CONTADO", razonSocialId: rsId }, { forzarSinDisponible: true, excepcionCredito: true }, { retiraAhora: true, facturar: true, cobro: { medios: [{ medio: "TRANSFERENCIA", importe: 2000, bancoId: bcoId }] } });
    expect(v.ok, v.ok ? "" : v.error).toBe(true);
    const { facturaId, reciboId } = (v as { data: { facturaId?: string; reciboId?: string } }).data;
    let db2 = await estado();
    expect(db2.comprobantes.find((c) => c.id === facturaId)?.razonSocialId).toBe(rsId);
    const rc = db2.cobranzas.find((c) => c.id === reciboId)!;
    expect(rc.razonSocialId).toBe(rsId);
    expect(rc.medios[0]).toMatchObject({ bancoId: bcoId, razonSocialId: rsId });
    const banco = () => db2.bancos.find((b) => b.id === bcoId)!;
    expect(saldoBanco(banco(), movimientosDeBanco(db2, bcoId))).toBe(3000);
    expect((await eliminarBanco(dueno, bcoId)).ok).toBe(false);

    // Impuesto, depósito de efectivo y su anulación (las dos patas).
    expect((await registrarMovimientoBanco(dueno, { bancoId: bcoId, fecha: hoy, tipo: "EGRESO", importe: 12, concepto: "Ley 25413" })).ok).toBe(true);
    const caja = db2.cajas.find((c) => c.activa && c.moneda !== "USD")!;
    const cajaAntes = saldoCaja(caja.id, "ARS", db2.movimientosCaja);
    const dep = await transferenciaTesoreria(dueno, { tipo: "DEPOSITO", fecha: hoy, importe: Math.min(500, Math.max(1, Math.floor(cajaAntes))), destinoBancoId: bcoId, cajaId: caja.id });
    if (cajaAntes >= 1) {
      expect(dep.ok, dep.ok ? "" : dep.error).toBe(true);
      db2 = await estado();
      const mov = db2.movimientosBanco.find((m) => m.grupoId === (dep as { data: string }).data)!;
      expect((await anularMovimientoBanco(dueno, mov.id, "prueba")).ok).toBe(true);
    }
    db2 = await estado();
    expect(saldoBanco(banco(), movimientosDeBanco(db2, bcoId))).toBe(2988);
    expect(saldoCaja(caja.id, "ARS", db2.movimientosCaja)).toBeCloseTo(cajaAntes, 2);

    // Conciliación: coinciden cobro e impuesto; la comisión se registra.
    const c = await registrarConciliacion(dueno, { bancoId: bcoId, archivoNombre: "extracto.csv", lineas: [{ fecha: hoy, descripcion: "TRANSF RECIBIDA", importe: 2000 }, { fecha: hoy, descripcion: "IMP LEY 25413", importe: -12 }, { fecha: hoy, descripcion: "COMISION", importe: -300 }], registrar: [{ indice: 2 }] });
    expect(c.ok, c.ok ? "" : c.error).toBe(true);
    expect((c as { data: { coinciden: number; registrados: number } }).data).toMatchObject({ coinciden: 2, registrados: 1 });
    db2 = await estado();
    expect(saldoBanco(banco(), movimientosDeBanco(db2, bcoId))).toBe(2688);

    // Caja chica en dólares: US$ 100 × 1.650 cancelan una factura de $ 165.000.
    const cu = await guardarCaja(dueno, { nombre: `Caja USD ${sufijo}`, moneda: "USD", activa: true });
    expect(cu.ok, cu.ok ? "" : cu.error).toBe(true);
    const cajaUsd = (cu as { data: string }).data;
    const v2 = await crearVenta(dueno, { ...venta, formaPago: "CUENTA_CORRIENTE", items: [{ productoId: prod, cantidad: 1, precioUnitario: 165_000 }] }, { forzarSinDisponible: true, excepcionCredito: true }, { retiraAhora: true, facturar: true });
    expect(v2.ok, v2.ok ? "" : v2.error).toBe(true);
    const f2 = (v2 as { data: { facturaId: string } }).data.facturaId;
    const cob = await registrarCobranza(dueno, { clienteId: cli, circuito: 2, fecha: hoy, medios: [{ medio: "EFECTIVO", importe: 0, moneda: "USD", importeME: 100, tipoCambio: 1650, cajaId: cajaUsd }], imputaciones: [{ comprobanteId: f2, importe: 165_000 }] });
    expect(cob.ok, cob.ok ? "" : cob.error).toBe(true);
    db2 = await estado();
    expect(db2.comprobantes.find((x) => x.id === f2)?.saldoPendiente).toBe(0);
    expect(saldoCaja(cajaUsd, "USD", db2.movimientosCaja)).toBe(100);
    expect(db2.movimientosCaja.find((m) => m.cajaId === cajaUsd)?.tipoCambio).toBe(1650);
  });
});

describe("Préstamos, calendario de vencimientos, cheques rechazados y sucursales (08/12/2026)", () => {
  it("el préstamo se guarda con su cuadro, sus cuotas bajan el banco y van al calendario; los pagos programados y el rechazo de un cheque quedan conectados", async () => {
    const { guardarBanco, guardarSucursal, eliminarSucursal } = await import("@/server/servicios/configuracion");
    const { guardarPrestamo, anularPrestamo, guardarVencimiento, pagarVencimiento, anularPagoVencimiento, registrarCobranza, cambiarEstadoCheque } = await import("@/server/servicios/finanzas");
    const { movimientosDeBanco, saldoBanco } = await import("@/domain/tesoreria");
    const { calendarioVencimientos } = await import("@/domain/vencimientos");
    const { posicionFinanciera } = await import("@/domain/posicion");
    const sufijo = Date.now().toString(36);
    const d = (n: number) => new Date(Date.now() + n * 86400000).toISOString();
    const b = await guardarBanco(dueno, { nombre: `BAPRO ${sufijo}`, saldoInicial: 50_000, saldoInicialFecha: d(-90), activo: true });
    expect(b.ok, b.ok ? "" : b.error).toBe(true);
    const bco = (b as { data: string }).data;
    const saldo = async (hasta = d(0)) => {
      const db = await estado();
      return saldoBanco(db.bancos.find((x) => x.id === bco)!, movimientosDeBanco(db, bco, hasta), hasta);
    };

    const p = await guardarPrestamo(dueno, { bancoId: bco, descripcion: `Préstamo ${sufijo}`, capital: 30_000, tasaNominalAnual: 36.5, sistema: "ALEMAN", cantidadCuotas: 3, fechaOtorgamiento: d(-40), fechaPrimeraCuota: d(-10), acreditar: true });
    expect(p.ok, p.ok ? "" : p.error).toBe(true);
    const pid = (p as { data: string }).data;
    let db = await estado();
    const pre = db.prestamos.find((x) => x.id === pid)!;
    expect(pre.cuotas.map((c) => c.capital)).toEqual([10_000, 10_000, 10_000]);
    expect(pre.tasaNominalAnual).toBe(36.5);
    expect(db.movimientosBanco.find((m) => m.id === pre.acreditacionId)).toMatchObject({ importe: 30_000, referenciaTipo: "PRESTAMO", referenciaId: pid });
    expect(await saldo()).toBe(50_000 + 30_000 - pre.cuotas[0].importe);
    expect(calendarioVencimientos(db, d(0)).filter((i) => i.tipo === "CUOTA_PRESTAMO" && i.href.includes(pid))).toHaveLength(3);

    const v = await guardarVencimiento(dueno, { fecha: d(1), concepto: `Alquiler ${sufijo}`, categoria: "Alquiler", importe: 7_000, medio: "BANCO", bancoId: bco, repetir: { cada: "MENSUAL", veces: 2 } });
    expect(v.ok, v.ok ? "" : v.error).toBe(true);
    const vid = (v as { data: string }).data;
    const antes = await saldo(d(2));
    expect((await pagarVencimiento(dueno, vid, { fecha: d(2), importe: 7_000 })).ok).toBe(false);
    expect((await pagarVencimiento(dueno, vid, { fecha: d(0), importe: 7_000 })).ok).toBe(true);
    expect(await saldo(d(2))).toBe(antes - 7_000);
    db = await estado();
    expect(db.vencimientos.find((x) => x.id === vid)).toMatchObject({ estado: "PAGADO", importePagado: 7_000 });
    expect((await anularPagoVencimiento(dueno, vid)).ok).toBe(true);
    expect(await saldo(d(2))).toBe(antes);

    // Cheque rechazado → nota de débito al cliente.
    const cli = db.clientes.find((c) => c.activo)!;
    const rc = await registrarCobranza(dueno, { clienteId: cli.id, circuito: 2, fecha: d(0), medios: [{ medio: "CHEQUE", importe: 1_234, banco: "Galicia", numeroCheque: `R${sufijo}`, fechaCobro: d(5) }], imputaciones: [] });
    expect(rc.ok, rc.ok ? "" : rc.error).toBe(true);
    db = await estado();
    const ch = db.cheques.find((c) => c.numero === `R${sufijo}`)!;
    expect((await cambiarEstadoCheque(dueno, ch.id, "RECHAZADO")).ok).toBe(true);
    db = await estado();
    const chR = db.cheques.find((c) => c.id === ch.id)!;
    expect(chR.fechaRechazo).toBeTruthy();
    expect(db.comprobantes.find((c) => c.id === chR.notaDebitoId)).toMatchObject({ tipo: "NOTA_DEBITO", total: 1_234, saldoPendiente: 1_234, clienteId: cli.id });
    expect(posicionFinanciera(db, d(0)).rechazados.lista.some((r) => r.cheque.id === ch.id)).toBe(true);
    expect((await cambiarEstadoCheque(dueno, ch.id, "EN_CARTERA")).ok).toBe(true);
    db = await estado();
    expect(db.comprobantes.find((c) => c.id === chR.notaDebitoId)?.estado).toBe("ANULADO");

    expect((await anularPrestamo(dueno, pid, "prueba")).ok).toBe(true);
    expect(await saldo()).toBe(50_000);

    // Sucursal nueva sin uso: se crea y se elimina desde el módulo.
    const pv = String(9000 + (Date.now() % 999));
    const s = await guardarSucursal(dueno, { nombre: `Sucursal ${sufijo}`, direccion: "", telefono: "", puntoVenta: pv, puntoVentaRemito: pv, depositoNombre: "", depositoDireccion: "", posiciones: [] });
    expect(s.ok, s.ok ? "" : s.error).toBe(true);
    const sid = (s as { data: string }).data;
    db = await estado();
    const dep = db.sucursales.find((x) => x.id === sid)!.depositoId;
    expect(db.depositos.some((x) => x.id === dep)).toBe(true);
    const e = await eliminarSucursal(dueno, sid);
    expect(e.ok, e.ok ? "" : e.error).toBe(true);
    db = await estado();
    expect(db.sucursales.some((x) => x.id === sid) || db.depositos.some((x) => x.id === dep) || db.stock.some((x) => x.depositoId === dep)).toBe(false);
    expect((await eliminarSucursal(dueno, "suc_central")).ok).toBe(false);
  });
});

describe("Lista de pagos y lista de cobros (08/12/2026)", () => {
  it("cobrar con comisión entra al banco lo acreditado y cancela la deuda completa; pagar desde la lista crea la OP y el egreso; todo se deshace", async () => {
    const { guardarBanco } = await import("@/server/servicios/configuracion");
    const { cargarSaldoInicial, cobrarDesdeLista, pagarDesdeLista, guardarVencimiento, anularCobranza, anularPagoProveedor, anularPagoVencimiento } = await import("@/server/servicios/finanzas");
    const { movimientosDeBanco, saldoBanco } = await import("@/domain/tesoreria");
    const { listaCobros, listaPagos } = await import("@/domain/listas");
    const sufijo = Date.now().toString(36);
    const d = (n: number) => new Date(Date.now() + n * 86400000).toISOString();
    const b = await guardarBanco(dueno, { nombre: `Lista ${sufijo}`, saldoInicial: 1_000_000, saldoInicialFecha: d(-30), activo: true });
    expect(b.ok, b.ok ? "" : b.error).toBe(true);
    const bco = (b as { data: string }).data;
    const saldo = async () => {
      const db = await estado();
      return saldoBanco(db.bancos.find((x) => x.id === bco)!, movimientosDeBanco(db, bco, d(0)), d(0));
    };
    let db = await estado();
    const cli = db.clientes.find((c) => c.activo)!;
    const prov = db.proveedores.find((p) => p.activo)!;
    const si = await cargarSaldoInicial(dueno, { tipo: "cliente", entidadId: cli.id, importe: 50_000, fecha: d(-10), circuito: 1, vencimiento: d(-1) });
    expect(si.ok, si.ok ? "" : si.error).toBe(true);
    const deuda = (si as { data: { comprobanteId: string } }).data.comprobanteId;
    const sp = await cargarSaldoInicial(dueno, { tipo: "proveedor", entidadId: prov.id, importe: 30_000, fecha: d(-10), circuito: 1, vencimiento: d(2) });
    const deudaProv = (sp as { data: { comprobanteId: string } }).data.comprobanteId;
    db = await estado();
    expect(listaCobros(db, d(0)).pendientes.find((x) => x.refId === deuda)).toMatchObject({ plazo: "VENCIDO", importe: 50_000 });
    expect(listaPagos(db, d(0)).pendientes.find((x) => x.refId === deudaProv)).toMatchObject({ plazo: "SEMANA", importe: 30_000 });

    const s0 = await saldo();
    const c = await cobrarDesdeLista(dueno, { fecha: d(0), destino: { tipo: "BANCO", bancoId: bco }, items: [{ tipo: "COMPROBANTE", id: deuda, importe: 50_000, comision: 250 }] });
    expect(c.ok, c.ok ? "" : c.error).toBe(true);
    expect(await saldo()).toBe(s0 + 49_750);
    db = await estado();
    expect(db.comprobantes.find((x) => x.id === deuda)?.saldoPendiente).toBe(0);
    const rc = db.cobranzas.find((x) => x.numero === (c as { data: { documentos: string[] } }).data.documentos[0])!;
    expect(rc.medios.map((m) => m.medio).sort()).toEqual(["COMISION", "TRANSFERENCIA"]);

    const v = await guardarVencimiento(dueno, { fecha: d(1), concepto: `Luz ${sufijo}`, categoria: "Servicios", importe: 12_000, medio: "BANCO", bancoId: bco });
    const vid = (v as { data: string }).data;
    const p = await pagarDesdeLista(dueno, { fecha: d(0), destino: { tipo: "BANCO", bancoId: bco }, items: [{ tipo: "FACTURA_PROVEEDOR", id: deudaProv, importe: 30_000 }, { tipo: "PROGRAMADO", id: vid, importe: 12_000 }] });
    expect(p.ok, p.ok ? "" : p.error).toBe(true);
    expect(await saldo()).toBe(s0 + 49_750 - 42_000);
    db = await estado();
    const op = db.pagosProveedores.find((x) => x.numero === (p as { data: { documentos: string[] } }).data.documentos[0])!;
    expect(op.imputaciones).toEqual([{ comprobanteId: deudaProv, importe: 30_000 }]);
    expect(db.vencimientos.find((x) => x.id === vid)?.estado).toBe("PAGADO");
    expect((await pagarDesdeLista(dueno, { fecha: d(0), destino: { tipo: "BANCO", bancoId: bco }, items: [{ tipo: "PROGRAMADO", id: vid, importe: 12_000 }] })).ok).toBe(false);

    expect((await anularCobranza(dueno, rc.id, "prueba")).ok).toBe(true);
    expect((await anularPagoProveedor(dueno, op.id, "prueba")).ok).toBe(true);
    expect((await anularPagoVencimiento(dueno, vid)).ok).toBe(true);
    expect(await saldo()).toBe(s0);
    db = await estado();
    expect(db.comprobantes.find((x) => x.id === deuda)?.saldoPendiente).toBe(50_000);
    expect(db.comprobantes.find((x) => x.id === deudaProv)?.saldoPendiente).toBe(30_000);
  });
});
