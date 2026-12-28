import { runInNewContext } from 'node:vm';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as filters from '../lib/production/geology-exception-filter.mjs';
import ts from 'typescript';

const top = ['foundation', 'validation', 'support', 'unknown', 'validation']
  .map((recovery_priority, i) => ({ recovery_priority, evidence: 'item'+i, pattern_types: [], reasons: [] }));

test('original positions and unknown priorities', () => {
  for (const [key, expected] of Object.entries({ all:[0,1,2,3,4], foundation:[0], validation:[1,4], support:[2] })) {
    assert.deepEqual(filters.filterExceptions(top, key).map(x => x.index), expected);
  }
  assert.deepEqual(filters.filterExceptions([], 'all'), []);
});

test('actual TSX with isolated hooks and API responses', () => {
  const source = readFileSync(new URL('../components/production/geologia-next-best-evidence.tsx', import.meta.url), 'utf8');
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 } }).outputText;
  const exports = {};
  let response = { data: { top, rows: top, scope_boundaries: [], source_pattern_count: 77 } };
  let priority = 'all';
  const jsx = (type, props) => ({type, props});
  const mocks = {
    'react/jsx-runtime': {jsx, jsxs:jsx, Fragment:'fragment'},
    react: {useState: () => [priority, v => { priority = v; }]},
    swr: {__esModule:true, default: () => response},
    '@/lib/production/geology-exception-filter.mjs': filters,
    '@/components/ui/state-panel': {StatePanel:'panel'}, 'lucide-react': {}
  };
  runInNewContext(code, { exports, require: id => mocks[id] });
  function render() {
    const nodes = [];
    function walk(x) {
      if (Array.isArray(x)) return x.forEach(walk);
      if (x?.props) { nodes.push(x); walk(x.props.children); }
    }
    const tree = exports.GeologiaNextBestEvidence();
    walk(tree);
    return { nodes, text: JSON.stringify(tree) };
  }
  const initial = render();
  const articles = view => view.nodes.filter(n => n.type === 'article');
  assert.equal(articles(initial).length, 3);
  initial.nodes.find(n => n.type === 'select').props.onChange({target:{value:'validation'}});
  const result = render();
  assert.deepEqual(articles(result), articles(initial));
  assert.match(result.text, /77/);
  assert.match(result.text, /item4/);
  assert.doesNotMatch(result.text, /item3/);
  response.data.top = [top[0]];
  assert.match(render().text, /Sin coincidencias/);
  response.data.top = [];
  response.data.rows = [];
  assert.doesNotMatch(render().text, /item0/);
  response.error = new Error('API');
  assert.equal(render().nodes[0].props.tone, 'error');
});
