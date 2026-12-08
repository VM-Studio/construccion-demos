import { Suspense } from "react";
import type { Metadata } from "next";
import { PrestamosView } from "@/components/modulos/tesoreria/prestamos-view";
import { RequierePermiso } from "@/components/shared/requiere-permiso";

export const metadata: Metadata = { title: "Préstamos" };

export default function Page() {
  return (
    <RequierePermiso permiso="caja.ver">
      <Suspense>
        <PrestamosView />
      </Suspense>
    </RequierePermiso>
  );
}
