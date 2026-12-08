import { Suspense } from "react";
import type { Metadata } from "next";
import { ConciliacionView } from "@/components/modulos/tesoreria/conciliacion-view";
import { RequierePermiso } from "@/components/shared/requiere-permiso";

export const metadata: Metadata = { title: "Conciliación bancaria" };

export default function Page() {
  return (
    <RequierePermiso permiso="caja.ver">
      <Suspense>
        <ConciliacionView />
      </Suspense>
    </RequierePermiso>
  );
}
