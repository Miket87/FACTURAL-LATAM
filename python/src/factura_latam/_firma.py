"""Firma XMLDSig con el certificado del propio usuario.

La firma va detrás de un protocolo (`Firmador`) para que el certificado pueda
quedarse en el equipo del usuario, en un token o HSM, o en un servicio de
custodia en la nube. `firmador_local` necesita el extra `factura-latam[firma]`
(paquete `cryptography`).
"""
from __future__ import annotations

import base64
import hashlib
import re
from dataclasses import dataclass
from typing import Dict, List, Optional, Protocol, Tuple

from ._xml import Elemento, canonico, el, en_alcance

DSIG = "http://www.w3.org/2000/09/xmldsig#"
C14N = "http://www.w3.org/TR/2001/REC-xml-c14n-20010315"
C14N_COMENTARIOS = "http://www.w3.org/TR/2001/REC-xml-c14n-20010315#WithComments"
ENVELOPED = "http://www.w3.org/2000/09/xmldsig#enveloped-signature"

_URI_FIRMA = {
    "RSA-SHA1": "http://www.w3.org/2000/09/xmldsig#rsa-sha1",
    "RSA-SHA256": "http://www.w3.org/2001/04/xmldsig-more#rsa-sha256",
}
_URI_DIGEST = {
    "RSA-SHA1": "http://www.w3.org/2000/09/xmldsig#sha1",
    "RSA-SHA256": "http://www.w3.org/2001/04/xmlenc#sha256",
}


class Firmador(Protocol):
    #: Certificado X.509 en base64 (DER), sin encabezados PEM.
    certificado: str
    #: (módulo, exponente) RSA en base64, para el KeyValue que pide el SII.
    clave_publica: Optional[Tuple[str, str]]

    def firmar(self, datos: bytes, algoritmo: str) -> bytes:
        """Firma los bytes con la llave privada (PKCS#1 v1.5). algoritmo: RSA-SHA1 o RSA-SHA256."""
        ...


def der_de_pem(pem: str) -> str:
    """Quita encabezados y saltos de línea de un PEM y deja el base64 del DER."""
    m = re.search(r"-----BEGIN CERTIFICATE-----(.+?)-----END CERTIFICATE-----", pem, re.S)
    if not m:
        raise ValueError("No se encontró un certificado PEM (-----BEGIN CERTIFICATE-----)")
    return re.sub(r"\s+", "", m.group(1))


def _b64_entero(n: int) -> str:
    return base64.b64encode(n.to_bytes((n.bit_length() + 7) // 8 or 1, "big")).decode("ascii")


@dataclass
class _FirmadorLocal:
    certificado: str
    clave_publica: Optional[Tuple[str, str]]
    _llave: object

    def firmar(self, datos: bytes, algoritmo: str) -> bytes:
        from cryptography.hazmat.primitives import hashes
        from cryptography.hazmat.primitives.asymmetric import padding

        h = hashes.SHA1() if algoritmo == "RSA-SHA1" else hashes.SHA256()
        return self._llave.sign(datos, padding.PKCS1v15(), h)  # type: ignore[attr-defined]


def firmador_local(llave_privada: str, certificado: str, contrasena: Optional[str] = None) -> Firmador:
    """Firmador con una llave (PEM, PKCS#1 o PKCS#8) y un certificado (PEM) del propio usuario."""
    try:
        from cryptography import x509
        from cryptography.hazmat.primitives.asymmetric import rsa
        from cryptography.hazmat.primitives.serialization import load_pem_private_key
    except ImportError as e:  # pragma: no cover
        raise ImportError("Para firmar instala el extra: pip install 'factura-latam[firma]'") from e
    llave = load_pem_private_key(llave_privada.encode(), contrasena.encode() if contrasena else None)
    cert = x509.load_pem_x509_certificate(certificado.encode())
    publica = cert.public_key()
    if not isinstance(publica, rsa.RSAPublicKey) or not isinstance(llave, rsa.RSAPrivateKey):
        raise ValueError("El certificado debe tener una llave RSA")
    n = publica.public_numbers()
    return _FirmadorLocal(der_de_pem(certificado), (_b64_entero(n.n), _b64_entero(n.e)), llave)


def agregar_firma(*, algoritmo: str, uri: str, objetivo: Elemento, ns_del_objetivo: Dict[str, str],
                  contenedor: Elemento, ns_del_contenedor: Dict[str, str], transformaciones: List[str],
                  incluir_key_value: bool, firmador: Firmador) -> Elemento:
    """Calcula y agrega un elemento <Signature> (XMLDSig) como último hijo del contenedor."""
    h = hashlib.sha1 if algoritmo == "RSA-SHA1" else hashlib.sha256
    digest = base64.b64encode(h(canonico(objetivo, ns_del_objetivo).encode("utf-8")).digest()).decode("ascii")

    signed_info = el(
        "SignedInfo", None,
        el("CanonicalizationMethod", {"Algorithm": C14N}),
        el("SignatureMethod", {"Algorithm": _URI_FIRMA[algoritmo]}),
        el("Reference", {"URI": uri},
           el("Transforms", None, *[el("Transform", {"Algorithm": t}) for t in transformaciones])
           if transformaciones else None,
           el("DigestMethod", {"Algorithm": _URI_DIGEST[algoritmo]}),
           el("DigestValue", None, digest)),
    )
    firma = el("Signature", {"xmlns": DSIG})
    ns_firma = en_alcance(ns_del_contenedor, firma)
    valor = base64.b64encode(firmador.firmar(canonico(signed_info, ns_firma).encode("utf-8"), algoritmo)).decode("ascii")

    key_value = None
    if incluir_key_value:
        if not firmador.clave_publica:
            raise ValueError("Este documento necesita el módulo y exponente RSA del certificado (clave_publica)")
        modulo, exponente = firmador.clave_publica
        key_value = el("KeyValue", None, el("RSAKeyValue", None, el("Modulus", None, modulo), el("Exponent", None, exponente)))

    firma.hijos.extend([
        signed_info,
        el("SignatureValue", None, valor),
        el("KeyInfo", None, key_value, el("X509Data", None, el("X509Certificate", None, firmador.certificado))),
    ])
    contenedor.hijos.append(firma)
    return firma
