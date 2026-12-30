/**
 * Modelo de dominio de Aceros RNF.
 * Espejo del futuro schema de Prisma: cada entidad con id, timestamps ISO y
 * relaciones por id.
 */

// ───────────────────────── Enums ─────────────────────────

export type Rol = "DUENO" | "ADMINISTRACION" | "VENTAS" | "DEPOSITO";

export type Unidad = "UN" | "BOLSA" | "M3" | "M2" | "ML" | "KG" | "LT" | "PALLET" | "CAJA" | "ROLLO" | "PLACA" | "TN";

/** Circuito del documento: 1 = fiscal (AC1), 2 = interno (AC2). */
export type Circuito = 1 | 2;

export type CodigoUnidadNegocio = "FER" | "COR";

/** Códigos de documento, iguales a los del sistema actual de la empresa. */
export type CodigoDoc =
  | "AC" // acopio
  | "NP" // nota de pedido
  | "DP" // devolución de nota de pedido
  | "ACD" // ajuste / traspaso de saldo de acopio
  | "RM" // remito
  | "RD" // remito de devolución
  | "F" // factura
  | "NC" // nota de crédito
  | "ND" // nota de débito
  | "RC" // recibo
  | "OC" // orden de compra
  | "OP" // orden de pago
  | "ACP" // acopio con proveedor
  | "COT" // cotización
  | "RCP" // recepción de mercadería
  | "TRF" // transferencia
  | "AJU" // ajuste de stock
  | "DES" // despacho
  | "SI"; // saldo inicial de cuenta corriente

export type EstadoOC = "BORRADOR" | "ENVIADA" | "CONFIRMADA" | "RECIBIDA_PARCIAL" | "RECIBIDA" | "CANCELADA";
/** BORRADOR (en armado) → PENDIENTE (creada, esperando respuesta) → ACEPTADA (es venta) | RECHAZADA (anulada). ENVIADA/VENCIDA: datos anteriores. */
export type EstadoCotizacion = "BORRADOR" | "PENDIENTE" | "ENVIADA" | "ACEPTADA" | "RECHAZADA" | "VENCIDA";
export type EstadoNP = "BORRADOR" | "PENDIENTE" | "ENTREGADA_PARCIAL" | "ENTREGADA" | "ANULADA";
export type EstadoAcopio = "VIGENTE" | "VENCIDO" | "AGOTADO" | "CANCELADO";
export type EstadoRemito = "INICIAL" | "PICKING" | "HECHO" | "ANULADO";
export type TipoRemito = "VENTA" | "DESACOPIO" | "DEVOLUCION" | "TRANSFERENCIA";
export type EstadoDespacho = "ESPERA" | "PREPARACION" | "FINALIZADO" | "EN_VIAJE" | "ENTREGADO" | "CANCELADO";

export type TipoMovimientoStock =
  | "INGRESO_COMPRA"
  | "EGRESO_VENTA"
  | "EGRESO_ACOPIO"
  | "TRANSFERENCIA_SALIDA"
  | "TRANSFERENCIA_ENTRADA"
  | "AJUSTE_POSITIVO"
  | "AJUSTE_NEGATIVO"
  | "DEVOLUCION_CLIENTE"
  | "DEVOLUCION_PROVEEDOR"
  /** Armado de bolsones / bolsitas desde el material a granel (y su desarme). */
  | "FRACCIONAMIENTO_SALIDA"
  | "FRACCIONAMIENTO_ENTRADA";

/** FACTURA (F1 con letra A/B, o F2 interno), nota de crédito/débito, saldo a favor de un recibo y saldo inicial (migración, sin ítems). */
export type TipoComprobante = "FACTURA" | "NOTA_CREDITO" | "NOTA_DEBITO" | "SALDO_A_FAVOR" | "SALDO_INICIAL";
export type LetraComprobante = "A" | "B";

/** Código de un tipo de cliente de la lista editable (`Configuracion.tiposCliente`). */
export type TipoCliente = string;
export type TipoProveedor = "FABRICANTE" | "DISTRIBUIDOR" | "TRANSPORTISTA" | "SERVICIOS";
export type CondicionPago = "CONTADO" | "CTA_CTE_15" | "CTA_CTE_30" | "CTA_CTE_60" | "ANTICIPO";
/** COMISION: lo que retiene Mercado Libre / Mercado Pago (cancela deuda sin entrar plata). */
/** COMPENSACION: se cancela contra la otra cuenta corriente de la misma persona (cliente y proveedor): no mueve plata. */
export type MedioPago = "EFECTIVO" | "TRANSFERENCIA" | "CHEQUE" | "ECHEQ" | "TARJETA" | "MERCADOPAGO" | "COMISION" | "COMPENSACION";
export type CondicionIVA = "RI" | "MONOTRIBUTO" | "EXENTO" | "CF";

export type FormaPagoAcopio = "ANTICIPO" | "CUENTA_CORRIENTE";
export type Moneda = "ARS" | "USD";
/** Snapshot del dólar en documentos en USD. */
export interface ConTipoCambio {
  moneda?: Moneda;
  tipoCambioAplicado?: number;
  tipoCambioFecha?: string;
}
export type FormaPagoVenta = "CONTADO" | "CUENTA_CORRIENTE" | "ACOPIO";
export type OrigenVenta = "NUEVA" | "ACOPIO";
export type ModalidadEntrega = "ENVIO" | "RETIRA";

