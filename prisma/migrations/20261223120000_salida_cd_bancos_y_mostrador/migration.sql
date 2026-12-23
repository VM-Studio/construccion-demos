-- 23/12/2026 · Ajustes RNF: artículos que salen siempre de CD, bancos por sociedad y Consumidor final.

-- Depósito del que sale cada línea (si no es el de la venta) y "sale siempre de" en el artículo.
ALTER TABLE "ItemNP" ADD COLUMN "depositoId" TEXT;
ALTER TABLE "Producto" ADD COLUMN "depositoSalidaId" TEXT;

-- v_stock_posicion: el pendiente de entrega se cuenta en el depósito del que sale la línea.
CREATE OR REPLACE VIEW "v_stock_posicion" AS
WITH
fis AS (
  SELECT "productoId", "depositoId", "cantidadFisica" AS fisico FROM "StockDeposito"
),
picking AS NOT MATERIALIZED (
  SELECT ir."productoId", r."depositoId", ir."itemNPId", SUM(ir."cantidad") AS cantidad
  FROM "ItemRemito" ir JOIN "Remito" r ON r."id" = ir."remitoId"
  WHERE r."estado" = 'PICKING' AND r."tipo" IN ('VENTA', 'DESACOPIO')
  GROUP BY 1, 2, 3
),
res AS (
  SELECT "productoId", "depositoId", SUM("cantidad") AS reservado FROM picking GROUP BY 1, 2
),
pend AS (
  SELECT i."productoId", COALESCE(i."depositoId", n."depositoId") AS "depositoId",
         SUM(GREATEST(0, i."cantidad" - i."entregados" - COALESCE(i."devueltos", 0) - COALESCE(p."cantidad", 0))) AS pendiente
  FROM "ItemNP" i
  JOIN "NotaPedido" n ON n."id" = i."notaPedidoId"
  LEFT JOIN picking p ON p."itemNPId" = i."id"
  WHERE n."estado" IN ('PENDIENTE', 'ENTREGADA_PARCIAL')
  GROUP BY 1, 2
),
trans_oc AS (
  SELECT it."productoId", o."depositoDestinoId" AS "depositoId", SUM(GREATEST(0, it."cantidadPedida" - it."cantidadRecibida")) AS cantidad
  FROM "ItemOC" it JOIN "OrdenCompra" o ON o."id" = it."ordenCompraId"
  WHERE o."estado" IN ('CONFIRMADA', 'RECIBIDA_PARCIAL')
  GROUP BY 1, 2
),
pedido_acp AS (
  SELECT o."acopioProveedorId", it."productoId", SUM(it."cantidadPedida") AS pedido
  FROM "ItemOC" it JOIN "OrdenCompra" o ON o."id" = it."ordenCompraId"
  WHERE o."acopioProveedorId" IS NOT NULL AND o."estado" NOT IN ('BORRADOR', 'CANCELADA')
  GROUP BY 1, 2
),
trans_acp AS (
  SELECT ia."productoId", a."depositoDestinoId" AS "depositoId", SUM(GREATEST(0, ia."cantidadPactada" - COALESCE(pa."pedido", 0))) AS cantidad
  FROM "ItemAcopioProveedor" ia
  JOIN "AcopioProveedor" a ON a."id" = ia."acopioProveedorId"
  LEFT JOIN pedido_acp pa ON pa."acopioProveedorId" = a."id" AND pa."productoId" = ia."productoId"
  WHERE a."modalidad" = 'CANTIDAD' AND a."estado" <> 'CANCELADO'
  GROUP BY 1, 2
)
SELECT
  p."id" AS "productoId",
  d."id" AS "depositoId",
  COALESCE(f.fisico, 0) AS fisico,
  COALESCE(pe.pendiente, 0) AS pendiente_entrega,
  COALESCE(r.reservado, 0) AS reservado,
  COALESCE(f.fisico, 0) - COALESCE(pe.pendiente, 0) - COALESCE(r.reservado, 0) AS disponible,
  COALESCE(t1.cantidad, 0) + COALESCE(t2.cantidad, 0) AS en_transito
FROM "Producto" p
CROSS JOIN "Deposito" d
LEFT JOIN fis f ON f."productoId" = p."id" AND f."depositoId" = d."id"
LEFT JOIN pend pe ON pe."productoId" = p."id" AND pe."depositoId" = d."id"
LEFT JOIN res r ON r."productoId" = p."id" AND r."depositoId" = d."id"
LEFT JOIN trans_oc t1 ON t1."productoId" = p."id" AND t1."depositoId" = d."id"
LEFT JOIN trans_acp t2 ON t2."productoId" = p."id" AND t2."depositoId" = d."id";

