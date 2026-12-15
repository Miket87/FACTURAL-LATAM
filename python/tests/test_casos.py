"""La versión Python debe dar exactamente lo mismo que la TypeScript (fixtures/casos.json)."""
from dataclasses import asdict

import pytest
from apoyo import CASOS, campo_snake, claves_snake, leer

from factura_latam import Factura, firmador_local, generar_cuf, validar_rut

FIRMADOR = firmador_local(leer("firma-llave.pem"), leer("firma-certificado.pem"))
TS = CASOS["marcaDeTiempo"]


def sin_nulos(d):
    return {k: v for k, v in d.items() if v is not None}


@pytest.mark.parametrize("caso", CASOS["cufOficial"], ids=lambda c: c["cuf"][:12])
def test_cuf_oficial_del_sin(caso):
    assert generar_cuf(**claves_snake(caso["datos"])) == caso["cuf"]


@pytest.mark.parametrize("rut,valido", CASOS["rut"])
def test_rut(rut, valido):
    assert validar_rut(rut) is valido


@pytest.mark.parametrize("caso", CASOS["bolivia"], ids=lambda c: c["nombre"])
def test_bolivia(caso):
    f = Factura.bolivia(claves_snake(caso["datos"]))
    if "problemas" in caso:
        assert [f"{p.codigo}:{p.campo}" for p in f.problemas()] == [campo_snake(p) for p in caso["problemas"]]
        return
    assert f.problemas() == []
    assert asdict(f.totales) == claves_snake(caso["totales"])
    assert f.cuf == caso["cuf"]
    assert f.monto_en_letras() == caso["letras"]
    assert f.url_verificacion() == caso["qr"]
    assert f.xml() == caso["xml"]
    if caso["xmlFirmado"] is not None:
        assert f.firmar(FIRMADOR) == caso["xmlFirmado"]


@pytest.mark.parametrize("caso", CASOS["chile"], ids=lambda c: c["nombre"])
def test_chile(caso):
    f = Factura.chile(claves_snake(caso["datos"]))
    if "problemas" in caso:
        assert [f"{p.codigo}:{p.campo}" for p in f.problemas()] == [campo_snake(p) for p in caso["problemas"]]
        return
    assert f.problemas() == []
    if "problemasCaf" in caso:
        with pytest.raises(Exception) as e:
            f.timbrar(leer(caso["caf"]), fecha=TS)
        assert [f"{p.codigo}:{p.campo}" for p in e.value.problemas] == caso["problemasCaf"]
        return
    f.timbrar(leer(caso["caf"]), fecha=TS)
    assert sin_nulos(asdict(f.totales)) == claves_snake(caso["totales"])
    assert f.id == caso["id"]
    assert f.monto_en_letras() == caso["letras"]
    assert f.ted() == caso["ted"]
    assert f.xml(tmst_firma=TS) == caso["xml"]
    assert f.firmar(FIRMADOR, tmst_firma=TS) == caso["xmlFirmado"]