export type EstadoTransferencia = "PENDIENTE" | "EN_TRANSITO" | "RECIBIDA" | "CANCELADA";
export type EstadoComprobante = "PENDIENTE" | "PARCIAL" | "PAGADO" | "ANULADO";
export type EstadoHojaRuta = "PLANIFICADA" | "EN_CURSO" | "CERRADA";
export type EstadoCheque = "EN_CARTERA" | "DEPOSITADO" | "ENTREGADO" | "RECHAZADO";
export type ReferenciaTipo = "OC" | "REMITO" | "TRANSFERENCIA" | "AJUSTE";
export type MotivoAjuste = string;
export type DiferenciaRecepcion = "OK" | "FALTANTE" | "ROTURA" | "EXTRA";
export type CategoriaAdjunto = "REMITO_FIRMADO" | "FACTURA_PROVEEDOR" | "OTRO";
export type EntidadAdjunto =
  | "REMITO"
  | "ACOPIO"
  | "ACOPIO_PROVEEDOR"
  | "NOTA_PEDIDO"
  | "ORDEN_COMPRA"
  | "RECEPCION"
  | "CLIENTE"
  | "PROVEEDOR"
  | "COMPROBANTE";

// ───────────────────────── Base ─────────────────────────

export interface Entidad {
  id: string;
  creadoEn: string;
  actualizadoEn: string;
}

// ───────────────────────── Organización ─────────────────────────

export interface Sucursal extends Entidad {
  nombre: string;
  direccion: string;
  telefono: string;
  depositoId: string;
  /** Punto de venta para documentos comerciales, ej. "0001". */
  puntoVenta: string;
  /** Punto de venta de remitos, ej. "00016". */
  puntoVentaRemito: string;
}

export interface Deposito extends Entidad {
  nombre: string;
  sucursalId: string;
  direccion: string;
  /** Posiciones / zonas de carga, ej. "Playa 1", "Galpón 2". */
  posiciones: string[];
}

export interface Usuario extends Entidad {
  nombre: string;
  apellido?: string;
  email: string;
  rol: Rol;
  sucursalId?: string;
  activo: boolean;
  avatarIniciales: string;
  /** Solo lectura (lo maneja la autenticación): debe cambiar la contraseña temporal. */
  debeCambiarPassword?: boolean;
  ultimoAcceso?: string;
  /** Vendedor aunque no tenga rol Ventas (los de rol Ventas siempre lo son). Ver `esVendedor` en domain/vendedores. */
  esVendedor?: boolean;
}

export interface UnidadNegocio extends Entidad {
  nombre: string;
  codigo: CodigoUnidadNegocio;
  orden: number;
}

// ───────────────────────── Catálogo ─────────────────────────

export interface Rubro extends Entidad {
  nombre: string;
  orden: number;
  prefijo: string;
  unidadNegocioId: string;
}

export interface Proveedor extends Entidad {
  codigo: string;
  razonSocial: string;
  tipo: TipoProveedor;
  cuit: string;
  condicionIVA: CondicionIVA;
  circuitoHabitual: Circuito;
  email: string;
  telefono: string;
  direccion: string;
  localidad?: string;
  provincia?: string;
  codigoPostal?: string;
  contacto: string;
  plazoEntregaDias: number;
  condicionPago: CondicionPago;
  /** Plazo de pago pactado en días cuando no es 15/30/60 (ej. 50): manda sobre la condición. */
  plazoPagoDias?: number;
  unidadNegocioIds: string[];
  activo: boolean;
  notas?: string;
}

export interface Producto extends Entidad {
  codigo: string;
  nombre: string;
  descripcion?: string;
  rubroId: string;
  unidadNegocioId: string;
  marca?: string;
  unidad: Unidad;
  unidadesPorPallet?: number;
  proveedorHabitualId?: string;
  costoUltimo: number;
  costoPromedio: number;
  fechaUltimoCosto: string;
  stockMinimo: number;
  activo: boolean;
  codigoBarras?: string;
  pesoKg?: number;
  /** Moneda del costo: en USD el costo en pesos sale del tipo de cambio vigente. */
  monedaCosto?: Moneda;
  costoUSD?: number;
  /** Unidad alternativa (ej. hierro: stock en barras, también se ingresa y vende por TN). */
  unidadAlternativa?: Unidad;
  /** 1 unidad alternativa = `factorAlternativa` unidades base (ej. 1 TN = 375 barras del 6). */
  factorAlternativa?: number;
  /** Otras unidades de compra o venta: 1 `unidad` = `equivale` unidades base (ej. arena en m³: 1 TN = 0,714). */
  conversiones?: ConversionUnidad[];
  /** Presentación armada desde un material a granel (bolsón de arena → arena). */
  presentacionDeId?: string;
  /** Lo que contiene una presentación, en `presentacionUnidad` (ej. 900 KG, 1 M3). */
  presentacionCantidad?: number;
  presentacionUnidad?: Unidad;
  /** "Sale siempre de": depósito del que se entrega este artículo, sea cual sea la sucursal que vende (ej. arena → CD). */
  depositoSalidaId?: string;
}

