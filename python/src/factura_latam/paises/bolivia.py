"""Bolivia: factura de compra y venta (documento sector 1) del Sistema de
Facturación del SIN (SIAT), en modalidad electrónica en línea (firmada) o
computarizada en línea (sin firma).

Los datos van en un diccionario con claves en snake_case; ver el README.
"""
from __future__ import annotations

import base64
import gzip
import hashlib
import re
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from decimal import Decimal, localcontext
from typing import Any, Dict, List, Mapping, Optional

from .._comun import ErrorValidacion, Problema, Revision, vacio
from .._decimal import CERO, dec, decimales_usados, dividir, fijo, redondear
from .._firma import C14N_COMENTARIOS, ENVELOPED, Firmador, agregar_firma
from .._transporte import DocumentoParaEnviar, ResultadoEnvio, Transporte
from .._xml import Elemento, canonico, el, en_alcance

XSI = "http://www.w3.org/2001/XMLSchema-instance"
_PATRON_FECHA = re.compile(r"^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})\.(\d{3})$")
_ENCABEZADO = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
_BOLIVIA = timezone(timedelta(hours=-4))


def fecha_bolivia(d: datetime) -> str:
    """Convierte una fecha con zona horaria a la hora de Bolivia (UTC−4).

    Una fecha sin zona horaria se toma como hora de Bolivia.
    """
    if d.tzinfo is not None:
        d = d.astimezone(_BOLIVIA)
    return d.strftime("%Y-%m-%dT%H:%M:%S.") + f"{d.microsecond // 1000:03d}"


def _fecha_valida(f: object) -> bool:
    if not isinstance(f, str):
        return False
    m = _PATRON_FECHA.match(f)
    if not m:
        return False
    try:
        datetime(*(int(x) for x in m.groups()[:6]))
    except ValueError:
        return False
    return True


def digito_modulo11(cadena: str) -> str:
    """Dígito verificador módulo 11 del SIN: multiplicadores 2 a 9 desde la derecha; resto 10 da 1."""
    if not re.fullmatch(r"\d+", cadena):
        raise ValueError("La cadena debe tener solo dígitos")
    suma, mult = 0, 2
    for c in reversed(cadena):
        suma += mult * int(c)
        mult = 2 if mult == 9 else mult + 1
    d = suma % 11
    return "1" if d == 10 else str(d)


def _rellenar(v: object, ancho: int, campo: str) -> str:
    s = str(v)
    if not re.fullmatch(r"\d+", s) or len(s) > ancho:
        raise ValueError(f"{campo} debe tener hasta {ancho} dígitos")
    return s.zfill(ancho)


def generar_cuf(*, nit: object, fecha_emision: str, codigo_sucursal: int, modalidad: int, tipo_emision: int,
                tipo_factura: int, codigo_documento_sector: int, numero_factura: int, codigo_punto_venta: int,
                codigo_control: str) -> str:
    """Código Único de Factura: 53 dígitos más el verificador módulo 11, en base 16, y el código de control."""
    if not _PATRON_FECHA.match(fecha_emision):
        raise ValueError("fecha_emision debe ser AAAA-MM-DDThh:mm:ss.SSS")
    cadena = (
        _rellenar(nit, 13, "nit")
        + re.sub(r"\D", "", fecha_emision)
        + _rellenar(codigo_sucursal, 4, "codigo_sucursal")
        + _rellenar(modalidad, 1, "modalidad")
        + _rellenar(tipo_emision, 1, "tipo_emision")
        + _rellenar(tipo_factura, 1, "tipo_factura")
        + _rellenar(codigo_documento_sector, 2, "codigo_documento_sector")
        + _rellenar(numero_factura, 10, "numero_factura")
        + _rellenar(codigo_punto_venta, 4, "codigo_punto_venta")
    )
    return format(int(cadena + digito_modulo11(cadena)), "X") + codigo_control


def paquete_siat(xml: str) -> Dict[str, str]:
    """Empaqueta el XML como lo recibe el servicio de recepción del SIN: gzip, base64 y SHA-256."""
    comprimido = gzip.compress(xml.encode("utf-8"))
    return {
        "archivo": base64.b64encode(comprimido).decode("ascii"),
        "hash_archivo": hashlib.sha256(comprimido).hexdigest(),
    }


