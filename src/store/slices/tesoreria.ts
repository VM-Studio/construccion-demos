/**
 * Préstamos bancarios y calendario de vencimientos (pagos programados).
 * - El préstamo se acredita en el banco (movimiento PRESTAMO) y cada cuota la debita el banco
 *   el día del vencimiento (la calcula `movimientosDeBanco`, no hace falta registrarla).
 * - Un vencimiento programado (alquiler, sueldos, VEP…) se marca pagado y sale del banco o de la caja.
 */
import type { CuotaPrestamo, MedioVencimiento, MovimientoBanco, Prestamo, SistemaAmortizacion, Vencimiento } from "@/domain/types";
import { estadoPrestamo, generarCuotas, validarCuotas, vencimientoCuota } from "@/domain/prestamos";
import { aceptaMoneda, saldoCaja } from "@/domain/caja";
import { addDays } from "date-fns";
import { formatMoney } from "@/lib/format";
import { newId } from "@/lib/utils";
import { ErrorNegocio, ejecutar, exigir, r2 } from "../helpers";
import { validarRazonSocial } from "../ops";
import type { Tx } from "../tx";
import type { GetFn, SetFn } from "../types";

export interface PrestamoInput {
  bancoId: string;
  razonSocialId?: string;
  descripcion: string;
  capital: number;
  tasaNominalAnual: number;
  sistema: SistemaAmortizacion;
  cantidadCuotas: number;
  fechaOtorgamiento: string;
  fechaPrimeraCuota: string;
  /** Cuadro de cuotas: obligatorio en MANUAL; en francés/alemán, si viene, reemplaza al calculado (ej. con IVA y gastos). */
  cuotas?: CuotaPrestamo[];
  /** Registrar la acreditación del capital en el banco. */
  acreditar: boolean;
  observaciones?: string;
}

export interface VencimientoInput {
  fecha: string;
  concepto: string;
  categoria: string;
  importe: number;
  medio: MedioVencimiento;
  bancoId?: string;
  cajaId?: string;
  razonSocialId?: string;
  numeroCheque?: string;
  observaciones?: string;
  /** Repetir: mensual o semanal, cantidad total de vencimientos (incluido este). */
  repetir?: { cada: "MENSUAL" | "SEMANAL"; veces: number };
}

export interface PagoVencimientoInput {
  fecha: string;
  /** En pesos. Con dólares: se calcula con los dólares y el tipo de cambio. */
  importe: number;
  bancoId?: string;
  /** Con caja: sale en efectivo de esa caja (aunque se haya programado por banco). */
  cajaId?: string;
  moneda?: "ARS" | "USD";
  importeME?: number;
  tipoCambio?: number;
}

/**
 * Marca pagado un vencimiento programado: sale del banco (egreso) o de la caja (efectivo en pesos o
 * dólares). El movimiento queda unido al vencimiento: anular el pago lo deshace.
 */
