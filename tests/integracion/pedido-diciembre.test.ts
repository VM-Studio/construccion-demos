/**
 * Pedido de los dueños (12/2026) contra la base real: OC confirmada en un paso, venta sin stock
 * (queda pendiente) y modificar una venta facturada (líneas nuevas + factura complementaria).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/server/db-base";
import { invalidarCache, obtenerEstado } from "@/server/estado";
import { crearVenta, modificarVenta } from "@/server/servicios/ventas";
import { confirmarOC } from "@/server/servicios/compras";
import { crearAjuste } from "@/server/servicios/stock";
import { posicionesDe } from "@/store/calculos";
import type { Usuario } from "@/domain/types";

const HOLCIM = "prod_50104";
const estado = async () => {
  invalidarCache();
  return (await obtenerEstado()).db;
};
let dueno: Usuario;
const hoy = new Date().toISOString();

beforeAll(async () => {
  dueno = (await estado()).usuarios.find((u) => u.rol === "DUENO" && u.activo)!;
  // Lo que otras pruebas dejaron vendido sin stock no tiene que dejar a HOLCIM sin disponible.
  const disp = posicionesDe(await estado()).get(HOLCIM)?.porDeposito["dep_central"]?.disponible ?? 0;
  const r = await crearAjuste(dueno, { depositoId: "dep_central", items: [{ productoId: HOLCIM, cantidad: Math.max(0, -disp) + 10, signo: 1, motivo: "SOBRANTE" }], observacion: "Prueba diciembre" });
  expect(r.ok).toBe(true);
});
afterAll(async () => {
  await prisma.$disconnect();
});

describe("OC confirmada en un paso", () => {
  it("se guarda y queda confirmada sin pasar por enviada", async () => {
    const db = await estado();
    const r = await confirmarOC(dueno, { proveedorId: db.proveedores[0].id, circuito: 1, origen: "NUEVA", depositoDestinoId: "dep_central", sucursalId: "suc_central", fechaEmision: hoy, fechaEntregaEstimada: hoy, items: [{ id: "i1", productoId: HOLCIM, cantidadPedida: 5, cantidadRecibida: 0, costoUnitario: 100, descuentoPct: 0 }] });
    expect(r.ok, r.ok ? "" : r.error).toBe(true);
    const oc = await prisma.ordenCompra.findUnique({ where: { id: (r as { data: string }).data }, select: { estado: true, numero: true } });
    expect(oc?.estado).toBe("CONFIRMADA");
  });
});

describe("Modificar una venta facturada", () => {
  it("persiste la línea nueva, los totales y la factura complementaria", async () => {
    const db = await estado();
    const otro = db.productos.find((p) => p.activo && p.id !== HOLCIM)!;
    const v = await crearVenta(dueno, { clienteId: "cli_bencen", sucursalId: "suc_central", depositoId: "dep_central", fecha: hoy, circuito: 2, origen: "NUEVA", formaPago: "CUENTA_CORRIENTE", items: [{ productoId: HOLCIM, obraId: "obra_bencen_1", cantidad: 1, precioUnitario: 1000 }], descuentoPct: 0, pendienteEntrega: false, modalidadEntrega: "RETIRA" }, { excepcionCredito: true }, { retiraAhora: true, facturar: true });
    expect(v.ok, v.ok ? "" : v.error).toBe(true);
    const npId = (v as { data: { npId: string } }).data.npId;
    const np = (await estado()).notasPedido.find((n) => n.id === npId)!;
    const disp = posicionesDe(await estado()).get(otro.id)?.porDeposito["dep_central"]?.disponible ?? 0;
    const m = await modificarVenta(dueno, npId, { items: [{ id: np.items[0].id, productoId: HOLCIM, obraId: "obra_bencen_1", cantidad: 1, precioUnitario: 1000 }, { productoId: otro.id, obraId: "obra_bencen_1", cantidad: Math.max(1, disp + 3), precioUnitario: 10 }] }, { facturar: true });
    expect(m.ok, m.ok ? "" : m.error).toBe(true);
    const res = (m as { data: { facturaId?: string; sinStock?: string[] } }).data;
    expect(res.facturaId).toBeTruthy();
    expect(res.sinStock?.length).toBe(1);
    const n2 = await prisma.notaPedido.findUnique({ where: { id: npId }, include: { items: true } });
    expect(n2?.items).toHaveLength(2);
    expect(Number(n2?.total)).toBeCloseTo(1000 + Math.max(1, disp + 3) * 10, 2);
    expect(n2?.estado).toBe("ENTREGADA_PARCIAL");
    const facturas = await prisma.comprobante.findMany({ where: { notaPedidoId: npId, tipo: "FACTURA" } });
    expect(facturas).toHaveLength(2);
    expect(facturas.reduce((a, f) => a + Number(f.total), 0)).toBeCloseTo(Number(n2?.total), 2);
    // El estado en memoria coincide con la base.
    expect((await estado()).notasPedido.find((n) => n.id === npId)?.items).toHaveLength(2);
  });
});
