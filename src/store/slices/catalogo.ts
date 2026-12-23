import { errorConversiones } from "@/domain/sueltos";
import { soloSusClientes, veCliente } from "@/domain/visibilidad";
import type { Cliente, ListaPrecios, Obra, PrecioProducto, Producto, Proveedor, Rubro } from "@/domain/types";
import { calcularPrecioDesdeMarkup, aplicarCambiosPrecio, calcularActualizacionMasiva, costoEnPesos, type CambioPrecio, type Redondeo } from "@/domain/precios";
import { validarCUIT, buscarPorCuit } from "@/domain/cuit";
import { errorUnidadAlternativa } from "@/domain/unidades";
import { esVendedor } from "@/domain/vendedores";
import { mensajeNombreRepetido, nombreRepetidoEnRubro, preciosParaCosto } from "@/domain/duplicar";
import { newId } from "@/lib/utils";
import { ErrorNegocio, ejecutar, exigir } from "../helpers";
import type { Tx } from "../tx";
import type { GetFn, SetFn } from "../types";

export type ProductoInput = Omit<Producto, "id" | "creadoEn" | "actualizadoEn">;
export type ProveedorInput = Omit<Proveedor, "id" | "creadoEn" | "actualizadoEn">;
export type ClienteInput = Omit<Cliente, "id" | "creadoEn" | "actualizadoEn">;

/** Bolsón / bolsita vinculado desde la ficha del material a granel (ej. Bolsón piedra = 900 kg de Piedra a granel). */
export interface VinculoPresentacion {
  productoId: string;
  cantidad: number;
  unidad: Producto["unidad"];
}

/**
 * Deja como presentaciones de `material` exactamente las de `vinculos`: desvincula las que ya no
 * están y vincula (o cambia el contenido de) las nuevas. Cada una se valida como si se guardara
 * desde su propia ficha.
 */
function vincularPresentaciones(tx: Tx, material: Producto, vinculos: VinculoPresentacion[]) {
  if (vinculos.length && material.presentacionDeId) throw new ErrorNegocio(`${material.nombre} es una presentación: no puede tener bolsones o bolsitas propios.`);
  const vistos = new Set<string>();
  for (const v of vinculos) {
    if (vistos.has(v.productoId)) throw new ErrorNegocio("Hay un bolsón o bolsita repetido.");
    vistos.add(v.productoId);
  }
  for (const p of tx.get("productos").filter((x) => x.presentacionDeId === material.id && !vistos.has(x.id))) {
    tx.patch("productos", p.id, { presentacionDeId: undefined, presentacionCantidad: undefined, presentacionUnidad: undefined });
    tx.auditar("Editó producto", "Producto", p.id, `${p.nombre}: ya no se arma con ${material.nombre}`);
  }
  for (const v of vinculos) {
    const p = tx.must("productos", v.productoId);
    if (p.id === material.id) throw new ErrorNegocio("Un artículo no puede ser presentación de sí mismo.");
    const iguales = p.presentacionDeId === material.id && p.presentacionCantidad === v.cantidad && p.presentacionUnidad === v.unidad;
    if (iguales) continue;
    const data = { ...p, presentacionDeId: material.id, presentacionCantidad: v.cantidad, presentacionUnidad: v.unidad };
    const err = errorConversiones(data, tx.get("productos"));
    if (err) throw new ErrorNegocio(`${p.nombre}: ${err}`);
    tx.patch("productos", p.id, { presentacionDeId: material.id, presentacionCantidad: v.cantidad, presentacionUnidad: v.unidad });
    tx.auditar("Editó producto", "Producto", p.id, `${p.nombre}: se arma con ${v.cantidad} ${v.unidad} de ${material.nombre}`);
  }
}

/** Lo que el usuario cambia al duplicar (el resto se copia del origen). `precios`: listaId → precio. */
export interface DuplicarProductoInput {
  codigo: string;
  nombre: string;
  rubroId?: string;
  descripcion?: string;
  marca?: string;
  unidad?: Producto["unidad"];
  unidadesPorPallet?: number;
  proveedorHabitualId?: string;
  codigoBarras?: string;
  pesoKg?: number;
  monedaCosto?: Producto["monedaCosto"];
  costoUSD?: number;
  costoUltimo?: number;
  stockMinimo?: number;
  activo?: boolean;
  unidadAlternativa?: Producto["unidadAlternativa"];
  factorAlternativa?: number;
  conversiones?: Producto["conversiones"];
  presentacionDeId?: string;
  presentacionCantidad?: number;
  presentacionUnidad?: Producto["presentacionUnidad"];
  precios?: Record<string, number>;
}

