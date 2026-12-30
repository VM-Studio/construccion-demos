import { addDays, parseISO } from "date-fns";
import type { Acopio, AjusteAcopio, Circuito, Comprobante, FormaPagoAcopio, ItemAcopio, MedioCobro } from "@/domain/types";
import { numeroCorto } from "@/domain/numeracion";
import { articulosAcopiados, importeAcopio, notasDelAcopio } from "@/domain/acopios";
import { estadoPorSaldo } from "@/domain/cuentasCorrientes";
import { cantidadEnVenta, esAlternativa, lineaDesdeVenta } from "@/domain/unidades";
import { formatMoney, formatQty } from "@/lib/format";
import { redondear, round3 } from "@/lib/redondeo";
import { textoCantidad } from "@/lib/lineas";
import { newId, round2 } from "@/lib/utils";
import { ErrorNegocio, ejecutar, exigir } from "../helpers";
import { actualizarEstadoAcopio, crearFacturaVenta, puntoVentaDe, saldoAcopio, validarRazonSocial } from "../ops";
import { anularFacturaTx } from "../anulacion";
import { imputarSaldosAFavor, registrarCobro } from "./finanzas";
import type { GetFn, SetFn } from "../types";
import type { Tx } from "../tx";

export interface AcopioInput {
  clienteId: string;
  sucursalId: string;
  depositoId: string;
  vendedorId?: string;
  fechaCreacion: string;
  fechaVencimiento: string;
  circuito: Circuito;
  obraIds: string[];
  importe: number;
  alicuotaIIBBPct: number;
  formaPago: FormaPagoAcopio;
  listaPreciosBaseId: string;
  unidadNegocioId: string;
  /** Precios ajustados manualmente antes de congelar (productoId → precio). */
  ajustesPrecio?: Record<string, number>;
  /** Artículos que acopia (ej. 200 bolsas de cemento): si hay, el importe es Σ cantidad × precio. */
  items?: ItemAcopio[];
  observaciones?: string;
  /** Si es anticipo: medios con los que paga ahora. */
  medios?: MedioCobro[];
  /** Razón social (multiempresa) elegida a mano. */
  razonSocialId?: string;
}

/** Lo que se puede cambiar de un acopio ya creado (botón «Modificar»). */
export interface ModificacionAcopio {
  obraIds: string[];
  observaciones?: string;
  /** Acopio por artículos: los artículos con su cantidad, precio congelado y comentario. */
  items?: ItemAcopio[];
  /** Acopio solo por importe: el importe nuevo. */
  importe?: number;
}

/** Artículo acopiado tal como se guarda: lo cargado en su unidad (65 barras) y el precio sin perder centavos. */
function itemAcopio(tx: Tx, i: ItemAcopio): ItemAcopio {
  const p = tx.must("productos", i.productoId);
  const alt = esAlternativa(p, i.unidadVenta) && (i.cantidadVenta ?? 0) > 0;
  return {
    productoId: i.productoId,
    ...(alt ? { ...lineaDesdeVenta(i.cantidadVenta!, p, i.unidadVenta), unidadVenta: i.unidadVenta } : { cantidad: round3(i.cantidad) }),
    precio: redondear(i.precio, 6),
    ...(i.observacion?.trim() ? { observacion: i.observacion.trim() } : {}),
  };
}

/** "65 barras", "200 bolsas": la cantidad del artículo como se cargó. */
function cantidadAcopiada(tx: Tx, i: ItemAcopio): string {
  const p = tx.find("productos", i.productoId);
  return textoCantidad(cantidadEnVenta(i, p), esAlternativa(p, i.unidadVenta) ? i.unidadVenta! : (p?.unidad ?? "UN"), p);
}

/**
 * Nota de crédito por parte del importe de un acopio (al bajarlo o al cancelarlo): se aplica primero
 * a lo que la factura del acopio tenga impago y el resto le queda a favor al cliente.
 */
