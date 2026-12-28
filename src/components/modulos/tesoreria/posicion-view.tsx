"use client";
/**
 * Posición financiera: el tablero que los dueños armaban a mano en el Excel, en vivo.
 * Saldos de bancos por empresa, cajas, eCheqs en custodia, cheques físicos, rechazados pendientes,
 * cuenta corriente de clientes (de mayor a menor), saldos con proveedores, préstamos y lo que hay
 * que cubrir esta semana. Cada número lleva a su detalle.
 */
import * as React from "react";
import Link from "next/link";
import { toast } from "sonner";
import { addDays } from "date-fns";
import { AlertTriangle, CalendarClock, Download, HandCoins, Landmark, Plus } from "lucide-react";
import { useDb, usePuede } from "@/store/selectors";
import { posicionFinanciera } from "@/domain/posicion";
import { calendarioVencimientos, proyeccionBancos, TIPO_ITEM_LABEL } from "@/domain/vencimientos";
import { PageHeader } from "@/components/shared/page-header";
import { KpiCard } from "@/components/shared/kpi-card";
import { EmptyState } from "@/components/shared/empty-state";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { PagoDialog } from "@/components/modulos/cuentas/pago-dialog";
import { formatDate, formatMoney } from "@/lib/format";
import { formatUSD } from "@/lib/tipo-cambio";
import { cn } from "@/lib/utils";
import { datosCalendario, medioItem, VencimientoDialog } from "./vencimientos-view";

const LIMITE = 12;

function Tabla({ children, className }: { children: React.ReactNode; className?: string }) {
  return <table className={cn("w-full text-table", className)}>{children}</table>;
}
const Th = ({ children, right }: { children?: React.ReactNode; right?: boolean }) => <th className={cn("h-8 px-3 font-medium", right ? "text-right" : "text-left")}>{children}</th>;
const Td = ({ children, right, className }: { children?: React.ReactNode; right?: boolean; className?: string }) => <td className={cn("px-3 py-1.5", right && "text-right tnum", className)}>{children}</td>;

