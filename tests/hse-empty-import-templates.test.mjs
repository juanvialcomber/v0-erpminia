import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const paths=["app/dashboard/sostenibilidad/prevencion-riesgos/acciones-correctivas/importar/page.tsx","app/dashboard/sostenibilidad/prevencion-riesgos/capacitaciones/importar/page.tsx","app/dashboard/sostenibilidad/prevencion-riesgos/carpeta-arranque/importar/page.tsx","app/dashboard/sostenibilidad/prevencion-riesgos/epp/importar/page.tsx","app/dashboard/sostenibilidad/prevencion-riesgos/inspecciones-externas/importar/page.tsx"];
for(const path of paths)test(path.split('/').at(-3)+': download contains headers only',()=>{
 const source=readFileSync(new URL('../'+path,import.meta.url),'utf8');
 const lines=source.match(/const headers = (\[[\s\S]*?\]);(?=\s+(?:const csv|return))/);
 assert.ok(lines);
 const output=Function('return '+lines[1] +".join(';')")();
 assert.equal(output.split(/\r?\n/).length,1);
 assert.match(output,/^[A-Z_]+(?:;[A-Z_]+)+$/);
 assert.match(source,/headers\.join\('; '\)|headers\.join\(';'\)/);
 assert.doesNotMatch(source,/\[headers,\s*\.\.\.rows\]/);
});
test('old quoted inspection header still identifies the explicit actual date',()=>{
 const route=readFileSync(new URL('../app/api/sostenibilidad/inspecciones/route.ts',import.meta.url),'utf8');
 const source=route.match(/function normalizeHeader\(value: unknown\) \{[\s\S]*?\n\}/)[0].replace('value: unknown','value');
 const normalize=Function('const normalizeText = value => String(value).trim(); '+source+'; return normalizeHeader')();
 assert.equal(normalize('"FECHA_REALIZADA"'),'fecha_realizada');
 assert.match(route,/fecha_realizada: headers\.findIndex\(\(h\) => \/\^fecha/);
});
