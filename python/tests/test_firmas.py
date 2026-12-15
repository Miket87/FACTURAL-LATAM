"""Comprueba las firmas con herramientas independientes (lxml para C14N y cryptography),
para no confiar solo en nuestro propio serializador canónico."""
import base64
import copy
import hashlib

import pytest
from apoyo import CASOS, leer
from cryptography import x509
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import padding
from cryptography.hazmat.primitives.serialization import load_pem_public_key
from lxml import etree

DS = "{http://www.w3.org/2000/09/xmldsig#}"
CERT = x509.load_pem_x509_certificate(leer("firma-certificado.pem").encode())
CAF_PUBLICA = load_pem_public_key(leer("caf-publica.pem").encode())


def c14n(nodo, comentarios=False) -> bytes:
    """C14N 1.0 inclusiva de un subárbol con lxml.

    libxml2 2.14 escribe xmlns="" de más en los nietos cuando canoniza un subárbol
    que hereda un espacio de nombres por defecto. Para evitarlo se copia el subárbol
    como raíz de un documento nuevo, con todos los espacios de nombres en alcance.
    """
    raiz = etree.Element(nodo.tag, attrib=dict(nodo.attrib), nsmap=nodo.nsmap)
    raiz.text = nodo.text
    for h in nodo:
        raiz.append(copy.deepcopy(h))
    return etree.tostring(raiz, method="c14n", exclusive=False, with_comments=comentarios)


def revisar_firma(raiz, objetivo, hash_, comentarios):
    firma = raiz.find(f"{DS}Signature")
    assert firma is not None and firma is raiz[-1]
    si = firma.find(f"{DS}SignedInfo")
    digest = base64.b64encode(hash_(c14n(objetivo, comentarios)).digest()).decode()
    assert si.findtext(f"{DS}Reference/{DS}DigestValue") == digest
    valor = base64.b64decode(firma.findtext(f"{DS}SignatureValue"))
    algoritmo = hashes.SHA1() if hash_ is hashlib.sha1 else hashes.SHA256()
    CERT.public_key().verify(valor, c14n(si), padding.PKCS1v15(), algoritmo)  # lanza si no cuadra
    assert firma.findtext(f"{DS}KeyInfo/{DS}X509Data/{DS}X509Certificate") == "".join(
        leer("firma-certificado.pem").split("-----")[2].split())


BOLIVIA = [c for c in CASOS["bolivia"] if c.get("xmlFirmado")]
CHILE = [c for c in CASOS["chile"] if c.get("xmlFirmado")]


@pytest.mark.parametrize("caso", BOLIVIA, ids=lambda c: c["nombre"])
def test_firma_bolivia_envolvente(caso):
    raiz = etree.fromstring(caso["xmlFirmado"].encode("utf-8"))
    sin_firma = etree.fromstring(caso["xmlFirmado"].encode("utf-8"))
    sin_firma.remove(sin_firma.find(f"{DS}Signature"))
    revisar_firma(raiz, sin_firma, hashlib.sha256, comentarios=True)
    # El XML sin firma es el mismo documento que se firmó.
    assert c14n(sin_firma) == c14n(etree.fromstring(caso["xml"].encode("utf-8")))


@pytest.mark.parametrize("caso", CHILE, ids=lambda c: c["nombre"])
def test_firma_chile_y_timbre(caso):
    raiz = etree.fromstring(caso["xmlFirmado"].encode("latin-1"))
    sii = "{http://www.sii.cl/SiiDte}"
    documento = raiz.find(f"{sii}Documento")
    assert documento.get("ID") == caso["id"]
    revisar_firma(raiz, documento, hashlib.sha1, comentarios=False)
    rsa = raiz.find(f"{DS}Signature/{DS}KeyInfo/{DS}KeyValue/{DS}RSAKeyValue")
    n = int.from_bytes(base64.b64decode(rsa.findtext(f"{DS}Modulus")), "big")
    assert n == CERT.public_key().public_numbers().n

    # Timbre: FRMT es SHA1withRSA del DD sin espacio de nombres, en ISO-8859-1, con la llave del CAF.
    ted = etree.fromstring(caso["ted"])
    dd = ted.find("DD")
    frmt = base64.b64decode(ted.findtext("FRMT"))
    CAF_PUBLICA.verify(frmt, c14n(dd).decode("utf-8").encode("latin-1"), padding.PKCS1v15(), hashes.SHA1())
    # El timbre del documento es el mismo que entrega ted().
    ted_doc = documento.find(f"{sii}TED")
    assert ted_doc.findtext(f"{sii}FRMT") == ted.findtext("FRMT")
    assert ted_doc.findtext(f"{sii}DD/{sii}MNT") == str(caso["totales"]["montoTotal"])
