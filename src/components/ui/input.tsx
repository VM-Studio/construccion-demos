import * as React from "react";
import { cn } from "@/lib/utils";
import { numeroAR } from "@/lib/numero";

export const controlBase =
  "w-full rounded-control border border-border-strong bg-surface px-3 text-form text-ink placeholder:text-disabled outline-none transition-colors focus:border-ink focus-visible:outline-none focus:ring-1 focus:ring-ink disabled:bg-subtle disabled:text-muted aria-[invalid=true]:border-danger";

export const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(
  ({ className, type = "text", ...props }, ref) => (
    <input ref={ref} type={type} className={cn(controlBase, "h-9", className)} {...props} />
  ),
);
Input.displayName = "Input";

export const Textarea = React.forwardRef<HTMLTextAreaElement, React.TextareaHTMLAttributes<HTMLTextAreaElement>>(
  ({ className, ...props }, ref) => (
    <textarea ref={ref} className={cn(controlBase, "min-h-[72px] py-2", className)} {...props} />
  ),
);
Textarea.displayName = "Textarea";

/** Input numérico que entrega number y acepta coma decimal. */
export function NumberInput({
  value,
  onValueChange,
  className,
  min,
  step,
  ...props
}: Omit<React.InputHTMLAttributes<HTMLInputElement>, "value" | "onChange" | "type"> & {
  value: number;
  onValueChange: (v: number) => void;
}) {
  const [text, setText] = React.useState(String(value ?? 0).replace(".", ","));
  const last = React.useRef(value);
  React.useEffect(() => {
    if (value !== last.current) {
      setText(String(value ?? 0).replace(".", ","));
      last.current = value;
    }
  }, [value]);
  return (
    <input
      inputMode="decimal"
      className={cn(controlBase, "h-9 text-right tnum", className)}
      value={text}
      onChange={(e) => {
        const raw = e.target.value.replace(/[^\d.,-]/g, "");
        setText(raw);
        // Punto decimal ("1757509.28") o de miles ("5.900") según el caso: ver numeroAR.
        const n = numeroAR(raw);
        if (Number.isFinite(n)) {
          const v = min !== undefined && n < Number(min) ? Number(min) : n;
          last.current = v;
          onValueChange(v);
        }
      }}
      onFocus={(e) => e.currentTarget.select()}
      step={step}
      {...props}
    />
  );
}

/** "2026-12-16" → "16/12/2026". */
function isoATexto(v: string | undefined): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v ?? "");
  return m ? `${m[3]}/${m[2]}/${m[1]}` : "";
}

