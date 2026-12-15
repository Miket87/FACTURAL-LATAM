/**
 * Bolivia: factura de compra y venta (documento sector 1) del Sistema de
 * Facturación del SIN (SIAT), en modalidad electrónica en línea (firmada) o
 * computarizada en línea (sin firma).
 */
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { importe } from 'aletras';
import { ErrorValidacion, Problema, Revision } from '../comun.js';
import {
  CERO,
  comparar,
  Dec,
  dec,
  decimalesUsados,
  dividir,
  Entrada,
  fijo,
  multiplicar,
  redondear,
  restar,
  sumar,
} from '../decimal.js';
import { agregarFirma, C14N_COMENTARIOS, ENVELOPED, Firmador } from '../firma.js';
import { DocumentoParaEnviar, ResultadoEnvio, Transporte } from '../transporte.js';
import { canonico, el, Elemento, enAlcance, Nodo } from '../xml.js';

export interface EmisorBolivia {
  nit: string | number;
  razonSocial: string;
  municipio: string;
  direccion: string;
  telefono?: string;
  /** 0 es la casa matriz. */
  codigoSucursal?: number;
  codigoPuntoVenta?: number;
}

export interface ClienteBolivia {
  nombreRazonSocial?: string;
  /** Catálogo del SIN: 1 CI, 2 CEX, 3 pasaporte, 4 otro documento, 5 NIT. */
  tipoDocumento: number;
  numeroDocumento: string;
  /** Complemento del CI duplicado (solo con tipoDocumento 1). */
  complemento?: string;
  codigo: string;
}

export interface ItemBolivia {
  /** Código de actividad económica del emisor (catálogo del SIN). */
  actividadEconomica: string;
  /** Código de producto homologado del SIN. */
  codigoProductoSin: string | number;
  /** Código propio del producto. */
  codigoProducto: string;
  descripcion: string;
  cantidad: Entrada;
  /** Código de unidad de medida (catálogo del SIN). */
  unidadMedida: number;
  precioUnitario: Entrada;
  montoDescuento?: Entrada;
  numeroSerie?: string;
  numeroImei?: string;
}

export interface DatosBolivia {
  /** 1 electrónica en línea (con firma), 2 computarizada en línea (sin firma). */
  modalidad?: 1 | 2;
  /** 1 en línea, 2 fuera de línea, 3 masiva. */
  tipoEmision?: 1 | 2 | 3;
  /** 1 factura con derecho a crédito fiscal. */
  tipoFactura?: number;
  /** Solo 1 (compra y venta) en esta versión. */
  codigoDocumentoSector?: number;
  emisor: EmisorBolivia;
  numeroFactura: number;
  /** Hora de Bolivia "AAAA-MM-DDThh:mm:ss.SSS", o un Date (se convierte a UTC−4). */
  fechaEmision: string | Date;
  /** CUFD vigente, entregado por el SIN. */
  cufd: string;
  /** Código de control que el SIN entrega junto con el CUFD. */
  codigoControl: string;
  cliente: ClienteBolivia;
  /** Catálogo de métodos de pago del SIN. 1 efectivo, 2 tarjeta. */
  codigoMetodoPago?: number;
  /** 16 dígitos con los 8 del medio en cero: "4797000000007896". */
  numeroTarjeta?: string;
  /** Catálogo de monedas del SIN. 1 boliviano. */
  codigoMoneda?: number;
  tipoCambio?: Entrada;
  items: ItemBolivia[];
  descuentoAdicional?: Entrada;
  montoGiftCard?: Entrada;
  codigoExcepcion?: number;
  cafc?: string;
  /** Leyenda del catálogo del SIN (Ley N° 453). */
  leyenda: string;
  usuario: string;
}

export interface TotalesBolivia {
  subtotales: string[];
  montoTotal: string;
  montoTotalSujetoIva: string;
  montoTotalMoneda: string;
  /** 13% del monto sujeto a IVA: el crédito fiscal que da la factura (informativo). */
  creditoFiscal: string;
}

const XSI = 'http://www.w3.org/2001/XMLSchema-instance';
const PATRON_FECHA = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})\.(\d{3})$/;

