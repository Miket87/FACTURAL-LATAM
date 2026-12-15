/**
 * Chile: documentos tributarios electrónicos (DTE) del SII.
 * Factura afecta (33), factura exenta (34), nota de débito (56) y nota de crédito (61).
 */
import { createPrivateKey, sign } from 'node:crypto';
import { importe } from 'aletras';
import { ErrorValidacion, Problema, Revision } from '../comun.js';
import { CERO, comparar, Dec, dec, Entrada, fijo, multiplicar, redondear, restar, sumar, texto } from '../decimal.js';
import { agregarFirma, C14N, Firmador } from '../firma.js';
import { DocumentoParaEnviar, ResultadoEnvio, Transporte } from '../transporte.js';
import { canonico, el, Elemento, hijo, leerXml, sinEspacios, textoDe } from '../xml.js';

export const SII_DTE = 'http://www.sii.cl/SiiDte';
export const TIPOS_DTE_CHILE = [33, 34, 56, 61] as const;
export type TipoDteChile = (typeof TIPOS_DTE_CHILE)[number];

/** Quita puntos y espacios y deja el RUT como "12345678-5". */
export function normalizarRut(rut: string | number): string {
  const s = String(rut).replace(/[.\s]/g, '').toUpperCase();
  if (s.includes('-')) return s.replace(/^0+(?=\d)/, '');
  return s.length > 1 ? `${s.slice(0, -1).replace(/^0+(?=\d)/, '')}-${s.slice(-1)}` : s;
}

/** Dígito verificador de un RUT (módulo 11, factores 2 a 7). */
export function digitoRut(cuerpo: string | number): string {
  const s = String(cuerpo);
  if (!/^\d+$/.test(s)) throw new RangeError('El cuerpo del RUT debe tener solo dígitos');
  let suma = 0;
  let factor = 2;
  for (let i = s.length - 1; i >= 0; i--) {
    suma += Number(s[i]) * factor;
    factor = factor === 7 ? 2 : factor + 1;
  }
  const r = 11 - (suma % 11);
  return r === 11 ? '0' : r === 10 ? 'K' : String(r);
}

export function validarRut(rut: string | number): boolean {
  const n = normalizarRut(rut);
  const m = /^(\d{1,8})-([\dK])$/.exec(n);
  return !!m && digitoRut(m[1]) === m[2];
}

export interface Caf {
  rutEmisor: string;
  razonSocial: string;
  tipo: number;
  desde: number;
  hasta: number;
  fechaAutorizacion: string;
  /** El elemento <CAF> tal como viene del SII, sin espacios entre etiquetas. */
  elemento: Elemento;
  /** Llave privada del CAF (RSASK) en PEM, con la que se firma el timbre. */
  llavePrivada: string;
}

/** Lee el archivo de folios (CAF) que entrega el SII. */
export function leerCaf(xml: string): Caf {
  const raiz = leerXml(xml);
  const caf = raiz.nombre === 'CAF' ? raiz : hijo(raiz, 'CAF');
  if (!caf) throw new Error('El archivo no tiene un elemento <CAF>');
  const da = hijo(caf, 'DA');
  const rng = da && hijo(da, 'RNG');
  const rsask = textoDe(hijo(raiz, 'RSASK')).trim();
  if (!da || !rng) throw new Error('El CAF no tiene DA o RNG');
  if (!rsask) throw new Error('El archivo no tiene la llave privada del CAF (RSASK)');
  return {
    rutEmisor: normalizarRut(textoDe(hijo(da, 'RE')).trim()),
    razonSocial: textoDe(hijo(da, 'RS')).trim(),
    tipo: Number(textoDe(hijo(da, 'TD')).trim()),
    desde: Number(textoDe(hijo(rng, 'D')).trim()),
    hasta: Number(textoDe(hijo(rng, 'H')).trim()),
    fechaAutorizacion: textoDe(hijo(da, 'FA')).trim(),
    elemento: sinEspacios(caf),
    llavePrivada: rsask,
  };
}