export interface ConversionUnidad {
  unidad: Unidad;
  /** Cuántas unidades base son 1 `unidad`. */
  equivale: number;
}

export interface ReglaRubro {
  rubroId: string;
  markupPct: number;
}

export interface ListaPrecios extends Entidad {
  nombre: string;
  descripcion: string;
  markupPorDefecto: number;
  activa: boolean;
  /** Lista especial de un cliente. Sin `clienteId` es una lista general. */
  clienteId?: string;
  /** Lista especial: parte de esta lista general… */
  listaBaseId?: string;
  /** …con este % (negativo = descuento). */
  ajustePct?: number;
  /** …o con markup sobre costo por rubro (ej. hierro al 12 %). Los precios cargados a mano mandan. */
  reglasRubro?: ReglaRubro[];
}

export interface PrecioProducto extends Entidad {
  productoId: string;
  listaPreciosId: string;
  precio: number;
}

// ───────────────────────── Stock ─────────────────────────

export interface StockDeposito extends Entidad {
  productoId: string;
  depositoId: string;
  cantidadFisica: number;
}

/** INMUTABLE: nunca se edita ni se borra. */
export interface MovimientoStock extends Entidad {
  productoId: string;
  depositoId: string;
  tipo: TipoMovimientoStock;
  cantidad: number;
  signo: 1 | -1;
  costoUnitario: number;
  referenciaTipo: ReferenciaTipo;
  referenciaId: string;
  usuarioId: string;
  observacion?: string;
  fecha: string;
}

export interface ItemTransferencia {
  productoId: string;
  cantidad: number;
}

export interface TransferenciaStock extends Entidad {
  numero: string;
  depositoOrigenId: string;
  depositoDestinoId: string;
  items: ItemTransferencia[];
  estado: EstadoTransferencia;
  usuarioId: string;
  fecha: string;
  fechaDespacho?: string;
  fechaRecepcion?: string;
  observacion?: string;
}

export interface ItemAjuste {
  productoId: string;
  cantidad: number;
  signo: 1 | -1;
  motivo: MotivoAjuste;
  /** Solo inventario inicial: costo al que entra lo que ya estaba en el galpón. */
  costoUnitario?: number;
}

export interface AjusteStock extends Entidad {
  numero: string;
  depositoId: string;
  items: ItemAjuste[];
  usuarioId: string;
  fecha: string;
  observacion?: string;
  forzado?: boolean;
}

// ───────────────────────── Clientes y obras ─────────────────────────

export interface Cliente extends Entidad {
  codigo: string;
  razonSocial: string;
  nombreFantasia?: string;
  tipo: TipoCliente;
  cuit: string;
  condicionIVA: CondicionIVA;
  circuitoHabitual: Circuito;
  email: string;
  telefono: string;
  contacto?: string;
  direccion: string;
  localidad: string;
  provincia?: string;
  codigoPostal?: string;
  listaPreciosId: string;
  condicionPago: CondicionPago;
  limiteCredito: number;
  vendedorId?: string;
  /** También es proveedor nuestro (para compensar las dos cuentas corrientes). */
  proveedorId?: string;
  sucursalPreferidaId: string;
  /** Habilita precios en USD en cotizaciones y notas de pedido. */
  facturaEnUSD?: boolean;
  activo: boolean;
  notas?: string;
}

export interface Obra extends Entidad {
  clienteId: string;
  nombre: string;
  direccion?: string;
  localidad?: string;
  contacto?: string;
  activa: boolean;
}

// ───────────────────────── Acopios de clientes (por monto) ─────────────────────────

export interface PrecioCongelado {
  productoId: string;
  precio: number;
  costoSnapshot: number;
}

export interface Acopio extends Entidad {
  /** Razón social (multiempresa, elegida a mano). */
  razonSocialId?: string;
  numero: string;
  circuito: Circuito;
  clienteId: string;
  sucursalId: string;
  depositoId: string;
  vendedorId: string;
  obraIds: string[];
  fechaCreacion: string;
  fechaVencimiento: string;
  /** Plata depositada / pactada. */
  importe: number;
  alicuotaIIBBPct: number;
  importeConIIBB: number;
  formaPago: FormaPagoAcopio;
  listaPreciosBaseId: string;
  unidadNegocioId: string;
  /** Toda la lista de precios de la unidad de negocio al momento del acopio. */
  preciosCongelados: PrecioCongelado[];
  /** Artículos que acopia (ej. 200 bolsas de cemento); si hay, el importe es Σ cantidad × precio. */
  items?: ItemAcopio[];
  comprobanteIds: string[];
  reciboIds: string[];
  estado: EstadoAcopio;
  observaciones?: string;
}

/** Artículo acopiado: cantidad pactada a precio congelado. */
export interface ItemAcopio {
  productoId: string;
  cantidad: number;
  precio: number;
  /** Unidad en que se cargó (barras de un hierro que se lleva en TN) y lo cargado: el importe sale de acá. */
  unidadVenta?: Unidad;
  cantidadVenta?: number;
  /** Comentario que sale debajo del artículo (constancia del acopio). */
  observacion?: string;
}

