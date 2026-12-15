import sys
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]

try:  # aletras publicado, o la copia hermana del repositorio mientras no se publique
    import aletras  # noqa: F401
except ImportError:  # pragma: no cover
    sys.path.insert(0, str(RAIZ.parent / "aletras" / "python" / "src"))
