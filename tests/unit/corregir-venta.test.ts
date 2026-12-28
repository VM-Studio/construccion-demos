import { beforeEach, describe, expect, it } from "vitest";
import { crearSeed } from "@/data/seed";
import { verificarIntegridad } from "@/domain/integridad";
import { movimientosConSaldoBanco, movimientosDeBanco, resumenBancos, saldoBanco } from "@/domain/tesoreria";
import { ventaNeta } from "@/domain/ventas";
import { notasVendidas } from "@/domain/metricas";
import { crearMotorMemoria } from "../../scripts/motor-memoria";

type Motor = ReturnType<typeof crearMotorMemoria>;
type R<T> = { ok: true; data: T } | { ok: false; error: string };
const ok = <T,>(r: R<T>): T => {
  if (!r.ok) throw new Error(r.error);
  return r.data;
};
const DEP = "dep_central";

let m: Motor;
let cli: string;
let A: string, B: string, C: string;

beforeEach(() => {
  m = crearMotorMemoria(crearSeed(new Date()));
  m.login("usr_felipe");
  cli = m.db.clientes.find((c) => c.activo && !m.db.comprobantes.some((x) => x.clienteId === c.id))?.id ?? "";
  if (!cli) {
    m.setDb({ ...m.db, clientes: [...m.db.clientes, { ...m.db.clientes[0], id: "cli_prueba", codigo: "C9999", razonSocial: "Prueba", limiteCredito: 0 }] });
    cli = "cli_prueba";
  }
  const comprometido = (id: string) => m.db.notasPedido.some((n) => n.estado !== "ANULADA" && n.items.some((i) => i.productoId === id && i.cantidad - i.entregados - (i.devueltos ?? 0) > 0));
  const con = m.db.productos.filter((p) => p.activo && p.unidad === "UN" && !p.depositoSalidaId && (m.db.stock.find((s) => s.productoId === p.id && s.depositoId === DEP)?.cantidadFisica ?? 0) >= 60 && !comprometido(p.id));
  [A, B, C] = con.map((p) => p.id);
  expect(C).toBeTruthy();
});

const fisico = (id: string) => m.db.stock.find((s) => s.productoId === id && s.depositoId === DEP)?.cantidadFisica ?? 0;
const np = (id: string) => m.db.notasPedido.find((n) => n.id === id)!;
const remitos = (id: string) => m.db.remitos.filter((r) => r.notaPedidoId === id);
const integro = () => {
  const mal = verificarIntegridad(m.db).chequeos.filter((c) => !c.ok);
  expect(mal.map((c) => `${c.nombre}: ${c.errores.slice(0, 3).join("; ")}`)).toEqual([]);
};
const vender = (o: { circuito?: 1 | 2; cobrar?: boolean; pendiente?: boolean; facturar?: boolean } = {}) =>
  ok(
    m.crearVenta(
      { clienteId: cli, sucursalId: "suc_central", depositoId: DEP, fecha: new Date().toISOString(), circuito: o.circuito ?? 2, origen: "NUEVA", formaPago: "CONTADO", items: [{ productoId: A, cantidad: 40, precioUnitario: 100 }, { productoId: B, cantidad: 28, precioUnitario: 200 }], descuentoPct: 0, pendienteEntrega: !!o.pendiente, modalidadEntrega: "RETIRA" },
      { excepcionCredito: true },
      { retiraAhora: !o.pendiente, facturar: o.facturar ?? true, ...(o.cobrar === false ? {} : { cobro: { medios: [{ medio: "EFECTIVO" as const, importe: 9600 }] } }) },
    ),
  );
const lineas = (id: string, f: (i: { productoId: string }) => object | null = () => ({})) =>
  ventaNeta(np(id)).items.flatMap((i) => {
    const x = f(i);
    return x ? [{ id: i.id, productoId: i.productoId, cantidad: i.cantidad, precioUnitario: i.precioUnitario, ...x }] : [];
  });

