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
