import { describe, expect, it } from "vitest";
import { estadoPrestamo, generarCuotas, validarCuotas, vencimientoCuota } from "@/domain/prestamos";
import { calendarioVencimientos, porDia, proyeccionBancos } from "@/domain/vencimientos";
import { movimientosDeFondos, posicionFinanciera, saldosPorCuenta } from "@/domain/posicion";
import { movimientosDeBanco, saldoBanco } from "@/domain/tesoreria";
import type { Banco, Cheque, Cliente, Cobranza, Comprobante, PagoProveedor, Prestamo, Proveedor, RazonSocial, Vencimiento } from "@/domain/types";

const meta = { creadoEn: "2026-12-01T12:00:00.000Z", actualizadoEn: "2026-12-01T12:00:00.000Z" };
const dia = (m: number, d: number) => new Date(2026, m - 1, d, 12).toISOString();
const HOY = dia(12, 8);

const banco = (id: string, saldoInicial: number, razonSocialId?: string): Banco => ({ id, nombre: id.toUpperCase(), saldoInicial, saldoInicialFecha: dia(7, 1), razonSocialId, activo: true, orden: 0, ...meta });
const prestamo = (over: Partial<Prestamo> = {}): Prestamo => ({
  id: "pre1",
  bancoId: "bapro",
  descripcion: "Préstamo aguinaldo",
  capital: 120_000,
  tasaNominalAnual: 0,
  sistema: "FRANCES",
  cantidadCuotas: 12,
  fechaOtorgamiento: dia(7, 1),
  fechaPrimeraCuota: dia(8, 10),
  cuotas: generarCuotas(120_000, 0, 12, dia(8, 10), "FRANCES"),
  usuarioId: "u",
  ...meta,
  ...over,
});
const vacio = { cobranzas: [] as Cobranza[], pagosProveedores: [] as PagoProveedor[], cheques: [] as Cheque[], movimientosBanco: [], clientes: [] as Cliente[], proveedores: [] as Proveedor[], comprobantes: [] as Comprobante[] };

describe("préstamos", () => {
  it("vence el mismo día de cada mes y, si el mes es más corto, el último día", () => {
    expect(vencimientoCuota(dia(1, 31), 2).slice(0, 10)).toBe(dia(2, 28).slice(0, 10));
    expect(vencimientoCuota(dia(1, 31), 3).slice(0, 10)).toBe(dia(3, 31).slice(0, 10));
    expect(vencimientoCuota(dia(12, 10), 2).slice(0, 10)).toBe(new Date(2027, 0, 10, 12).toISOString().slice(0, 10));
  });

  it("francés: cuota fija, interés sobre el saldo y el capital cierra exacto", () => {
    const c = generarCuotas(100_000, 120, 12, dia(1, 10), "FRANCES"); // 10 % mensual
    expect(c).toHaveLength(12);
    expect(c[0].interes).toBe(10_000);
    expect(c[0].importe).toBeCloseTo(14_676.33, 1);
    for (const x of c.slice(0, 11)) expect(Math.abs(x.importe - c[0].importe)).toBeLessThan(0.02);
    expect(Math.round(c.reduce((a, x) => a + x.capital, 0) * 100) / 100).toBe(100_000);
    expect(c[11].interes).toBeLessThan(c[0].interes);
  });

  it("alemán: capital fijo e interés decreciente", () => {
    const c = generarCuotas(60_000, 60, 3, dia(1, 10), "ALEMAN");
    expect(c.map((x) => x.capital)).toEqual([20_000, 20_000, 20_000]);
    expect(c.map((x) => x.interes)).toEqual([3_000, 2_000, 1_000]);
    expect(c.map((x) => x.importe)).toEqual([23_000, 22_000, 21_000]);
  });

  it("sin tasa divide el capital en partes iguales", () => {
    const c = generarCuotas(100, 0, 3, dia(1, 10), "FRANCES");
    expect(c.map((x) => x.importe)).toEqual([33.33, 33.33, 33.34]);
  });

  it("estado: cuotas debitadas, próxima y saldo; precanceladas no cuentan", () => {
    const p = prestamo();
    const e = estadoPrestamo(p, HOY); // agosto a diciembre: 5 debitadas (la de diciembre vence el 10)
    expect(e.pagadas).toBe(4);
    expect(e.restantes).toBe(8);
    expect(e.proxima?.numero).toBe(5);
    expect(e.saldoCuotas).toBe(80_000);
    expect(e.estado).toBe("VIGENTE");
    const pre = prestamo({ cuotas: p.cuotas.map((c) => (c.numero > 4 ? { ...c, cancelada: true } : c)) });
    expect(estadoPrestamo(pre, HOY).estado).toBe("CANCELADO");
    expect(estadoPrestamo({ ...p, anulado: true }, HOY).estado).toBe("ANULADO");
  });

  it("valida el cuadro cargado a mano", () => {
    const c = generarCuotas(1000, 0, 2, dia(1, 10), "FRANCES");
    expect(validarCuotas(c, 1000)).toBeNull();
    expect(validarCuotas([], 1000)).toMatch(/al menos una cuota/);
    expect(validarCuotas([{ ...c[0], importe: 0 }, c[1]], 1000)).toMatch(/cuota 1/);
    expect(validarCuotas([c[0]], 1000)).toMatch(/capital/);
  });

  it("las cuotas salen del banco el día que vencen (las que vienen no se restan antes)", () => {
    const db = { ...vacio, prestamos: [prestamo()] };
    const movs = movimientosDeBanco(db, "bapro", HOY);
    expect(movs.filter((m) => m.origen === "PRESTAMO")).toHaveLength(4);
    expect(movs.some((m) => m.aDebitar)).toBe(false);
    expect(movimientosDeBanco(db, "bapro", dia(12, 31)).filter((m) => m.origen === "PRESTAMO")).toHaveLength(5);
    expect(saldoBanco(banco("bapro", 500_000), movs, HOY)).toBe(500_000 - 4 * 10_000);
  });
});

