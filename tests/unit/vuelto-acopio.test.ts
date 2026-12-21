import { describe, expect, it } from "vitest";
import { entregadoYVuelto, esVuelto, pesosMedio } from "@/domain/caja";
import { pagadoAcopio } from "@/domain/acopios";
import type { Comprobante } from "@/domain/types";

describe("vuelto en el recibo", () => {
  it("el vuelto es un medio en efectivo con importe negativo que resta de lo entregado", () => {
    const medios = [
      { medio: "EFECTIVO" as const, importe: 900_000, moneda: "USD" as const, importeME: 900, tipoCambio: 1000 },
      { medio: "EFECTIVO" as const, importe: -12_500 },
    ];
    expect(esVuelto(medios[1])).toBe(true);
    expect(pesosMedio(medios[0])).toBe(900_000);
    expect(pesosMedio(medios[1])).toBe(-12_500);
    expect(entregadoYVuelto(medios)).toEqual({ entregado: 900_000, vuelto: 12_500 });
  });
  it("vuelto en dólares: el signo sale del importe y el monto de los dólares", () => {
    expect(pesosMedio({ medio: "EFECTIVO", importe: -1, moneda: "USD", importeME: 10, tipoCambio: 1500 })).toBe(-15_000);
  });
});

describe("pagado del acopio", () => {
  const f = (over: Partial<Comprobante>): Comprobante => ({ id: "f1", tipo: "FACTURA", circuito: 1, numero: "F1", clienteId: "c", sucursalId: "s", fecha: "2026-12-01", subtotal: 0, iva: 0, total: 1000, saldoPendiente: 1000, estado: "PENDIENTE", creadoEn: "", actualizadoEn: "", ...over }) as Comprobante;
  it("lo que cancela una nota de crédito del acopio no cuenta como pagado", () => {
    const fac = f({ total: 1000, saldoPendiente: 600 });
    const nc = f({ id: "nc1", tipo: "NOTA_CREDITO", acopioId: "a1", total: 300, saldoPendiente: 0, aplicadoA: [{ comprobanteId: "f1", importe: 300 }] });
    expect(pagadoAcopio({ id: "a1", comprobanteIds: ["f1"] }, [fac, nc])).toBe(100);
  });
});