/** Convierte un Date a la hora de Bolivia (UTC−4, sin horario de verano). */
export function fechaBolivia(d: Date): string {
  const b = new Date(d.getTime() - 4 * 3600 * 1000);
  const p = (n: number, w = 2) => String(n).padStart(w, '0');
  return (
    `${b.getUTCFullYear()}-${p(b.getUTCMonth() + 1)}-${p(b.getUTCDate())}` +
    `T${p(b.getUTCHours())}:${p(b.getUTCMinutes())}:${p(b.getUTCSeconds())}.${p(b.getUTCMilliseconds(), 3)}`
  );
}

function fechaValida(f: string): boolean {
  const m = PATRON_FECHA.exec(f);
  if (!m) return false;
  const [a, mes, d, h, mi, s] = m.slice(1, 7).map(Number);
  const t = new Date(Date.UTC(a, mes - 1, d, h, mi, s));
  return t.getUTCFullYear() === a && t.getUTCMonth() === mes - 1 && t.getUTCDate() === d && h < 24 && mi < 60 && s < 60;
}

/**
 * Dígito verificador módulo 11 del SIN: multiplicadores 2 a 9 desde la
 * derecha; si el resto es 10 el dígito es 1.
 */
export function digitoModulo11(cadena: string): string {
  if (!/^\d+$/.test(cadena)) throw new RangeError('La cadena debe tener solo dígitos');
  let suma = 0;
  let mult = 2;
  for (let i = cadena.length - 1; i >= 0; i--) {
    suma += mult * Number(cadena[i]);
    mult = mult === 9 ? 2 : mult + 1;
  }
  const d = suma % 11;
  return d === 10 ? '1' : d === 11 ? '0' : String(d);
}

export interface DatosCuf {
  nit: string | number;
  /** "AAAA-MM-DDThh:mm:ss.SSS" */
  fechaEmision: string;
  codigoSucursal: number;
  modalidad: number;
  tipoEmision: number;
  tipoFactura: number;
  codigoDocumentoSector: number;
  numeroFactura: number;
  codigoPuntoVenta: number;
  codigoControl: string;
}

function rellenar(v: string | number, ancho: number, campo: string): string {
  const s = String(v);
  if (!/^\d+$/.test(s) || s.length > ancho) throw new RangeError(`${campo} debe tener hasta ${ancho} dígitos`);
  return s.padStart(ancho, '0');
}

/**
 * Código Único de Factura: 53 dígitos de datos más el verificador módulo 11,
 * pasados a base 16, seguidos del código de control del CUFD.
 */
export function generarCuf(d: DatosCuf): string {
  if (!PATRON_FECHA.test(d.fechaEmision)) throw new RangeError('fechaEmision debe ser AAAA-MM-DDThh:mm:ss.SSS');
  const cadena =
    rellenar(d.nit, 13, 'nit') +
    d.fechaEmision.replace(/\D/g, '') +
    rellenar(d.codigoSucursal, 4, 'codigoSucursal') +
    rellenar(d.modalidad, 1, 'modalidad') +
    rellenar(d.tipoEmision, 1, 'tipoEmision') +
    rellenar(d.tipoFactura, 1, 'tipoFactura') +
    rellenar(d.codigoDocumentoSector, 2, 'codigoDocumentoSector') +
    rellenar(d.numeroFactura, 10, 'numeroFactura') +
    rellenar(d.codigoPuntoVenta, 4, 'codigoPuntoVenta');
  const conDigito = cadena + digitoModulo11(cadena);
  return BigInt(conDigito).toString(16).toUpperCase() + d.codigoControl;
}

/** Empaqueta el XML como lo recibe el servicio de recepción del SIN: gzip, base64 y SHA-256. */
export function paqueteSiat(xml: string): { archivo: string; hashArchivo: string } {
  const comprimido = gzipSync(Buffer.from(xml, 'utf8'));
  return {
    archivo: comprimido.toString('base64'),
    hashArchivo: createHash('sha256').update(comprimido).digest('hex'),
  };
}

function numeroFlexible(d: Dec): string {
  return fijo(d, Math.max(2, decimalesUsados(d)));
}

interface Calculo {
  cantidades: Dec[];
  precios: Dec[];
  descuentos: (Dec | undefined)[];
  subtotales: Dec[];
  descuentoAdicional?: Dec;
  montoGiftCard?: Dec;
  tipoCambio: Dec;
  montoTotal: Dec;
  montoTotalSujetoIva: Dec;
  montoTotalMoneda: Dec;
}

