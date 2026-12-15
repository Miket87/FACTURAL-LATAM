# Cambios

Formato basado en [Keep a Changelog](https://keepachangelog.com/es-ES/1.1.0/); versiones según [SemVer](https://semver.org/lang/es/).

## [0.1.0] - 2026-12-15

Primera versión, sin publicar.

### Agregado
- Bolivia (SIN, SIAT): factura de compra y venta (sector 1) en modalidad electrónica en línea y computarizada en línea; CUF con verificador módulo 11 (comprobado con dos ejemplos del SIN); XML en el orden del esquema de 2021; firma XMLDSig envolvente RSA-SHA256; paquete gzip + base64 + SHA-256; dirección del QR; crédito fiscal informativo.
- Chile (SII): DTE 33, 34, 56 y 61; cálculo de neto, exento e IVA; lectura del CAF; timbre TED firmado con la llave del CAF; firma XMLDSig RSA-SHA1 con KeyValue y X509Data; texto del timbre para PDF417; codificación ISO-8859-1.
- Validación con códigos de problema iguales en TypeScript y Python.
- Aritmética decimal exacta y redondeo a la mitad hacia arriba.
- Interfaz `Firmador` (firma local o en custodia) e interfaz `Transporte` con el cliente `TransporteNube`.
- Monto en letras con aletras.
- Casos compartidos (`fixtures/casos.json`) que TypeScript y Python reproducen byte a byte; verificación independiente de firmas y timbres con lxml y cryptography.

### Antes de publicar
- Publicar aletras en npm (la dependencia ya apunta a `^0.9.0`).
- Validar contra los XSD oficiales vigentes y probar en el piloto del SIAT y en la certificación del SII.