describe("corregir una venta mal cargada", () => {
  it("cambia un artículo entregado y cobrado: remito nuevo, nota de pedido y factura corregidas", () => {
    const [a0, b0, c0] = [fisico(A), fisico(B), fisico(C)];
    const v = vender();
    const viejo = remitos(v.npId)[0];
    const r = ok(m.modificarVenta(v.npId, { items: [...lineas(v.npId, (i) => (i.productoId === B ? null : {})), { productoId: C, cantidad: 28, precioUnitario: 250 }] }, { corregir: true, entregarAhora: true, facturar: true }));
    const n = np(v.npId);
    expect(n.items.map((i) => [i.productoId, i.cantidad, i.entregados])).toEqual([[A, 40, 40], [C, 28, 28]]);
    expect(n.total).toBe(11000);
    expect(n.estado).toBe("ENTREGADA");
    expect(n.pendienteEntrega).toBe(false);
    const rs = remitos(v.npId);
    expect(rs.find((x) => x.id === viejo.id)?.estado).toBe("ANULADO");
    const vig = rs.filter((x) => x.estado !== "ANULADO");
    expect(vig).toHaveLength(1);
    expect(vig[0].numero).toBe(r.remitoNumero);
    expect(vig[0].tipo).toBe("VENTA");
    expect(vig[0].items.map((i) => [i.productoId, i.cantidad])).toEqual([[A, 40], [C, 28]]);
    expect([fisico(A), fisico(B), fisico(C)]).toEqual([a0 - 40, b0, c0 - 28]);
    const f = m.db.comprobantes.find((c) => c.id === v.facturaId)!;
    expect(f.items!.map((i) => i.productoId)).toEqual([A, C]);
    expect([f.total, f.saldoPendiente, f.estado]).toEqual([11000, 1400, "PARCIAL"]);
    expect(m.db.comprobantes.filter((c) => c.notaPedidoId === v.npId)).toHaveLength(1);
    expect(m.db.devoluciones.some((d) => d.notaPedidoId === v.npId)).toBe(false);
    expect(r.facturaCorregida?.falta).toBe(1400);
    integro();
  });

  it("si baja el total, lo pagado de más queda a favor; anular después deja todo como al principio", () => {
    const antes = [fisico(A), fisico(B)];
    const v = vender();
    const r = ok(m.modificarVenta(v.npId, { items: lineas(v.npId, (i) => (i.productoId === B ? { cantidad: 10 } : {})) }, { corregir: true }));
    const f = m.db.comprobantes.find((c) => c.id === v.facturaId)!;
    expect([f.total, f.saldoPendiente, f.estado]).toEqual([6000, 0, "PAGADO"]);
    expect(r.facturaCorregida?.aFavor).toBe(3600);
    const favor = m.db.comprobantes.filter((c) => c.clienteId === cli && c.tipo === "SALDO_A_FAVOR" && c.estado !== "ANULADO");
    expect(favor.reduce((a, c) => a + c.saldoPendiente, 0)).toBe(-3600);
    const rc = m.db.cobranzas.find((c) => c.id === v.reciboId)!;
    expect([rc.total, rc.imputaciones[0].importe, rc.saldoAFavor]).toEqual([9600, 6000, 3600]);
    integro();
    // Una segunda corrección de la misma venta también cierra (números de saldo a favor sin repetir).
    ok(m.modificarVenta(v.npId, { items: lineas(v.npId, (i) => (i.productoId === B ? { cantidad: 5 } : {})) }, { corregir: true }));
    const nums = m.db.comprobantes.map((c) => c.numero);
    expect(new Set(nums).size).toBe(nums.length);
    integro();
    ok(m.anularVenta(v.npId, "prueba"));
    expect([fisico(A), fisico(B)]).toEqual(antes);
    expect(m.db.comprobantes.filter((c) => c.clienteId === cli && c.estado !== "ANULADO").reduce((a, c) => a + c.saldoPendiente, 0)).toBe(0);
    integro();
  });

  it("cambia el precio de una venta interna ya facturada", () => {
    const v = vender({ cobrar: false });
    ok(m.modificarVenta(v.npId, { items: lineas(v.npId, (i) => (i.productoId === A ? { precioUnitario: 90 } : {})) }, { corregir: true }));
    const f = m.db.comprobantes.find((c) => c.id === v.facturaId)!;
    expect([f.total, f.saldoPendiente]).toEqual([9200, 9200]);
    expect(remitos(v.npId)).toHaveLength(1);
    integro();
  });

  it("factura fiscal: nota de crédito y complementaria, pero un solo remito vigente y sin remito de devolución", () => {
    const v = vender({ circuito: 1, cobrar: false });
    ok(m.modificarVenta(v.npId, { items: [...lineas(v.npId, (i) => (i.productoId === B ? null : {})), { productoId: C, cantidad: 3, precioUnitario: 250 }] }, { corregir: true, entregarAhora: true, facturar: true }));
    const vig = remitos(v.npId).filter((x) => x.estado !== "ANULADO");
    expect(vig).toHaveLength(1);
    expect(vig[0].tipo).toBe("VENTA");
    expect(vig[0].items.map((i) => i.productoId)).toEqual([A, C]);
    const tipos = m.db.comprobantes.filter((c) => c.notaPedidoId === v.npId).map((c) => c.tipo).sort();
    expect(tipos).toEqual(["FACTURA", "FACTURA", "NOTA_CREDITO"]);
    expect(ventaNeta(np(v.npId)).items.map((i) => i.productoId)).toEqual([A, C]);
    const deuda = m.db.comprobantes.filter((c) => c.clienteId === cli && c.estado !== "ANULADO").reduce((a, c) => a + c.saldoPendiente, 0);
    expect(deuda).toBeCloseTo(ventaNeta(np(v.npId)).total, 1);
    integro();
  });

  it("venta con el remito en preparación: se rehace en el mismo estado", () => {
    const v = vender({ pendiente: true, cobrar: false });
    ok(m.generarRemito(v.npId, { estado: "PICKING" }));
    ok(m.modificarVenta(v.npId, { items: lineas(v.npId, (i) => (i.productoId === B ? { cantidad: 8 } : {})) }, { corregir: true }));
    const vig = remitos(v.npId).filter((x) => x.estado !== "ANULADO");
    expect(vig.map((r) => [r.estado, ...r.items.map((i) => i.cantidad)])).toEqual([["PICKING", 40, 8]]);
    ok(m.marcarRemitoHecho(vig[0].id));
    expect(np(v.npId).estado).toBe("ENTREGADA");
    integro();
  });

  it("una venta ya modificada con devolución se arregla con «Rehacer remito»", () => {
    const v = vender();
    ok(m.modificarVenta(v.npId, { items: [...lineas(v.npId, (i) => (i.productoId === B ? null : {})), { productoId: C, cantidad: 28, precioUnitario: 250 }] }, {}));
    expect(remitos(v.npId).some((r) => r.tipo === "DEVOLUCION")).toBe(true);
    const [b, c] = [fisico(B), fisico(C)];
    const cuenta = JSON.stringify(m.db.comprobantes);
    ok(m.rehacerRemitos(v.npId, { incluirPendiente: true }));
    const vig = remitos(v.npId).filter((x) => x.estado !== "ANULADO");
    expect(vig).toHaveLength(1);
    expect(vig[0].items.map((i) => [i.productoId, i.cantidad])).toEqual([[A, 40], [C, 28]]);
    expect([fisico(B), fisico(C)]).toEqual([b, c - 28]);
    expect(JSON.stringify(m.db.comprobantes)).toBe(cuenta);
    expect(np(v.npId).estado).toBe("ENTREGADA");
    expect(m.rehacerRemitos(v.npId).ok).toBe(false);
    // Volver a corregir y anular sigue cerrando.
    ok(m.modificarVenta(v.npId, { items: lineas(v.npId, (i) => (i.productoId === C ? { cantidad: 20 } : {})) }, { corregir: true }));
    integro();
    ok(m.anularVenta(v.npId, "prueba"));
    integro();
  });

  it("devolución parcial previa y después una corrección", () => {
    const v = vender({ cobrar: false });
    const linea = np(v.npId).items.find((i) => i.productoId === B)!;
    ok(m.registrarDevolucion({ notaPedidoId: v.npId, items: [{ itemId: linea.id, cantidad: 8 }], motivo: "sobró" }));
    ok(m.modificarVenta(v.npId, { items: lineas(v.npId, (i) => (i.productoId === B ? { cantidad: 5 } : {})) }, { corregir: true }));
    const l = np(v.npId).items.find((i) => i.productoId === B)!;
    expect([l.cantidad, l.devueltos, l.entregados]).toEqual([13, 8, 5]);
    integro();
    ok(m.modificarVenta(v.npId, { items: lineas(v.npId, (i) => (i.productoId === B ? null : {})) }, { corregir: true }));
    expect(ventaNeta(np(v.npId)).items.map((i) => i.productoId)).toEqual([A]);
    expect(m.db.comprobantes.filter((c) => c.clienteId === cli && c.estado !== "ANULADO").reduce((a, c) => a + c.saldoPendiente, 0)).toBe(4000);
    integro();
  });

  it("lo devuelto no cuenta como venta ni margen", () => {
    const v = vender({ cobrar: false });
    const linea = np(v.npId).items.find((i) => i.productoId === B)!;
    ok(m.registrarDevolucion({ notaPedidoId: v.npId, items: [{ itemId: linea.id, cantidad: 28 }], motivo: "sobró" }));
    const x = notasVendidas(m.db, { desde: "2000-01-01", hasta: "2999-01-01" }, null).find((n) => n.nota.id === v.npId)!;
    expect(x.ingreso).toBe(4000);
    expect(ventaNeta(np(v.npId)).total).toBe(4000);
  });
});

