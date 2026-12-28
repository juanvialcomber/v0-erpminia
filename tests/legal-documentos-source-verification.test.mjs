import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transpileTypeScript } from './helpers/transpile-typescript.mjs';
import { runInNewContext } from 'node:vm';

const PAGE_PATH = process.env.LEGAL_DOCUMENTOS_PAGE_PATH
  ? process.env.LEGAL_DOCUMENTOS_PAGE_PATH
  : new URL('../app/dashboard/legal/documentos/page.tsx', import.meta.url).pathname;

const BAD_JSON = Symbol('bad-json');

function jsonResponse(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => {
      if (body === BAD_JSON) throw new SyntaxError('Unexpected token < in JSON');
      return body;
    },
  };
}

const doc = (id, status) => ({ id, title: `Doc ${id}`, status, description: '', category: 'legal', documentType: 'legal' });
const plain = (value) => JSON.parse(JSON.stringify(value));

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function settle() {
  for (let i = 0; i < 8; i += 1) await new Promise((resolve) => setImmediate(resolve));
}

function pureHelpers(source) {
  if (!source.includes('function computeDocumentStats') || !source.includes('function describeSourceError')) {
    return null;
  }
  const start = source.indexOf('interface DocumentStats');
  const end = source.indexOf('export default function ');
  assert.ok(start >= 0 && end > start, 'helper slice must exist');
  const js = transpileTypeScript(source.slice(start, end));
  return runInNewContext(
    `(function () {\n${js}\nreturn { parseDocumentsPayload, computeDocumentStats, describeSourceError };\n})()`,
    { Set },
  );
}

function mountPage(fetchImpl, sourceText = readFileSync(PAGE_PATH, 'utf8')) {
  const componentStart = sourceText.indexOf('export default function ');
  const paramsStart = sourceText.indexOf('(', componentStart);
  const jsxStart = sourceText.indexOf('  return (\n', componentStart);
  assert.ok(componentStart >= 0 && paramsStart > componentStart && jsxStart > paramsStart, 'component pre-JSX section found');
  const helpersStart = sourceText.indexOf('interface DocumentStats');
  const helpersSrc = helpersStart >= 0 ? sourceText.slice(helpersStart, componentStart) : '';
  const body =
    `${helpersSrc}\nfunction Component${sourceText.slice(paramsStart, jsxStart)}\n` +
    '  return { loadDocuments, handleDelete, handleView, handleApprove, handleReject, state: () => ({ ' +
    'documents, loading, ' +
    "sourceVerified: typeof sourceVerified === 'undefined' ? null : sourceVerified, " +
    "sourceError: typeof sourceError === 'undefined' ? null : sourceError, " +
    'stats, reviewOpen, selectedDoc }) };\n}\n';
  const code = transpileTypeScript(body);

  const states = [];
  const refs = [];
  const effects = [];
  const cleanups = [];
  let pendingEffects = [];
  let cursorS = 0;
  let cursorR = 0;
  let cursorE = 0;
  let unmounted = false;
  let updatesAfterUnmount = 0;
  let api = null;

  const calls = [];
  const sandbox = {
    fetch: (url, init = {}) => {
      const index = calls.length;
      calls.push({ url, init });
      return Promise.resolve(fetchImpl(url, init, index));
    },
    AbortController,
    console: { error() {}, warn() {}, log() {} },
    Set,
  };

  const reactHooks = {
    useState(initial) {
      const i = cursorS++;
      if (!(i in states)) states[i] = typeof initial === 'function' ? initial() : initial;
      const setState = (next) => {
        if (unmounted) {
          updatesAfterUnmount += 1;
          return;
        }
        states[i] = typeof next === 'function' ? next(states[i]) : next;
      };
      return [states[i], setState];
    },
    useRef(initial) {
      const i = cursorR++;
      if (!(i in refs)) refs[i] = { current: initial };
      return refs[i];
    },
    useEffect(fn, deps) {
      const i = cursorE++;
      const prev = effects[i];
      const changed = !prev || deps.some((d, j) => !Object.is(d, prev.deps[j]));
      if (changed) {
        pendingEffects.push(() => {
          cleanups[i]?.();
          effects[i] = { deps };
          cleanups[i] = fn();
        });
      }
    },
  };

  const renderOnce = () => {
    cursorS = 0;
    cursorR = 0;
    cursorE = 0;
    pendingEffects = [];
    Object.assign(sandbox, reactHooks);
    api = runInNewContext(`(function () {\n${code}\nreturn Component();\n})()`, sandbox);
    const toRun = pendingEffects;
    pendingEffects = [];
    for (const run of toRun) run();
  };

  renderOnce();
  return {
    source: sourceText,
    calls,
    render() {
      renderOnce();
      return plain(api.state());
    },
    loadDocuments: () => {
      renderOnce();
      return api.loadDocuments();
    },
    handleDelete: (id) => {
      renderOnce();
      return api.handleDelete(id);
    },
    handleView: (target) => {
      renderOnce();
      return api.handleView(target);
    },
    handleApprove: (id, obs) => {
      renderOnce();
      return api.handleApprove(id, obs);
    },
    handleReject: (id, obs) => {
      renderOnce();
      return api.handleReject(id, obs);
    },
    unmount() {
      unmounted = true;
      for (const cleanup of cleanups) if (typeof cleanup === 'function') cleanup();
    },
    get updatesAfterUnmount() {
      return updatesAfterUnmount;
    },
  };
}

