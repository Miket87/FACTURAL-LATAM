/**
 * Envío de documentos a la autoridad tributaria.
 *
 * La librería no habla directamente con el SIN ni con el SII: entrega el XML
 * listo a un `Transporte`. `TransporteNube` es el cliente del servicio de
 * KHAMBASTECH, que se encarga de los códigos diarios, folios, reintentos,
 * contingencia y almacenamiento. Cualquiera puede escribir su propio transporte.
 */

export interface DocumentoParaEnviar {
  pais: 'BO' | 'CL';
  /** Tipo de documento: "compra-venta" en Bolivia, el código DTE en Chile ("33"). */
  tipo: string;
  /** Número de factura (Bolivia) o folio (Chile). */
  numero: number;
  /** CUF en Bolivia; ID del documento en Chile. */
  identificador: string;
  xml: string;
  firmado: boolean;
}

export type EstadoEnvio = 'aceptado' | 'observado' | 'rechazado' | 'pendiente';

export interface ResultadoEnvio {
  estado: EstadoEnvio;
  /** Código que devuelve la autoridad o el servicio. */
  codigo?: string;
  mensajes: string[];
  /** Identificador para consultar el estado después (track ID, código de recepción). */
  seguimiento?: string;
  /** Respuesta completa, sin procesar. */
  respuesta?: unknown;
}

export interface Transporte {
  enviar(documento: DocumentoParaEnviar): Promise<ResultadoEnvio>;
}

type FuncionFetch = (
  url: string,
  init: { method: string; headers: Record<string, string>; body: string },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export interface OpcionesTransporteNube {
  /** Dirección base de la API, por ejemplo la que entregue tu cuenta. */
  url: string;
  apiKey: string;
  /** Para pruebas o entornos sin fetch global. */
  fetch?: FuncionFetch;
}

/**
 * Cliente del servicio en la nube. Envía el XML y devuelve el resultado
 * normalizado. El contrato está en el README ("Contrato del servicio en la nube").
 */
export class TransporteNube implements Transporte {
  private readonly url: string;
  private readonly apiKey: string;
  private readonly fetchFn: FuncionFetch;

  constructor(opciones: OpcionesTransporteNube) {
    if (!opciones?.url) throw new Error('TransporteNube necesita la url del servicio');
    if (!opciones.apiKey) throw new Error('TransporteNube necesita una apiKey');
    this.url = opciones.url.replace(/\/+$/, '');
    this.apiKey = opciones.apiKey;
    const global = (globalThis as { fetch?: FuncionFetch }).fetch;
    const f = opciones.fetch ?? global;
    if (!f) throw new Error('No hay fetch disponible: pasa uno en las opciones');
    this.fetchFn = f;
  }

  async enviar(documento: DocumentoParaEnviar): Promise<ResultadoEnvio> {
    const cuerpo = {
      pais: documento.pais,
      tipo: documento.tipo,
      numero: documento.numero,
      identificador: documento.identificador,
      firmado: documento.firmado,
      xml: Buffer.from(documento.xml, 'utf8').toString('base64'),
    };
    const r = await this.fetchFn(`${this.url}/v1/documentos`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${this.apiKey}`,
        'content-type': 'application/json',
        accept: 'application/json',
      },
      body: JSON.stringify(cuerpo),
    });
    let datos: Record<string, unknown> = {};
    try {
      datos = ((await r.json()) ?? {}) as Record<string, unknown>;
    } catch {
      datos = {};
    }
    const estados: EstadoEnvio[] = ['aceptado', 'observado', 'rechazado', 'pendiente'];
    const estado = estados.includes(datos.estado as EstadoEnvio) ? (datos.estado as EstadoEnvio) : undefined;
    if (!r.ok || !estado) {
      return {
        estado: 'rechazado',
        codigo: typeof datos.codigo === 'string' ? datos.codigo : `HTTP_${r.status}`,
        mensajes: Array.isArray(datos.mensajes) ? datos.mensajes.map(String) : [`El servicio respondió ${r.status}`],
        respuesta: datos,
      };
    }
    return {
      estado,
      codigo: typeof datos.codigo === 'string' ? datos.codigo : undefined,
      mensajes: Array.isArray(datos.mensajes) ? datos.mensajes.map(String) : [],
      seguimiento: typeof datos.seguimiento === 'string' ? datos.seguimiento : undefined,
      respuesta: datos,
    };
  }
}