export function PosicionView() {
  const db = useDb();
  const puedeOperar = usePuede("caja.operar");
  const puedePagar = usePuede("ctacte.pagar");
  const [todosClientes, setTodosClientes] = React.useState(false);
  const [todosProv, setTodosProv] = React.useState(false);
  const [programar, setProgramar] = React.useState(false);
  const [pagar, setPagar] = React.useState<string | null>(null);
  const hoy = new Date().toISOString();
  const dia = hoy.slice(0, 10);
  const datos = React.useMemo(
    () => ({ ...datosCalendario(db), razonesSociales: db.razonesSociales ?? [], cajas: db.cajas, movimientosCaja: db.movimientosCaja, acopiosProveedor: db.acopiosProveedor, ordenesCompra: db.ordenesCompra }),
    [db],
  );
  const pos = React.useMemo(() => posicionFinanciera(datos, hoy), [datos, dia]); // eslint-disable-line react-hooks/exhaustive-deps
  const semana = addDays(new Date(), 7).toISOString();
  const proximos = React.useMemo(() => calendarioVencimientos(datos, hoy).filter((i) => i.estado !== "PAGADO" && i.fecha <= semana), [datos, dia]); // eslint-disable-line react-hooks/exhaustive-deps
  const proyeccion = React.useMemo(() => proyeccionBancos(datos, semana, hoy), [datos, dia]); // eslint-disable-line react-hooks/exhaustive-deps
  const enRojo = proyeccion.filter((p) => p.primerDiaEnRojo);
  const sinBancos = (db.bancos ?? []).length === 0;

  const descargar = async () => {
    const { generarExcel } = await import("@/lib/pdf/excel");
    const filas: (string | number | null)[][] = [];
    const sec = (t: string) => filas.push([t, null, null, null]);
    sec("BANCOS");
    for (const g of pos.empresas) {
      for (const b of g.bancos) filas.push([`${g.razonSocial?.nombre ?? "Sin titular"} · ${b.banco.nombre}`, b.saldo, b.aDebitar ? -b.aDebitar : null, b.esperado]);
    }
    filas.push(["Caja chica (pesos)", pos.cajasPesos, null, null], ["Caja chica (dólares, US$)", pos.cajasDolares, null, null], ["eCheqs en custodia", pos.echeqCustodia.total, null, null], ["Cheques físicos", pos.chequesFisicos.total, null, null]);
    sec("CHEQUES RECHAZADOS PENDIENTES DE COBRAR");
    for (const r of pos.rechazados.lista) filas.push([`${r.clienteNombre} · ${r.cheque.banco} Nº ${r.cheque.numero}`, r.pendiente, null, null]);
    sec("CUENTA CORRIENTE CLIENTES");
    for (const c of pos.clientes) filas.push([c.nombre, c.saldo, null, null]);
    sec("PROVEEDORES");
    for (const p of pos.proveedores) filas.push([p.nombre, p.saldo, p.vencido || null, p.acopioDeuda || null]);
    sec("PRÉSTAMOS");
    for (const p of pos.prestamos) filas.push([p.prestamo.descripcion, p.estado.saldoCuotas, null, null]);
    sec("VENCIMIENTOS 7 DÍAS");
    for (const i of proximos) filas.push([`${formatDate(i.fecha)} · ${i.concepto} · ${medioItem(db, i)}`, -i.importe, null, null]);
    const blob = await generarExcel({ hoja: "Posición", titulo: ["Posición financiera", `Al ${formatDate(hoy)}`], columnas: [{ titulo: "Concepto", ancho: 60 }, { titulo: "Saldo", dinero: true, ancho: 18 }, { titulo: "A debitar / vencido", dinero: true, ancho: 18 }, { titulo: "Esperado / acopio", dinero: true, ancho: 18 }], filas });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `posicion-financiera-${dia}.xlsx`;
    a.click();
    URL.revokeObjectURL(a.href);
    toast.success("Planilla descargada");
  };

  return (
    <>
      <PageHeader
        titulo="Posición financiera"
        descripcion={`Al ${formatDate(hoy, "EEEE d 'de' MMMM")}: cuánta plata hay, qué hay que cubrir y quién debe. Se actualiza sola con cada cobro, pago y movimiento.`}
        acciones={
          <>
            <Button variant="secondary" onClick={descargar}><Download /> Excel</Button>
            <Link href="/tesoreria/vencimientos"><Button variant="secondary"><CalendarClock /> Calendario</Button></Link>
            {puedeOperar && <Button onClick={() => setProgramar(true)}><Plus /> Programar pago</Button>}
          </>
        }
      />
      {sinBancos ? (
        <EmptyState icono={Landmark} titulo="Cargá los bancos para ver la posición" descripcion="Con los bancos y sus saldos iniciales, la posición se arma sola con los cobros, pagos, cheques y préstamos." accion={<Link href="/configuracion?tab=empresas"><Button size="sm"><Plus /> Cargar bancos</Button></Link>} />
      ) : (
        <>
          {enRojo.length > 0 && (
            <div className="mb-4 flex items-start gap-2 rounded-card border border-danger/30 bg-danger-soft px-4 py-3 text-[13px]">
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-danger" />
              <div>
                <span className="font-semibold text-danger">Esta semana hay que cubrir: </span>
                {enRojo.map((p, k) => (
                  <span key={p.banco.id}>
                    {k > 0 && " · "}
                    <b>{p.banco.nombre}</b> antes del {formatDate(p.primerDiaEnRojo!, "EEEE d/MM")} ({formatMoney(-Math.min(...p.porDia.map((d) => d.saldo)))})
                  </span>
                ))}
                . <Link href="/tesoreria/vencimientos" className="underline underline-offset-2">Ver calendario</Link>
              </div>
            </div>
          )}
          <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-6">
            <KpiCard label="Disponible en pesos" valor={formatMoney(pos.disponible, { compact: true })} acento subtexto="Bancos − a debitar + cajas + cheques" />
            <KpiCard label="En bancos" valor={formatMoney(pos.totalBancos, { compact: true })} subtexto={[pos.aDebitar ? `${formatMoney(pos.aDebitar, { compact: true })} a debitar` : "Nada a debitar", pos.aAcreditar ? `${formatMoney(pos.aAcreditar, { compact: true })} a acreditar` : ""].filter(Boolean).join(" · ")} />
            <KpiCard label="Cheques en cartera" valor={formatMoney(pos.echeqCustodia.total + pos.chequesFisicos.total, { compact: true })} subtexto={`${pos.echeqCustodia.cheques.length} eCheqs · ${pos.chequesFisicos.cheques.length} físicos`} />
            <KpiCard label="Caja chica" valor={formatMoney(pos.cajasPesos, { compact: true })} subtexto={pos.cajasDolares ? formatUSD(pos.cajasDolares) : "Sin dólares"} />
            <KpiCard label="Nos deben clientes" valor={formatMoney(pos.totalClientes, { compact: true })} subtexto={pos.rechazados.total ? `${formatMoney(pos.rechazados.total, { compact: true })} en cheques rechazados` : `${pos.clientes.length} clientes`} />
            <KpiCard label="Debemos" valor={formatMoney(pos.totalProveedores + pos.totalPrestamos, { compact: true })} subtexto={`Proveedores ${formatMoney(pos.totalProveedores, { compact: true })} · préstamos ${formatMoney(pos.totalPrestamos, { compact: true })}`} invertirColor />
          </div>

          <div className="mb-4 grid gap-4 xl:grid-cols-[1.1fr_1fr]">
            <Card>
              <CardHeader><CardTitle>Saldos por empresa</CardTitle><Link href="/tesoreria" className="text-[13px] underline underline-offset-2">Tesorería</Link></CardHeader>
              <CardContent className="space-y-4 pt-0">
                {pos.empresas.map((g) => (
                  <div key={g.razonSocial?.id ?? "sin"}>
                    <div className="mb-1 flex items-baseline justify-between text-[12px] font-semibold uppercase tracking-wide text-muted">
                      <span>{g.razonSocial?.nombre ?? (pos.empresas.length > 1 ? "Sin titular indicado" : "Bancos")}</span>
                      <span className="tnum normal-case">{formatMoney(g.total)}</span>
                    </div>
                    <Tabla>
                      <tbody>
                        {g.bancos.map((b) => (
                          <tr key={b.banco.id} className="border-t border-border">
                            <Td><Link href={`/tesoreria/movimientos?banco=${b.banco.id}`} className="font-medium hover:underline">Saldo {b.banco.nombre}</Link></Td>
                            <Td right className={cn("font-semibold", b.saldo < 0 && "text-danger")}>{formatMoney(b.saldo)}</Td>
                            <Td right className="text-muted">{b.aDebitar ? `− ${formatMoney(b.aDebitar, { decimals: false })}` : ""}</Td>
                          </tr>
                        ))}
                      </tbody>
                    </Tabla>
                  </div>
                ))}
                <Tabla>
                  <tbody>
                    <tr className="border-t border-border"><Td><Link href="/caja" className="font-medium hover:underline">Caja chica</Link></Td><Td right className="font-semibold">{formatMoney(pos.cajasPesos)}</Td><Td right className="text-muted">{pos.cajasDolares ? formatUSD(pos.cajasDolares) : ""}</Td></tr>
                    <tr className="border-t border-border"><Td><Link href="/cuentas-corrientes/cheques" className="font-medium hover:underline">eCheqs en custodia</Link></Td><Td right className="font-semibold">{formatMoney(pos.echeqCustodia.total)}</Td><Td right className="text-muted">{pos.echeqCustodia.cheques.length || ""}</Td></tr>
                    <tr className="border-t border-border"><Td><Link href="/cuentas-corrientes/cheques" className="font-medium hover:underline">Cheques físicos</Link></Td><Td right className="font-semibold">{formatMoney(pos.chequesFisicos.total)}</Td><Td right className="text-muted">{pos.chequesFisicos.cheques.length || ""}</Td></tr>
                  </tbody>
                </Tabla>
                <p className="text-[12px] text-muted">El titular de cada cuenta se indica en Configuración → Razones sociales y bancos. «A debitar»: cheques propios que el banco todavía no debitó.</p>
              </CardContent>
            </Card>

            <Card>
              <CardHeader><CardTitle>Para cubrir en los próximos 7 días</CardTitle><span className="flex gap-3"><Link href="/tesoreria/pagos" className="text-[13px] underline underline-offset-2">Lista de pagos</Link><Link href="/tesoreria/vencimientos" className="text-[13px] underline underline-offset-2">Calendario</Link></span></CardHeader>
              <CardContent className="pt-0">
                {proximos.length === 0 ? (
                  <p className="py-6 text-center text-[13px] text-muted">No hay vencimientos en los próximos 7 días.</p>
                ) : (
                  <div className="max-h-[420px] overflow-auto">
                    <Tabla>
                      <thead className="sticky top-0 bg-surface"><tr className="text-[12px] text-muted"><Th>Fecha</Th><Th>Concepto</Th><Th>Banco</Th><Th right>Importe</Th></tr></thead>
                      <tbody>
                        {proximos.map((i) => (
                          <tr key={i.clave} className={cn("border-t border-border", i.estado === "VENCIDO" && "bg-danger-soft/50")}>
                            <Td className="whitespace-nowrap capitalize">{formatDate(i.fecha, "EEE dd/MM")}</Td>
                            <Td>
                              <Link href={i.vencimientoId ? `/tesoreria/vencimientos?id=${i.vencimientoId}` : i.href} className="hover:underline">{i.concepto}</Link>
                              <span className="block text-[11px] text-muted">{TIPO_ITEM_LABEL[i.tipo]}{i.numeroCheque ? ` · Nº ${i.numeroCheque}` : ""}</span>
                            </Td>
                            <Td className="text-muted">{medioItem(db, i)}</Td>
                            <Td right className="font-medium">{formatMoney(-i.importe, { decimals: false })}</Td>
                          </tr>
                        ))}
                      </tbody>
                      <tfoot><tr className="border-t border-border-strong font-semibold"><Td>Total</Td><Td /><Td /><Td right>{formatMoney(-proximos.reduce((a, i) => a + i.importe, 0), { decimals: false })}</Td></tr></tfoot>
                    </Tabla>
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        </>
      )}

      <div className="mb-4 grid gap-4 xl:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>Cuenta corriente clientes</CardTitle><span className="flex gap-3"><Link href="/tesoreria/cobros" className="text-[13px] underline underline-offset-2">Lista de cobros</Link><Link href="/cuentas-corrientes/clientes" className="text-[13px] underline underline-offset-2">Cuentas corrientes</Link></span></CardHeader>
          <CardContent className="pt-0">
            {pos.clientes.length === 0 ? (
              <p className="py-6 text-center text-[13px] text-muted">Ningún cliente debe plata.</p>
            ) : (
              <Tabla>
                <thead><tr className="text-[12px] text-muted"><Th>Cliente</Th><Th right>Pendiente</Th></tr></thead>
                <tbody>
                  {(todosClientes ? pos.clientes : pos.clientes.slice(0, LIMITE)).map((c) => (
                    <tr key={c.clienteId} className="border-t border-border">
                      <Td><Link href={`/cuentas-corrientes/clientes/${c.clienteId}`} className="hover:underline">{c.nombre}</Link></Td>
                      <Td right className="font-medium">{formatMoney(c.saldo)}</Td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="border-t border-border-strong font-semibold"><Td>Total · {pos.clientes.length} clientes</Td><Td right>{formatMoney(pos.totalClientes)}</Td></tr>
                </tfoot>
              </Tabla>
            )}
            {pos.clientes.length > LIMITE && <Button size="sm" variant="link" onClick={() => setTodosClientes(!todosClientes)}>{todosClientes ? "Ver menos" : `Ver los ${pos.clientes.length}`}</Button>}
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle>Proveedores</CardTitle><span className="flex gap-3"><Link href="/tesoreria/pagos" className="text-[13px] underline underline-offset-2">Lista de pagos</Link><Link href="/cuentas-corrientes/proveedores" className="text-[13px] underline underline-offset-2">Cuentas corrientes</Link></span></CardHeader>
          <CardContent className="pt-0">
            {pos.proveedores.length === 0 ? (
              <p className="py-6 text-center text-[13px] text-muted">No hay saldos con proveedores.</p>
            ) : (
              <Tabla>
                <thead><tr className="text-[12px] text-muted"><Th>Proveedor</Th><Th right>Saldo</Th><Th right>Vencido</Th><Th right>Acopio</Th><Th /></tr></thead>
                <tbody>
                  {(todosProv ? pos.proveedores : pos.proveedores.slice(0, LIMITE)).map((p) => (
                    <tr key={p.proveedorId} className="border-t border-border">
                      <Td className="min-w-[200px]">
                        <Link href={`/cuentas-corrientes/proveedores/${p.proveedorId}`} className="hover:underline">{p.nombre}</Link>
                        {p.facturas[0] && <span className="block text-[11px] text-muted">Vence {formatDate(p.facturas[0].vencimiento)} · {formatMoney(p.facturas[0].saldo, { decimals: false })}</span>}
                      </Td>
                      <Td right className={cn("font-medium", p.saldo < 0 && "text-success")}>{formatMoney(p.saldo, { decimals: false })}</Td>
                      <Td right className={p.vencido ? "text-danger" : "text-muted"}>{p.vencido ? formatMoney(p.vencido, { decimals: false }) : "—"}</Td>
                      <Td right className="whitespace-nowrap text-muted">
                        {p.acopioDeuda > 0.009 && <span className="block">debemos {formatMoney(p.acopioDeuda, { compact: true })}</span>}
                        {p.acopioARetirar > 0.009 && <Link href="/proveedores/acopios" className="block hover:underline">a retirar {formatMoney(p.acopioARetirar, { compact: true })}</Link>}
                        {!(p.acopioDeuda > 0.009) && !(p.acopioARetirar > 0.009) && "—"}
                      </Td>
                      <Td right>{puedePagar && p.saldo > 0.009 && <Button size="sm" variant="ghost" onClick={() => setPagar(p.proveedorId)}>Pagar</Button>}</Td>
                    </tr>
                  ))}
                </tbody>
                <tfoot><tr className="border-t border-border-strong font-semibold"><Td>Total que debemos</Td><Td right>{formatMoney(pos.proveedores.reduce((a, p) => a + Math.max(0, p.saldo), 0), { decimals: false })}</Td><Td right>{formatMoney(pos.proveedores.reduce((a, p) => a + p.vencido, 0), { decimals: false })}</Td><Td right>{formatMoney(pos.proveedores.reduce((a, p) => a + p.acopioDeuda, 0), { decimals: false })}</Td><Td /></tr></tfoot>
              </Tabla>
            )}
            {pos.proveedores.length > LIMITE && <Button size="sm" variant="link" onClick={() => setTodosProv(!todosProv)}>{todosProv ? "Ver menos" : `Ver los ${pos.proveedores.length}`}</Button>}
          </CardContent>
        </Card>
      </div>

      <div className="mb-4 grid gap-4 xl:grid-cols-3">
        <CardCheques titulo="eCheqs en custodia" cheques={pos.echeqCustodia.cheques} total={pos.echeqCustodia.total} />
        <CardCheques titulo="Cheques físicos en cartera" cheques={pos.chequesFisicos.cheques} total={pos.chequesFisicos.total} />
        <Card>
          <CardHeader><CardTitle>Cheques rechazados pendientes de cobrar</CardTitle></CardHeader>
          <CardContent className="pt-0">
            {pos.rechazados.lista.length === 0 ? (
              <p className="py-6 text-center text-[13px] text-muted">No hay cheques rechazados sin cobrar.</p>
            ) : (
              <Tabla>
                <thead><tr className="text-[12px] text-muted"><Th>Cliente · Nº cheque</Th><Th>Fecha ND</Th><Th right>Importe</Th></tr></thead>
                <tbody>
                  {pos.rechazados.lista.map((r) => (
                    <tr key={r.cheque.id} className="border-t border-border">
                      <Td><Link href={`/cuentas-corrientes/clientes/${r.cheque.clienteId}`} className="hover:underline">{r.clienteNombre}</Link><span className="block text-[11px] text-muted">Nº {r.cheque.numero} · {r.cheque.banco}</span></Td>
                      <Td className="tnum">{r.notaDebito ? <Link href={`/ventas/comprobantes?id=${r.notaDebito.id}`} className="hover:underline">{formatDate(r.notaDebito.fecha)}</Link> : formatDate(r.cheque.fechaRechazo ?? r.cheque.fechaCobro)}</Td>
                      <Td right className="whitespace-nowrap font-medium text-danger">{formatMoney(r.pendiente, { decimals: false })}</Td>
                    </tr>
                  ))}
                </tbody>
                <tfoot><tr className="border-t border-border-strong font-semibold"><Td>Total</Td><Td /><Td right>{formatMoney(pos.rechazados.total)}</Td></tr></tfoot>
              </Tabla>
            )}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader><CardTitle>Préstamos vigentes</CardTitle><Link href="/tesoreria/prestamos" className="text-[13px] underline underline-offset-2">Préstamos</Link></CardHeader>
        <CardContent className="pt-0">
          {pos.prestamos.length === 0 ? (
            <div className="flex items-center justify-center gap-2 py-6 text-[13px] text-muted"><HandCoins className="size-4" /> No hay préstamos vigentes.</div>
          ) : (
            <Tabla>
              <thead><tr className="text-[12px] text-muted"><Th>Préstamo</Th><Th>Banco</Th><Th>Cuotas</Th><Th>Próxima</Th><Th right>Falta pagar</Th></tr></thead>
              <tbody>
                {pos.prestamos.map(({ prestamo: p, estado: e }) => (
                  <tr key={p.id} className="border-t border-border">
                    <Td><Link href={`/tesoreria/prestamos?id=${p.id}`} className="font-medium hover:underline">{p.descripcion}</Link></Td>
                    <Td>{(db.bancos ?? []).find((b) => b.id === p.bancoId)?.nombre}</Td>
                    <Td className="tnum">{e.pagadas} / {p.cuotas.filter((c) => !c.cancelada).length}</Td>
                    <Td className="tnum">{e.proxima ? `${formatDate(e.proxima.vencimiento)} · ${formatMoney(e.proxima.importe, { decimals: false })}` : "—"}</Td>
                    <Td right className="font-semibold">{formatMoney(e.saldoCuotas)}</Td>
                  </tr>
                ))}
              </tbody>
              <tfoot><tr className="border-t border-border-strong font-semibold"><Td>Total</Td><Td /><Td /><Td /><Td right>{formatMoney(pos.totalPrestamos)}</Td></tr></tfoot>
            </Tabla>
          )}
        </CardContent>
      </Card>

      {programar && <VencimientoDialog onClose={() => setProgramar(false)} />}
      {pagar && <PagoDialog open onOpenChange={(v) => !v && setPagar(null)} proveedorId={pagar} />}
    </>
  );
}

function CardCheques({ titulo, cheques, total }: { titulo: string; cheques: { id: string; numero: string; banco: string; fechaCobro: string; importe: number; clienteId: string }[]; total: number }) {
  const db = useDb();
  const hoy = new Date().toISOString();
  return (
    <Card>
      <CardHeader><CardTitle>{titulo}</CardTitle><Link href="/cuentas-corrientes/cheques" className="text-[13px] underline underline-offset-2">Cartera</Link></CardHeader>
      <CardContent className="pt-0">
        {cheques.length === 0 ? (
          <p className="py-6 text-center text-[13px] text-muted">Sin cheques.</p>
        ) : (
          <div className="max-h-[360px] overflow-auto">
            <Tabla>
              <thead className="sticky top-0 bg-surface"><tr className="text-[12px] text-muted"><Th>Fecha pago</Th><Th>Nº / banco</Th><Th right>Importe</Th></tr></thead>
              <tbody>
                {cheques.map((c) => (
                  <tr key={c.id} className="border-t border-border">
                    <Td className="tnum whitespace-nowrap">{formatDate(c.fechaCobro)}{c.fechaCobro <= hoy && <Badge className="ml-1" variant="success">Al cobro</Badge>}</Td>
                    <Td>{c.numero}<span className="block text-[11px] text-muted">{c.banco} · {db.clientes.find((x) => x.id === c.clienteId)?.razonSocial}</span></Td>
                    <Td right className="font-medium">{formatMoney(c.importe, { decimals: false })}</Td>
                  </tr>
                ))}
              </tbody>
              <tfoot><tr className="border-t border-border-strong font-semibold"><Td>Total</Td><Td /><Td right>{formatMoney(total)}</Td></tr></tfoot>
            </Tabla>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
