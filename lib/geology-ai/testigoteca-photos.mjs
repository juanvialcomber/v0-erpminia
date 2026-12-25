export const BOX_PHOTO_LIMIT = 4 * 1024 * 1024;
const photoKinds = new Set(['general', 'label', 'detail']);
export const isBoxPhotoKind = (value) => photoKinds.has(value);

export function boxPhotoExtension(bytes, mime) {
  const jpg = bytes.length >= 4 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
  const png = bytes.length >= 8 && [137,80,78,71,13,10,26,10].every((byte, i) => bytes[i] === byte);
  const webp = bytes.length >= 16 && [82,73,70,70].every((byte, i) => bytes[i] === byte)
    && [87,69,66,80].every((byte, i) => bytes[i + 8] === byte);
  return mime === 'image/jpeg' && jpg ? 'jpg' :
    mime === 'image/png' && png ? 'png' :
    mime === 'image/webp' && webp ? 'webp' : null;
}
