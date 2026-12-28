/**
 * Corregir una venta mal cargada contra la base real (pedido 28/12/2026): remito rehecho, factura
 * interna corregida en el lugar, stock, y saldo de banco modificado a mano.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/server/db-base";
import { invalidarCache, obtenerEstado } from "@/server/estado";
import { crearVenta, modificarVenta } from "@/server/servicios/ventas";
import { rehacerRemitos } from "@/server/servicios/remitos";
import { crearAjuste } from "@/server/servicios/stock";
import { ajustarSaldoBanco } from "@/server/servicios/finanzas";
import { posicionesDe } from "@/store/calculos";
import { movimientosDeBanco, saldoBanco } from "@/domain/tesoreria";
import type { Usuario } from "@/domain/types";

const DEP = "dep_central";
const hoy = new Date().toISOString();
const estado = async () => {
  invalidarCache();
  return (await obtenerEstado()).db;
};
const ok = <T,>(r: unknown): T => {
  const x = r as { ok: true; data: T } | { ok: false; error: string };
  if (!x.ok) throw new Error(x.error);
  return x.data;
};
let dueno: Usuario;
let A: string, B: string, C: string;
const fisico = async (id: string) => (await estado()).stock.find((s) => s.productoId === id && s.depositoId === DEP)?.cantidadFisica ?? 0;

beforeAll(async () => {
  const db = await estado();
  dueno = db.usuarios.find((u) => u.rol === "DUENO" && u.activo)!;
  [A, B, C] = db.productos.filter((p) => p.activo && p.unidad === "UN" && !p.depositoSalidaId).slice(0, 3).map((p) => p.id);
  const pos = posicionesDe(db);
  ok(await crearAjuste(dueno, { depositoId: DEP, items: [A, B, C].map((productoId) => ({ productoId, cantidad: Math.max(0, -(pos.get(productoId)?.porDeposito[DEP]?.disponible ?? 0)) + 100, signo: 1 as const, motivo: "SOBRANTE" })), observacion: "Prueba corrección" }));
});
afterAll(async () => {
  await prisma.$disconnect();
});

const vender = async () =>
  ok<{ npId: string; facturaId: string; reciboId: string }>(
    await crearVenta(
      dueno,
      { clienteId: "cli_bencen", sucursalId: "suc_central", depositoId: DEP, fecha: hoy, circuito: 2, origen: "NUEVA", formaPago: "CONTADO", items: [{ productoId: A, cantidad: 40, precioUnitario: 100 }, { productoId: B, cantidad: 28, precioUnitario: 200 }], descuentoPct: 0, pendienteEntrega: false, modalidadEntrega: "RETIRA" },
      { excepcionCredito: true },
      { retiraAhora: true, facturar: true, cobro: { medios: [{ medio: "EFECTIVO", importe: 9600 }] } },
    ),
  );

describe("Corregir una venta entregada y cobrada", () => {
  it("cambia un artículo: queda un solo remito vigente, la NP y la factura corregidas y el stock exacto", async () => {
    const antes = [await fisico(A), await fisico(B), await fisico(C)];
    const v = await vender();
    const np = (await estado()).notasPedido.find((n) => n.id === v.npId)!;
    const l = np.items.find((i) => i.productoId === A)!;
    const r = ok<{ remitoNumero: string }>(await modificarVenta(dueno, v.npId, { items: [{ id: l.id, productoId: A, cantidad: 40, precioUnitario: 100 }, { productoId: C, cantidad: 28, precioUnitario: 150 }] }, { corregir: true, entregarAhora: true, facturar: true }));
    const items = await prisma.itemNP.findMany({ where: { notaPedidoId: v.npId } });
    expect(items.map((i) => i.productoId).sort()).toEqual([A, C].sort());
    const rem = await prisma.remito.findMany({ where: { notaPedidoId: v.npId }, include: { items: true } });
    expect(rem.filter((x) => x.estado === "ANULADO")).toHaveLength(1);
    const vig = rem.filter((x) => x.estado !== "ANULADO");
    expect(vig.map((x) => [x.numero, x.tipo, x.estado])).toEqual([[r.remitoNumero, "VENTA", "HECHO"]]);
    expect(vig[0].items.map((i) => i.productoId).sort()).toEqual([A, C].sort());
    expect([await fisico(A), await fisico(B), await fisico(C)]).toEqual([antes[0] - 40, antes[1], antes[2] - 28]);
    const f = await prisma.comprobante.findUnique({ where: { id: v.facturaId! }, include: { items: true } });
    expect(f?.items.map((i) => i.productoId).sort()).toEqual([A, C].sort());
    // Pagó 9600 y la venta quedó en 8200: la diferencia es a favor.
    expect(Number(f?.total)).toBe(8200);
    expect(Number(f?.saldoPendiente)).toBe(0);
    const rc = await prisma.recibo.findUnique({ where: { id: v.reciboId! } });
    expect(Number(rc?.saldoAFavor)).toBe(1400);
    // El estado en memoria coincide con la base.
    expect((await estado()).notasPedido.find((n) => n.id === v.npId)?.total).toBe(8200);
  });

  it("«Rehacer remito» junta el remito, la devolución y lo que faltaba en uno solo", async () => {
    const v = await vender();
    const l = (await estado()).notasPedido.find((n) => n.id === v.npId)!.items.find((i) => i.productoId === A)!;
    ok(await modificarVenta(dueno, v.npId, { items: [{ id: l.id, productoId: A, cantidad: 40, precioUnitario: 100 }, { productoId: C, cantidad: 5, precioUnitario: 150 }] }, {}));
    const stockC = await fisico(C);
    ok(await rehacerRemitos(dueno, v.npId, { incluirPendiente: true }));
    const vig = await prisma.remito.findMany({ where: { notaPedidoId: v.npId, estado: { not: "ANULADO" } }, include: { items: true } });
    expect(vig).toHaveLength(1);
    expect(vig[0].items.map((i) => i.productoId).sort()).toEqual([A, C].sort());
    expect(await fisico(C)).toBe(stockC - 5);
    expect((await prisma.notaPedido.findUnique({ where: { id: v.npId } }))?.estado).toBe("ENTREGADA");
  });
});

describe("Modificar el saldo de un banco", () => {
  it("queda en el importe cargado, por saldo inicial y por ajuste", async () => {
    const id = (await estado()).bancos[0].id;
    const saldo = async () => {
      const db = await estado();
      return saldoBanco(db.bancos.find((b) => b.id === id)!, movimientosDeBanco(db, id));
    };
    ok(await ajustarSaldoBanco(dueno, id, { saldo: 5000000.5, modo: "INICIAL" }));
    expect(await saldo()).toBe(5000000.5);
    ok(await ajustarSaldoBanco(dueno, id, { saldo: 4000000, modo: "AJUSTE", motivo: "extracto" }));
    expect(await saldo()).toBe(4000000);
  });
});
