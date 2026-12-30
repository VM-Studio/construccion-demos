/**
 * Las cuentas del sistema cierran al centavo: lo que se ve en cada renglón, sumado a mano, es el
 * total. Nace del reclamo de diciembre de 2026 (acopio con subtotales por $ 1.480.567,70 que el
 * sistema guardaba en $ 1.478.137,83 por redondear a toneladas lo que se cargó en barras).
 */
import { beforeEach, describe, expect, it } from "vitest";
import { crearSeed } from "@/data/seed";
import { articulosAcopiados, saldoDisponible } from "@/domain/acopios";
import { deudaConProveedor } from "@/domain/acopiosProveedor";
import { importeOC, totalesOC } from "@/domain/compras";
import { saldoCliente, saldoProveedor } from "@/domain/cuentasCorrientes";
import { extracto } from "@/domain/extracto";
import { totalHechos } from "@/domain/listas";
import { importeExacto, lineaDesdeVenta, precioABase, precioEn, sumaLineas } from "@/domain/unidades";
import { redondear, round2, sumar2 } from "@/lib/redondeo";
import { formatPrecio } from "@/lib/format";
import { presentarAcopiado } from "@/lib/lineas";
import { acopiosResumenDe } from "@/store/calculos";
import { crearMotorMemoria } from "../../scripts/motor-memoria";
import { itemOC, producto } from "./fixtures";

type Res<T> = { ok: true; data: T } | { ok: false; error: string };
function ok<T>(r: Res<T>): T {
  if (!r.ok) throw new Error(r.error);
  return r.data;
}
const hoy = new Date().toISOString();
const enUnAnio = new Date(Date.now() + 365 * 86_400_000).toISOString();

const hierro = producto("h8", { nombre: "HIERRO 8 MM", unidad: "TN" });
const malla = producto("malla", { nombre: "MALLA" });
const cemento = producto("cem", { nombre: "CEMENTO" });
const alambre = producto("ala", { nombre: "ALAMBRE", unidad: "KG" });
const PRODS = [hierro, malla, cemento, alambre];
const porId = (id: string) => PRODS.find((p) => p.id === id);

/** El presupuesto del reclamo: 65 barras × 5.585 + 25 × 9.600 + 50 × 15.050,854 + 25 kg × 5.000. */
const RECLAMO = [
  { productoId: "h8", ...lineaDesdeVenta(65, hierro, "UN"), unidadVenta: "UN" as const, precio: precioABase(5585, hierro, "UN") },
  { productoId: "malla", cantidad: 25, precio: 9600 },
  { productoId: "cem", cantidad: 50, precio: 15050.854 },
  { productoId: "ala", cantidad: 25, precio: 5000 },
];

describe("redondeo", () => {
  it("medio centavo sube, también cuando el flotante queda apenas abajo", () => {
    expect(round2(10.075)).toBe(10.08);
    expect(round2(1.005)).toBe(1.01);
    expect(round2(-10.075)).toBe(-10.08);
    expect(redondear(2.00005, 4)).toBe(2.0001);
    expect(sumar2([0.1, 0.2])).toBe(0.3);
  });
});

