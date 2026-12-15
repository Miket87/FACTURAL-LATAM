"""Aritmética decimal exacta: los montos de una factura no pasan por float."""
from __future__ import annotations

import re
from decimal import ROUND_HALF_UP, Decimal

_PATRON = re.compile(r"^([+-]?)(\d+)(?:\.(\d+))?$")

CERO = Decimal(0)


def dec(valor: object) -> Decimal:
    """Convierte "1250.50", 1250.5, 1250 o Decimal a Decimal. Rechaza lo demás."""
    if isinstance(valor, bool):
        raise TypeError("Se esperaba un número, se recibió un booleano")
    if isinstance(valor, Decimal):
        if not valor.is_finite():
            raise ValueError(f"Número no válido: {valor}")
        texto = format(valor, "f")
    elif isinstance(valor, int):
        return Decimal(valor)
    elif isinstance(valor, float):
        if valor != valor or valor in (float("inf"), float("-inf")):
            raise ValueError(f"Número no válido: {valor}")
        texto = repr(valor)
        if "e" in texto.lower():
            raise ValueError(f"Número fuera de rango, escríbelo como texto: {valor}")
    elif isinstance(valor, str):
        texto = valor.strip()
    else:
        raise TypeError(f"Se esperaba un número, se recibió {type(valor).__name__}")
    m = _PATRON.match(texto)
    if not m:
        raise ValueError(f'Número no válido: "{valor}"')
    return Decimal(texto)


def redondear(d: Decimal, decimales: int) -> Decimal:
    """Redondea la mitad hacia arriba, alejándose del cero."""
    return d.quantize(Decimal(1).scaleb(-decimales), rounding=ROUND_HALF_UP)


def dividir(a: Decimal, b: Decimal, decimales: int) -> Decimal:
    if b == 0:
        raise ZeroDivisionError("División por cero")
    # Se calcula con precisión de sobra antes de redondear.
    from decimal import localcontext

    with localcontext() as ctx:
        ctx.prec = 100
        return redondear(a / b, decimales)


def fijo(d: Decimal, decimales: int) -> str:
    return format(redondear(d, decimales), "f")


def texto(d: Decimal) -> str:
    s = format(d, "f")
    if "." in s:
        s = s.rstrip("0").rstrip(".")
    return "0" if s in ("-0", "") else s


def decimales_usados(d: Decimal) -> int:
    t = texto(d)
    return 0 if "." not in t else len(t) - t.index(".") - 1
