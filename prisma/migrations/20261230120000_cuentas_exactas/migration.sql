-- Cuentas exactas: el acopio guarda lo cargado en su unidad (65 barras, no 0,173 tn) y los precios
-- por unidad base llevan 6 decimales (un precio por m³ o por barra vuelve igual, sin centavos de diferencia).
ALTER TABLE "ItemAcopio" ADD COLUMN "unidadVenta" "Unidad", ADD COLUMN "cantidadVenta" DECIMAL(14,3);
ALTER TABLE "ItemAcopio" ALTER COLUMN "precio" SET DATA TYPE DECIMAL(18,6);
ALTER TABLE "PrecioCongelado" ALTER COLUMN "precio" SET DATA TYPE DECIMAL(18,6);
ALTER TABLE "PrecioProducto" ALTER COLUMN "precio" SET DATA TYPE DECIMAL(18,6);
ALTER TABLE "ItemCotizacion" ALTER COLUMN "precioUnitario" SET DATA TYPE DECIMAL(18,6);
ALTER TABLE "ItemNP" ALTER COLUMN "precioUnitario" SET DATA TYPE DECIMAL(18,6);
ALTER TABLE "ItemDP" ALTER COLUMN "precioUnitario" SET DATA TYPE DECIMAL(18,6);
ALTER TABLE "ItemComprobante" ALTER COLUMN "precioUnitario" SET DATA TYPE DECIMAL(18,6);
-- Compras: lo mismo para órdenes de compra y recepciones.
ALTER TABLE "ItemOC" ADD COLUMN "unidadVenta" "Unidad", ADD COLUMN "cantidadVenta" DECIMAL(14,3);
ALTER TABLE "ItemOC" ALTER COLUMN "costoUnitario" SET DATA TYPE DECIMAL(18,6);
ALTER TABLE "ItemRecepcion" ALTER COLUMN "costoUnitario" SET DATA TYPE DECIMAL(18,6);