describe("el caso del reclamo", () => {
  it("los subtotales suman $ 1.480.567,70", () => {
    expect(RECLAMO.map((l) => importeExacto(l, porId(l.productoId)))).toEqual([363_025, 240_000, 752_542.7, 125_000]);
    expect(sumaLineas(RECLAMO, porId)).toBe(1_480_567.7);
  });

  it("ninguna cantidad de barras pierde plata al pasar a toneladas", () => {
    for (let barras = 1; barras <= 300; barras++)
      for (const precio of [5585, 838.56, 12_352.13]) {
        const l = { ...lineaDesdeVenta(barras, hierro, "UN"), unidadVenta: "UN" as const, precio: precioABase(precio, hierro, "UN") };
        expect(importeExacto(l, hierro)).toBe(round2(barras * precio));
      }
  });

  it("el precio impreso × la cantidad da el subtotal: se ven los decimales que tenga", () => {
    expect(formatPrecio(15_050.854)).toBe("$ 15.050,854");
    expect(formatPrecio(5585)).toBe("$ 5.585,00");
    expect(precioEn(precioABase(5585, hierro, "UN"), hierro, "UN")).toBe(5585);
    expect(precioEn(precioABase(5585.125, hierro, "UN"), hierro, "UN")).toBe(5585.125);
  });

  it("una orden de compra en barras también da exacto, y sus partes", () => {
    const it8 = { ...itemOC("i", "h8", 0), cantidadPedida: lineaDesdeVenta(65, hierro, "UN").cantidad, unidadVenta: "UN" as const, cantidadVenta: 65, costoUnitario: precioABase(5585, hierro, "UN") };
    expect(importeOC(it8, it8.cantidadPedida, porId)).toBe(363_025);
    const t = totalesOC([it8, { ...itemOC("j", "malla", 3), costoUnitario: 33.335 }], 21, porId);
    expect(t.subtotal).toBe(363_125.01);
    expect(t.total).toBe(round2(t.subtotal + t.iva));
  });
});