export class FacturaBolivia {
  readonly datos: DatosBolivia;
  readonly fechaEmision: string;
  private calculo?: Calculo;
  private listaProblemas: Problema[];

  constructor(datos: DatosBolivia) {
    if (!datos || typeof datos !== 'object') throw new TypeError('Faltan los datos de la factura');
    this.datos = datos;
    this.fechaEmision = datos.fechaEmision instanceof Date ? fechaBolivia(datos.fechaEmision) : datos.fechaEmision;
    this.listaProblemas = this.revisar();
  }

  get modalidad(): 1 | 2 {
    return this.datos.modalidad ?? 1;
  }

  /** Problemas encontrados. Una lista vacía quiere decir que la factura es válida. */
  problemas(): Problema[] {
    return [...this.listaProblemas];
  }

  /** Lanza ErrorValidacion si hay problemas. */
  validar(): this {
    if (this.listaProblemas.length) throw new ErrorValidacion(this.listaProblemas);
    return this;
  }

  private revisar(): Problema[] {
    const d = this.datos;
    const r = new Revision();
    const e = d.emisor ?? ({} as EmisorBolivia);
    if (d.modalidad !== undefined && d.modalidad !== 1 && d.modalidad !== 2) {
      r.agregar('RANGO', 'modalidad', 'Debe ser 1 (electrónica) o 2 (computarizada)');
    }
    r.entero(d.tipoEmision, 'tipoEmision', { min: 1, max: 3, opcional: true });
    r.entero(d.tipoFactura, 'tipoFactura', { min: 1, max: 9, opcional: true });
    if ((d.codigoDocumentoSector ?? 1) !== 1) {
      r.agregar('DOCUMENTO_SECTOR_NO_SOPORTADO', 'codigoDocumentoSector', 'Esta versión solo arma el sector 1 (compra y venta)');
    }
    if (!/^\d{1,13}$/.test(String(e.nit ?? ''))) r.agregar('NIT_INVALIDO', 'emisor.nit', 'El NIT debe tener entre 1 y 13 dígitos');
    r.texto(e.razonSocial, 'emisor.razonSocial', { max: 200 });
    r.texto(e.municipio, 'emisor.municipio', { max: 25 });
    r.texto(e.direccion, 'emisor.direccion', { max: 500 });
    r.texto(e.telefono, 'emisor.telefono', { max: 25, opcional: true });
    r.entero(e.codigoSucursal, 'emisor.codigoSucursal', { min: 0, max: 9999, opcional: true });
    r.entero(e.codigoPuntoVenta, 'emisor.codigoPuntoVenta', { min: 0, max: 9999, opcional: true });
    r.entero(d.numeroFactura, 'numeroFactura', { min: 1, max: 9999999999 });
    if (typeof this.fechaEmision !== 'string' || !fechaValida(this.fechaEmision)) {
      r.agregar('FECHA_INVALIDA', 'fechaEmision', 'Debe ser una fecha real con el formato AAAA-MM-DDThh:mm:ss.SSS');
    }
    r.texto(d.cufd, 'cufd', { max: 100 });
    r.texto(d.codigoControl, 'codigoControl', { max: 50 });

    const c = d.cliente ?? ({} as ClienteBolivia);
    r.texto(c.nombreRazonSocial, 'cliente.nombreRazonSocial', { max: 500, opcional: true });
    if (r.entero(c.tipoDocumento, 'cliente.tipoDocumento', { min: 1, max: 5 }) && c.tipoDocumento === 5) {
      if (!/^\d{1,13}$/.test(String(c.numeroDocumento ?? ''))) {
        r.agregar('NIT_INVALIDO', 'cliente.numeroDocumento', 'Un NIT debe tener entre 1 y 13 dígitos');
      }
    }
    r.texto(c.numeroDocumento, 'cliente.numeroDocumento', { max: 20 });
    if (c.complemento !== undefined && c.complemento !== null && c.complemento !== '') {
      if (c.tipoDocumento !== 1) r.agregar('COMPLEMENTO_SOLO_CI', 'cliente.complemento', 'El complemento solo va con un CI (tipoDocumento 1)');
      else r.texto(c.complemento, 'cliente.complemento', { max: 5 });
    }
    r.texto(c.codigo, 'cliente.codigo', { max: 100 });

    const metodo = d.codigoMetodoPago ?? 1;
    r.entero(d.codigoMetodoPago, 'codigoMetodoPago', { min: 1, opcional: true });
    if (d.numeroTarjeta !== undefined && d.numeroTarjeta !== null && d.numeroTarjeta !== '') {
      if (!/^\d{4}0{8}\d{4}$/.test(String(d.numeroTarjeta))) {
        r.agregar('TARJETA_INVALIDA', 'numeroTarjeta', 'Debe tener 16 dígitos con los 8 del medio en cero');
      }
    } else if (metodo === 2) {
      r.agregar('REQUERIDO', 'numeroTarjeta', 'Es obligatorio cuando se paga con tarjeta');
    }

    const moneda = d.codigoMoneda ?? 1;
    r.entero(d.codigoMoneda, 'codigoMoneda', { min: 1, opcional: true });
    const tipoCambio = r.numero(d.tipoCambio ?? '1', 'tipoCambio', { positivo: true, decimales: 5 });
    if (tipoCambio && moneda === 1 && comparar(tipoCambio, dec(1)) !== 0) {
      r.agregar('TIPO_CAMBIO', 'tipoCambio', 'Con moneda boliviano (1) el tipo de cambio debe ser 1');
    }

    const items = Array.isArray(d.items) ? d.items : [];
    if (items.length === 0) r.agregar('SIN_ITEMS', 'items', 'La factura necesita al menos un ítem');
    const cantidades: Dec[] = [];
    const precios: Dec[] = [];
    const descuentos: (Dec | undefined)[] = [];
    const subtotales: Dec[] = [];
    let itemsOk = items.length > 0;
    items.forEach((it, i) => {
      const campo = `items[${i}]`;
      const x = it ?? ({} as ItemBolivia);
      r.texto(x.actividadEconomica, `${campo}.actividadEconomica`, { max: 10 });
      if (!/^\d{1,10}$/.test(String(x.codigoProductoSin ?? ''))) {
        r.agregar('CODIGO_INVALIDO', `${campo}.codigoProductoSin`, 'Debe ser el código numérico homologado del SIN');
      }
      r.texto(x.codigoProducto, `${campo}.codigoProducto`, { max: 50 });
      r.texto(x.descripcion, `${campo}.descripcion`, { max: 500 });
      r.entero(x.unidadMedida, `${campo}.unidadMedida`, { min: 1 });
      r.texto(x.numeroSerie, `${campo}.numeroSerie`, { max: 1500, opcional: true });
      r.texto(x.numeroImei, `${campo}.numeroImei`, { max: 1500, opcional: true });
      const cant = r.numero(x.cantidad, `${campo}.cantidad`, { positivo: true, decimales: 5 });
      const prec = r.numero(x.precioUnitario, `${campo}.precioUnitario`, { noNegativo: true, decimales: 5 });
      const desc = r.numero(x.montoDescuento, `${campo}.montoDescuento`, { noNegativo: true, decimales: 5, opcional: true });
      if (!cant || !prec || (x.montoDescuento !== undefined && x.montoDescuento !== null && x.montoDescuento !== '' && !desc)) {
        itemsOk = false;
        return;
      }
      const bruto = multiplicar(cant, prec);
      if (desc && comparar(desc, bruto) > 0) {
        r.agregar('DESCUENTO_EXCEDE', `${campo}.montoDescuento`, 'El descuento no puede superar cantidad × precio');
        itemsOk = false;
        return;
      }
      cantidades.push(cant);
      precios.push(prec);
      descuentos.push(desc);
      subtotales.push(redondear(desc ? restar(bruto, desc) : bruto, 2));
    });

    const descuentoAdicional = r.numero(d.descuentoAdicional, 'descuentoAdicional', { noNegativo: true, decimales: 2, opcional: true });
    const montoGiftCard = r.numero(d.montoGiftCard, 'montoGiftCard', { noNegativo: true, decimales: 2, opcional: true });
    r.entero(d.codigoExcepcion, 'codigoExcepcion', { min: 0, max: 1, opcional: true });
    r.texto(d.cafc, 'cafc', { max: 50, opcional: true });
    r.texto(d.leyenda, 'leyenda', { max: 200 });
    r.texto(d.usuario, 'usuario', { max: 100 });

    if (itemsOk && tipoCambio) {
      const suma = subtotales.reduce(sumar, CERO);
      const montoTotal = redondear(descuentoAdicional ? restar(suma, descuentoAdicional) : suma, 2);
      if (comparar(montoTotal, CERO) <= 0) {
        r.agregar('TOTAL_INVALIDO', 'descuentoAdicional', 'El monto total debe ser mayor que cero');
      } else if (montoGiftCard && comparar(montoGiftCard, montoTotal) > 0) {
        r.agregar('GIFTCARD_EXCEDE', 'montoGiftCard', 'La gift card no puede superar el monto total');
      } else {
        this.calculo = {
          cantidades,
          precios,
          descuentos,
          subtotales,
          descuentoAdicional,
          montoGiftCard,
          tipoCambio,
          montoTotal,
          montoTotalSujetoIva: redondear(montoGiftCard ? restar(montoTotal, montoGiftCard) : montoTotal, 2),
          montoTotalMoneda: dividir(montoTotal, tipoCambio, 2),
        };
      }
    }
    return r.problemas;
  }

