// Compara la versión TypeScript con fixtures/casos.json (los mismos casos que usa Python).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createPublicKey, verify, X509Certificate } from 'node:crypto';
import { Factura, firmadorLocal, generarCuf, validarRut, leerXml, canonico } from '../dist/esm/index.js';

const raiz = new URL('../../fixtures/', import.meta.url);
const leer = (n) => readFileSync(new URL(`claves-prueba/${n}`, raiz), 'latin1');
const casos = JSON.parse(readFileSync(new URL('casos.json', raiz), 'utf8'));
const firmador = firmadorLocal({ llavePrivada: leer('firma-llave.pem'), certificado: leer('firma-certificado.pem') });
const certificado = new X509Certificate(leer('firma-certificado.pem'));
const cafPublica = createPublicKey(leer('caf-publica.pem'));
const ts = casos.marcaDeTiempo;
const codigos = (ps) => ps.map((p) => `${p.codigo}:${p.campo}`);

for (const c of casos.cufOficial) {
  test(`CUF oficial del SIN ${c.cuf.slice(0, 12)}…`, () => assert.equal(generarCuf(c.datos), c.cuf));
}

test('RUT', () => {
  for (const [rut, valido] of casos.rut) assert.equal(validarRut(rut), valido, rut);
});

/** Busca un elemento por nombre local, en profundidad. */
function buscar(e, nombre) {
  if (e.nombre === nombre || e.nombre.endsWith(`:${nombre}`)) return e;
  for (const h of e.hijos) {
    if (typeof h !== 'string') {
      const r = buscar(h, nombre);
      if (r) return r;
    }
  }
  return undefined;
}
const textoDe = (e) => e.hijos.map((h) => (typeof h === 'string' ? h : textoDe(h))).join('');

/** Verifica SignatureValue sobre el SignedInfo canónico, con el certificado. */
function verificarFirma(xml, algoritmo, ns) {
  const doc = leerXml(xml);
  const firma = doc.hijos[doc.hijos.length - 1];
  assert.equal(firma.nombre, 'Signature');
  const si = buscar(firma, 'SignedInfo');
  const ok = verify(
    algoritmo,
    Buffer.from(canonico(si, ns), 'utf8'),
    certificado.publicKey,
    Buffer.from(textoDe(buscar(firma, 'SignatureValue')), 'base64'),
  );
  assert.ok(ok, 'la firma no verifica');
}

for (const c of casos.bolivia) {
  test(`Bolivia: ${c.nombre}`, () => {
    const f = Factura.bolivia(c.datos);
    if (c.problemas) {
      assert.deepEqual(codigos(f.problemas()), c.problemas);
      assert.throws(() => f.validar(), /problema/);
      return;
    }
    assert.deepEqual(f.problemas(), []);
    assert.deepEqual(f.totales, c.totales);
    assert.equal(f.cuf, c.cuf);
    assert.equal(f.montoEnLetras(), c.letras);
    assert.equal(f.urlVerificacion(), c.qr);
    assert.equal(f.xml(), c.xml);
    if (c.xmlFirmado) {
      const firmado = f.firmar(firmador);
      assert.equal(firmado, c.xmlFirmado);
      verificarFirma(firmado, 'sha256', new Map([
        ['', 'http://www.w3.org/2000/09/xmldsig#'],
        ['xsi', 'http://www.w3.org/2001/XMLSchema-instance'],
      ]));
    } else {
      assert.throws(() => f.firmar(firmador), /no lleva firma/);
    }
  });
}

for (const c of casos.chile) {
  test(`Chile: ${c.nombre}`, () => {
    const f = Factura.chile(c.datos);
    if (c.problemas) {
      assert.deepEqual(codigos(f.problemas()), c.problemas);
      return;
    }
    const caf = leer(c.caf);
    if (c.problemasCaf) {
      assert.throws(() => f.timbrar(caf, { fecha: ts }), (e) => {
        assert.deepEqual(codigos(e.problemas), c.problemasCaf);
        return true;
      });
      return;
    }
    f.timbrar(caf, { fecha: ts });
    assert.deepEqual(JSON.parse(JSON.stringify(f.totales)), c.totales);
    assert.equal(f.id, c.id);
    assert.equal(f.montoEnLetras(), c.letras);
    assert.equal(f.ted(), c.ted);
    assert.equal(f.xml({ tmstFirma: ts }), c.xml);
    const firmado = f.firmar(firmador, { tmstFirma: ts });
    assert.equal(firmado, c.xmlFirmado);
    verificarFirma(firmado, 'sha1', new Map([['', 'http://www.w3.org/2000/09/xmldsig#']]));
    // El timbre se verifica con la llave pública del CAF.
    const ted = leerXml(f.ted());
    const dd = buscar(ted, 'DD');
    const frmt = Buffer.from(textoDe(buscar(ted, 'FRMT')), 'base64');
    assert.ok(verify('sha1', Buffer.from(canonico(dd), 'latin1'), cafPublica, frmt), 'el timbre no verifica');
  });
}