export interface EmisorChile {
  rut: string;
  razonSocial: string;
  giro: string;
  /** Código(s) de actividad económica, hasta 4. */
  acteco: number | number[];
  direccion: string;
  comuna: string;
  ciudad?: string;
  telefono?: string;
  correo?: string;
  /** Código de sucursal que asigna el SII. */
  codigoSucursal?: number;
}

export interface ReceptorChile {
  rut: string;
  razonSocial: string;
  giro: string;
  direccion: string;
  comuna: string;
  ciudad?: string;
  contacto?: string;
  correo?: string;
}

export interface ItemChile {
  nombre: string;
  descripcion?: string;
  cantidad?: Entrada;
  /** Unidad de medida, hasta 4 caracteres ("UN", "KG"). */
  unidad?: string;
  /** Precio unitario neto (sin IVA). */
  precioUnitario?: Entrada;
  descuento?: Entrada;
  /** Monto de la línea. Si no se da, se calcula como cantidad × precio − descuento. */
  monto?: Entrada;
  /** Línea exenta de IVA dentro de una factura afecta. */
  exento?: boolean;
  codigo?: { tipo: string; valor: string };
}

export interface ReferenciaChile {
  /** Tipo del documento referenciado ("33", "801" orden de compra, etc.). */
  tipoDocumento: string | number;
  folio: string | number;
  fecha: string;
  /** 1 anula, 2 corrige texto, 3 corrige montos. */
  codigo?: 1 | 2 | 3;
  razon?: string;
}

export interface DatosChile {
  tipo: TipoDteChile;
  folio: number;
  /** "AAAA-MM-DD" */
  fechaEmision: string;
  emisor: EmisorChile;
  receptor: ReceptorChile;
  items: ItemChile[];
  /** 1 contado, 2 crédito, 3 sin costo. */
  formaPago?: 1 | 2 | 3;
  fechaVencimiento?: string;
  referencias?: ReferenciaChile[];
  /** Tasa de IVA en porcentaje. Por defecto 19. */
  tasaIva?: Entrada;
}

export interface TotalesChile {
  montosItems: number[];
  montoNeto?: number;
  montoExento?: number;
  tasaIva?: string;
  iva?: number;
  montoTotal: number;
}

interface Calculo {
  cantidades: (Dec | undefined)[];
  precios: (Dec | undefined)[];
  descuentos: (Dec | undefined)[];
  montos: Dec[];
  neto: Dec;
  exento: Dec;
  tasa: Dec;
  iva: Dec;
  total: Dec;
}

const PATRON_FECHA = /^(\d{4})-(\d{2})-(\d{2})$/;
const PATRON_FECHA_HORA = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})$/;

function fechaValida(f: unknown): boolean {
  if (typeof f !== 'string') return false;
  const m = PATRON_FECHA.exec(f);
  if (!m) return false;
  const [a, mes, d] = m.slice(1, 4).map(Number);
  const t = new Date(Date.UTC(a, mes - 1, d));
  return t.getUTCFullYear() === a && t.getUTCMonth() === mes - 1 && t.getUTCDate() === d;
}

/** Fecha y hora de Chile continental (America/Santiago) en el formato del SII. */
export function fechaHoraChile(d: Date = new Date()): string {
  const partes = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Santiago',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(d);
  const v = (t: string) => partes.find((p) => p.type === t)!.value;
  return `${v('year')}-${v('month')}-${v('day')}T${v('hour')}:${v('minute')}:${v('second')}`;
}

function marcaDeTiempo(valor: string | Date | undefined): string {
  if (valor === undefined) return fechaHoraChile();
  if (valor instanceof Date) return fechaHoraChile(valor);
  if (!PATRON_FECHA_HORA.test(valor)) throw new RangeError('La marca de tiempo debe ser AAAA-MM-DDThh:mm:ss');
  return valor;
}

function primeros(s: string, n: number): string {
  return [...s].slice(0, n).join('');
}

const NO_LATIN1 = /[^\u0009\u000A\u000D -ÿ]/;