  private calculado(): Calculo {
    this.validar();
    return this.calculo!;
  }

  get totales(): TotalesBolivia {
    const c = this.calculado();
    return {
      subtotales: c.subtotales.map((s) => fijo(s, 2)),
      montoTotal: fijo(c.montoTotal, 2),
      montoTotalSujetoIva: fijo(c.montoTotalSujetoIva, 2),
      montoTotalMoneda: fijo(c.montoTotalMoneda, 2),
      creditoFiscal: fijo(multiplicar(c.montoTotalSujetoIva, dec('0.13')), 2),
    };
  }

  /** Código Único de Factura. */
  get cuf(): string {
    this.validar();
    const d = this.datos;
    return generarCuf({
      nit: d.emisor.nit,
      fechaEmision: this.fechaEmision,
      codigoSucursal: d.emisor.codigoSucursal ?? 0,
      modalidad: this.modalidad,
      tipoEmision: d.tipoEmision ?? 1,
      tipoFactura: d.tipoFactura ?? 1,
      codigoDocumentoSector: d.codigoDocumentoSector ?? 1,
      numeroFactura: d.numeroFactura,
      codigoPuntoVenta: d.emisor.codigoPuntoVenta ?? 0,
      codigoControl: d.codigoControl,
    });
  }

  get nombreRaiz(): string {
    return this.modalidad === 1 ? 'facturaElectronicaCompraVenta' : 'facturaComputarizadaCompraVenta';
  }

