import { Suspense } from "react";
import type { Metadata } from "next";
import { ListaPagosView } from "@/components/modulos/tesoreria/listas-view";
import { RequierePermiso } from "@/components/shared/requiere-permiso";

export const metadata: Metadata = { title: "Lista de pagos" };

export default function Page() {
  return (
    <RequierePermiso permiso="caja.ver">
      <Suspense>
        <ListaPagosView />
      </Suspense>
    </RequierePermiso>
  );
}
