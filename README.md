# factura-latam

Arma, valida y firma facturas electrónicas de **Bolivia (SIN, SIAT)** y **Chile (SII, DTE)**.
TypeScript/JavaScript (npm) y Python (PyPI), con los mismos resultados byte a byte en los dos.

- Bolivia: factura de compra y venta (documento sector 1), modalidad electrónica en línea (firmada) y computarizada en línea. CUF, XML del esquema del SIN, firma XMLDSig, paquete gzip + base64 + SHA-256 para la recepción y dirección del QR.
- Chile: factura afecta (33), factura exenta (34), nota de débito (56) y nota de crédito (61). Cálculo de neto, exento e IVA, timbre electrónico (TED) con la llave del CAF, firma XMLDSig del documento y texto del timbre para el PDF417.
- Monto en letras con el formato de factura de cada país, con [aletras](https://www.npmjs.com/package/aletras).
- Licencia MIT.

[English below](#english)

## Qué hace y qué no hace

La librería trabaja en tu equipo: arma el XML, revisa los datos, calcula los totales y firma con **tu** certificado.
No guarda tu certificado ni tus folios, y no se conecta por sí sola al SIN ni al SII.

Para enviar, la factura se entrega a un `Transporte`. Puedes escribir el tuyo, o usar `TransporteNube`,
el cliente del servicio en la nube de KHAMBASTECH, que se encarga de lo que cambia todos los días:
códigos CUIS y CUFD, folios CAF, sobre de envío (EnvioDTE), reintentos, contingencia, representación PDF y archivo.

| | Librería (gratis, MIT) | Servicio en la nube (de pago) |
|---|---|---|
| Armar y validar XML | ✓ | ✓ |
| CUF (Bolivia), timbre TED (Chile) | ✓ | ✓ |
| Firmar con tu certificado | ✓ (local) | ✓ (custodia del certificado) |
| Pedir CUIS/CUFD, folios CAF | | ✓ |
| Enviar y consultar estado | interfaz `Transporte` | ✓ |
| PDF, correo al cliente, archivo | | ✓ |

## Instalación

```sh
npm install factura-latam
pip install factura-latam            # armar y validar
pip install "factura-latam[firma]"   # además firmar (instala cryptography)
```

Node 18 o más nuevo. Python 3.9 o más nuevo.

## Bolivia

### TypeScript

```ts
import { readFileSync } from 'node:fs';
import { Factura, firmadorLocal } from 'factura-latam';

const factura = Factura.bolivia({
  modalidad: 1,                        // 1 electrónica (firmada), 2 computarizada
  emisor: {
    nit: '1023456789', razonSocial: 'COMERCIAL ANDINA S.R.L.', municipio: 'La Paz',
    direccion: 'Av. 16 de Julio N° 1490', telefono: '2201234', codigoSucursal: 0, codigoPuntoVenta: 0,
  },
  numeroFactura: 125,
  fechaEmision: '2026-12-14T10:15:30.250',   // hora de Bolivia; también acepta un Date
  cufd: 'BQUE+QytqQUDBKVUFOSVRPQkxVRFZNVFVJBMDAwMDAwM',   // del SIN, vigente
  codigoControl: 'A1B2C3D4E5F6071',                       // viene con el CUFD
  cliente: { nombreRazonSocial: 'Pérez & Asociados', tipoDocumento: 5, numeroDocumento: '4567890013', codigo: 'CLI-0001' },
  items: [
    { actividadEconomica: '477300', codigoProductoSin: '99100', codigoProducto: 'CAF-500',
      descripcion: 'Café molido 500 g', cantidad: '3', unidadMedida: 58, precioUnitario: '45.50' },
  ],
  leyenda: 'Ley N° 453: Tienes derecho a recibir información sobre las características y contenidos de los servicios que utilices.',
  usuario: 'cajero1',
});

if (factura.problemas().length) console.log(factura.problemas());   // [{ codigo, campo, mensaje }]

factura.totales;          // { montoTotal: '136.50', montoTotalSujetoIva: '136.50', creditoFiscal: '17.75', ... }
factura.cuf;              // Código Único de Factura
factura.montoEnLetras();  // 'Ciento treinta y seis 50/100 Bolivianos'
factura.urlVerificacion();// dirección para el QR

const firmador = firmadorLocal({
  llavePrivada: readFileSync('llave.pem', 'utf8'),
  certificado: readFileSync('certificado.pem', 'utf8'),
});
const xmlFirmado = factura.firmar(firmador);   // modalidad 2: factura.xml()
```

### Python

Los mismos datos, con claves en snake_case:

```python
from factura_latam import Factura, firmador_local, paquete_siat

factura = Factura.bolivia({
    "modalidad": 1,
    "emisor": {"nit": "1023456789", "razon_social": "COMERCIAL ANDINA S.R.L.", "municipio": "La Paz",
               "direccion": "Av. 16 de Julio N° 1490", "codigo_sucursal": 0, "codigo_punto_venta": 0},
    "numero_factura": 125,
    "fecha_emision": "2026-12-14T10:15:30.250",
    "cufd": "BQUE+QytqQUDBKVUFOSVRPQkxVRFZNVFVJBMDAwMDAwM",
    "codigo_control": "A1B2C3D4E5F6071",
    "cliente": {"tipo_documento": 5, "numero_documento": "4567890013", "codigo": "CLI-0001"},
    "items": [{"actividad_economica": "477300", "codigo_producto_sin": "99100", "codigo_producto": "CAF-500",
               "descripcion": "Café molido 500 g", "cantidad": "3", "unidad_medida": 58,
               "precio_unitario": "45.50"}],
    "leyenda": "Ley N° 453: ...",
    "usuario": "cajero1",
})
factura.validar()                     # lanza ErrorValidacion con .problemas si algo falla
firmador = firmador_local(open("llave.pem").read(), open("certificado.pem").read())
xml = factura.firmar(firmador)
paquete = paquete_siat(xml)           # {"archivo": base64 del gzip, "hash_archivo": sha256}
```

## Chile

```ts
import { Factura } from 'factura-latam';

const dte = Factura.chile({
  tipo: 33, folio: 60, fechaEmision: '2026-12-14',
  emisor: { rut: '76.000.001-9', razonSocial: 'EMPRESA DE PRUEBA SPA', giro: 'Ferretería',
            acteco: [475201], direccion: 'Av. Providencia 1234', comuna: 'Providencia', ciudad: 'Santiago' },
  receptor: { rut: '76000002-7', razonSocial: 'CONSTRUCTORA DEL SUR LTDA', giro: 'Construcción',
              direccion: 'Calle Ñuble 77', comuna: 'Ñuñoa' },
  items: [
    { nombre: 'Martillo 16 oz', cantidad: '12', unidad: 'UN', precioUnitario: '5990' },
    { nombre: 'Despacho a obra', monto: '15000', exento: true },
  ],
  formaPago: 2, fechaVencimiento: '2027-01-13',
});

dte.totales;   // { montoNeto: 71880, montoExento: 15000, tasaIva: '19', iva: 13657, montoTotal: 100537, ... }
dte.timbrar(readFileSync('FoliosSII76000001933.xml', 'latin1'));   // el CAF que entrega el SII
dte.ted();     // texto del timbre para el código PDF417
const xml = dte.firmar(firmador);   // ISO-8859-1: guárdalo con bytesLatin1(xml)
```

En Python: `dte.timbrar(open("caf.xml", "rb").read())`, `dte.firmar(firmador)` y `bytes_latin1(xml)`.

Notas de crédito y débito (61 y 56) necesitan una referencia con `codigo` 1 (anula), 2 (corrige texto) o 3 (corrige montos).

## Certificado digital

`firmadorLocal` / `firmador_local` usan una llave RSA y un certificado en PEM. Si tu certificado viene en `.p12` o `.pfx`:

```sh
openssl pkcs12 -in certificado.p12 -nocerts -nodes -out llave.pem
openssl pkcs12 -in certificado.p12 -clcerts -nokeys -out certificado.pem
```

Guarda `llave.pem` con el mismo cuidado que el `.p12`. Si prefieres no tener la llave en el servidor,
implementa la interfaz `Firmador` (un token, un HSM o un servicio de custodia): solo tiene que devolver
la firma PKCS#1 v1.5 de unos bytes.

## Validación

`problemas()` devuelve una lista; vacía quiere decir válida. Cada problema tiene un `codigo` que es igual en
TypeScript y Python, el `campo` y un `mensaje` en español. Algunos códigos: `REQUERIDO`, `LARGO`, `DECIMALES`,
`NIT_INVALIDO`, `RUT_INVALIDO`, `FECHA_INVALIDA`, `TARJETA_INVALIDA`, `TIPO_CAMBIO`, `DESCUENTO_EXCEDE`,
`GIFTCARD_EXCEDE`, `MONTO_NO_CUADRA`, `NOTA_SIN_REFERENCIA`, `SIN_MONTO_AFECTO`, `CARACTER_NO_LATIN1`,
`CAF_TIPO`, `CAF_RANGO`, `CAF_RUT`.

Los montos se calculan con aritmética decimal exacta (nunca con coma flotante) y se redondean
a la mitad hacia arriba. Pasa los montos como texto (`'45.50'`) para no perder decimales.

## Envío: contrato del servicio en la nube

`TransporteNube` hace `POST {url}/v1/documentos` con `Authorization: Bearer {apiKey}` y este cuerpo JSON:

```json
{ "pais": "BO", "tipo": "compra-venta", "numero": 125, "identificador": "<CUF o ID>", "firmado": true, "xml": "<XML en base64>" }
```

y espera `{ "estado": "aceptado" | "observado" | "rechazado" | "pendiente", "codigo": "...", "mensajes": [...], "seguimiento": "..." }`.
Cualquier otra respuesta se devuelve como `rechazado` con el código `HTTP_<estado>`.

## Estado frente a la norma oficial

Comprobado:
- El CUF coincide exactamente con dos ejemplos publicados por el SIN (modalidades 1 y 2).
- Las firmas XMLDSig y los timbres se verifican en las pruebas con herramientas independientes (lxml y cryptography).
- TypeScript y Python producen los mismos XML, byte a byte, para todos los casos de `fixtures/casos.json`.

Aún sin confirmar contra los archivos oficiales:
- El orden de los elementos de Bolivia sigue la versión del esquema de agosto de 2021, tomado de ejemplos públicos; falta validar contra el XSD vigente del SIN y revisar cambios de 2025-2026.
- Los largos máximos de campos de Chile y el escape de comillas dentro del timbre.
- Que el SIN y el SII acepten estos documentos: falta probarlos en sus ambientes de pruebas (piloto del SIAT y certificación del SII), con datos y certificados reales del contribuyente.
- No incluye: boleta electrónica (39, 41), guía de despacho (52), otros documentos sector de Bolivia, ni el sobre EnvioDTE.

## Claves de prueba

`fixtures/claves-prueba/` tiene un certificado autofirmado y CAF **falsos**, hechos solo para las pruebas.
No sirven ante el SIN ni el SII.

## Desarrollo

```sh
cd js && npm install && npm test
cd python && python -m pip install -e ".[pruebas]" && python -m pytest
```

`node scripts/llenar-casos.mjs` vuelve a calcular `fixtures/casos.json` desde `fixtures/entradas.json`.

## Licencia

MIT © Miguel Toledo

---

## English

**factura-latam** builds, validates and signs electronic invoices for **Bolivia (SIN, SIAT)** and **Chile (SII, DTE)**,
in TypeScript/JavaScript (npm) and Python (PyPI), with byte-identical output in both.

- Bolivia: purchase-and-sale invoice (sector 1), online electronic (signed) and online computerized modes. CUF code, XML in the SIN schema order, XMLDSig signature, gzip + base64 + SHA-256 package for submission, and the QR verification URL.
- Chile: invoice (33), exempt invoice (34), debit note (56) and credit note (61). Net, exempt and VAT totals, the electronic stamp (TED) signed with the CAF key, the document's XMLDSig signature, and the stamp text for the PDF417 barcode.
- Amount in words in each country's invoice format, via [aletras](https://www.npmjs.com/package/aletras).
- MIT license.

The library runs on your machine and signs with **your** certificate. It does not store your certificate or folios and does not talk to the SIN or the SII by itself. To submit, hand the invoice to a `Transporte`: write your own, or use `TransporteNube`, the client for KHAMBASTECH's hosted service, which handles daily codes (CUIS/CUFD), CAF folios, the EnvioDTE envelope, retries, contingency, PDF and storage.

### Install

```sh
npm install factura-latam
pip install factura-latam            # build and validate
pip install "factura-latam[firma]"   # plus signing (installs cryptography)
```

### Usage

```ts
import { Factura, firmadorLocal } from 'factura-latam';

const invoice = Factura.bolivia({ /* see the Spanish example above */ });
invoice.problemas();            // [] when valid; otherwise { codigo, campo, mensaje }
invoice.totales; invoice.cuf; invoice.montoEnLetras();
const signedXml = invoice.firmar(firmadorLocal({ llavePrivada, certificado }));

const dte = Factura.chile({ tipo: 33, /* ... */ });
dte.timbrar(cafXml);            // the CAF file issued by the SII
const xml = dte.firmar(signer); // ISO-8859-1 document
```

Python uses the same data with snake_case keys: `Factura.bolivia({...})`, `factura.firmar(firmador_local(key_pem, cert_pem))`.

Convert a `.p12` certificate to PEM with `openssl pkcs12` (see above), or implement the `Firmador` interface to sign with a token, HSM or custody service.

### Hosted service contract

`TransporteNube` sends `POST {url}/v1/documentos` with `Authorization: Bearer {apiKey}` and the JSON body shown above, and expects `{ estado, codigo, mensajes, seguimiento }`.

### Status against the official specs

Verified: the CUF matches two examples published by the SIN; XMLDSig signatures and stamps verify with independent tools (lxml and cryptography); TypeScript and Python output is byte-identical. Not yet confirmed: element order against the current official SIN XSD, Chilean field length limits, and acceptance by the SIN pilot and SII certification environments with real taxpayer data. Not included: receipts (39, 41), dispatch guides (52), other Bolivian sectors, and the EnvioDTE envelope.

The keys and CAFs in `fixtures/claves-prueba/` are **fake**, for tests only.

### License

MIT © Miguel Toledo