  /** Árbol XML sin firma, en el orden del esquema del SIN. */
  elemento(): Elemento {
    const c = this.calculado();
    const d = this.datos;
    const e = d.emisor;
    const nil = (nombre: string) => el(nombre, { 'xsi:nil': 'true' });
    const opt = (nombre: string, v: string | number | undefined | null): Elemento =>
      v === undefined || v === null || v === '' ? nil(nombre) : el(nombre, null, String(v));
    const v = (nombre: string, valor: string | number) => el(nombre, null, String(valor));

    const cabecera = el(
      'cabecera',
      null,
      v('nitEmisor', String(e.nit).replace(/^0+(?=\d)/, '')),
      v('razonSocialEmisor', e.razonSocial),
      v('municipio', e.municipio),
      opt('telefono', e.telefono),
      v('numeroFactura', d.numeroFactura),
      v('cuf', this.cuf),
      v('cufd', d.cufd),
      v('codigoSucursal', e.codigoSucursal ?? 0),
      v('direccion', e.direccion),
      v('codigoPuntoVenta', e.codigoPuntoVenta ?? 0),
      v('fechaEmision', this.fechaEmision),
      opt('nombreRazonSocial', d.cliente.nombreRazonSocial),
      v('codigoTipoDocumentoIdentidad', d.cliente.tipoDocumento),
      v('numeroDocumento', d.cliente.numeroDocumento),
      opt('complemento', d.cliente.complemento),
      v('codigoCliente', d.cliente.codigo),
      v('codigoMetodoPago', d.codigoMetodoPago ?? 1),
      opt('numeroTarjeta', d.numeroTarjeta),
      v('montoTotal', fijo(c.montoTotal, 2)),
      v('montoTotalSujetoIva', fijo(c.montoTotalSujetoIva, 2)),
      v('codigoMoneda', d.codigoMoneda ?? 1),
      v('tipoCambio', numeroFlexible(c.tipoCambio)),
      v('montoTotalMoneda', fijo(c.montoTotalMoneda, 2)),
      c.montoGiftCard ? v('montoGiftCard', fijo(c.montoGiftCard, 2)) : nil('montoGiftCard'),
      c.descuentoAdicional ? v('descuentoAdicional', fijo(c.descuentoAdicional, 2)) : nil('descuentoAdicional'),
      opt('codigoExcepcion', d.codigoExcepcion),
      opt('cafc', d.cafc),
      v('leyenda', d.leyenda),
      v('usuario', d.usuario),
      v('codigoDocumentoSector', d.codigoDocumentoSector ?? 1),
    );

    const detalles: Nodo[] = d.items.map((it, i) =>
      el(
        'detalle',
        null,
        v('actividadEconomica', it.actividadEconomica),
        v('codigoProductoSin', String(it.codigoProductoSin)),
        v('codigoProducto', it.codigoProducto),
        v('descripcion', it.descripcion),
        v('cantidad', numeroFlexible(c.cantidades[i])),
        v('unidadMedida', it.unidadMedida),
        v('precioUnitario', numeroFlexible(c.precios[i])),
        c.descuentos[i] ? v('montoDescuento', numeroFlexible(c.descuentos[i]!)) : nil('montoDescuento'),
        v('subTotal', fijo(c.subtotales[i], 2)),
        opt('numeroSerie', it.numeroSerie),
        opt('numeroImei', it.numeroImei),
      ),
    );

    return el(
      this.nombreRaiz,
      { 'xmlns:xsi': XSI, 'xsi:noNamespaceSchemaLocation': `${this.nombreRaiz}.xsd` },
      cabecera,
      ...detalles,
    );
  }

