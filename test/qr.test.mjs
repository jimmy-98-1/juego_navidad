import assert from 'node:assert/strict';
import test from 'node:test';
import { roomQr } from '../public/qr.js';

test('TV QR decodes to the join link without carrying the TV key', () => {
  const link = 'https://gran-concurso-de-navidad.byjim98.chatgpt.site/jugar?sala=ABC123';
  const matrix = roomQr(link);
  assert.equal(matrix.length, 37);
  assert.ok(matrix.every(row => row.length === 37 && row.every(cell => typeof cell === 'boolean')));
  assert.equal(roomQr('a'.repeat(107)), null);
  assert.ok(roomQr('a'.repeat(106)));
  const bits = [];
  for (let right = 36; right >= 18; right -= 2) {
    const upward = ((36 - right) / 2) % 2 === 0;
    for (let y = upward ? 36 : 0; y >= 0 && y <= 36; y += upward ? -1 : 1) {
      for (const x of [right, right - 1]) {
        const finderOrFormat = y <= 8 && x >= 29;
        const timing = y === 6;
        const alignment = x >= 28 && x <= 32 && y >= 28 && y <= 32;
        if (!finderOrFormat && !timing && !alignment) bits.push(Number(matrix[y][x] !== ((x + y) % 2 === 0)));
      }
    }
  }
  const decode = (offset, length) => bits.slice(offset, offset + length)
    .reduce((value, bit) => value * 2 + bit, 0);
  assert.equal(decode(0, 4), 4);
  assert.equal(decode(4, 8), link.length);
  assert.equal(Array.from({ length: link.length }, (_, i) => String.fromCharCode(decode(12 + i * 8, 8))).join(''), link);
});
