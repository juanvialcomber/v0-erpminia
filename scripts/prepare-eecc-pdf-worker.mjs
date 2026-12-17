import { mkdirSync, copyFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);
const packagePath = require.resolve('pdfjs-dist/package.json');
const { version } = require(packagePath);
const dir = new URL('../public/vendor/eecc-pdf/', import.meta.url);
mkdirSync(dir, { recursive: true });
copyFileSync(join(dirname(packagePath), 'build/pdf.worker.min.mjs'), new URL(`pdf.worker-${version}.mjs`, dir));