def _flexible(d: Decimal) -> str:
    return fijo(d, max(2, decimales_usados(d)))


def _sin_ceros(nit: object) -> str:
    return re.sub(r"^0+(?=\d)", "", str(nit))


@dataclass(frozen=True)
class TotalesBolivia:
    subtotales: List[str]
    monto_total: str
    monto_total_sujeto_iva: str
    monto_total_moneda: str
    #: 13% del monto sujeto a IVA: el crédito fiscal que da la factura (informativo).
    credito_fiscal: str


class FacturaBolivia:
    def __init__(self, datos: Mapping[str, Any]):
        if not isinstance(datos, Mapping):
            raise TypeError("Faltan los datos de la factura")
        self.datos: Mapping[str, Any] = datos
        f = datos.get("fecha_emision")
        self.fecha_emision: Any = fecha_bolivia(f) if isinstance(f, datetime) else f
        self._calculo: Optional[Dict[str, Any]] = None
        with localcontext() as ctx:
            ctx.prec = 100
            self._problemas = self._revisar()

    @property
    def modalidad(self) -> int:
        m = self.datos.get("modalidad")
        return 1 if m is None else m

    def problemas(self) -> List[Problema]:
        """Problemas encontrados. Una lista vacía quiere decir que la factura es válida."""
        return list(self._problemas)

    def validar(self) -> "FacturaBolivia":
        if self._problemas:
            raise ErrorValidacion(self._problemas)
        return self

    def _revisar(self) -> List[Problema]:
        d = self.datos
        r = Revision()
        e = d.get("emisor") or {}
        if d.get("modalidad") is not None and d.get("modalidad") not in (1, 2):
            r.agregar("RANGO", "modalidad", "Debe ser 1 (electrónica) o 2 (computarizada)")
        r.entero(d.get("tipo_emision"), "tipo_emision", min=1, max=3, opcional=True)
        r.entero(d.get("tipo_factura"), "tipo_factura", min=1, max=9, opcional=True)
        if d.get("codigo_documento_sector") not in (None, 1):
            r.agregar("DOCUMENTO_SECTOR_NO_SOPORTADO", "codigo_documento_sector",
                      "Esta versión solo arma el sector 1 (compra y venta)")
        if not re.fullmatch(r"\d{1,13}", str(e.get("nit") if e.get("nit") is not None else "")):
            r.agregar("NIT_INVALIDO", "emisor.nit", "El NIT debe tener entre 1 y 13 dígitos")
        r.texto(e.get("razon_social"), "emisor.razon_social", max=200)
        r.texto(e.get("municipio"), "emisor.municipio", max=25)
        r.texto(e.get("direccion"), "emisor.direccion", max=500)
        r.texto(e.get("telefono"), "emisor.telefono", max=25, opcional=True)
        r.entero(e.get("codigo_sucursal"), "emisor.codigo_sucursal", min=0, max=9999, opcional=True)
        r.entero(e.get("codigo_punto_venta"), "emisor.codigo_punto_venta", min=0, max=9999, opcional=True)
        r.entero(d.get("numero_factura"), "numero_factura", min=1, max=9999999999)
        if not _fecha_valida(self.fecha_emision):
            r.agregar("FECHA_INVALIDA", "fecha_emision", "Debe ser una fecha real con el formato AAAA-MM-DDThh:mm:ss.SSS")
        r.texto(d.get("cufd"), "cufd", max=100)
        r.texto(d.get("codigo_control"), "codigo_control", max=50)

        c = d.get("cliente") or {}
        r.texto(c.get("nombre_razon_social"), "cliente.nombre_razon_social", max=500, opcional=True)
        if r.entero(c.get("tipo_documento"), "cliente.tipo_documento", min=1, max=5) and c.get("tipo_documento") == 5:
            if not re.fullmatch(r"\d{1,13}", str(c.get("numero_documento") if c.get("numero_documento") is not None else "")):
                r.agregar("NIT_INVALIDO", "cliente.numero_documento", "Un NIT debe tener entre 1 y 13 dígitos")
        r.texto(c.get("numero_documento"), "cliente.numero_documento", max=20)
        if not vacio(c.get("complemento")):
            if c.get("tipo_documento") != 1:
                r.agregar("COMPLEMENTO_SOLO_CI", "cliente.complemento", "El complemento solo va con un CI (tipo_documento 1)")
            else:
                r.texto(c.get("complemento"), "cliente.complemento", max=5)
        r.texto(c.get("codigo"), "cliente.codigo", max=100)

        metodo = d.get("codigo_metodo_pago") if d.get("codigo_metodo_pago") is not None else 1
        r.entero(d.get("codigo_metodo_pago"), "codigo_metodo_pago", min=1, opcional=True)
        if not vacio(d.get("numero_tarjeta")):
            if not re.fullmatch(r"\d{4}0{8}\d{4}", str(d.get("numero_tarjeta"))):
                r.agregar("TARJETA_INVALIDA", "numero_tarjeta", "Debe tener 16 dígitos con los 8 del medio en cero")
        elif metodo == 2:
            r.agregar("REQUERIDO", "numero_tarjeta", "Es obligatorio cuando se paga con tarjeta")

        moneda = d.get("codigo_moneda") if d.get("codigo_moneda") is not None else 1
        r.entero(d.get("codigo_moneda"), "codigo_moneda", min=1, opcional=True)
        tc = d.get("tipo_cambio")
        tipo_cambio = r.numero("1" if tc is None else tc, "tipo_cambio", positivo=True, decimales=5)
        if tipo_cambio is not None and moneda == 1 and tipo_cambio != 1:
            r.agregar("TIPO_CAMBIO", "tipo_cambio", "Con moneda boliviano (1) el tipo de cambio debe ser 1")

        items = d.get("items") if isinstance(d.get("items"), list) else []
        if not items:
            r.agregar("SIN_ITEMS", "items", "La factura necesita al menos un ítem")
        cantidades: List[Decimal] = []
        precios: List[Decimal] = []
        descuentos: List[Optional[Decimal]] = []
        subtotales: List[Decimal] = []
        items_ok = bool(items)
        for i, it in enumerate(items):
            campo = f"items[{i}]"
            x = it or {}
            r.texto(x.get("actividad_economica"), f"{campo}.actividad_economica", max=10)
            cps = x.get("codigo_producto_sin")
            if not re.fullmatch(r"\d{1,10}", str(cps if cps is not None else "")):
                r.agregar("CODIGO_INVALIDO", f"{campo}.codigo_producto_sin", "Debe ser el código numérico homologado del SIN")
            r.texto(x.get("codigo_producto"), f"{campo}.codigo_producto", max=50)
            r.texto(x.get("descripcion"), f"{campo}.descripcion", max=500)
            r.entero(x.get("unidad_medida"), f"{campo}.unidad_medida", min=1)
            r.texto(x.get("numero_serie"), f"{campo}.numero_serie", max=1500, opcional=True)
            r.texto(x.get("numero_imei"), f"{campo}.numero_imei", max=1500, opcional=True)
            cant = r.numero(x.get("cantidad"), f"{campo}.cantidad", positivo=True, decimales=5)
            prec = r.numero(x.get("precio_unitario"), f"{campo}.precio_unitario", no_negativo=True, decimales=5)
            desc = r.numero(x.get("monto_descuento"), f"{campo}.monto_descuento", no_negativo=True, decimales=5, opcional=True)
            if cant is None or prec is None or (not vacio(x.get("monto_descuento")) and desc is None):
                items_ok = False
                continue
            bruto = cant * prec
            if desc is not None and desc > bruto:
                r.agregar("DESCUENTO_EXCEDE", f"{campo}.monto_descuento", "El descuento no puede superar cantidad × precio")
                items_ok = False
                continue
            cantidades.append(cant)
            precios.append(prec)
            descuentos.append(desc)
            subtotales.append(redondear(bruto - desc if desc is not None else bruto, 2))

        descuento_adicional = r.numero(d.get("descuento_adicional"), "descuento_adicional", no_negativo=True, decimales=2, opcional=True)
        monto_gift_card = r.numero(d.get("monto_gift_card"), "monto_gift_card", no_negativo=True, decimales=2, opcional=True)
        r.entero(d.get("codigo_excepcion"), "codigo_excepcion", min=0, max=1, opcional=True)
        r.texto(d.get("cafc"), "cafc", max=50, opcional=True)
        r.texto(d.get("leyenda"), "leyenda", max=200)
        r.texto(d.get("usuario"), "usuario", max=100)

        if items_ok and tipo_cambio is not None:
            suma = sum(subtotales, CERO)
            monto_total = redondear(suma - descuento_adicional if descuento_adicional is not None else suma, 2)
            if monto_total <= 0:
                r.agregar("TOTAL_INVALIDO", "descuento_adicional", "El monto total debe ser mayor que cero")
            elif monto_gift_card is not None and monto_gift_card > monto_total:
                r.agregar("GIFTCARD_EXCEDE", "monto_gift_card", "La gift card no puede superar el monto total")
            else:
                sujeto = monto_total - monto_gift_card if monto_gift_card is not None else monto_total
                self._calculo = {
                    "cantidades": cantidades, "precios": precios, "descuentos": descuentos,
                    "subtotales": subtotales, "descuento_adicional": descuento_adicional,
                    "monto_gift_card": monto_gift_card, "tipo_cambio": tipo_cambio,
                    "monto_total": monto_total, "monto_total_sujeto_iva": redondear(sujeto, 2),
                    "monto_total_moneda": dividir(monto_total, tipo_cambio, 2),
                }
        return r.problemas

    def _calculado(self) -> Dict[str, Any]:
        self.validar()
        assert self._calculo is not None
        return self._calculo

    @property
    def totales(self) -> TotalesBolivia:
        c = self._calculado()
        return TotalesBolivia(
            subtotales=[fijo(s, 2) for s in c["subtotales"]],
            monto_total=fijo(c["monto_total"], 2),
            monto_total_sujeto_iva=fijo(c["monto_total_sujeto_iva"], 2),
            monto_total_moneda=fijo(c["monto_total_moneda"], 2),
            credito_fiscal=fijo(c["monto_total_sujeto_iva"] * Decimal("0.13"), 2),
        )

    @property
    def cuf(self) -> str:
        """Código Único de Factura."""
        self.validar()
        d = self.datos
        e = d["emisor"]
        return generar_cuf(
            nit=e["nit"],
            fecha_emision=self.fecha_emision,
            codigo_sucursal=e.get("codigo_sucursal") or 0,
            modalidad=self.modalidad,
            tipo_emision=d.get("tipo_emision") or 1,
            tipo_factura=d.get("tipo_factura") or 1,
            codigo_documento_sector=d.get("codigo_documento_sector") or 1,
            numero_factura=d["numero_factura"],
            codigo_punto_venta=e.get("codigo_punto_venta") or 0,
            codigo_control=d["codigo_control"],
        )

    @property
    def nombre_raiz(self) -> str:
        return "facturaElectronicaCompraVenta" if self.modalidad == 1 else "facturaComputarizadaCompraVenta"

    def elemento(self) -> Elemento:
        """Árbol XML sin firma, en el orden del esquema del SIN."""
        c = self._calculado()
        d = self.datos
        e = d["emisor"]
        cl = d["cliente"]

        def nil(nombre: str) -> Elemento:
            return el(nombre, {"xsi:nil": "true"})

        def opt(nombre: str, valor: object) -> Elemento:
            return nil(nombre) if vacio(valor) else el(nombre, None, str(valor))

        def v(nombre: str, valor: object) -> Elemento:
            return el(nombre, None, str(valor))

        def o(valor: object, defecto: object) -> object:
            return defecto if valor is None else valor

        cabecera = el(
            "cabecera", None,
            v("nitEmisor", _sin_ceros(e["nit"])),
            v("razonSocialEmisor", e["razon_social"]),
            v("municipio", e["municipio"]),
            opt("telefono", e.get("telefono")),
            v("numeroFactura", d["numero_factura"]),
            v("cuf", self.cuf),
            v("cufd", d["cufd"]),
            v("codigoSucursal", o(e.get("codigo_sucursal"), 0)),
            v("direccion", e["direccion"]),
            v("codigoPuntoVenta", o(e.get("codigo_punto_venta"), 0)),
            v("fechaEmision", self.fecha_emision),
            opt("nombreRazonSocial", cl.get("nombre_razon_social")),
            v("codigoTipoDocumentoIdentidad", cl["tipo_documento"]),
            v("numeroDocumento", cl["numero_documento"]),
            opt("complemento", cl.get("complemento")),
            v("codigoCliente", cl["codigo"]),
            v("codigoMetodoPago", o(d.get("codigo_metodo_pago"), 1)),
            opt("numeroTarjeta", d.get("numero_tarjeta")),
            v("montoTotal", fijo(c["monto_total"], 2)),
            v("montoTotalSujetoIva", fijo(c["monto_total_sujeto_iva"], 2)),
            v("codigoMoneda", o(d.get("codigo_moneda"), 1)),
            v("tipoCambio", _flexible(c["tipo_cambio"])),
            v("montoTotalMoneda", fijo(c["monto_total_moneda"], 2)),
            v("montoGiftCard", fijo(c["monto_gift_card"], 2)) if c["monto_gift_card"] is not None else nil("montoGiftCard"),
            v("descuentoAdicional", fijo(c["descuento_adicional"], 2)) if c["descuento_adicional"] is not None else nil("descuentoAdicional"),
            opt("codigoExcepcion", d.get("codigo_excepcion")),
            opt("cafc", d.get("cafc")),
            v("leyenda", d["leyenda"]),
            v("usuario", d["usuario"]),
            v("codigoDocumentoSector", o(d.get("codigo_documento_sector"), 1)),
        )
        detalles = []
        for i, it in enumerate(d["items"]):
            desc = c["descuentos"][i]
            detalles.append(el(
                "detalle", None,
                v("actividadEconomica", it["actividad_economica"]),
                v("codigoProductoSin", it["codigo_producto_sin"]),
                v("codigoProducto", it["codigo_producto"]),
                v("descripcion", it["descripcion"]),
                v("cantidad", _flexible(c["cantidades"][i])),
                v("unidadMedida", it["unidad_medida"]),
                v("precioUnitario", _flexible(c["precios"][i])),
                v("montoDescuento", _flexible(desc)) if desc is not None else nil("montoDescuento"),
                v("subTotal", fijo(c["subtotales"][i], 2)),
                opt("numeroSerie", it.get("numero_serie")),
                opt("numeroImei", it.get("numero_imei")),
            ))
        return el(self.nombre_raiz,
                  {"xmlns:xsi": XSI, "xsi:noNamespaceSchemaLocation": f"{self.nombre_raiz}.xsd"},
                  cabecera, *detalles)

    def xml(self) -> str:
        """XML sin firma. Es el que se entrega en la modalidad computarizada."""
        return _ENCABEZADO + canonico(self.elemento())

    def firmar(self, firmador: Firmador) -> str:
        """XML firmado (modalidad electrónica): XMLDSig envolvente, RSA-SHA256."""
        if self.modalidad != 1:
            raise ValueError("La modalidad computarizada (2) no lleva firma digital")
        raiz = self.elemento()
        objetivo = Elemento(raiz.nombre, list(raiz.atributos), list(raiz.hijos))
        agregar_firma(algoritmo="RSA-SHA256", uri="", objetivo=objetivo, ns_del_objetivo={},
                      contenedor=raiz, ns_del_contenedor=en_alcance({}, raiz),
                      transformaciones=[ENVELOPED, C14N_COMENTARIOS], incluir_key_value=False, firmador=firmador)
        return _ENCABEZADO + canonico(raiz)

    def monto_en_letras(self) -> str:
        """Monto total en letras con el formato de factura boliviano: "Cincuenta 00/100 Bolivianos"."""
        from aletras import importe

        return importe(self.totales.monto_total, pais="BO", formato="factura")

    def url_verificacion(self, *, ambiente: str = "produccion", tamano: int = 1) -> str:
        """Dirección del código QR. tamano 1 es rollo y 2 es media página o carta."""
        base = "https://pilotosiat.impuestos.gob.bo" if ambiente == "piloto" else "https://siat.impuestos.gob.bo"
        return (f"{base}/consulta/QR?nit={_sin_ceros(self.datos['emisor']['nit'])}&cuf={self.cuf}"
                f"&numero={self.datos['numero_factura']}&t={tamano}")

    def enviar(self, transporte: Transporte, firmador: Optional[Firmador] = None) -> ResultadoEnvio:
        """Entrega la factura a un transporte (por ejemplo, la nube de KHAMBASTECH)."""
        firmado = self.modalidad == 1 and firmador is not None
        xml = self.firmar(firmador) if firmado and firmador is not None else self.xml()
        return transporte.enviar(DocumentoParaEnviar("BO", "compra-venta", self.datos["numero_factura"],
                                                     self.cuf, xml, firmado))
