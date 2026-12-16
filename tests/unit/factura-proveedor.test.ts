import { describe, expect, it } from "vitest";
import { diasPagoProveedor, recalcularFacturaCompra, textoCondicionPago, totalesFacturaCompra, vencimientoPorPlazo } from "@/domain/facturaCompra";
import { emparejarArticulo, numeroFactura, parsearTextoFactura } from "@/domain/lecturaFactura";
import { enmascararFecha, textoAISO } from "@/components/ui/input";
import { producto } from "./fixtures";

// Texto como lo extrae un PDF de factura de Acerbrag (ver docs del pedido 16/12).
const ACERBRAG = `SEÑOR(ES): ACEROS RNF LUJAN SRL ( 5245219 ) Grp. Vendedor: 7A3
Remito: 0007-00649572
C.U.I.T. - 30716929155 - IVA Responsable Inscripto
CÓDIGO CANTIDAD U.M. DETALLE PRECIO UNITARIO PRECIO TOTAL
6176087 20 UN ALAMBRE OVALADO GAR 17/15 - 1000 MTS 96.752,34 1.935.046,75
Condición de Pago: Pago a 50 dias fecha F. Vto: 04.02.2027
Bonificación 0,00 % 0,00
Flete ARS 57.627,93
Seguro 0,00 % 0,00
Sub Total ARS 1992674.68
IVA 21,00 % 418.461,68
Percep. IIBB BsAs 0,10 % 1.992,67
Percep. IIBB CapFed 1,00 % 19.926,75
TOTAL $ 2433055.78`;

describe("factura de proveedor", () => {
  it("plazo de pago pactado manda sobre la condición", () => {
    expect(diasPagoProveedor({ condicionPago: "CTA_CTE_60", plazoPagoDias: 50 })).toBe(50);
    expect(diasPagoProveedor({ condicionPago: "CTA_CTE_30" })).toBe(30);
    expect(diasPagoProveedor({ condicionPago: "CONTADO", plazoPagoDias: 50 })).toBe(0);
    expect(textoCondicionPago({ condicionPago: "CTA_CTE_30", plazoPagoDias: 50 })).toBe("Cta. cte. 50 días");
    expect(vencimientoPorPlazo("2026-12-16T12:00:00.000Z", 50).slice(0, 10)).toBe("2027-02-04");
  });

  it("totales: neto + flete + IVA + percepciones", () => {
    const t = totalesFacturaCompra({ netoArticulos: 1935046.75, otrosConceptos: 57627.93, iva: 418461.68, percepciones: [{ concepto: "IIBB_BA", alicuota: 0.1, importe: 1992.67 }, { concepto: "IIBB_CABA", alicuota: 1, importe: 19926.75 }] });
    expect(t.subtotal).toBe(1992674.68);
    expect(t.total).toBe(2433055.78);
  });

  it("recalcula IVA y percepciones si cambia el neto", () => {
    const t = recalcularFacturaCompra({ subtotal: 10000, iva: 2100, percepciones: [{ concepto: "IIBB_CABA", alicuota: 1, importe: 100 }, { concepto: "OTRO", importe: 50 }] }, 20000, 21);
    expect(t.iva).toBe(4200);
    expect(t.percepciones.map((p) => p.importe)).toEqual([200, 100]);
    expect(t.total).toBe(24500);
  });
});

describe("lectura de facturas", () => {
  it("números en cualquier formato", () => {
    expect(numeroFactura("1.992.674,68")).toBe(1992674.68);
    expect(numeroFactura("1992674.68")).toBe(1992674.68);
    expect(numeroFactura("5.900")).toBe(5900);
    expect(numeroFactura("0,10")).toBe(0.1);
  });

  it("lee totales, impuestos, fechas y líneas del texto del PDF", () => {
    const d = parsearTextoFactura(ACERBRAG);
    expect(d.remito).toBe("0007-00649572");
    expect(d.plazoPagoDias).toBe(50);
    expect(d.vencimiento?.slice(0, 10)).toBe("2027-02-04");
    expect(d.otrosConceptos).toBe(57627.93);
    expect(d.netoGravado).toBe(1992674.68);
    expect(d.ivaPct).toBe(21);
    expect(d.iva).toBe(418461.68);
    expect(d.percepciones).toEqual([
      { concepto: "IIBB_BA", alicuota: 0.1, importe: 1992.67 },
      { concepto: "IIBB_CABA", alicuota: 1, importe: 19926.75 },
    ]);
    expect(d.total).toBe(2433055.78);
    expect(d.items).toHaveLength(1);
    expect(d.items[0]).toMatchObject({ codigo: "6176087", cantidad: 20, precioUnitario: 96752.34, total: 1935046.75 });
  });

  it("empareja la línea con el artículo del sistema por descripción", () => {
    const productos = [producto("p1", { nombre: "Alambre G. Alta Resistencia 17/15 OVALADO", proveedorHabitualId: "prov_acer" }), producto("p2", { nombre: "Clavos 2 pulgadas" })];
    expect(emparejarArticulo({ descripcion: "ALAMBRE OVALADO GAR 17/15 - 1000 MTS" }, productos, "prov_acer")?.id).toBe("p1");
    expect(emparejarArticulo({ descripcion: "Cemento Loma Negra" }, productos)).toBeUndefined();
  });
});

describe("fecha tipeada a mano", () => {
  it("acepta el año completo o de dos dígitos", () => {
    expect(textoAISO("16/12/2026")).toBe("2026-12-16");
    expect(textoAISO("16/12/26")).toBeNull();
    expect(textoAISO("16/12/26", true)).toBe("2026-12-16");
    expect(textoAISO("16122026")).toBe("2026-12-16");
    expect(textoAISO("31/02/2026")).toBeNull();
  });
  it("agrega las barras mientras se tipea", () => {
    expect(enmascararFecha("16", "1")).toBe("16/");
    expect(enmascararFecha("16/12", "16/1")).toBe("16/12/");
    expect(enmascararFecha("16/12/2027", "16/12/202")).toBe("16/12/2027");
    expect(enmascararFecha("1612", "161")).toBe("16/12/");
    expect(enmascararFecha("1/3", "1/")).toBe("1/3");
    expect(enmascararFecha("16/12/202", "16/12/2026")).toBe("16/12/202");
  });
});
