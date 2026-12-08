"use client";
/**
 * Movimientos de fondos: la planilla de "Movimientos" de los dueños (entradas y salidas por cuenta:
 * cada banco, efectivo, cheques, eCheqs y dólares), armada sola con lo que se registra en el sistema:
 * recibos, órdenes de pago, cajas, bancos, cheques depositados o endosados, préstamos y vencimientos.
 * Nada se carga dos veces: cada fila lleva a su documento.
 */
import * as React from "react";
import Link from "next/link";
import { toast } from "sonner";
import { ArrowLeftRight, Download } from "lucide-react";
import { useDb } from "@/store/selectors";
import { CUENTA_CHEQUES, CUENTA_ECHEQ, CUENTA_EFECTIVO, CUENTA_USD, movimientosDeFondos, type MovFondos } from "@/domain/posicion";
import { movimientosConSaldoBanco, movimientosDeBanco, saldoBanco } from "@/domain/tesoreria";
import { saldoCaja } from "@/domain/caja";
import { PageHeader } from "@/components/shared/page-header";
import { DataTable, type Column } from "@/components/shared/data-table";
import { DateRangePicker } from "@/components/shared/filter-bar";
import { FiltroRazonSocial, coincideRazonSocial } from "@/components/shared/multiempresa";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { formatDate, formatMoney } from "@/lib/format";
import { formatUSD } from "@/lib/tipo-cambio";
import { PRESETS_LISTADO, periodoDesdePreset, type Periodo } from "@/lib/periodos";
import { cn } from "@/lib/utils";

type Fila = MovFondos & { saldo?: number | null };

