-- Multiempresa (razones sociales), bancos, tesorería, conciliación y caja en dólares (reunión 07/12/2026).
-- Solo agrega tablas nuevas y columnas opcionales: no cambia ni borra datos existentes.
-- AlterTable
ALTER TABLE "Acopio" ADD COLUMN     "razonSocialId" TEXT;

-- AlterTable
ALTER TABLE "NotaPedido" ADD COLUMN     "razonSocialId" TEXT;

-- AlterTable
ALTER TABLE "OrdenCompra" ADD COLUMN     "razonSocialId" TEXT;

-- AlterTable
ALTER TABLE "AcopioProveedor" ADD COLUMN     "razonSocialId" TEXT;

-- AlterTable
ALTER TABLE "Comprobante" ADD COLUMN     "razonSocialId" TEXT;

-- AlterTable
ALTER TABLE "Recibo" ADD COLUMN     "razonSocialId" TEXT;

-- AlterTable
ALTER TABLE "MedioRecibo" ADD COLUMN     "bancoId" TEXT,
ADD COLUMN     "razonSocialId" TEXT;

-- AlterTable
ALTER TABLE "OrdenPago" ADD COLUMN     "razonSocialId" TEXT;

-- AlterTable
ALTER TABLE "MedioOrdenPago" ADD COLUMN     "bancoId" TEXT,
ADD COLUMN     "razonSocialId" TEXT;

-- AlterTable
ALTER TABLE "Caja" ADD COLUMN     "moneda" "Moneda";

-- AlterTable
ALTER TABLE "MovimientoCaja" ADD COLUMN     "tipoCambio" DECIMAL(14,4);

-- CreateTable
CREATE TABLE "RazonSocial" (
    "id" TEXT NOT NULL,
    "nombre" TEXT NOT NULL,
    "cuit" TEXT,
    "condicionIVA" "CondicionIVA",
    "direccion" TEXT,
    "activa" BOOLEAN NOT NULL DEFAULT true,
    "orden" INTEGER NOT NULL DEFAULT 0,
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actualizadoEn" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RazonSocial_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Banco" (
    "id" TEXT NOT NULL,
    "nombre" TEXT NOT NULL,
    "descripcion" TEXT,
    "saldoInicial" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "saldoInicialFecha" TIMESTAMP(3),
    "activo" BOOLEAN NOT NULL DEFAULT true,
    "orden" INTEGER NOT NULL DEFAULT 0,
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actualizadoEn" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Banco_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MovimientoBanco" (
    "id" TEXT NOT NULL,
    "bancoId" TEXT NOT NULL,
    "razonSocialId" TEXT,
    "fecha" TIMESTAMP(3) NOT NULL,
    "tipo" TEXT NOT NULL,
    "signo" INTEGER NOT NULL,
    "importe" DECIMAL(14,2) NOT NULL,
    "concepto" TEXT NOT NULL,
    "categoria" TEXT,
    "referenciaTipo" TEXT,
    "referenciaId" TEXT,
    "grupoId" TEXT,
    "cajaId" TEXT,
    "usuarioId" TEXT NOT NULL,
    "anulado" BOOLEAN NOT NULL DEFAULT false,
    "motivoAnulacion" TEXT,
    "observaciones" TEXT,
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actualizadoEn" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MovimientoBanco_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ConciliacionBancaria" (
    "id" TEXT NOT NULL,
    "bancoId" TEXT NOT NULL,
    "desde" TIMESTAMP(3) NOT NULL,
    "hasta" TIMESTAMP(3) NOT NULL,
    "archivoNombre" TEXT NOT NULL,
    "lineas" JSONB NOT NULL,
    "sinExtracto" JSONB NOT NULL,
    "totalExtracto" DECIMAL(14,2) NOT NULL,
    "totalSistema" DECIMAL(14,2) NOT NULL,
    "usuarioId" TEXT NOT NULL,
    "fecha" TIMESTAMP(3) NOT NULL,
    "observaciones" TEXT,
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actualizadoEn" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ConciliacionBancaria_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "MovimientoBanco_bancoId_idx" ON "MovimientoBanco"("bancoId");

-- CreateIndex
CREATE INDEX "MovimientoBanco_fecha_idx" ON "MovimientoBanco"("fecha");

-- CreateIndex
CREATE INDEX "ConciliacionBancaria_bancoId_idx" ON "ConciliacionBancaria"("bancoId");

