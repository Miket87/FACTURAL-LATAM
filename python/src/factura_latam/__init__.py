"""factura-latam: arma, valida y firma facturas electrónicas de Bolivia (SIN) y Chile (SII)."""
from __future__ import annotations

from typing import Any, Mapping

from ._comun import ErrorValidacion, Problema
from ._firma import Firmador, der_de_pem, firmador_local
from ._transporte import DocumentoParaEnviar, ResultadoEnvio, Transporte, TransporteNube
from ._xml import canonico, leer_xml
from .paises.bolivia import (FacturaBolivia, TotalesBolivia, digito_modulo11, fecha_bolivia, generar_cuf,
                             paquete_siat)
from .paises.chile import (SII_DTE, TIPOS_DTE_CHILE, Caf, FacturaChile, TotalesChile, bytes_latin1, digito_rut,
                           fecha_hora_chile, leer_caf, normalizar_rut, validar_rut)

__version__ = "0.1.0"


class Factura:
    """Punto de entrada: Factura.bolivia({...}) o Factura.chile({...})."""

    @staticmethod
    def bolivia(datos: Mapping[str, Any]) -> FacturaBolivia:
        return FacturaBolivia(datos)

    @staticmethod
    def chile(datos: Mapping[str, Any]) -> FacturaChile:
        return FacturaChile(datos)


__all__ = [
    "Factura", "FacturaBolivia", "FacturaChile", "TotalesBolivia", "TotalesChile", "Caf",
    "ErrorValidacion", "Problema", "Firmador", "firmador_local", "der_de_pem",
    "Transporte", "TransporteNube", "DocumentoParaEnviar", "ResultadoEnvio",
    "digito_modulo11", "generar_cuf", "fecha_bolivia", "paquete_siat",
    "leer_caf", "validar_rut", "digito_rut", "normalizar_rut", "fecha_hora_chile", "bytes_latin1",
    "SII_DTE", "TIPOS_DTE_CHILE", "canonico", "leer_xml", "__version__",
]
