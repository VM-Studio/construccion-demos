import { describe, expect, it } from "vitest";
import { destinosDeMedios, listaCobros, listaPagos, plazoDe, totalesPorPlazo } from "@/domain/listas";
import type { Banco, Cheque, Cliente, Cobranza, Comprobante, PagoProveedor, Proveedor, Vencimiento } from "@/domain/types";

const meta = { creadoEn: "2026-12-01T12:00:00.000Z", actualizadoEn: "2026-12-01T12:00:00.000Z" };
const dia = (m: number, d: number) => new Date(2026, m - 1, d, 12).toISOString();
const HOY = dia(12, 8);
const cmp = (o: Partial<Comprobante>): Comprobante => ({ id: "c", tipo: "FACTURA", circuito: 1, numero: "F1 0001-00000001", fecha: dia(11, 1), subtotal: 100, iva: 0, total: 100, saldoPendiente: 100, estado: "PENDIENTE", ...meta, ...o }) as Comprobante;
const bancos: Banco[] = [{ id: "gal", nombre: "Galicia", saldoInicial: 0, activo: true, orden: 0, ...meta }];
const base = {
  clientes: [{ id: "cli", razonSocial: "Ramos S.A." } as Cliente],
  proveedores: [{ id: "prv", razonSocial: "Loma Negra" } as Proveedor],
  cobranzas: [] as Cobranza[],
  pagosProveedores: [] as PagoProveedor[],
  cheques: [] as Cheque[],
  movimientosBanco: [],
  vencimientos: [] as Vencimiento[],
  bancos,
  cajas: [],
};

describe("listas de pagos y cobros", () => {
  it("clasifica por plazo", () => {
    expect(plazoDe(dia(12, 5), HOY)).toEqual({ plazo: "VENCIDO", dias: -3 });
    expect(plazoDe(dia(12, 8), HOY).plazo).toBe("HOY");
    expect(plazoDe(dia(12, 15), HOY)).toEqual({ plazo: "SEMANA", dias: 7 });
    expect(plazoDe(dia(12, 16), HOY).plazo).toBe("MAS_ADELANTE");
  });

  it("cobros: facturas y notas de débito con saldo y cheques en cartera; no las pagadas ni anuladas ni las de proveedores", () => {
    const comprobantes = [
      cmp({ id: "f1", clienteId: "cli", vencimiento: dia(12, 1), saldoPendiente: 60, total: 100 }),
      cmp({ id: "f2", clienteId: "cli", saldoPendiente: 0, estado: "PAGADO" }),
      cmp({ id: "f3", clienteId: "cli", estado: "ANULADO" }),
      cmp({ id: "nd", tipo: "NOTA_DEBITO", clienteId: "cli", vencimiento: dia(12, 8) }),
      cmp({ id: "nc", tipo: "NOTA_CREDITO", clienteId: "cli", saldoPendiente: -50 }),
      cmp({ id: "fp", proveedorId: "prv" }),
    ];
    const cheques = [{ id: "ch", tipo: "ECHEQ", banco: "Macro", numero: "1", importe: 500, fechaCobro: dia(12, 20), clienteId: "cli", cobranzaId: "x", estado: "EN_CARTERA", ...meta } as Cheque];
    const { pendientes } = listaCobros({ ...base, comprobantes, cheques }, HOY);
    expect(pendientes.map((p) => p.refId)).toEqual(["f1", "nd", "ch"]);
    expect(pendientes[0]).toMatchObject({ plazo: "VENCIDO", importe: 60, total: 100, detalle: "F1 0001-00000001 · saldo" });
    expect(pendientes[2]).toMatchObject({ tipo: "ECHEQ", diferido: true });
    expect(totalesPorPlazo(pendientes)).toMatchObject({ VENCIDO: { importe: 60, cantidad: 1 }, HOY: { importe: 100 }, TOTAL: { importe: 660, cantidad: 3 } });
  });

  it("pagos: facturas de proveedores y programados se marcan; cheques propios y cuotas son débito automático", () => {
    const comprobantes = [cmp({ id: "fp", proveedorId: "prv", vencimiento: dia(12, 10) })];
    const pagosProveedores = [{ id: "op", numero: "OP1 0001-00000001", circuito: 1, proveedorId: "prv", fecha: dia(12, 1), medios: [{ medio: "ECHEQ", importe: 300, bancoId: "gal", numeroCheque: "99", fechaCobro: dia(12, 20) }], imputaciones: [], total: 300, usuarioId: "u", ...meta } as PagoProveedor];
    const vencimientos = [{ id: "v", fecha: dia(12, 3), concepto: "Alquiler", categoria: "Alquiler", importe: 1000, medio: "EFECTIVO", estado: "PENDIENTE", usuarioId: "u", ...meta } as Vencimiento];
    const { pendientes, pagados } = listaPagos({ ...base, comprobantes, pagosProveedores, vencimientos }, HOY);
    expect(pendientes.map((p) => [p.tipo, p.automatico])).toEqual([["PROGRAMADO", false], ["FACTURA_PROVEEDOR", false], ["CHEQUE_PROPIO", true]]);
    expect(pendientes[0]).toMatchObject({ plazo: "VENCIDO", efectivo: true, refId: "v" });
    expect(pagados[0]).toMatchObject({ tipo: "ORDEN_PAGO", deshacer: "ORDEN_PAGO", refId: "op" });
    expect(pagados[0].destinos[0].cuenta).toBe("eCheq propio · Galicia Nº 99");
  });

  it("destinos legibles: banco, efectivo en dólares y comisión", () => {
    const d = destinosDeMedios([{ medio: "TRANSFERENCIA", importe: 90, bancoId: "gal" }, { medio: "COMISION", importe: 10 }, { medio: "EFECTIVO", importe: 1000, moneda: "USD", importeME: 1 }], bancos, []);
    expect(d.map((x) => x.cuenta)).toEqual(["Galicia", "Comisión / retención", "Caja · dólares"]);
    expect(d[2].importeME).toBe(1);
  });
});
