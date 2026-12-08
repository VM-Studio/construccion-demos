import { Suspense } from "react";
import type { Metadata } from "next";
import { FondosView } from "@/components/modulos/tesoreria/fondos-view";
import { RequierePermiso } from "@/components/shared/requiere-permiso";

export const metadata: Metadata = { title: "Movimientos de fondos" };

export default function Page() {
  return (
    <RequierePermiso permiso="caja.ver">
      <Suspense>
        <FondosView />
      </Suspense>
    </RequierePermiso>
  );
}
