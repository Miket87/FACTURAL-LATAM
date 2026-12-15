/**
 * Aritmética decimal exacta con BigInt. Los montos de una factura no pueden
 * pasar por números de coma flotante: 0,1 + 0,2 tiene que dar 0,3.
 */

/** Un número que se acepta como entrada: "1250.50", 1250.5 o 1250n. */
export type Entrada = string | number | bigint;

/** Valor = unidades / 10^escala. */
export interface Dec {
  readonly unidades: bigint;
  readonly escala: number;
}

const PATRON = /^([+-]?)(\d+)(?:\.(\d+))?$/;

export function dec(valor: Entrada | Dec): Dec {
  if (typeof valor === 'object' && valor !== null && 'unidades' in valor) return valor;
  if (typeof valor === 'bigint') return { unidades: valor, escala: 0 };
  let texto: string;
  if (typeof valor === 'number') {
    if (!Number.isFinite(valor)) throw new RangeError(`Número no válido: ${valor}`);
    texto = String(valor);
    if (/e/i.test(texto)) throw new RangeError(`Número fuera de rango, escríbelo como texto: ${valor}`);
  } else if (typeof valor === 'string') {
    texto = valor.trim();
  } else {
    throw new TypeError(`Se esperaba un número, se recibió ${typeof valor}`);
  }
  const m = PATRON.exec(texto);
  if (!m) throw new RangeError(`Número no válido: "${String(valor)}"`);
  const fraccion = m[3] ?? '';
  let unidades = BigInt(m[2] + fraccion);
  if (m[1] === '-') unidades = -unidades;
  return { unidades, escala: fraccion.length };
}

/** Acepta una entrada y dice si es un número válido, sin lanzar error. */
export function esNumero(valor: unknown): boolean {
  try {
    dec(valor as Entrada);
    return true;
  } catch {
    return false;
  }
}

function potencia(n: number): bigint {
  return 10n ** BigInt(n);
}

function alinear(a: Dec, b: Dec): [bigint, bigint, number] {
  const escala = Math.max(a.escala, b.escala);
  return [a.unidades * potencia(escala - a.escala), b.unidades * potencia(escala - b.escala), escala];
}

export function sumar(a: Dec, b: Dec): Dec {
  const [x, y, escala] = alinear(a, b);
  return { unidades: x + y, escala };
}

export function restar(a: Dec, b: Dec): Dec {
  const [x, y, escala] = alinear(a, b);
  return { unidades: x - y, escala };
}

export function multiplicar(a: Dec, b: Dec): Dec {
  return { unidades: a.unidades * b.unidades, escala: a.escala + b.escala };
}

export function comparar(a: Dec, b: Dec): number {
  const [x, y] = alinear(a, b);
  return x < y ? -1 : x > y ? 1 : 0;
}

export const CERO: Dec = { unidades: 0n, escala: 0 };

/** División entera con redondeo "mitad hacia arriba", alejándose del cero. */
function dividirRedondeando(num: bigint, den: bigint): bigint {
  const negativo = (num < 0n) !== (den < 0n);
  const n = num < 0n ? -num : num;
  const d = den < 0n ? -den : den;
  const q = (2n * n + d) / (2n * d);
  return negativo ? -q : q;
}

/** Redondea a `decimales` cifras, la mitad hacia arriba (como lo piden el SIN y el SII). */
export function redondear(a: Dec, decimales: number): Dec {
  if (a.escala <= decimales) return { unidades: a.unidades * potencia(decimales - a.escala), escala: decimales };
  return { unidades: dividirRedondeando(a.unidades, potencia(a.escala - decimales)), escala: decimales };
}

/** a / b redondeado a `decimales` cifras. */
export function dividir(a: Dec, b: Dec, decimales: number): Dec {
  if (b.unidades === 0n) throw new RangeError('División por cero');
  const num = a.unidades * potencia(b.escala + decimales);
  const den = b.unidades * potencia(a.escala);
  return { unidades: dividirRedondeando(num, den), escala: decimales };
}

/** Texto con exactamente `decimales` cifras: fijo(dec("5"), 2) === "5.00". */
export function fijo(a: Dec, decimales: number): string {
  const r = redondear(a, decimales);
  const negativo = r.unidades < 0n;
  let digitos = (negativo ? -r.unidades : r.unidades).toString();
  if (decimales > 0) {
    digitos = digitos.padStart(decimales + 1, '0');
    digitos = `${digitos.slice(0, -decimales)}.${digitos.slice(-decimales)}`;
  }
  return negativo ? `-${digitos}` : digitos;
}

/** Texto con las cifras justas, sin ceros de sobra: "2.50" queda "2.5". */
export function texto(a: Dec): string {
  let s = fijo(a, a.escala);
  if (s.includes('.')) s = s.replace(/0+$/, '').replace(/\.$/, '');
  return s === '-0' ? '0' : s;
}

/** Cuántas cifras decimales significativas tiene el número. */
export function decimalesUsados(a: Dec): number {
  const t = texto(a);
  const i = t.indexOf('.');
  return i < 0 ? 0 : t.length - i - 1;
}

export function esEntero(a: Dec): boolean {
  return decimalesUsados(a) === 0;
}