test('1. 200 vacío verificado muestra ceros reales y estado verificado, no "No disponible"', async () => {
  const app = mountPage(async () => jsonResponse({ documents: [], total: 0 }));
  await settle();
  const view = app.render();
  assert.equal(view.loading, false);
  assert.equal(view.sourceVerified, true);
  assert.equal(view.sourceError, null);
  assert.deepEqual(view.stats, { total: 0, vigentes: 0, en_revision: 0, rechazados: 0 });
  assert.deepEqual(view.documents, []);
});

test('2. 403 no produce contadores en cero ni filas verificadas', async () => {
  const app = mountPage(async () => jsonResponse({ error: 'Forbidden' }, 403));
  await settle();
  const view = app.render();
  assert.equal(view.loading, false);
  assert.equal(view.sourceVerified, false);
  assert.equal(view.stats, null);
  assert.equal(view.sourceError?.kind, 'forbidden');
  assert.equal(view.sourceError?.status, 403);
});

test('3. 401 y 500 se distinguen entre sí y de un 200 vacío', async () => {
  const unauth = mountPage(async () => jsonResponse({ error: 'Unauthorized' }, 401));
  await settle();
  assert.equal(unauth.render().sourceError?.kind, 'unauthorized');
  assert.equal(unauth.render().sourceError?.status, 401);
  assert.equal(unauth.render().stats, null);

  const serverError = mountPage(async () => jsonResponse({ error: 'DB unavailable' }, 500));
  await settle();
  assert.equal(serverError.render().sourceError?.kind, 'http_error');
  assert.equal(serverError.render().sourceError?.status, 500);
  assert.equal(serverError.render().stats, null);
});

test('4. JSON inválido y shape inválido se distinguen; un 200 con filas válidas verifica', async () => {
  const badJson = mountPage(async () => jsonResponse(BAD_JSON, 200));
  await settle();
  assert.equal(badJson.render().sourceError?.kind, 'invalid_json');
  assert.equal(badJson.render().stats, null);

  for (const payload of [{ documents: 'nope', total: 0 }, { documents: [null], total: 1 }, { total: 0 }]) {
    const badShape = mountPage(async () => jsonResponse(payload, 200));
    await settle();
    assert.equal(badShape.render().sourceError?.kind, 'invalid_shape', JSON.stringify(payload));
    assert.equal(badShape.render().stats, null);
  }

  const valid = mountPage(async () => jsonResponse({ documents: [doc('d1', 'active')], total: 1 }, 200));
  await settle();
  assert.equal(valid.render().sourceVerified, true);
  assert.equal(valid.render().stats.total, 1);
});

test('5. fallo de red distingue network_error sin inventar contadores', async () => {
  const app = mountPage(async () => {
    throw new TypeError('fetch failed');
  });
  await settle();
  const view = app.render();
  assert.equal(view.sourceError?.kind, 'network_error');
  assert.equal(view.sourceError?.afterVerified, false);
  assert.equal(view.stats, null);
  assert.equal(view.sourceVerified, false);
});

