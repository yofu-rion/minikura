const BASE64 =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export function bytesToBase64(bytes: Uint8Array): string {
  let result = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const b = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const c = i + 2 < bytes.length ? bytes[i + 2] : 0;
    result += BASE64[a >> 2];
    result += BASE64[((a & 3) << 4) | (b >> 4)];
    result +=
      i + 1 < bytes.length ? BASE64[((b & 15) << 2) | (c >> 6)] : '=';
    result += i + 2 < bytes.length ? BASE64[c & 63] : '=';
  }
  return result;
}

export function base64ToBytes(base64: string): Uint8Array {
  const cleaned = base64.replace(/[^A-Za-z0-9+/=]/g, '');
  const len = cleaned.length;
  const outLen = Math.floor((len * 3) / 4) - (cleaned.endsWith('==') ? 2 : cleaned.endsWith('=') ? 1 : 0);
  const out = new Uint8Array(outLen);
  let j = 0;
  for (let i = 0; i < len; i += 4) {
    const enc1 = BASE64.indexOf(cleaned[i]);
    const enc2 = BASE64.indexOf(cleaned[i + 1]);
    const enc3 = cleaned[i + 2] === '=' ? 0 : BASE64.indexOf(cleaned[i + 2]);
    const enc4 = cleaned[i + 3] === '=' ? 0 : BASE64.indexOf(cleaned[i + 3]);
    const chr1 = (enc1 << 2) | (enc2 >> 4);
    const chr2 = ((enc2 & 15) << 4) | (enc3 >> 2);
    const chr3 = ((enc3 & 3) << 6) | enc4;
    if (j < outLen) {
      out[j++] = chr1;
    }
    if (cleaned[i + 2] !== '=' && j < outLen) {
      out[j++] = chr2;
    }
    if (cleaned[i + 3] !== '=' && j < outLen) {
      out[j++] = chr3;
    }
  }
  return out;
}