export function pagarVencimientoTx(tx: Tx, id: string, data: PagoVencimientoInput) {
  const v = tx.must("vencimientos", id);
  if (v.estado !== "PENDIENTE") throw new ErrorNegocio(v.estado === "PAGADO" ? `${v.concepto} ya está pagado.` : `${v.concepto} está anulado.`);
  const usd = data.moneda === "USD";
  if (usd && !data.cajaId) throw new ErrorNegocio("Los dólares salen de una caja: elegí la caja.");
  if (usd && !(data.importeME && data.importeME > 0)) throw new ErrorNegocio("Cargá cuántos dólares se pagaron.");
  if (usd && !(data.tipoCambio && data.tipoCambio > 0)) throw new ErrorNegocio("Cargá el tipo de cambio del día.");
  const importe = usd ? r2(data.importeME! * data.tipoCambio!) : r2(data.importe);
  if (!(importe > 0)) throw new ErrorNegocio("Ingresá el importe pagado.");
  if (data.fecha.slice(0, 10) > tx.ahora.slice(0, 10)) throw new ErrorNegocio("La fecha de pago no puede ser futura.");
  const concepto = `${v.concepto}${v.numeroCheque ? ` · Ch. ${v.numeroCheque}` : ""}`;
  let movimientoBancoId: string | undefined;
  let movimientoCajaId: string | undefined;
  const efectivo = !!data.cajaId || (v.medio === "EFECTIVO" && !data.bancoId);
  if (efectivo) {
    if (!data.cajaId) throw new ErrorNegocio("Elegí de qué caja sale el efectivo.");
    const c = tx.must("cajas", data.cajaId);
    const moneda = usd ? "USD" : "ARS";
    if (!c.activa) throw new ErrorNegocio(`La caja ${c.nombre} está desactivada.`);
    if (!aceptaMoneda(c, moneda)) throw new ErrorNegocio(`${c.nombre} es una caja en ${c.moneda === "USD" ? "dólares" : "pesos"}.`);
    const sale = usd ? r2(data.importeME!) : importe;
    if (sale > saldoCaja(c.id, moneda, tx.get("movimientosCaja")) + 0.009) throw new ErrorNegocio(`No hay ${usd ? "dólares" : "pesos"} suficientes en ${c.nombre}.`);
    movimientoCajaId = newId("mcj");
    tx.insert("movimientosCaja", { id: movimientoCajaId, cajaId: c.id, fecha: data.fecha, tipo: "EGRESO", signo: -1, moneda, importe: sale, ...(usd ? { tipoCambio: data.tipoCambio } : {}), concepto, categoria: v.categoria, referenciaTipo: "VENCIMIENTO", referenciaId: v.id, usuarioId: tx.usuarioId, ...tx.meta() });
  } else {
    const b = banco(tx, data.bancoId ?? v.bancoId);
    const mov: MovimientoBanco = { id: newId("mbc"), bancoId: b.id, razonSocialId: v.razonSocialId, fecha: data.fecha, tipo: "EGRESO", signo: -1, importe, concepto, categoria: v.categoria, referenciaTipo: "VENCIMIENTO", referenciaId: v.id, usuarioId: tx.usuarioId, ...tx.meta() };
    tx.insert("movimientosBanco", mov);
    movimientoBancoId = mov.id;
  }
  tx.patch("vencimientos", id, { estado: "PAGADO", pagadoEn: data.fecha, importePagado: importe, movimientoBancoId, movimientoCajaId, bancoId: movimientoBancoId ? (data.bancoId ?? v.bancoId) : v.bancoId, cajaId: movimientoCajaId ? data.cajaId : v.cajaId });
  tx.auditar("Pagó vencimiento", "Vencimiento", id, `${v.concepto} · ${formatMoney(importe)}${usd ? ` (US$ ${data.importeME})` : ""}`);
}

const banco = (tx: Tx, id?: string) => {
  if (!id) throw new ErrorNegocio("Elegí el banco.");
  const b = tx.must("bancos", id);
  if (!b.activo) throw new ErrorNegocio(`${b.nombre} está dado de baja.`);
  return b;
};

function armarCuotas(data: PrestamoInput): CuotaPrestamo[] {
  if (data.sistema === "MANUAL" || data.cuotas?.length) {
    const cuotas = (data.cuotas ?? [])
      .slice()
      .sort((a, b) => a.vencimiento.localeCompare(b.vencimiento))
      .map((c, i) => ({ numero: i + 1, vencimiento: c.vencimiento, capital: r2(c.capital), interes: r2(c.interes), importe: r2(c.importe), ...(c.cancelada ? { cancelada: true } : {}) }));
    const err = validarCuotas(cuotas, r2(data.capital));
    if (err) throw new ErrorNegocio(err);
    return cuotas;
  }
  return generarCuotas(r2(data.capital), data.tasaNominalAnual, data.cantidadCuotas, data.fechaPrimeraCuota, data.sistema);
}

function validarPrestamo(data: PrestamoInput) {
  if (!data.descripcion.trim()) throw new ErrorNegocio("Escribí una descripción (ej. Préstamo aguinaldo BAPRO).");
  if (!(data.capital > 0)) throw new ErrorNegocio("Ingresá el capital del préstamo.");
  if (data.tasaNominalAnual < 0 || data.tasaNominalAnual > 1000) throw new ErrorNegocio("Revisá la tasa nominal anual.");
  if (data.sistema !== "MANUAL" && !(data.cantidadCuotas >= 1 && data.cantidadCuotas <= 360)) throw new ErrorNegocio("La cantidad de cuotas tiene que estar entre 1 y 360.");
  if (data.fechaPrimeraCuota < data.fechaOtorgamiento.slice(0, 10)) throw new ErrorNegocio("La primera cuota no puede vencer antes del otorgamiento.");
}

