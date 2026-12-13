import { Suspense } from "react";
import type { Metadata } from "next";
import { VendedoresView } from "@/components/modulos/ventas/vendedores-view";
import { RequierePermiso } from "@/components/shared/requiere-permiso";

export const metadata: Metadata = { title: "Vendedores" };

export default function Page() {
  return (
    <RequierePermiso permiso="clientes.ver">
      <Suspense>
        <VendedoresView />
      </Suspense>
    </RequierePermiso>
  );
}