describe("retiro de acopio mal cargado", () => {
  it("corrige el retiro y el saldo del acopio sin nota de crédito", () => {
    const prev = m.db.notasPedido.find((n) => n.origen === "ACOPIO" && n.estado === "ENTREGADA" && n.items.length > 1 && !n.items.some((i) => i.devueltos) && m.db.acopios.find((a) => a.id === n.acopioId)?.estado !== "CANCELADO");
    expect(prev).toBeTruthy();
    const ncs = m.db.comprobantes.length;
    const quitar = prev!.items[0];
    ok(m.modificarVenta(prev!.id, { items: prev!.items.slice(1).map((i) => ({ id: i.id, productoId: i.productoId, obraId: i.obraId, cantidad: i.cantidad, precioUnitario: i.precioUnitario, unidadVenta: i.unidadVenta, cantidadVenta: i.cantidadVenta })) }, { corregir: true }));
    const n = np(prev!.id);
    expect(n.items.some((i) => i.id === quitar.id)).toBe(false);
    expect(n.monto).toBeCloseTo(prev!.monto - quitar.subtotal, 1);
    expect(m.db.comprobantes).toHaveLength(ncs);
    expect(n.estado).toBe("ENTREGADA");
    integro();
  });
});

describe("modificar el saldo de un banco", () => {
  const saldo = (id: string) => saldoBanco(m.db.bancos.find((b) => b.id === id)!, movimientosDeBanco(m.db, id));
  it("por saldo inicial no agrega movimientos; por ajuste deja uno que se puede anular", () => {
    const id = m.db.bancos[0].id;
    const movs = m.db.movimientosBanco.length;
    ok(m.ajustarSaldoBanco(id, { saldo: 1234567.89, modo: "INICIAL" }));
    expect(saldo(id)).toBe(1234567.89);
    expect(m.db.movimientosBanco).toHaveLength(movs);
    ok(m.ajustarSaldoBanco(id, { saldo: -500, modo: "AJUSTE", motivo: "extracto" }));
    expect(saldo(id)).toBe(-500);
    const mov = m.db.movimientosBanco.at(-1)!;
    expect([mov.signo, mov.importe]).toEqual([-1, 1235067.89]);
    ok(m.anularMovimientoBanco(mov.id, "error"));
    expect(saldo(id)).toBe(1234567.89);
    expect(m.ajustarSaldoBanco(id, { saldo: 1234567.89, modo: "AJUSTE" }).ok).toBe(false);
  });
  it("un cheque depositado con fecha futura no está en el saldo de hoy, y el saldo corrido cierra", () => {
    const b = m.db.bancos[0];
    const dia = 86_400_000;
    m.setDb({ ...m.db, movimientosBanco: [...m.db.movimientosBanco, { id: "mbc_fut", bancoId: b.id, fecha: new Date(Date.now() + 5 * dia).toISOString(), tipo: "DEPOSITO", signo: 1, importe: 1000, concepto: "Depósito cheque", referenciaTipo: "CHEQUE", usuarioId: "usr_felipe", creadoEn: "", actualizadoEn: "", creadoPor: "" } as (typeof m.db.movimientosBanco)[number]] });
    ok(m.ajustarSaldoBanco(b.id, { saldo: 777, modo: "AJUSTE" }));
    const movs = movimientosDeBanco(m.db, b.id);
    const [r] = resumenBancos([m.db.bancos.find((x) => x.id === b.id)!], movs);
    expect(r.saldo).toBe(777);
    expect(r.aAcreditar).toBeGreaterThanOrEqual(1000);
    expect(r.esperado).toBeCloseTo(r.saldo - r.aDebitar + r.aAcreditar, 2);
    expect(movimientosConSaldoBanco(m.db.bancos.find((x) => x.id === b.id)!, movs).filter((x) => x.saldo !== null).at(-1)!.saldo).toBe(777);
  });
  it("solo quien administra la caja", () => {
    const vendedor = m.db.usuarios.find((u) => u.rol === "VENTAS")!;
    m.login(vendedor.id);
    expect(m.ajustarSaldoBanco(m.db.bancos[0].id, { saldo: 1, modo: "AJUSTE" }).ok).toBe(false);
  });
});