describe("en el sistema", () => {
  let m: ReturnType<typeof crearMotorMemoria>;
  let hId: string;
  beforeEach(() => {
    const seed = crearSeed(new Date());
    // Un hierro llevado en toneladas, como en la base real.
    const h = seed.productos.find((p) => p.nombre === "HIERRO 8 MM")!;
    Object.assign(h, { unidad: "TN", unidadAlternativa: undefined, factorAlternativa: undefined });
    hId = h.id;
    m = crearMotorMemoria(seed);
    m.login("usr_felipe");
  });
  const cli = "cli_sp2";
  const HOLCIM = "prod_50104";
  const saldo = () => saldoCliente(cli, m.db.comprobantes);
  const items = () => [
    { productoId: hId, ...lineaDesdeVenta(65, hierro, "UN"), unidadVenta: "UN" as const, precio: precioABase(5585, hierro, "UN") },
    { productoId: HOLCIM, cantidad: 50, precio: 15_050.854 },
  ];
  const nuevo = (over: object = {}) =>
    ok(m.crearAcopio({ clienteId: cli, sucursalId: "suc_central", depositoId: "dep_central", fechaCreacion: hoy, fechaVencimiento: enUnAnio, circuito: 2, obraIds: ["obra_sp2_1"], importe: 1, alicuotaIIBBPct: 0, formaPago: "CUENTA_CORRIENTE", listaPreciosBaseId: "lst_cor", unidadNegocioId: "un_cor", items: items(), ...over }));
  const TOTAL = 1_115_567.7;
  const cierra = () => {
    for (const c of m.db.clientes) expect(round2(extracto(m.db, "cliente", c.id).at(-1)?.saldo ?? 0), `cuenta de ${c.razonSocial}`).toBe(round2(saldoCliente(c.id, m.db.comprobantes)));
    for (const p of m.db.proveedores) expect(round2(extracto(m.db, "proveedor", p.id).at(-1)?.saldo ?? 0), `cuenta de ${p.razonSocial}`).toBe(round2(saldoProveedor(p.id, m.db.comprobantes)));
  };

  it("los datos de ejemplo cierran: extracto = saldo, y total = neto + IVA", () => {
    cierra();
    for (const c of m.db.comprobantes.filter((x) => x.tipo === "FACTURA" && x.clienteId)) expect(Math.abs(c.total - c.subtotal - c.iva), c.numero).toBeLessThan(0.011);
  });

  it("acopio en barras: importe, factura, saldo y artículos coinciden", () => {
    const antes = saldo();
    const id = nuevo().id;
    const a = m.db.acopios.find((x) => x.id === id)!;
    expect(a.importe).toBe(TOTAL);
    expect(m.db.comprobantes.find((c) => c.id === a.comprobanteIds[0])!.total).toBe(TOTAL);
    expect(round2(saldo() - antes)).toBe(TOTAL);
    const arts = articulosAcopiados(a, m.db.notasPedido, m.db.devoluciones, m.db.productos);
    expect(sumar2(arts.map((x) => x.importe))).toBe(TOTAL);
    const h = arts.find((x) => x.productoId === hId)!;
    expect(presentarAcopiado(h, m.db.productos.find((p) => p.id === hId)).acopiado).toBe("65 barras");
    cierra();
  });

  it("retirar todo lo acopiado deja el acopio en cero, sin centavos colgados", () => {
    const id = nuevo().id;
    const linea = (barras: number, bolsas: number) => [
      { productoId: hId, obraId: "obra_sp2_1", ...lineaDesdeVenta(barras, hierro, "UN"), unidadVenta: "UN" as const, precioUnitario: 1 },
      { productoId: HOLCIM, obraId: "obra_sp2_1", cantidad: bolsas, precioUnitario: 1 },
    ];
    for (const [b, c] of [[20, 10], [45, 40]])
      ok(m.crearNotaPedido({ clienteId: cli, sucursalId: "suc_central", depositoId: "dep_central", fecha: hoy, circuito: 2, origen: "ACOPIO", acopioId: id, formaPago: "ACOPIO", items: linea(b, c), descuentoPct: 0, pendienteEntrega: true, modalidadEntrega: "RETIRA" }));
    expect(saldoDisponible(m.db.acopios.find((a) => a.id === id)!, m.db.notasPedido, m.db.devoluciones, m.db.ajustesAcopio)).toBe(0);
  });

  it("eliminar un acopio sin pagar: no deja nada en la cuenta corriente", () => {
    const antes = saldo();
    const id = nuevo().id;
    ok(m.eliminarAcopio(id, "Mal cargado", "ANULAR"));
    expect(saldo()).toBe(antes);
    expect(acopiosResumenDe(m.db).find((a) => a.acopio.id === id)).toMatchObject({ estado: "CANCELADO", saldo: 0, porEntregar: 0 });
    expect(extracto(m.db, "cliente", cli).some((x) => m.db.acopios.find((a) => a.id === id)!.comprobanteIds.includes(x.id))).toBe(false);
    expect(m.eliminarAcopio(id, "otra vez", "ANULAR").ok).toBe(false);
    cierra();
  });

  it("eliminar un acopio cobrado: el recibo se anula o la plata queda a favor", () => {
    const antes = saldo();
    const pagado = { formaPago: "ANTICIPO", medios: [{ medio: "TRANSFERENCIA", importe: TOTAL }] };
    ok(m.eliminarAcopio(nuevo(pagado).id, "Mal cargado", "ANULAR"));
    expect(saldo()).toBe(antes);
    ok(m.eliminarAcopio(nuevo(pagado).id, "Mal cargado", "A_FAVOR"));
    expect(round2(saldo() - antes)).toBe(-TOTAL);
    cierra();
  });

  it("un acopio ya cancelado (con su nota de crédito a favor) también se puede eliminar", () => {
    const antes = saldo();
    const id = nuevo({ formaPago: "ANTICIPO", medios: [{ medio: "TRANSFERENCIA", importe: TOTAL }] }).id;
    ok(m.cancelarAcopio(id, "Duplicado"));
    expect(round2(saldo() - antes)).toBe(-TOTAL);
    ok(m.eliminarAcopio(id, "Duplicado", "ANULAR"));
    expect(saldo()).toBe(antes);
    cierra();
  });

  it("con retiros no se elimina", () => {
    const id = nuevo().id;
    ok(m.crearNotaPedido({ clienteId: cli, sucursalId: "suc_central", depositoId: "dep_central", fecha: hoy, circuito: 2, origen: "ACOPIO", acopioId: id, formaPago: "ACOPIO", items: [{ productoId: HOLCIM, obraId: "obra_sp2_1", cantidad: 1, precioUnitario: 1 }], descuentoPct: 0, pendienteEntrega: true, modalidadEntrega: "RETIRA" }));
    expect(m.eliminarAcopio(id, "x", "ANULAR").ok).toBe(false);
  });

  it("cancelar un acopio con proveedor baja la deuda", () => {
    const prov = m.db.proveedores[0].id;
    const deuda = () => saldoProveedor(prov, m.db.comprobantes);
    const antes = deuda();
    const alta = (): string => {
      const previos = new Set(m.db.acopiosProveedor.map((a) => a.id));
      ok(m.crearAcopioProveedor({ proveedorId: prov, circuito: 2, sucursalId: "suc_central", depositoDestinoId: "dep_central", modalidad: "CANTIDAD", formaPago: "CUENTA_CORRIENTE", fechaCreacion: hoy, fechaVencimiento: enUnAnio, costos: { [HOLCIM]: 1000.1234 }, items: [{ productoId: HOLCIM, cantidadPactada: 100 }] } as Parameters<typeof m.crearAcopioProveedor>[0]) as Res<unknown>);
      return m.db.acopiosProveedor.find((a) => !previos.has(a.id))!.id;
    };
    const id = alta();
    expect(round2(deuda() - antes)).toBe(100_012.34);
    ok(m.cancelarACP(id, "Se cayó") as Res<unknown>);
    expect(deuda()).toBe(antes);
    expect(m.cancelarACP(id, "otra vez").ok).toBe(false);

    // Con una parte pagada: esa plata queda a favor con el proveedor.
    const id2 = alta();
    const f = m.db.comprobantes.find((c) => c.id === m.db.acopiosProveedor.find((a) => a.id === id2)!.comprobanteCompraIds[0])!;
    ok(m.registrarPagoProveedor({ proveedorId: prov, circuito: 2, fecha: hoy, medios: [{ medio: "TRANSFERENCIA", importe: 40_000 }], imputaciones: [{ comprobanteId: f.id, importe: 40_000 }] } as Parameters<typeof m.registrarPagoProveedor>[0]) as Res<unknown>);
    expect(deudaConProveedor(m.db.acopiosProveedor.find((a) => a.id === id2)!)).toBe(60_012.34);
    ok(m.cancelarACP(id2, "Se cayó") as Res<unknown>);
    expect(round2(deuda() - antes)).toBe(-40_000);
    cierra();
  });

  it("un recibo no puede imputar ni un centavo más de lo cobrado", () => {
    const id = nuevo().id;
    const f = m.db.acopios.find((a) => a.id === id)!.comprobanteIds[0];
    expect(m.registrarCobranza({ clienteId: cli, circuito: 2, fecha: hoy, medios: [{ medio: "TRANSFERENCIA", importe: 100 }], imputaciones: [{ comprobanteId: f, importe: 100.01 }] }).ok).toBe(false);
  });
});

describe("lista de cobros y pagos hechos", () => {
  it("un cheque no se cuenta dos veces: en su recibo y en su depósito", () => {
    const hechos = [
      { clave: "RC:r1", importe: 1500, destinos: [{ cuenta: "Cheque", importe: 1000 }, { cuenta: "Galicia", bancoId: "b1", importe: 500 }] },
      { clave: "DP:ch1", importe: 1000, destinos: [{ cuenta: "Galicia", bancoId: "b1", importe: 1000 }] },
    ];
    const cheques = [{ id: "ch1", cobranzaId: "r1" }];
    expect(totalHechos(hechos, cheques)).toBe(1500);
    expect(totalHechos(hechos, cheques, "b1")).toBe(1500);
    expect(totalHechos([hechos[1]], cheques)).toBe(1000);
  });
});
