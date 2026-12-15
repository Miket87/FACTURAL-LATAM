"""Envío de documentos a la autoridad tributaria.

La librería no habla directamente con el SIN ni con el SII: entrega el XML
listo a un `Transporte`. `TransporteNube` es el cliente del servicio de
KHAMBASTECH, que se encarga de los códigos diarios, folios, reintentos,
contingencia y almacenamiento. Cualquiera puede escribir su propio transporte.
"""
from __future__ import annotations

import base64
import json
import urllib.error
import urllib.request
from dataclasses import dataclass, field
from typing import Any, Callable, Dict, List, Optional, Protocol, Tuple

ESTADOS = ("aceptado", "observado", "rechazado", "pendiente")


@dataclass
class DocumentoParaEnviar:
    pais: str  # "BO" o "CL"
    tipo: str
    numero: int
    identificador: str
    xml: str
    firmado: bool


@dataclass
class ResultadoEnvio:
    estado: str
    mensajes: List[str] = field(default_factory=list)
    codigo: Optional[str] = None
    seguimiento: Optional[str] = None
    respuesta: Any = None


class Transporte(Protocol):
    def enviar(self, documento: DocumentoParaEnviar) -> ResultadoEnvio: ...


#: (url, cabeceras, cuerpo) -> (código HTTP, cuerpo de la respuesta)
FuncionPost = Callable[[str, Dict[str, str], bytes], Tuple[int, bytes]]


def _post_urllib(url: str, cabeceras: Dict[str, str], cuerpo: bytes) -> Tuple[int, bytes]:
    req = urllib.request.Request(url, data=cuerpo, headers=cabeceras, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            return r.status, r.read()
    except urllib.error.HTTPError as e:
        return e.code, e.read()


class TransporteNube:
    """Cliente del servicio en la nube. El contrato está en el README."""

    def __init__(self, url: str, api_key: str, post: Optional[FuncionPost] = None):
        if not url:
            raise ValueError("TransporteNube necesita la url del servicio")
        if not api_key:
            raise ValueError("TransporteNube necesita una api_key")
        self.url = url.rstrip("/")
        self._api_key = api_key
        self._post = post or _post_urllib

    def enviar(self, documento: DocumentoParaEnviar) -> ResultadoEnvio:
        cuerpo = {
            "pais": documento.pais,
            "tipo": documento.tipo,
            "numero": documento.numero,
            "identificador": documento.identificador,
            "firmado": documento.firmado,
            "xml": base64.b64encode(documento.xml.encode("utf-8")).decode("ascii"),
        }
        estado_http, bruto = self._post(
            f"{self.url}/v1/documentos",
            {"authorization": f"Bearer {self._api_key}", "content-type": "application/json",
             "accept": "application/json"},
            json.dumps(cuerpo, separators=(",", ":")).encode("utf-8"),
        )
        try:
            datos = json.loads(bruto.decode("utf-8")) or {}
            if not isinstance(datos, dict):
                datos = {}
        except (ValueError, UnicodeDecodeError):
            datos = {}
        estado = datos.get("estado") if datos.get("estado") in ESTADOS else None
        mensajes = datos.get("mensajes")
        codigo = datos.get("codigo") if isinstance(datos.get("codigo"), str) else None
        if not (200 <= estado_http < 300) or estado is None:
            return ResultadoEnvio(
                estado="rechazado",
                codigo=codigo or f"HTTP_{estado_http}",
                mensajes=[str(m) for m in mensajes] if isinstance(mensajes, list) else [f"El servicio respondió {estado_http}"],
                respuesta=datos,
            )
        seguimiento = datos.get("seguimiento")
        return ResultadoEnvio(
            estado=estado,
            codigo=codigo,
            mensajes=[str(m) for m in mensajes] if isinstance(mensajes, list) else [],
            seguimiento=seguimiento if isinstance(seguimiento, str) else None,
            respuesta=datos,
        )
