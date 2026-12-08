"use client";
/**
 * Conciliación bancaria: se sube el Excel / CSV que baja el banco, el sistema reconoce las columnas
 * (cada banco usa otro formato; si no las reconoce se eligen a mano) y compara cada línea con lo
 * registrado: coincide, coincide con diferencia (ej. impuesto descontado) o está solo en el banco.
 * Lo que falta (impuesto al cheque, comisiones, IVA…) se registra en el sistema con un clic.
 */
import * as React from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { CheckCircle2, FileSpreadsheet, Upload } from "lucide-react";
import { useStore } from "@/store";
import { useDb, usePuede } from "@/store/selectors";
import type { ConciliacionBancaria, EstadoLineaConciliacion } from "@/domain/types";
import { conciliar, detectarColumnas, encontrarEncabezado, lineasDesdeFilas, mapeoCompleto, type MapeoColumnas } from "@/domain/conciliacion";
import { movimientosDeBanco, saldoBanco } from "@/domain/tesoreria";
import { leerExtracto, type Fila } from "@/lib/extracto";
import { PageHeader } from "@/components/shared/page-header";
import { DataTable, type Column } from "@/components/shared/data-table";
import { KpiCard } from "@/components/shared/kpi-card";
import { EmptyState } from "@/components/shared/empty-state";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Select } from "@/components/ui/select";
import { FormField } from "@/components/ui/form-field";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Impacto, medir } from "@/capacitacion";
import { formatDate, formatDateTime, formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";
import { CATEGORIAS_BANCO } from "./tesoreria-view";

const ESTADO: Record<EstadoLineaConciliacion, { texto: string; variant: "success" | "warning" | "danger" }> = {
  OK: { texto: "Coincide", variant: "success" },
  DIFERENCIA: { texto: "Con diferencia", variant: "warning" },
  SOLO_BANCO: { texto: "Solo en el banco", variant: "danger" },
};

/** Las líneas solo del banco que son gastos e impuestos conocidos se proponen para registrar. */
const proponer = (cat?: string) => !!cat && cat !== "Gastos bancarios" && cat !== "Ingreso sin identificar";

export function ConciliacionView() {
  const db = useDb();
  const params = useSearchParams();
  const puede = usePuede("caja.administrar");
  const [nueva, setNueva] = React.useState(params.get("nueva") === "1");
  const [verId, setVerId] = React.useState<string | null>(params.get("id"));
  const ver = verId ? (db.conciliaciones ?? []).find((c) => c.id === verId) : undefined;
  const nombreBanco = (id: string) => db.bancos?.find((b) => b.id === id)?.nombre ?? "";
  const columnas: Column<ConciliacionBancaria>[] = [
    { key: "f", header: "Fecha", sortable: true, sortValue: (c) => c.fecha, cell: (c) => <span className="whitespace-nowrap text-muted">{formatDateTime(c.fecha)}</span> },
    { key: "b", header: "Banco", cell: (c) => <span className="font-medium">{nombreBanco(c.bancoId)}</span> },
    { key: "p", header: "Período del extracto", cell: (c) => <span className="text-muted">{formatDate(c.desde)} al {formatDate(c.hasta)}</span> },
    { key: "a", header: "Archivo", cell: (c) => <span className="block max-w-[220px] truncate text-[12px] text-muted">{c.archivoNombre}</span>, hideOnMobile: true },
    { key: "r", header: "Resultado", cell: (c) => <ResumenEstados lineas={c.lineas} /> },
    { key: "d", header: "Extracto − sistema", align: "right", cell: (c) => <span className={cn("tnum", Math.abs(c.totalExtracto - c.totalSistema) > 0.01 ? "text-warning" : "text-success")}>{formatMoney(c.totalExtracto - c.totalSistema)}</span> },
  ];
  return (
    <>
      <PageHeader titulo="Conciliación bancaria" descripcion="Subí el extracto del banco (Excel o CSV) y comparalo con lo registrado en el sistema." acciones={puede && !nueva && (db.bancos ?? []).length > 0 && <Button onClick={() => setNueva(true)}><Upload /> Nuevo extracto</Button>} />
      {nueva && puede ? (
        <NuevaConciliacion onListo={(id) => { setNueva(false); setVerId(id); }} onCancelar={() => setNueva(false)} />
      ) : (
        <DataTable
          rows={db.conciliaciones ?? []}
          columns={columnas}
          getRowId={(c) => c.id}
          onRowClick={(c) => setVerId(c.id)}
          initialSort={{ key: "f", dir: "desc" }}
          empty={
            (db.bancos ?? []).length === 0
              ? <EmptyState icono={FileSpreadsheet} titulo="Primero cargá los bancos" descripcion="En Configuración → Razones sociales y bancos." accion={<Link href="/configuracion?tab=empresas"><Button size="sm">Cargar bancos</Button></Link>} />
              : { icono: FileSpreadsheet, titulo: "Todavía no se concilió ningún extracto", descripcion: "Bajá del banco los movimientos en Excel o CSV y subilos acá.", accion: puede ? <Button size="sm" onClick={() => setNueva(true)}><Upload /> Nuevo extracto</Button> : undefined }
          }
        />
      )}
      {ver && <DetalleConciliacion conc={ver} onClose={() => setVerId(null)} />}
    </>
  );
}

function ResumenEstados({ lineas }: { lineas: { estado: EstadoLineaConciliacion; registradoId?: string }[] }) {
  const n = (e: EstadoLineaConciliacion) => lineas.filter((l) => l.estado === e).length;
  const reg = lineas.filter((l) => l.registradoId).length;
  return (
    <span className="flex flex-wrap gap-1.5 text-[12px]">
      <Badge variant="success">{n("OK")} coinciden</Badge>
      {n("DIFERENCIA") > 0 && <Badge variant="warning">{n("DIFERENCIA")} con diferencia</Badge>}
      {n("SOLO_BANCO") > 0 && <Badge variant="danger">{n("SOLO_BANCO")} solo en el banco</Badge>}
      {reg > 0 && <Badge>{reg} registrados</Badge>}
    </span>
  );
}

function NuevaConciliacion({ onListo, onCancelar }: { onListo: (id: string) => void; onCancelar: () => void }) {
  const db = useDb();
  const bancos = (db.bancos ?? []).filter((b) => b.activo).sort((a, b) => a.orden - b.orden);
  const [bancoId, setBancoId] = React.useState(bancos[0]?.id ?? "");
  const [archivo, setArchivo] = React.useState<string>("");
  const [filas, setFilas] = React.useState<Fila[]>([]);
  const [encabezado, setEncabezado] = React.useState(-1);
  const [mapeo, setMapeo] = React.useState<Partial<MapeoColumnas>>({});
  const [tolerancia, setTolerancia] = React.useState(3);
  const [registrar, setRegistrar] = React.useState<Record<number, string>>({});
  const [guardando, setGuardando] = React.useState(false);
  const [error, setError] = React.useState("");
  const inputRef = React.useRef<HTMLInputElement>(null);
  const banco = bancos.find((b) => b.id === bancoId);

  const leer = async (f: File) => {
    setError("");
    try {
      const fs = await leerExtracto(f);
      const enc = encontrarEncabezado(fs);
      setArchivo(f.name);
      setFilas(fs);
      setEncabezado(enc >= 0 ? enc : 0);
      setMapeo(enc >= 0 ? detectarColumnas(fs[enc].map((x) => String(x ?? ""))) : {});
      setRegistrar({});
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo leer el archivo.");
    }
  };

  const titulos = (filas[encabezado] ?? []).map((x, i) => String(x ?? "").trim() || `Columna ${i + 1}`);
  const { lineas, descartadas } = React.useMemo(() => (mapeoCompleto(mapeo) && filas.length ? lineasDesdeFilas(filas, encabezado, mapeo) : { lineas: [], descartadas: 0 }), [filas, encabezado, mapeo]);
  const movs = React.useMemo(() => movimientosDeBanco({ cobranzas: db.cobranzas, pagosProveedores: db.pagosProveedores, cheques: db.cheques, movimientosBanco: db.movimientosBanco ?? [], clientes: db.clientes, proveedores: db.proveedores, prestamos: db.prestamos ?? [] }, bancoId), [db, bancoId]);
  const res = React.useMemo(() => (lineas.length ? conciliar(lineas, movs, { toleranciaDias: tolerancia }) : null), [lineas, movs, tolerancia]);

  // Al tener resultado, se proponen las líneas de impuestos y comisiones conocidos.
  React.useEffect(() => {
    if (!res) return;
    setRegistrar(Object.fromEntries(res.lineas.flatMap((l, i) => (l.estado === "SOLO_BANCO" && proponer(l.categoria) ? [[i, l.categoria!]] : []))));
  }, [res]);

  const saldoExtracto = res?.lineas.findLast((l) => l.saldo !== undefined)?.saldo;
  const saldoSistema = banco && res ? saldoBanco(banco, movs, new Date(Date.parse(res.hasta) + 12 * 3_600_000).toISOString()) : undefined;
  const aRegistrar = Object.entries(registrar);
  const impRegistrar = res ? aRegistrar.reduce((a, [i]) => { const l = res.lineas[Number(i)]; return a + (l.estado === "DIFERENCIA" ? (l.diferencia ?? 0) : l.importe); }, 0) : 0;

  const guardar = async () => {
    if (!res) return;
    setGuardando(true);
    const r = await medir("conciliacionBancaria", {}, () =>
      useStore.getState().registrarConciliacion({
        bancoId,
        archivoNombre: archivo,
        lineas: lineas.map(({ fecha, descripcion, importe, saldo }) => ({ fecha, descripcion: descripcion.slice(0, 500), importe, ...(saldo !== undefined ? { saldo } : {}) })),
        registrar: aRegistrar.map(([i, categoria]) => ({ indice: Number(i), categoria: categoria || undefined })),
        toleranciaDias: tolerancia,
      }),
    );
    setGuardando(false);
    if (!r.ok) return toast.error(r.error);
    toast.success("Conciliación guardada", { description: `${r.data.coinciden} coinciden · ${r.data.diferencias} con diferencia · ${r.data.soloBanco} solo en el banco${r.data.registrados ? ` · ${r.data.registrados} registrados` : ""}` });
    onListo(r.data.id);
  };

  const opcionesCol = [{ value: "", label: "—" }, ...titulos.map((t, i) => ({ value: String(i), label: t }))];
  const selCol = (k: keyof MapeoColumnas, label: string) => (
    <FormField label={label}>
      <Select size="sm" aria-label={label} value={mapeo[k] === undefined ? "" : String(mapeo[k])} onValueChange={(v) => setMapeo({ ...mapeo, [k]: v === "" ? undefined : Number(v) })} options={opcionesCol} />
    </FormField>
  );

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader><CardTitle>Extracto</CardTitle></CardHeader>
        <CardContent className="grid gap-3 pt-0 sm:grid-cols-[220px_1fr_200px]">
          <FormField label="Banco"><Select aria-label="Banco" value={bancoId} onValueChange={setBancoId} options={bancos.map((b) => ({ value: b.id, label: b.nombre }))} /></FormField>
          <FormField label="Archivo del banco (Excel .xlsx o .csv)" hint={archivo ? `${archivo} · ${filas.length} filas leídas` : "El que se baja de home banking o de Mercado Pago"} error={error || undefined}>
            <div className="flex items-center gap-3">
              <input ref={inputRef} type="file" aria-label="Archivo del extracto" accept=".csv,.txt,.xlsx,.xlsm,text/csv" className="sr-only" onChange={(e) => { if (e.target.files?.[0]) void leer(e.target.files[0]); e.target.value = ""; }} />
              <Button variant="secondary" onClick={() => inputRef.current?.click()}><Upload /> {archivo ? "Elegir otro archivo" : "Elegir archivo"}</Button>
              {archivo && <span className="truncate text-[13px]">{archivo}</span>}
            </div>
          </FormField>
          <FormField label="Fechas que se aceptan de diferencia"><Select aria-label="Tolerancia en días" value={String(tolerancia)} onValueChange={(v) => setTolerancia(Number(v))} options={[0, 1, 2, 3, 5, 7].map((n) => ({ value: String(n), label: n === 0 ? "Mismo día" : `Hasta ${n} día${n > 1 ? "s" : ""}` }))} /></FormField>
        </CardContent>
      </Card>

      {filas.length > 0 && (
        <Card>
          <CardHeader><CardTitle>Columnas del extracto</CardTitle><span className="text-[12px] text-muted">{mapeoCompleto(mapeo) ? `Reconocidas · ${lineas.length} movimientos${descartadas ? ` · ${descartadas} filas sin fecha o importe salteadas` : ""}` : "Elegí qué columna es cada dato"}</span></CardHeader>
          <CardContent className="grid gap-3 pt-0 sm:grid-cols-3 lg:grid-cols-7">
            <FormField label="Fila de títulos">
              <Select size="sm" aria-label="Fila de títulos" value={String(encabezado)} onValueChange={(v) => { const n = Number(v); setEncabezado(n); setMapeo(detectarColumnas((filas[n] ?? []).map((x) => String(x ?? "")))); }} options={filas.slice(0, 40).map((f, i) => ({ value: String(i), label: `${i + 1}: ${f.map((x) => String(x ?? "")).filter(Boolean).join(" · ").slice(0, 40)}` }))} />
            </FormField>
            {selCol("fecha", "Fecha")}
            {selCol("descripcion", "Concepto")}
            {selCol("importe", "Importe (con signo)")}
            {selCol("debito", "Débito")}
            {selCol("credito", "Crédito")}
            {selCol("saldo", "Saldo")}
          </CardContent>
        </Card>
      )}

      {res && (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
            <KpiCard label="Movimientos del extracto" valor={String(res.lineas.length)} subtexto={`${formatDate(res.desde)} al ${formatDate(res.hasta)}`} />
            <KpiCard label="Coinciden" valor={String(res.lineas.filter((l) => l.estado === "OK").length)} acento />
            <KpiCard label="Con diferencia" valor={String(res.lineas.filter((l) => l.estado === "DIFERENCIA").length)} subtexto={formatMoney(res.lineas.reduce((a, l) => a + (l.diferencia ?? 0), 0))} />
            <KpiCard label="Solo en el banco" valor={String(res.lineas.filter((l) => l.estado === "SOLO_BANCO").length)} subtexto={formatMoney(res.lineas.filter((l) => l.estado === "SOLO_BANCO").reduce((a, l) => a + l.importe, 0))} />
            <KpiCard label="Saldo banco / sistema" valor={saldoExtracto !== undefined ? formatMoney(saldoExtracto, { compact: true }) : "—"} subtexto={saldoSistema !== undefined ? `Sistema ${formatMoney(saldoSistema, { compact: true })}${saldoExtracto !== undefined ? ` · dif. ${formatMoney(saldoExtracto - saldoSistema, { compact: true })}` : ""}` : undefined} />
          </div>
          <Card>
            <CardHeader>
              <CardTitle>Líneas del extracto</CardTitle>
              <span className="text-[12px] text-muted">Tildá lo que querés registrar en el sistema (impuestos, comisiones, diferencias).</span>
            </CardHeader>
            <CardContent className="overflow-x-auto pt-0">
              <table className="w-full min-w-[860px] text-table">
                <thead>
                  <tr className="text-[12px] text-muted">
                    <th className="h-8 px-2 text-left font-medium">Fecha</th>
                    <th className="h-8 px-2 text-left font-medium">Concepto del banco</th>
                    <th className="h-8 px-2 text-right font-medium">Importe</th>
                    <th className="h-8 px-2 text-left font-medium">Estado</th>
                    <th className="h-8 px-2 text-left font-medium">En el sistema</th>
                    <th className="h-8 px-2 text-left font-medium">Registrar</th>
                  </tr>
                </thead>
                <tbody>
                  {res.lineas.map((l, i) => {
                    const m = l.movimientoClave ? movs.find((x) => x.clave === l.movimientoClave) : undefined;
                    const reg = registrar[i] !== undefined;
                    const registrable = l.estado === "SOLO_BANCO" || (l.estado === "DIFERENCIA" && !!l.diferencia);
                    return (
                      <tr key={i} className={cn("border-t border-border align-top", l.estado === "SOLO_BANCO" && "bg-danger-soft/40", l.estado === "DIFERENCIA" && "bg-warning-soft/40")}>
                        <td className="whitespace-nowrap px-2 py-1.5 text-muted">{formatDate(l.fecha)}</td>
                        <td className="px-2 py-1.5">{l.descripcion}</td>
                        <td className={cn("px-2 py-1.5 text-right tnum", l.importe > 0 && "text-success")}>{formatMoney(l.importe)}</td>
                        <td className="px-2 py-1.5"><Badge variant={ESTADO[l.estado].variant}>{ESTADO[l.estado].texto}</Badge>{l.diferencia ? <span className="block text-[11px] text-warning tnum">dif. {formatMoney(l.diferencia)}</span> : null}</td>
                        <td className="px-2 py-1.5 text-[12px] text-muted">{m ? <>{m.concepto}<span className="block tnum">{formatDate(m.fecha)} · {formatMoney(m.signo * m.importe)}</span></> : "—"}</td>
                        <td className="px-2 py-1.5">
                          {registrable && (
                            <div className="flex items-center gap-2">
                              <input type="checkbox" aria-label={`Registrar ${l.descripcion}`} checked={reg} onChange={(e) => setRegistrar((x) => { const n = { ...x }; if (e.target.checked) n[i] = l.categoria ?? "Gastos bancarios"; else delete n[i]; return n; })} />
                              {reg && <div className="w-[210px]"><Select size="sm" aria-label="Categoría" value={registrar[i]} onValueChange={(v) => setRegistrar((x) => ({ ...x, [i]: v }))} options={CATEGORIAS_BANCO.map((c) => ({ value: c, label: c }))} /></div>}
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </CardContent>
          </Card>
          {res.sinExtracto.length > 0 && (
            <Card>
              <CardHeader><CardTitle>En el sistema pero no en el extracto</CardTitle><span className="text-[12px] text-muted">Cobros o pagos registrados con este banco que el banco no muestra en esas fechas: revisá el banco elegido o la fecha.</span></CardHeader>
              <CardContent className="pt-0">
                <ul className="divide-y divide-border rounded-control border border-border text-[13px]">
                  {res.sinExtracto.map((m) => (
                    <li key={m.clave} className="flex items-center gap-3 px-3 py-1.5">
                      <span className="w-[90px] text-muted">{formatDate(m.fecha)}</span>
                      <span className="flex-1">{m.concepto}</span>
                      <span className="tnum">{formatMoney(m.signo * m.importe)}</span>
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          )}
          <div className="flex flex-wrap items-center justify-end gap-3">
            <Impacto accion="conciliacionBancaria" />
            <span className="text-[13px] text-muted">{aRegistrar.length ? `Se registran ${aRegistrar.length} movimientos por ${formatMoney(impRegistrar)}` : "No se registra nada nuevo"}</span>
            <Button variant="secondary" onClick={onCancelar}>Cancelar</Button>
            <Button loading={guardando} onClick={guardar}><CheckCircle2 /> Guardar conciliación</Button>
          </div>
        </>
      )}
      {!res && filas.length === 0 && (
        <div className="flex justify-end"><Button variant="secondary" onClick={onCancelar}>Cancelar</Button></div>
      )}
    </div>
  );
}

function DetalleConciliacion({ conc, onClose }: { conc: ConciliacionBancaria; onClose: () => void }) {
  const db = useDb();
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent size="xl" title={`Conciliación · ${db.bancos?.find((b) => b.id === conc.bancoId)?.nombre ?? ""}`} description={`${conc.archivoNombre} · ${formatDate(conc.desde)} al ${formatDate(conc.hasta)} · ${formatDateTime(conc.fecha)} · ${db.usuarios.find((u) => u.id === conc.usuarioId)?.nombre ?? ""}`}>
        <div className="mb-3 flex flex-wrap items-center gap-3">
          <ResumenEstados lineas={conc.lineas} />
          <span className="ml-auto text-[13px] text-muted">Extracto {formatMoney(conc.totalExtracto)} · sistema {formatMoney(conc.totalSistema)}</span>
        </div>
        <div className="max-h-[60vh] overflow-auto rounded-card border border-border">
          <table className="w-full text-table">
            <thead className="sticky top-0 bg-surface">
              <tr className="text-[12px] text-muted">
                <th className="h-8 px-2 text-left font-medium">Fecha</th>
                <th className="h-8 px-2 text-left font-medium">Concepto</th>
                <th className="h-8 px-2 text-right font-medium">Importe</th>
                <th className="h-8 px-2 text-left font-medium">Estado</th>
              </tr>
            </thead>
            <tbody>
              {conc.lineas.map((l, i) => (
                <tr key={i} className="border-t border-border">
                  <td className="whitespace-nowrap px-2 py-1 text-muted">{formatDate(l.fecha)}</td>
                  <td className="px-2 py-1">{l.descripcion}</td>
                  <td className="px-2 py-1 text-right tnum">{formatMoney(l.importe)}</td>
                  <td className="px-2 py-1">
                    <Badge variant={ESTADO[l.estado].variant}>{ESTADO[l.estado].texto}</Badge>
                    {l.diferencia ? <span className="ml-1 text-[11px] text-warning tnum">dif. {formatMoney(l.diferencia)}</span> : null}
                    {l.registradoId && <span className="ml-1 text-[11px] text-muted">· registrado</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {conc.sinExtracto.length > 0 && <p className="mt-3 text-[12px] text-muted">{conc.sinExtracto.length} movimientos del sistema no estaban en el extracto: {conc.sinExtracto.slice(0, 5).map((m) => `${formatDate(m.fecha)} ${m.concepto} (${formatMoney(m.importe)})`).join(" · ")}{conc.sinExtracto.length > 5 ? "…" : ""}</p>}
      </DialogContent>
    </Dialog>
  );
}