export function FondosView() {
  const db = useDb();
  const [periodo, setPeriodo] = React.useState<Periodo>(() => periodoDesdePreset("30D"));
  const [cuenta, setCuenta] = React.useState("");
  const [razon, setRazon] = React.useState("");
  const hoy = new Date().toISOString();
  const datos = React.useMemo(
    () => ({ cobranzas: db.cobranzas, pagosProveedores: db.pagosProveedores, cheques: db.cheques, movimientosBanco: db.movimientosBanco ?? [], clientes: db.clientes, proveedores: db.proveedores, movimientosCaja: db.movimientosCaja, prestamos: db.prestamos ?? [] }),
    [db],
  );
  const todos = React.useMemo(() => movimientosDeFondos(datos, hoy), [datos, hoy.slice(0, 10)]); // eslint-disable-line react-hooks/exhaustive-deps
  const movsBanco = React.useMemo(() => movimientosDeBanco(datos, undefined, hoy), [datos, hoy.slice(0, 10)]); // eslint-disable-line react-hooks/exhaustive-deps
  const bancos = [...(db.bancos ?? [])].filter((b) => b.activo || todos.some((m) => m.cuenta === b.id)).sort((a, b) => a.orden - b.orden);
  const cuentas = [
    ...bancos.map((b) => ({ id: b.id, nombre: b.nombre })),
    { id: CUENTA_EFECTIVO, nombre: "Efectivo" },
    { id: CUENTA_CHEQUES, nombre: "Cheques" },
    { id: CUENTA_ECHEQ, nombre: "eCheq" },
    { id: CUENTA_USD, nombre: "Dólares" },
  ].filter((c) => c.id === CUENTA_EFECTIVO || todos.some((m) => m.cuenta === c.id) || bancos.some((b) => b.id === c.id));
  const nombreCuenta = (id: string) => cuentas.find((c) => c.id === id)?.nombre ?? id;
  const esUSD = (id: string) => id === CUENTA_USD;
  const fmt = (id: string, n: number) => (esUSD(id) ? formatUSD(n) : formatMoney(n));

  // Saldo actual de cada cuenta (el mismo que Tesorería y Caja).
  const saldoActual = (id: string): number => {
    const b = bancos.find((x) => x.id === id);
    if (b) return saldoBanco(b, movsBanco, hoy);
    if (id === CUENTA_EFECTIVO) return db.cajas.reduce((a, c) => a + saldoCaja(c.id, "ARS", db.movimientosCaja), 0);
    if (id === CUENTA_USD) return db.cajas.reduce((a, c) => a + saldoCaja(c.id, "USD", db.movimientosCaja), 0);
    return db.cheques.filter((c) => c.estado === "EN_CARTERA" && (id === CUENTA_ECHEQ ? c.tipo === "ECHEQ" : c.tipo !== "ECHEQ")).reduce((a, c) => a + c.importe, 0);
  };

  const enPeriodo = todos.filter((m) => m.fecha >= periodo.desde && m.fecha <= periodo.hasta && coincideRazonSocial(razon, m.razonSocialId) && (!cuenta || m.cuenta === cuenta));
  // Con una cuenta elegida: saldo corrido (bancos, el mismo cálculo que Movimientos de bancos).
  let filas: Fila[] = enPeriodo;
  if (cuenta && !razon) {
    const b = bancos.find((x) => x.id === cuenta);
    if (b) {
      const conSaldo = new Map(movimientosConSaldoBanco(b, movsBanco).map((m) => [m.clave, m.saldo]));
      filas = enPeriodo.map((m) => ({ ...m, saldo: conSaldo.get(m.clave) ?? null }));
    } else {
      let s = saldoActual(cuenta);
      const posteriores = todos.filter((m) => m.cuenta === cuenta);
      const saldos = new Map<string, number>();
      for (const m of posteriores) {
        saldos.set(m.clave, s);
        s -= m.signo * m.importe;
      }
      filas = enPeriodo.map((m) => ({ ...m, saldo: saldos.get(m.clave) }));
    }
  }
  const visibles = cuenta ? cuentas.filter((c) => c.id === cuenta) : cuentas;
  const totalEnt = (id: string) => enPeriodo.filter((m) => m.cuenta === id && m.signo === 1).reduce((a, m) => a + m.importe, 0);
  const totalSal = (id: string) => enPeriodo.filter((m) => m.cuenta === id && m.signo === -1).reduce((a, m) => a + m.importe, 0);

  const columnas: Column<Fila>[] = [
    { key: "f", header: "Fecha", cell: (m) => <span className="whitespace-nowrap text-muted">{formatDate(m.fecha)}</span>, sortable: true, sortValue: (m) => m.fecha },
    {
      key: "c",
      header: "Concepto",
      cell: (m) => (
        <span className="block min-w-[220px]">
          {m.href ? <Link href={m.href} className="hover:underline" onClick={(e) => e.stopPropagation()}>{m.concepto}</Link> : m.concepto}
          {!cuenta && <span className="block text-[11px] text-muted">{nombreCuenta(m.cuenta)}</span>}
        </span>
      ),
    },
    ...(cuenta
      ? ([
          { key: "e", header: "Entrada", align: "right", cell: (m: Fila) => (m.signo === 1 ? <span className="tnum text-success">{fmt(m.cuenta, m.importe)}</span> : ""), footer: <span className="tnum">{fmt(cuenta, totalEnt(cuenta))}</span> },
          { key: "s", header: "Salida", align: "right", cell: (m: Fila) => (m.signo === -1 ? <span className="tnum">{fmt(m.cuenta, m.importe)}</span> : ""), footer: <span className="tnum">{fmt(cuenta, totalSal(cuenta))}</span> },
          { key: "sd", header: "Saldo", align: "right", cell: (m: Fila) => (m.saldo === undefined || m.saldo === null ? <span className="text-muted">—</span> : <span className={cn("tnum font-medium", m.saldo < 0 && "text-danger")}>{fmt(m.cuenta, m.saldo)}</span>), footer: <span className="tnum">{fmt(cuenta, saldoActual(cuenta))}</span> },
        ] as Column<Fila>[])
      : visibles.map(
          (c): Column<Fila> => ({
            key: `k-${c.id}`,
            header: <span className="whitespace-nowrap">{c.nombre}</span>,
            align: "right",
            cell: (m) => (m.cuenta === c.id ? <span className={cn("tnum whitespace-nowrap", m.signo === 1 ? "text-success" : "")}>{m.signo === 1 ? "" : "− "}{fmt(c.id, m.importe)}</span> : ""),
            footer: (
              <span className="block whitespace-nowrap text-[11px] font-normal leading-4">
                <span className="text-success">+{fmt(c.id, totalEnt(c.id))}</span>
                <br />−{fmt(c.id, totalSal(c.id))}
              </span>
            ),
          }),
        )),
  ];

  const descargar = async () => {
    const { generarExcel } = await import("@/lib/pdf/excel");
    const cols = cuenta ? ["Entrada", "Salida", "Saldo"] : visibles.flatMap((c) => [`${c.nombre} entrada`, `${c.nombre} salida`]);
    const blob = await generarExcel({
      hoja: "Movimientos",
      titulo: ["Movimientos de fondos", `${formatDate(periodo.desde)} al ${formatDate(periodo.hasta)}${cuenta ? ` · ${nombreCuenta(cuenta)}` : ""}`],
      columnas: [{ titulo: "Fecha", ancho: 12 }, { titulo: "Concepto", ancho: 50 }, ...cols.map((t) => ({ titulo: t, dinero: true, ancho: 16 }))],
      filas: [...filas].reverse().map((m) => [formatDate(m.fecha), m.concepto, ...(cuenta ? [m.signo === 1 ? m.importe : null, m.signo === -1 ? m.importe : null, m.saldo ?? null] : visibles.flatMap((c) => (m.cuenta === c.id ? [m.signo === 1 ? m.importe : null, m.signo === -1 ? m.importe : null] : [null, null])))]),
    });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `movimientos-fondos-${periodo.desde.slice(0, 10)}.xlsx`;
    a.click();
    URL.revokeObjectURL(a.href);
    toast.success("Planilla descargada");
  };

  return (
    <>
      <PageHeader
        titulo="Movimientos de fondos"
        descripcion="Cada entrada y salida de plata por cuenta (bancos, efectivo, cheques, eCheqs y dólares), armada sola con los cobros, pagos, cajas y bancos. No hace falta cargar nada dos veces."
        acciones={
          <>
            <Button variant="secondary" onClick={descargar}><Download /> Excel</Button>
            <Link href="/tesoreria"><Button variant="secondary"><ArrowLeftRight /> Tesorería</Button></Link>
          </>
        }
      />
      <div className="mb-3 flex flex-wrap gap-2">
        {cuentas.map((c) => (
          <button key={c.id} type="button" onClick={() => setCuenta(cuenta === c.id ? "" : c.id)} className={cn("rounded-control border px-3 py-1.5 text-left text-[12px] transition-colors", cuenta === c.id ? "border-accent bg-accent-soft" : "border-border bg-surface hover:border-border-strong")}>
            <span className="block text-muted">{c.nombre}</span>
            <span className={cn("tnum text-[13px] font-semibold", saldoActual(c.id) < 0 && "text-danger")}>{fmt(c.id, saldoActual(c.id))}</span>
          </button>
        ))}
      </div>
      <DataTable
        rows={filas}
        columns={columnas}
        getRowId={(m) => m.clave}
        searchText={(m) => `${m.concepto} ${nombreCuenta(m.cuenta)}`}
        showFooter
        pageSize={100}
        initialSort={{ key: "f", dir: "desc" }}
        empty={{ titulo: "Sin movimientos en el período", descripcion: "Los cobros, pagos y movimientos de caja y banco aparecen acá solos." }}
        filters={
          <>
            <div className="w-[170px]"><Select size="sm" aria-label="Cuenta" value={cuenta || "_"} onValueChange={(v) => setCuenta(v === "_" ? "" : v)} options={[{ value: "_", label: "Todas las cuentas" }, ...cuentas.map((c) => ({ value: c.id, label: c.nombre }))]} /></div>
            <DateRangePicker value={periodo} onChange={setPeriodo} presets={PRESETS_LISTADO} />
            <FiltroRazonSocial value={razon} onChange={setRazon} />
          </>
        }
      />
      <p className="mt-2 text-[12px] text-muted">Los cheques de terceros entran con el recibo y salen al depositarlos, endosarlos a un proveedor o si se rechazan. Las cuotas de préstamos y los cheques propios aparecen el día que el banco los debita.</p>
    </>
  );
}
