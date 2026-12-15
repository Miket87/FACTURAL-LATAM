import base64
import gzip
import hashlib
import json
from datetime import datetime, timezone
from decimal import Decimal

import pytest
from apoyo import CASOS, claves_snake, leer

from factura_latam import (DocumentoParaEnviar, ErrorValidacion, Factura, TransporteNube, bytes_latin1, canonico,
                           digito_modulo11, digito_rut, fecha_bolivia, fecha_hora_chile, leer_caf, leer_xml,
                           normalizar_rut, paquete_siat)
from factura_latam._decimal import dec, dividir, redondear


def test_decimal_exacto():
    assert dec("0.1") + dec("0.2") == Decimal("0.3")
    assert redondear(dec("2.345"), 2) == Decimal("2.35")
    assert redondear(dec("-2.345"), 2) == Decimal("-2.35")
    assert dividir(dec("10"), dec("3"), 2) == Decimal("3.33")
    with pytest.raises(ValueError):
        dec("1e5")
    with pytest.raises(TypeError):
        dec(True)


def test_modulo11_y_rut():
    assert digito_modulo11("0") == "0"
    assert digito_rut("76000001") == "9"
    assert normalizar_rut("76.000.001-9") == "76000001-9"
    assert normalizar_rut("0760000019") == "76000001-9"


def test_canonico():
    e = leer_xml('<a xmlns="urn:x" z="1" b="&quot;2&quot;"><b>&lt;&amp;&gt;</b><c/><!-- fuera --></a>')
    assert canonico(e) == '<a xmlns="urn:x" b="&quot;2&quot;" z="1"><b>&lt;&amp;&gt;</b><c></c></a>'
    with pytest.raises(ValueError):
        leer_xml('<!DOCTYPE a [<!ENTITY x "y">]><a>&x;</a>')


def test_fechas():
    assert fecha_bolivia(datetime(2026, 12, 15, 4, 0, 0, 123000, tzinfo=timezone.utc)) == "2026-12-15T00:00:00.123"
    assert fecha_hora_chile(datetime(2026, 7, 1, 16, 0, tzinfo=timezone.utc)) == "2026-07-01T12:00:00"
    assert fecha_hora_chile(datetime(2026, 12, 1, 16, 0, tzinfo=timezone.utc)) == "2026-12-01T13:00:00"


def test_paquete_siat():
    p = paquete_siat("<a>ñ</a>")
    crudo = base64.b64decode(p["archivo"])
    assert gzip.decompress(crudo).decode("utf-8") == "<a>ñ</a>"
    assert p["hash_archivo"] == hashlib.sha256(crudo).hexdigest()


def test_validar_lanza():
    f = Factura.bolivia({})
    with pytest.raises(ErrorValidacion) as e:
        f.validar()
    assert any(p.codigo == "REQUERIDO" for p in e.value.problemas)
    with pytest.raises(ErrorValidacion):
        _ = f.cuf


def test_computarizada_no_se_firma():
    caso = next(c for c in CASOS["bolivia"] if c.get("xml") and c["xmlFirmado"] is None)
    f = Factura.bolivia(claves_snake(caso["datos"]))
    with pytest.raises(ValueError):
        f.firmar(None)  # type: ignore[arg-type]


def test_caf_y_latin1():
    caf = leer_caf(leer("caf-prueba-33.xml").encode("latin-1"))
    assert (caf.rut_emisor, caf.tipo, caf.desde, caf.hasta) == ("76000001-9", 33, 1, 1000)
    assert bytes_latin1("<a>ñ</a>") == "<a>ñ</a>".encode("latin-1")
    with pytest.raises(ValueError):
        bytes_latin1("<a>€</a>")


class _Post:
    def __init__(self, estado, cuerpo):
        self.estado, self.cuerpo, self.llamadas = estado, cuerpo, []

    def __call__(self, url, cabeceras, cuerpo):
        self.llamadas.append((url, cabeceras, json.loads(cuerpo)))
        return self.estado, json.dumps(self.cuerpo).encode()


def test_transporte_nube():
    post = _Post(200, {"estado": "aceptado", "codigo": "908", "mensajes": ["ok"], "seguimiento": "T-1"})
    t = TransporteNube("https://api.ejemplo.test/", "clave", post=post)
    r = t.enviar(DocumentoParaEnviar("BO", "compra-venta", 1, "CUF", "<a>ñ</a>", True))
    assert (r.estado, r.codigo, r.seguimiento) == ("aceptado", "908", "T-1")
    url, cab, cuerpo = post.llamadas[0]
    assert url == "https://api.ejemplo.test/v1/documentos"
    assert cab["authorization"] == "Bearer clave"
    assert base64.b64decode(cuerpo["xml"]).decode() == "<a>ñ</a>"

    malo = TransporteNube("https://api.ejemplo.test", "clave", post=_Post(500, {}))
    r = malo.enviar(DocumentoParaEnviar("CL", "33", 1, "F1T33", "<a/>", False))
    assert (r.estado, r.codigo) == ("rechazado", "HTTP_500")


def test_enviar_usa_transporte():
    caso = CASOS["bolivia"][0]
    f = Factura.bolivia(claves_snake(caso["datos"]))

    class Guardar:
        doc = None

        def enviar(self, doc):
            Guardar.doc = doc
            from factura_latam import ResultadoEnvio
            return ResultadoEnvio("pendiente")

    assert f.enviar(Guardar()).estado == "pendiente"
    assert Guardar.doc.identificador == caso["cuf"] and Guardar.doc.firmado is False
