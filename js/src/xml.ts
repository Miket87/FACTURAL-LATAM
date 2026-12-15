/**
 * XML mínimo: un árbol propio, un serializador en forma canónica (C14N 1.0
 * inclusiva, sin comentarios) y un lector pequeño para archivos como el CAF.
 *
 * Toda factura se escribe ya en forma canónica. Así lo que se firma es
 * exactamente lo que se entrega, sin depender de una librería XML externa.
 */

export interface Elemento {
  nombre: string;
  /** Pares [nombre, valor] en el orden en que se escribieron. Incluye xmlns. */
  atributos: Array<[string, string]>;
  hijos: Nodo[];
}

export type Nodo = Elemento | string;

type Hijo = Nodo | Hijo[] | undefined | null | false;

/** Crea un elemento. Los atributos con valor undefined se omiten. */
export function el(
  nombre: string,
  atributos: Record<string, string | number | undefined> | null = null,
  ...hijos: Hijo[]
): Elemento {
  const lista: Array<[string, string]> = [];
  if (atributos) {
    for (const [k, v] of Object.entries(atributos)) if (v !== undefined) lista.push([k, String(v)]);
  }
  return { nombre, atributos: lista, hijos: aplanarHijos(hijos) };
}

function aplanarHijos(hijos: Hijo[]): Nodo[] {
  const salida: Nodo[] = [];
  for (const h of hijos) {
    if (h === undefined || h === null || h === false) continue;
    if (Array.isArray(h)) salida.push(...aplanarHijos(h));
    else salida.push(h);
  }
  return salida;
}

export function esElemento(n: Nodo): n is Elemento {
  return typeof n !== 'string';
}

/** Primer hijo con ese nombre (sin prefijo). */
export function hijo(e: Elemento, nombre: string): Elemento | undefined {
  return e.hijos.find((h): h is Elemento => esElemento(h) && local(h.nombre) === nombre);
}

export function hijos(e: Elemento, nombre: string): Elemento[] {
  return e.hijos.filter((h): h is Elemento => esElemento(h) && local(h.nombre) === nombre);
}

/** Texto contenido en el elemento, de todos sus descendientes. */
export function textoDe(e: Elemento | undefined): string {
  if (!e) return '';
  return e.hijos.map((h) => (typeof h === 'string' ? h : textoDe(h))).join('');
}

export function atributo(e: Elemento, nombre: string): string | undefined {
  return e.atributos.find(([k]) => k === nombre)?.[1];
}

function local(nombre: string): string {
  const i = nombre.indexOf(':');
  return i < 0 ? nombre : nombre.slice(i + 1);
}

function prefijo(nombre: string): string {
  const i = nombre.indexOf(':');
  return i < 0 ? '' : nombre.slice(0, i);
}

/** Quita el texto que es solo espacio entre etiquetas, como pide el SII para el DD y el CAF. */
export function sinEspacios(e: Elemento): Elemento {
  const conElementos = e.hijos.some(esElemento);
  const nuevos: Nodo[] = [];
  for (const h of e.hijos) {
    if (typeof h === 'string') {
      if (conElementos && h.trim() === '') continue;
      nuevos.push(h);
    } else {
      nuevos.push(sinEspacios(h));
    }
  }
  return { nombre: e.nombre, atributos: e.atributos.map(([k, v]) => [k, v] as [string, string]), hijos: nuevos };
}

// ---------- forma canónica ----------

function escaparTexto(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\r/g, '&#xD;');
}

function escaparAtributo(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/"/g, '&quot;')
    .replace(/\t/g, '&#x9;')
    .replace(/\n/g, '&#xA;')
    .replace(/\r/g, '&#xD;');
}

/** Espacios de nombres (prefijo → URI) que declara el propio elemento. */
export function declaraciones(e: Elemento): Map<string, string> {
  const m = new Map<string, string>();
  for (const [k, v] of e.atributos) {
    if (k === 'xmlns') m.set('', v);
    else if (k.startsWith('xmlns:')) m.set(k.slice(6), v);
  }
  return m;
}

/** Une los espacios de nombres heredados con los del elemento. */
export function enAlcance(heredados: Map<string, string>, e: Elemento): Map<string, string> {
  const m = new Map(heredados);
  for (const [p, u] of declaraciones(e)) m.set(p, u);
  return m;
}