/** Una fila de "Crear serie": cambia nombre, código, peso, costo, stock mínimo y precios. */
export interface FilaSerieInput {
  codigo: string;
  nombre: string;
  pesoKg?: number;
  costoUltimo: number;
  stockMinimo: number;
  precios?: Record<string, number>;
}

/**
 * Alta de un artículo derivado de `origen` (duplicar / serie): copia los datos del origen salvo
 * código de barras, stock, movimientos, acopios, adjuntos e historial; nace con stock 0 en cada
 * depósito y con los precios indicados (o recalculados con el markup efectivo del origen).
 * Valida código único, nombre distinto dentro del rubro y código de barras único.
 */
function crearDerivado(tx: Tx, origen: Producto, c: DuplicarProductoInput, reservadosNombres: Set<string> = new Set()): Producto {
  const codigo = c.codigo.trim().toUpperCase();
  const nombre = c.nombre.trim().replace(/\s+/g, " ");
  if (!codigo) throw new ErrorNegocio("Ingresá el código.");
  if (!nombre) throw new ErrorNegocio("Ingresá el nombre.");
  const rubroId = c.rubroId ?? origen.rubroId;
  const rubro = tx.must("rubros", rubroId);
  const productos = tx.get("productos");
  const dupCodigo = productos.find((p) => p.codigo.toUpperCase() === codigo);
  if (dupCodigo) throw new ErrorNegocio(`El código ${codigo} ya existe (${dupCodigo.nombre}).`);
  const clave = `${rubroId}|${nombre.toLowerCase()}`;
  const dupNombre = nombreRepetidoEnRubro(nombre, rubroId, productos);
  if (dupNombre) throw new ErrorNegocio(`"${nombre}": ${mensajeNombreRepetido(dupNombre)}`);
  if (reservadosNombres.has(clave)) throw new ErrorNegocio(`Ya existe un artículo con el nombre "${nombre}"; cambiá el nombre o el diámetro/medida.`);
  reservadosNombres.add(clave);
  const barras = (c.codigoBarras ?? "").replace(/\D/g, "");
  if (barras) {
    const dupBarras = productos.find((p) => (p.codigoBarras ?? "") === barras);
    if (dupBarras) throw new ErrorNegocio(`El código de barras ${barras} ya es de ${dupBarras.codigo} ${dupBarras.nombre}.`);
  }
  const costo = c.costoUltimo ?? origen.costoUltimo;
  if (costo < 0) throw new ErrorNegocio("El costo no puede ser negativo.");
  let data: ProductoInput = {
    codigo,
    nombre,
    descripcion: c.descripcion ?? origen.descripcion,
    rubroId,
    unidadNegocioId: rubro.unidadNegocioId,
    marca: c.marca ?? origen.marca,
    unidad: c.unidad ?? origen.unidad,
    unidadesPorPallet: c.unidadesPorPallet ?? origen.unidadesPorPallet,
    proveedorHabitualId: c.proveedorHabitualId ?? origen.proveedorHabitualId,
    codigoBarras: barras || undefined,
    pesoKg: c.pesoKg ?? origen.pesoKg,
    monedaCosto: c.monedaCosto ?? origen.monedaCosto,
    costoUSD: (c.monedaCosto ?? origen.monedaCosto) === "USD" ? (c.costoUSD ?? origen.costoUSD) : undefined,
    costoUltimo: costo,
    costoPromedio: costo,
    fechaUltimoCosto: tx.ahora,
    stockMinimo: c.stockMinimo ?? origen.stockMinimo,
    depositoSalidaId: origen.depositoSalidaId,
    activo: c.activo ?? origen.activo,
    unidadAlternativa: "unidadAlternativa" in c ? c.unidadAlternativa : origen.unidadAlternativa,
    factorAlternativa: "unidadAlternativa" in c ? c.factorAlternativa : origen.factorAlternativa,
    conversiones: c.conversiones ?? origen.conversiones,
    presentacionDeId: "presentacionDeId" in c ? c.presentacionDeId : origen.presentacionDeId,
    presentacionCantidad: "presentacionDeId" in c ? c.presentacionCantidad : origen.presentacionCantidad,
    presentacionUnidad: "presentacionDeId" in c ? c.presentacionUnidad : origen.presentacionUnidad,
  };
  if (!data.presentacionDeId) data = { ...data, presentacionCantidad: undefined, presentacionUnidad: undefined };
  const errConv = errorConversiones(data, productos);
  if (errConv) throw new ErrorNegocio(errConv);
  data = normalizarCostoUSD(tx, data);
  data = { ...data, costoPromedio: data.costoUltimo };
  const nuevo: Producto = { ...data, id: newId("prod"), ...tx.meta() };
  tx.insert("productos", nuevo);
  for (const d of tx.get("depositos")) tx.insert("stock", { id: newId("stk"), productoId: nuevo.id, depositoId: d.id, cantidadFisica: 0, ...tx.meta() });
  const listas = tx.get("listasPrecios").filter((l) => !l.clienteId);
  const calculados = preciosParaCosto(origen, tx.get("precios"), listas, nuevo.costoUltimo);
  for (const l of listas) {
    const precio = c.precios?.[l.id] ?? calculados[l.id];
    if (!(precio >= 0)) throw new ErrorNegocio(`Precio inválido para la lista ${l.nombre}.`);
    tx.insert("precios", { id: newId("pre"), productoId: nuevo.id, listaPreciosId: l.id, precio, ...tx.meta() } as PrecioProducto);
  }
  return nuevo;
}

