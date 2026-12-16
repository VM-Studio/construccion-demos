-- Comentario por línea en notas de pedido y comprobantes (ej. "Precinto 5514").
ALTER TABLE "ItemNP" ADD COLUMN "observacion" TEXT;
ALTER TABLE "ItemComprobante" ADD COLUMN "observacion" TEXT;

-- Artículos que acopia el cliente (ej. 200 bolsas de cemento).
CREATE TABLE "ItemAcopio" (
    "id" TEXT NOT NULL,
    "acopioId" TEXT NOT NULL,
    "orden" INTEGER NOT NULL,
    "productoId" TEXT NOT NULL,
    "cantidad" DECIMAL(14,3) NOT NULL,
    "precio" DECIMAL(14,2) NOT NULL,

    CONSTRAINT "ItemAcopio_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ItemAcopio_acopioId_idx" ON "ItemAcopio"("acopioId");

ALTER TABLE "ItemAcopio" ADD CONSTRAINT "ItemAcopio_acopioId_fkey" FOREIGN KEY ("acopioId") REFERENCES "Acopio"("id") ON DELETE CASCADE ON UPDATE CASCADE;
