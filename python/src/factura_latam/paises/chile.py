"""Chile: documentos tributarios electrónicos (DTE) del SII.

Factura afecta (33), factura exenta (34), nota de débito (56) y nota de crédito (61).
Los datos van en un diccionario con claves en snake_case; ver el README.
"""
from __future__ import annotations

import base64
import re
from dataclasses import dataclass
from datetime import date, datetime
from decimal import Decimal, localcontext
from typing import Any, Dict, List, Mapping, Optional, Tuple, Union

from .._comun import ErrorValidacion, Problema, Revision, es_entero, vacio
from .._decimal import CERO, fijo, redondear, texto
from .._firma import C14N, Firmador, agregar_firma
from .._transporte import DocumentoParaEnviar, ResultadoEnvio, Transporte
from .._xml import Elemento, canonico, el, hijo, leer_xml, sin_espacios, texto_de

SII_DTE = "http://www.sii.cl/SiiDte"
TIPOS_DTE_CHILE = (33, 34, 56, 61)
_ENCABEZADO = '<?xml version="1.0" encoding="ISO-8859-1"?>'
_PATRON_FECHA = re.compile(r"^(\d{4})-(\d{2})-(\d{2})$")
_PATRON_FECHA_HORA = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$")
_NO_LATIN1 = re.compile("[^\t\n\r -ÿ]")


def normalizar_rut(rut: Union[str, int]) -> str:
    """Quita puntos y espacios y deja el RUT como "12345678-5"."""
    s = re.sub(r"[.\s]", "", str(rut)).upper()
    if "-" in s:
        return re.sub(r"^0+(?=\d)", "", s)
    return f"{re.sub(r'^0+(?=\d)', '', s[:-1])}-{s[-1]}" if len(s) > 1 else s


def digito_rut(cuerpo: Union[str, int]) -> str:
    """Dígito verificador de un RUT (módulo 11, factores 2 a 7)."""
    s = str(cuerpo)
    if not re.fullmatch(r"\d+", s):
        raise ValueError("El cuerpo del RUT debe tener solo dígitos")
    suma, factor = 0, 2
    for c in reversed(s):
        suma += int(c) * factor
        factor = 2 if factor == 7 else factor + 1
    r = 11 - suma % 11
    return "0" if r == 11 else "K" if r == 10 else str(r)


def validar_rut(rut: Union[str, int, None]) -> bool:
    if rut is None:
        return False
    m = re.fullmatch(r"(\d{1,8})-([\dK])", normalizar_rut(rut))
    return bool(m) and digito_rut(m.group(1)) == m.group(2)


@dataclass
class Caf:
    rut_emisor: str
    razon_social: str
    tipo: int
    desde: int
    hasta: int
    fecha_autorizacion: str
    #: El elemento <CAF> tal como viene del SII, sin espacios entre etiquetas.
    elemento: Elemento
    #: Llave privada del CAF (RSASK) en PEM, con la que se firma el timbre.
    llave_privada: str


def leer_caf(xml: Union[str, bytes]) -> Caf:
    """Lee el archivo de folios (CAF) que entrega el SII (bytes en ISO-8859-1 o texto)."""
    if isinstance(xml, bytes):
        xml = xml.decode("latin-1")
    raiz = leer_xml(xml)
    caf = raiz if raiz.nombre == "CAF" else hijo(raiz, "CAF")
    if caf is None:
        raise ValueError("El archivo no tiene un elemento <CAF>")
    da = hijo(caf, "DA")
    rng = hijo(da, "RNG") if da is not None else None
    rsask = texto_de(hijo(raiz, "RSASK")).strip()
    if da is None or rng is None:
        raise ValueError("El CAF no tiene DA o RNG")
    if not rsask:
        raise ValueError("El archivo no tiene la llave privada del CAF (RSASK)")
    return Caf(
        rut_emisor=normalizar_rut(texto_de(hijo(da, "RE")).strip()),
        razon_social=texto_de(hijo(da, "RS")).strip(),
        tipo=int(texto_de(hijo(da, "TD")).strip()),
        desde=int(texto_de(hijo(rng, "D")).strip()),
        hasta=int(texto_de(hijo(rng, "H")).strip()),
        fecha_autorizacion=texto_de(hijo(da, "FA")).strip(),
        elemento=sin_espacios(caf),
        llave_privada=rsask,
    )


