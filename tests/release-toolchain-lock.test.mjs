import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';

const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
const manifest=JSON.parse(read('package.json'));
const lock=read('pnpm-lock.yaml');
const gate=read('.github/workflows/production-release-gate.yml');
const vercel=JSON.parse(read('vercel.json'));

test('prebuild executes installed ESLint from an exact checked-in resolution',()=>{
  const version=manifest.devDependencies.eslint;
  assert.match(version,/^\d+\.\d+\.\d+$/);
  const entry=lock.match(/^      eslint:\r?\n        specifier: (\S+)\r?\n        version: (\S+)$/m);
  assert.equal(entry?.[1],version);
  assert.equal(entry?.[2].split('(')[0],version);
  assert.equal(manifest.scripts['lint:eslint'],'eslint tests scripts --max-warnings=0');
  assert.match(manifest.scripts.prebuild,/\bpnpm lint:eslint\b/);
  assert.doesNotMatch(manifest.scripts.prebuild,/\b(dlx|npx|pnpx)\b/);
});

test('the production gate verifies the frozen lock before build and watches build inputs',()=>{
  assert.match(manifest.packageManager,/^pnpm@\d+\.\d+\.\d+$/);
  assert.match(gate,/- run: pnpm install --frozen-lockfile[\s\S]*- run: pnpm build/);
  for(const expected of ['tests/**','eslint.config.mjs','pnpm-workspace.yaml','vercel.json','pnpm-lock.yaml']){
    assert.ok(gate.includes("- '"+expected+"'"),'missing release gate trigger: '+expected);
  }
  assert.equal(vercel.buildCommand,'pnpm build');
});
