// Shared validation for voucher QR payloads opened on the same MOTIL origin.
export const VOUCHER_QR_ERROR = 'Abre el enlace QR del vale de MOTIL.';

export function parseVoucherQrLink(value, origin) {
  if (typeof value !== 'string' || !value.trim()) return { ok: false, ref: null, error: VOUCHER_QR_ERROR };
  try {
    const url = new URL(value.trim(), origin);
    if (url.origin !== origin || url.pathname !== '/dashboard/bodega/vales') throw new Error('invalid_target');
    const ref = url.searchParams.get('qr');
    if (!ref) throw new Error('missing_qr');
    return { ok: true, ref, error: null };
  } catch {
    return { ok: false, ref: null, error: VOUCHER_QR_ERROR };
  }
}