export interface ItemNP {
  id: string;
  productoId: string;
  obraId?: string;
  cantidad: number;
  entregados: number;
  /** Depósito del que sale esta línea cuando no es el de la venta (artículos que salen siempre de CD). */
  depositoId?: string;
  /** Cantidad devuelta por DP (resta del pendiente). */
  devueltos?: number;
  precioUnitario: number;
  costoUnitarioSnapshot: number;
  descuentoPct?: number;
  subtotal: number;
  /** Unidad en la que se vendió (la alternativa del artículo, ej. TN); `cantidad` siempre en la unidad base. */
  unidadVenta?: Unidad;
  /** Cantidad tal como se cargó en `unidadVenta` (ej. 50 barras de hierro que se lleva en TN): el importe sale de acá. */
  cantidadVenta?: number;
  /** Comentario de la línea (ej. "Precinto 5514"): sale debajo del artículo en la NP, la factura y el remito. */
  observacion?: string;
}

/** Nota de pedido: retiro de acopio o venta nueva. Es la fuente de verdad de las ventas. */
export interface NotaPedido extends Entidad, ConTipoCambio {
  /** Razón social con la que se vende / compra / factura (multiempresa, elegida a mano). */
  razonSocialId?: string;
  numero: string;
  circuito: Circuito;
  tipo: "RETIRO_ACOPIO" | "VENTA";
  origen: OrigenVenta;
  acopioId?: string;
  cotizacionId?: string;
  clienteId: string;
  sucursalId: string;
  depositoId: string;
  vendedorId: string;
  fecha: string;
  fechaConfirmacion?: string;
  items: ItemNP[];
  /** Σ subtotales (precios congelados si es retiro). */
  monto: number;
  descuentoPct: number;
  iva: number;
  total: number;
  estado: EstadoNP;
  formaPago: FormaPagoVenta;
  condicionPago: CondicionPago;
  pendienteEntrega: boolean;
  modalidadEntrega: ModalidadEntrega;
  direccionEntrega?: string;
  /** Persona y/o teléfono de contacto para la entrega (sale impreso en el remito). */
  contactoEntrega?: string;
  fechaEntregaProgramada?: string;
  remitoIds: string[];
  comprobanteIds: string[];
  observaciones?: string;
  forzadoSinDisponible?: boolean;
  autorizadoSaldoNegativo?: boolean;
  excepcionCredito?: boolean;
  motivoAnulacion?: string;
  anuladaEn?: string;
}

/** Alias de compatibilidad: un "pedido" es una nota de pedido. */
export type Pedido = NotaPedido;

export interface ItemDP {
  itemNPId: string;
  productoId: string;
  obraId?: string;
  cantidad: number;
  precioUnitario: number;
  /** Importe devuelto (positivo). Si falta se usa cantidad × precio. */
  subtotal?: number;
}

export interface DevolucionNP extends Entidad {
  numero: string;
  circuito: Circuito;
  notaPedidoId: string;
  acopioId?: string;
  clienteId: string;
  fecha: string;
  items: ItemDP[];
  /** Negativo. */
  monto: number;
  remitoDevolucionId?: string;
  notaCreditoId?: string;
  /** Números informativos (datos históricos). */
  remitosRef?: string[];
  notasCreditoRef?: string[];
  motivo: string;
  usuarioId: string;
}

export interface AjusteAcopio extends Entidad {
  numero: string;
  circuito: Circuito;
  acopioId: string;
  fecha: string;
  tipo: "TRASPASO_ENTRADA" | "TRASPASO_SALIDA" | "AJUSTE";
  acopioRelacionadoId?: string;
  /** Efecto sobre el saldo: positivo suma, negativo resta. */
  monto: number;
  descripcion: string;
  usuarioId: string;
}

// ───────────────────────── Cotizaciones ─────────────────────────

export interface ItemVenta {
  id: string;
  productoId: string;
  obraId?: string;
  cantidad: number;
  precioUnitario: number;
  costoUnitarioSnapshot: number;
  descuentoPct: number;
  /** Unidad en la que se cotizó/vendió (la alternativa del artículo); `cantidad` siempre en la unidad base. */
  unidadVenta?: Unidad;
  /** Cantidad tal como se cargó en `unidadVenta` (ej. 50 barras): el importe sale de acá. */
  cantidadVenta?: number;
  /** Comentario de la línea para el cliente (cotización o factura; sale en el documento). */
  observacion?: string;
}

export interface Cotizacion extends Entidad, ConTipoCambio {
  numero: string;
  circuito: Circuito;
  /** Vacío en cotizaciones rápidas a quien todavía no es cliente (se crea al aceptarla). */
  clienteId?: string;
  prospectoNombre?: string;
  prospectoTelefono?: string;
  tipoCliente?: TipoCliente;
  motivoRechazo?: string;
  fechaRespuesta?: string;
  obraId?: string;
  sucursalId: string;
  vendedorId: string;
  estado: EstadoCotizacion;
  fecha: string;
  validezDias: number;
  items: ItemVenta[];
  subtotal: number;
  descuentoPct: number;
  iva: number;
  total: number;
  observaciones?: string;
  notaPedidoId?: string;
}

// ───────────────────────── Remitos, despachos y adjuntos ─────────────────────────

export interface ItemRemito {
  productoId: string;
  cantidad: number;
  itemNPId?: string;
  obraId?: string;
  nroSerie?: string[];
}

