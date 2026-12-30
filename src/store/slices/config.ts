import { round2 } from "@/lib/redondeo";
import type { Banco, CondicionIVA, Configuracion, DatosEmpresa, RazonSocial, Sucursal, UnidadNegocio, Usuario } from "@/domain/types";
import { validarCUIT } from "@/domain/cuit";
import { newId } from "@/lib/utils";
import { ErrorNegocio, ejecutar, exigir } from "../helpers";
import type { Tx } from "../tx";
import { validarCambioUsuario } from "@/domain/usuarios";
import type { GetFn, SetFn } from "../types";

export interface RazonSocialInput {
  nombre: string;
  cuit?: string;
  condicionIVA?: CondicionIVA;
  direccion?: string;
  activa: boolean;
}

export interface BancoInput {
  nombre: string;
  descripcion?: string;
  saldoInicial: number;
  saldoInicialFecha?: string;
  /** Titular de la cuenta (para ver los saldos por empresa). */
  razonSocialId?: string;
  activo: boolean;
}

const NOMBRE_COLECCION: Partial<Record<string, string>> = {
  notasPedido: "ventas", remitos: "remitos", comprobantes: "facturas", cobranzas: "recibos", pagosProveedores: "órdenes de pago", ordenesCompra: "órdenes de compra",
  recepciones: "recepciones", transferencias: "transferencias", ajustes: "ajustes de stock", acopios: "acopios", cotizaciones: "cotizaciones", despachos: "despachos",
  cajas: "cajas", movimientosCaja: "movimientos de caja", usuarios: "usuarios", clientes: "clientes", devoluciones: "devoluciones", hojasRuta: "hojas de ruta",
  movimientos: "movimientos de stock", acopiosProveedor: "acopios con proveedores", ajustesAcopio: "ajustes de acopio", vencimientos: "vencimientos", prestamos: "préstamos",
};

/** Colecciones (fuera de las ignoradas y la auditoría) que mencionan alguno de los ids, con la cantidad. */
function usosDe(tx: Tx, ids: string[], ignorar: string[]): string[] {
  const out: string[] = [];
  const marcas = ids.map((i) => `"${i}"`);
  for (const k of tx.colecciones()) {
    if (k === "auditoria" || ignorar.includes(k)) continue;
    const n = (tx.get(k) as unknown[]).filter((x) => {
      const j = JSON.stringify(x);
      return marcas.some((m) => j.includes(m));
    }).length;
    if (n) out.push(`${n} ${NOMBRE_COLECCION[k] ?? k}`);
  }
  return out.length > 4 ? [...out.slice(0, 4), `y ${out.length - 4} más`] : out;
}

