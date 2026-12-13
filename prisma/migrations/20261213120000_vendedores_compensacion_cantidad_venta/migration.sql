-- Vendedores, compensación de cuentas corrientes cliente/proveedor y cantidad vendida en la unidad de venta (13/12/2026).
-- Solo agrega columnas opcionales (o con valor por defecto) y un valor de enum: no cambia ni borra datos existentes.

-- AlterEnum
ALTER TYPE "MedioPago" ADD VALUE IF NOT EXISTS 'COMPENSACION';

-- AlterTable
ALTER TABLE "Usuario" ADD COLUMN "esVendedor" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "Cliente" ADD COLUMN "proveedorId" TEXT;

-- AlterTable
ALTER TABLE "ItemCotizacion" ADD COLUMN "cantidadVenta" DECIMAL(14,3);

-- AlterTable
ALTER TABLE "ItemNP" ADD COLUMN "cantidadVenta" DECIMAL(14,3);

-- AlterTable
ALTER TABLE "ItemComprobante" ADD COLUMN "cantidadVenta" DECIMAL(14,3);
