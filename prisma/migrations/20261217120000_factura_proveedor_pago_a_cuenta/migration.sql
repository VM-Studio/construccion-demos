-- Plazo de pago pactado con el proveedor (ej. 50 días).
ALTER TABLE "Proveedor" ADD COLUMN "plazoPagoDias" INTEGER;

-- Factura de proveedor: flete/otros conceptos gravados y percepciones (IIBB Bs. As., CABA, IVA…).
ALTER TABLE "Comprobante" ADD COLUMN "otrosConceptos" DECIMAL(14,2);
ALTER TABLE "Comprobante" ADD COLUMN "percepciones" JSONB;

-- Pago a cuenta al proveedor: lo no imputado queda a favor.
ALTER TABLE "OrdenPago" ADD COLUMN "saldoAFavor" DECIMAL(14,2);
