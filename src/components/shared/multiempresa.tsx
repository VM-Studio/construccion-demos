"use client";
/**
 * Multiempresa: selectores de razón social (Aceros RNF, San Cayetano…) y de banco / billetera.
 * Se eligen a mano en cada documento: un banco no arrastra una razón social. Si todavía no hay
 * razones sociales o bancos cargados en Configuración, los selectores no se muestran.
 */
import * as React from "react";
import Link from "next/link";
import type { Banco, EstadoInicial, RazonSocial } from "@/domain/types";
import { useDb, usePuede } from "@/store/selectors";
import { Select } from "@/components/ui/select";
import { FormField } from "@/components/ui/form-field";

const porOrden = <T extends { orden: number; nombre: string }>(a: T, b: T) => a.orden - b.orden || a.nombre.localeCompare(b.nombre);

/** Razones sociales activas (más la elegida, aunque esté dada de baja). */
export function useRazonesSociales(incluir?: string): RazonSocial[] {
  const db = useDb();
  return React.useMemo(() => (db.razonesSociales ?? []).filter((r) => r.activa || r.id === incluir).sort(porOrden), [db.razonesSociales, incluir]);
}

/** Bancos activos (más el elegido, aunque esté dado de baja). */
export function useBancos(incluir?: string): Banco[] {
  const db = useDb();
  return React.useMemo(() => (db.bancos ?? []).filter((b) => b.activo || b.id === incluir).sort(porOrden), [db.bancos, incluir]);
}

export const nombreRazonSocial = (db: Pick<EstadoInicial, "razonesSociales">, id?: string) => (id ? (db.razonesSociales ?? []).find((r) => r.id === id)?.nombre : undefined);
export const nombreBanco = (db: Pick<EstadoInicial, "bancos">, id?: string) => (id ? (db.bancos ?? []).find((b) => b.id === id)?.nombre : undefined);

/** Selector de razón social de un documento. No se muestra si no hay razones sociales cargadas. */
export function SelectorRazonSocial({ value, onChange, label = "Razón social", className, size, conCampo = true, disabled, hint }: { value?: string; onChange: (id: string | undefined) => void; label?: string; className?: string; size?: "sm"; conCampo?: boolean; disabled?: boolean; hint?: string }) {
  const razones = useRazonesSociales(value);
  if (!razones.length) return null;
  const sel = (
    <Select
      size={size}
      aria-label={label}
      disabled={disabled}
      value={value ?? ""}
      placeholder="Elegí la razón social"
      onValueChange={(v) => onChange(v || undefined)}
      options={[{ value: "", label: conCampo ? "Sin elegir" : "Razón social (opcional)" }, ...razones.map((r) => ({ value: r.id, label: r.activa ? r.nombre : `${r.nombre} (de baja)` }))]}
    />
  );
  if (!conCampo) return <div className={className}>{sel}</div>;
  return (
    <FormField label={label} className={className} hint={hint}>
      {sel}
    </FormField>
  );
}

/** "Galicia · Aceros RNF": el banco con su titular (hay bancos repetidos en las dos sociedades). */
export function etiquetaBanco(db: Pick<EstadoInicial, "razonesSociales">, b: Banco): string {
  const titular = (db.razonesSociales ?? []).find((r) => r.id === b.razonSocialId)?.nombre;
  return titular && !b.nombre.toLowerCase().includes(titular.toLowerCase()) ? `${b.nombre} · ${titular}` : b.nombre;
}

/** Selector de banco / billetera propia, con su titular. */
export function SelectorBanco({ value, onChange, label = "Banco", className, size = "sm", placeholder = "Banco / cuenta", razonSocialId }: { value?: string; onChange: (id: string | undefined) => void; label?: string; className?: string; size?: "sm"; placeholder?: string; /** Primero las cuentas de esta razón social. */ razonSocialId?: string }) {
  const db = useDb();
  const todos = useBancos(value);
  const puedeCargar = usePuede("config.ver");
  const bancos = razonSocialId ? [...todos.filter((b) => b.razonSocialId === razonSocialId), ...todos.filter((b) => b.razonSocialId !== razonSocialId)] : todos;
  if (!bancos.length) return puedeCargar ? <Link href="/configuracion?tab=empresas" className="text-[12px] text-warning underline underline-offset-2">Cargá los bancos para elegir a cuál entra</Link> : null;
  return (
    <div className={className}>
      <Select size={size} aria-label={label} value={value ?? ""} placeholder={placeholder} onValueChange={(v) => onChange(v || undefined)} options={[{ value: "", label: placeholder }, ...bancos.map((b) => ({ value: b.id, label: `${etiquetaBanco(db, b)}${b.activo ? "" : " (de baja)"}` }))]} />
    </div>
  );
}

/** Aviso para ir a cargar razones sociales y bancos cuando no hay ninguno. */
export function AvisoMultiempresa() {
  const db = useDb();
  if ((db.razonesSociales ?? []).length && (db.bancos ?? []).length) return null;
  return (
    <p className="text-[12px] text-muted">
      Para elegir razón social y banco en cada documento, cargalos en{" "}
      <Link href="/configuracion?tab=empresas" className="underline underline-offset-2">Configuración → Razones sociales y bancos</Link>.
    </p>
  );
}

/** "" = todas, "__sin" = sin razón social asignada, o el id. */
export function coincideRazonSocial(filtro: string, razonSocialId?: string): boolean {
  if (!filtro) return true;
  if (filtro === "__sin") return !razonSocialId;
  return razonSocialId === filtro;
}

/** Filtro de listados por razón social (no se muestra si no hay razones sociales). */
export function FiltroRazonSocial({ value, onChange, className = "w-[190px]" }: { value: string; onChange: (v: string) => void; className?: string }) {
  const db = useDb();
  const razones = [...(db.razonesSociales ?? [])].sort(porOrden);
  if (!razones.length) return null;
  return (
    <div className={className}>
      <Select size="sm" aria-label="Razón social" value={value} onValueChange={onChange} options={[{ value: "", label: "Todas las razones sociales" }, ...razones.map((r) => ({ value: r.id, label: r.nombre })), { value: "__sin", label: "Sin razón social" }]} />
    </div>
  );
}

/** Columna "Razón social" para un DataTable (solo si hay razones sociales cargadas). */
export function useColumnaRazonSocial<T extends { razonSocialId?: string }>() {
  const db = useDb();
  const hay = (db.razonesSociales ?? []).length > 0;
  return hay ? [{ key: "rs", header: "Razón social", hideOnMobile: true, cell: (x: T) => <span className="whitespace-nowrap text-[12px] text-muted">{nombreRazonSocial(db, x.razonSocialId) ?? "—"}</span> }] : [];
}
