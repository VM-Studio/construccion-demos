import { Suspense } from "react";
import type { Metadata } from "next";
import { TesoreriaView } from "@/components/modulos/tesoreria/tesoreria-view";
import { RequierePermiso } from "@/components/shared/requiere-permiso";

export const metadata: Metadata = { title: "Tesorería" };

export default function Page() {
  return (
    <RequierePermiso permiso="caja.ver">
      <Suspense>
        <TesoreriaView />
      </Suspense>
    </RequierePermiso>
  );
}