export interface Remito extends Entidad {
  numero: string;
  circuito: Circuito;
  tipo: TipoRemito;
  notaPedidoId?: string;
  acopioId?: string;
  devolucionId?: string;
  transferenciaId?: string;
  clienteId?: string;
  proveedorId?: string;
  obraId?: string;
  sucursalId: string;
  depositoId: string;
  fecha: string;
  fechaEntrega?: string;
  direccionEntrega?: string;
  /** Contacto para la entrega (copiado de la NP; sale impreso para el chofer). */
  contactoEntrega?: string;
  items: ItemRemito[];
  cantidadTotal: number;
  pesoTotalKg: number;
  valorDeclarado: number;
  estado: EstadoRemito;
  facturado: boolean;
  /** Números de factura asociados (en desacopios, informativos). */
  facturasRef?: string[];
  despachoId?: string;
  firmadoAdjuntoId?: string;
  comentario?: string;
  /** true cuando ya se generaron los movimientos de stock. */
  stockAplicado?: boolean;
}

export interface Adjunto extends Entidad {
  entidadTipo: EntidadAdjunto;
  entidadId: string;
  nombre: string;
  tamanoBytes: number;
  tipoMime: string;
  categoria: CategoriaAdjunto;
  subidoPor: string;
  subidoEn: string;
  /** Clave del blob en IndexedDB (vacía para enlaces web). */
  blobKey: string;
  url?: string;
}

export interface Vehiculo extends Entidad {
  patente: string;
  descripcion: string;
  capacidadKg: number;
  choferId?: string;
  activo: boolean;
}

export interface Chofer extends Entidad {
  nombre: string;
  telefono: string;
  activo: boolean;
}

export interface ItemDespacho {
  productoId: string;
  cantidad: number;
  itemNPId?: string;
}

export interface Despacho extends Entidad {
  numero: string;
  sucursalId: string;
  depositoId: string;
  clienteId: string;
  notaPedidoId?: string;
  remitoId?: string;
  modalidad: ModalidadEntrega;
  estado: EstadoDespacho;
  posicion: string;
  fechaProgramada: string;
  fechaEspera: string;
  fechaInicioPreparacion?: string;
  fechaFin?: string;
  fechaEntrega?: string;
  vehiculoId?: string;
  choferId?: string;
  operarioId?: string;
  direccionEntrega: string;
  obraId?: string;
  items: ItemDespacho[];
  observaciones?: string;
  reprogramaciones?: number;
}

export interface HojaRuta extends Entidad {
  fecha: string;
  vehiculoId: string;
  choferId: string;
  despachoIds: string[];
  estado: EstadoHojaRuta;
}

// ───────────────────────── Compras y acopios con proveedores ─────────────────────────

export interface ItemOC {
  id: string;
  productoId: string;
  cantidadPedida: number;
  cantidadRecibida: number;
  /** Pesos (OC en USD: costoUSD × tipo de cambio de la OC). */
  costoUnitario: number;
  /** OC en USD: costo cargado en dólares. */
  costoUSD?: number;
  /** Unidad en que se cargó (barras, pallets) y lo cargado: el importe sale de acá. */
  unidadVenta?: Unidad;
  cantidadVenta?: number;
  descuentoPct: number;
}

export interface OrdenCompra extends Entidad, ConTipoCambio {
  /** Razón social con la que se vende / compra / factura (multiempresa, elegida a mano). */
  razonSocialId?: string;
  numero: string;
  circuito: Circuito;
  origen: OrigenVenta;
  acopioProveedorId?: string;
  proveedorId: string;
  depositoDestinoId: string;
  sucursalId: string;
  estado: EstadoOC;
  fechaEmision: string;
  fechaEntregaEstimada: string;
  items: ItemOC[];
  subtotal: number;
  iva: number;
  total: number;
  observaciones?: string;
  usuarioId: string;
  reclamos?: string[];
}

export interface ItemRecepcion {
  itemOCId: string;
  productoId: string;
  cantidadRecibida: number;
  /** Pesos: el costo que entra al stock. */
  costoUnitario: number;
  /** OC en USD: costo en dólares de la recepción. */
  costoUSD?: number;
  diferencia?: DiferenciaRecepcion;
  observacion?: string;
}

export interface RecepcionMercaderia extends Entidad {
  numero: string;
  ordenCompraId: string;
  depositoId: string;
  remitoProveedor: string;
  fecha: string;
  items: ItemRecepcion[];
  usuarioId: string;
  observaciones?: string;
  comprobanteId?: string;
  /** OC en USD: tipo de cambio del día de la recepción. */
  tipoCambioAplicado?: number;
  tipoCambioFecha?: string;
}

export interface CostoCongelado {
  productoId: string;
  costo: number;
}

export interface AcopioProveedor extends Entidad, ConTipoCambio {
  /** Razón social (multiempresa, elegida a mano). */
  razonSocialId?: string;
  numero: string;
  circuito: Circuito;
  proveedorId: string;
  sucursalId: string;
  depositoDestinoId: string;
  fechaCreacion: string;
  fechaVencimiento: string;
  modalidad: "MONTO" | "CANTIDAD";
  importe: number;
  formaPago: FormaPagoAcopio;
  preciosCongelados: CostoCongelado[];
  /** Acopios por cantidad: ej. 2.000 bolsas de cemento. */
  items?: { productoId: string; cantidadPactada: number }[];
  /** Σ órdenes de pago imputadas. */
  pagado: number;
  comprobanteCompraIds: string[];
  ordenPagoIds: string[];
  estado: EstadoAcopio;
  observaciones?: string;
}

