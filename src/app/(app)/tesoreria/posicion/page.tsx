import { Suspense } from "react";
import type { Metadata } from "next";
import { PosicionView } from "@/components/modulos/tesoreria/posicion-view";
import { RequierePermiso } from "@/components/shared/requiere-permiso";

export const metadata: Metadata = { title: "Posición financiera" };

export default function Page() {
  return (
    <RequierePermiso permiso="caja.ver">
      <Suspense>
        <PosicionView />
      </Suspense>
    </RequierePermiso>
  );
}