/** Configuración, usuarios, sucursales y datos del demo. */
export function crearSliceConfig(set: SetFn, get: GetFn) {
  return {
    actualizarConfig: (patch: Partial<Omit<Configuracion, "empresa" | "tipoCambioVigente" | "arcaCertVence">>) =>
      ejecutar(get, set, (tx) => {
        exigir(tx, "config.ver");
        tx.setConfig(patch);
        tx.auditar("Actualizó parámetros", "Configuracion", "config", Object.keys(patch).join(", "));
      }),

    actualizarEmpresa: (empresa: DatosEmpresa) =>
      ejecutar(get, set, (tx) => {
        exigir(tx, "config.ver");
        if (!empresa.empresa.trim()) throw new ErrorNegocio("El nombre de fantasía es obligatorio.");
        tx.setConfig({ empresa });
        tx.auditar("Actualizó datos de la empresa", "Configuracion", "empresa", empresa.empresa);
      }),

    guardarSucursal: (data: { nombre: string; direccion: string; telefono: string; puntoVenta: string; puntoVentaRemito: string; depositoNombre: string; depositoDireccion: string; posiciones: string[] }, id?: string) =>
      ejecutar(get, set, (tx) => {
        exigir(tx, "config.ver");
        if (!data.nombre.trim()) throw new ErrorNegocio("El nombre es obligatorio.");
        if (!/^\d{1,4}$/.test(data.puntoVenta)) throw new ErrorNegocio("El punto de venta debe ser numérico (hasta 4 dígitos).");
        const pv = data.puntoVenta.padStart(4, "0");
        if (!/^\d{1,5}$/.test(data.puntoVentaRemito)) throw new ErrorNegocio("El punto de venta de remitos debe ser numérico (hasta 5 dígitos).");
        const pvr = data.puntoVentaRemito.padStart(5, "0");
        const posiciones = data.posiciones.map((p) => p.trim()).filter(Boolean);
        const dup = tx.get("sucursales").find((s) => s.puntoVenta === pv && s.id !== id);
        if (dup) throw new ErrorNegocio(`El punto de venta ${pv} ya lo usa ${dup.nombre}.`);
        if (id) {
          const s = tx.must("sucursales", id);
          tx.patch("sucursales", id, { nombre: data.nombre, direccion: data.direccion, telefono: data.telefono, puntoVenta: pv, puntoVentaRemito: pvr });
          tx.patch("depositos", s.depositoId, { nombre: data.depositoNombre, direccion: data.depositoDireccion, posiciones });
          tx.auditar("Editó sucursal", "Sucursal", id, data.nombre);
          return id;
        }
        const sid = newId("suc");
        const did = newId("dep");
        const suc: Sucursal = { id: sid, nombre: data.nombre, direccion: data.direccion, telefono: data.telefono, depositoId: did, puntoVenta: pv, puntoVentaRemito: pvr, ...tx.meta() };
        tx.insert("sucursales", suc);
        tx.insert("depositos", { id: did, nombre: data.depositoNombre || `Depósito ${data.nombre}`, sucursalId: sid, direccion: data.depositoDireccion, posiciones: posiciones.length ? posiciones : ["Playa", "Mostrador"], ...tx.meta() });
        // El stock de cada artículo en el depósito nuevo se crea solo con su primer movimiento.
        tx.auditar("Creó sucursal", "Sucursal", sid, `${data.nombre} · PV ${pv}`);
        return sid;
      }),

    /**
     * Depósito adicional de una sucursal (ej. el galpón de enfrente para acopio de mercadería
     * propia) o edición de uno existente. El stock se crea solo con el primer movimiento.
     */
    guardarDeposito: (data: { sucursalId: string; nombre: string; direccion: string; posiciones: string[] }, id?: string) =>
      ejecutar(get, set, (tx) => {
        exigir(tx, "config.ver");
        const nombre = data.nombre.trim();
        if (!nombre) throw new ErrorNegocio("El nombre es obligatorio.");
        const suc = tx.must("sucursales", data.sucursalId);
        if (tx.get("depositos").some((d) => d.id !== id && d.nombre.trim().toLowerCase() === nombre.toLowerCase())) throw new ErrorNegocio(`Ya hay un depósito llamado ${nombre}.`);
        const posiciones = data.posiciones.map((p) => p.trim()).filter(Boolean);
        if (id) {
          const d = tx.must("depositos", id);
          if (d.sucursalId !== suc.id && tx.get("sucursales").some((s) => s.depositoId === id)) throw new ErrorNegocio("Es el depósito principal de otra sucursal: no se puede pasar a esta.");
          tx.patch("depositos", id, { nombre, sucursalId: suc.id, direccion: data.direccion, posiciones: posiciones.length ? posiciones : d.posiciones });
          tx.auditar("Editó depósito", "Deposito", id, `${nombre} · ${suc.nombre}`);
          return id;
        }
        const did = newId("dep");
        tx.insert("depositos", { id: did, nombre, sucursalId: suc.id, direccion: data.direccion, posiciones: posiciones.length ? posiciones : ["Playa"], ...tx.meta() });
        tx.auditar("Creó depósito", "Deposito", did, `${nombre} · ${suc.nombre}`);
        return did;
      }),

    /**
     * Elimina una sucursal recién creada o cargada por error, con su depósito. Solo si nadie la usó:
     * sin ventas, remitos, compras, stock, cajas, usuarios ni ningún documento que la nombre.
     */
    eliminarSucursal: (id: string) =>
      ejecutar(get, set, (tx) => {
        exigir(tx, "config.ver");
        const s = tx.must("sucursales", id);
        if (tx.get("sucursales").length <= 1) throw new ErrorNegocio("Es la única sucursal: el sistema necesita al menos una.");
        const deps = tx.get("depositos").filter((d) => d.sucursalId === id || d.id === s.depositoId);
        const usos = usosDe(tx, [id, ...deps.map((d) => d.id)], ["sucursales", "depositos", "stock"]);
        if (usos.length) throw new ErrorNegocio(`${s.nombre} ya se usó (${usos.join(", ")}): no se puede eliminar.`);
        const stock = tx.get("stock").filter((x) => deps.some((d) => d.id === x.depositoId));
        if (stock.some((x) => Math.abs(x.cantidadFisica) > 1e-9)) throw new ErrorNegocio(`${s.nombre} tiene mercadería en stock: transferila o ajustala a 0 antes de eliminarla.`);
        for (const x of stock) tx.remove("stock", x.id);
        for (const d of deps) tx.remove("depositos", d.id);
        tx.remove("sucursales", id);
        tx.auditar("Eliminó sucursal", "Sucursal", id, `${s.nombre} · PV ${s.puntoVenta}${deps.length ? ` · ${deps.map((d) => d.nombre).join(", ")}` : ""}`);
      }),

    /** Elimina un depósito adicional que nunca se usó (el principal de una sucursal se va con la sucursal). */
    eliminarDeposito: (id: string) =>
      ejecutar(get, set, (tx) => {
        exigir(tx, "config.ver");
        const d = tx.must("depositos", id);
        const principal = tx.get("sucursales").find((s) => s.depositoId === id);
        if (principal) throw new ErrorNegocio(`Es el depósito principal de ${principal.nombre}: se elimina junto con la sucursal.`);
        const usos = usosDe(tx, [id], ["depositos", "stock"]);
        if (usos.length) throw new ErrorNegocio(`${d.nombre} ya se usó (${usos.join(", ")}): no se puede eliminar.`);
        const stock = tx.get("stock").filter((x) => x.depositoId === id);
        if (stock.some((x) => Math.abs(x.cantidadFisica) > 1e-9)) throw new ErrorNegocio(`${d.nombre} tiene mercadería: transferila o ajustala a 0 antes de eliminarlo.`);
        for (const x of stock) tx.remove("stock", x.id);
        tx.remove("depositos", id);
        tx.auditar("Eliminó depósito", "Deposito", id, d.nombre);
      }),

    /** Edición de un usuario existente (el alta, con contraseña temporal, la hace el servicio de autenticación). */
    guardarUsuario: (data: Omit<Usuario, "id" | "creadoEn" | "actualizadoEn" | "debeCambiarPassword" | "ultimoAcceso">, id?: string) =>
      ejecutar(get, set, (tx) => {
        exigir(tx, "config.usuarios");
        if (!id) throw new ErrorNegocio("Los usuarios nuevos se crean con «Nuevo usuario» (contraseña temporal).");
        if (!data.nombre.trim() || !data.email.trim()) throw new ErrorNegocio("Nombre y email son obligatorios.");
        if (!/^\S+@\S+\.\S+$/.test(data.email)) throw new ErrorNegocio("El email no es válido.");
        if ((data.rol === "VENTAS" || data.rol === "DEPOSITO") && !data.sucursalId) throw new ErrorNegocio("Ventas y Depósito necesitan una sucursal asignada.");
        const err = validarCambioUsuario(tx.get("usuarios"), tx.usuarioId, id, { rol: data.rol, activo: data.activo });
        if (err) throw new ErrorNegocio(err);
        const email = data.email.trim().toLowerCase();
        if (tx.get("usuarios").some((u) => u.id !== id && u.email.toLowerCase() === email)) throw new ErrorNegocio("Ya hay otro usuario con ese email.");
        const previo = tx.must("usuarios", id);
        tx.patch("usuarios", id, { ...data, email });
        const accion = previo.activo && !data.activo ? "Desactivó usuario" : !previo.activo && data.activo ? "Reactivó usuario" : "Editó usuario";
        tx.auditar(accion, "Usuario", id, `${data.nombre} · ${data.rol}`);
        return id;
      }),

    guardarUnidadNegocio: (data: { nombre: string; codigo: UnidadNegocio["codigo"]; rubroIds: string[] }, id?: string) =>
      ejecutar(get, set, (tx) => {
        exigir(tx, "config.ver");
        if (!data.nombre.trim()) throw new ErrorNegocio("El nombre es obligatorio.");
        let unId = id;
        if (id) tx.patch("unidadesNegocio", id, { nombre: data.nombre.trim(), codigo: data.codigo });
        else {
          if (tx.get("unidadesNegocio").some((u) => u.codigo === data.codigo)) throw new ErrorNegocio(`Ya existe una unidad con código ${data.codigo}.`);
          const u: UnidadNegocio = { id: newId("un"), nombre: data.nombre.trim(), codigo: data.codigo, orden: tx.get("unidadesNegocio").length + 1, ...tx.meta() };
          tx.insert("unidadesNegocio", u);
          unId = u.id;
        }
        for (const r of tx.get("rubros"))
          if (data.rubroIds.includes(r.id) && r.unidadNegocioId !== unId) {
            tx.patch("rubros", r.id, { unidadNegocioId: unId! });
            for (const p of tx.get("productos")) if (p.rubroId === r.id) tx.patch("productos", p.id, { unidadNegocioId: unId! });
          }
        tx.auditar(id ? "Editó unidad de negocio" : "Creó unidad de negocio", "UnidadNegocio", unId!, data.nombre);
        return unId!;
      }),

    /** Fija el último número usado de un numerador (solo dueño): el próximo documento sale con n + 1. */
    establecerNumeroInicial: (clave: string, ultimo: number) =>
      ejecutar(get, set, (tx) => {
        exigir(tx, "config.usuarios");
        if (!Number.isInteger(ultimo) || ultimo < 0) throw new ErrorNegocio("Ingresá un número entero positivo.");
        const actual = tx.numeradores[clave] ?? 0;
        if (ultimo < actual) throw new ErrorNegocio(`No se puede retroceder la numeración (último usado: ${actual}).`);
        tx.setNumerador(clave, ultimo);
        tx.auditar("Estableció número inicial", "Numerador", clave, `${actual} → ${ultimo}`);
      }),

    guardarMotivosAjuste: (motivos: Configuracion["motivosAjuste"]) =>
      ejecutar(get, set, (tx) => {
        exigir(tx, "config.ver");
        tx.setConfig({ motivosAjuste: motivos });
        tx.auditar("Actualizó motivos de ajuste", "Configuracion", "motivos", `${motivos.length} motivos`);
      }),

    /** Lista editable de tipos de cliente. No se puede borrar un tipo que tenga clientes: se desactiva. */
    guardarTiposCliente: (tipos: Configuracion["tiposCliente"]) =>
      ejecutar(get, set, (tx) => {
        exigir(tx, "config.ver");
        const codigos = new Set<string>();
        for (const t of tipos) {
          if (!t.nombre.trim()) throw new ErrorNegocio("Todos los tipos necesitan un nombre.");
          if (codigos.has(t.codigo)) throw new ErrorNegocio(`El código ${t.codigo} está repetido.`);
          codigos.add(t.codigo);
        }
        if (!tipos.some((t) => t.activo)) throw new ErrorNegocio("Dejá al menos un tipo de cliente activo.");
        const usados = new Set(tx.get("clientes").map((c) => c.tipo));
        const borrado = (tx.config.tiposCliente ?? []).find((t) => !codigos.has(t.codigo) && usados.has(t.codigo));
        if (borrado) throw new ErrorNegocio(`Hay clientes con el tipo "${borrado.nombre}": desactivalo en lugar de borrarlo.`);
        tx.setConfig({ tiposCliente: tipos.map((t) => ({ ...t, nombre: t.nombre.trim() })) });
        tx.auditar("Actualizó tipos de cliente", "Configuracion", "tiposCliente", tipos.map((t) => t.nombre).join(", "));
      }),


    // ── Multiempresa: razones sociales y bancos (se eligen a mano en cada documento) ──
    guardarRazonSocial: (data: RazonSocialInput, id?: string) =>
      ejecutar(get, set, (tx) => {
        exigir(tx, "config.ver");
        const nombre = data.nombre.trim();
        if (!nombre) throw new ErrorNegocio("Poné el nombre de la razón social.");
        if (tx.get("razonesSociales").some((r) => r.id !== id && r.nombre.toLowerCase() === nombre.toLowerCase())) throw new ErrorNegocio("Ya hay una razón social con ese nombre.");
        const cuit = data.cuit?.replace(/\D/g, "") || undefined;
        const errCuit = cuit ? validarCUIT(cuit) : null;
        if (errCuit) throw new ErrorNegocio(errCuit);
        const campos = { nombre, cuit, condicionIVA: data.condicionIVA, direccion: data.direccion?.trim() || undefined, activa: data.activa };
        if (id) {
          tx.must("razonesSociales", id);
          tx.patch("razonesSociales", id, campos);
          tx.auditar("Editó razón social", "RazonSocial", id, nombre);
          return id;
        }
        const rs: RazonSocial = { id: newId("rs"), ...campos, orden: tx.get("razonesSociales").length, ...tx.meta() };
        tx.insert("razonesSociales", rs);
        tx.auditar("Creó razón social", "RazonSocial", rs.id, nombre);
        return rs.id;
      }),

    /** Elimina una razón social sin documentos; si ya se usó, solo se puede dar de baja. */
    eliminarRazonSocial: (id: string) =>
      ejecutar(get, set, (tx) => {
        exigir(tx, "config.ver");
        const rs = tx.must("razonesSociales", id);
        const usada =
          (["notasPedido", "comprobantes", "cobranzas", "pagosProveedores", "ordenesCompra", "acopios", "acopiosProveedor", "movimientosBanco"] as const).some((k) => (tx.get(k) as { razonSocialId?: string }[]).some((d) => d.razonSocialId === id)) ||
          [...tx.get("cobranzas"), ...tx.get("pagosProveedores")].some((d) => d.medios.some((m) => m.razonSocialId === id));
        if (usada) throw new ErrorNegocio(`${rs.nombre} ya tiene documentos: dala de baja (desactivala) en lugar de eliminarla.`);
        tx.remove("razonesSociales", id);
        tx.auditar("Eliminó razón social", "RazonSocial", id, rs.nombre);
      }),

    guardarBanco: (data: BancoInput, id?: string) =>
      ejecutar(get, set, (tx) => {
        exigir(tx, "config.ver");
        const nombre = data.nombre.trim();
        if (!nombre) throw new ErrorNegocio("Poné el nombre del banco o la billetera.");
        if (tx.get("bancos").some((b) => b.id !== id && b.nombre.toLowerCase() === nombre.toLowerCase())) throw new ErrorNegocio("Ya hay un banco con ese nombre.");
        const campos = { nombre, descripcion: data.descripcion?.trim() || undefined, saldoInicial: round2(data.saldoInicial || 0), saldoInicialFecha: data.saldoInicialFecha, razonSocialId: data.razonSocialId ? tx.must("razonesSociales", data.razonSocialId).id : undefined, activo: data.activo };
        if (id) {
          tx.must("bancos", id);
          tx.patch("bancos", id, campos);
          tx.auditar("Editó banco", "Banco", id, nombre);
          return id;
        }
        const b: Banco = { id: newId("bco"), ...campos, orden: tx.get("bancos").length, ...tx.meta() };
        tx.insert("bancos", b);
        tx.auditar("Creó banco", "Banco", b.id, nombre);
        return b.id;
      }),

    /** Elimina un banco sin movimientos; si ya se usó, solo se puede dar de baja. */
    eliminarBanco: (id: string) =>
      ejecutar(get, set, (tx) => {
        exigir(tx, "config.ver");
        const b = tx.must("bancos", id);
        const usado =
          tx.get("movimientosBanco").some((m) => m.bancoId === id) ||
          tx.get("conciliaciones").some((c) => c.bancoId === id) ||
          tx.get("prestamos").some((p) => p.bancoId === id) ||
          tx.get("vencimientos").some((v) => v.bancoId === id) ||
          [...tx.get("cobranzas"), ...tx.get("pagosProveedores")].some((d) => d.medios.some((m) => m.bancoId === id));
        if (usado) throw new ErrorNegocio(`${b.nombre} ya tiene movimientos: dalo de baja (desactivalo) en lugar de eliminarlo.`);
        tx.remove("bancos", id);
        tx.auditar("Eliminó banco", "Banco", id, b.nombre);
      }),

  };
}
