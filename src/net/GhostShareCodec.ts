const CODEC_VERSION_V1 = 1;
const CODEC_VERSION_V2 = 2;
const FLOATS_PER_FRAME = 7; // px, py, pz, qx, qy, qz, qw

export interface SharedGhostPayload {
  name: string;
  color: string;
  totalTimeMs: number;
  sampleHz: number;
  frames: Float32Array;
  inputs?: Uint8Array;
}

export interface EncodeSharedGhostInput {
  name: string;
  color: string;
  totalTimeMs: number;
  sourceHz: number;
  frames: Float32Array;
  inputs?: Uint8Array | null;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x4000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const sub = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...sub);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToBytes(token: string): Uint8Array | null {
  try {
    const clean = token.trim().replace(/-/g, '+').replace(/_/g, '/');
    if (!clean) return null;
    const padLen = (4 - (clean.length % 4)) % 4;
    const binary = atob(clean + '='.repeat(padLen));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

function parseHexColor(hex: string): [number, number, number] {
  const clean = /^#[0-9a-fA-F]{6}$/.test(hex) ? hex : '#00F5D4';
  return [
    parseInt(clean.slice(1, 3), 16),
    parseInt(clean.slice(3, 5), 16),
    parseInt(clean.slice(5, 7), 16),
  ];
}

function formatHexColor(r: number, g: number, b: number): string {
  const toHex = (v: number) => Math.max(0, Math.min(255, v)).toString(16).padStart(2, '0').toUpperCase();
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

async function compressDeflateRaw(data: Uint8Array): Promise<Uint8Array | null> {
  if (typeof CompressionStream === 'undefined') return null;
  try {
    const cs = new CompressionStream('deflate-raw');
    const copy = new Uint8Array(data);
    const stream = new Blob([copy]).stream().pipeThrough(cs);
    const buf = await new Response(stream).arrayBuffer();
    return new Uint8Array(buf);
  } catch {
    return null;
  }
}

async function decompressDeflateRaw(data: Uint8Array): Promise<Uint8Array | null> {
  if (typeof DecompressionStream === 'undefined') return null;
  try {
    const ds = new DecompressionStream('deflate-raw');
    const copy = new Uint8Array(data);
    const stream = new Blob([copy]).stream().pipeThrough(ds);
    const buf = await new Response(stream).arrayBuffer();
    return new Uint8Array(buf);
  } catch {
    return null;
  }
}

function clampInt16(val: number): number {
  return Math.max(-32767, Math.min(32767, Math.round(val)));
}

/**
 * Encodes a local PB Ghost into an ultra-compact Base64URL token suitable for `#ghost=...` URL hashes.
 * Uses adaptive downsampling + drift-free 1cm Int16 position deltas + 3-component canonical Int16 quaternions + deflate-raw.
 */
export async function encodeSharedGhost(input: EncodeSharedGhostInput): Promise<string | null> {
  const srcCount = Math.floor(input.frames.length / FLOATS_PER_FRAME);
  if (srcCount < 2) return null;

  const srcHz = Math.max(1, Math.round(input.sourceHz));
  // Pick exact integer divisor stride for clean timing (30Hz -> 10Hz / 6Hz / 5Hz)
  let stride = 1;
  if (srcHz >= 30) {
    if (input.totalTimeMs <= 90_000) stride = 3; // 10 Hz
    else if (input.totalTimeMs <= 180_000) stride = 5; // 6 Hz
    else stride = 6; // 5 Hz
  } else if (srcHz > 10) {
    stride = Math.max(1, Math.round(srcHz / 10));
  }

  const effectiveHz = Math.max(1, Math.round(srcHz / stride));
  const sampledIndices: number[] = [];
  for (let i = 0; i < srcCount; i += stride) {
    sampledIndices.push(i);
  }
  if (sampledIndices.length < 2) {
    sampledIndices.push(srcCount - 1);
  }
  const frameCount = Math.min(sampledIndices.length, 65535);

  const safeName = (input.name.trim().slice(0, 12) || 'Racer');
  const nameBytes = new TextEncoder().encode(safeName).subarray(0, 48);
  const [cr, cg, cb] = parseHexColor(input.color);

  const hasInputs = Boolean(input.inputs && input.inputs.length >= srcCount);
  const version = hasInputs ? CODEC_VERSION_V2 : CODEC_VERSION_V1;
  const headerSize = 12 + nameBytes.length + 12; // meta(12) + name + initPos(12)
  const totalBytes = headerSize + frameCount * 12 + (hasInputs ? frameCount : 0);
  const raw = new Uint8Array(totalBytes);
  const view = new DataView(raw.buffer);

  let off = 0;
  view.setUint8(off, version);
  off += 1;
  view.setUint8(off, effectiveHz);
  off += 1;
  view.setUint32(off, Math.max(0, Math.round(input.totalTimeMs)), true);
  off += 4;
  view.setUint16(off, frameCount, true);
  off += 2;
  view.setUint8(off, cr);
  view.setUint8(off + 1, cg);
  view.setUint8(off + 2, cb);
  off += 3;
  view.setUint8(off, nameBytes.length);
  off += 1;
  raw.set(nameBytes, off);
  off += nameBytes.length;

  const firstBase = sampledIndices[0] * FLOATS_PER_FRAME;
  let runX = input.frames[firstBase];
  let runY = input.frames[firstBase + 1];
  let runZ = input.frames[firstBase + 2];
  view.setFloat32(off, runX, true);
  view.setFloat32(off + 4, runY, true);
  view.setFloat32(off + 8, runZ, true);
  off += 12;

  for (let i = 0; i < frameCount; i++) {
    const b = sampledIndices[i] * FLOATS_PER_FRAME;
    const px = input.frames[b];
    const py = input.frames[b + 1];
    const pz = input.frames[b + 2];

    const dx = clampInt16((px - runX) * 100);
    const dy = clampInt16((py - runY) * 100);
    const dz = clampInt16((pz - runZ) * 100);
    // Advance running position by quantized delta to prevent cumulative drift
    runX += dx / 100;
    runY += dy / 100;
    runZ += dz / 100;

    let qx = input.frames[b + 3];
    let qy = input.frames[b + 4];
    let qz = input.frames[b + 5];
    let qw = input.frames[b + 6];
    const qLen = Math.hypot(qx, qy, qz, qw) || 1;
    qx /= qLen;
    qy /= qLen;
    qz /= qLen;
    qw /= qLen;
    if (qw < 0) {
      qx = -qx;
      qy = -qy;
      qz = -qz;
    }

    view.setInt16(off, dx, true);
    view.setInt16(off + 2, dy, true);
    view.setInt16(off + 4, dz, true);
    view.setInt16(off + 6, clampInt16(qx * 32767), true);
    view.setInt16(off + 8, clampInt16(qy * 32767), true);
    view.setInt16(off + 10, clampInt16(qz * 32767), true);
    off += 12;
  }

  if (hasInputs && input.inputs) {
    for (let i = 0; i < frameCount; i++) {
      raw[off++] = input.inputs[sampledIndices[i]] & 0x0f;
    }
  }

  const compressed = await compressDeflateRaw(raw);
  const body = compressed && compressed.length < raw.length ? compressed : raw;
  const flag = body === compressed ? 1 : 0;

  const wrapped = new Uint8Array(1 + body.length);
  wrapped[0] = flag;
  wrapped.set(body, 1);
  return bytesToBase64Url(wrapped);
}

/**
 * Decodes a `#ghost=<token>` Base64URL payload back into playable Float32 frames + sharer metadata.
 */
export async function decodeSharedGhost(token: string): Promise<SharedGhostPayload | null> {
  const wrapped = base64UrlToBytes(token);
  if (!wrapped || wrapped.length < 2) return null;

  const compFlag = wrapped[0];
  const payloadBytes = wrapped.subarray(1);

  let raw: Uint8Array | null = null;
  if (compFlag === 1) {
    raw = await decompressDeflateRaw(payloadBytes);
  } else if (compFlag === 0) {
    raw = payloadBytes;
  } else {
    return null;
  }
  if (!raw || raw.length < 24) return null;

  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  let off = 0;
  const version = view.getUint8(off);
  off += 1;
  if (version !== CODEC_VERSION_V1 && version !== CODEC_VERSION_V2) return null;

  const sampleHz = view.getUint8(off);
  off += 1;
  if (sampleHz < 1 || sampleHz > 60) return null;

  const totalTimeMs = view.getUint32(off, true);
  off += 4;
  const frameCount = view.getUint16(off, true);
  off += 2;
  if (frameCount < 2) return null;

  const cr = view.getUint8(off);
  const cg = view.getUint8(off + 1);
  const cb = view.getUint8(off + 2);
  off += 3;
  const color = formatHexColor(cr, cg, cb);

  const nameLen = view.getUint8(off);
  off += 1;
  const extraInputsBytes = version === CODEC_VERSION_V2 ? frameCount : 0;
  if (off + nameLen + 12 + frameCount * 12 + extraInputsBytes > raw.length) return null;

  const name = new TextDecoder().decode(raw.subarray(off, off + nameLen)).trim().slice(0, 12) || 'Racer';
  off += nameLen;

  let runX = view.getFloat32(off, true);
  let runY = view.getFloat32(off + 4, true);
  let runZ = view.getFloat32(off + 8, true);
  off += 12;

  const frames = new Float32Array(frameCount * FLOATS_PER_FRAME);
  for (let i = 0; i < frameCount; i++) {
    const dx = view.getInt16(off, true);
    const dy = view.getInt16(off + 2, true);
    const dz = view.getInt16(off + 4, true);
    runX += dx / 100;
    runY += dy / 100;
    runZ += dz / 100;

    let qx = view.getInt16(off + 6, true) / 32767;
    let qy = view.getInt16(off + 8, true) / 32767;
    let qz = view.getInt16(off + 10, true) / 32767;
    let qw = Math.sqrt(Math.max(0, 1 - qx * qx - qy * qy - qz * qz));
    const qLen = Math.hypot(qx, qy, qz, qw) || 1;
    qx /= qLen;
    qy /= qLen;
    qz /= qLen;
    qw /= qLen;

    const dst = i * FLOATS_PER_FRAME;
    frames[dst] = runX;
    frames[dst + 1] = runY;
    frames[dst + 2] = runZ;
    frames[dst + 3] = qx;
    frames[dst + 4] = qy;
    frames[dst + 5] = qz;
    frames[dst + 6] = qw;
    off += 12;
  }

  let inputs: Uint8Array | undefined;
  if (version === CODEC_VERSION_V2 && off + frameCount <= raw.length) {
    inputs = new Uint8Array(frameCount);
    for (let i = 0; i < frameCount; i++) {
      inputs[i] = raw[off++] & 0x0f;
    }
  }

  return {
    name,
    color,
    totalTimeMs,
    sampleHz,
    frames,
    inputs,
  };
}
