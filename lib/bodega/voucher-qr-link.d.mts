export const VOUCHER_QR_ERROR: string;
export function parseVoucherQrLink(
  value: unknown,
  origin: string,
): { ok: boolean; ref: string | null; error: string | null };