function notaCreditoAcopio(tx: Tx, a: Acopio, devolver: number, observaciones: string): Comprobante {
  const factura = tx.get("comprobantes").find((c) => a.comprobanteIds.includes(c.id) && c.tipo === "FACTURA" && c.estado !== "ANULADO");
  const neto = a.circuito === 1 ? round2(devolver / (1 + tx.config.ivaPct / 100)) : devolver;
  const nc: Comprobante = {
    id: newId("cmp"),
    tipo: "NOTA_CREDITO",
    letra: factura?.letra,
    circuito: a.circuito,
    numero: tx.numero("NC", a.circuito, puntoVentaDe(tx, a.sucursalId)),
    clienteId: a.clienteId,
    acopioId: a.id,
    comprobanteOrigenId: factura?.id,
    sucursalId: a.sucursalId,
    ...(a.razonSocialId ? { razonSocialId: a.razonSocialId } : {}),
    fecha: tx.ahora,
    subtotal: neto,
    iva: round2(devolver - neto),
    total: devolver,
    saldoPendiente: 0,
    estado: "PAGADO",
    observaciones,
    ...tx.meta(),
  };
  // Si las facturas del acopio tienen saldo impago se aplica ahí; lo pagado queda a favor del cliente.
  let resto = devolver;
  const aplicadoA: { comprobanteId: string; importe: number }[] = [];
  for (const f of tx.get("comprobantes").filter((c) => a.comprobanteIds.includes(c.id) && c.tipo === "FACTURA" && c.estado !== "ANULADO" && c.saldoPendiente > 0.009)) {
    if (resto < 0.01) break;
    const aplicar = round2(Math.min(f.saldoPendiente, resto));
    aplicadoA.push({ comprobanteId: f.id, importe: aplicar });
    const saldo = round2(f.saldoPendiente - aplicar);
    tx.patch("comprobantes", f.id, { saldoPendiente: saldo, estado: saldo < 0.01 ? "PAGADO" : "PARCIAL" });
    resto = round2(resto - aplicar);
  }
  if (aplicadoA.length) nc.aplicadoA = aplicadoA;
  nc.saldoPendiente = -round2(resto);
  nc.estado = resto < 0.01 ? "PAGADO" : "PENDIENTE";
  tx.insert("comprobantes", nc);
  return nc;
}