export function crearSliceTesoreria(set: SetFn, get: GetFn) {
  return {
    /** Alta o edición de un préstamo. En la edición no cambian las cuotas que el banco ya debitó. */
    guardarPrestamo: (data: PrestamoInput, id?: string) =>
      ejecutar(get, set, (tx) => {
        exigir(tx, "caja.administrar");
        validarPrestamo(data);
        const b = banco(tx, data.bancoId);
        const razonSocialId = validarRazonSocial(tx, data.razonSocialId);
        const cuotas = armarCuotas(data);
        const campos = {
          bancoId: b.id,
          razonSocialId,
          descripcion: data.descripcion.trim(),
          capital: r2(data.capital),
          tasaNominalAnual: Math.round(data.tasaNominalAnual * 10000) / 10000,
          sistema: data.sistema,
          cantidadCuotas: cuotas.length,
          fechaOtorgamiento: data.fechaOtorgamiento,
          fechaPrimeraCuota: cuotas[0].vencimiento,
          cuotas,
          observaciones: data.observaciones?.trim() || undefined,
        };
        if (id) {
          const p = tx.must("prestamos", id);
          if (p.anulado) throw new ErrorNegocio("El préstamo está anulado.");
          const debitadas = p.cuotas.filter((c) => !c.cancelada && c.vencimiento <= tx.ahora);
          for (const c of debitadas) {
            const n = cuotas.find((x) => x.numero === c.numero);
            if (!n || n.importe !== c.importe || n.vencimiento !== c.vencimiento) throw new ErrorNegocio(`La cuota ${c.numero} ya la debitó el banco: no se puede cambiar.`);
          }
          if (debitadas.length && p.bancoId !== b.id) throw new ErrorNegocio("El banco ya debitó cuotas: no se puede cambiar de banco.");
          let acreditacionId = p.acreditacionId;
          const acr = acreditacionId ? tx.find("movimientosBanco", acreditacionId) : undefined;
          if (data.acreditar) {
            const mov = { bancoId: b.id, razonSocialId, fecha: data.fechaOtorgamiento, importe: campos.capital, concepto: `Acreditación ${campos.descripcion}` };
            if (acr && !acr.anulado) tx.patch("movimientosBanco", acr.id, mov);
            else acreditacionId = acreditar(tx, id, mov);
          } else if (acr && !acr.anulado) {
            tx.patch("movimientosBanco", acr.id, { anulado: true, motivoAnulacion: "Se quitó la acreditación del préstamo" });
            acreditacionId = undefined;
          }
          tx.patch("prestamos", id, { ...campos, acreditacionId });
          tx.auditar("Editó préstamo", "Prestamo", id, `${campos.descripcion} · ${b.nombre} · ${formatMoney(campos.capital)} · ${cuotas.length} cuotas`);
          return id;
        }
        const pid = newId("pre");
        const acreditacionId = data.acreditar ? acreditar(tx, pid, { bancoId: b.id, razonSocialId, fecha: data.fechaOtorgamiento, importe: campos.capital, concepto: `Acreditación ${campos.descripcion}` }) : undefined;
        const p: Prestamo = { id: pid, ...campos, acreditacionId, usuarioId: tx.usuarioId, ...tx.meta() };
        tx.insert("prestamos", p);
        tx.auditar("Registró préstamo", "Prestamo", pid, `${campos.descripcion} · ${b.nombre} · ${formatMoney(campos.capital)} · ${cuotas.length} cuotas · TNA ${campos.tasaNominalAnual}%`);
        return pid;
      }),

    /**
     * Precancelación: se paga lo que falta en una fecha y las cuotas que vencían después ya no se debitan.
     * El pago sale del banco del préstamo.
     */
    precancelarPrestamo: (id: string, data: { fecha: string; importe: number }) =>
      ejecutar(get, set, (tx) => {
        exigir(tx, "caja.administrar");
        const p = tx.must("prestamos", id);
        if (p.anulado) throw new ErrorNegocio("El préstamo está anulado.");
        if (p.canceladoEn) throw new ErrorNegocio("El préstamo ya fue precancelado.");
        const importe = r2(data.importe);
        if (!(importe > 0)) throw new ErrorNegocio("Ingresá el importe de la precancelación.");
        const restantes = p.cuotas.filter((c) => !c.cancelada && c.vencimiento > data.fecha);
        if (!restantes.length) throw new ErrorNegocio("No quedan cuotas por vencer después de esa fecha.");
        const b = tx.must("bancos", p.bancoId);
        tx.insert("movimientosBanco", { id: newId("mbc"), bancoId: b.id, razonSocialId: p.razonSocialId, fecha: data.fecha, tipo: "EGRESO", signo: -1, importe, concepto: `Precancelación ${p.descripcion}`, categoria: "Préstamos", referenciaTipo: "PRESTAMO", referenciaId: p.id, usuarioId: tx.usuarioId, ...tx.meta() });
        tx.patch("prestamos", id, { canceladoEn: data.fecha, cuotas: p.cuotas.map((c) => (restantes.some((r) => r.numero === c.numero) ? { ...c, cancelada: true } : c)) });
        tx.auditar("Precanceló préstamo", "Prestamo", id, `${p.descripcion} · ${restantes.length} cuotas · ${formatMoney(importe)}`);
      }),

    /** Anula un préstamo cargado por error: deja de contar la acreditación, las cuotas y la precancelación. */
    anularPrestamo: (id: string, motivo = "") =>
      ejecutar(get, set, (tx) => {
        exigir(tx, "caja.administrar");
        const p = tx.must("prestamos", id);
        if (p.anulado) throw new ErrorNegocio("Ya está anulado.");
        const m = motivo.trim() || "Préstamo anulado";
        for (const x of tx.get("movimientosBanco")) if (x.referenciaTipo === "PRESTAMO" && x.referenciaId === id && !x.anulado) tx.patch("movimientosBanco", x.id, { anulado: true, motivoAnulacion: m });
        tx.patch("prestamos", id, { anulado: true, motivoAnulacion: motivo.trim() || undefined });
        const e = estadoPrestamo(p, tx.ahora);
        tx.auditar("Anuló préstamo", "Prestamo", id, `${p.descripcion} · ${e.pagadas} cuotas debitadas${motivo.trim() ? ` · ${motivo.trim()}` : ""}`);
      }),

    // ── Calendario de vencimientos ──
    /** Alta (con repetición mensual o semanal) o edición de un pago programado pendiente. */
    guardarVencimiento: (data: VencimientoInput, id?: string) =>
      ejecutar(get, set, (tx) => {
        exigir(tx, "caja.operar");
        const concepto = data.concepto.trim();
        if (!concepto) throw new ErrorNegocio("Escribí el concepto (ej. Alquiler depósito).");
        const importe = r2(data.importe);
        if (!(importe > 0)) throw new ErrorNegocio("Ingresá un importe mayor a cero.");
        const usaBanco = data.medio === "BANCO" || data.medio === "CHEQUE" || data.medio === "VEP";
        if ((data.medio === "BANCO" || data.medio === "CHEQUE") && !data.bancoId) throw new ErrorNegocio("Elegí de qué banco sale.");
        const bancoId = usaBanco && data.bancoId ? banco(tx, data.bancoId).id : undefined;
        let cajaId: string | undefined;
        if (data.medio === "EFECTIVO" && data.cajaId) {
          const c = tx.must("cajas", data.cajaId);
          if (!aceptaMoneda(c, "ARS")) throw new ErrorNegocio(`${c.nombre} es una caja en dólares.`);
          cajaId = c.id;
        }
        const campos = {
          concepto,
          categoria: data.categoria.trim() || "Otros",
          importe,
          medio: data.medio,
          bancoId,
          cajaId,
          razonSocialId: validarRazonSocial(tx, data.razonSocialId),
          numeroCheque: data.medio === "CHEQUE" ? data.numeroCheque?.trim() || undefined : undefined,
          observaciones: data.observaciones?.trim() || undefined,
        };
        if (id) {
          const v = tx.must("vencimientos", id);
          if (v.estado !== "PENDIENTE") throw new ErrorNegocio(v.estado === "PAGADO" ? "Ya está pagado: anulá el pago para modificarlo." : "Está anulado.");
          tx.patch("vencimientos", id, { ...campos, fecha: data.fecha });
          tx.auditar("Editó vencimiento", "Vencimiento", id, `${concepto} · ${formatMoney(importe)}`);
          return id;
        }
        const veces = data.repetir ? Math.min(Math.max(1, Math.floor(data.repetir.veces)), 60) : 1;
        const serieId = veces > 1 ? newId("ser") : undefined;
        let primero = "";
        for (let k = 0; k < veces; k++) {
          const fecha = k === 0 ? data.fecha : data.repetir?.cada === "SEMANAL" ? addDays(new Date(data.fecha), 7 * k).toISOString() : vencimientoCuota(data.fecha, k + 1);
          const v: Vencimiento = { id: newId("ven"), fecha, ...campos, serieId, estado: "PENDIENTE", usuarioId: tx.usuarioId, ...tx.meta() };
          tx.insert("vencimientos", v);
          if (!primero) primero = v.id;
        }
        tx.auditar("Programó vencimiento", "Vencimiento", primero, `${concepto} · ${formatMoney(importe)}${veces > 1 ? ` · ${veces} ${data.repetir?.cada === "SEMANAL" ? "semanas" : "meses"}` : ""}`);
        return primero;
      }),

    /** Marca pagado un vencimiento: sale del banco (débito, transferencia, VEP, cheque) o de la caja (efectivo). */
    pagarVencimiento: (id: string, data: PagoVencimientoInput) =>
      ejecutar(get, set, (tx) => {
        exigir(tx, "caja.operar");
        pagarVencimientoTx(tx, id, data);
      }),

    /** Vuelve a pendiente un vencimiento pagado (anula el movimiento de banco o de caja). */
    anularPagoVencimiento: (id: string) =>
      ejecutar(get, set, (tx) => {
        exigir(tx, "caja.operar");
        const v = tx.must("vencimientos", id);
        if (v.estado !== "PAGADO") throw new ErrorNegocio("No está pagado.");
        if (v.movimientoBancoId && tx.find("movimientosBanco", v.movimientoBancoId)) tx.patch("movimientosBanco", v.movimientoBancoId, { anulado: true, motivoAnulacion: "Se anuló el pago del vencimiento" });
        if (v.movimientoCajaId && tx.find("movimientosCaja", v.movimientoCajaId)) tx.patch("movimientosCaja", v.movimientoCajaId, { anulado: true, motivoAnulacion: "Se anuló el pago del vencimiento" });
        tx.patch("vencimientos", id, { estado: "PENDIENTE", pagadoEn: undefined, importePagado: undefined, movimientoBancoId: undefined, movimientoCajaId: undefined });
        tx.auditar("Anuló pago de vencimiento", "Vencimiento", id, v.concepto);
      }),

    /** Saca un vencimiento pendiente del calendario (o ese y los siguientes de la misma serie). */
    eliminarVencimiento: (id: string, siguientes = false) =>
      ejecutar(get, set, (tx) => {
        exigir(tx, "caja.operar");
        const v = tx.must("vencimientos", id);
        if (v.estado === "PAGADO") throw new ErrorNegocio("Ya está pagado: anulá el pago primero.");
        const lista = siguientes && v.serieId ? tx.get("vencimientos").filter((x) => x.serieId === v.serieId && x.estado === "PENDIENTE" && x.fecha >= v.fecha) : [v];
        for (const x of lista) tx.patch("vencimientos", x.id, { estado: "ANULADO" });
        tx.auditar("Eliminó vencimiento", "Vencimiento", id, `${v.concepto}${lista.length > 1 ? ` · ${lista.length} de la serie` : ""}`);
        return lista.length;
      }),
  };
}

function acreditar(tx: Tx, prestamoId: string, m: { bancoId: string; razonSocialId?: string; fecha: string; importe: number; concepto: string }): string {
  const id = newId("mbc");
  tx.insert("movimientosBanco", { id, ...m, tipo: "INGRESO", signo: 1, categoria: "Préstamos", referenciaTipo: "PRESTAMO", referenciaId: prestamoId, usuarioId: tx.usuarioId, ...tx.meta() });
  return id;
}