export class FacturaChile {
  readonly datos: DatosChile;
  private calculo?: Calculo;
  private listaProblemas: Problema[];
  private timbre?: Elemento;

  constructor(datos: DatosChile) {
    if (!datos || typeof datos !== 'object') throw new TypeError('Faltan los datos del documento');
    this.datos = datos;
    this.listaProblemas = this.revisar();
  }

  problemas(): Problema[] {
    return [...this.listaProblemas];
  }

  validar(): this {
    if (this.listaProblemas.length) throw new ErrorValidacion(this.listaProblemas);
    return this;
  }

  /** ID del elemento Documento, por ejemplo "F60T33". */
  get id(): string {
    return `F${this.datos.folio}T${this.datos.tipo}`;
  }

  private revisar(): Problema[] {
    const d = this.datos;
    const r = new Revision();
    const tipo = d.tipo;
    if (!TIPOS_DTE_CHILE.includes(tipo)) {
      r.agregar('TIPO_NO_SOPORTADO', 'tipo', 'Esta versión arma los tipos 33, 34, 56 y 61');
    }
    r.entero(d.folio, 'folio', { min: 1, max: 9999999999 });
    if (!fechaValida(d.fechaEmision)) r.agregar('FECHA_INVALIDA', 'fechaEmision', 'Debe ser una fecha real AAAA-MM-DD');
    if (d.fechaVencimiento !== undefined && !fechaValida(d.fechaVencimiento)) {
      r.agregar('FECHA_INVALIDA', 'fechaVencimiento', 'Debe ser una fecha real AAAA-MM-DD');
    }
    if (d.formaPago !== undefined && ![1, 2, 3].includes(d.formaPago)) {
      r.agregar('RANGO', 'formaPago', 'Debe ser 1 (contado), 2 (crédito) o 3 (sin costo)');
    }

    const e = d.emisor ?? ({} as EmisorChile);
    if (!validarRut(e.rut ?? '')) r.agregar('RUT_INVALIDO', 'emisor.rut', 'El RUT no es válido (revisa el dígito verificador)');
    r.texto(e.razonSocial, 'emisor.razonSocial', { max: 100 });
    r.texto(e.giro, 'emisor.giro', { max: 80 });
    const actecos = Array.isArray(e.acteco) ? e.acteco : [e.acteco];
    if (actecos.length < 1 || actecos.length > 4 || !actecos.every((a) => Number.isInteger(a) && a > 0 && a <= 999999)) {
      r.agregar('ACTECO_INVALIDO', 'emisor.acteco', 'Indica de 1 a 4 códigos de actividad económica de hasta 6 dígitos');
    }
    r.texto(e.direccion, 'emisor.direccion', { max: 70 });
    r.texto(e.comuna, 'emisor.comuna', { max: 20 });
    r.texto(e.ciudad, 'emisor.ciudad', { max: 20, opcional: true });
    r.texto(e.telefono, 'emisor.telefono', { max: 20, opcional: true });
    r.texto(e.correo, 'emisor.correo', { max: 80, opcional: true });
    r.entero(e.codigoSucursal, 'emisor.codigoSucursal', { min: 1, max: 999999999, opcional: true });

    const c = d.receptor ?? ({} as ReceptorChile);
    if (!validarRut(c.rut ?? '')) r.agregar('RUT_INVALIDO', 'receptor.rut', 'El RUT no es válido (revisa el dígito verificador)');
    r.texto(c.razonSocial, 'receptor.razonSocial', { max: 100 });
    r.texto(c.giro, 'receptor.giro', { max: 40 });
    r.texto(c.direccion, 'receptor.direccion', { max: 70 });
    r.texto(c.comuna, 'receptor.comuna', { max: 20 });
    r.texto(c.ciudad, 'receptor.ciudad', { max: 20, opcional: true });
    r.texto(c.contacto, 'receptor.contacto', { max: 80, opcional: true });
    r.texto(c.correo, 'receptor.correo', { max: 80, opcional: true });

    const tasa = r.numero(d.tasaIva ?? '19', 'tasaIva', { noNegativo: true, decimales: 2 });

    const items = Array.isArray(d.items) ? d.items : [];
    if (items.length === 0) r.agregar('SIN_ITEMS', 'items', 'El documento necesita al menos una línea');
    if (items.length > 60) r.agregar('DEMASIADOS_ITEMS', 'items', 'El SII admite hasta 60 líneas de detalle');
    const cantidades: (Dec | undefined)[] = [];
    const precios: (Dec | undefined)[] = [];
    const descuentos: (Dec | undefined)[] = [];
    const montos: Dec[] = [];
    let neto = CERO;
    let exento = CERO;
    let itemsOk = items.length > 0;
    items.forEach((it, i) => {
      const campo = `items[${i}]`;
      const x = it ?? ({} as ItemChile);
      r.texto(x.nombre, `${campo}.nombre`, { max: 80 });
      r.texto(x.descripcion, `${campo}.descripcion`, { max: 1000, opcional: true });
      r.texto(x.unidad, `${campo}.unidad`, { max: 4, opcional: true });
      if (x.codigo !== undefined) {
        r.texto(x.codigo?.tipo, `${campo}.codigo.tipo`, { max: 10 });
        r.texto(x.codigo?.valor, `${campo}.codigo.valor`, { max: 35 });
      }
      const presente = (v: unknown) => v !== undefined && v !== null && v !== '';
      const cant = r.numero(x.cantidad, `${campo}.cantidad`, { positivo: true, decimales: 6, opcional: true });
      const prec = r.numero(x.precioUnitario, `${campo}.precioUnitario`, { noNegativo: true, decimales: 6, opcional: true });
      const desc = r.numero(x.descuento, `${campo}.descuento`, { noNegativo: true, decimales: 0, opcional: true });
      const montoDado = r.numero(x.monto, `${campo}.monto`, { noNegativo: true, decimales: 0, opcional: true });
      if ((presente(x.cantidad) && !cant) || (presente(x.precioUnitario) && !prec) || (presente(x.descuento) && !desc) || (presente(x.monto) && !montoDado)) {
        itemsOk = false;
        return;
      }
      let monto: Dec;
      if (prec) {
        const bruto = multiplicar(cant ?? dec(1), prec);
        if (desc && comparar(desc, bruto) > 0) {
          r.agregar('DESCUENTO_EXCEDE', `${campo}.descuento`, 'El descuento no puede superar cantidad × precio');
          itemsOk = false;
          return;
        }
        monto = redondear(desc ? restar(bruto, desc) : bruto, 0);
        if (montoDado && comparar(montoDado, monto) !== 0) {
          r.agregar('MONTO_NO_CUADRA', `${campo}.monto`, `No coincide con cantidad × precio − descuento (${fijo(monto, 0)})`);
          itemsOk = false;
          return;
        }
      } else if (montoDado) {
        monto = redondear(montoDado, 0);
      } else {
        r.agregar('REQUERIDO', `${campo}.precioUnitario`, 'Indica el precio unitario o el monto de la línea');
        itemsOk = false;
        return;
      }
      cantidades.push(cant);
      precios.push(prec);
      descuentos.push(desc);
      montos.push(monto);
      if (tipo === 34 || x.exento) exento = sumar(exento, monto);
      else neto = sumar(neto, monto);
    });

    const refs = d.referencias ?? [];
    if (!Array.isArray(refs)) r.agregar('TIPO', 'referencias', 'Debe ser una lista');
    else {
      if (refs.length > 40) r.agregar('RANGO', 'referencias', 'El SII admite hasta 40 referencias');
      if ((tipo === 56 || tipo === 61) && !refs.some((x) => x && x.codigo !== undefined)) {
        r.agregar('NOTA_SIN_REFERENCIA', 'referencias', 'Una nota de crédito o débito debe referenciar el documento que modifica, con su código (1, 2 o 3)');
      }
      refs.forEach((x, i) => {
        const campo = `referencias[${i}]`;
        if (!/^[0-9A-Z]{1,3}$/.test(String(x?.tipoDocumento ?? ''))) r.agregar('RANGO', `${campo}.tipoDocumento`, 'Debe ser un código de tipo de documento de hasta 3 caracteres');
        if (!/^[\w-]{1,18}$/.test(String(x?.folio ?? ''))) r.agregar('RANGO', `${campo}.folio`, 'Debe tener entre 1 y 18 caracteres');
        if (!fechaValida(x?.fecha)) r.agregar('FECHA_INVALIDA', `${campo}.fecha`, 'Debe ser una fecha real AAAA-MM-DD');
        if (x?.codigo !== undefined && ![1, 2, 3].includes(x.codigo)) r.agregar('RANGO', `${campo}.codigo`, 'Debe ser 1, 2 o 3');
        r.texto(x?.razon, `${campo}.razon`, { max: 90, opcional: true });
      });
    }

    for (const p of textosDe(d)) {
      if (NO_LATIN1.test(p.valor)) {
        r.agregar('CARACTER_NO_LATIN1', p.campo, 'El SII usa ISO-8859-1: este texto tiene caracteres que esa codificación no tiene (emoji, comillas tipográficas, etc.)');
      }
    }

    if (itemsOk && tasa) {
      const esAfecto = tipo !== 34;
      const producto = multiplicar(neto, tasa);
      const ivaEntero = esAfecto ? redondear({ unidades: producto.unidades, escala: producto.escala + 2 }, 0) : CERO;
      if (tipo === 33 && comparar(neto, CERO) === 0) {
        r.agregar('SIN_MONTO_AFECTO', 'items', 'Una factura afecta (33) necesita al menos una línea afecta a IVA; si todo es exento usa el tipo 34');
      } else {
        this.calculo = {
          cantidades,
          precios,
          descuentos,
          montos,
          neto,
          exento,
          tasa,
          iva: ivaEntero,
          total: sumar(sumar(neto, exento), ivaEntero),
        };
      }
    }
    return r.problemas;
  }