/** Recalcular precios desde el costo en USD con el tipo de cambio vigente del servidor. */
export interface RecalculoDesdeUSD {
  tipo: "DESDE_USD";
  /** listaPreciosId → markup (base 100). */
  markups: Record<string, number>;
  redondeo?: Redondeo;
}

/** Tipo de cambio vigente (lo inyecta el servidor en `config.tipoCambioVigente`). */
export function tipoCambioVigente(tx: Tx) {
  const tc = tx.config.tipoCambioVigente;
  if (!tc || !(tc.valor > 0)) throw new ErrorNegocio("No hay tipo de cambio disponible: revisalo en Configuración → Parámetros.", "SIN_TIPO_CAMBIO");
  return tc;
}

/** Artículo con costo en USD: el costo en pesos se calcula con el tipo de cambio vigente. */
export function normalizarCostoUSD(tx: Tx, data: ProductoInput, previo?: Producto): ProductoInput {
  if (data.monedaCosto !== "USD") return { ...data, monedaCosto: "ARS", costoUSD: undefined };
  if (!((data.costoUSD ?? 0) > 0)) throw new ErrorNegocio("Ingresá el costo en dólares.");
  const tc = tipoCambioVigente(tx);
  const costoUltimo = costoEnPesos(data.costoUSD!, tc.valor);
  const cambio = !previo || previo.costoUltimo !== costoUltimo;
  return {
    ...data,
    costoUltimo,
    costoPromedio: data.costoPromedio || costoUltimo,
    fechaUltimoCosto: cambio ? tx.ahora : data.fechaUltimoCosto,
  };
}

