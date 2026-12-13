"use client";
/**
 * Ventas → Vendedores: cada vendedor con sus clientes asignados, lo que vendió en el período y lo que
 * sus clientes deben. Se asignan clientes de a muchos; las ventas nuevas de esos clientes salen a su nombre.
 */
import * as React from "react";
import { toast } from "sonner";
import { UserCheck, UserMinus, UserPlus, Users } from "lucide-react";
import { useStore } from "@/store";
import { useDb, usePuede, useSaldosClientes } from "@/store/selectors";
import { esVendedor, opcionesVendedor, resumenVendedores, vendedores } from "@/domain/vendedores";
import { ROL_LABEL } from "@/domain/permisos";
import type { Cliente, Usuario } from "@/domain/types";
import { PageHeader } from "@/components/shared/page-header";
import { DataTable, type Column } from "@/components/shared/data-table";
import { KpiCard } from "@/components/shared/kpi-card";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import { Badge } from "@/components/ui/badge";
import { FormField } from "@/components/ui/form-field";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Segmented } from "@/components/ui/tabs";
import { formatDate, formatMoney } from "@/lib/format";
import { periodoDesdePreset, type PresetPeriodo } from "@/lib/periodos";
import { cn } from "@/lib/utils";
import { medir } from "@/capacitacion";

const SIN = "__sin";
const nombre = (u?: Pick<Usuario, "nombre" | "apellido">) => (u ? [u.nombre, u.apellido].filter(Boolean).join(" ") : "Sin vendedor");

interface FilaVendedor {
  id: string;
  vendedor?: Usuario;
  clientes: Cliente[];
  ventas: number;
  cantidadVentas: number;
  saldo: number;
}