  private calculado(): Calculo {
    this.validar();
    return this.calculo!;
  }

  get totales(): TotalesChile {
    const c = this.calculado();
    const n = (x: Dec) => Number(fijo(x, 0));
    const afecto = this.datos.tipo !== 34;
    return {
      montosItems: c.montos.map(n),
      montoNeto: afecto ? n(c.neto) : undefined,
      montoExento: comparar(c.exento, CERO) > 0 ? n(c.exento) : undefined,
      tasaIva: afecto ? texto(c.tasa) : undefined,
      iva: afecto ? n(c.iva) : undefined,
      montoTotal: n(c.total),
    };
  }

  /**
   * Agrega el timbre electrónico (TED) firmado con la llave del CAF.
   * `fecha` es la marca de tiempo del timbre; por defecto, ahora en Chile.
   */
  timbrar(caf: Caf | string, opciones: { fecha?: string | Date } = {}): this {
    this.validar();
    const k = typeof caf === 'string' ? leerCaf(caf) : caf;
    const d = this.datos;
    const r = new Revision();
    if (k.tipo !== d.tipo) r.agregar('CAF_TIPO', 'caf', `El CAF es para el tipo ${k.tipo} y el documento es tipo ${d.tipo}`);
    if (d.folio < k.desde || d.folio > k.hasta) r.agregar('CAF_RANGO', 'folio', `El folio ${d.folio} está fuera del rango del CAF (${k.desde} a ${k.hasta})`);
    if (k.rutEmisor !== normalizarRut(d.emisor.rut)) r.agregar('CAF_RUT', 'caf', 'El CAF pertenece a otro RUT emisor');
    r.lanzarSiHay();

    const t = this.totales;
    const dd = el(
      'DD',
      null,
      el('RE', null, normalizarRut(d.emisor.rut)),
      el('TD', null, String(d.tipo)),
      el('F', null, String(d.folio)),
      el('FE', null, d.fechaEmision),
      el('RR', null, normalizarRut(d.receptor.rut)),
      el('RSR', null, primeros(d.receptor.razonSocial, 40)),
      el('MNT', null, String(t.montoTotal)),
      el('IT1', null, primeros(d.items[0].nombre, 40)),
      k.elemento,
      el('TSTED', null, marcaDeTiempo(opciones.fecha)),
    );
    const llave = createPrivateKey(k.llavePrivada);
    const frmt = sign('sha1', Buffer.from(canonico(dd), 'latin1'), llave).toString('base64');
    this.timbre = el('TED', { version: '1.0' }, dd, el('FRMT', { algoritmo: 'SHA1withRSA' }, frmt));
    return this;
  }

