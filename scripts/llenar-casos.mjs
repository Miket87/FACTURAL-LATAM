// Calcula las salidas esperadas de fixtures/entradas.json con la versión
// TypeScript y las guarda en fixtures/casos.json. Python debe dar lo mismo.
// Uso: node scripts/llenar-casos.mjs (después de npm run build en js/)
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const raiz = fileURLToPath(new URL('..', import.meta.url));
const m = await import(`${raiz}js/dist/esm/index.js`);
const entradas = JSON.parse(readFileSync(`${raiz}fixtures/entradas.json`, 'utf8'));
const claves = `${raiz}fixtures/claves-prueba/`;
const firmador = m.firmadorLocal({
  llavePrivada: readFileSync(`${claves}firma-llave.pem`, 'utf8'),
  certificado: readFileSync(`${claves}firma-certificado.pem`, 'utf8'),
});

function aplicar(base, cambios) {
  const d = structuredClone(base);
  for (const [k, v] of Object.entries(cambios)) {
    if (v === null) delete d[k];
    else d[k] = structuredClone(v);
  }
  return d;
}

const codigos = (ps) => ps.map((p) => `${p.codigo}:${p.campo}`);
const ts = entradas.marcaDeTiempo;

const bolivia = entradas.bolivia.map((c) => {
  const datos = aplicar(entradas.boliviaBase, c.cambios);
  const f = m.Factura.bolivia(datos);
  const problemas = f.problemas();
  if (problemas.length) return { nombre: c.nombre, datos, problemas: codigos(problemas) };
  return {
    nombre: c.nombre,
    datos,
    totales: f.totales,
    cuf: f.cuf,
    letras: f.montoEnLetras(),
    qr: f.urlVerificacion(),
    xml: f.xml(),
    xmlFirmado: f.modalidad === 1 ? f.firmar(firmador) : null,
  };
});

const chile = entradas.chile.map((c) => {
  const datos = aplicar(entradas.chileBase, c.cambios);
  const f = m.Factura.chile(datos);
  const problemas = f.problemas();
  if (problemas.length) return { nombre: c.nombre, datos, caf: c.caf, problemas: codigos(problemas) };
  const caf = readFileSync(`${claves}${c.caf}`, 'latin1');
  if (c.errorCaf) {
    try {
      f.timbrar(caf, { fecha: ts });
      throw new Error(`Se esperaba un error de CAF en "${c.nombre}"`);
    } catch (e) {
      if (!e.problemas) throw e;
      return { nombre: c.nombre, datos, caf: c.caf, problemasCaf: codigos(e.problemas) };
    }
  }
  f.timbrar(caf, { fecha: ts });
  return {
    nombre: c.nombre,
    datos,
    caf: c.caf,
    totales: JSON.parse(JSON.stringify(f.totales)),
    id: f.id,
    letras: f.montoEnLetras(),
    ted: f.ted(),
    xml: f.xml({ tmstFirma: ts }),
    xmlFirmado: f.firmar(firmador, { tmstFirma: ts }),
  };
});

const cufOficial = entradas.cufOficial.map((c) => {
  const obtenido = m.generarCuf(c.datos);
  if (obtenido !== c.cuf) throw new Error(`CUF oficial no coincide: ${obtenido} != ${c.cuf}`);
  return c;
});
const rut = entradas.rut.map(([r, v]) => {
  if (m.validarRut(r) !== v) throw new Error(`RUT ${r}: se esperaba ${v}`);
  return [r, v];
});

writeFileSync(`${raiz}fixtures/casos.json`, JSON.stringify({ marcaDeTiempo: ts, cufOficial, rut, bolivia, chile }, null, 1) + '\n');
console.log(`casos.json: ${bolivia.length} de Bolivia, ${chile.length} de Chile, ${cufOficial.length} CUF oficiales, ${rut.length} RUT`);
