"use client";
import { redondear, round2 as r2, round3 } from "@/lib/redondeo";
import { sumaLineas } from "@/domain/unidades";

import * as React from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { FileSearch, FileText, Loader2, Receipt, Sparkles } from "lucide-react";
import { useStore } from "@/store";
import { useDb, usePuede } from "@/store/selectors";
import type { Circuito, Producto } from "@/domain/types";
import { textoCondicionPago } from "@/domain/facturaCompra";
import { emparejarArticulo, type ResultadoLectura } from "@/domain/lecturaFactura";
import { guardarAdjunto } from "@/lib/adjuntos";
import { diaLocal } from "@/lib/periodos";
import { formatMoney } from "@/lib/format";
import { newId } from "@/lib/utils";
import { medir, Impacto } from "@/capacitacion";
import { PageHeader } from "@/components/shared/page-header";
import { VolverLink } from "@/components/shared/volver-link";
import { SelectorProveedor } from "@/components/shared/alta-rapida";
import { SelectorRazonSocial } from "@/components/shared/multiempresa";
import { ItemsGrid, type LineaBase } from "@/components/shared/items-grid";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { DateInput, Input, NumberInput, Textarea } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Segmented } from "@/components/ui/tabs";
import { FormField } from "@/components/ui/form-field";
import { ImpuestosFactura, datosFacturaDeForm, impuestosIniciales, totalesForm, type ImpuestosForm } from "./impuestos-factura";

type Linea = LineaBase & { itemOCId?: string };

const soloDigitos = (s?: string) => (s ?? "").replace(/\D/g, "");

/**
 * Carga de la factura de un proveedor en un paso: con artículos (ingresan al depósito, contra una OC
 * pendiente o sin OC) o sin artículos (servicios, fletes, gastos). Con la factura adjunta, el sistema
 * la lee y propone los datos para controlar.
 */