  /** El timbre (TED) como texto, para dibujar el código PDF417 de la representación impresa. */
  ted(): string {
    if (!this.timbre) throw new Error('Primero timbra el documento con su CAF (timbrar)');
    return canonico(this.timbre);
  }

  private documento(tmstFirma: string): Elemento {
    const c = this.calculado();
    if (!this.timbre) throw new Error('Primero timbra el documento con su CAF (timbrar)');
    const d = this.datos;
    const e = d.emisor;
    const x = d.receptor;
    const t = this.totales;
    const v = (nombre: string, valor: string | number) => el(nombre, null, String(valor));
    const opt = (nombre: string, valor: string | number | undefined) =>
      valor === undefined || valor === '' ? undefined : v(nombre, valor);
    const actecos = Array.isArray(e.acteco) ? e.acteco : [e.acteco];

    const encabezado = el(
      'Encabezado',
      null,
      el(
        'IdDoc',
        null,
        v('TipoDTE', d.tipo),
        v('Folio', d.folio),
        v('FchEmis', d.fechaEmision),
        opt('FmaPago', d.formaPago),
        opt('FchVenc', d.fechaVencimiento),
      ),
      el(
        'Emisor',
        null,
        v('RUTEmisor', normalizarRut(e.rut)),
        v('RznSoc', e.razonSocial),
        v('GiroEmis', e.giro),
        opt('Telefono', e.telefono),
        opt('CorreoEmisor', e.correo),
        actecos.map((a) => v('Acteco', a)),
        opt('CdgSIISucur', e.codigoSucursal),
        v('DirOrigen', e.direccion),
        v('CmnaOrigen', e.comuna),
        opt('CiudadOrigen', e.ciudad),
      ),
      el(
        'Receptor',
        null,
        v('RUTRecep', normalizarRut(x.rut)),
        v('RznSocRecep', x.razonSocial),
        v('GiroRecep', x.giro),
        opt('Contacto', x.contacto),
        opt('CorreoRecep', x.correo),
        v('DirRecep', x.direccion),
        v('CmnaRecep', x.comuna),
        opt('CiudadRecep', x.ciudad),
      ),
      el(
        'Totales',
        null,
        opt('MntNeto', t.montoNeto),
        opt('MntExe', t.montoExento),
        opt('TasaIVA', t.tasaIva),
        opt('IVA', t.iva),
        v('MntTotal', t.montoTotal),
      ),
    );

    const detalles = d.items.map((it, i) =>
      el(
        'Detalle',
        null,
        v('NroLinDet', i + 1),
        it.codigo && el('CdgItem', null, v('TpoCodigo', it.codigo.tipo), v('VlrCodigo', it.codigo.valor)),
        d.tipo !== 34 && it.exento ? v('IndExe', 1) : undefined,
        v('NmbItem', it.nombre),
        opt('DscItem', it.descripcion),
        c.cantidades[i] ? v('QtyItem', texto(c.cantidades[i]!)) : undefined,
        opt('UnmdItem', it.unidad),
        c.precios[i] ? v('PrcItem', texto(c.precios[i]!)) : undefined,
        c.descuentos[i] ? v('DescuentoMonto', fijo(c.descuentos[i]!, 0)) : undefined,
        v('MontoItem', fijo(c.montos[i], 0)),
      ),
    );

    const referencias = (d.referencias ?? []).map((ref, i) =>
      el(
        'Referencia',
        null,
        v('NroLinRef', i + 1),
        v('TpoDocRef', String(ref.tipoDocumento)),
        v('FolioRef', String(ref.folio)),
        v('FchRef', ref.fecha),
        opt('CodRef', ref.codigo),
        opt('RazonRef', ref.razon),
      ),
    );

    return el(
      'Documento',
      { ID: this.id },
      encabezado,
      detalles,
      referencias,
      this.timbre,
      v('TmstFirma', tmstFirma),
    );
  }

