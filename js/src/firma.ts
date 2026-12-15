/**
 * Firma XMLDSig con el certificado del propio usuario.
 *
 * La firma se hace detrás de una interfaz (`Firmador`) para que el
 * certificado pueda quedarse en el equipo del usuario, en un token o HSM,
 * o en un servicio de custodia en la nube.
 */
import { createHash, createPrivateKey, createPublicKey, sign } from 'node:crypto';
import { canonico, el, Elemento, enAlcance } from './xml.js';

export type AlgoritmoFirma = 'RSA-SHA1' | 'RSA-SHA256';

export interface Firmador {
  /** Certificado X.509 en base64 (DER), sin encabezados PEM. */
  readonly certificado: string;
  /** Módulo y exponente RSA en base64, para el KeyValue que pide el SII. */
  readonly clavePublica?: { modulo: string; exponente: string };
  /** Firma los bytes con la llave privada (PKCS#1 v1.5). */
  firmar(datos: Uint8Array, algoritmo: AlgoritmoFirma): Uint8Array;
}

export interface OpcionesFirmadorLocal {
  /** Llave privada RSA en PEM (PKCS#1 o PKCS#8). */
  llavePrivada: string;
  /** Certificado X.509 en PEM. */
  certificado: string;
  /** Contraseña de la llave, si viene cifrada. */
  contrasena?: string;
}

function base64DeUrl(s: string): string {
  const b = s.replace(/-/g, '+').replace(/_/g, '/');
  return b + '='.repeat((4 - (b.length % 4)) % 4);
}

/** Quita encabezados y saltos de línea de un PEM y deja el base64 del DER. */
export function derDePem(pem: string): string {
  const m = /-----BEGIN CERTIFICATE-----([\s\S]+?)-----END CERTIFICATE-----/.exec(pem);
  if (!m) throw new Error('No se encontró un certificado PEM (-----BEGIN CERTIFICATE-----)');
  return m[1].replace(/\s+/g, '');
}

/** Firmador que usa una llave y un certificado guardados por el propio usuario. */
export function firmadorLocal(opciones: OpcionesFirmadorLocal): Firmador {
  const llave = createPrivateKey({ key: opciones.llavePrivada, passphrase: opciones.contrasena });
  const publica = createPublicKey(opciones.certificado);
  const jwk = publica.export({ format: 'jwk' }) as { n?: string; e?: string; kty?: string };
  if (jwk.kty !== 'RSA' || !jwk.n || !jwk.e) throw new Error('El certificado debe tener una llave RSA');
  const certificado = derDePem(opciones.certificado);
  return {
    certificado,
    clavePublica: { modulo: base64DeUrl(jwk.n), exponente: base64DeUrl(jwk.e) },
    firmar(datos, algoritmo) {
      return sign(algoritmo === 'RSA-SHA1' ? 'sha1' : 'sha256', datos, llave);
    },
  };
}

export const DSIG = 'http://www.w3.org/2000/09/xmldsig#';
export const C14N = 'http://www.w3.org/TR/2001/REC-xml-c14n-20010315';
export const C14N_COMENTARIOS = 'http://www.w3.org/TR/2001/REC-xml-c14n-20010315#WithComments';
export const ENVELOPED = 'http://www.w3.org/2000/09/xmldsig#enveloped-signature';

const URI_FIRMA: Record<AlgoritmoFirma, string> = {
  'RSA-SHA1': 'http://www.w3.org/2000/09/xmldsig#rsa-sha1',
  'RSA-SHA256': 'http://www.w3.org/2001/04/xmldsig-more#rsa-sha256',
};
const URI_DIGEST: Record<AlgoritmoFirma, string> = {
  'RSA-SHA1': 'http://www.w3.org/2000/09/xmldsig#sha1',
  'RSA-SHA256': 'http://www.w3.org/2001/04/xmlenc#sha256',
};

export interface OpcionesXmlDsig {
  algoritmo: AlgoritmoFirma;
  /** "" para todo el documento, "#ID" para un elemento. */
  uri: string;
  /** Elemento que se resume (el documento entero o el elemento con ese ID). */
  objetivo: Elemento;
  /** Espacios de nombres que el objetivo hereda de sus ancestros. */
  nsDelObjetivo: Map<string, string>;
  /** Elemento donde se agrega la firma, como último hijo. */
  contenedor: Elemento;
  /** Espacios de nombres en alcance dentro del contenedor (incluidos los suyos). */
  nsDelContenedor: Map<string, string>;
  transformaciones: string[];
  incluirKeyValue: boolean;
}

/** Calcula y agrega un elemento <Signature> (XMLDSig) al contenedor. */
export function agregarFirma(opciones: OpcionesXmlDsig, firmador: Firmador): Elemento {
  const hash = opciones.algoritmo === 'RSA-SHA1' ? 'sha1' : 'sha256';
  const digest = createHash(hash).update(canonico(opciones.objetivo, opciones.nsDelObjetivo), 'utf8').digest('base64');

  const signedInfo = el(
    'SignedInfo',
    null,
    el('CanonicalizationMethod', { Algorithm: C14N }),
    el('SignatureMethod', { Algorithm: URI_FIRMA[opciones.algoritmo] }),
    el(
      'Reference',
      { URI: opciones.uri },
      opciones.transformaciones.length > 0 &&
        el('Transforms', null, ...opciones.transformaciones.map((t) => el('Transform', { Algorithm: t }))),
      el('DigestMethod', { Algorithm: URI_DIGEST[opciones.algoritmo] }),
      el('DigestValue', null, digest),
    ),
  );

  const firma = el('Signature', { xmlns: DSIG });
  const nsFirma = enAlcance(opciones.nsDelContenedor, firma);
  const bytes = Buffer.from(canonico(signedInfo, nsFirma), 'utf8');
  const valor = Buffer.from(firmador.firmar(bytes, opciones.algoritmo)).toString('base64');

  const keyValue =
    opciones.incluirKeyValue && firmador.clavePublica
      ? el(
          'KeyValue',
          null,
          el(
            'RSAKeyValue',
            null,
            el('Modulus', null, firmador.clavePublica.modulo),
            el('Exponent', null, firmador.clavePublica.exponente),
          ),
        )
      : undefined;
  if (opciones.incluirKeyValue && !firmador.clavePublica) {
    throw new Error('Este documento necesita el módulo y exponente RSA del certificado (clavePublica)');
  }

  firma.hijos.push(
    signedInfo,
    el('SignatureValue', null, valor),
    el('KeyInfo', null, keyValue, el('X509Data', null, el('X509Certificate', null, firmador.certificado))),
  );
  opciones.contenedor.hijos.push(firma);
  return firma;
}