-- Datos: solo en una base que ya está en uso (una nueva los toma del seed). No borra ni pisa nada:
-- crea lo que falta y completa titulares vacíos.
DO $$
DECLARE
  ahora TIMESTAMP(3) := CURRENT_TIMESTAMP;
  v_dep TEXT;
  v_suc TEXT;
  v_rnf TEXT;
  v_cay TEXT;
  v_rs TEXT;
  v_banco TEXT;
  v_orden INT;
  v_pv TEXT;
  v_pvr TEXT;
  v_lista TEXT;
  v_num INT;
  b RECORD;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "Sucursal") THEN
    RETURN;
  END IF;

  -- 1. Sucursal CD (centro de distribución) con su depósito.
  SELECT s."id", s."depositoId" INTO v_suc, v_dep FROM "Sucursal" s
   WHERE s."nombre" ~* '^\s*c\.?\s?d\.?\s*$' OR s."nombre" ~* 'centro de distribuci' ORDER BY s."creadoEn" LIMIT 1;
  IF v_suc IS NULL THEN
    SELECT d."id", d."sucursalId" INTO v_dep, v_suc FROM "Deposito" d
     WHERE d."nombre" ~* '^\s*(dep[oó]sito\s+)?c\.?\s?d\.?\s*$' OR d."nombre" ~* 'centro de distribuci' ORDER BY d."creadoEn" LIMIT 1;
  END IF;
  IF v_dep IS NULL THEN
    v_suc := 'suc_cd';
    v_dep := 'dep_cd';
    SELECT LPAD((COALESCE(MAX("puntoVenta"::INT), 0) + 1)::TEXT, 4, '0') INTO v_pv FROM "Sucursal" WHERE "puntoVenta" ~ '^\d+$';
    SELECT LPAD((COALESCE(MAX("puntoVentaRemito"::INT), 0) + 1)::TEXT, 5, '0') INTO v_pvr FROM "Sucursal" WHERE "puntoVentaRemito" ~ '^\d+$';
    INSERT INTO "Sucursal" ("id", "nombre", "direccion", "telefono", "depositoId", "puntoVenta", "puntoVentaRemito", "actualizadoEn")
      VALUES (v_suc, 'CD', '', '', v_dep, v_pv, v_pvr, ahora);
    INSERT INTO "Deposito" ("id", "nombre", "sucursalId", "direccion", "actualizadoEn") VALUES (v_dep, 'Depósito CD', v_suc, '', ahora);
    INSERT INTO "PosicionCarga" ("id", "depositoId", "nombre", "orden", "actualizadoEn") VALUES
      ('pos_cd_1', v_dep, 'Playa 1', 0, ahora), ('pos_cd_2', v_dep, 'Playa 2', 1, ahora), ('pos_cd_3', v_dep, 'Acopio a granel', 2, ahora), ('pos_cd_4', v_dep, 'Carga', 3, ahora);
  END IF;

  -- 2. Arena, piedra, tosca, cascote y ladrillos salen siempre de CD (se cambia en la ficha del artículo).
  UPDATE "Producto" p SET "depositoSalidaId" = v_dep, "actualizadoEn" = ahora
   WHERE p."depositoSalidaId" IS NULL
     AND p."nombre" ~* '\m(arenas?|piedras?|toscas?|cascotes?|ladrillos?)\M'
     AND p."nombre" !~* '(\mpara\M|\mp/|\ms[ií]mil\M|\mtipo\M).*(arena|piedra|tosca|cascote|ladrillo)'
     AND NOT EXISTS (SELECT 1 FROM "UnidadNegocio" u WHERE u."id" = p."unidadNegocioId" AND u."nombre" ~* 'ferreter');

  -- 3. Sociedades y bancos.
  SELECT "id" INTO v_rnf FROM "RazonSocial" WHERE "nombre" ~* '\mr\.?n\.?f\M|aceros' ORDER BY "activa" DESC, "orden" LIMIT 1;
  IF v_rnf IS NULL THEN
    v_rnf := 'rs_rnf';
    INSERT INTO "RazonSocial" ("id", "nombre", "activa", "orden", "actualizadoEn") VALUES (v_rnf, 'Aceros RNF', true, (SELECT COALESCE(MAX("orden"), -1) + 1 FROM "RazonSocial"), ahora);
  END IF;
  SELECT "id" INTO v_cay FROM "RazonSocial" WHERE "nombre" ~* 'cayetano' ORDER BY "activa" DESC, "orden" LIMIT 1;
  IF v_cay IS NULL THEN
    v_cay := 'rs_cayetano192';
    INSERT INTO "RazonSocial" ("id", "nombre", "activa", "orden", "actualizadoEn") VALUES (v_cay, 'Cayetano 192 SA', true, (SELECT COALESCE(MAX("orden"), -1) + 1 FROM "RazonSocial"), ahora);
  END IF;
  FOR b IN SELECT * FROM (VALUES
      (1, 'RNF', 'bco_rnf_galicia', 'Galicia', 'galicia'),
      (2, 'RNF', 'bco_rnf_nacion', 'Nación', 'naci[oó]n'),
      (3, 'RNF', 'bco_rnf_provincia', 'Provincia', 'provincia'),
      (4, 'RNF', 'bco_rnf_macro', 'Macro', 'macro'),
      (5, 'RNF', 'bco_rnf_bbva', 'BBVA', 'bbva|franc[eé]s'),
      (6, 'RNF', 'bco_rnf_supervielle', 'Supervielle', 'supervielle'),
      (7, 'CAY', 'bco_cay_provincia', 'Provincia Cayetano', 'provincia'),
      (8, 'CAY', 'bco_cay_credicoop', 'Credicoop Cayetano', 'credicoop'),
      (9, 'CAY', 'bco_cay_bbva', 'BBVA Cayetano', 'bbva|franc[eé]s')
    ) AS t(n, sociedad, bid, nombre, patron) ORDER BY n
  LOOP
    v_rs := CASE b.sociedad WHEN 'RNF' THEN v_rnf ELSE v_cay END;
    CONTINUE WHEN EXISTS (SELECT 1 FROM "Banco" x WHERE x."nombre" ~* b.patron AND x."razonSocialId" = v_rs);
    -- Ya estaba cargado sin titular: se completa (si el nombre dice la otra sociedad, no es este).
    v_banco := NULL;
    SELECT x."id" INTO v_banco FROM "Banco" x
     WHERE x."nombre" ~* b.patron AND x."razonSocialId" IS NULL
       AND CASE b.sociedad WHEN 'RNF' THEN x."nombre" !~* 'cayetano' ELSE x."nombre" !~* '\mrnf\M' END
     ORDER BY x."activo" DESC, x."orden" LIMIT 1;
    IF v_banco IS NOT NULL THEN
      UPDATE "Banco" SET "razonSocialId" = v_rs, "actualizadoEn" = ahora WHERE "id" = v_banco;
    ELSE
      SELECT COALESCE(MAX("orden"), -1) + 1 INTO v_orden FROM "Banco";
      INSERT INTO "Banco" ("id", "nombre", "saldoInicial", "razonSocialId", "activo", "orden", "actualizadoEn")
        VALUES (b.bid, CASE WHEN EXISTS (SELECT 1 FROM "Banco" x WHERE LOWER(x."nombre") = LOWER(b.nombre)) THEN b.nombre || ' RNF' ELSE b.nombre END, 0, v_rs, true, v_orden, ahora);
    END IF;
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM "Banco" WHERE "nombre" ~* 'mercado\s*pago') THEN
    INSERT INTO "Banco" ("id", "nombre", "saldoInicial", "activo", "orden", "actualizadoEn")
      VALUES ('bco_mercadopago', 'Mercado Pago', 0, true, (SELECT COALESCE(MAX("orden"), -1) + 1 FROM "Banco"), ahora);
  END IF;

  -- 4. Cliente genérico de mostrador, el que ven todos los vendedores.
  IF NOT EXISTS (SELECT 1 FROM "Cliente" WHERE "activo" AND "razonSocial" ~* '^\s*(consumidor(es)?\s+final(es)?|c\.?\s?f\.?)\s*$') THEN
    SELECT "id" INTO v_lista FROM "ListaPrecios" WHERE "activa" AND "clienteId" IS NULL ORDER BY ("id" = 'lst_pub') DESC, "creadoEn" LIMIT 1;
    SELECT COALESCE(MAX(REGEXP_REPLACE("codigo", '\D', '', 'g')::NUMERIC), 0)::INT + 1 INTO v_num FROM "Cliente" WHERE "codigo" ~ '^C\d{1,8}$';
    IF v_lista IS NOT NULL THEN
      INSERT INTO "Cliente" ("id", "codigo", "razonSocial", "tipo", "cuit", "condicionIVA", "circuitoHabitual", "email", "telefono", "direccion", "localidad", "listaPreciosId", "condicionPago", "limiteCredito", "sucursalPreferidaId", "actualizadoEn")
        VALUES ('cli_consumidor_final', 'C' || LPAD(v_num::TEXT, 4, '0'), 'CONSUMIDOR FINAL', 'CONSUMIDOR_FINAL', '', 'CF', 1, '', '', '', '', v_lista, 'CONTADO', 0, (SELECT "id" FROM "Sucursal" ORDER BY ("id" = 'suc_central') DESC, "creadoEn" LIMIT 1), ahora);
    END IF;
  END IF;

  -- Avisa a los navegadores abiertos que vuelvan a pedir estas colecciones.
  INSERT INTO "Cambio" ("tipos", "entidadIds", "resumen") VALUES (ARRAY['Sucursal', 'Deposito', 'Producto', 'RazonSocial', 'Banco', 'Cliente'], ARRAY[]::TEXT[], 'actualizó sucursales y bancos');
END $$;
