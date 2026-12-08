import { Suspense } from "react";
import type { Metadata } from "next";
import { VencimientosView } from "@/components/modulos/tesoreria/vencimientos-view";
import { RequierePermiso } from "@/components/shared/requiere-permiso";

export const metadata: Metadata = { title: "Calendario de vencimientos" };

export default function Page() {
  return (
    <RequierePermiso permiso="caja.ver">
      <Suspense>
        <VencimientosView />
      </Suspense>
    </RequierePermiso>
  );
}