export function VendedoresView() {
  const db = useDb();
  const saldos = useSaldosClientes();
  const puedeAsignar = usePuede("clientes.editar");
  const puedeMarcar = usePuede("config.ver");
  const [preset, setPreset] = React.useState<PresetPeriodo>("MES");
  const periodo = React.useMemo(() => periodoDesdePreset(preset), [preset]);
  const [sel, setSel] = React.useState<string | null>(null);
  const [asignar, setAsignar] = React.useState<{ vendedorId: string } | null>(null);
  const [agregar, setAgregar] = React.useState(false);
  const [quitarVendedor, setQuitarVendedor] = React.useState<Usuario | null>(null);

  const saldoDe = React.useCallback((cs: Cliente[]) => cs.reduce((a, c) => a + Math.max(0, saldos.get(c.id)?.saldo ?? 0), 0), [saldos]);
  const filas: FilaVendedor[] = React.useMemo(() => {
    const activos = db.clientes.filter((c) => c.activo);
    const res = resumenVendedores(db.usuarios, activos, db.notasPedido, periodo.desde, periodo.hasta).map((r) => ({ id: r.vendedor.id, vendedor: r.vendedor, clientes: r.clientes, ventas: r.ventas, cantidadVentas: r.cantidadVentas, saldo: saldoDe(r.clientes) }));
    const ids = new Set(res.map((r) => r.id));
    const sinVendedor = activos.filter((c) => !c.vendedorId || !ids.has(c.vendedorId));
    return [...res, { id: SIN, clientes: sinVendedor, ventas: 0, cantidadVentas: 0, saldo: saldoDe(sinVendedor) }];
  }, [db.usuarios, db.clientes, db.notasPedido, periodo, saldoDe]);
  const fila = filas.find((f) => f.id === sel);
  const conVendedor = filas.filter((f) => f.vendedor);
  const totalAsignados = conVendedor.reduce((a, f) => a + f.clientes.length, 0);

  const columnas: Column<FilaVendedor>[] = [
    {
      key: "v",
      header: "Vendedor",
      sortable: true,
      sortValue: (f) => (f.vendedor ? nombre(f.vendedor) : "zzz"),
      cell: (f) =>
        f.vendedor ? (
          <span className="flex items-center gap-2">
            <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-subtle text-[11px] font-semibold">{f.vendedor.avatarIniciales}</span>
            <span className="font-medium text-ink">{nombre(f.vendedor)}</span>
            {!f.vendedor.activo && <Badge>Inactivo</Badge>}
          </span>
        ) : (
          <span className="italic text-muted">Clientes sin vendedor</span>
        ),
    },
    { key: "r", header: "Rol", cell: (f) => <span className="text-muted">{f.vendedor ? ROL_LABEL[f.vendedor.rol] : "—"}</span>, hideOnMobile: true },
    { key: "s", header: "Sucursal", cell: (f) => <span className="text-muted">{db.sucursales.find((s) => s.id === f.vendedor?.sucursalId)?.nombre ?? "—"}</span>, hideOnMobile: true },
    { key: "c", header: "Clientes", align: "right", sortable: true, sortValue: (f) => f.clientes.length, cell: (f) => <span className="tnum">{f.clientes.length}</span> },
    { key: "sa", header: "Deuda de sus clientes", align: "right", sortable: true, sortValue: (f) => f.saldo, cell: (f) => <span className="tnum">{formatMoney(f.saldo, { decimals: false })}</span> },
    { key: "ve", header: "Ventas del período", align: "right", sortable: true, sortValue: (f) => f.ventas, cell: (f) => (f.vendedor ? <span className="tnum">{formatMoney(f.ventas, { decimals: false })}</span> : <span className="text-disabled">—</span>) },
    { key: "n", header: "Nº ventas", align: "right", cell: (f) => (f.vendedor ? <span className="tnum">{f.cantidadVentas}</span> : <span className="text-disabled">—</span>), hideOnMobile: true },
    {
      key: "acc",
      header: "",
      width: 150,
      cell: (f) => (
        <span className="flex justify-end gap-1" onClick={(e) => e.stopPropagation()}>
          {puedeAsignar && f.vendedor?.activo && (
            <Button size="sm" variant="ghost" onClick={() => setAsignar({ vendedorId: f.vendedor!.id })}><UserPlus /> Asignar</Button>
          )}
          {puedeMarcar && f.vendedor && f.vendedor.rol !== "VENTAS" && (
            <Button size="icon-sm" variant="ghost" aria-label={`Quitar a ${nombre(f.vendedor)} de vendedores`} title="Dejar de ser vendedor" className="text-muted hover:text-danger" onClick={() => setQuitarVendedor(f.vendedor!)}><UserMinus /></Button>
          )}
        </span>
      ),
    },
  ];

  return (
    <>
      <PageHeader
        titulo="Vendedores"
        descripcion="A cada vendedor se le asignan clientes: las ventas nuevas de esos clientes salen a su nombre."
        acciones={
          <>
            {puedeMarcar && <Button variant="secondary" onClick={() => setAgregar(true)}><UserCheck /> Agregar vendedor</Button>}
            {puedeAsignar && <Button onClick={() => setAsignar({ vendedorId: sel && sel !== SIN ? sel : (conVendedor.find((f) => f.vendedor?.activo)?.id ?? "") })} disabled={!conVendedor.length}><UserPlus /> Asignar clientes</Button>}
          </>
        }
      />
      <div className="mb-4 grid gap-3 sm:grid-cols-3">
        <KpiCard label="Vendedores" valor={String(conVendedor.length)} icono={Users} />
        <KpiCard label="Clientes asignados" valor={String(totalAsignados)} subtexto={`de ${db.clientes.filter((c) => c.activo).length} clientes activos`} />
        <KpiCard label="Clientes sin vendedor" valor={String(filas.find((f) => f.id === SIN)?.clientes.length ?? 0)} onClick={() => setSel(SIN)} />
      </div>
      <DataTable
        rows={filas}
        columns={columnas}
        getRowId={(f) => f.id}
        onRowClick={(f) => setSel(f.id === sel ? null : f.id)}
        rowClassName={(f) => cn(f.id === sel && "bg-accent-soft")}
        filters={<Segmented value={preset} onChange={setPreset} options={[{ value: "MES", label: "Este mes" }, { value: "MES_ANTERIOR", label: "Mes pasado" }, { value: "90D", label: "90 días" }]} />}
        empty={{
          icono: Users,
          titulo: "Todavía no hay vendedores",
          descripcion: "Los usuarios con rol Ventas son vendedores. También podés marcar como vendedor a un dueño o a alguien de administración.",
          accion: puedeMarcar ? <Button size="sm" onClick={() => setAgregar(true)}><UserCheck /> Agregar vendedor</Button> : undefined,
        }}
      />
      {fila && <ClientesDeVendedor fila={fila} puedeAsignar={puedeAsignar} onAsignar={() => setAsignar({ vendedorId: fila.vendedor?.id ?? "" })} />}
      {asignar && <AsignarClientesDialog vendedorInicial={asignar.vendedorId} onClose={() => setAsignar(null)} />}
      {agregar && <AgregarVendedorDialog onClose={() => setAgregar(false)} />}
      <ConfirmDialog
        open={!!quitarVendedor}
        onOpenChange={(v) => !v && setQuitarVendedor(null)}
        titulo={`Quitar a ${nombre(quitarVendedor ?? undefined)} de vendedores`}
        descripcion="Deja de aparecer en Vendedores y en el selector de vendedor de las ventas. Si tiene clientes asignados, primero pasalos a otro vendedor."
        confirmLabel="Quitar"
        variant="danger"
        onConfirm={async () => {
          if (!quitarVendedor) return;
          const r = await medir("marcarVendedor", {}, () => useStore.getState().marcarVendedor(quitarVendedor.id, false));
          if (!r.ok) return void toast.error(r.error);
          toast.success(`${nombre(quitarVendedor)} ya no figura como vendedor`);
          if (sel === quitarVendedor.id) setSel(null);
        }}
      />
    </>
  );
}

