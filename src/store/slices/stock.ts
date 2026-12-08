import type { AjusteStock, ItemAjuste, ItemTransferencia, TransferenciaStock } from "@/domain/types";
import { formatQty } from "@/lib/format";
import { newId } from "@/lib/utils";
import { ErrorNegocio, ejecutar, exigir, r2 } from "../helpers";
import { disponible, nombreProducto } from "../ops";
import { contenidoEnBase } from "@/domain/sueltos";
import type { GetFn, SetFn } from "../types";

/** Motivo de ajuste para cargar lo que ya hay en el galpón al arrancar con el sistema. */
export const INVENTARIO_INICIAL = "INVENTARIO_INICIAL";
/** Motivo del ajuste que registra un armado (o desarme) de bolsones / bolsitas desde el granel. */
export const ARMADO_PRESENTACIONES = "ARMADO_PRESENTACIONES";

export interface ArmadoInput {
  depositoId: string;
  /** Material a granel (arena, piedra…). */
  materialId: string;
  /** Presentaciones a armar (o desarmar) y cuántas. */
  items: { productoId: string; cantidad: number }[];
  /** true: las presentaciones vuelven al granel. */
  desarmar?: boolean;
  observacion?: string;
}

/** Stock: transferencias entre depósitos y ajustes. Nunca se toca cantidadFisica directo. */
export function crearSliceStock(set: SetFn, get: GetFn) {
  return {
    crearTransferencia: (data: { depositoOrigenId: string; depositoDestinoId: string; items: ItemTransferencia[]; observacion?: string }) =>
      ejecutar(get, set, (tx) => {
        exigir(tx, "stock.transferir");
        if (data.depositoOrigenId === data.depositoDestinoId) throw new ErrorNegocio("El depósito de origen y destino deben ser distintos.");
        const items = data.items.filter((i) => i.cantidad > 0);
        if (!items.length) throw new ErrorNegocio("Agregá al menos un producto con cantidad.");
        for (const it of items) {
          const disp = disponible(tx, it.productoId, data.depositoOrigenId);
          if (it.cantidad > disp + 1e-9) {
            const u = tx.find("productos", it.productoId)?.unidad ?? "UN";
            throw new ErrorNegocio(`${nombreProducto(tx, it.productoId)}: el disponible en origen es ${formatQty(Math.max(0, disp), u)} (lo pendiente de entrega no se puede transferir).`);
          }
        }
        const t: TransferenciaStock = {
          id: newId("trf"),
          numero: tx.numero("TRF", null, "0001"),
          depositoOrigenId: data.depositoOrigenId,
          depositoDestinoId: data.depositoDestinoId,
          items,
          estado: "PENDIENTE",
          usuarioId: tx.usuarioId,
          fecha: tx.ahora,
          observacion: data.observacion,
          ...tx.meta(),
        };
        tx.insert("transferencias", t);
        tx.auditar("Creó transferencia", "TransferenciaStock", t.id, `${t.numero} · ${items.length} productos`);
        return t;
      }),

    despacharTransferencia: (id: string) =>
      ejecutar(get, set, (tx) => {
        exigir(tx, "stock.transferir");
        const t = tx.must("transferencias", id);
        if (t.estado !== "PENDIENTE") throw new ErrorNegocio("Sólo se pueden despachar transferencias pendientes.");
        for (const it of t.items) {
          const fis = tx.fisico(it.productoId, t.depositoOrigenId);
          if (fis + 1e-9 < it.cantidad) throw new ErrorNegocio(`Sin stock físico suficiente de ${nombreProducto(tx, it.productoId)} en origen.`);
        }
        for (const it of t.items)
          tx.movimiento({ productoId: it.productoId, depositoId: t.depositoOrigenId, tipo: "TRANSFERENCIA_SALIDA", cantidad: it.cantidad, signo: -1, referenciaTipo: "TRANSFERENCIA", referenciaId: t.id });
        tx.patch("transferencias", id, { estado: "EN_TRANSITO", fechaDespacho: tx.ahora });
        tx.auditar("Despachó transferencia", "TransferenciaStock", id, t.numero);
      }),

    recibirTransferencia: (id: string) =>
      ejecutar(get, set, (tx) => {
        exigir(tx, "stock.transferir");
        const t = tx.must("transferencias", id);
        if (t.estado !== "EN_TRANSITO") throw new ErrorNegocio("Sólo se pueden recibir transferencias en tránsito.");
        for (const it of t.items)
          tx.movimiento({ productoId: it.productoId, depositoId: t.depositoDestinoId, tipo: "TRANSFERENCIA_ENTRADA", cantidad: it.cantidad, signo: 1, referenciaTipo: "TRANSFERENCIA", referenciaId: t.id });
        tx.patch("transferencias", id, { estado: "RECIBIDA", fechaRecepcion: tx.ahora });
        tx.auditar("Recibió transferencia", "TransferenciaStock", id, t.numero);
      }),

    cancelarTransferencia: (id: string) =>
      ejecutar(get, set, (tx) => {
        exigir(tx, "stock.transferir");
        const t = tx.must("transferencias", id);
        if (t.estado !== "PENDIENTE") throw new ErrorNegocio("Sólo se pueden cancelar transferencias pendientes.");
        tx.patch("transferencias", id, { estado: "CANCELADA" });
        tx.auditar("Canceló transferencia", "TransferenciaStock", id, t.numero);
      }),

    crearAjuste: (data: { depositoId: string; items: ItemAjuste[]; observacion?: string }) =>
      ejecutar(get, set, (tx) => {
        exigir(tx, "stock.ajustar");
        const items = data.items.filter((i) => i.cantidad > 0).map((i) => ({ ...i }));
        if (!items.length) throw new ErrorNegocio("Agregá al menos un producto con cantidad.");
        let valor = 0;
        for (const it of items) {
          const p = tx.must("productos", it.productoId);
          if (it.motivo === INVENTARIO_INICIAL) {
            if (it.signo !== 1) throw new ErrorNegocio(`${nombreProducto(tx, it.productoId)}: el inventario inicial siempre suma stock.`);
            if (it.costoUnitario !== undefined && !(it.costoUnitario >= 0)) throw new ErrorNegocio(`${nombreProducto(tx, it.productoId)}: el costo unitario no es válido.`);
          } else delete it.costoUnitario;
          valor += it.cantidad * (it.costoUnitario ?? p.costoPromedio);
          if (it.signo === -1 && tx.fisico(it.productoId, data.depositoId) + 1e-9 < it.cantidad)
            throw new ErrorNegocio(`${nombreProducto(tx, it.productoId)}: no se puede descontar más que el stock físico.`);
        }
        const soloInventario = items.every((i) => i.motivo === INVENTARIO_INICIAL);
        if (soloInventario && !data.observacion?.trim()) data = { ...data, observacion: "Inventario inicial" };
        if (valor > 500_000 && !data.observacion?.trim())
          throw new ErrorNegocio("El ajuste supera $ 500.000: la observación es obligatoria.", "OBSERVACION");
        const aj: AjusteStock = {
          id: newId("aju"),
          numero: tx.numero("AJU", null, "0001"),
          depositoId: data.depositoId,
          items,
          usuarioId: tx.usuarioId,
          fecha: tx.ahora,
          observacion: data.observacion,
          ...tx.meta(),
        };
        tx.insert("ajustes", aj);
        for (const it of items) {
          // Inventario inicial con costo: entra a ese costo y actualiza el costo promedio del artículo.
          if (it.costoUnitario !== undefined) {
            const p = tx.must("productos", it.productoId);
            const previo = Math.max(0, tx.fisicoTotal(it.productoId));
            const promedio = previo + it.cantidad > 0 ? (previo * p.costoPromedio + it.cantidad * it.costoUnitario) / (previo + it.cantidad) : it.costoUnitario;
            tx.patch("productos", p.id, {
              costoPromedio: r2(previo > 0 && p.costoPromedio > 0 ? promedio : it.costoUnitario),
              ...(p.costoUltimo > 0 ? {} : { costoUltimo: it.costoUnitario, fechaUltimoCosto: tx.ahora }),
            });
          }
          tx.movimiento({
            productoId: it.productoId,
            depositoId: data.depositoId,
            tipo: it.signo === 1 ? "AJUSTE_POSITIVO" : "AJUSTE_NEGATIVO",
            cantidad: it.cantidad,
            signo: it.signo,
            costoUnitario: it.costoUnitario,
            referenciaTipo: "AJUSTE",
            referenciaId: aj.id,
            observacion: it.motivo,
          });
        }
        tx.auditar(soloInventario ? "Cargó inventario inicial" : "Registró ajuste de stock", "AjusteStock", aj.id, `${aj.numero} · ${items.length} productos`);
        return aj;
      }),

    /**
     * Armar bolsones / bolsitas desde el material a granel: baja del granel lo que contienen
     * (convertido a su unidad) y suma las presentaciones a su stock, al costo del granel. Desarmar
     * hace lo inverso. Queda como un ajuste (motivo armado) con sus movimientos de stock.
     */
    armarPresentaciones: (data: ArmadoInput) =>
      ejecutar(get, set, (tx) => {
        exigir(tx, "stock.ajustar");
        const material = tx.must("productos", data.materialId);
        const lineas = data.items.filter((i) => i.cantidad > 0);
        if (!lineas.length) throw new ErrorNegocio("Indicá cuántas presentaciones armar.");
        let consumo = 0;
        const detalle: { productoId: string; cantidad: number; factor: number }[] = [];
        for (const l of lineas) {
          const pr = tx.must("productos", l.productoId);
          if (pr.presentacionDeId !== material.id) throw new ErrorNegocio(`${pr.nombre} no es una presentación de ${material.nombre}.`);
          const factor = contenidoEnBase(pr, material);
          if (!factor) throw new ErrorNegocio(`No se puede convertir lo que contiene ${pr.nombre} a ${material.unidad} de ${material.nombre}: cargá el peso por ${material.unidad} del material.`);
          if (pr.unidad !== "UN" && pr.unidad !== "BOLSA" && !Number.isInteger(l.cantidad)) throw new ErrorNegocio(`${pr.nombre}: la cantidad tiene que ser entera.`);
          detalle.push({ productoId: pr.id, cantidad: l.cantidad, factor });
          consumo += l.cantidad * factor;
        }
        consumo = Math.round(consumo * 1000) / 1000;
        const signoMaterial = data.desarmar ? 1 : -1;
        if (!data.desarmar && tx.fisico(material.id, data.depositoId) + 1e-6 < consumo)
          throw new ErrorNegocio(`No alcanza ${material.nombre} a granel: hacen falta ${formatQty(consumo, material.unidad)} y hay ${formatQty(Math.max(0, tx.fisico(material.id, data.depositoId)), material.unidad)}. Si en el playón hay más, primero ajustá el stock.`);
        if (data.desarmar)
          for (const d of detalle)
            if (tx.fisico(d.productoId, data.depositoId) + 1e-9 < d.cantidad) throw new ErrorNegocio(`${nombreProducto(tx, d.productoId)}: no hay ${d.cantidad} en stock para desarmar.`);
        // Costo: el de lo que contiene cada presentación, al costo promedio del granel.
        const costoBase = material.costoPromedio || material.costoUltimo;
        const items: ItemAjuste[] = [
          { productoId: material.id, cantidad: consumo, signo: signoMaterial as 1 | -1, motivo: ARMADO_PRESENTACIONES },
          ...detalle.map((d) => ({ productoId: d.productoId, cantidad: d.cantidad, signo: (-signoMaterial) as 1 | -1, motivo: ARMADO_PRESENTACIONES, costoUnitario: r2(costoBase * d.factor) })),
        ];
        const texto = detalle.map((d) => `${d.cantidad} ${nombreProducto(tx, d.productoId)}`).join(", ");
        const aj: AjusteStock = {
          id: newId("aju"),
          numero: tx.numero("AJU", null, "0001"),
          depositoId: data.depositoId,
          items,
          usuarioId: tx.usuarioId,
          fecha: tx.ahora,
          observacion: data.observacion?.trim() || `${data.desarmar ? "Desarme" : "Armado"}: ${texto}`,
          ...tx.meta(),
        };
        tx.insert("ajustes", aj);
        for (const it of items) {
          const esMaterial = it.productoId === material.id;
          // La presentación que entra lo hace al costo del granel que contiene (costo promedio ponderado).
          if (!esMaterial && it.signo === 1 && it.costoUnitario !== undefined) {
            const p = tx.must("productos", it.productoId);
            const previo = Math.max(0, tx.fisicoTotal(it.productoId));
            const promedio = previo + it.cantidad > 0 ? (previo * p.costoPromedio + it.cantidad * it.costoUnitario) / (previo + it.cantidad) : it.costoUnitario;
            tx.patch("productos", p.id, { costoPromedio: r2(previo > 0 && p.costoPromedio > 0 ? promedio : it.costoUnitario), ...(p.costoUltimo > 0 ? {} : { costoUltimo: it.costoUnitario, fechaUltimoCosto: tx.ahora }) });
          }
          tx.movimiento({
            productoId: it.productoId,
            depositoId: data.depositoId,
            tipo: it.signo === 1 ? "FRACCIONAMIENTO_ENTRADA" : "FRACCIONAMIENTO_SALIDA",
            cantidad: it.cantidad,
            signo: it.signo,
            costoUnitario: esMaterial ? costoBase : it.costoUnitario,
            referenciaTipo: "AJUSTE",
            referenciaId: aj.id,
            observacion: `${data.desarmar ? "Desarme" : "Armado"} ${aj.numero}`,
          });
        }
        tx.auditar(data.desarmar ? "Desarmó presentaciones" : "Armó presentaciones", "AjusteStock", aj.id, `${aj.numero} · ${material.nombre} ${data.desarmar ? "+" : "−"}${formatQty(consumo, material.unidad)} · ${texto}`);
        return { id: aj.id, numero: aj.numero, consumo };
      }),
  };
}
