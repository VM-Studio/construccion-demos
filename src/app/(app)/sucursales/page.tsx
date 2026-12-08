import { Suspense } from "react";
import type { Metadata } from "next";
import { SucursalesView } from "@/components/modulos/sucursales/sucursales-view";
import { RequierePermiso } from "@/components/shared/requiere-permiso";

export const metadata: Metadata = { title: "Sucursales" };

export default function Page() {
  return (
    <RequierePermiso permiso="stock.ver">
      <Suspense>
        <SucursalesView />
      </Suspense>
    </RequierePermiso>
  );
}