/** Acopios de clientes por monto: alta con precios congelados, traspasos, ajustes, vencimiento y cancelación. */
export function crearSliceAcopios(set: SetFn, get: GetFn) {
  return {
    crearAcopio: (data: AcopioInput) =>
      ejecutar(get, set, (tx) => {
        exigir(tx, "acopios.editar");
        if (!data.clienteId) throw new ErrorNegocio("Elegí un cliente.");
        // Acopio por artículos: cada uno con su cantidad y precio; el importe sale de ahí.
        const items = (data.items ?? []).filter((i) => i.productoId).map((i) => itemAcopio(tx, i));
        for (const i of items) {
          const p = tx.must("productos", i.productoId);
          if (!(i.cantidad > 0)) throw new ErrorNegocio(`Indicá cuánto acopia de ${p.nombre}.`);
          if (!(i.precio >= 0)) throw new ErrorNegocio(`Revisá el precio de ${p.nombre}.`);
        }
        if (new Set(items.map((i) => i.productoId)).size !== items.length) throw new ErrorNegocio("Hay un artículo repetido: sumá las cantidades en una sola línea.");
        if (items.length) data = { ...data, importe: importeAcopio(items, (pid) => tx.find("productos", pid)) };
        if (!(data.importe > 0)) throw new ErrorNegocio(items.length ? "Los artículos acopiados no tienen precio." : "Ingresá el importe del acopio.");
        if (parseISO(data.fechaVencimiento) <= parseISO(data.fechaCreacion)) throw new ErrorNegocio("El vencimiento tiene que ser posterior a la fecha de creación.");
        const c = tx.must("clientes", data.clienteId);
        const precios = new Map(tx.get("precios").filter((p) => p.listaPreciosId === data.listaPreciosBaseId).map((p) => [p.productoId, p.precio]));
        const productos = tx.get("productos").filter((p) => p.activo && p.unidadNegocioId === data.unidadNegocioId);
        const preciosCongelados = productos.map((p) => ({
          productoId: p.id,
          precio: items.find((i) => i.productoId === p.id)?.precio ?? data.ajustesPrecio?.[p.id] ?? precios.get(p.id) ?? 0,
          costoSnapshot: p.costoPromedio,
        }));
        // Un artículo acopiado de otra unidad de negocio (o inactivo) también queda congelado a su precio.
        for (const i of items)
          if (!preciosCongelados.some((p) => p.productoId === i.productoId)) preciosCongelados.push({ productoId: i.productoId, precio: i.precio, costoSnapshot: tx.must("productos", i.productoId).costoPromedio });
        if (!data.obraIds.length) throw new ErrorNegocio("Asociá el acopio a al menos una obra del cliente.");
        if (!preciosCongelados.some((p) => p.precio > 0)) throw new ErrorNegocio("La lista elegida no tiene precios para esta unidad de negocio: no hay nada que congelar.", "SIN_PRECIOS");
        const ajustados = Object.keys(data.ajustesPrecio ?? {}).filter((k) => data.ajustesPrecio![k] !== precios.get(k));
        const importeConIIBB = round2(data.importe * (1 + (data.alicuotaIIBBPct || 0) / 100));
        const a: Acopio = {
          id: newId("aco"),
          numero: tx.numero("AC", data.circuito, puntoVentaDe(tx, data.sucursalId)),
          circuito: data.circuito,
          clienteId: c.id,
          sucursalId: data.sucursalId,
          depositoId: data.depositoId,
          vendedorId: data.vendedorId ?? c.vendedorId ?? tx.usuarioId,
          obraIds: data.obraIds,
          fechaCreacion: data.fechaCreacion,
          fechaVencimiento: data.fechaVencimiento,
          importe: round2(data.importe),
          alicuotaIIBBPct: data.alicuotaIIBBPct || 0,
          importeConIIBB,
          formaPago: data.formaPago,
          listaPreciosBaseId: data.listaPreciosBaseId,
          unidadNegocioId: data.unidadNegocioId,
          preciosCongelados,
          ...(items.length ? { items } : {}),
          ...(validarRazonSocial(tx, data.razonSocialId) ? { razonSocialId: data.razonSocialId } : {}),
          comprobanteIds: [],
          reciboIds: [],
          estado: "VIGENTE",
          observaciones: data.observaciones,
          ...tx.meta(),
        };
        tx.insert("acopios", a);
        const fac = crearFacturaVenta(tx, {
          clienteId: c.id,
          sucursalId: data.sucursalId,
          circuito: data.circuito,
          fecha: data.fechaCreacion,
          total: importeConIIBB,
          acopioId: a.id,
          vencimientoDias: data.formaPago === "ANTICIPO" ? 0 : 30,
          observaciones: `Acopio ${a.numero}`,
        });
        a.comprobanteIds.push(fac.id);
        if (data.formaPago === "ANTICIPO" && data.medios?.length) {
          const cob = registrarCobro(tx, { clienteId: c.id, circuito: data.circuito, sucursalId: data.sucursalId, razonSocialId: a.razonSocialId, fecha: data.fechaCreacion, medios: data.medios, imputaciones: [{ comprobanteId: fac.id, importe: fac.total }] });
          a.reciboIds.push(cob.id);
        } else {
          // Lo que el cliente ya había pagado a cuenta (o le quedó a favor de un acopio eliminado) se
          // descuenta de lo que pacta ahora: si es anticipo, queda para cobrar solo el resto.
          const aplicado = imputarSaldosAFavor(tx, c.id, { deudaIds: [fac.id] });
          if (aplicado > 0) tx.auditar("Aplicó saldo a favor", "Comprobante", fac.id, `${fac.numero} · ${formatMoney(aplicado)}`);
        }
        tx.patch("acopios", a.id, { comprobanteIds: a.comprobanteIds, reciboIds: a.reciboIds });
        const acopiados = items.map((i) => `${tx.find("productos", i.productoId)?.nombre ?? ""} × ${cantidadAcopiada(tx, i)}`).join(", ");
        tx.auditar("Creó acopio", "Acopio", a.id, `${a.numero} · ${c.razonSocial} · ${formatMoney(a.importe)}${acopiados ? ` · ${acopiados}` : ""} · ${preciosCongelados.length} precios congelados`);
        if (ajustados.length) tx.auditar("Ajustó precios antes de congelar", "Acopio", a.id, `${ajustados.length} productos con precio manual`);
        return { id: a.id, numero: a.numero, comprobanteId: fac.id, aCobrar: tx.must("comprobantes", fac.id).saldoPendiente };
      }),

    /**
     * Modificar un acopio ya creado: comentario de cada artículo, obras, observaciones y, si hace
     * falta, artículos, cantidades y precios (o el importe si es solo por importe). Lo ya retirado no
     * se puede bajar ni cambiar de precio. Si el importe cambia, la factura del acopio acompaña: la
     * interna (F2) se corrige; la fiscal (F1) lleva factura complementaria o nota de crédito.
     */
    modificarAcopio: (id: string, data: ModificacionAcopio) =>
      ejecutar(get, set, (tx) => {
        exigir(tx, "acopios.editar");
        const a = tx.must("acopios", id);
        if (a.estado === "CANCELADO") throw new ErrorNegocio("El acopio está cancelado: no se puede modificar.");
        const nombre = (pid: string) => tx.find("productos", pid)?.nombre ?? "El artículo";
        const obraIds = [...new Set(data.obraIds)];
        if (!obraIds.length) throw new ErrorNegocio("Asociá el acopio a al menos una obra del cliente.");
        for (const o of obraIds) if (tx.find("obras", o)?.clienteId !== a.clienteId) throw new ErrorNegocio("Hay obras que no son de este cliente.");
        const cambios: string[] = [];
        let items = a.items;
        let importe = a.importe;
        let preciosCongelados = a.preciosCongelados;
        if (a.items?.length) {
          const entrada = (data.items ?? a.items).filter((i) => i.productoId && i.cantidad > 0).map((i) => itemAcopio(tx, i));
          if (!entrada.length) throw new ErrorNegocio("Dejá al menos un artículo acopiado. Para dejarlo sin efecto usá «Cancelar y devolver saldo».");
          if (new Set(entrada.map((i) => i.productoId)).size !== entrada.length) throw new ErrorNegocio("Hay un artículo repetido: sumá las cantidades en una sola línea.");
          for (const i of entrada) if (!(i.precio > 0)) throw new ErrorNegocio(`Revisá el precio de ${nombre(i.productoId)}.`);
          const actual = articulosAcopiados(a, tx.get("notasPedido"), tx.get("devoluciones"), tx.get("productos"));
          for (const art of actual) {
            const nuevo = entrada.find((i) => i.productoId === art.productoId);
            const unidad = tx.find("productos", art.productoId)?.unidad ?? "UN";
            if (art.retirado <= 0.0005) continue;
            if (!nuevo) throw new ErrorNegocio(`${nombre(art.productoId)} ya tiene retiros (${formatQty(art.retirado, unidad)}): no se puede quitar del acopio.`);
            if (nuevo.cantidad < art.retirado - 0.0005) throw new ErrorNegocio(`${nombre(art.productoId)}: ya retiró ${formatQty(art.retirado, unidad)}; el acopio no puede quedar con menos que eso.`);
            const previo = a.items.find((i) => i.productoId === art.productoId);
            if (previo && Math.abs(previo.precio - nuevo.precio) > 0.00001) throw new ErrorNegocio(`${nombre(art.productoId)} ya tiene retiros a ${formatMoney(previo.precio)}: el precio congelado no se puede cambiar.`);
          }
          for (const i of entrada) {
            const previo = a.items.find((x) => x.productoId === i.productoId);
            if (!previo) cambios.push(`agregó ${nombre(i.productoId)} × ${cantidadAcopiada(tx, i)}`);
            else {
              if (Math.abs(previo.cantidad - i.cantidad) > 0.0005 || cantidadAcopiada(tx, previo) !== cantidadAcopiada(tx, i)) cambios.push(`${nombre(i.productoId)} ${cantidadAcopiada(tx, previo)} → ${cantidadAcopiada(tx, i)}`);
              if (Math.abs(previo.precio - i.precio) > 0.00001) cambios.push(`precio de ${nombre(i.productoId)} ${formatMoney(previo.precio)} → ${formatMoney(i.precio)}`);
              if ((previo.observacion ?? "") !== (i.observacion ?? "")) cambios.push(`comentario de ${nombre(i.productoId)}`);
            }
          }
          for (const p of a.items) if (!entrada.some((i) => i.productoId === p.productoId)) cambios.push(`quitó ${nombre(p.productoId)}`);
          items = entrada;
          importe = importeAcopio(entrada, (pid) => tx.find("productos", pid));
          // El precio de cada artículo acopiado es el congelado para sus retiros.
          preciosCongelados = a.preciosCongelados.map((pc) => {
            const it = entrada.find((i) => i.productoId === pc.productoId);
            return it && Math.abs(it.precio - pc.precio) > 0.00001 ? { ...pc, precio: it.precio } : pc;
          });
          for (const i of entrada) if (!preciosCongelados.some((p) => p.productoId === i.productoId)) preciosCongelados = [...preciosCongelados, { productoId: i.productoId, precio: i.precio, costoSnapshot: tx.must("productos", i.productoId).costoPromedio }];
        } else if (data.importe !== undefined) {
          importe = round2(data.importe);
          if (!(importe > 0)) throw new ErrorNegocio("Ingresá el importe del acopio.");
        }
        const diferencia = round2(importe - a.importe);
        if (Math.abs(diferencia) > 0.009) {
          const saldo = saldoAcopio(tx, a.id);
          if (saldo + diferencia < -0.009) throw new ErrorNegocio(`Ya retiró más de eso: con el cambio el saldo quedaría en ${formatMoney(saldo + diferencia)}.`);
          cambios.push(`importe ${formatMoney(a.importe)} → ${formatMoney(importe)}`);
        }
        const importeConIIBB = round2(importe * (1 + (a.alicuotaIIBBPct || 0) / 100));
        const difFactura = round2(importeConIIBB - a.importeConIIBB);
        const comprobanteIds = [...a.comprobanteIds];
        const out: { numero: string; facturaNumero?: string; notaCreditoNumero?: string; facturaCorregida?: string } = { numero: a.numero };
        if (Math.abs(difFactura) > 0.009) {
          const factura = tx.get("comprobantes").find((c) => comprobanteIds.includes(c.id) && c.tipo === "FACTURA" && c.estado !== "ANULADO");
          // Interna (F2, sin ARCA): se corrige la misma factura mientras no quede por debajo de lo ya cobrado.
          const interna = factura && factura.circuito === 2 && (factura.arcaEstado ?? "NO_APLICA") === "NO_APLICA";
          if (interna && factura.saldoPendiente + difFactura >= -0.009) {
            const total = round2(factura.total + difFactura);
            const saldo = round2(Math.max(0, factura.saldoPendiente + difFactura));
            tx.patch("comprobantes", factura.id, { total, subtotal: total, iva: 0, saldoPendiente: saldo, estado: estadoPorSaldo(total, saldo) });
            out.facturaCorregida = factura.numero;
          } else if (difFactura > 0) {
            const fac = crearFacturaVenta(tx, { clienteId: a.clienteId, sucursalId: a.sucursalId, circuito: a.circuito, fecha: tx.ahora, total: difFactura, acopioId: a.id, vencimientoDias: a.formaPago === "ANTICIPO" ? 0 : 30, observaciones: `Ampliación del acopio ${a.numero}` });
            comprobanteIds.push(fac.id);
            out.facturaNumero = fac.numero;
          } else {
            out.notaCreditoNumero = notaCreditoAcopio(tx, a, -difFactura, `Modificación del acopio ${a.numero}: baja de ${formatMoney(-difFactura)}`).numero;
          }
        }
        const obs = data.observaciones !== undefined ? data.observaciones.trim() || undefined : a.observaciones;
        if ((obs ?? "") !== (a.observaciones ?? "")) cambios.push("observaciones");
        if (obraIds.length !== a.obraIds.length || obraIds.some((o) => !a.obraIds.includes(o))) cambios.push("obras");
        tx.patch("acopios", a.id, { obraIds, observaciones: obs, items, importe, importeConIIBB, preciosCongelados, comprobanteIds });
        actualizarEstadoAcopio(tx, a.id);
        const docs = [out.facturaCorregida && `factura ${out.facturaCorregida} corregida`, out.facturaNumero && `factura ${out.facturaNumero}`, out.notaCreditoNumero && `nota de crédito ${out.notaCreditoNumero}`].filter(Boolean);
        tx.auditar("Modificó acopio", "Acopio", a.id, `${a.numero} · ${cambios.length ? cambios.join(" · ") : "sin cambios"}${docs.length ? ` · ${docs.join(" · ")}` : ""}`);
        return out;
      }),

    /** Traspasa saldo de un acopio a otro del mismo cliente: ACD de salida y de entrada. */
    traspasarSaldo: (origenId: string, destinoId: string, monto: number, descripcion?: string) =>
      ejecutar(get, set, (tx) => {
        exigir(tx, "acopios.traspasar");
        const o = tx.must("acopios", origenId);
        const d = tx.must("acopios", destinoId);
        if (o.id === d.id) throw new ErrorNegocio("Elegí otro acopio de destino.");
        if (o.clienteId !== d.clienteId) throw new ErrorNegocio("Solo se puede traspasar entre acopios del mismo cliente.");
        if (d.estado === "CANCELADO") throw new ErrorNegocio("El acopio de destino está cancelado.");
        const saldo = saldoAcopio(tx, o.id);
        if (!(monto > 0)) throw new ErrorNegocio("Ingresá un monto mayor a cero.");
        if (monto > saldo + 0.005) throw new ErrorNegocio(`El monto supera el saldo disponible (${formatMoney(saldo)}).`);
        const desc = descripcion?.trim() || `${numeroCorto(d.numero).replace(" ", " ")}. Se traspasa el saldo del ${numeroCorto(o.numero)}, a pedido del cliente.`;
        const pv = puntoVentaDe(tx, d.sucursalId);
        const salida: AjusteAcopio = {
          id: newId("acd"),
          numero: tx.numero("ACD", o.circuito, puntoVentaDe(tx, o.sucursalId)),
          circuito: o.circuito,
          acopioId: o.id,
          fecha: tx.ahora,
          tipo: "TRASPASO_SALIDA",
          acopioRelacionadoId: d.id,
          monto: -round2(monto),
          descripcion: `${numeroCorto(o.numero)}. Se traspasa el saldo al ${numeroCorto(d.numero)}, a pedido del cliente.`,
          usuarioId: tx.usuarioId,
          ...tx.meta(),
        };
        const entrada: AjusteAcopio = {
          ...salida,
          id: newId("acd"),
          numero: tx.numero("ACD", d.circuito, pv),
          circuito: d.circuito,
          acopioId: d.id,
          tipo: "TRASPASO_ENTRADA",
          acopioRelacionadoId: o.id,
          monto: round2(monto),
          descripcion: desc,
        };
        tx.insert("ajustesAcopio", salida);
        tx.insert("ajustesAcopio", entrada);
        actualizarEstadoAcopio(tx, o.id);
        actualizarEstadoAcopio(tx, d.id);
        tx.auditar("Traspasó saldo de acopio", "Acopio", d.id, `${o.numero} → ${d.numero} · ${formatMoney(monto)}`);
        return { salida: salida.numero, entrada: entrada.numero };
      }),

    /** Ajuste manual de saldo (DUENO/ADMIN) con motivo: genera un ACD. */
    ajustarSaldoAcopio: (id: string, monto: number, motivo: string) =>
      ejecutar(get, set, (tx) => {
        exigir(tx, "acopios.autorizar");
        const a = tx.must("acopios", id);
        if (!monto) throw new ErrorNegocio("Ingresá un monto distinto de cero.");
        if (!motivo.trim()) throw new ErrorNegocio("El motivo es obligatorio.");
        const aj: AjusteAcopio = {
          id: newId("acd"),
          numero: tx.numero("ACD", a.circuito, puntoVentaDe(tx, a.sucursalId)),
          circuito: a.circuito,
          acopioId: a.id,
          fecha: tx.ahora,
          tipo: "AJUSTE",
          monto: round2(monto),
          descripcion: `${numeroCorto(a.numero)}. ${motivo.trim()}`,
          usuarioId: tx.usuarioId,
          ...tx.meta(),
        };
        tx.insert("ajustesAcopio", aj);
        actualizarEstadoAcopio(tx, a.id);
        tx.auditar("Ajustó saldo de acopio", "Acopio", a.id, `${aj.numero} · ${formatMoney(monto)} · ${motivo}`);
        return aj.numero;
      }),

    extenderVencimientoAcopio: (id: string, nuevaFecha: string) =>
      ejecutar(get, set, (tx) => {
        exigir(tx, "acopios.autorizar");
        const a = tx.must("acopios", id);
        if (parseISO(nuevaFecha) <= parseISO(a.fechaVencimiento)) throw new ErrorNegocio("La nueva fecha tiene que ser posterior al vencimiento actual.");
        tx.patch("acopios", id, { fechaVencimiento: nuevaFecha });
        actualizarEstadoAcopio(tx, id);
        tx.auditar("Extendió vencimiento de acopio", "Acopio", id, `${a.numero} → ${nuevaFecha.slice(0, 10)}`);
      }),

    /** Cancela el acopio; si estaba facturado y pagado, el saldo vuelve al cliente con una NC. */
    cancelarAcopio: (id: string, motivo: string) =>
      ejecutar(get, set, (tx) => {
        exigir(tx, "acopios.autorizar");
        const a = tx.must("acopios", id);
        if (a.estado === "CANCELADO") throw new ErrorNegocio("El acopio ya está cancelado.");
        if (!motivo.trim()) throw new ErrorNegocio("El motivo es obligatorio.");
        const saldo = Math.max(0, saldoAcopio(tx, id));
        let ncNumero: string | undefined;
        if (saldo > 0.009) {
          // Todo lo que no retiró deja de deberse, con su IIBB: cancela lo impago de la factura y lo ya pagado queda a favor.
          const devolver = round2(saldo * (a.importe ? a.importeConIIBB / a.importe : 1));
          ncNumero = notaCreditoAcopio(tx, a, devolver, `Cancelación de acopio ${a.numero}: ${motivo}`).numero;
        }
        tx.patch("acopios", id, { estado: "CANCELADO", observaciones: [a.observaciones, `Cancelado: ${motivo}`].filter(Boolean).join(" · ") });
        tx.auditar("Canceló acopio", "Acopio", id, `${a.numero} · saldo devuelto ${formatMoney(saldo)}${ncNumero ? ` · ${ncNumero}` : ""}`);
        return ncNumero;
      }),

    /**
     * Elimina un acopio mal cargado o duplicado como si nunca hubiera existido: se anulan su factura y
     * sus notas de crédito (también las de una cancelación anterior) y desaparece de la cuenta
     * corriente y de los listados. Los pagos se anulan con él (`ANULAR`: estaban mal cargados y sale la
     * plata de la caja) o quedan a favor del cliente (`A_FAVOR`: la plata se recibió). Con retiros o
     * traspasos no se puede: primero se anulan.
     */
    eliminarAcopio: (id: string, motivo: string, pagos: "ANULAR" | "A_FAVOR") =>
      ejecutar(get, set, (tx) => {
        exigir(tx, "acopios.autorizar");
        const a = tx.must("acopios", id);
        if (!motivo.trim()) throw new ErrorNegocio("El motivo es obligatorio.");
        const retiros = notasDelAcopio(id, tx.get("notasPedido"));
        if (retiros.length) throw new ErrorNegocio(`Ya tiene retiros (${retiros.map((n) => n.numero).slice(0, 3).join(", ")}${retiros.length > 3 ? "…" : ""}): anulalos primero o usá «Cancelar y devolver saldo».`);
        if (tx.get("ajustesAcopio").some((x) => x.acopioId === id && x.tipo !== "AJUSTE")) throw new ErrorNegocio("Tiene saldo traspasado con otro acopio: no se puede eliminar. Usá «Cancelar y devolver saldo».");
        const facturas = tx.get("comprobantes").filter((c) => a.comprobanteIds.includes(c.id) && c.tipo === "FACTURA" && c.estado !== "ANULADO");
        if (a.estado === "CANCELADO" && !facturas.length) throw new ErrorNegocio("El acopio ya está eliminado.");
        const cobrado = round2(tx.get("cobranzas").filter((c) => !c.anulado).reduce((s, c) => s + c.imputaciones.filter((i) => facturas.some((f) => f.id === i.comprobanteId)).reduce((x, i) => x + i.importe, 0), 0));
        for (const f of facturas) anularFacturaTx(tx, f.id, `Acopio ${a.numero} eliminado: ${motivo.trim()}`, { conservarPagos: pagos === "A_FAVOR" });
        tx.patch("acopios", id, { estado: "CANCELADO", observaciones: [a.observaciones, `Eliminado: ${motivo.trim()}`].filter(Boolean).join(" · ") });
        tx.auditar("Eliminó acopio", "Acopio", id, `${a.numero} · ${facturas.map((f) => f.numero).join(", ")}${cobrado > 0 ? ` · ${formatMoney(cobrado)} cobrado: ${pagos === "A_FAVOR" ? "queda a favor del cliente" : "recibo anulado"}` : ""} · ${motivo.trim()}`);
        return { numero: a.numero, cobrado };
      }),

    /** Recalcula estados derivados de todos los acopios (vencidos / agotados). */
    refrescarEstadosAcopios: () =>
      ejecutar(get, set, (tx) => {
        for (const a of tx.get("acopios")) if (a.estado !== "CANCELADO") actualizarEstadoAcopio(tx, a.id);
      }),
  };
}

export const vencimientoPorDefecto = (fecha: string, dias: number) => addDays(parseISO(fecha), dias).toISOString();
