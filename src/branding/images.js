'use strict';

const LOGO_MAX_BYTES = 512 * 1024;
const BACKGROUND_MAX_BYTES = 2 * 1024 * 1024;
const AUDIENCES = ['CUSTOMER', 'BARBER', 'ADMIN'];

// The file signature must agree with the declared type. SVG is deliberately
// unsupported because it can carry script.
const SIGNATURES = {
  'image/png': b => b.length > 8 && b.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])),
  'image/jpeg': b => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  'image/webp': b => b.length > 12 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP'
};

function parseImageDataUrl(value, maxBytes) {
  const invalid = { error: 'Upload a PNG, JPEG or WebP image.' };
  if (typeof value !== 'string') return invalid;
  const tooLarge = { error: `Image must be ${Math.floor(maxBytes / 1024)} KB or smaller.` };
  if (value.length > Math.ceil(maxBytes / 3) * 4 + 64) return tooLarge;
  const match = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
  if (!match) return invalid;
  const image = Buffer.from(match[2], 'base64');
  if (image.length > maxBytes) return tooLarge;
  if (!SIGNATURES[match[1]](image)) return invalid;
  return { image, mime: match[1] };
}

function parseBackgroundInput(body = {}) {
  const { type, color, color2, wash = 70, dataUrl } = body;
  const hex = v => typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v) ? v.toLowerCase() : null;
  if (!['COLOR', 'GRADIENT', 'IMAGE'].includes(type)) return { error: 'type must be COLOR, GRADIENT or IMAGE.' };
  if (!Number.isInteger(wash) || wash < 0 || wash > 95) return { error: 'wash must be a whole number from 0 to 95.' };
  const value = { kind: type, color: null, color2: null, image: null, mime: null, wash };
  if (type !== 'IMAGE') {
    value.color = hex(color);
    if (!value.color) return { error: 'color must look like #1a2b3c.' };
  }
  if (type === 'GRADIENT') {
    value.color2 = hex(color2);
    if (!value.color2) return { error: 'color2 must look like #1a2b3c.' };
  }
  if (type === 'IMAGE' && dataUrl !== undefined) {
    const parsed = parseImageDataUrl(dataUrl, BACKGROUND_MAX_BYTES);
    if (parsed.error) return parsed;
    Object.assign(value, parsed);
  }
  return { value };
}

module.exports = { parseImageDataUrl, parseBackgroundInput, LOGO_MAX_BYTES, BACKGROUND_MAX_BYTES, AUDIENCES };
