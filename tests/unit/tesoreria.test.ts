import { describe, expect, it } from "vitest";
import { ajustesSugeridos, categoriaSugerida, conciliar, detectarColumnas, encontrarEncabezado, lineasDesdeFilas, mapeoCompleto, parsearFecha, parsearImporte } from "@/domain/conciliacion";
import { movimientosDeBanco, resumenBancos, saldoBanco } from "@/domain/tesoreria";
import { detectarSeparador } from "@/lib/extracto";
import type { Banco, Cobranza, MovimientoBanco, PagoProveedor } from "@/domain/types";

const meta = { creadoEn: "2026-12-01T12:00:00.000Z", actualizadoEn: "2026-12-01T12:00:00.000Z" };
const dia = (d: number) => new Date(2026, 11, d, 12).toISOString();

describe("lectura de extractos", () => {
  it("lee importes en formato argentino, inglés y con signo", () => {
    expect(parsearImporte("1.234,56")).toBe(1234.56);
    expect(parsearImporte("-1.234,56")).toBe(-1234.56);
    expect(parsearImporte("(500,00)")).toBe(-500);
    expect(parsearImporte("1,234.56")).toBe(1234.56);
    expect(parsearImporte("$ 18.000")).toBe(18000);
    expect(parsearImporte("120,5-")).toBe(-120.5);
    expect(parsearImporte(42)).toBe(42);
    expect(parsearImporte("")).toBeNull();
  });

  it("lee fechas dd/mm/aaaa, ISO y seriales de Excel", () => {
    expect(parsearFecha("05/12/2026")?.slice(0, 10)).toBe(new Date(2026, 11, 5, 12).toISOString().slice(0, 10));
    expect(parsearFecha("2026-12-05T10:00:00")).toBe(new Date(2026, 11, 5, 12).toISOString());
    expect(parsearFecha("05-12-26")).toBe(new Date(2026, 11, 5, 12).toISOString());
    expect(parsearFecha(46361)).toBe(new Date(2026, 11, 5, 12).toISOString());
    expect(parsearFecha("hola")).toBeNull();
  });

  it("encuentra los títulos debajo del encabezado del banco y reconoce débito / crédito (Galicia)", () => {
    const filas = [["Banco Galicia - Movimientos"], ["Cuenta 4005-1"], [], ["Fecha", "Descripción", "Origen", "Débitos", "Créditos", "Saldo"], ["01/12/2026", "TRANSFERENCIA RECIBIDA", "", "", "20.000,00", "120.000,00"], ["02/12/2026", "IMP.LEY 25413 DEB", "", "120,00", "", "119.880,00"], ["Total", "", "", "", "", ""]];
    const enc = encontrarEncabezado(filas);
    expect(enc).toBe(3);
    const m = detectarColumnas(filas[enc].map(String));
    expect(mapeoCompleto(m)).toBe(true);
    expect(m).toMatchObject({ fecha: 0, descripcion: 1, debito: 3, credito: 4, saldo: 5 });
    const { lineas, descartadas } = lineasDesdeFilas(filas, enc, m as never);
    expect(lineas.map((l) => l.importe)).toEqual([20000, -120]);
    expect(lineas[1].saldo).toBe(119880);
    expect(descartadas).toBe(1);
  });

  it("elige el separador del CSV aunque haya encabezados del banco y coma decimal", () => {
    expect(detectarSeparador("Banco Galicia - Movimientos\nCuenta 4005-1\n\nFecha;Descripción;Débitos;Créditos;Saldo\n01/12/2026;COMISION;1.500,00;;998.500,00\n02/12/2026;IMP;600,00;;997.900,00\n")).toBe(";");
    expect(detectarSeparador("fecha,concepto,importe\n2026-12-01,Transf,1000.50\n2026-12-02,Imp,-6\n")).toBe(",");
    expect(detectarSeparador("Fecha\tConcepto\tImporte\n01/12/2026\tTransf\t1.000,50\n")).toBe("\t");
  });

  it("reconoce el formato de Mercado Pago (importe con signo)", () => {
    const m = detectarColumnas(["RELEASE_DATE", "TRANSACTION_TYPE", "REFERENCE_ID", "TRANSACTION_NET_AMOUNT", "PARTIAL_BALANCE"]);
    expect(m).toMatchObject({ fecha: 0, descripcion: 1, importe: 3, saldo: 4 });
  });

  it("sugiere la categoría de impuestos y comisiones", () => {
    expect(categoriaSugerida("IMP.LEY 25413 DEB", -120)).toBe("Impuesto a los débitos y créditos");
    expect(categoriaSugerida("COMISION MANTENIMIENTO", -3500)).toBe("Comisiones bancarias");
    expect(categoriaSugerida("IVA 21% S/COMISION", -735)).toBe("IVA bancario");
    expect(categoriaSugerida("PERCEPCION IIBB", -200)).toBe("Percepciones y retenciones");
  });
});