/** Clientes del vendedor elegido (o los que no tienen vendedor), para pasarlos a otro o quitarles el vendedor. */
function ClientesDeVendedor({ fila, puedeAsignar, onAsignar }: { fila: FilaVendedor; puedeAsignar: boolean; onAsignar: () => void }) {
  const db = useDb();
  const saldos = useSaldosClientes();
  const [elegidos, setElegidos] = React.useState<Set<string>>(new Set());
  const [destino, setDestino] = React.useState("");
  React.useEffect(() => setElegidos(new Set()), [fila.id]);
  const ultimaVenta = React.useMemo(() => {
    const m = new Map<string, string>();
    for (const n of db.notasPedido) if (n.estado !== "BORRADOR" && n.estado !== "ANULADA" && (!m.get(n.clienteId) || n.fecha > m.get(n.clienteId)!)) m.set(n.clienteId, n.fecha);
    return m;
  }, [db.notasPedido]);

  const mover = async (vendedorId: string | null) => {
    const ids = [...elegidos];
    const r = await medir("asignarClientesVendedor", { n: ids.length }, () => useStore.getState().asignarClientesVendedor(vendedorId, ids));
    if (!r.ok) return toast.error(r.error);
    toast.success(vendedorId ? `${ids.length} cliente${ids.length === 1 ? "" : "s"} pasado${ids.length === 1 ? "" : "s"} a ${nombre(db.usuarios.find((u) => u.id === vendedorId))}` : `Se quitó el vendedor a ${ids.length} cliente${ids.length === 1 ? "" : "s"}`);
    setElegidos(new Set());
    setDestino("");
  };

  const columnas: Column<Cliente>[] = [
    { key: "cod", header: "Código", sortable: true, sortValue: (c) => c.codigo, cell: (c) => <span className="font-mono text-[12px]">{c.codigo}</span> },
    { key: "rs", header: "Cliente", sortable: true, sortValue: (c) => c.razonSocial, cell: (c) => <span className="font-medium text-ink">{c.nombreFantasia ?? c.razonSocial}</span> },
    { key: "loc", header: "Localidad", cell: (c) => <span className="text-muted">{c.localidad || "—"}</span>, hideOnMobile: true },
    { key: "sa", header: "Saldo cta. cte.", align: "right", sortable: true, sortValue: (c) => saldos.get(c.id)?.saldo ?? 0, cell: (c) => <span className="tnum">{formatMoney(saldos.get(c.id)?.saldo ?? 0, { decimals: false })}</span> },
    { key: "uv", header: "Última venta", sortable: true, sortValue: (c) => ultimaVenta.get(c.id) ?? "", cell: (c) => <span className="text-muted">{ultimaVenta.get(c.id) ? formatDate(ultimaVenta.get(c.id)!) : "—"}</span>, hideOnMobile: true },
  ];

  return (
    <Card className="mt-4">
      <CardHeader>
        <CardTitle>{fila.vendedor ? `Clientes de ${nombre(fila.vendedor)}` : "Clientes sin vendedor"}</CardTitle>
        {puedeAsignar && fila.vendedor?.activo && <Button size="sm" variant="secondary" onClick={onAsignar}><UserPlus /> Asignar más clientes</Button>}
      </CardHeader>
      <CardContent>
        <DataTable
          bare
          rows={fila.clientes}
          columns={columnas}
          getRowId={(c) => c.id}
          rowHref={(c) => `/clientes/${c.id}`}
          searchText={(c) => `${c.codigo} ${c.razonSocial} ${c.nombreFantasia ?? ""} ${c.localidad}`}
          searchPlaceholder="Buscar cliente…"
          selectable={puedeAsignar}
          selected={elegidos}
          onSelectionChange={setElegidos}
          initialSort={{ key: "rs", dir: "asc" }}
          actions={
            puedeAsignar && elegidos.size > 0 ? (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[12px] text-muted">{elegidos.size} elegido{elegidos.size === 1 ? "" : "s"}</span>
                <div className="w-[180px]"><Select size="sm" aria-label="Pasar a vendedor" value={destino} onValueChange={setDestino} options={opcionesVendedor(db.usuarios, undefined, "Pasar a…").filter((o) => o.value !== fila.vendedor?.id)} /></div>
                <Button size="sm" disabled={!destino} onClick={() => mover(destino)}>Pasar</Button>
                {fila.vendedor && <Button size="sm" variant="ghost" onClick={() => mover(null)}>Quitar vendedor</Button>}
              </div>
            ) : undefined
          }
          empty={{ icono: Users, titulo: fila.vendedor ? "Todavía no tiene clientes asignados" : "Todos los clientes tienen vendedor", descripcion: fila.vendedor ? "Asignale clientes: sus ventas nuevas van a salir a su nombre." : undefined, accion: puedeAsignar && fila.vendedor?.activo ? <Button size="sm" onClick={onAsignar}><UserPlus /> Asignar clientes</Button> : undefined }}
        />
      </CardContent>
    </Card>
  );
}