describe("calendario de vencimientos", () => {
  const op: PagoProveedor = {
    id: "op1",
    numero: "OP2 0001-00000001",
    circuito: 2,
    proveedorId: "prov1",
    fecha: dia(12, 1),
    medios: [
      { medio: "ECHEQ", importe: 9_500, bancoId: "galicia", numeroCheque: "331", fechaCobro: dia(12, 11) },
      { medio: "CHEQUE", importe: 5_000, chequeId: "chTerceros", fechaCobro: dia(12, 12) },
      { medio: "TRANSFERENCIA", importe: 1_000, bancoId: "galicia" },
    ],
    imputaciones: [],
    total: 15_500,
    usuarioId: "u",
    ...meta,
  };
  const vto = (over: Partial<Vencimiento>): Vencimiento => ({ id: "v1", fecha: dia(12, 10), concepto: "Alquiler", categoria: "Alquiler", importe: 20_000, medio: "BANCO", bancoId: "bapro", estado: "PENDIENTE", usuarioId: "u", ...meta, ...over });
  const factura: Comprobante = { id: "fp1", tipo: "FACTURA", circuito: 2, numero: "F1 0005-00000010", proveedorId: "prov1", fecha: dia(11, 20), vencimiento: dia(12, 5), subtotal: 1000, iva: 210, total: 1210, saldoPendiente: 1210, estado: "PENDIENTE", ...meta };
  const proveedores = [{ id: "prov1", razonSocial: "Acerbrag" } as Proveedor];
  const db = { ...vacio, proveedores, pagosProveedores: [op], comprobantes: [factura], prestamos: [prestamo()], vencimientos: [vto({}), vto({ id: "v2", concepto: "Cargas sociales", fecha: dia(12, 3), medio: "VEP", bancoId: undefined }), vto({ id: "v3", concepto: "Sueldos", fecha: dia(12, 1), estado: "PAGADO", importePagado: 30_000 }), vto({ id: "v4", estado: "ANULADO" })] };

  it("junta cheques propios, cuotas, pagos programados y facturas de proveedores", () => {
    const cal = calendarioVencimientos(db, HOY);
    expect(cal.filter((i) => i.tipo === "CHEQUE_PROPIO")).toHaveLength(1); // el de terceros endosado no
    const ch = cal.find((i) => i.tipo === "CHEQUE_PROPIO")!;
    expect(ch).toMatchObject({ importe: 9_500, bancoId: "galicia", numeroCheque: "331", concepto: "Acerbrag", estado: "PENDIENTE" });
    expect(cal.filter((i) => i.tipo === "CUOTA_PRESTAMO")).toHaveLength(12);
    expect(cal.filter((i) => i.tipo === "PROGRAMADO").map((i) => i.vencimientoId).sort()).toEqual(["v1", "v2", "v3"]);
    expect(cal.find((i) => i.vencimientoId === "v2")).toMatchObject({ estado: "VENCIDO", medio: "VEP" });
    expect(cal.find((i) => i.vencimientoId === "v3")).toMatchObject({ estado: "PAGADO", importe: 30_000 });
    expect(cal.find((i) => i.tipo === "FACTURA_PROVEEDOR")).toMatchObject({ importe: 1210, estado: "VENCIDO", proveedorId: "prov1" });
    expect(calendarioVencimientos(db, HOY, { facturasProveedor: false }).some((i) => i.tipo === "FACTURA_PROVEEDOR")).toBe(false);
    // Ordenado por fecha
    expect([...cal].sort((a, b) => a.fecha.localeCompare(b.fecha)).map((i) => i.clave)).toEqual(cal.map((i) => i.clave));
  });

  it("agrupa por día con su total", () => {
    const dias = porDia(calendarioVencimientos(db, HOY).filter((i) => i.fecha.slice(0, 7) === "2026-12"));
    const d10 = dias.find((d) => d.dia === "2026-12-10")!;
    expect(d10.items.map((i) => i.tipo).sort()).toEqual(["CUOTA_PRESTAMO", "PROGRAMADO"]);
    expect(d10.total).toBe(30_000);
  });

  it("proyecta el saldo de cada banco y avisa el primer día que no alcanza", () => {
    const bancos = [banco("bapro", 70_000), banco("galicia", 5_000)];
    const p = proyeccionBancos({ ...db, bancos }, dia(12, 15), HOY);
    const bapro = p.find((x) => x.banco.id === "bapro")!;
    expect(bapro.saldoHoy).toBe(30_000); // 70.000 − 4 cuotas ya debitadas
    expect(bapro.porDia).toEqual([{ dia: "2026-12-10", egresos: 30_000, saldo: 0 }]);
    expect(bapro.primerDiaEnRojo).toBeUndefined();
    const galicia = p.find((x) => x.banco.id === "galicia")!;
    expect(galicia.saldoHoy).toBe(4_000); // transferencia de 1.000 ya salió
    expect(galicia.primerDiaEnRojo).toBe("2026-12-11");
    expect(galicia.saldoFinal).toBe(-5_500);
  });
});

