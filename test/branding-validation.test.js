'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { decodeImage } = require('../src/routes/brandingRoutes');

function png(width=2,height=3) {
  const bytes=Buffer.alloc(24);
  Buffer.from([137,80,78,71,13,10,26,10]).copy(bytes,0);
  bytes.writeUInt32BE(width,16);
  bytes.writeUInt32BE(height,20);
  return 'data:image/png;base64,'+bytes.toString('base64');
}

test('accepts a PNG with valid signature and bounded dimensions',()=>{
  const result=decodeImage(png(),512*1024);
  assert.equal(result.error,undefined);
  assert.equal(result.mime,'image/png');
  assert.equal(result.data.readUInt32BE(16),2);
});

test('rejects SVG and unsupported image MIME types',()=>{
  assert.match(decodeImage('data:image/svg+xml;base64,PHN2Zz4=',10000).error,/PNG, JPEG or WebP/);
  assert.match(decodeImage('data:image/gif;base64,R0lGODlh',10000).error,/PNG, JPEG or WebP/);
});

test('rejects a file whose bytes do not match the declared image type',()=>{
  const result=decodeImage('data:image/png;base64,'+Buffer.from('not a png image').toString('base64'),10000);
  assert.match(result.error,/contents do not match/);
});

test('rejects oversized uploads before decoding',()=>{
  const result=decodeImage('data:image/png;base64,'+'A'.repeat(2000),100);
  assert.match(result.error,/upload limit/);
});

test('rejects invalid or excessive PNG dimensions',()=>{
  assert.match(decodeImage(png(0,3),10000).error,/dimensions/);
  assert.match(decodeImage(png(5001,3),10000).error,/dimensions/);
});