/** Elegir clientes (de a muchos) para un vendedor. Muestra el vendedor que tiene hoy cada uno. */
function AsignarClientesDialog({ vendedorInicial, onClose }: { vendedorInicial: string; onClose: () => void }) {
  const db = useDb();
  const [vendedorId, setVendedorId] = React.useState(vendedorInicial);
  const [soloSin, setSoloSin] = React.useState(true);
  const [elegidos, setElegidos] = React.useState<Set<string>>(new Set());
  const [guardando, setGuardando] = React.useState(false);
  const ids = React.useMemo(() => new Set(vendedores(db.usuarios).map((u) => u.id)), [db.usuarios]);
  const filas = db.clientes.filter((c) => c.activo && c.vendedorId !== vendedorId && (!soloSin || !c.vendedorId || !ids.has(c.vendedorId)));
  const v = db.usuarios.find((u) => u.id === vendedorId);

  const guardar = async () => {
    setGuardando(true);
    const lista = [...elegidos];
    const r = await medir("asignarClientesVendedor", { n: lista.length }, () => useStore.getState().asignarClientesVendedor(vendedorId, lista));
    setGuardando(false);
    if (!r.ok) return toast.error(r.error);
    toast.success(`${lista.length} cliente${lista.length === 1 ? "" : "s"} asignado${lista.length === 1 ? "" : "s"} a ${nombre(v)}`);
    onClose();
  };

  const columnas: Column<Cliente>[] = [
    { key: "cod", header: "Código", sortable: true, sortValue: (c) => c.codigo, cell: (c) => <span className="font-mono text-[12px]">{c.codigo}</span> },
    { key: "rs", header: "Cliente", sortable: true, sortValue: (c) => c.razonSocial, cell: (c) => <span className="text-ink">{c.nombreFantasia ?? c.razonSocial}</span> },
    { key: "loc", header: "Localidad", cell: (c) => <span className="text-muted">{c.localidad || "—"}</span>, hideOnMobile: true },
    { key: "va", header: "Vendedor actual", cell: (c) => <span className="text-muted">{c.vendedorId ? nombre(db.usuarios.find((u) => u.id === c.vendedorId)) : "—"}</span> },
  ];

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        size="lg"
        title="Asignar clientes a un vendedor"
        description="Las ventas nuevas de estos clientes salen a nombre del vendedor. Las ventas ya hechas no cambian."
        footer={
          <>
            <Button variant="secondary" onClick={onClose}>Cancelar</Button>
            <Button onClick={guardar} disabled={!vendedorId || !elegidos.size || guardando}><UserPlus /> Asignar {elegidos.size || ""} cliente{elegidos.size === 1 ? "" : "s"}</Button>
          </>
        }
      >
        <div className="space-y-3">
          <div className="flex flex-wrap items-end gap-3">
            <FormField label="Vendedor" className="w-[240px]">
              <Select aria-label="Vendedor" value={vendedorId} onValueChange={(x) => { setVendedorId(x); setElegidos(new Set()); }} options={opcionesVendedor(db.usuarios, undefined, "Elegí el vendedor").filter((o) => !o.value || db.usuarios.find((u) => u.id === o.value)?.activo)} />
            </FormField>
            <label className="flex h-9 items-center gap-2 text-[13px] text-muted">
              <Checkbox checked={soloSin} onCheckedChange={(x) => setSoloSin(!!x)} aria-label="Solo clientes sin vendedor" /> Solo clientes sin vendedor
            </label>
          </div>
          <DataTable
            bare
            rows={filas}
            columns={columnas}
            getRowId={(c) => c.id}
            searchText={(c) => `${c.codigo} ${c.razonSocial} ${c.nombreFantasia ?? ""} ${c.localidad} ${c.cuit}`}
            searchPlaceholder="Buscar por nombre, código, localidad o CUIT…"
            selectable
            selected={elegidos}
            onSelectionChange={setElegidos}
            onRowClick={(c) => setElegidos((s) => { const n = new Set(s); if (n.has(c.id)) n.delete(c.id); else n.add(c.id); return n; })}
            initialSort={{ key: "rs", dir: "asc" }}
            maxHeight={380}
            empty={{ icono: Users, titulo: soloSin ? "No quedan clientes sin vendedor" : "No hay clientes para asignar", descripcion: soloSin ? "Destildá «Solo clientes sin vendedor» para pasar clientes de otro vendedor." : undefined }}
          />
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** Marcar como vendedor a un usuario que no tiene rol Ventas (un dueño o alguien de administración que también vende). */
function AgregarVendedorDialog({ onClose }: { onClose: () => void }) {
  const db = useDb();
  const candidatos = db.usuarios.filter((u) => u.activo && !esVendedor(u));
  const [id, setId] = React.useState(candidatos[0]?.id ?? "");
  const guardar = async () => {
    const r = await medir("marcarVendedor", {}, () => useStore.getState().marcarVendedor(id, true));
    if (!r.ok) return toast.error(r.error);
    toast.success(`${nombre(db.usuarios.find((u) => u.id === id))} ya es vendedor`);
    onClose();
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        size="sm"
        title="Agregar vendedor"
        description="Los usuarios con rol Ventas ya son vendedores. Acá podés sumar a un dueño o a alguien de administración que también vende."
        footer={
          <>
            <Button variant="secondary" onClick={onClose}>Cancelar</Button>
            <Button onClick={guardar} disabled={!id}><UserCheck /> Agregar</Button>
          </>
        }
      >
        {candidatos.length ? (
          <FormField label="Usuario">
            <Select aria-label="Usuario" value={id} onValueChange={setId} options={candidatos.map((u) => ({ value: u.id, label: `${nombre(u)} · ${ROL_LABEL[u.rol]}` }))} />
          </FormField>
        ) : (
          <p className="text-[13px] text-muted">Todos los usuarios activos ya son vendedores. Para sumar a alguien nuevo, crealo en Configuración → Usuarios y roles.</p>
        )}
      </DialogContent>
    </Dialog>
  );
}
