import { comparar, CERO, dec, Dec, decimalesUsados, Entrada } from './decimal.js';

/** Un problema encontrado al validar. `codigo` es el mismo en TypeScript y Python. */
export interface Problema {
  codigo: string;
  campo: string;
  mensaje: string;
}

export class ErrorValidacion extends Error {
  readonly problemas: Problema[];
  constructor(problemas: Problema[]) {
    const lista = problemas.map((p) => `- ${p.campo}: ${p.mensaje}`).join('\n');
    super(`La factura tiene ${problemas.length} problema(s):\n${lista}`);
    this.name = 'ErrorValidacion';
    this.problemas = problemas;
  }
}

/** Junta problemas mientras se revisan los datos. */
export class Revision {
  readonly problemas: Problema[] = [];

  agregar(codigo: string, campo: string, mensaje: string): void {
    this.problemas.push({ codigo, campo, mensaje });
  }

  texto(valor: unknown, campo: string, opciones: { max?: number; opcional?: boolean } = {}): boolean {
    if (valor === undefined || valor === null || valor === '') {
      if (!opciones.opcional) this.agregar('REQUERIDO', campo, 'Es obligatorio');
      return false;
    }
    if (typeof valor !== 'string') {
      this.agregar('TIPO', campo, 'Debe ser texto');
      return false;
    }
    if (valor.trim() === '') {
      this.agregar('REQUERIDO', campo, 'No puede estar en blanco');
      return false;
    }
    if (tieneControl(valor)) {
      this.agregar('CARACTER_INVALIDO', campo, 'Tiene caracteres de control que el XML no admite');
      return false;
    }
    if (opciones.max !== undefined && [...valor].length > opciones.max) {
      this.agregar('LARGO', campo, `Tiene ${[...valor].length} caracteres y el máximo es ${opciones.max}`);
      return false;
    }
    return true;
  }

  entero(valor: unknown, campo: string, opciones: { min?: number; max?: number; opcional?: boolean } = {}): boolean {
    if (valor === undefined || valor === null || valor === '') {
      if (!opciones.opcional) this.agregar('REQUERIDO', campo, 'Es obligatorio');
      return false;
    }
    if (typeof valor !== 'number' || !Number.isSafeInteger(valor)) {
      this.agregar('TIPO', campo, 'Debe ser un número entero');
      return false;
    }
    if (opciones.min !== undefined && valor < opciones.min) {
      this.agregar('RANGO', campo, `Debe ser ${opciones.min} o más`);
      return false;
    }
    if (opciones.max !== undefined && valor > opciones.max) {
      this.agregar('RANGO', campo, `Debe ser ${opciones.max} o menos`);
      return false;
    }
    return true;
  }

  /** Revisa un número decimal. Devuelve el valor o undefined si no sirve. */
  numero(
    valor: unknown,
    campo: string,
    opciones: { decimales?: number; positivo?: boolean; noNegativo?: boolean; opcional?: boolean } = {},
  ): Dec | undefined {
    if (valor === undefined || valor === null || valor === '') {
      if (!opciones.opcional) this.agregar('REQUERIDO', campo, 'Es obligatorio');
      return undefined;
    }
    let d: Dec;
    try {
      d = dec(valor as Entrada);
    } catch {
      this.agregar('NUMERO', campo, `No es un número válido: ${String(valor)}`);
      return undefined;
    }
    if (opciones.decimales !== undefined && decimalesUsados(d) > opciones.decimales) {
      this.agregar('DECIMALES', campo, `Admite hasta ${opciones.decimales} decimales`);
      return undefined;
    }
    if (opciones.positivo && comparar(d, CERO) <= 0) {
      this.agregar('RANGO', campo, 'Debe ser mayor que cero');
      return undefined;
    }
    if (opciones.noNegativo && comparar(d, CERO) < 0) {
      this.agregar('RANGO', campo, 'No puede ser negativo');
      return undefined;
    }
    return d;
  }

  lanzarSiHay(): void {
    if (this.problemas.length) throw new ErrorValidacion(this.problemas);
  }
}

/** Rechaza caracteres de control que ningún esquema acepta. */
export function tieneControl(s: string): boolean {
  return /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/.test(s);
}
