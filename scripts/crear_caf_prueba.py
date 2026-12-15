"""Crea un CAF FALSO para pruebas, con la llave fixtures/claves-prueba/caf-llave.pem.

No sirve ante el SII: su firma FRMA no es la del SII. Solo existe para que las
pruebas puedan timbrar documentos sin un CAF real.
"""
import base64
import sys
from pathlib import Path

from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding

base = Path(__file__).resolve().parent.parent / "fixtures" / "claves-prueba"


def entero_b64(n: int) -> str:
    return base64.b64encode(n.to_bytes((n.bit_length() + 7) // 8, "big")).decode()


def crear(rut: str, razon: str, tipo: int, desde: int, hasta: int) -> str:
    llave_pem = (base / "caf-llave.pem").read_text()
    llave = serialization.load_pem_private_key(llave_pem.encode(), None)
    pub = llave.public_key().public_numbers()
    publica = (base / "caf-publica.pem").read_text()
    da = (f"<DA><RE>{rut}</RE><RS>{razon}</RS><TD>{tipo}</TD><RNG><D>{desde}</D><H>{hasta}</H></RNG>"
          f"<FA>2026-12-01</FA><RSAPK><M>{entero_b64(pub.n)}</M><E>{entero_b64(pub.e)}</E></RSAPK><IDK>100</IDK></DA>")
    frma = base64.b64encode(llave.sign(da.encode("latin-1"), padding.PKCS1v15(), hashes.SHA1())).decode()
    return (f'<?xml version="1.0"?>\n<AUTORIZACION>\n<CAF version="1.0">\n{da}\n'
            f'<FRMA algoritmo="SHA1withRSA">{frma}</FRMA>\n</CAF>\n'
            f"<RSASK>{llave_pem.strip()}\n</RSASK>\n<RSAPUBK>{publica.strip()}\n</RSAPUBK>\n</AUTORIZACION>\n")


if __name__ == "__main__":
    rut = sys.argv[1] if len(sys.argv) > 1 else "76000001-K"
    for tipo in (33, 34, 56, 61):
        (base / f"caf-prueba-{tipo}.xml").write_text(crear(rut, "EMPRESA DE PRUEBA SPA", tipo, 1, 1000))
    print("CAF de prueba creados en", base)
