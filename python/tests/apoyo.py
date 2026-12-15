"""Lee los casos compartidos con TypeScript (fixtures/casos.json) y pasa sus claves a snake_case."""
import json
import re
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]
FIXTURES = RAIZ / "fixtures"
CLAVES = FIXTURES / "claves-prueba"


def snake(nombre: str) -> str:
    return re.sub(r"(?<=[a-z0-9])([A-Z])", r"_\1", nombre).lower()


def claves_snake(v):
    if isinstance(v, dict):
        return {snake(k): claves_snake(x) for k, x in v.items()}
    if isinstance(v, list):
        return [claves_snake(x) for x in v]
    return v


def campo_snake(problema: str) -> str:
    """'DESCUENTO_EXCEDE:items[0].montoDescuento' -> 'DESCUENTO_EXCEDE:items[0].monto_descuento'."""
    codigo, campo = problema.split(":", 1)
    return codigo + ":" + ".".join(re.sub(r"^([A-Za-z]+)", lambda m: snake(m.group(1)), p) for p in campo.split("."))


CASOS = json.loads((FIXTURES / "casos.json").read_text(encoding="utf-8"))


def leer(nombre: str) -> str:
    return (CLAVES / nombre).read_text(encoding="latin-1")
