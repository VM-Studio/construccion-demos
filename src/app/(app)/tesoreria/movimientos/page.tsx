import { Suspense } from "react";
import type { Metadata } from "next";
import { MovimientosBancoView } from "@/components/modulos/tesoreria/tesoreria-view";
import { RequierePermiso } from "@/components/shared/requiere-permiso";

export const metadata: Metadata = { title: "Movimientos de bancos" };

export default function Page() {
  return (
    <RequierePermiso permiso="caja.ver">
      <Suspense>
        <MovimientosBancoView />
      </Suspense>
    </RequierePermiso>
  );
}
