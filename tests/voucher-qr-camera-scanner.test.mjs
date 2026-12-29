import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseVoucherQrLink } from '../lib/bodega/voucher-qr-link.mjs';

const origin = 'https://www.motil.app';

test('parser QR acepta enlace válido absoluto o relativo del mismo origen', () => {
  const ref = '8f7f9a30-1234-4abc-9def-000000000001';
  assert.deepEqual(parseVoucherQrLink(`${origin}/dashboard/bodega/vales?qr=${ref}`, origin), { ok: true, ref, error: null });
  assert.deepEqual(parseVoucherQrLink(`/dashboard/bodega/vales?qr=${ref}&x=1`, origin), { ok: true, ref, error: null });
});

test('parser QR rechaza otro origen, otra ruta, enlace vacío o sin qr sin lanzar', () => {
  for (const value of [
    'https://otro-dominio.cl/dashboard/bodega/vales?qr=abc',
    `${origin}/dashboard/bodega?qr=abc`,
    `${origin}/dashboard/bodega/vales`,
    '',
    null,
    123,
  ]) {
    const out = parseVoucherQrLink(value, origin);
    assert.equal(out.ok, false);
    assert.equal(out.ref, null);
    assert.equal(out.error, 'Abre el enlace QR del vale de MOTIL.');
  }
});

test('página integra parser compartido y escáner con limpieza de cámara y respaldo manual', () => {
  const page = readFileSync(new URL('../app/dashboard/bodega/vales/page.tsx', import.meta.url), 'utf8');
  const scanner = readFileSync(new URL('../components/bodega/voucher-qr-scanner.tsx', import.meta.url), 'utf8');
  assert.match(page, /<VoucherQrScanner onDetected=/);
  assert.match(page, /parseVoucherQrLink\(value,window\.location\.origin\)/);
  assert.match(page, /name="link"/, 'mantiene el respaldo manual por enlace');
  assert.match(scanner, /track\.stop\(\)/);
  assert.match(scanner, /cancelled = true/);
  assert.match(scanner, /type="button"/);
  assert.doesNotMatch(scanner, /from ['"](?:qrcode|html5-qrcode|jsqr)/, 'sin dependencias externas nuevas');
});