  /** XML sin firma. Es el que se entrega en la modalidad computarizada. */
  xml(): string {
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>${canonico(this.elemento())}`;
  }

  /**
   * XML firmado (modalidad electrónica): XMLDSig envolvente, RSA-SHA256,
   * con el certificado del emisor.
   */
  firmar(firmador: Firmador): string {
    if (this.modalidad !== 1) throw new Error('La modalidad computarizada (2) no lleva firma digital');
    const raiz = this.elemento();
    const ns = enAlcance(new Map(), raiz);
    agregarFirma(
      {
        algoritmo: 'RSA-SHA256',
        uri: '',
        objetivo: { ...raiz, hijos: [...raiz.hijos] },
        nsDelObjetivo: new Map(),
        contenedor: raiz,
        nsDelContenedor: ns,
        transformaciones: [ENVELOPED, C14N_COMENTARIOS],
        incluirKeyValue: false,
      },
      firmador,
    );
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>${canonico(raiz)}`;
  }

  /** Monto total en letras con el formato de factura boliviano: "Cincuenta 00/100 Bolivianos". */
  montoEnLetras(): string {
    return importe(this.totales.montoTotal, { pais: 'BO', formato: 'factura' });
  }

  /**
   * Dirección de verificación que va en el código QR de la representación gráfica.
   * `tamano` 1 es rollo y 2 es media página o carta.
   */
  urlVerificacion(opciones: { ambiente?: 'produccion' | 'piloto'; tamano?: 1 | 2 } = {}): string {
    const base = opciones.ambiente === 'piloto' ? 'https://pilotosiat.impuestos.gob.bo' : 'https://siat.impuestos.gob.bo';
    const nit = String(this.datos.emisor.nit).replace(/^0+(?=\d)/, '');
    return `${base}/consulta/QR?nit=${nit}&cuf=${this.cuf}&numero=${this.datos.numeroFactura}&t=${opciones.tamano ?? 1}`;
  }

  /** Entrega la factura a un transporte (por ejemplo, la nube de KHAMBASTECH). */
  async enviar(transporte: Transporte, opciones: { firmador?: Firmador } = {}): Promise<ResultadoEnvio> {
    let xml: string;
    let firmado = false;
    if (this.modalidad === 1 && opciones.firmador) {
      xml = this.firmar(opciones.firmador);
      firmado = true;
    } else {
      xml = this.xml();
    }
    const doc: DocumentoParaEnviar = {
      pais: 'BO',
      tipo: 'compra-venta',
      numero: this.datos.numeroFactura,
      identificador: this.cuf,
      xml,
      firmado,
    };
    return transporte.enviar(doc);
  }
}
