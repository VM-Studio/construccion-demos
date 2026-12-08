-- Materiales sueltos y calculadora de unidades (reunión 07/12/2026). Solo agrega: valores de enum y
-- columnas opcionales; no cambia ni borra datos existentes.
ALTER TYPE "TipoMovimientoStock" ADD VALUE 'FRACCIONAMIENTO_SALIDA';
ALTER TYPE "TipoMovimientoStock" ADD VALUE 'FRACCIONAMIENTO_ENTRADA';

ALTER TABLE "Producto" ADD COLUMN "conversiones" JSONB,
ADD COLUMN "presentacionCantidad" DECIMAL(14,4),
ADD COLUMN "presentacionDeId" TEXT,
ADD COLUMN "presentacionUnidad" "Unidad";