export function FacturaProveedorEditor() {
  const db = useDb();
  const router = useRouter();
  const params = useSearchParams();
  const verCostos = usePuede("margenes.ver");
  const usuario = db.usuarios.find((u) => u.id === useStore.getState().ui.usuarioId);
  const sucursalUsuario = usuario?.sucursalId ?? db.sucursales[0]?.id ?? "";
  const volver = params.get("volver") || (params.get("proveedor") ? `/proveedores/${params.get("proveedor")}` : "/compras/comprobantes");

  const [proveedorId, setProveedorId] = React.useState(params.get("proveedor") ?? "");
  const prov = db.proveedores.find((p) => p.id === proveedorId);
  const [circuito, setCircuito] = React.useState<Circuito>(prov?.circuitoHabitual ?? 1);
  const [numero, setNumero] = React.useState("");
  const [fecha, setFecha] = React.useState(diaLocal(new Date()));
  const [remito, setRemito] = React.useState("");
  const [sucursalId, setSucursalId] = React.useState(sucursalUsuario);
  const [depositoId, setDepositoId] = React.useState(db.sucursales.find((s) => s.id === sucursalUsuario)?.depositoId ?? db.depositos[0]?.id ?? "");
  const [conArticulos, setConArticulos] = React.useState<"SI" | "NO">("SI");
  const [ocId, setOcId] = React.useState(params.get("oc") ?? "");
  const [items, setItems] = React.useState<Linea[]>([]);
  const [netoSinArticulos, setNetoSinArticulos] = React.useState(0);
  const [obs, setObs] = React.useState("");
  const [razonSocialId, setRazonSocialId] = React.useState<string | undefined>();
  const [imp, setImp] = React.useState<ImpuestosForm>(() => impuestosIniciales(prov, prov?.circuitoHabitual ?? 1, db.config.ivaPct, db.comprobantes));
  const [archivo, setArchivo] = React.useState<File | null>(null);
  const [leyendo, setLeyendo] = React.useState(false);
  const [lectura, setLectura] = React.useState<{ fuente: ResultadoLectura["fuente"]; avisos: string[]; sinEmparejar: string[] } | null>(null);
  const [guardando, setGuardando] = React.useState(false);

  // OC confirmadas del proveedor, en pesos, con algo pendiente de recibir.
  const ocsPendientes = db.ordenesCompra.filter((o) => o.proveedorId === proveedorId && o.origen !== "ACOPIO" && (o.moneda ?? "ARS") === "ARS" && (o.estado === "CONFIRMADA" || o.estado === "RECIBIDA_PARCIAL") && o.items.some((i) => i.cantidadRecibida < i.cantidadPedida));
  const oc = ocsPendientes.find((o) => o.id === ocId);

  const elegirProveedor = (id: string) => {
    setProveedorId(id);
    setOcId("");
    const p = db.proveedores.find((x) => x.id === id);
    const c = p?.circuitoHabitual ?? 1;
    setCircuito(c);
    setImp((f) => ({ ...impuestosIniciales(p, c, db.config.ivaPct, db.comprobantes), totalFactura: f.totalFactura }));
  };
  const elegirCircuito = (c: Circuito) => {
    setCircuito(c);
    setImp((f) => ({ ...f, ivaPct: c === 1 ? db.config.ivaPct : 0, ivaManual: undefined }));
  };
  const elegirOC = (id: string) => {
    setOcId(id);
    const o = ocsPendientes.find((x) => x.id === id);
    if (!o) return;
    setCircuito(o.circuito);
    setDepositoId(o.depositoDestinoId);
    setSucursalId(o.sucursalId);
    setItems(
      o.items
        .filter((i) => i.cantidadRecibida < i.cantidadPedida)
        .map((i) => ({ id: newId("lf"), itemOCId: i.id, productoId: i.productoId, cantidad: round3(i.cantidadPedida - i.cantidadRecibida), ...(i.cantidadRecibida ? {} : { unidadVenta: i.unidadVenta, cantidadVenta: i.cantidadVenta }), precio: i.costoUnitario, descuentoPct: i.descuentoPct })),
    );
  };

  // Sin artículos, el neto del servicio o gasto hace de base para el IVA y las percepciones.
  const netoBase = conArticulos === "SI" ? sumaLineas(items, (pid) => db.productos.find((p) => p.id === pid)) : r2(netoSinArticulos);
  const tot = totalesForm(imp, netoBase);

  const leer = async (file: File) => {
    setLeyendo(true);
    setLectura(null);
    try {
      const body = new FormData();
      body.append("archivo", file);
      const res = await fetch("/api/compras/leer-factura", { method: "POST", body });
      const j = (await res.json()) as ResultadoLectura & { error?: string };
      if (!res.ok) {
        toast.error(j.error ?? "No se pudo leer la factura.");
        return;
      }
      const d = j.datos;
      // Proveedor por CUIT (si no se eligió).
      let p = prov;
      if (d.cuitEmisor) {
        const porCuit = db.proveedores.find((x) => soloDigitos(x.cuit) && soloDigitos(x.cuit) === soloDigitos(d.cuitEmisor));
        if (porCuit && porCuit.id !== proveedorId && !proveedorId) {
          p = porCuit;
          elegirProveedor(porCuit.id);
        }
      }
      const c: Circuito = d.letra && !["A", "B", "C", "M"].includes(d.letra) ? 2 : (p?.circuitoHabitual ?? circuito);
      if (d.numero) setNumero(d.numero);
      if (d.fecha) setFecha(diaLocal(d.fecha));
      if (d.remito) setRemito(d.remito);
      const sinEmparejar: string[] = [];
      if (d.items.length && !oc) {
        const candidatos = db.productos.filter((x) => x.activo);
        const lineas: Linea[] = [];
        for (const l of d.items) {
          const art = emparejarArticulo(l, candidatos, p?.id);
          if (!art) {
            sinEmparejar.push(`${l.codigo ? `${l.codigo} · ` : ""}${l.descripcion} (${l.cantidad} × ${formatMoney(l.precioUnitario)})`);
            continue;
          }
          // El precio unitario impreso suele venir redondeado: si está el total de la línea, el costo sale de ahí.
          const bonif = l.bonificacionPct ?? 0;
          const precio = l.total && l.cantidad > 0 && Math.abs(l.cantidad * l.precioUnitario * (1 - bonif / 100) - l.total) > 0.004 ? redondear(l.total / (l.cantidad * (1 - bonif / 100)), 6) : l.precioUnitario;
          lineas.push({ id: newId("lf"), productoId: art.id, cantidad: l.cantidad, precio, descuentoPct: bonif });
        }
        if (lineas.length) {
          setConArticulos("SI");
          setItems(lineas);
        }
      }
      if (!d.items.length && d.netoGravado && !oc && !items.length) {
        setConArticulos("NO");
        setNetoSinArticulos(r2(d.netoGravado - (d.otrosConceptos ?? 0)));
      }
      setImp((f) => ({
        ...f,
        ivaPct: d.ivaPct ?? (c === 1 ? f.ivaPct : 0),
        ivaManual: d.iva,
        otrosConceptos: d.otrosConceptos ?? 0,
        percepciones: d.percepciones.length ? d.percepciones.map((x) => ({ concepto: x.concepto, alicuota: x.alicuota, importeManual: x.importe })) : f.percepciones,
        plazoDias: d.plazoPagoDias ?? f.plazoDias,
        vencimiento: d.vencimiento ? diaLocal(d.vencimiento) : "",
        totalFactura: d.total,
      }));
      setLectura({ fuente: j.fuente, avisos: j.avisos, sinEmparejar });
      toast.success("Factura leída", { description: "Revisá los datos antes de cargarla." });
    } catch {
      toast.error("No se pudo leer la factura. Cargá los datos a mano.");
    } finally {
      setLeyendo(false);
    }
  };

  const confirmar = async () => {
    if (!proveedorId) return toast.error("Elegí el proveedor.");
    if (!numero.trim()) return toast.error("Ingresá el número de la factura.");
    if (imp.totalFactura && Math.abs(imp.totalFactura - tot.total) > 0.02) toast.warning(`El total cargado (${formatMoney(tot.total)}) no coincide con el de la factura (${formatMoney(imp.totalFactura)}).`);
    setGuardando(true);
    try {
      const datos = datosFacturaDeForm(imp, fecha, netoBase);
      const otrosConceptos = conArticulos === "NO" ? r2(netoBase + (datos.otrosConceptos ?? 0)) : datos.otrosConceptos;
      const lineas = conArticulos === "SI" ? items.filter((i) => i.productoId && i.cantidad > 0) : [];
      const r = await medir("cargarFacturaProveedor", { proveedorId, productoIds: lineas.map((l) => l.productoId), depositoIds: [depositoId] }, () =>
        useStore.getState().cargarFacturaProveedor({
          proveedorId,
          circuito,
          sucursalId,
          depositoId,
          numero: numero.trim(),
          fecha: `${fecha}T12:00:00.000Z`,
          vencimiento: datos.vencimiento,
          plazoPagoDias: datos.plazoPagoDias,
          ordenCompraId: oc?.id,
          remitoProveedor: remito.trim() || undefined,
          items: lineas.map((l) => ({ itemOCId: oc ? (l.itemOCId ?? oc.items.find((x) => x.productoId === l.productoId)?.id) : undefined, productoId: l.productoId, cantidad: l.cantidad, unidadVenta: l.unidadVenta, cantidadVenta: l.cantidadVenta, costoUnitario: l.precio ?? 0, descuentoPct: l.descuentoPct ?? 0 })),
          otrosConceptos,
          iva: datos.iva ?? 0,
          percepciones: datos.percepciones,
          observaciones: obs.trim() || undefined,
          razonSocialId,
        }),
      );
      if (!r.ok) return toast.error(r.error);
      if (archivo) {
        const a = await guardarAdjunto(archivo, { entidadTipo: "COMPROBANTE", entidadId: r.data.comprobanteId, categoria: "FACTURA_PROVEEDOR" });
        if (!a.ok) toast.error(a.error);
      }
      toast.success(`Factura ${numero.trim()} cargada`, { description: `${prov?.razonSocial ?? ""} · ${formatMoney(tot.total)}${"ordenCompraNumero" in r.data && r.data.ordenCompraNumero ? ` · mercadería ingresada (${r.data.ordenCompraNumero})` : ""}` });
      router.push(volver);
    } finally {
      setGuardando(false);
    }
  };

  const sinDatos = !proveedorId || !numero.trim() || (conArticulos === "SI" ? !items.some((i) => i.productoId && i.cantidad > 0) : !(netoSinArticulos > 0));

  return (
    <div>
      <VolverLink href={volver}>{prov ? prov.razonSocial : "Comprobantes de compra"}</VolverLink>
      <PageHeader
        titulo="Cargar factura de proveedor"
        descripcion="La factura queda en la cuenta corriente del proveedor con su IVA, percepciones y vencimiento. Si trae artículos, la mercadería entra al depósito."
        acciones={
          <div className="flex flex-col items-end gap-1">
            <Button onClick={confirmar} disabled={sinDatos || !verCostos} loading={guardando}><Receipt /> Cargar factura · {formatMoney(tot.total)}</Button>
            <Impacto accion="cargarFacturaProveedor" />
          </div>
        }
      />
      {!verCostos && <p className="mb-4 rounded-card border border-warning/30 bg-warning-soft p-3 text-[13px]">Para cargar facturas de proveedores hace falta ver costos. Pedile a un administrador que te dé ese permiso.</p>}

      <div className="space-y-4">
        <Card>
          <CardHeader>
            <CardTitle>Leer la factura</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex flex-wrap items-end gap-3">
              <FormField label="Factura del proveedor (PDF o foto)" className="min-w-[260px] flex-1" hint={archivo ? `${archivo.name} · se adjunta a la factura al cargarla` : "Se adjunta a la factura y, si querés, el sistema la lee"}>
                <Input type="file" accept="application/pdf,image/*" onChange={(e) => { const f = e.target.files?.[0] ?? null; setArchivo(f); setLectura(null); }} />
              </FormField>
              <Button variant="secondary" disabled={!archivo || leyendo} onClick={() => archivo && leer(archivo)}>
                {leyendo ? <Loader2 className="animate-spin" /> : <FileSearch />} {leyendo ? "Leyendo…" : "Leer factura"}
              </Button>
            </div>
            {lectura && (
              <div className="rounded-control border border-border bg-[#FAFAF8] p-3 text-[12px]">
                <p className="flex items-center gap-1.5 font-medium text-ink">
                  {lectura.fuente === "IA" ? <Sparkles className="size-3.5" /> : <FileText className="size-3.5" />}
                  {lectura.fuente === "IA" ? "Leída con IA." : "Leída del texto del PDF."} Revisá cada dato antes de cargarla.
                </p>
                {lectura.avisos.map((a) => <p key={a} className="mt-1 text-muted">{a}</p>)}
                {lectura.sinEmparejar.length > 0 && (
                  <div className="mt-1 text-warning">
                    No se encontraron en el sistema (agregalos con el buscador o creá el artículo):
                    <ul className="ml-4 list-disc">{lectura.sinEmparejar.map((s) => <li key={s}>{s}</li>)}</ul>
                  </div>
                )}
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Factura</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <FormField label="Proveedor" required hint={prov ? `Condición: ${textoCondicionPago(prov)}` : undefined}>
              <SelectorProveedor aria-label="Proveedor" value={proveedorId} onChange={elegirProveedor} />
            </FormField>
            <FormField label="Número de factura" required htmlFor="fp-num" hint="Tal como figura (ej. FC A 0007-00649572)">
              <Input id="fp-num" value={numero} onChange={(e) => setNumero(e.target.value)} placeholder="FC A 0007-00649572" />
            </FormField>
            <FormField label="Fecha de emisión" htmlFor="fp-fecha">
              <DateInput id="fp-fecha" value={fecha} onChange={(e) => e.target.value && setFecha(e.target.value)} />
            </FormField>
            <FormField label="Circuito">
              <Select value={String(circuito)} onValueChange={(v) => elegirCircuito(Number(v) as Circuito)} options={[{ value: "1", label: "AC1 · Fiscal" }, { value: "2", label: "AC2 · Interno" }]} />
            </FormField>
            <SelectorRazonSocial label="Razón social que compra" value={razonSocialId} onChange={setRazonSocialId} />
            <FormField label="Remito del proveedor" htmlFor="fp-remito" hint="Opcional">
              <Input id="fp-remito" value={remito} onChange={(e) => setRemito(e.target.value)} placeholder="0007-00649572" />
            </FormField>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
            <CardTitle>Qué se factura</CardTitle>
            <Segmented
              value={conArticulos}
              onChange={(v) => setConArticulos(v)}
              options={[
                { value: "SI", label: "Artículos (entran al depósito)" },
                { value: "NO", label: "Servicio, flete o gasto" },
              ]}
            />
          </CardHeader>
          <CardContent className="space-y-4">
            {conArticulos === "SI" ? (
              <>
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  <FormField label="Orden de compra" hint={ocsPendientes.length ? "Si la mercadería ya estaba pedida, elegila: se da por recibida" : "Sin órdenes pendientes: se arma una sola con lo facturado"}>
                    <Select
                      value={ocId}
                      onValueChange={(v) => (v ? elegirOC(v) : (setOcId(""), setItems([])))}
                      options={[{ value: "", label: "Sin orden de compra" }, ...ocsPendientes.map((o) => ({ value: o.id, label: `${o.numero} · ${formatMoney(o.total, { compact: true })}` }))]}
                    />
                  </FormField>
                  <FormField label="Sucursal">
                    <Select disabled={!!oc} value={sucursalId} onValueChange={(v) => { setSucursalId(v); setDepositoId(db.sucursales.find((s) => s.id === v)?.depositoId ?? depositoId); }} options={db.sucursales.map((s) => ({ value: s.id, label: s.nombre }))} />
                  </FormField>
                  <FormField label="Ingresa al depósito">
                    <Select disabled={!!oc} value={depositoId} onValueChange={setDepositoId} options={db.depositos.map((d) => ({ value: d.id, label: d.nombre }))} />
                  </FormField>
                </div>
                <ItemsGrid
                  items={items}
                  onChange={setItems}
                  crearItem={(p: Producto) => ({ id: newId("lf"), productoId: p.id, cantidad: 1, precio: p.costoUltimo, descuentoPct: 0, itemOCId: oc?.items.find((x) => x.productoId === p.id)?.id })}
                  depositoId={depositoId}
                  proveedorId={proveedorId || undefined}
                  filtroProductos={oc ? (p) => oc.items.some((x) => x.productoId === p.id) : undefined}
                  mostrarCosto
                  precioLabel="Precio unit. sin IVA"
                  ocultarTotales
                  vacio={oc ? "Todos los artículos de la orden ya se recibieron." : "Buscá los artículos de la factura (o leé la factura adjunta)."}
                />
              </>
            ) : (
              <div className="grid gap-4 sm:grid-cols-3">
                <FormField label="Neto gravado" htmlFor="fp-neto" hint="Importe sin IVA del servicio o gasto">
                  <NumberInput id="fp-neto" value={netoSinArticulos} min={0} onValueChange={setNetoSinArticulos} />
                </FormField>
                <FormField label="Sucursal">
                  <Select value={sucursalId} onValueChange={setSucursalId} options={db.sucursales.map((s) => ({ value: s.id, label: s.nombre }))} />
                </FormField>
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Vencimiento, IVA y percepciones</CardTitle>
          </CardHeader>
          <CardContent>
            <ImpuestosFactura value={imp} onChange={setImp} netoArticulos={netoBase} fecha={fecha} conIva={circuito === 1} etiquetaNeto={conArticulos === "SI" ? "Neto artículos" : "Neto del servicio"} />
          </CardContent>
        </Card>

        <FormField label="Observaciones" htmlFor="fp-obs">
          <Textarea id="fp-obs" rows={2} value={obs} onChange={(e) => setObs(e.target.value)} />
        </FormField>
      </div>
    </div>
  );
}