/** "16/12/2026", "16/12/26", "16-12-2026", "16122026" → "2026-12-16" (o null si no es una fecha válida). */
export function textoAISO(t: string, completarAnio = false): string | null {
  const s = t.trim();
  let d: number, m: number, y: number;
  let r = /^(\d{1,2})[/.\-\s](\d{1,2})[/.\-\s](\d{2}|\d{4})$/.exec(s);
  if (r) [d, m, y] = [Number(r[1]), Number(r[2]), Number(r[3])];
  else if ((r = /^(\d{2})(\d{2})(\d{4}|\d{2})$/.exec(s))) [d, m, y] = [Number(r[1]), Number(r[2]), Number(r[3])];
  else return null;
  if (y < 100) {
    // Año con dos dígitos: solo al salir del campo (mientras se tipea "20" todavía puede ser 2026).
    if (!completarAnio) return null;
    y += 2000;
  }
  if (y < 1900 || y > 2200 || m < 1 || m > 12 || d < 1) return null;
  const f = new Date(y, m - 1, d);
  if (f.getMonth() !== m - 1) return null;
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/** Mientras se tipean números, agrega las barras: "1612" → "16/12/". Al borrar, deja lo que hay. */
export function enmascararFecha(raw: string, previo: string): string {
  const t = raw.replace(/[.\-\s]/g, "/").replace(/[^\d/]/g, "");
  if (raw.length < previo.length) return t;
  let d = "";
  let m = "";
  let y = "";
  let campo = 0;
  for (const ch of t) {
    if (ch === "/") {
      if (campo < 2 && (campo === 0 ? d : m).length > 0) campo++;
      continue;
    }
    if (campo === 0) {
      d += ch;
      if (d.length === 2) campo = 1;
    } else if (campo === 1) {
      m += ch;
      if (m.length === 2) campo = 2;
    } else if (y.length < 4) y += ch;
  }
  return `${d}${campo >= 1 ? "/" : ""}${m}${campo >= 2 ? "/" : ""}${y}`;
}

type DateInputProps = Omit<React.InputHTMLAttributes<HTMLInputElement>, "value" | "onChange" | "type" | "min" | "max"> & {
  /** Fecha en formato "aaaa-mm-dd" (como un input date nativo); "" = vacía. */
  value: string;
  /** Igual que un input date: `e.target.value` es "aaaa-mm-dd" o "" si se borró. */
  onChange?: (e: { target: { value: string } }) => void;
  min?: string;
  max?: string;
};

/**
 * Campo de fecha que se puede tipear completo (día, mes y año: "16/12/2026" o "16/12/26") o elegir
 * en el calendario. Reemplaza al input date nativo, que en algunos navegadores no deja escribir el año.
 */
export const DateInput = React.forwardRef<HTMLInputElement, DateInputProps>(function DateInput({ value, onChange, className, min, max, disabled, onBlur, ...props }, ref) {
  const [texto, setTexto] = React.useState(isoATexto(value));
  const ultimo = React.useRef(value);
  const nativo = React.useRef<HTMLInputElement>(null);
  React.useEffect(() => {
    if (value !== ultimo.current) {
      ultimo.current = value;
      setTexto(isoATexto(value));
    }
  }, [value]);
  const emitir = (iso: string) => {
    if (iso === ultimo.current) return;
    ultimo.current = iso;
    onChange?.({ target: { value: iso } });
  };
  const fueraDeRango = (iso: string) => (min && iso < min) || (max && iso > max);
  return (
    <div className={cn("relative flex h-9 w-full items-center", className)}>
      <input
        ref={ref}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        placeholder="dd/mm/aaaa"
        disabled={disabled}
        aria-invalid={texto && !textoAISO(texto, true) ? true : props["aria-invalid"]}
        className={cn(controlBase, "h-full pr-8 tnum")}
        value={texto}
        onChange={(e) => {
          const t = enmascararFecha(e.target.value, texto);
          setTexto(t);
          if (!t.trim()) return emitir("");
          const iso = textoAISO(t);
          if (iso && !fueraDeRango(iso)) emitir(iso);
        }}
        onBlur={(e) => {
          const iso = textoAISO(texto, true);
          if (iso && !fueraDeRango(iso)) {
            emitir(iso);
            setTexto(isoATexto(iso));
          } else if (texto.trim()) setTexto(isoATexto(ultimo.current));
          onBlur?.(e);
        }}
        {...props}
      />
      <button
        type="button"
        tabIndex={-1}
        disabled={disabled}
        aria-label="Elegir en el calendario"
        className="absolute right-1 flex size-7 items-center justify-center rounded-control text-muted hover:bg-subtle hover:text-ink disabled:opacity-50"
        onClick={() => {
          const n = nativo.current;
          if (!n) return;
          try {
            n.showPicker();
          } catch {
            n.focus();
            n.click();
          }
        }}
      >
        <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <rect x="3" y="4" width="18" height="18" rx="2" />
          <path d="M16 2v4M8 2v4M3 10h18" />
        </svg>
      </button>
      <input
        ref={nativo}
        type="date"
        tabIndex={-1}
        aria-hidden
        className="pointer-events-none absolute bottom-0 right-0 h-0 w-0 opacity-0"
        value={value}
        min={min}
        max={max}
        onChange={(e) => {
          emitir(e.target.value);
          setTexto(isoATexto(e.target.value));
        }}
      />
    </div>
  );
});