test('6. recarga fallida tras evidencia verificada invalida datos previos y bloquea acciones', async () => {
  let fail = false;
  const app = mountPage(async (_url) => {
    if (fail) return jsonResponse({ error: 'boom' }, 500);
    return jsonResponse({ documents: [doc('d1', 'pending_l1')], total: 1 }, 200);
  });
  await settle();
  assert.equal(app.render().stats?.total, 1);
  assert.equal(app.render().sourceVerified, true);

  fail = true;
  await app.loadDocuments();
  await settle();
  const after = app.render();
  assert.equal(after.sourceVerified, false);
  assert.equal(after.stats, null);
  assert.deepEqual(after.documents, []);
  assert.equal(after.sourceError?.kind, 'http_error');
  assert.equal(after.sourceError?.afterVerified, true);

  app.handleView('d1');
  await app.handleApprove('d1', 'obs');
  await app.handleReject('d1', 'obs');
  await app.handleDelete('d1');
  assert.equal(app.render().reviewOpen, false);
  assert.equal(app.calls.filter((c) => c.url.includes('/review') || c.init?.method === 'DELETE').length, 0);

  const helpers = pureHelpers(app.source);
  if (helpers) {
    const msg = helpers.describeSourceError(after.sourceError);
    assert.match(msg, /evidencia anterior se invalidó/);
    assert.match(msg, /no significa que no existan documentos/);
  }
});

test('7. carrera entre recargas: gana la última emitida aunque la anterior termine después', async () => {
  const gates = [deferred(), deferred()];
  const app = mountPage((_url, _init, index) => gates[index]?.promise ?? new Promise(() => {}));
  const firstSignal = app.calls[0].init.signal;
  const second = app.loadDocuments();
  await settle();

  gates[1].resolve(jsonResponse({ documents: [doc('nuevo', 'active')], total: 1 }, 200));
  await second;
  await settle();
  assert.equal(app.render().documents[0]?.id, 'nuevo');

  gates[0].resolve(jsonResponse({ error: 'late failure' }, 500));
  await settle();
  const view = app.render();
  assert.equal(view.sourceVerified, true);
  assert.equal(view.sourceError, null);
  assert.equal(view.documents[0]?.id, 'nuevo');
  assert.equal(firstSignal?.aborted, true);
});

test('8. desmontaje aborta la carga en curso y no aplica estado tardío', async () => {
  const gate = deferred();
  const app = mountPage(() => gate.promise);
  await settle();
  const signal = app.calls[0].init.signal;
  app.unmount();
  gate.resolve(jsonResponse({ documents: [doc('late', 'active')], total: 1 }, 200));
  await settle();
  assert.equal(signal?.aborted ?? false, true, 'abort signal must cancel in-flight request');
  assert.equal(app.updatesAfterUnmount, 0);
});

test('9. contadores, permisos, revisión L1, borrado y recarga usan solo evidencia verificada', async () => {
  const helpers = pureHelpers(readFileSync(PAGE_PATH, 'utf8'));
  assert.ok(helpers, 'pure verification helpers must exist');
  assert.deepEqual(
    plain(helpers.computeDocumentStats([
      doc('1', 'active'),
      doc('2', 'aprobado'),
      doc('3', 'pending_l1'),
      doc('4', 'pending_l2'),
      doc('5', 'rejected'),
      doc('6', 'rechazado'),
      doc('7', 'draft'),
    ])),
    { total: 7, vigentes: 2, en_revision: 2, rechazados: 2 },
  );
  assert.equal(helpers.parseDocumentsPayload({ documents: [{ id: 9, status: 'active' }] }), null);
  assert.equal(helpers.parseDocumentsPayload({ documents: [{ id: 'x', status: 'invented' }] }), null);

  let version = 1;
  const app = mountPage(async (url, init) => {
    if (url.startsWith('/api/documents/review')) {
      assert.equal(init.method, 'POST');
      assert.equal(init.credentials, 'include');
      return jsonResponse({ ok: true }, 200);
    }
    if (url.startsWith('/api/documents/delete')) {
      assert.equal(init.method, 'DELETE');
      assert.equal(init.credentials, 'include');
      version = 3;
      return jsonResponse({ ok: true }, 200);
    }
    assert.equal(url, '/api/legal/documentos');
    if (version === 1) {
      return jsonResponse(
        { documents: [doc('d1', 'pending_l1'), doc('d2', 'active'), doc('d3', 'rejected')], total: 3 },
        200,
      );
    }
    return jsonResponse({ documents: [doc('d2', 'active'), doc('d3', 'rejected')], total: 2 }, 200);
  });
  await settle();
  assert.deepEqual(app.render().stats, { total: 3, vigentes: 1, en_revision: 1, rechazados: 1 });

  await app.handleApprove('d1', 'visto');
  await settle();
  const reviewCall = app.calls.find((c) => c.url === '/api/documents/review');
  assert.ok(reviewCall);
  assert.deepEqual(JSON.parse(reviewCall.init.body), {
    documentId: 'd1',
    action: 'approve',
    observations: 'visto',
    reviewLevel: 'L1',
  });
  assert.equal(app.render().sourceVerified, true);

  version = 2;
  await app.handleReject('d1', 'corregir');
  await settle();
  const rejects = app.calls.filter((c) => c.url === '/api/documents/review').map((c) => JSON.parse(c.init.body));
  assert.equal(rejects.at(-1).action, 'reject');
  assert.equal(rejects.at(-1).reviewLevel, 'L1');

  await app.handleDelete('d1');
  await settle();
  assert.ok(app.calls.some((c) => c.url === '/api/documents/delete?id=d1' && c.init.method === 'DELETE'));
  assert.equal(app.render().stats?.total, 2);
});

