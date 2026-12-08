-- Préstamos, calendario de vencimientos, titular de cada banco y cheques rechazados (08/12/2026).
-- Solo agrega tablas nuevas y columnas opcionales: no cambia ni borra datos existentes.
-- AlterTable
ALTER TABLE "Cheque" ADD COLUMN     "fechaRechazo" TIMESTAMP(3),
ADD COLUMN     "notaDebitoId" TEXT;

-- AlterTable
ALTER TABLE "Banco" ADD COLUMN     "razonSocialId" TEXT;

-- CreateTable
CREATE TABLE "Prestamo" (
    "id" TEXT NOT NULL,
    "bancoId" TEXT NOT NULL,
    "razonSocialId" TEXT,
    "descripcion" TEXT NOT NULL,
    "capital" DECIMAL(14,2) NOT NULL,
    "tasaNominalAnual" DECIMAL(8,4) NOT NULL DEFAULT 0,
    "sistema" TEXT NOT NULL,
    "cantidadCuotas" INTEGER NOT NULL,
    "fechaOtorgamiento" TIMESTAMP(3) NOT NULL,
    "fechaPrimeraCuota" TIMESTAMP(3) NOT NULL,
    "cuotas" JSONB NOT NULL,
    "acreditacionId" TEXT,
    "canceladoEn" TIMESTAMP(3),
    "anulado" BOOLEAN NOT NULL DEFAULT false,
    "motivoAnulacion" TEXT,
    "observaciones" TEXT,
    "usuarioId" TEXT NOT NULL,
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actualizadoEn" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Prestamo_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Vencimiento" (
    "id" TEXT NOT NULL,
    "fecha" TIMESTAMP(3) NOT NULL,
    "concepto" TEXT NOT NULL,
    "categoria" TEXT NOT NULL,
    "importe" DECIMAL(14,2) NOT NULL,
    "medio" TEXT NOT NULL,
    "bancoId" TEXT,
    "cajaId" TEXT,
    "razonSocialId" TEXT,
    "proveedorId" TEXT,
    "numeroCheque" TEXT,
    "serieId" TEXT,
    "estado" TEXT NOT NULL,
    "pagadoEn" TIMESTAMP(3),
    "importePagado" DECIMAL(14,2),
    "movimientoBancoId" TEXT,
    "movimientoCajaId" TEXT,
    "observaciones" TEXT,
    "usuarioId" TEXT NOT NULL,
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actualizadoEn" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Vencimiento_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Prestamo_bancoId_idx" ON "Prestamo"("bancoId");

-- CreateIndex
CREATE INDEX "Vencimiento_fecha_idx" ON "Vencimiento"("fecha");

-- CreateIndex
CREATE INDEX "Vencimiento_estado_idx" ON "Vencimiento"("estado");