/** Catálogo: productos, precios, proveedores, clientes, listas y rubros. */
export function crearSliceCatalogo(set: SetFn, get: GetFn) {
  return {
    /** `presentaciones`: si llega, los bolsones / bolsitas que se arman con este material (reemplaza los vínculos). */
    guardarProducto: (data: ProductoInput, id?: string, presentaciones?: VinculoPresentacion[]) =>
      ejecutar(get, set, (tx) => {
        exigir(tx, "productos.editar");
        if (!data.nombre.trim()) throw new ErrorNegocio("El nombre es obligatorio.");
        const errAlt = errorUnidadAlternativa(data);
        if (errAlt) throw new ErrorNegocio(errAlt);
        const errConv = errorConversiones({ ...data, id }, tx.get("productos"));
        if (errConv) throw new ErrorNegocio(errConv);
        // Los opcionales que no llegan (vacíos) se borran: si no, al editar quedaría el valor anterior.
        const conPres = !!data.presentacionDeId;
        data = {
          ...data,
          conversiones: data.conversiones?.length ? data.conversiones : undefined,
          presentacionDeId: conPres ? data.presentacionDeId : undefined,
          presentacionCantidad: conPres ? data.presentacionCantidad : undefined,
          presentacionUnidad: conPres ? data.presentacionUnidad : undefined,
          depositoSalidaId: data.depositoSalidaId && tx.find("depositos", data.depositoSalidaId) ? data.depositoSalidaId : undefined,
          unidadAlternativa: data.unidadAlternativa,
          factorAlternativa: data.unidadAlternativa ? data.factorAlternativa : undefined,
        };
        data = { ...data, unidadNegocioId: tx.must("rubros", data.rubroId).unidadNegocioId };
        data = normalizarCostoUSD(tx, data, id ? tx.must("productos", id) : undefined);
        const dup = tx.get("productos").find((p) => p.codigo.toLowerCase() === data.codigo.trim().toLowerCase() && p.id !== id);
        if (dup) throw new ErrorNegocio(`El código ${data.codigo} ya existe (${dup.nombre}).`);
        if (id) {
          tx.patch("productos", id, { ...data, codigo: data.codigo.trim() });
          tx.auditar("Editó producto", "Producto", id, data.nombre);
          if (presentaciones) vincularPresentaciones(tx, tx.must("productos", id), presentaciones);
          return id;
        }
        const nuevo: Producto = { ...data, codigo: data.codigo.trim(), id: newId("prod"), ...tx.meta() };
        tx.insert("productos", nuevo);
        for (const d of tx.get("depositos"))
          tx.insert("stock", { id: newId("stk"), productoId: nuevo.id, depositoId: d.id, cantidadFisica: 0, ...tx.meta() });
        for (const l of tx.get("listasPrecios").filter((x) => !x.clienteId))
          tx.insert("precios", {
            id: newId("pre"),
            productoId: nuevo.id,
            listaPreciosId: l.id,
            precio: calcularPrecioDesdeMarkup(nuevo.costoPromedio || nuevo.costoUltimo, l.markupPorDefecto),
            ...tx.meta(),
          });
        tx.auditar("Creó producto", "Producto", nuevo.id, `${nuevo.codigo} ${nuevo.nombre}`);
        if (presentaciones) vincularPresentaciones(tx, nuevo, presentaciones);
        return nuevo.id;
      }),

    /**
     * Elimina un artículo que nunca se usó (cargado por error o de prueba): sin stock, sin
     * documentos y sin movimientos. Se borran sus precios, sus filas de stock en cero y su
     * precio congelado en los acopios (cada acopio congela toda la lista de su unidad).
     * Si ya operó, hay que desactivarlo.
     */
    eliminarProducto: (id: string) =>
      ejecutar(get, set, (tx) => {
        exigir(tx, "productos.editar");
        const p = tx.must("productos", id);
        const usa = (items: { productoId: string }[] | undefined) => !!items?.some((i) => i.productoId === id);
        const cuenta = <T,>(lista: T[], f: (x: T) => boolean) => lista.filter(f).length;
        const docs: [string, string, number][] = [
          ["nota de pedido", "notas de pedido", cuenta(tx.get("notasPedido"), (x) => usa(x.items))],
          ["cotización", "cotizaciones", cuenta(tx.get("cotizaciones"), (x) => usa(x.items))],
          ["remito", "remitos", cuenta(tx.get("remitos"), (x) => usa(x.items))],
          ["comprobante", "comprobantes", cuenta(tx.get("comprobantes"), (x) => usa(x.items))],
          ["devolución", "devoluciones", cuenta(tx.get("devoluciones"), (x) => usa(x.items))],
          ["despacho", "despachos", cuenta(tx.get("despachos"), (x) => usa(x.items))],
          ["orden de compra", "órdenes de compra", cuenta(tx.get("ordenesCompra"), (x) => usa(x.items))],
          ["recepción", "recepciones", cuenta(tx.get("recepciones"), (x) => usa(x.items))],
          ["ajuste de stock", "ajustes de stock", cuenta(tx.get("ajustes"), (x) => usa(x.items))],
          ["transferencia", "transferencias", cuenta(tx.get("transferencias"), (x) => usa(x.items))],
          ["acopio con proveedor", "acopios con proveedores", cuenta(tx.get("acopiosProveedor"), (x) => usa(x.items))],
        ];
        const con = docs.filter(([, , n]) => n > 0).map(([uno, varios, n]) => `${n} ${n === 1 ? uno : varios}`);
        if (con.length) throw new ErrorNegocio(`${p.nombre} ya tiene ${con.join(", ")}: no se puede eliminar. Desactivalo desde su ficha para que no aparezca al vender.`);
        const stock = tx.get("stock").filter((s) => s.productoId === id);
        if (stock.some((s) => Math.abs(s.cantidadFisica) > 1e-9)) throw new ErrorNegocio(`${p.nombre} tiene stock físico: no se puede eliminar. Desactivalo desde su ficha o ajustá el stock a 0 primero.`);
        for (const s of stock) tx.remove("stock", s.id);
        for (const pr of tx.get("precios").filter((x) => x.productoId === id)) tx.remove("precios", pr.id);
        for (const a of tx.get("acopios").filter((x) => x.preciosCongelados.some((c) => c.productoId === id)))
          tx.patch("acopios", a.id, { preciosCongelados: a.preciosCongelados.filter((c) => c.productoId !== id) });
        for (const a of tx.get("acopiosProveedor").filter((x) => x.preciosCongelados.some((c) => c.productoId === id)))
          tx.patch("acopiosProveedor", a.id, { preciosCongelados: a.preciosCongelados.filter((c) => c.productoId !== id) });
        tx.remove("productos", id);
        tx.auditar("Eliminó artículo", "Producto", id, `${p.codigo} · ${p.nombre}`);
      }),

    /** Duplicar artículo: crea uno NUEVO a partir de otro (el origen no se modifica). */
    duplicarProducto: (origenId: string, cambios: DuplicarProductoInput) =>
      ejecutar(get, set, (tx) => {
        exigir(tx, "productos.editar");
        const origen = tx.must("productos", origenId);
        const nuevo = crearDerivado(tx, origen, cambios);
        tx.auditar("Duplicó artículo", "Producto", nuevo.id, `Duplicó el artículo ${origen.codigo} → ${nuevo.codigo} · ${nuevo.nombre}`);
        return nuevo.id;
      }),

    /** Crear serie: varios artículos derivados del mismo origen en una sola transacción (todos o ninguno). */
    crearSerieProductos: (origenId: string, filas: FilaSerieInput[]) =>
      ejecutar(get, set, (tx) => {
        exigir(tx, "productos.editar");
        const origen = tx.must("productos", origenId);
        if (!filas.length) throw new ErrorNegocio("Agregá al menos una fila.");
        const codigos = new Set<string>();
        const nombres = new Set<string>();
        const creados: Producto[] = [];
        filas.forEach((f, i) => {
          const cod = f.codigo.trim().toUpperCase();
          if (codigos.has(cod)) throw new ErrorNegocio(`Fila ${i + 1}: el código ${cod} está repetido en la serie.`);
          codigos.add(cod);
          if (!(f.costoUltimo > 0)) throw new ErrorNegocio(`Fila ${i + 1}: el costo tiene que ser mayor a 0.`);
          try {
            creados.push(crearDerivado(tx, origen, { codigo: f.codigo, nombre: f.nombre, pesoKg: f.pesoKg, costoUltimo: f.costoUltimo, stockMinimo: f.stockMinimo, precios: f.precios, monedaCosto: "ARS" }, nombres));
          } catch (e) {
            if (e instanceof ErrorNegocio) throw new ErrorNegocio(`Fila ${i + 1}: ${e.message}`);
            throw e;
          }
        });
        tx.auditar("Creó serie de artículos", "Producto", origen.id, `Creó una serie de ${creados.length} artículos a partir de ${origen.codigo}: ${creados.map((p) => p.codigo).join(", ")}`);
        return { ids: creados.map((p) => p.id), codigos: creados.map((p) => p.codigo) };
      }),

    /** Quita el precio cargado a mano de una lista especial (vuelve a calcularse por la regla). */
    quitarPrecioLista: (productoId: string, listaPreciosId: string) =>
      ejecutar(get, set, (tx) => {
        exigir(tx, "precios.editar");
        const l = tx.must("listasPrecios", listaPreciosId);
        if (!l.clienteId) throw new ErrorNegocio("Solo se quitan precios de listas especiales.");
        const p = tx.get("precios").find((x) => x.productoId === productoId && x.listaPreciosId === listaPreciosId);
        if (p) tx.remove("precios", p.id);
        tx.auditar("Quitó precio especial", "Cliente", l.clienteId, `${tx.find("productos", productoId)?.codigo ?? ""} · ${l.nombre}`);
      }),

    actualizarPrecio: (productoId: string, listaPreciosId: string, precio: number) =>
      ejecutar(get, set, (tx) => {
        exigir(tx, "precios.editar");
        if (precio < 0) throw new ErrorNegocio("El precio no puede ser negativo.");
        const existente = tx.get("precios").find((p) => p.productoId === productoId && p.listaPreciosId === listaPreciosId);
        if (existente) tx.patch("precios", existente.id, { precio });
        else tx.insert("precios", { id: newId("pre"), productoId, listaPreciosId, precio, ...tx.meta() } as PrecioProducto);
        const p = tx.must("productos", productoId);
        const l = tx.must("listasPrecios", listaPreciosId);
        tx.auditar("Actualizó precio", "Producto", productoId, `${p.codigo} · ${l.nombre}: ${precio}`);
      }),

    /**
     * `recalculo` DESDE_USD: los `nuevo` que manda la pantalla son solo la vista previa; acá se
     * recalculan con el tipo de cambio vigente del servidor y se actualiza el costo en pesos.
     */
    aplicarCambiosPrecios: (cambios: CambioPrecio[], descripcion: string, recalculo?: RecalculoDesdeUSD) =>
      ejecutar(get, set, (tx) => {
        exigir(tx, "precios.editar");
        if (recalculo) {
          const tc = tipoCambioVigente(tx);
          const filtro = { productoIds: [...new Set(cambios.map((c) => c.productoId))], listaIds: [...new Set(cambios.map((c) => c.listaPreciosId))] };
          cambios = calcularActualizacionMasiva(tx.get("precios"), tx.get("productos"), filtro, { tipo: "DESDE_USD", markups: recalculo.markups, tipoCambio: tc.valor }, recalculo.redondeo ?? 10);
          for (const pid of new Set(cambios.map((c) => c.productoId))) {
            const p = tx.must("productos", pid);
            const costo = costoEnPesos(p.costoUSD ?? 0, tc.valor);
            if (costo !== p.costoUltimo) tx.patch("productos", pid, { costoUltimo: costo, fechaUltimoCosto: tx.ahora });
          }
          descripcion = `${descripcion} · dólar ${tc.valor}`;
        }
        if (!cambios.length) throw new ErrorNegocio(recalculo ? "Ninguno de los artículos elegidos tiene costo en USD." : "No hay productos para actualizar.");
        const nuevos = aplicarCambiosPrecio(tx.get("precios"), cambios, tx.ahora);
        for (const p of nuevos) {
          const viejo = tx.find("precios", p.id);
          if (viejo && viejo.precio !== p.precio) tx.patch("precios", p.id, { precio: p.precio });
        }
        // Artículos que todavía no tenían fila de precio en esa lista: se crea.
        const existentes = new Set(tx.get("precios").map((p) => `${p.productoId}|${p.listaPreciosId}`));
        for (const c of cambios)
          if (!existentes.has(`${c.productoId}|${c.listaPreciosId}`))
            tx.insert("precios", { id: newId("pre"), productoId: c.productoId, listaPreciosId: c.listaPreciosId, precio: c.nuevo, ...tx.meta() } as PrecioProducto);
        const productos = new Set(cambios.map((c) => c.productoId)).size;
        tx.auditar("Actualización masiva de precios", "ListaPrecios", "masiva", `${descripcion} · ${productos} productos`);
        return productos;
      }),

    guardarProveedor: (data: ProveedorInput, id?: string) =>
      ejecutar(get, set, (tx) => {
        exigir(tx, "proveedores.editar");
        if (!data.razonSocial.trim()) throw new ErrorNegocio("La razón social es obligatoria.");
        // CUIT/CUIL opcional (proveedores sin factura); si se carga, tiene que ser válido.
        if (data.cuit?.trim()) {
          const err = validarCUIT(data.cuit);
          if (err) throw new ErrorNegocio(err);
        }
        const dupP = buscarPorCuit(tx.get("proveedores"), data.cuit, id);
        if (dupP) throw new ErrorNegocio(`Ya existe el proveedor ${dupP.razonSocial} con ese CUIT.`);
        if (!id && !data.codigo) data = { ...data, codigo: `P${String(tx.get("proveedores").length + 1).padStart(4, "0")}` };
        if (id) {
          tx.patch("proveedores", id, data);
          tx.auditar("Editó proveedor", "Proveedor", id, data.razonSocial);
          return id;
        }
        const nuevo: Proveedor = { ...data, id: newId("prov"), ...tx.meta() };
        tx.insert("proveedores", nuevo);
        tx.auditar("Creó proveedor", "Proveedor", nuevo.id, data.razonSocial);
        return nuevo.id;
      }),

    /** Elimina un cliente sin documentos (y sus obras). Si ya operó, hay que desactivarlo. */
    eliminarCliente: (id: string) =>
      ejecutar(get, set, (tx) => {
        exigir(tx, "clientes.editar");
        const c = tx.must("clientes", id);
        const docs: [string, number][] = [
          ["notas de pedido", tx.get("notasPedido").filter((x) => x.clienteId === id).length],
          ["cotizaciones", tx.get("cotizaciones").filter((x) => x.clienteId === id).length],
          ["acopios", tx.get("acopios").filter((x) => x.clienteId === id).length],
          ["remitos", tx.get("remitos").filter((x) => x.clienteId === id).length],
          ["comprobantes", tx.get("comprobantes").filter((x) => x.clienteId === id).length],
          ["recibos", tx.get("cobranzas").filter((x) => x.clienteId === id).length],
          ["devoluciones", tx.get("devoluciones").filter((x) => x.clienteId === id).length],
          ["despachos", tx.get("despachos").filter((x) => x.clienteId === id).length],
          ["cheques", tx.get("cheques").filter((x) => x.clienteId === id).length],
        ];
        const con = docs.filter(([, n]) => n > 0).map(([k, n]) => `${n} ${k}`);
        if (con.length) throw new ErrorNegocio(`${c.razonSocial} ya tiene ${con.join(", ")}: no se puede eliminar. Desactivalo desde su ficha para que no aparezca al vender.`);
        for (const o of tx.get("obras").filter((x) => x.clienteId === id)) tx.remove("obras", o.id);
        tx.remove("clientes", id);
        tx.auditar("Eliminó cliente", "Cliente", id, `${c.codigo} · ${c.razonSocial}`);
      }),

    guardarCliente: (data: ClienteInput, id?: string) =>
      ejecutar(get, set, (tx) => {
        exigir(tx, "clientes.editar");
        if (!data.razonSocial.trim()) throw new ErrorNegocio("La razón social es obligatoria.");
        // CUIT/CUIL opcional (clientes sin factura); si se carga, tiene que ser válido.
        if (data.cuit?.trim()) {
          const err = validarCUIT(data.cuit);
          if (err) throw new ErrorNegocio(err);
        }
        const dupC = buscarPorCuit(tx.get("clientes"), data.cuit, id);
        const yo = tx.find("usuarios", tx.usuarioId);
        if (dupC && yo && !veCliente(yo, dupC)) throw new ErrorNegocio("Ese CUIT ya está cargado en un cliente de otro vendedor: pedile a Administración que te lo asigne.");
        if (dupC) throw new ErrorNegocio(`Ya existe el cliente ${dupC.razonSocial} con ese CUIT.`);
        // Rol Ventas: el cliente que carga queda a su nombre (es de los que ve) y no lo puede pasar a otro.
        if (yo && soloSusClientes(yo)) data = { ...data, vendedorId: id ? tx.must("clientes", id).vendedorId : yo.id };
        // También es proveedor: vínculo para compensar cuentas corrientes ("" = quitar el vínculo).
        if (data.proveedorId !== undefined) {
          if (data.proveedorId) {
            tx.must("proveedores", data.proveedorId);
            const otro = tx.get("clientes").find((c) => c.proveedorId === data.proveedorId && c.id !== id);
            if (otro) throw new ErrorNegocio(`Ese proveedor ya está vinculado al cliente ${otro.razonSocial}.`);
          } else data = { ...data, proveedorId: undefined };
        }
        if (!id && !data.codigo) {
          const max = tx.get("clientes").reduce((m, c) => Math.max(m, Number(c.codigo.replace(/\D/g, "")) || 0), 0);
          data = { ...data, codigo: `C${String(max + 1).padStart(4, "0")}` };
        }
        if (id) {
          tx.patch("clientes", id, data);
          tx.auditar("Editó cliente", "Cliente", id, data.razonSocial);
          return id;
        }
        const nuevo: Cliente = { ...data, id: newId("cli"), ...tx.meta() };
        tx.insert("clientes", nuevo);
        tx.auditar("Creó cliente", "Cliente", nuevo.id, data.razonSocial);
        return nuevo.id;
      }),

    /**
     * Vendedores: asigna (o quita, con `vendedorId` null) un vendedor a varios clientes de una vez.
     * Las ventas nuevas de esos clientes salen a su nombre; las ya hechas no cambian.
     */
    asignarClientesVendedor: (vendedorId: string | null, clienteIds: string[]) =>
      ejecutar(get, set, (tx) => {
        exigir(tx, "clientes.editar");
        const yo = tx.find("usuarios", tx.usuarioId);
        if (yo && soloSusClientes(yo)) throw new ErrorNegocio("Solo Dueño o Administración asignan clientes a los vendedores.", "PERMISO");
        const v = vendedorId ? tx.must("usuarios", vendedorId) : undefined;
        if (v && !esVendedor(v)) throw new ErrorNegocio(`${v.nombre} no es vendedor: marcalo como vendedor primero.`);
        if (v && !v.activo) throw new ErrorNegocio(`${v.nombre} está desactivado.`);
        const ids = [...new Set(clienteIds)];
        if (!ids.length) throw new ErrorNegocio("Elegí al menos un cliente.");
        let cambiados = 0;
        for (const id of ids) {
          const c = tx.must("clientes", id);
          if ((c.vendedorId ?? null) === (vendedorId ?? null)) continue;
          tx.patch("clientes", id, { vendedorId: vendedorId ?? undefined });
          cambiados++;
        }
        tx.auditar(v ? "Asignó clientes a vendedor" : "Quitó vendedor a clientes", "Usuario", vendedorId ?? "", `${v?.nombre ?? "Sin vendedor"} · ${cambiados} cliente${cambiados === 1 ? "" : "s"}`);
        return cambiados;
      }),

    /** Marca (o desmarca) a un usuario como vendedor. Los de rol Ventas siempre lo son. */
    marcarVendedor: (usuarioId: string, es: boolean) =>
      ejecutar(get, set, (tx) => {
        exigir(tx, "config.ver");
        const u = tx.must("usuarios", usuarioId);
        if (!es && u.rol === "VENTAS") throw new ErrorNegocio(`${u.nombre} tiene rol Ventas: es vendedor siempre.`);
        if (!es) {
          const n = tx.get("clientes").filter((c) => c.vendedorId === u.id).length;
          if (n) throw new ErrorNegocio(`${u.nombre} tiene ${n} cliente${n === 1 ? "" : "s"} asignado${n === 1 ? "" : "s"}: pasalos a otro vendedor primero.`);
        }
        tx.patch("usuarios", u.id, { esVendedor: es });
        tx.auditar(es ? "Marcó como vendedor" : "Dejó de ser vendedor", "Usuario", u.id, u.nombre);
      }),

    /** Alta / edición de obra (también alta rápida desde cualquier selector de obra). */
    guardarObra: (data: Omit<Obra, "id" | "creadoEn" | "actualizadoEn">, id?: string) =>
      ejecutar(get, set, (tx) => {
        exigir(tx, "ventas.editar");
        if (!data.nombre.trim()) throw new ErrorNegocio("El nombre de la obra es obligatorio.");
        if (id) {
          tx.patch("obras", id, { ...data, nombre: data.nombre.trim() });
          tx.auditar("Editó obra", "Cliente", data.clienteId, data.nombre);
          return id;
        }
        const o: Obra = { ...data, nombre: data.nombre.trim(), id: newId("obra"), ...tx.meta() };
        tx.insert("obras", o);
        tx.auditar("Creó obra", "Cliente", data.clienteId, data.nombre);
        return o.id;
      }),

    guardarLista: (data: Omit<ListaPrecios, "id" | "creadoEn" | "actualizadoEn">, id?: string) =>
      ejecutar(get, set, (tx) => {
        exigir(tx, "precios.editar");
        if (!data.nombre.trim()) throw new ErrorNegocio("El nombre es obligatorio.");
        if (data.clienteId) {
          // Lista especial de un cliente: el cliente pasa a usarla; al desactivarla vuelve a su lista base.
          const cli = tx.must("clientes", data.clienteId);
          if (data.listaBaseId && tx.find("listasPrecios", data.listaBaseId)?.clienteId) throw new ErrorNegocio("La lista base tiene que ser una lista general.");
          if (id) {
            if (tx.must("listasPrecios", id).clienteId !== cli.id) throw new ErrorNegocio("Esa lista no es la lista especial del cliente.");
            tx.patch("listasPrecios", id, data);
            if (!data.activa && cli.listaPreciosId === id) tx.patch("clientes", cli.id, { listaPreciosId: data.listaBaseId ?? "lst_gen" });
            if (data.activa && cli.listaPreciosId !== id) tx.patch("clientes", cli.id, { listaPreciosId: id });
            tx.auditar("Editó lista especial", "Cliente", cli.id, `${data.nombre}${data.activa ? "" : " · desactivada"}`);
            return id;
          }
          if (tx.get("listasPrecios").some((l) => l.clienteId === cli.id)) throw new ErrorNegocio("El cliente ya tiene una lista especial.");
          const lista: ListaPrecios = { ...data, id: newId("lst"), ...tx.meta() };
          tx.insert("listasPrecios", lista);
          tx.patch("clientes", cli.id, { listaPreciosId: lista.id });
          tx.auditar("Creó lista especial", "Cliente", cli.id, `${data.nombre} · base ${tx.find("listasPrecios", data.listaBaseId ?? "")?.nombre ?? "—"}`);
          return lista.id;
        }
        if (id) {
          if (tx.must("listasPrecios", id).clienteId) throw new ErrorNegocio("Las listas especiales se editan desde la ficha del cliente.");
          tx.patch("listasPrecios", id, data);
          tx.auditar("Editó lista de precios", "ListaPrecios", id, data.nombre);
          return id;
        }
        const lista: ListaPrecios = { ...data, id: newId("lst"), ...tx.meta() };
        tx.insert("listasPrecios", lista);
        for (const p of tx.get("productos"))
          tx.insert("precios", {
            id: newId("pre"),
            productoId: p.id,
            listaPreciosId: lista.id,
            precio: calcularPrecioDesdeMarkup(p.costoPromedio, data.markupPorDefecto),
            ...tx.meta(),
          });
        tx.auditar("Creó lista de precios", "ListaPrecios", lista.id, `${data.nombre} (${data.markupPorDefecto} %)`);
        return lista.id;
      }),

    guardarRubro: (data: Omit<Rubro, "id" | "creadoEn" | "actualizadoEn">, id?: string) =>
      ejecutar(get, set, (tx) => {
        exigir(tx, "productos.editar");
        if (!data.nombre.trim()) throw new ErrorNegocio("El nombre es obligatorio.");
        if (!/^\d{2,3}$/.test(data.prefijo)) throw new ErrorNegocio("El prefijo debe ser numérico (2 o 3 dígitos).");
        if (id) {
          tx.patch("rubros", id, data);
          return id;
        }
        const r: Rubro = { ...data, id: newId("rub"), ...tx.meta() };
        tx.insert("rubros", r);
        tx.auditar("Creó rubro", "Rubro", r.id, data.nombre);
        return r.id;
      }),
  };
}
