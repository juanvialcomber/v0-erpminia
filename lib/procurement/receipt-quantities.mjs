// Exact wire validation in millionths; do not round user quantities.
// At 2^33 the gap between adjacent doubles exceeds one millionth.
// Larger quantities must arrive as decimal text before JSON can round them.
const NUMERIC_MICRO_LIMIT = 2 ** 33;
const MICROS_PER_UNIT = BigInt(1_000_000);

function micros(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  if (typeof value === 'number' && value >= NUMERIC_MICRO_LIMIT) return null;
  const raw = String(value).trim();
  if (!/^[0-9]{1,14}(?:\.[0-9]{1,6})?$/.test(raw)) return null;
  const [whole, fraction = ''] = raw.split('.');
  return BigInt(whole) * MICROS_PER_UNIT + BigInt(fraction.padEnd(6, '0'));
}
export function receiptQuantityError(line) {
  if (!line || typeof line !== 'object') return 'Línea de recepción inválida.';
  const received = micros(line.quantity_received);
  const accepted = micros(line.quantity_accepted);
  const rejected = micros(line.quantity_rejected ?? 0);
  if (received === null || received <= BigInt(0)) return 'Cada cantidad recibida debe ser positiva, con hasta seis decimales.';
  if (accepted === null || rejected === null) return 'Aceptado y rechazado deben ser cantidades no negativas, con hasta seis decimales.';
  if (accepted + rejected !== received) return 'Aceptado + rechazado debe coincidir exactamente con recibido.';
  return null;
}

// Do not turn an already-rounded API number into apparently exact input text.
export function receiptPendingQuantityText(ordered, received) {
  const orderedMicros = micros(ordered);
  const receivedMicros = micros(received ?? 0);
  if (orderedMicros === null || receivedMicros === null) return null;
  if (receivedMicros >= orderedMicros) return '0';
  const remaining = orderedMicros - receivedMicros;
  const whole = String(remaining / MICROS_PER_UNIT);
  const fraction = String(remaining % MICROS_PER_UNIT).padStart(6, '0').replace(/0+$/, '');
  return fraction ? `${whole}.${fraction}` : whole;
}
