import { Suspense } from "react";
import type { Metadata } from "next";
import { FacturaProveedorEditor } from "@/components/modulos/compras/factura-proveedor";
import { RequierePermiso } from "@/components/shared/requiere-permiso";

export const metadata: Metadata = { title: "Cargar factura de proveedor" };

export default function Page() {
  return (
    <RequierePermiso permiso="compras.recibir">
      <Suspense>
        <FacturaProveedorEditor />
      </Suspense>
    </RequierePermiso>
  );
}
