// QR version 5-L, byte mode and mask 0. Room links up to 106 bytes fit.
const width = 37;
const dataLength = 108;
const parityLength = 26;

function multiply(a, b) {
  let result = 0;
  for (; b; b >>>= 1) {
    if (b & 1) result ^= a;
    a = (a << 1) ^ ((a & 0x80) ? 0x11d : 0);
  }
  return result;
}

function errorCorrection(data) {
  let polynomial = [1];
  for (let root = 1, degree = 0; degree < parityLength; degree++, root = multiply(root, 2)) {
    const next = new Uint8Array(polynomial.length + 1);
    for (const [index, coefficient] of polynomial.entries()) {
      next[index] ^= coefficient;
      next[index + 1] ^= multiply(coefficient, root);
    }
    polynomial = next;
  }
  const remainder = Uint8Array.from([...data, ...new Uint8Array(parityLength)]);
  for (let index = 0; index < data.length; index++) {
    const lead = remainder[index];
    for (const [offset, coefficient] of polynomial.entries()) {
      remainder[index + offset] ^= multiply(coefficient, lead);
    }
  }
  return remainder.slice(data.length);
}

export function roomQr(url) {
  const bytes = new TextEncoder().encode(url);
  if (bytes.length > dataLength - 2) return null;
  const data = [0x40 | (bytes.length >> 4)];
  let previous = bytes.length;
  for (const byte of bytes) {
    data.push(((previous & 15) << 4) | (byte >> 4));
    previous = byte;
  }
  data.push((previous & 15) << 4);
  for (let pad = 0; data.length < dataLength; pad++) data.push(pad % 2 ? 0x11 : 0xec);
  const codewords = [...data, ...errorCorrection(data)];
  const grid = Array.from({ length: width }, () => Array(width).fill(null));

  function ring(x, y, radius, dark) {
    for (let dy = -radius; dy <= radius; dy++) {
      for (let dx = -radius; dx <= radius; dx++) {
        const row = grid[y + dy];
        const column = x + dx;
        if (row && column >= 0 && column < width) row[column] = dark(Math.max(Math.abs(dx), Math.abs(dy)));
      }
    }
  }
  for (let i = 0; i < width; i++) {
    grid[6][i] = i % 2 === 0;
    grid[i][6] = i % 2 === 0;
  }
  for (const [x, y] of [[3, 3], [width - 4, 3], [3, width - 4]]) {
    ring(x, y, 4, distance => distance !== 2 && distance !== 4);
  }
  ring(30, 30, 2, distance => distance !== 1);

  const format = 0x77c4;
  for (let i = 0; i < 15; i++) {
    const bit = Boolean((format >>> i) & 1);
    if (i < 6) grid[i][8] = bit;
    else if (i < 8) grid[i + 1][8] = bit;
    else grid[8][i === 8 ? 7 : 14 - i] = bit;
    if (i < 8) grid[8][width - 1 - i] = bit;
    else grid[width - 15 + i][8] = bit;
  }
  grid[width - 8][8] = true;

  let bitIndex = 0;
  let upward = true;
  for (let right = width - 1; right > 0; right -= 2) {
    if (right === 6) right--;
    for (let row = 0; row < width; row++) {
      const y = upward ? width - 1 - row : row;
      for (const x of [right, right - 1]) {
        if (grid[y][x] !== null) continue;
        const dataBit = (codewords[bitIndex >>> 3] >>> (7 - (bitIndex & 7))) & 1;
        grid[y][x] = Boolean(dataBit ^ ((x + y) % 2 === 0));
        bitIndex++;
      }
    }
    upward = !upward;
  }
  return grid;
}