// ───────────────────────── Finanzas ─────────────────────────

export interface Comprobante extends Entidad {
  /** Razón social con la que se vende / compra / factura (multiempresa, elegida a mano). */
  razonSocialId?: string;
  tipo: TipoComprobante;
  letra?: LetraComprobante;
  circuito: Circuito;
  /** Ej. "F2 0001-00086926". */
  numero: string;
  clienteId?: string;
  proveedorId?: string;
  notaPedidoId?: string;
  acopioId?: string;
  acopioProveedorId?: string;
  recepcionId?: string;
  devolucionId?: string;
  comprobanteOrigenId?: string;
  aplicadoA?: Imputacion[];
  sucursalId?: string;
  fecha: string;
  vencimiento?: string;
  subtotal: number;
  iva: number;
  total: number;
  saldoPendiente: number;
  estado: EstadoComprobante;
  items?: ItemVenta[];
  observaciones?: string;
  motivoAnulacion?: string;
  /** Factura electrónica: NO_APLICA (interna), PENDIENTE, AUTORIZADO o RECHAZADO por ARCA. */
  arcaEstado?: EstadoArca;
  cae?: string;
  caeVencimiento?: string;
  arcaPuntoVenta?: number;
  arcaNumero?: number;
  arcaTipo?: number;
  arcaError?: string;
  /** Factura de proveedor: flete, seguro y otros conceptos gravados (ya incluidos en el subtotal). */
  otrosConceptos?: number;
  /** Factura de proveedor: percepciones (IIBB Bs. As., IIBB CABA, IVA…), incluidas en el total. */
  percepciones?: Percepcion[];
  /** Venta por Mercado Libre. */
  ventaML?: string;
  compradorNombre?: string;
  compradorDoc?: string;
}

export interface Percepcion {
  concepto: "IIBB_BA" | "IIBB_CABA" | "IIBB_OTRA" | "IVA" | "GANANCIAS" | "OTRO";
  /** Alícuota en % (ej. 0,10 · 1,00): informativa, para recalcular si cambia el neto. */
  alicuota?: number;
  importe: number;
  detalle?: string;
}

export type EstadoArca = "NO_APLICA" | "PENDIENTE" | "AUTORIZADO" | "RECHAZADO";

export interface MedioCobro {
  medio: MedioPago;
  /**
   * Siempre en pesos (en dólares: importeME × tipoCambio). Negativo = VUELTO: efectivo que se le
   * devuelve al cliente en el mismo recibo (ej. pagó US$ 900 una deuda de US$ 887,50 y se le dio la
   * diferencia en pesos): sale de la caja y descuenta del total recibido.
   */
  importe: number;
  /** Efectivo en dólares: dólares recibidos y tipo de cambio cargado a mano. */
  moneda?: Moneda;
  importeME?: number;
  tipoCambio?: number;
  /** Caja chica donde entra / de donde sale el efectivo. */
  cajaId?: string;
  /** Banco / billetera propia donde entra o de donde sale la plata (elegido a mano). */
  bancoId?: string;
  /** Razón social con la que se cobra / paga (elegida a mano). */
  razonSocialId?: string;
  referencia?: string;
  banco?: string;
  numeroCheque?: string;
  fechaCobro?: string;
  chequeId?: string;
}

export interface Imputacion {
  comprobanteId: string;
  importe: number;
}

/** Recibo (entrada de fondos). */
export interface Cobranza extends Entidad {
  numero: string;
  /** Razón social que cobra / paga (multiempresa). */
  razonSocialId?: string;
  circuito: Circuito;
  clienteId: string;
  sucursalId?: string;
  fecha: string;
  medios: MedioCobro[];
  imputaciones: Imputacion[];
  total: number;
  saldoAFavor?: number;
  usuarioId: string;
  observaciones?: string;
  anulado?: boolean;
  motivoAnulacion?: string;
}

/** Orden de pago (salida de fondos). */
export interface PagoProveedor extends Entidad {
  numero: string;
  /** Razón social que cobra / paga (multiempresa). */
  razonSocialId?: string;
  circuito: Circuito;
  proveedorId: string;
  fecha: string;
  medios: MedioCobro[];
  imputaciones: Imputacion[];
  total: number;
  /** Pago a cuenta: lo que no se imputó a facturas queda a favor con el proveedor. */
  saldoAFavor?: number;
  usuarioId: string;
  observaciones?: string;
  anulado?: boolean;
  motivoAnulacion?: string;
}

export interface Cheque extends Entidad {
  tipo: "CHEQUE" | "ECHEQ";
  banco: string;
  numero: string;
  importe: number;
  fechaCobro: string;
  clienteId: string;
  cobranzaId: string;
  estado: EstadoCheque;
  proveedorId?: string;
  pagoProveedorId?: string;
  /** Rechazado: fecha del rechazo y nota de débito al cliente (pendiente de cobrar mientras tenga saldo). */
  fechaRechazo?: string;
  notaDebitoId?: string;
}

