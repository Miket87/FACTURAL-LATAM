"""XML mínimo: árbol propio, forma canónica C14N 1.0 inclusiva y un lector pequeño.

Toda factura se escribe ya en forma canónica: lo que se firma es exactamente
lo que se entrega, sin depender de una librería XML externa.
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Dict, Iterable, List, Optional, Tuple, Union


@dataclass
class Elemento:
    nombre: str
    atributos: List[Tuple[str, str]] = field(default_factory=list)
    hijos: List["Nodo"] = field(default_factory=list)


Nodo = Union[Elemento, str]


def _aplanar(hijos: Iterable[object]) -> List[Nodo]:
    salida: List[Nodo] = []
    for h in hijos:
        if h is None or h is False:
            continue
        if isinstance(h, (list, tuple)):
            salida.extend(_aplanar(h))
        else:
            salida.append(h)  # type: ignore[arg-type]
    return salida


def el(nombre: str, atributos: Optional[Dict[str, object]] = None, *hijos: object) -> Elemento:
    """Crea un elemento. Los atributos con valor None se omiten."""
    lista = [(k, str(v)) for k, v in (atributos or {}).items() if v is not None]
    return Elemento(nombre, lista, _aplanar(hijos))


def _local(nombre: str) -> str:
    return nombre.split(":", 1)[1] if ":" in nombre else nombre


def _prefijo(nombre: str) -> str:
    return nombre.split(":", 1)[0] if ":" in nombre else ""


def hijo(e: Elemento, nombre: str) -> Optional[Elemento]:
    for h in e.hijos:
        if isinstance(h, Elemento) and _local(h.nombre) == nombre:
            return h
    return None


def texto_de(e: Optional[Elemento]) -> str:
    if e is None:
        return ""
    return "".join(h if isinstance(h, str) else texto_de(h) for h in e.hijos)


def sin_espacios(e: Elemento) -> Elemento:
    """Quita el texto que es solo espacio entre etiquetas."""
    con_elementos = any(isinstance(h, Elemento) for h in e.hijos)
    nuevos: List[Nodo] = []
    for h in e.hijos:
        if isinstance(h, str):
            if con_elementos and h.strip() == "":
                continue
            nuevos.append(h)
        else:
            nuevos.append(sin_espacios(h))
    return Elemento(e.nombre, list(e.atributos), nuevos)


def _escapar_texto(s: str) -> str:
    return s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("\r", "&#xD;")


def _escapar_atributo(s: str) -> str:
    return (s.replace("&", "&amp;").replace("<", "&lt;").replace('"', "&quot;")
            .replace("\t", "&#x9;").replace("\n", "&#xA;").replace("\r", "&#xD;"))


def declaraciones(e: Elemento) -> Dict[str, str]:
    m: Dict[str, str] = {}
    for k, v in e.atributos:
        if k == "xmlns":
            m[""] = v
        elif k.startswith("xmlns:"):
            m[k[6:]] = v
    return m


def en_alcance(heredados: Dict[str, str], e: Elemento) -> Dict[str, str]:
    m = dict(heredados)
    m.update(declaraciones(e))
    return m


def canonico(e: Elemento, heredados: Optional[Dict[str, str]] = None) -> str:
    """Serializa en forma canónica C14N 1.0 inclusiva (sin comentarios)."""
    partes: List[str] = []
    _escribir(e, dict(heredados or {}), {}, partes)
    return "".join(partes)


def _escribir(e: Elemento, heredados: Dict[str, str], escritos: Dict[str, str], salida: List[str]) -> None:
    alcance = en_alcance(heredados, e)
    nuevos_ns: List[Tuple[str, str]] = []
    for p, u in alcance.items():
        if p == "xml":
            continue
        anterior = escritos.get(p, "")
        if p == "" and u == "" and anterior == "":
            continue
        if p not in escritos or anterior != u:
            if p != "" and u == "":
                continue
            nuevos_ns.append((p, u))
    nuevos_ns.sort(key=lambda x: x[0])

    comunes = []
    for k, v in e.atributos:
        if k == "xmlns" or k.startswith("xmlns:"):
            continue
        p = _prefijo(k)
        uri = "" if p == "" else alcance.get(p)
        if uri is None:
            raise ValueError(f"Prefijo sin declarar: {k}")
        comunes.append((uri, _local(k), k, v))
    comunes.sort(key=lambda x: (x[0], x[1]))

    salida.append("<" + e.nombre)
    for p, u in nuevos_ns:
        salida.append(f' {"xmlns" if p == "" else "xmlns:" + p}="{_escapar_atributo(u)}"')
    for _, _, k, v in comunes:
        salida.append(f' {k}="{_escapar_atributo(v)}"')
    salida.append(">")
    escritos_hijos = dict(escritos)
    escritos_hijos.update(nuevos_ns)
    for h in e.hijos:
        if isinstance(h, str):
            salida.append(_escapar_texto(h))
        else:
            _escribir(h, alcance, escritos_hijos, salida)
    salida.append(f"</{e.nombre}>")


_ENTIDADES = {"amp": "&", "lt": "<", "gt": ">", "quot": '"', "apos": "'"}
_PATRON_ENTIDAD = re.compile(r"&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);")
_PATRON_NOMBRE = re.compile(r"<([A-Za-z_][\w.:-]*)")
_PATRON_ATRIBUTO = re.compile(r"\s*([A-Za-z_][\w.:-]*)\s*=\s*(\"([^\"]*)\"|'([^']*)')")


def _decodificar(s: str) -> str:
    def reemplazo(m: "re.Match[str]") -> str:
        ent = m.group(1)
        if ent.startswith("#x"):
            return chr(int(ent[2:], 16))
        if ent.startswith("#"):
            return chr(int(ent[1:]))
        if ent not in _ENTIDADES:
            raise ValueError(f"Entidad XML desconocida: {m.group(0)}")
        return _ENTIDADES[ent]

    return _PATRON_ENTIDAD.sub(reemplazo, s)


def leer_xml(xml: str) -> Elemento:
    """Lee un XML sencillo (sin DTD), como el CAF del SII."""
    s = xml.replace("\r\n", "\n").replace("\r", "\n")
    i = 0
    pila: List[Elemento] = []
    raiz: Optional[Elemento] = None

    def agregar_texto(t: str) -> None:
        if not t:
            return
        if not pila:
            if t.strip():
                raise ValueError("Texto fuera del elemento raíz")
            return
        padre = pila[-1]
        if padre.hijos and isinstance(padre.hijos[-1], str):
            padre.hijos[-1] = padre.hijos[-1] + t
        else:
            padre.hijos.append(t)

    while i < len(s):
        lt = s.find("<", i)
        if lt < 0:
            agregar_texto(_decodificar(s[i:]))
            break
        if lt > i:
            agregar_texto(_decodificar(s[i:lt]))
        if s.startswith("<?", lt):
            fin = s.find("?>", lt)
            if fin < 0:
                raise ValueError("Instrucción sin cerrar")
            i = fin + 2
        elif s.startswith("<!--", lt):
            fin = s.find("-->", lt)
            if fin < 0:
                raise ValueError("Comentario sin cerrar")
            i = fin + 3
        elif s.startswith("<![CDATA[", lt):
            fin = s.find("]]>", lt)
            if fin < 0:
                raise ValueError("CDATA sin cerrar")
            agregar_texto(s[lt + 9:fin])
            i = fin + 3
        elif s.startswith("<!", lt):
            raise ValueError("No se aceptan DTD ni declaraciones <! en el XML")
        elif s[lt + 1:lt + 2] == "/":
            fin = s.find(">", lt)
            nombre = s[lt + 2:fin].strip()
            if not pila or pila[-1].nombre != nombre:
                raise ValueError(f"Etiqueta de cierre inesperada: {nombre}")
            pila.pop()
            i = fin + 1
        else:
            m = _PATRON_NOMBRE.match(s, lt)
            if not m:
                raise ValueError(f"XML mal formado cerca de la posición {lt}")
            e = Elemento(m.group(1))
            j = m.end()
            while True:
                a = _PATRON_ATRIBUTO.match(s, j)
                if not a:
                    break
                valor = a.group(3) if a.group(3) is not None else a.group(4)
                e.atributos.append((a.group(1), _decodificar(re.sub(r"[\t\n]", " ", valor))))
                j = a.end()
            while j < len(s) and s[j].isspace():
                j += 1
            vacio = s[j:j + 1] == "/"
            if vacio:
                j += 1
            if s[j:j + 1] != ">":
                raise ValueError(f"XML mal formado en <{e.nombre}>")
            i = j + 1
            if pila:
                pila[-1].hijos.append(e)
            elif raiz is not None:
                raise ValueError("Hay más de un elemento raíz")
            else:
                raiz = e
            if not vacio:
                pila.append(e)
    if pila:
        raise ValueError(f"Falta cerrar <{pila[-1].nombre}>")
    if raiz is None:
        raise ValueError("XML vacío")
    return raiz