  /** DTE sin firma (útil para revisar). Para enviarlo al SII hay que firmarlo. */
  xml(opciones: { tmstFirma?: string | Date } = {}): string {
    const dte = el('DTE', { xmlns: SII_DTE, version: '1.0' }, this.documento(marcaDeTiempo(opciones.tmstFirma)));
    return `<?xml version="1.0" encoding="ISO-8859-1"?>${canonico(dte)}`;
  }

  /** DTE firmado con el certificado del emisor (XMLDSig, RSA-SHA1, como pide el SII). */
  firmar(firmador: Firmador, opciones: { tmstFirma?: string | Date } = {}): string {
    const documento = this.documento(marcaDeTiempo(opciones.tmstFirma));
    const dte = el('DTE', { xmlns: SII_DTE, version: '1.0' }, documento);
    const ns = new Map([['', SII_DTE]]);
    agregarFirma(
      {
        algoritmo: 'RSA-SHA1',
        uri: `#${this.id}`,
        objetivo: documento,
        nsDelObjetivo: ns,
        contenedor: dte,
        nsDelContenedor: ns,
        transformaciones: [C14N],
        incluirKeyValue: true,
      },
      firmador,
    );
    return `<?xml version="1.0" encoding="ISO-8859-1"?>${canonico(dte)}`;
  }

