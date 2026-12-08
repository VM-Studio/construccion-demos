import { describe, expect, it } from "vitest";
import { aUnidadBase, alcanzaPara, contenidoEnBase, opcionesCalculadora, repartir } from "@/domain/sueltos";
import { aBase, deBase, factorUnidad, precioABase, precioEn, unidadesDe } from "@/domain/unidades";
import type { Producto } from "@/domain/types";

// Arena en m³: 1 m³ pesa 1,4 t (lo que se habló en la reunión).
const arena = { id: "arena", nombre: "Arena", unidad: "M3", pesoKg: 1400, activo: true } as Producto;
const bolson = { id: "bolson", nombre: "Bolsón de arena 900 kg", unidad: "UN", presentacionDeId: "arena", presentacionCantidad: 900, presentacionUnidad: "KG", activo: true } as Producto;
const bolsita = { id: "bolsita", nombre: "Bolsita de arena 50 kg", unidad: "UN", presentacionDeId: "arena", presentacionCantidad: 50, presentacionUnidad: "KG", activo: true } as Producto;

describe("Conversiones de unidad por peso", () => {
  it("toneladas y kilos de un material en m³", () => {
    expect(factorUnidad(arena, "TN")).toBeCloseTo(1 / 1.4, 6);
    expect(aBase(49.64, arena, "TN")).toBeCloseTo(35.457, 3);
    expect(deBase(35.457, arena, "TN")).toBeCloseTo(49.64, 2);
    expect(unidadesDe(arena)).toEqual(["M3", "TN", "KG"]);
  });
  it("el precio por tonelada se guarda por m³", () => {
    expect(precioEn(14000, arena, "TN")).toBeCloseTo(10000, 2);
    expect(precioABase(10000, arena, "TN")).toBeCloseTo(14000, 2);
  });
  it("las conversiones cargadas mandan sobre el peso y un artículo en bolsas no ofrece kilos", () => {
    expect(factorUnidad({ ...arena, conversiones: [{ unidad: "TN", equivale: 0.7 }] }, "TN")).toBe(0.7);
    expect(unidadesDe({ unidad: "BOLSA", pesoKg: 50 } as Producto)).toEqual(["BOLSA"]);
  });
});

describe("Presentaciones y reparto", () => {
  it("lo que contiene cada presentación en m³", () => {
    expect(contenidoEnBase(bolson, arena)).toBeCloseTo(0.642857, 5);
    expect(aUnidadBase(arena, 1000, "LT")).toBeCloseTo(1, 6);
  });
  it("30 bolsones + 100 bolsitas de 49,64 t: queda el resto a granel", () => {
    const total = aBase(49.64, arena, "TN");
    const r = repartir(total, [
      { clave: "b", factor: contenidoEnBase(bolson, arena)!, cantidad: 30 },
      { clave: "s", factor: contenidoEnBase(bolsita, arena)!, cantidad: 100 },
    ]);
    expect(r.alcanza).toBe(true);
    // 27 t + 5 t = 32 t → quedan 17,64 t = 12,6 m³
    expect(r.sobrante).toBeCloseTo(17.64 / 1.4, 3);
  });
  it("solo bolsones: cuántos alcanzan", () => {
    const total = aBase(49.64, arena, "TN");
    expect(alcanzaPara(total, contenidoEnBase(bolson, arena)!)).toBe(55);
    const r = repartir(total, [{ clave: "b", factor: contenidoEnBase(bolson, arena)!, cantidad: null }]);
    expect(r.lineas[0].cantidad).toBe(55);
    expect(r.sobrante).toBeCloseTo((49.64 - 49.5) / 1.4, 3);
  });
  it("si no alcanza lo marca", () => {
    expect(repartir(1, [{ clave: "b", factor: 0.5, cantidad: 3 }]).alcanza).toBe(false);
  });
  it("la calculadora ofrece unidades y presentaciones del material", () => {
    const op = opcionesCalculadora(arena, [arena, bolson, bolsita]);
    expect(op.map((o) => o.clave)).toEqual(["M3", "TN", "KG", "LT", "p:bolson", "p:bolsita"]);
  });
});

describe("Hierro por tonelada cargado en barras (punto 14)", () => {
  const hierro = { id: "h8", nombre: "HIERRO ADN 420 8 MM X 12 M", unidad: "TN", activo: true } as Producto;
  it("el precio sigue a la unidad elegida", () => {
    // Ø 8: 211 barras por tonelada
    expect(unidadesDe(hierro)).toContain("UN");
    expect(precioEn(2_110_000, hierro, "UN")).toBeCloseTo(10_000, 2);
    expect(precioABase(10_000, hierro, "UN")).toBeCloseTo(2_110_000, 2);
    expect(aBase(211, hierro, "UN")).toBeCloseTo(1, 3);
  });
});

describe("Hierro por barra cargado en toneladas", () => {
  const h = { id: "h6", nombre: "HIERRO 6 MM", unidad: "UN", activo: true } as Producto;
  it("1 TN del 6 son 375 barras y el precio pasa a la tonelada", () => {
    expect(unidadesDe(h)).toEqual(["UN", "TN"]);
    expect(aBase(2, h, "TN")).toBe(750);
    expect(precioEn(1000, h, "TN")).toBe(375000);
    expect(unidadesDe({ ...h, nombre: "MALLA SIMA 6 MM" })).toEqual(["UN"]);
  });
});