// ───────────────────────── Caja chica ─────────────────────────

export interface Caja extends Entidad {
  nombre: string;
  /** Caja de una sola moneda (ej. caja chica en dólares). Vacío = pesos y dólares. */
  moneda?: Moneda;
  descripcion?: string;
  sucursalId?: string;
  activa: boolean;
  orden: number;
}

export type TipoMovimientoCaja = "INGRESO" | "EGRESO" | "TRANSFERENCIA" | "PRESTAMO" | "DEVOLUCION_PRESTAMO" | "APERTURA" | "AJUSTE";
export type ReferenciaCaja = "RECIBO" | "ORDEN_PAGO" | "MANUAL" | "ARQUEO" | "BANCO" | "VENCIMIENTO";

export interface MovimientoCaja extends Entidad {
  cajaId: string;
  fecha: string;
  tipo: TipoMovimientoCaja;
  signo: 1 | -1;
  moneda: Moneda;
  /** Positivo; el signo dice si entra o sale. */
  importe: number;
  concepto: string;
  categoria?: string;
  referenciaTipo?: ReferenciaCaja;
  referenciaId?: string;
  /** Transferencias y préstamos: la otra caja. */
  cajaRelacionadaId?: string;
  /** Une las dos patas de una transferencia o préstamo. */
  grupoId?: string;
  /** Dólares: tipo de cambio cargado a mano ese día (pesos = importe × tipoCambio). */
  tipoCambio?: number;
  usuarioId: string;
  anulado?: boolean;
  motivoAnulacion?: string;
  observaciones?: string;
}

/** Razón social (sociedad) con la que se compra, factura, paga y cobra. */
export interface RazonSocial extends Entidad {
  nombre: string;
  cuit?: string;
  condicionIVA?: CondicionIVA;
  direccion?: string;
  activa: boolean;
  orden: number;
}

/** Banco o billetera propia (Galicia, Provincia, Mercado Pago…). */
export interface Banco extends Entidad {
  nombre: string;
  /** CBU, alias o número de cuenta. */
  descripcion?: string;
  saldoInicial: number;
  saldoInicialFecha?: string;
  /** Titular de la cuenta (solo para agrupar saldos por empresa). */
  razonSocialId?: string;
  activo: boolean;
  orden: number;
}

export type TipoMovimientoBanco = "INGRESO" | "EGRESO" | "TRANSFERENCIA" | "DEPOSITO" | "EXTRACCION" | "AJUSTE";

/** Movimiento de banco cargado a mano (gastos e impuestos bancarios, depósitos, transferencias…). */
export interface MovimientoBanco extends Entidad {
  bancoId: string;
  razonSocialId?: string;
  fecha: string;
  tipo: TipoMovimientoBanco;
  signo: 1 | -1;
  importe: number;
  concepto: string;
  categoria?: string;
  referenciaTipo?: "CONCILIACION" | "MANUAL" | "CHEQUE" | "PRESTAMO" | "VENCIMIENTO";
  referenciaId?: string;
  grupoId?: string;
  cajaId?: string;
  usuarioId: string;
  anulado?: boolean;
  motivoAnulacion?: string;
  observaciones?: string;
}

export type EstadoLineaConciliacion = "OK" | "DIFERENCIA" | "SOLO_BANCO";

export interface LineaConciliacion {
  fecha: string;
  descripcion: string;
  /** Con signo: positivo entra, negativo sale. */
  importe: number;
  estado: EstadoLineaConciliacion;
  /** Movimiento del sistema con el que coincide (clave de `movimientosDeBanco`). */
  movimientoClave?: string;
  /** Diferencia de importe contra el movimiento (DIFERENCIA). */
  diferencia?: number;
  /** Se registró en el sistema desde la conciliación (ej. impuesto al cheque). */
  registradoId?: string;
}

/** Conciliación de un extracto bancario contra lo registrado en el sistema. */
export type SistemaAmortizacion = "FRANCES" | "ALEMAN" | "MANUAL";

export interface CuotaPrestamo {
  numero: number;
  vencimiento: string;
  capital: number;
  interes: number;
  /** Lo que debita el banco (capital + interés + IVA y gastos si se cargan a mano). */
  importe: number;
  /** Precancelada: no se debita. */
  cancelada?: boolean;
}

/** Préstamo bancario: entra al banco al acreditarse y sale en cuotas que el banco debita en cada vencimiento. */
export interface Prestamo extends Entidad {
  bancoId: string;
  razonSocialId?: string;
  descripcion: string;
  capital: number;
  tasaNominalAnual: number;
  sistema: SistemaAmortizacion;
  cantidadCuotas: number;
  fechaOtorgamiento: string;
  fechaPrimeraCuota: string;
  cuotas: CuotaPrestamo[];
  acreditacionId?: string;
  canceladoEn?: string;
  anulado?: boolean;
  motivoAnulacion?: string;
  observaciones?: string;
  usuarioId: string;
}

export type MedioVencimiento = "BANCO" | "EFECTIVO" | "VEP" | "CHEQUE" | "OTRO";
export type EstadoVencimiento = "PENDIENTE" | "PAGADO" | "ANULADO";