  /** Monto total en letras: "CIENTO DIECINUEVE MIL PESOS". */
  montoEnLetras(): string {
    return importe(this.totales.montoTotal, { pais: 'CL', formato: 'factura' });
  }

  async enviar(transporte: Transporte, opciones: { firmador?: Firmador; tmstFirma?: string | Date } = {}): Promise<ResultadoEnvio> {
    const firmado = !!opciones.firmador;
    const xml = opciones.firmador ? this.firmar(opciones.firmador, opciones) : this.xml(opciones);
    const doc: DocumentoParaEnviar = {
      pais: 'CL',
      tipo: String(this.datos.tipo),
      numero: this.datos.folio,
      identificador: this.id,
      xml,
      firmado,
    };
    return transporte.enviar(doc);
  }
}

/** Pasa el XML de un DTE a bytes ISO-8859-1, la codificación que declara. */
export function bytesLatin1(xml: string): Buffer {
  if (NO_LATIN1.test(xml)) throw new RangeError('El XML tiene caracteres fuera de ISO-8859-1');
  return Buffer.from(xml, 'latin1');
}

function textosDe(d: DatosChile): Array<{ campo: string; valor: string }> {
  const salida: Array<{ campo: string; valor: string }> = [];
  const agregar = (campo: string, v: unknown) => {
    if (typeof v === 'string') salida.push({ campo, valor: v });
  };
  for (const [k, v] of Object.entries(d.emisor ?? {})) agregar(`emisor.${k}`, v);
  for (const [k, v] of Object.entries(d.receptor ?? {})) agregar(`receptor.${k}`, v);
  (Array.isArray(d.items) ? d.items : []).forEach((it, i) => {
    agregar(`items[${i}].nombre`, it?.nombre);
    agregar(`items[${i}].descripcion`, it?.descripcion);
    agregar(`items[${i}].unidad`, it?.unidad);
  });
  (Array.isArray(d.referencias) ? d.referencias : []).forEach((x, i) => agregar(`referencias[${i}].razon`, x?.razon));
  return salida;
}