function compararTexto(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Serializa un elemento en forma canónica C14N 1.0 inclusiva.
 * `heredados` son los espacios de nombres que el elemento recibe de sus
 * ancestros: en C14N inclusiva se escriben en el elemento que encabeza el
 * fragmento firmado.
 */
export function canonico(e: Elemento, heredados: Map<string, string> = new Map()): string {
  const partes: string[] = [];
  escribir(e, heredados, new Map(), partes);
  return partes.join('');
}

function escribir(e: Elemento, heredados: Map<string, string>, escritos: Map<string, string>, salida: string[]): void {
  const alcance = enAlcance(heredados, e);
  const nuevosNs: Array<[string, string]> = [];
  for (const [p, u] of alcance) {
    if (p === 'xml') continue;
    const anterior = escritos.has(p) ? escritos.get(p)! : '';
    if (p === '' && u === '' && anterior === '') continue;
    if (!escritos.has(p) || anterior !== u) {
      if (p !== '' && u === '') continue;
      nuevosNs.push([p, u]);
    }
  }
  nuevosNs.sort((a, b) => compararTexto(a[0], b[0]));

  const comunes: Array<[string, string, string, string]> = [];
  for (const [k, v] of e.atributos) {
    if (k === 'xmlns' || k.startsWith('xmlns:')) continue;
    const p = prefijo(k);
    const uri = p === '' ? '' : alcance.get(p);
    if (uri === undefined) throw new Error(`Prefijo sin declarar: ${k}`);
    comunes.push([uri, local(k), k, v]);
  }
  comunes.sort((a, b) => compararTexto(a[0], b[0]) || compararTexto(a[1], b[1]));

  salida.push('<', e.nombre);
  for (const [p, u] of nuevosNs) salida.push(' ', p === '' ? 'xmlns' : `xmlns:${p}`, '="', escaparAtributo(u), '"');
  for (const [, , k, v] of comunes) salida.push(' ', k, '="', escaparAtributo(v), '"');
  salida.push('>');

  const escritosHijos = new Map(escritos);
  for (const [p, u] of nuevosNs) escritosHijos.set(p, u);
  for (const h of e.hijos) {
    if (typeof h === 'string') salida.push(escaparTexto(h));
    else escribir(h, alcance, escritosHijos, salida);
  }
  salida.push('</', e.nombre, '>');
}

// ---------- lector ----------

const ENTIDADES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function decodificar(s: string): string {
  return s.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (todo, ent: string) => {
    if (ent[0] === '#') {
      const cp = ent[1] === 'x' ? parseInt(ent.slice(2), 16) : parseInt(ent.slice(1), 10);
      return String.fromCodePoint(cp);
    }
    const v = ENTIDADES[ent];
    if (v === undefined) throw new Error(`Entidad XML desconocida: ${todo}`);
    return v;
  });
}

/**
 * Lee un documento XML sencillo (sin DTD). Pensado para archivos que se
 * reciben de la autoridad, como el CAF del SII. Normaliza los saltos de línea.
 */
export function leerXml(xml: string): Elemento {
  const s = xml.replace(/\r\n?/g, '\n');
  let i = 0;
  const pila: Elemento[] = [];
  let raiz: Elemento | undefined;

  const agregarTexto = (t: string) => {
    if (!t) return;
    const padre = pila[pila.length - 1];
    if (!padre) {
      if (t.trim() !== '') throw new Error('Texto fuera del elemento raíz');
      return;
    }
    const ultimo = padre.hijos[padre.hijos.length - 1];
    if (typeof ultimo === 'string') padre.hijos[padre.hijos.length - 1] = ultimo + t;
    else padre.hijos.push(t);
  };

  while (i < s.length) {
    const lt = s.indexOf('<', i);
    if (lt < 0) {
      agregarTexto(decodificar(s.slice(i)));
      break;
    }
    if (lt > i) agregarTexto(decodificar(s.slice(i, lt)));
    if (s.startsWith('<?', lt)) {
      const fin = s.indexOf('?>', lt);
      if (fin < 0) throw new Error('Instrucción sin cerrar');
      i = fin + 2;
    } else if (s.startsWith('<!--', lt)) {
      const fin = s.indexOf('-->', lt);
      if (fin < 0) throw new Error('Comentario sin cerrar');
      i = fin + 3;
    } else if (s.startsWith('<![CDATA[', lt)) {
      const fin = s.indexOf(']]>', lt);
      if (fin < 0) throw new Error('CDATA sin cerrar');
      agregarTexto(s.slice(lt + 9, fin));
      i = fin + 3;
    } else if (s.startsWith('<!', lt)) {
      throw new Error('No se aceptan DTD ni declaraciones <! en el XML');
    } else if (s[lt + 1] === '/') {
      const fin = s.indexOf('>', lt);
      const nombre = s.slice(lt + 2, fin).trim();
      const abierto = pila.pop();
      if (!abierto || abierto.nombre !== nombre) throw new Error(`Etiqueta de cierre inesperada: ${nombre}`);
      i = fin + 1;
    } else {
      const m = /^<([A-Za-z_][\w.:-]*)/.exec(s.slice(lt, lt + 200));
      if (!m) throw new Error(`XML mal formado cerca de la posición ${lt}`);
      const e: Elemento = { nombre: m[1], atributos: [], hijos: [] };
      let j = lt + m[0].length;
      const patronAtr = /\s*([A-Za-z_][\w.:-]*)\s*=\s*("([^"]*)"|'([^']*)')/y;
      for (;;) {
        patronAtr.lastIndex = j;
        const a = patronAtr.exec(s);
        if (!a) break;
        e.atributos.push([a[1], decodificar((a[3] ?? a[4]).replace(/[\t\n]/g, ' '))]);
        j = patronAtr.lastIndex;
      }
      while (/\s/.test(s[j] ?? '')) j++;
      const vacio = s[j] === '/';
      if (vacio) j++;
      if (s[j] !== '>') throw new Error(`XML mal formado en <${e.nombre}>`);
      i = j + 1;
      const padre = pila[pila.length - 1];
      if (padre) padre.hijos.push(e);
      else if (raiz) throw new Error('Hay más de un elemento raíz');
      else raiz = e;
      if (!vacio) pila.push(e);
    }
  }
  if (pila.length) throw new Error(`Falta cerrar <${pila[pila.length - 1].nombre}>`);
  if (!raiz) throw new Error('XML vacío');
  return raiz;
}