describe("posición financiera y movimientos de fondos", () => {
  const rnf: RazonSocial = { id: "rnf", nombre: "Aceros RNF", activa: true, orden: 0, ...meta };
  const sc: RazonSocial = { id: "sc", nombre: "San Cayetano", activa: true, orden: 1, ...meta };
  const clientes = [{ id: "c1", razonSocial: "Ramos" }, { id: "c2", razonSocial: "Gómez" }] as Cliente[];
  const rc: Cobranza = { id: "rc1", numero: "RC2 0001-1", circuito: 2, clienteId: "c1", fecha: dia(12, 1), medios: [{ medio: "TRANSFERENCIA", importe: 3_000, bancoId: "galicia" }], imputaciones: [], total: 3_000, usuarioId: "u", ...meta };
  const rcCh: Cobranza = { ...rc, id: "rc2", medios: [], total: 0 };
  const cheques: Cheque[] = [
    { id: "e1", tipo: "ECHEQ", banco: "Galicia", numero: "1", importe: 1_000, fechaCobro: dia(12, 20), clienteId: "c1", cobranzaId: "rc2", estado: "EN_CARTERA", ...meta },
    { id: "f1", tipo: "CHEQUE", banco: "Nación", numero: "2", importe: 2_000, fechaCobro: dia(12, 20), clienteId: "c1", cobranzaId: "rc2", estado: "EN_CARTERA", ...meta },
    { id: "r1", tipo: "CHEQUE", banco: "BBVA", numero: "3", importe: 4_000, fechaCobro: dia(12, 2), clienteId: "c2", cobranzaId: "rc2", estado: "RECHAZADO", notaDebitoId: "nd1", fechaRechazo: dia(12, 4), ...meta },
    { id: "r2", tipo: "CHEQUE", banco: "BBVA", numero: "4", importe: 500, fechaCobro: dia(12, 2), clienteId: "c2", cobranzaId: "rc2", estado: "RECHAZADO", notaDebitoId: "nd2", ...meta },
  ];
  const comprobantes: Comprobante[] = [
    { id: "f1", tipo: "FACTURA", circuito: 2, numero: "F2 1", clienteId: "c1", fecha: dia(11, 1), subtotal: 0, iva: 0, total: 9_000, saldoPendiente: 9_000, estado: "PENDIENTE", ...meta },
    { id: "nd1", tipo: "NOTA_DEBITO", circuito: 2, numero: "ND2 1", clienteId: "c2", fecha: dia(12, 4), subtotal: 4_000, iva: 0, total: 4_000, saldoPendiente: 4_000, estado: "PENDIENTE", ...meta },
    { id: "nd2", tipo: "NOTA_DEBITO", circuito: 2, numero: "ND2 2", clienteId: "c2", fecha: dia(12, 4), subtotal: 500, iva: 0, total: 500, saldoPendiente: 0, estado: "PAGADO", ...meta },
    { id: "fp", tipo: "FACTURA", circuito: 2, numero: "F1 9", proveedorId: "p1", fecha: dia(11, 1), vencimiento: dia(12, 1), subtotal: 0, iva: 0, total: 7_000, saldoPendiente: 7_000, estado: "PENDIENTE", ...meta },
  ];
  const db = {
    ...vacio,
    clientes,
    proveedores: [{ id: "p1", razonSocial: "Distrimat" }] as Proveedor[],
    cobranzas: [rc, rcCh],
    cheques,
    comprobantes,
    bancos: [banco("galicia", 10_000, "rnf"), banco("mp", 2_000, "sc"), banco("frances", 1_000)],
    razonesSociales: [rnf, sc],
    cajas: [{ id: "cj", nombre: "Caja", sucursalId: "s", activa: true, orden: 0, ...meta }] as never[],
    movimientosCaja: [{ id: "m1", cajaId: "cj", fecha: dia(12, 2), tipo: "INGRESO", signo: 1, moneda: "ARS", importe: 800, concepto: "Venta mostrador", usuarioId: "u", ...meta }, { id: "m2", cajaId: "cj", fecha: dia(12, 2), tipo: "INGRESO", signo: 1, moneda: "USD", importe: 100, concepto: "Dólares", usuarioId: "u", ...meta }] as never[],
    acopiosProveedor: [],
    ordenesCompra: [],
    prestamos: [prestamo({ bancoId: "galicia" })],
  };

  it("arma el tablero: bancos por empresa, cajas, cheques, rechazados, clientes y proveedores", () => {
    const p = posicionFinanciera(db, HOY);
    expect(p.empresas.map((g) => [g.razonSocial?.nombre ?? "—", g.bancos.map((b) => b.banco.id)])).toEqual([["Aceros RNF", ["galicia"]], ["San Cayetano", ["mp"]], ["—", ["frances"]]]);
    expect(p.empresas[0].total).toBe(10_000 + 3_000 - 40_000); // inicial + cobro − 4 cuotas
    expect(p.cajasPesos).toBe(800);
    expect(p.cajasDolares).toBe(100);
    expect(p.echeqCustodia.total).toBe(1_000);
    expect(p.chequesFisicos.total).toBe(2_000);
    expect(p.rechazados.lista.map((r) => [r.cheque.id, r.pendiente])).toEqual([["r1", 4_000]]); // r2 ya se cobró
    expect(p.clientes.map((c) => c.nombre)).toEqual(["Ramos", "Gómez"]); // de mayor a menor
    expect(p.totalClientes).toBe(13_000);
    expect(p.proveedores[0]).toMatchObject({ nombre: "Distrimat", saldo: 7_000, vencido: 7_000 });
    expect(p.prestamos).toHaveLength(1);
    expect(p.totalPrestamos).toBe(80_000);
    expect(p.disponible).toBe(p.totalBancos - p.aDebitar + 800 + 3_000);
  });

  it("los movimientos de fondos separan cada cuenta y cierran con los saldos", () => {
    const movs = movimientosDeFondos(db, HOY);
    const s = saldosPorCuenta(movs);
    expect(s.get("galicia")).toBe(3_000 - 40_000); // sin saldo inicial: solo los movimientos
    expect(s.get("EFECTIVO")).toBe(800);
    expect(s.get("USD")).toBe(100);
    expect(s.get("ECHEQ")).toBe(1_000);
    expect(s.get("CHEQUES")).toBe(2_000); // los rechazados entran y salen
    expect(movs.find((m) => m.clave === "CHS:r1")).toMatchObject({ signo: -1, fecha: dia(12, 4) });
    expect(movs.every((m) => m.fecha <= HOY)).toBe(true); // lo que todavía no se debitó no está
  });
});