def _fecha_valida(f: object) -> bool:
    if not isinstance(f, str):
        return False
    m = _PATRON_FECHA.match(f)
    if not m:
        return False
    try:
        date(*(int(x) for x in m.groups()))
    except ValueError:
        return False
    return True


def fecha_hora_chile(d: Optional[datetime] = None) -> str:
    """Fecha y hora de Chile continental (America/Santiago) en el formato del SII."""
    from zoneinfo import ZoneInfo

    zona = ZoneInfo("America/Santiago")
    d = datetime.now(zona) if d is None else d.astimezone(zona)
    return d.strftime("%Y-%m-%dT%H:%M:%S")


def _marca_de_tiempo(valor: Union[str, datetime, None]) -> str:
    if valor is None or isinstance(valor, datetime):
        return fecha_hora_chile(valor)
    if not _PATRON_FECHA_HORA.match(valor):
        raise ValueError("La marca de tiempo debe ser AAAA-MM-DDThh:mm:ss")
    return valor


def bytes_latin1(xml: str) -> bytes:
    """Pasa el XML de un DTE a bytes ISO-8859-1, la codificación que declara."""
    if _NO_LATIN1.search(xml):
        raise ValueError("El XML tiene caracteres fuera de ISO-8859-1")
    return xml.encode("latin-1")


@dataclass(frozen=True)
class TotalesChile:
    montos_items: List[int]
    monto_total: int
    monto_neto: Optional[int] = None
    monto_exento: Optional[int] = None
    tasa_iva: Optional[str] = None
    iva: Optional[int] = None


def _textos(d: Mapping[str, Any]) -> List[Tuple[str, str]]:
    salida: List[Tuple[str, str]] = []

    def agregar(campo: str, v: object) -> None:
        if isinstance(v, str):
            salida.append((campo, v))

    for k, v in (d.get("emisor") or {}).items():
        agregar(f"emisor.{k}", v)
    for k, v in (d.get("receptor") or {}).items():
        agregar(f"receptor.{k}", v)
    items = d.get("items") if isinstance(d.get("items"), list) else []
    for i, it in enumerate(items):
        it = it or {}
        agregar(f"items[{i}].nombre", it.get("nombre"))
        agregar(f"items[{i}].descripcion", it.get("descripcion"))
        agregar(f"items[{i}].unidad", it.get("unidad"))
    refs = d.get("referencias") if isinstance(d.get("referencias"), list) else []
    for i, x in enumerate(refs):
        agregar(f"referencias[{i}].razon", (x or {}).get("razon"))
    return salida


def _actecos(e: Mapping[str, Any]) -> List[Any]:
    a = e.get("acteco")
    return list(a) if isinstance(a, (list, tuple)) else [a]