test('10. JSX solo renderiza contadores, listas y modal con evidencia verificada y ofrece reintento', () => {
  const source = readFileSync(PAGE_PATH, 'utf8');
  assert.match(source, /sourceVerified\s*&&\s*stats\s*\?\s*stats\.total\s*:\s*'No disponible'/);
  assert.match(source, /role="alert"/);
  assert.match(source, /Reintentar/);
  assert.match(source, /isOpen=\{sourceVerified\s*&&\s*reviewOpen\}/);
  assert.ok(!source.includes('isOpen={reviewOpen}'), 'modal must never open from unverified data');
});

test('11. funciones existentes conservadas tras carga 200: ver, aprobar, rechazar y borrar', async () => {
  const app = mountPage(async (url) => {
    if (url === '/api/legal/documentos') {
      return jsonResponse({ documents: [doc('d1', 'active'), doc('d2', 'pending_l2')], total: 2 }, 200);
    }
    if (url.startsWith('/api/documents/delete')) return jsonResponse({ ok: true }, 200);
    return jsonResponse({ ok: true }, 200);
  });
  await settle();
  app.handleView('d2');
  assert.equal(app.render().reviewOpen, true);
  assert.equal(app.render().selectedDoc?.id, 'd2');
  await app.handleApprove('d1', 'ok');
  await app.handleReject('d2', 'ajustar');
  await app.handleDelete('d1');
  const reviews = app.calls.filter((c) => c.url === '/api/documents/review').map((c) => JSON.parse(c.init.body));
  assert.deepEqual(reviews.map((r) => [r.action, r.reviewLevel]), [['approve', 'L1'], ['reject', 'L1']]);
  assert.ok(app.calls.some((c) => c.url === '/api/documents/delete?id=d1'));
  assert.ok(app.source.includes('DocumentUpload module="legal" category="documentos" onUploadSuccess={loadDocuments}'));
  assert.ok(app.source.includes('/dashboard/legal/documentos/importar'));
  assert.ok(app.source.includes('/dashboard/legal/importar'));
});

test('12. loader consulta la ruta real del módulo con credenciales y sin método de mutación', async () => {
  const app = mountPage(async () => jsonResponse({ documents: [], total: 0 }, 200));
  await settle();
  const getCalls = app.calls.filter((c) => c.url === '/api/legal/documentos');
  assert.ok(getCalls.length >= 1);
  assert.equal(getCalls[0].init.credentials, 'include');
  assert.equal(getCalls[0].init.method, undefined);
});

test('13. legacy review aliases count as in review and appear in the same tab', () => {
  const source = readFileSync(PAGE_PATH, 'utf8');
  const helpers = pureHelpers(source);
  assert.equal(helpers.computeDocumentStats([doc('a', 'en_revision_l1'), doc('b', 'en_revision_l2')]).en_revision, 2);
  assert.match(source, /documents\.filter\(isDocumentInReview\)/);
});

test('14. malformed text fields cannot be accepted as verified source data', () => {
  const helpers = pureHelpers(readFileSync(PAGE_PATH, 'utf8'));
  for (const field of ['title', 'description', 'category', 'documentType']) {
    const raw = { id: 'd1', status: 'active', title: 'Doc', description: '', category: 'legal', documentType: 'legal', [field]: { malformed: true } };
    assert.equal(helpers.parseDocumentsPayload({documents:[raw],total:1}), null, field);
  }
});
