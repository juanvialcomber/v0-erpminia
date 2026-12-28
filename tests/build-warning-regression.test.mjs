import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { transpileTypeScript } from './helpers/transpile-typescript.mjs';

test('the stable TypeScript compiler retains runtime module exports and VM snippet semantics', async () => {
  const module = transpileTypeScript('export function twice(value: number): number { return value * 2; }');
  const imported = await import('data:text/javascript;base64,' + Buffer.from(module).toString('base64'));
  assert.equal(imported.twice(6), 12);
  const code = transpileTypeScript('const input: number = 7;');
  assert.equal(runInNewContext(code + '\ninput * 3'), 21);
  assert.throws(() => transpileTypeScript('const broken: = ;'), /Type expected|Expression expected/);
});

test('PWA icon routes render the original PNG dimensions under the stable Node runtime', async () => {
  for (const size of [192, 512]) {
    const source = readFileSync(new URL('../app/api/pwa/icon-' + size + '/route.tsx', import.meta.url), 'utf8');
    const compiled = ts.transpileModule(source, {
      compilerOptions: {
        module: ts.ModuleKind.ESNext,
        target: ts.ScriptTarget.ESNext,
        jsx: ts.JsxEmit.ReactJSX,
        verbatimModuleSyntax: true,
      },
    }).outputText;
    const script = compiled.replace(/from ["']next\/og["']/g, 'from ' + JSON.stringify(import.meta.resolve('next/og.js')))
      .replace(/from ["']react\/jsx-runtime["']/g, 'from ' + JSON.stringify(import.meta.resolve('react/jsx-runtime')));
    const route = await import('data:text/javascript;base64,' + Buffer.from(script).toString('base64'));
    assert.equal(route.runtime, 'nodejs');
    const response = await route.GET();
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /^image\/png/);
    assert.match(response.headers.get('cache-control'), /no-store/);
    const data = Buffer.from(await response.arrayBuffer());
    assert.equal(data.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
    assert.equal(data.readUInt32BE(16), size);
    assert.equal(data.readUInt32BE(20), size);
  }
});
