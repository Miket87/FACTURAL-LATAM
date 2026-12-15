import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { createRequire } from 'node:module';
import * as fl from '../dist/esm/index.js';
import { dec, dividir, redondear, fijo, texto } from '../dist/esm/decimal.js';

const raiz = new URL('../../fixtures/', import.meta.url);
const casos = JSON.parse(readFileSync(new URL('casos.json', raiz), 'utf8'));

test('decimal exacto', () => {
  assert.equal(fijo(redondear(dec('2.345'), 2), 2), '2.35');
  assert.equal(fijo(redondear(dec('-2.345'), 2), 2), '-2.35');
  assert.equal(fijo(dividir(dec('10'), dec('3'), 2), 2), '3.33');
  assert.equal(texto(dec('1.500')), '1.5');
  assert.throws(() => dec(1e21));
  assert.throws(() => dec('1e5'));
});

test('módulo 11, RUT y normalización', () => {
  assert.equal(fl.digitoModulo11('0'), '0');
  assert.equal(fl.digitoRut('76000001'), '9');
  assert.equal(fl.normalizarRut('76.000.001-9'), '76000001-9');
  assert.equal(fl.normalizarRut('0760000019'), '76000001-9');
});

test('forma canónica y lector XML', () => {
  const e = fl.leerXml('<a xmlns="urn:x" z="1" b="&quot;2&quot;"><b>&lt;&amp;&gt;</b><c/><!-- fuera --></a>');
  assert.equal(fl.canonico(e), '<a xmlns="urn:x" b="&quot;2&quot;" z="1"><b>&lt;&amp;&gt;</b><c></c></a>');
  assert.throws(() => fl.leerXml('<!DOCTYPE a [<!ENTITY x "y">]><a>&x;</a>'));
});

test('fechas', () => {
  assert.equal(fl.fechaBolivia(new Date('2026-12-15T04:00:00.123Z')), '2026-12-15T00:00:00.123');
  assert.equal(fl.fechaHoraChile(new Date('2026-07-01T16:00:00Z')), '2026-07-01T12:00:00');
  assert.equal(fl.fechaHoraChile(new Date('2026-12-01T16:00:00Z')), '2026-12-01T13:00:00');
});

test('paquete para el SIAT', () => {
  const p = fl.paqueteSiat('<a>ñ</a>');
  const crudo = Buffer.from(p.archivo, 'base64');
  assert.equal(gunzipSync(crudo).toString('utf8'), '<a>ñ</a>');
  assert.equal(p.hashArchivo, createHash('sha256').update(crudo).digest('hex'));
});

test('CAF y latin1', () => {
  const caf = fl.leerCaf(readFileSync(new URL('claves-prueba/caf-prueba-33.xml', raiz), 'latin1'));
  assert.deepEqual([caf.rutEmisor, caf.tipo, caf.desde, caf.hasta], ['76000001-9', 33, 1, 1000]);
  assert.throws(() => fl.bytesLatin1('<a>€</a>'));
});

test('validar lanza ErrorValidacion', () => {
  const f = fl.Factura.bolivia({});
  assert.throws(() => f.validar(), fl.ErrorValidacion);
  assert.throws(() => f.cuf, fl.ErrorValidacion);
});

function fetchFalso(status, cuerpo) {
  const llamadas = [];
  const f = async (url, init) => {
    llamadas.push({ url, init });
    return { ok: status >= 200 && status < 300, status, json: async () => cuerpo };
  };
  return { f, llamadas };
}

test('TransporteNube', async () => {
  const { f, llamadas } = fetchFalso(200, { estado: 'aceptado', codigo: '908', mensajes: ['ok'], seguimiento: 'T-1' });
  const t = new fl.TransporteNube({ url: 'https://api.ejemplo.test/', apiKey: 'clave', fetch: f });
  const r = await t.enviar({ pais: 'BO', tipo: 'compra-venta', numero: 1, identificador: 'CUF', xml: '<a>ñ</a>', firmado: true });
  assert.deepEqual([r.estado, r.codigo, r.seguimiento], ['aceptado', '908', 'T-1']);
  assert.equal(llamadas[0].url, 'https://api.ejemplo.test/v1/documentos');
  assert.equal(llamadas[0].init.headers.authorization, 'Bearer clave');
  assert.equal(Buffer.from(JSON.parse(llamadas[0].init.body).xml, 'base64').toString('utf8'), '<a>ñ</a>');

  const malo = new fl.TransporteNube({ url: 'https://api.ejemplo.test', apiKey: 'clave', fetch: fetchFalso(500, {}).f });
  const r2 = await malo.enviar({ pais: 'CL', tipo: '33', numero: 1, identificador: 'F1T33', xml: '<a/>', firmado: false });
  assert.deepEqual([r2.estado, r2.codigo], ['rechazado', 'HTTP_500']);
});

test('enviar entrega el documento al transporte', async () => {
  const c = casos.bolivia[0];
  let doc;
  const r = await fl.Factura.bolivia(c.datos).enviar({ enviar: async (d) => ((doc = d), { estado: 'pendiente', mensajes: [] }) });
  assert.equal(r.estado, 'pendiente');
  assert.equal(doc.identificador, c.cuf);
  assert.equal(doc.firmado, false);
});

test('también funciona con require (CommonJS)', () => {
  const require = createRequire(import.meta.url);
  const cjs = require('../dist/cjs/index.js');
  assert.equal(cjs.Factura.bolivia(casos.bolivia[0].datos).cuf, casos.bolivia[0].cuf);
  assert.equal(cjs.VERSION, fl.VERSION);
});