describe("tesorería y conciliación", () => {
  const banco: Banco = { id: "b1", nombre: "Galicia", saldoInicial: 100000, activo: true, orden: 1, ...meta };
  const cobranzas = [
    { id: "rc1", numero: "RC1 0001-00000001", clienteId: "c1", fecha: dia(1), medios: [{ medio: "TRANSFERENCIA", importe: 20000, bancoId: "b1" }, { medio: "EFECTIVO", importe: 5000 }], imputaciones: [], total: 25000 },
    { id: "rc2", numero: "RC1 0001-00000002", clienteId: "c1", fecha: dia(3), medios: [{ medio: "TRANSFERENCIA", importe: 10000, bancoId: "b1" }], imputaciones: [], total: 10000 },
    { id: "rc3", numero: "RC1 0001-00000003", clienteId: "c1", fecha: dia(3), medios: [{ medio: "TRANSFERENCIA", importe: 999, bancoId: "b2" }], imputaciones: [], total: 999 },
  ] as unknown as Cobranza[];
  const pagos = [
    { id: "op1", numero: "OP1 0001-00000001", proveedorId: "p1", fecha: dia(2), medios: [{ medio: "TRANSFERENCIA", importe: 8000, bancoId: "b1" }, { medio: "ECHEQ", importe: 50000, bancoId: "b1", fechaCobro: dia(30), numeroCheque: "123" }], imputaciones: [], total: 58000 },
  ] as unknown as PagoProveedor[];
  const manuales: MovimientoBanco[] = [{ id: "mb1", bancoId: "b1", fecha: dia(2), tipo: "EGRESO", signo: -1, importe: 3500, concepto: "Comisión", categoria: "Comisiones bancarias", referenciaTipo: "MANUAL", usuarioId: "u", ...meta }];
  const datos = { cobranzas, pagosProveedores: pagos, cheques: [], movimientosBanco: manuales, clientes: [{ id: "c1", razonSocial: "Ramos" }], proveedores: [{ id: "p1", razonSocial: "Loma Negra" }] } as never;

  it("arma los movimientos del banco: cobros y pagos con ese banco, sin efectivo, y el eCheq futuro a debitar", () => {
    const movs = movimientosDeBanco(datos, "b1", dia(7));
    expect(movs.map((m) => [m.origen, m.signo * m.importe])).toEqual([
      ["RECIBO", 20000],
      ["MANUAL", -3500],
      ["ORDEN_PAGO", -8000],
      ["RECIBO", 10000],
      ["ORDEN_PAGO", -50000],
    ]);
    expect(movs.at(-1)?.aDebitar).toBe(true);
    expect(saldoBanco(banco, movs)).toBe(118500);
    const [r] = resumenBancos([banco], movs);
    expect(r).toMatchObject({ saldo: 118500, aDebitar: 50000, esperado: 68500 });
  });

  it("cruza el extracto: coincide, diferencia por impuesto y líneas solo del banco", () => {
    const movs = movimientosDeBanco(datos, "b1", dia(7));
    const r = conciliar(
      [
        { fecha: dia(1), descripcion: "TRANSF RECIBIDA RAMOS", importe: 20000 },
        { fecha: dia(3), descripcion: "PAGO PROVEEDOR", importe: -8000 },
        { fecha: dia(4), descripcion: "TRANSF RECIBIDA", importe: 9400 },
        { fecha: dia(4), descripcion: "IMP.LEY 25413", importe: -120 },
      ],
      movs,
    );
    expect(r.lineas.map((l) => l.estado)).toEqual(["OK", "OK", "DIFERENCIA", "SOLO_BANCO"]);
    expect(r.lineas[2].diferencia).toBe(-600);
    expect(r.lineas[3].categoria).toBe("Impuesto a los débitos y créditos");
    // La comisión cargada a mano no está en el extracto.
    expect(r.sinExtracto.map((m) => m.concepto)).toEqual(["Comisión"]);
    expect(ajustesSugeridos(r).map((a) => a.importe)).toEqual([-600, -120]);
  });
});