/** Pago programado del calendario de vencimientos (alquiler, sueldos, aguinaldo, cargas sociales, impuestos…). */
export interface Vencimiento extends Entidad {
  fecha: string;
  concepto: string;
  categoria: string;
  importe: number;
  medio: MedioVencimiento;
  bancoId?: string;
  cajaId?: string;
  razonSocialId?: string;
  proveedorId?: string;
  numeroCheque?: string;
  serieId?: string;
  estado: EstadoVencimiento;
  pagadoEn?: string;
  importePagado?: number;
  movimientoBancoId?: string;
  movimientoCajaId?: string;
  observaciones?: string;
  usuarioId: string;
}

export interface ConciliacionBancaria extends Entidad {
  bancoId: string;
  desde: string;
  hasta: string;
  archivoNombre: string;
  lineas: LineaConciliacion[];
  sinExtracto: { clave: string; fecha: string; concepto: string; importe: number }[];
  totalExtracto: number;
  totalSistema: number;
  usuarioId: string;
  fecha: string;
  observaciones?: string;
}

export interface ArqueoCaja extends Entidad {
  cajaId: string;
  fecha: string;
  moneda: Moneda;
  saldoSistema: number;
  contado: number;
  diferencia: number;
  billetes?: { denominacion: number; cantidad: number }[];
  usuarioId: string;
  observaciones?: string;
}

// ───────────────────────── Sistema ─────────────────────────

export interface Auditoria extends Entidad {
  fecha: string;
  usuarioId: string;
  accion: string;
  entidad: string;
  entidadId: string;
  detalle: string;
  /** Cambios reales medidos por la acción (modo capacitación). */
  efectos?: unknown;
  accionId?: string;
  ip?: string;
  userAgent?: string;
}

export interface DatosEmpresa {
  empresa: string;
  razonSocial: string;
  cuit: string;
  direccion: string;
  telefono: string;
  email: string;
}

export interface Configuracion {
  ivaPct: number;
  validezPresupuestoDias: number;
  diasVencimientoAcopio: number;
  alicuotaIIBBPct: number;
  alertaStockMinimo: boolean;
  umbralSubaCostoPct: number;
  tipoCambioUSD?: number;
  tipoCambioModo?: "AUTO" | "MANUAL";
  tipoCambioManual?: number;
  /**
   * Tipo de cambio vigente (obtenerVigente() del servidor). NO se guarda en la base: el motor lo
   * inyecta antes de correr cada acción para que las reglas del dominio lo lean de `tx.config`.
   */
  tipoCambioVigente?: TipoCambioVigente;
  /** Vencimiento del certificado de ARCA (padrón). NO se guarda: lo agrega el servidor al leer. */
  arcaCertVence?: string;
  tamanoMaxAdjuntoMB: number;
  categoriasAdjunto: { codigo: CategoriaAdjunto; nombre: string }[];
  empresa: DatosEmpresa;
  motivosAjuste: { codigo: string; nombre: string; activo: boolean }[];
  /** Tipos de cliente (lista editable en Configuración). */
  tiposCliente: { codigo: string; nombre: string; activo: boolean }[];
}

export interface TipoCambioVigente {
  /** Dólar divisa vendedor (o el valor manual). */
  valor: number;
  /** Fecha de la cotización (ISO). */
  fecha: string;
  fuente: string;
}

/** Último número usado por clave `${codigo}|${circuito}|${puntoVenta}`. */
export type Numeradores = Record<string, number>;

/** Estado completo de datos de negocio (lo que hoy vive en localStorage). */
export interface EstadoInicial {
  sucursales: Sucursal[];
  depositos: Deposito[];
  usuarios: Usuario[];
  unidadesNegocio: UnidadNegocio[];
  rubros: Rubro[];
  proveedores: Proveedor[];
  productos: Producto[];
  listasPrecios: ListaPrecios[];
  precios: PrecioProducto[];
  stock: StockDeposito[];
  movimientos: MovimientoStock[];
  transferencias: TransferenciaStock[];
  ajustes: AjusteStock[];
  ordenesCompra: OrdenCompra[];
  recepciones: RecepcionMercaderia[];
  acopiosProveedor: AcopioProveedor[];
  clientes: Cliente[];
  obras: Obra[];
  cotizaciones: Cotizacion[];
  notasPedido: NotaPedido[];
  devoluciones: DevolucionNP[];
  ajustesAcopio: AjusteAcopio[];
  acopios: Acopio[];
  remitos: Remito[];
  adjuntos: Adjunto[];
  comprobantes: Comprobante[];
  vehiculos: Vehiculo[];
  choferes: Chofer[];
  despachos: Despacho[];
  hojasRuta: HojaRuta[];
  cobranzas: Cobranza[];
  pagosProveedores: PagoProveedor[];
  cheques: Cheque[];
  cajas: Caja[];
  movimientosCaja: MovimientoCaja[];
  arqueosCaja: ArqueoCaja[];
  razonesSociales: RazonSocial[];
  bancos: Banco[];
  movimientosBanco: MovimientoBanco[];
  conciliaciones: ConciliacionBancaria[];
  prestamos: Prestamo[];
  vencimientos: Vencimiento[];
  auditoria: Auditoria[];
  config: Configuracion;
  numeradores: Numeradores;
}
