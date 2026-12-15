"""Validación compartida. Los códigos de problema son los mismos que en TypeScript."""
from __future__ import annotations

import re
from dataclasses import dataclass
from decimal import Decimal
from typing import List, Optional

from ._decimal import CERO, dec, decimales_usados


@dataclass(frozen=True)
class Problema:
    codigo: str
    campo: str
    mensaje: str


class ErrorValidacion(ValueError):
    def __init__(self, problemas: List[Problema]):
        lista = "\n".join(f"- {p.campo}: {p.mensaje}" for p in problemas)
        super().__init__(f"La factura tiene {len(problemas)} problema(s):\n{lista}")
        self.problemas = list(problemas)


_CONTROL = re.compile("[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]")


def tiene_control(s: str) -> bool:
    return bool(_CONTROL.search(s))


def vacio(v: object) -> bool:
    return v is None or v == ""


def es_entero(v: object) -> bool:
    return isinstance(v, int) and not isinstance(v, bool) and abs(v) <= 2**53 - 1


class Revision:
    def __init__(self) -> None:
        self.problemas: List[Problema] = []

    def agregar(self, codigo: str, campo: str, mensaje: str) -> None:
        self.problemas.append(Problema(codigo, campo, mensaje))

    def texto(self, valor: object, campo: str, *, max: Optional[int] = None, opcional: bool = False) -> bool:
        if vacio(valor):
            if not opcional:
                self.agregar("REQUERIDO", campo, "Es obligatorio")
            return False
        if not isinstance(valor, str):
            self.agregar("TIPO", campo, "Debe ser texto")
            return False
        if valor.strip() == "":
            self.agregar("REQUERIDO", campo, "No puede estar en blanco")
            return False
        if tiene_control(valor):
            self.agregar("CARACTER_INVALIDO", campo, "Tiene caracteres de control que el XML no admite")
            return False
        if max is not None and len(valor) > max:
            self.agregar("LARGO", campo, f"Tiene {len(valor)} caracteres y el máximo es {max}")
            return False
        return True

    def entero(self, valor: object, campo: str, *, min: Optional[int] = None, max: Optional[int] = None,
               opcional: bool = False) -> bool:
        if vacio(valor):
            if not opcional:
                self.agregar("REQUERIDO", campo, "Es obligatorio")
            return False
        if not es_entero(valor):
            self.agregar("TIPO", campo, "Debe ser un número entero")
            return False
        assert isinstance(valor, int)
        if min is not None and valor < min:
            self.agregar("RANGO", campo, f"Debe ser {min} o más")
            return False
        if max is not None and valor > max:
            self.agregar("RANGO", campo, f"Debe ser {max} o menos")
            return False
        return True

    def numero(self, valor: object, campo: str, *, decimales: Optional[int] = None, positivo: bool = False,
               no_negativo: bool = False, opcional: bool = False) -> Optional[Decimal]:
        if vacio(valor):
            if not opcional:
                self.agregar("REQUERIDO", campo, "Es obligatorio")
            return None
        try:
            d = dec(valor)
        except (TypeError, ValueError):
            self.agregar("NUMERO", campo, f"No es un número válido: {valor}")
            return None
        if decimales is not None and decimales_usados(d) > decimales:
            self.agregar("DECIMALES", campo, f"Admite hasta {decimales} decimales")
            return None
        if positivo and d <= CERO:
            self.agregar("RANGO", campo, "Debe ser mayor que cero")
            return None
        if no_negativo and d < CERO:
            self.agregar("RANGO", campo, "No puede ser negativo")
            return None
        return d

    def lanzar_si_hay(self) -> None:
        if self.problemas:
            raise ErrorValidacion(self.problemas)
