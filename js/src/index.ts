/**
 * factura-latam: arma, valida y firma facturas electrónicas de Latinoamérica.
 * Bolivia (SIN, SIAT) y Chile (SII, DTE) en esta versión.
 */
import { DatosBolivia, FacturaBolivia } from './paises/bolivia.js';
import { DatosChile, FacturaChile } from './paises/chile.js';

export const Factura = {
  /** Factura de compra y venta de Bolivia (SIAT). */
  bolivia(datos: DatosBolivia): FacturaBolivia {
    return new FacturaBolivia(datos);
  },
  /** Documento tributario electrónico de Chile (SII): 33, 34, 56 o 61. */
  chile(datos: DatosChile): FacturaChile {
    return new FacturaChile(datos);
  },
};

export { FacturaBolivia, digitoModulo11, generarCuf, fechaBolivia, paqueteSiat } from './paises/bolivia.js';
export type { DatosBolivia, EmisorBolivia, ClienteBolivia, ItemBolivia, TotalesBolivia, DatosCuf } from './paises/bolivia.js';
export {
  FacturaChile,
  leerCaf,
  validarRut,
  digitoRut,
  normalizarRut,
  fechaHoraChile,
  bytesLatin1,
  SII_DTE,
  TIPOS_DTE_CHILE,
} from './paises/chile.js';
export type { DatosChile, EmisorChile, ReceptorChile, ItemChile, ReferenciaChile, TotalesChile, Caf, TipoDteChile } from './paises/chile.js';
export { firmadorLocal, derDePem } from './firma.js';
export type { Firmador, AlgoritmoFirma, OpcionesFirmadorLocal } from './firma.js';
export { TransporteNube } from './transporte.js';
export type { Transporte, DocumentoParaEnviar, ResultadoEnvio, EstadoEnvio, OpcionesTransporteNube } from './transporte.js';
export { ErrorValidacion } from './comun.js';
export type { Problema } from './comun.js';
export type { Entrada } from './decimal.js';
export { leerXml, canonico } from './xml.js';
export type { Elemento, Nodo } from './xml.js';
export const VERSION = '0.1.0';