class FacturaChile:
    def __init__(self, datos: Mapping[str, Any]):
        if not isinstance(datos, Mapping):
            raise TypeError("Faltan los datos del documento")
        self.datos: Mapping[str, Any] = datos
        self._calculo: Optional[Dict[str, Any]] = None
        self._timbre: Optional[Elemento] = None
        with localcontext() as ctx:
            ctx.prec = 100
            self._problemas = self._revisar()

    def problemas(self) -> List[Problema]:
        return list(self._problemas)

    def validar(self) -> "FacturaChile":
        if self._problemas:
            raise ErrorValidacion(self._problemas)
        return self

    @property
    def id(self) -> str:
        """ID del elemento Documento, por ejemplo "F60T33"."""
        return f"F{self.datos['folio']}T{self.datos['tipo']}"

    def _revisar(self) -> List[Problema]:
        d = self.datos
        r = Revision()
        tipo = d.get("tipo")
        if tipo not in TIPOS_DTE_CHILE or isinstance(tipo, bool):
            r.agregar("TIPO_NO_SOPORTADO", "tipo", "Esta versión arma los tipos 33, 34, 56 y 61")
        r.entero(d.get("folio"), "folio", min=1, max=9999999999)
        if not _fecha_valida(d.get("fecha_emision")):
            r.agregar("FECHA_INVALIDA", "fecha_emision", "Debe ser una fecha real AAAA-MM-DD")
        if d.get("fecha_vencimiento") is not None and not _fecha_valida(d.get("fecha_vencimiento")):
            r.agregar("FECHA_INVALIDA", "fecha_vencimiento", "Debe ser una fecha real AAAA-MM-DD")
        if d.get("forma_pago") is not None and d.get("forma_pago") not in (1, 2, 3):
            r.agregar("RANGO", "forma_pago", "Debe ser 1 (contado), 2 (crédito) o 3 (sin costo)")

        e = d.get("emisor") or {}
        if not validar_rut(e.get("rut") or ""):
            r.agregar("RUT_INVALIDO", "emisor.rut", "El RUT no es válido (revisa el dígito verificador)")
        r.texto(e.get("razon_social"), "emisor.razon_social", max=100)
        r.texto(e.get("giro"), "emisor.giro", max=80)
        actecos = _actecos(e)
        if not 1 <= len(actecos) <= 4 or not all(es_entero(a) and 0 < a <= 999999 for a in actecos):
            r.agregar("ACTECO_INVALIDO", "emisor.acteco", "Indica de 1 a 4 códigos de actividad económica de hasta 6 dígitos")
        r.texto(e.get("direccion"), "emisor.direccion", max=70)
        r.texto(e.get("comuna"), "emisor.comuna", max=20)
        r.texto(e.get("ciudad"), "emisor.ciudad", max=20, opcional=True)
        r.texto(e.get("telefono"), "emisor.telefono", max=20, opcional=True)
        r.texto(e.get("correo"), "emisor.correo", max=80, opcional=True)
        r.entero(e.get("codigo_sucursal"), "emisor.codigo_sucursal", min=1, max=999999999, opcional=True)

        c = d.get("receptor") or {}
        if not validar_rut(c.get("rut") or ""):
            r.agregar("RUT_INVALIDO", "receptor.rut", "El RUT no es válido (revisa el dígito verificador)")
        r.texto(c.get("razon_social"), "receptor.razon_social", max=100)
        r.texto(c.get("giro"), "receptor.giro", max=40)
        r.texto(c.get("direccion"), "receptor.direccion", max=70)
        r.texto(c.get("comuna"), "receptor.comuna", max=20)
        r.texto(c.get("ciudad"), "receptor.ciudad", max=20, opcional=True)
        r.texto(c.get("contacto"), "receptor.contacto", max=80, opcional=True)
        r.texto(c.get("correo"), "receptor.correo", max=80, opcional=True)

        ti = d.get("tasa_iva")
        tasa = r.numero("19" if ti is None else ti, "tasa_iva", no_negativo=True, decimales=2)

        items = d.get("items") if isinstance(d.get("items"), list) else []
        if not items:
            r.agregar("SIN_ITEMS", "items", "El documento necesita al menos una línea")
        if len(items) > 60:
            r.agregar("DEMASIADOS_ITEMS", "items", "El SII admite hasta 60 líneas de detalle")
        cantidades: List[Optional[Decimal]] = []
        precios: List[Optional[Decimal]] = []
        descuentos: List[Optional[Decimal]] = []
        montos: List[Decimal] = []
        neto, exento = CERO, CERO
        items_ok = bool(items)
        for i, it in enumerate(items):
            campo = f"items[{i}]"
            x = it or {}
            r.texto(x.get("nombre"), f"{campo}.nombre", max=80)
            r.texto(x.get("descripcion"), f"{campo}.descripcion", max=1000, opcional=True)
            r.texto(x.get("unidad"), f"{campo}.unidad", max=4, opcional=True)
            if x.get("codigo") is not None:
                cod = x.get("codigo") or {}
                r.texto(cod.get("tipo"), f"{campo}.codigo.tipo", max=10)
                r.texto(cod.get("valor"), f"{campo}.codigo.valor", max=35)
            cant = r.numero(x.get("cantidad"), f"{campo}.cantidad", positivo=True, decimales=6, opcional=True)
            prec = r.numero(x.get("precio_unitario"), f"{campo}.precio_unitario", no_negativo=True, decimales=6, opcional=True)
            desc = r.numero(x.get("descuento"), f"{campo}.descuento", no_negativo=True, decimales=0, opcional=True)
            dado = r.numero(x.get("monto"), f"{campo}.monto", no_negativo=True, decimales=0, opcional=True)
            if ((not vacio(x.get("cantidad")) and cant is None) or (not vacio(x.get("precio_unitario")) and prec is None)
                    or (not vacio(x.get("descuento")) and desc is None) or (not vacio(x.get("monto")) and dado is None)):
                items_ok = False
                continue
            if prec is not None:
                bruto = (cant if cant is not None else Decimal(1)) * prec
                if desc is not None and desc > bruto:
                    r.agregar("DESCUENTO_EXCEDE", f"{campo}.descuento", "El descuento no puede superar cantidad × precio")
                    items_ok = False
                    continue
                monto = redondear(bruto - desc if desc is not None else bruto, 0)
                if dado is not None and dado != monto:
                    r.agregar("MONTO_NO_CUADRA", f"{campo}.monto",
                              f"No coincide con cantidad × precio − descuento ({fijo(monto, 0)})")
                    items_ok = False
                    continue
            elif dado is not None:
                monto = redondear(dado, 0)
            else:
                r.agregar("REQUERIDO", f"{campo}.precio_unitario", "Indica el precio unitario o el monto de la línea")
                items_ok = False
                continue
            cantidades.append(cant)
            precios.append(prec)
            descuentos.append(desc)
            montos.append(monto)
            if tipo == 34 or x.get("exento"):
                exento += monto
            else:
                neto += monto

        refs = d.get("referencias")
        if refs is None:
            refs = []
        if not isinstance(refs, list):
            r.agregar("TIPO", "referencias", "Debe ser una lista")
        else:
            if len(refs) > 40:
                r.agregar("RANGO", "referencias", "El SII admite hasta 40 referencias")
            if tipo in (56, 61) and not any(x and x.get("codigo") is not None for x in refs):
                r.agregar("NOTA_SIN_REFERENCIA", "referencias",
                          "Una nota de crédito o débito debe referenciar el documento que modifica, con su código (1, 2 o 3)")
            for i, x in enumerate(refs):
                campo = f"referencias[{i}]"
                x = x or {}
                td, fo = x.get("tipo_documento"), x.get("folio")
                if not re.fullmatch(r"[0-9A-Z]{1,3}", str(td if td is not None else "")):
                    r.agregar("RANGO", f"{campo}.tipo_documento", "Debe ser un código de tipo de documento de hasta 3 caracteres")
                if not re.fullmatch(r"[A-Za-z0-9_-]{1,18}", str(fo if fo is not None else "")):
                    r.agregar("RANGO", f"{campo}.folio", "Debe tener entre 1 y 18 caracteres")
                if not _fecha_valida(x.get("fecha")):
                    r.agregar("FECHA_INVALIDA", f"{campo}.fecha", "Debe ser una fecha real AAAA-MM-DD")
                if x.get("codigo") is not None and x.get("codigo") not in (1, 2, 3):
                    r.agregar("RANGO", f"{campo}.codigo", "Debe ser 1, 2 o 3")
                r.texto(x.get("razon"), f"{campo}.razon", max=90, opcional=True)

        for campo, valor in _textos(d):
            if _NO_LATIN1.search(valor):
                r.agregar("CARACTER_NO_LATIN1", campo,
                          "El SII usa ISO-8859-1: este texto tiene caracteres que esa codificación no tiene (emoji, comillas tipográficas, etc.)")

        if items_ok and tasa is not None:
            afecto = tipo != 34
            iva = redondear(neto * tasa / 100, 0) if afecto else CERO
            if tipo == 33 and neto == 0:
                r.agregar("SIN_MONTO_AFECTO", "items",
                          "Una factura afecta (33) necesita al menos una línea afecta a IVA; si todo es exento usa el tipo 34")
            else:
                self._calculo = {"cantidades": cantidades, "precios": precios, "descuentos": descuentos,
                                 "montos": montos, "neto": neto, "exento": exento, "tasa": tasa, "iva": iva,
                                 "total": neto + exento + iva}
        return r.problemas

    def _calculado(self) -> Dict[str, Any]:
        self.validar()
        assert self._calculo is not None
        return self._calculo

    @property
    def totales(self) -> TotalesChile:
        c = self._calculado()
        afecto = self.datos["tipo"] != 34

        def n(x: Decimal) -> int:
            return int(fijo(x, 0))

        return TotalesChile(
            montos_items=[n(m) for m in c["montos"]],
            monto_total=n(c["total"]),
            monto_neto=n(c["neto"]) if afecto else None,
            monto_exento=n(c["exento"]) if c["exento"] > 0 else None,
            tasa_iva=texto(c["tasa"]) if afecto else None,
            iva=n(c["iva"]) if afecto else None,
        )

    def timbrar(self, caf: Union[Caf, str, bytes], *, fecha: Union[str, datetime, None] = None) -> "FacturaChile":
        """Agrega el timbre electrónico (TED) firmado con la llave del CAF.

        `fecha` es la marca de tiempo del timbre; por defecto, ahora en Chile.
        """
        self.validar()
        k = caf if isinstance(caf, Caf) else leer_caf(caf)
        d = self.datos
        r = Revision()
        if k.tipo != d["tipo"]:
            r.agregar("CAF_TIPO", "caf", f"El CAF es para el tipo {k.tipo} y el documento es tipo {d['tipo']}")
        if not k.desde <= d["folio"] <= k.hasta:
            r.agregar("CAF_RANGO", "folio", f"El folio {d['folio']} está fuera del rango del CAF ({k.desde} a {k.hasta})")
        if k.rut_emisor != normalizar_rut(d["emisor"]["rut"]):
            r.agregar("CAF_RUT", "caf", "El CAF pertenece a otro RUT emisor")
        r.lanzar_si_hay()

        from cryptography.hazmat.primitives import hashes
        from cryptography.hazmat.primitives.asymmetric import padding
        from cryptography.hazmat.primitives.serialization import load_pem_private_key

        t = self.totales
        dd = el(
            "DD", None,
            el("RE", None, normalizar_rut(d["emisor"]["rut"])),
            el("TD", None, str(d["tipo"])),
            el("F", None, str(d["folio"])),
            el("FE", None, d["fecha_emision"]),
            el("RR", None, normalizar_rut(d["receptor"]["rut"])),
            el("RSR", None, d["receptor"]["razon_social"][:40]),
            el("MNT", None, str(t.monto_total)),
            el("IT1", None, d["items"][0]["nombre"][:40]),
            k.elemento,
            el("TSTED", None, _marca_de_tiempo(fecha)),
        )
        llave = load_pem_private_key(k.llave_privada.encode("ascii"), None)
        frmt = llave.sign(canonico(dd).encode("latin-1"), padding.PKCS1v15(), hashes.SHA1())  # type: ignore[union-attr,call-arg]
        self._timbre = el("TED", {"version": "1.0"}, dd,
                          el("FRMT", {"algoritmo": "SHA1withRSA"}, base64.b64encode(frmt).decode("ascii")))
        return self

    def ted(self) -> str:
        """El timbre (TED) como texto, para dibujar el código PDF417 de la representación impresa."""
        if self._timbre is None:
            raise ValueError("Primero timbra el documento con su CAF (timbrar)")
        return canonico(self._timbre)

    def _documento(self, tmst_firma: str) -> Elemento:
        c = self._calculado()
        if self._timbre is None:
            raise ValueError("Primero timbra el documento con su CAF (timbrar)")
        d = self.datos
        e = d["emisor"]
        x = d["receptor"]
        t = self.totales

        def v(nombre: str, valor: object) -> Elemento:
            return el(nombre, None, str(valor))

        def opt(nombre: str, valor: object) -> Optional[Elemento]:
            return None if vacio(valor) else v(nombre, valor)

        encabezado = el(
            "Encabezado", None,
            el("IdDoc", None, v("TipoDTE", d["tipo"]), v("Folio", d["folio"]), v("FchEmis", d["fecha_emision"]),
               opt("FmaPago", d.get("forma_pago")), opt("FchVenc", d.get("fecha_vencimiento"))),
            el("Emisor", None,
               v("RUTEmisor", normalizar_rut(e["rut"])), v("RznSoc", e["razon_social"]), v("GiroEmis", e["giro"]),
               opt("Telefono", e.get("telefono")), opt("CorreoEmisor", e.get("correo")),
               [v("Acteco", a) for a in _actecos(e)],
               opt("CdgSIISucur", e.get("codigo_sucursal")),
               v("DirOrigen", e["direccion"]), v("CmnaOrigen", e["comuna"]), opt("CiudadOrigen", e.get("ciudad"))),
            el("Receptor", None,
               v("RUTRecep", normalizar_rut(x["rut"])), v("RznSocRecep", x["razon_social"]), v("GiroRecep", x["giro"]),
               opt("Contacto", x.get("contacto")), opt("CorreoRecep", x.get("correo")),
               v("DirRecep", x["direccion"]), v("CmnaRecep", x["comuna"]), opt("CiudadRecep", x.get("ciudad"))),
            el("Totales", None,
               opt("MntNeto", t.monto_neto), opt("MntExe", t.monto_exento), opt("TasaIVA", t.tasa_iva),
               opt("IVA", t.iva), v("MntTotal", t.monto_total)),
        )
        detalles = []
        for i, it in enumerate(d["items"]):
            cod = it.get("codigo")
            detalles.append(el(
                "Detalle", None,
                v("NroLinDet", i + 1),
                el("CdgItem", None, v("TpoCodigo", cod["tipo"]), v("VlrCodigo", cod["valor"])) if cod else None,
                v("IndExe", 1) if d["tipo"] != 34 and it.get("exento") else None,
                v("NmbItem", it["nombre"]),
                opt("DscItem", it.get("descripcion")),
                v("QtyItem", texto(c["cantidades"][i])) if c["cantidades"][i] is not None else None,
                opt("UnmdItem", it.get("unidad")),
                v("PrcItem", texto(c["precios"][i])) if c["precios"][i] is not None else None,
                v("DescuentoMonto", fijo(c["descuentos"][i], 0)) if c["descuentos"][i] is not None else None,
                v("MontoItem", fijo(c["montos"][i], 0)),
            ))
        referencias = [
            el("Referencia", None,
               v("NroLinRef", i + 1), v("TpoDocRef", ref["tipo_documento"]), v("FolioRef", ref["folio"]),
               v("FchRef", ref["fecha"]), opt("CodRef", ref.get("codigo")), opt("RazonRef", ref.get("razon")))
            for i, ref in enumerate(d.get("referencias") or [])
        ]
        return el("Documento", {"ID": self.id}, encabezado, detalles, referencias, self._timbre,
                  v("TmstFirma", tmst_firma))

    def xml(self, *, tmst_firma: Union[str, datetime, None] = None) -> str:
        """DTE sin firma (útil para revisar). Para enviarlo al SII hay que firmarlo."""
        dte = el("DTE", {"xmlns": SII_DTE, "version": "1.0"}, self._documento(_marca_de_tiempo(tmst_firma)))
        return _ENCABEZADO + canonico(dte)

    def firmar(self, firmador: Firmador, *, tmst_firma: Union[str, datetime, None] = None) -> str:
        """DTE firmado con el certificado del emisor (XMLDSig, RSA-SHA1, como pide el SII)."""
        documento = self._documento(_marca_de_tiempo(tmst_firma))
        dte = el("DTE", {"xmlns": SII_DTE, "version": "1.0"}, documento)
        ns = {"": SII_DTE}
        agregar_firma(algoritmo="RSA-SHA1", uri=f"#{self.id}", objetivo=documento, ns_del_objetivo=ns,
                      contenedor=dte, ns_del_contenedor=ns, transformaciones=[C14N], incluir_key_value=True,
                      firmador=firmador)
        return _ENCABEZADO + canonico(dte)

    def monto_en_letras(self) -> str:
        """Monto total en letras: "CIENTO DIECINUEVE MIL PESOS"."""
        from aletras import importe

        return importe(self.totales.monto_total, pais="CL", formato="factura")

    def enviar(self, transporte: Transporte, firmador: Optional[Firmador] = None, *,
               tmst_firma: Union[str, datetime, None] = None) -> ResultadoEnvio:
        xml = self.firmar(firmador, tmst_firma=tmst_firma) if firmador is not None else self.xml(tmst_firma=tmst_firma)
        return transporte.enviar(DocumentoParaEnviar("CL", str(self.datos["tipo"]), self.datos["folio"], self.id,
                                                     xml, firmador is not None))
