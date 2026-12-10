#!/usr/bin/env node
/**
 * Generic offline importer & collision baker for externally generated Scene GLB Worlds.
 * Usage:
 *   node scripts/import-scene-glb.mjs [input.glb] [slug]
 * Defaults:
 *   input = /mnt/c/Users/loukaiwei/Downloads/成都社区.glb
 *   slug  = chengdu-community
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

const inputPath = process.argv[2] || '/mnt/c/Users/loukaiwei/Downloads/成都社区.glb';
const slug = process.argv[3] || 'chengdu-community';
const outGlbPath = path.join(repoRoot, 'frontend/public/models/scenes', `${slug}.glb`);
const outManifestPath = path.join(repoRoot, 'packages/shared/src/scenes', `${slug}.manifest.json`);

const CELL_SIZE_M = 0.5;
const HUMAN_CLEARANCE_M = 2.3;
const HUMAN_RADIUS_M = 0.35;
const GROUND_KEEP_HALF_EXTENT_M = 192; // 6x6 tiles of 64m around origin

// ── Math helpers ──────────────────────────────────────────────────────────────
const I4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

function mat4Mul(a, b) {
  const o = new Array(16).fill(0);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      let s = 0;
      for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k];
      o[c * 4 + r] = s;
    }
  }
  return o;
}

function nodeLocalMat(n) {
  if (n.matrix) return n.matrix;
  const t = n.translation || [0, 0, 0];
  const s = n.scale || [1, 1, 1];
  const [x, y, z, w] = n.rotation || [0, 0, 0, 1];
  const x2 = x + x, y2 = y + y, z2 = z + z;
  const xx = x * x2, xy = x * y2, xz = x * z2;
  const yy = y * y2, yz = y * z2, zz = z * z2;
  const wx = w * x2, wy = w * y2, wz = w * z2;
  return [
    (1 - (yy + zz)) * s[0], (xy + wz) * s[0], (xz - wy) * s[0], 0,
    (xy - wz) * s[1], (1 - (xx + zz)) * s[1], (yz + wx) * s[1], 0,
    (xz + wy) * s[2], (yz - wx) * s[2], (1 - (xx + yy)) * s[2], 0,
    t[0], t[1], t[2], 1,
  ];
}

function xformPt(m, x, y, z) {
  return [
    m[0] * x + m[4] * y + m[8] * z + m[12],
    m[1] * x + m[5] * y + m[9] * z + m[13],
    m[2] * x + m[6] * y + m[10] * z + m[14],
  ];
}

// ── GLB binary parser ─────────────────────────────────────────────────────────
function parseGlb(filePath) {
  const buf = fs.readFileSync(filePath);
  if (buf.readUInt32LE(0) !== 0x46546c67) throw new Error('Not a valid GLB file');
  const jsonLen = buf.readUInt32LE(12);
  const gltf = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8'));
  const binChunkStart = 20 + jsonLen;
  const binLen = buf.readUInt32LE(binChunkStart);
  const bin = buf.subarray(binChunkStart + 8, binChunkStart + 8 + binLen);
  return { gltf, bin };
}

const COMP_BYTES = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
const TYPE_COMPS = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };

function readAccessorArray(gltf, bin, accIdx) {
  const acc = gltf.accessors[accIdx];
  const bv = gltf.bufferViews[acc.bufferView];
  const comps = TYPE_COMPS[acc.type];
  const compBytes = COMP_BYTES[acc.componentType];
  const stride = bv.byteStride || comps * compBytes;
  const baseOff = (bv.byteOffset || 0) + (acc.byteOffset || 0);
  const out = new Float32Array(acc.count * comps);
  const dv = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
  for (let i = 0; i < acc.count; i++) {
    const off = baseOff + i * stride;
    for (let c = 0; c < comps; c++) {
      const p = off + c * compBytes;
      let v = 0;
      if (acc.componentType === 5126) v = dv.getFloat32(p, true);
      else if (acc.componentType === 5123) v = dv.getUint16(p, true);
      else if (acc.componentType === 5125) v = dv.getUint32(p, true);
      else if (acc.componentType === 5121) v = dv.getUint8(p);
      else if (acc.componentType === 5122) v = dv.getInt16(p, true);
      out[i * comps + c] = v;
    }
  }
  return out;
}

function readIndicesArray(gltf, bin, accIdx) {
  const acc = gltf.accessors[accIdx];
  const bv = gltf.bufferViews[acc.bufferView];
  const compBytes = COMP_BYTES[acc.componentType];
  const baseOff = (bv.byteOffset || 0) + (acc.byteOffset || 0);
  const out = new Uint32Array(acc.count);
  const dv = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
  for (let i = 0; i < acc.count; i++) {
    const p = baseOff + i * compBytes;
    if (acc.componentType === 5123) out[i] = dv.getUint16(p, true);
    else if (acc.componentType === 5125) out[i] = dv.getUint32(p, true);
    else if (acc.componentType === 5121) out[i] = dv.getUint8(p);
  }
  return out;
}

// Fast spatial-grid vertex decimation for overly dense small street props (e.g. 7800-tri trash bins).
function simplifyPrimitive(pos, idx, cellSize) {
  const triCount = idx ? idx.length / 3 : pos.length / 9;
  const grid = new Map();
  const vertMap = new Int32Array(pos.length / 3);
  const sumPos = [];
  const counts = [];

  for (let i = 0; i < vertMap.length; i++) {
    const x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2];
    const gx = Math.round(x / cellSize);
    const gy = Math.round(y / cellSize);
    const gz = Math.round(z / cellSize);
    const key = `${gx},${gy},${gz}`;
    let id = grid.get(key);
    if (id === undefined) {
      id = counts.length;
      grid.set(key, id);
      sumPos.push(x, y, z);
      counts.push(1);
    } else {
      sumPos[id * 3] += x;
      sumPos[id * 3 + 1] += y;
      sumPos[id * 3 + 2] += z;
      counts[id]++;
    }
    vertMap[i] = id;
  }

  const newPos = new Float32Array(counts.length * 3);
  for (let i = 0; i < counts.length; i++) {
    const inv = 1 / counts[i];
    newPos[i * 3] = sumPos[i * 3] * inv;
    newPos[i * 3 + 1] = sumPos[i * 3 + 1] * inv;
    newPos[i * 3 + 2] = sumPos[i * 3 + 2] * inv;
  }

  const newIdxArr = [];
  const seenTri = new Set();
  for (let t = 0; t < triCount; t++) {
    const a = vertMap[idx ? idx[t * 3] : t * 3];
    const b = vertMap[idx ? idx[t * 3 + 1] : t * 3 + 1];
    const c = vertMap[idx ? idx[t * 3 + 2] : t * 3 + 2];
    if (a === b || b === c || a === c) continue;
    const min = Math.min(a, b, c);
    const max = Math.max(a, b, c);
    const mid = a + b + c - min - max;
    const key = `${min},${mid},${max}`;
    if (seenTri.has(key)) continue;
    seenTri.add(key);
    newIdxArr.push(a, b, c);
  }

  // Compute smooth vertex normals by accumulating face normals.
  const newNorm = new Float32Array(counts.length * 3);
  for (let i = 0; i < newIdxArr.length; i += 3) {
    const ia = newIdxArr[i], ib = newIdxArr[i + 1], ic = newIdxArr[i + 2];
    const ax = newPos[ia * 3], ay = newPos[ia * 3 + 1], az = newPos[ia * 3 + 2];
    const ux = newPos[ib * 3] - ax, uy = newPos[ib * 3 + 1] - ay, uz = newPos[ib * 3 + 2] - az;
    const vx = newPos[ic * 3] - ax, vy = newPos[ic * 3 + 1] - ay, vz = newPos[ic * 3 + 2] - az;
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    for (const k of [ia, ib, ic]) {
      newNorm[k * 3] += nx;
      newNorm[k * 3 + 1] += ny;
      newNorm[k * 3 + 2] += nz;
    }
  }
  for (let i = 0; i < counts.length; i++) {
    const nx = newNorm[i * 3], ny = newNorm[i * 3 + 1], nz = newNorm[i * 3 + 2];
    const len = Math.hypot(nx, ny, nz) || 1;
    newNorm[i * 3] = nx / len;
    newNorm[i * 3 + 1] = ny / len;
    newNorm[i * 3 + 2] = nz / len;
  }

  return {
    positions: newPos,
    normals: newNorm,
    indices: new Uint32Array(newIdxArr),
  };
}

// ── GLB writer builder ────────────────────────────────────────────────────────
class GlbBuilder {
  constructor() {
    this.chunks = [];
    this.byteLength = 0;
    this.bufferViews = [];
    this.accessors = [];
    this.images = [];
    this.samplers = [];
    this.textures = [];
    this.materials = [];
    this.meshes = [];
    this.nodes = [];
    this.matMap = new Map();
    this.texMap = new Map();
    this.imgMap = new Map();
    this.samplerMap = new Map();
    this.accMap = new Map();
  }

  cloneAccessor(srcGltf, srcBin, accIdx) {
    if (this.accMap.has(accIdx)) return this.accMap.get(accIdx);
    const src = srcGltf.accessors[accIdx];
    const srcBv = srcGltf.bufferViews[src.bufferView];
    const comps = TYPE_COMPS[src.type];
    const compBytes = COMP_BYTES[src.componentType];
    const stride = srcBv.byteStride || comps * compBytes;
    const start = (srcBv.byteOffset || 0) + (src.byteOffset || 0);
    const len = stride * (src.count - 1) + comps * compBytes;
    const slice = srcBin.subarray(start, start + len);
    const bv = this.addBufferView(slice, srcBv.target);
    if (srcBv.byteStride) this.bufferViews[bv].byteStride = srcBv.byteStride;
    const next = {
      bufferView: bv,
      componentType: src.componentType,
      count: src.count,
      type: src.type,
    };
    if (src.min) next.min = [...src.min];
    if (src.max) next.max = [...src.max];
    if (src.normalized) next.normalized = true;
    const newIdx = this.accessors.length;
    this.accessors.push(next);
    this.accMap.set(accIdx, newIdx);
    return newIdx;
  }

  addBufferView(bytes, target) {
    const pad = (4 - (this.byteLength % 4)) % 4;
    if (pad > 0) {
      this.chunks.push(Buffer.alloc(pad));
      this.byteLength += pad;
    }
    const byteOffset = this.byteLength;
    const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    this.chunks.push(buf);
    this.byteLength += buf.byteLength;
    const idx = this.bufferViews.length;
    const bv = { buffer: 0, byteOffset, byteLength: buf.byteLength };
    if (target) bv.target = target;
    this.bufferViews.push(bv);
    return idx;
  }

  addFloatAccessor(arr, type, target = 34962) {
    const comps = TYPE_COMPS[type];
    const count = arr.length / comps;
    const min = new Array(comps).fill(Infinity);
    const max = new Array(comps).fill(-Infinity);
    for (let i = 0; i < count; i++) {
      for (let c = 0; c < comps; c++) {
        const v = arr[i * comps + c];
        if (v < min[c]) min[c] = v;
        if (v > max[c]) max[c] = v;
      }
    }
    const bv = this.addBufferView(arr, target);
    const idx = this.accessors.length;
    this.accessors.push({ bufferView: bv, componentType: 5126, count, type, min, max });
    return idx;
  }

  addIndexAccessor(u32Arr) {
    let maxVal = 0;
    for (let i = 0; i < u32Arr.length; i++) if (u32Arr[i] > maxVal) maxVal = u32Arr[i];
    const use16 = maxVal <= 65535;
    const typed = use16 ? new Uint16Array(u32Arr) : u32Arr;
    const bv = this.addBufferView(typed, 34963);
    const idx = this.accessors.length;
    this.accessors.push({
      bufferView: bv,
      componentType: use16 ? 5123 : 5125,
      count: typed.length,
      type: 'SCALAR',
    });
    return idx;
  }

  cloneMaterial(srcGltf, srcBin, matIdx) {
    if (matIdx === undefined) return undefined;
    if (this.matMap.has(matIdx)) return this.matMap.get(matIdx);
    const src = structuredClone(srcGltf.materials[matIdx]);
    const remapTex = (texInfo) => {
      if (!texInfo || texInfo.index === undefined) return;
      texInfo.index = this.cloneTexture(srcGltf, srcBin, texInfo.index);
    };
    remapTex(src.pbrMetallicRoughness?.baseColorTexture);
    remapTex(src.pbrMetallicRoughness?.metallicRoughnessTexture);
    remapTex(src.normalTexture);
    remapTex(src.emissiveTexture);
    const newIdx = this.materials.length;
    this.materials.push(src);
    this.matMap.set(matIdx, newIdx);
    return newIdx;
  }

  cloneTexture(srcGltf, srcBin, texIdx) {
    if (this.texMap.has(texIdx)) return this.texMap.get(texIdx);
    const src = srcGltf.textures[texIdx];
    const next = {};
    if (src.source !== undefined) next.source = this.cloneImage(srcGltf, srcBin, src.source);
    if (src.sampler !== undefined) {
      if (!this.samplerMap.has(src.sampler)) {
        this.samplerMap.set(src.sampler, this.samplers.length);
        this.samplers.push(structuredClone(srcGltf.samplers[src.sampler]));
      }
      next.sampler = this.samplerMap.get(src.sampler);
    }
    const newIdx = this.textures.length;
    this.textures.push(next);
    this.texMap.set(texIdx, newIdx);
    return newIdx;
  }

  cloneImage(srcGltf, srcBin, imgIdx) {
    if (this.imgMap.has(imgIdx)) return this.imgMap.get(imgIdx);
    const src = srcGltf.images[imgIdx];
    const srcBv = srcGltf.bufferViews[src.bufferView];
    const slice = srcBin.subarray(srcBv.byteOffset || 0, (srcBv.byteOffset || 0) + srcBv.byteLength);
    const bv = this.addBufferView(slice);
    const newIdx = this.images.length;
    this.images.push({ bufferView: bv, mimeType: src.mimeType || 'image/png' });
    this.imgMap.set(imgIdx, newIdx);
    return newIdx;
  }

  toGlbBuffer(rootNodes) {
    const padBin = (4 - (this.byteLength % 4)) % 4;
    if (padBin > 0) {
      this.chunks.push(Buffer.alloc(padBin));
      this.byteLength += padBin;
    }
    const binBuf = Buffer.concat(this.chunks, this.byteLength);
    const jsonObj = {
      asset: { version: '2.0', generator: 'AITownGame import-scene-glb' },
      scene: 0,
      scenes: [{ name: slug, nodes: rootNodes }],
      nodes: this.nodes,
      meshes: this.meshes,
      materials: this.materials,
      accessors: this.accessors,
      bufferViews: this.bufferViews,
      buffers: [{ byteLength: binBuf.byteLength }],
    };
    if (this.textures.length) jsonObj.textures = this.textures;
    if (this.images.length) jsonObj.images = this.images;
    if (this.samplers.length) jsonObj.samplers = this.samplers;

    let jsonBuf = Buffer.from(JSON.stringify(jsonObj), 'utf8');
    const padJson = (4 - (jsonBuf.byteLength % 4)) % 4;
    if (padJson > 0) jsonBuf = Buffer.concat([jsonBuf, Buffer.alloc(padJson, 0x20)]);

    const totalLen = 12 + 8 + jsonBuf.byteLength + 8 + binBuf.byteLength;
    const header = Buffer.alloc(12);
    header.writeUInt32LE(0x46546c67, 0);
    header.writeUInt32LE(2, 4);
    header.writeUInt32LE(totalLen, 8);

    const jsonHeader = Buffer.alloc(8);
    jsonHeader.writeUInt32LE(jsonBuf.byteLength, 0);
    jsonHeader.writeUInt32LE(0x4e4f534a, 4);

    const binHeader = Buffer.alloc(8);
    binHeader.writeUInt32LE(binBuf.byteLength, 0);
    binHeader.writeUInt32LE(0x004e4942, 4);

    return Buffer.concat([header, jsonHeader, jsonBuf, binHeader, binBuf]);
  }
}

// ── Main pipeline ─────────────────────────────────────────────────────────────
console.log(`[import-scene-glb] Reading ${inputPath} ...`);
const { gltf, bin } = parseGlb(inputPath);
const srcScene = gltf.scenes[gltf.scene || 0];

// Helper to compute exact world bbox of any subtree
function subtreeBBox(nodeIdx, parentMat) {
  const n = gltf.nodes[nodeIdx];
  const m = mat4Mul(parentMat, nodeLocalMat(n));
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  if (n.mesh !== undefined) {
    for (const p of gltf.meshes[n.mesh].primitives) {
      const a = gltf.accessors[p.attributes.POSITION];
      if (a.min && a.max) {
        for (const x of [a.min[0], a.max[0]])
          for (const y of [a.min[1], a.max[1]])
            for (const z of [a.min[2], a.max[2]]) {
              const pt = xformPt(m, x, y, z);
              for (let k = 0; k < 3; k++) {
                if (pt[k] < min[k]) min[k] = pt[k];
                if (pt[k] > max[k]) max[k] = pt[k];
              }
            }
      }
    }
  }
  for (const c of n.children || []) {
    const b = subtreeBBox(c, m);
    for (let k = 0; k < 3; k++) {
      if (b.min[k] < min[k]) min[k] = b.min[k];
      if (b.max[k] > max[k]) max[k] = b.max[k];
    }
  }
  return { min, max };
}

// ── 1. Rebuild clean lightweight GLB ──────────────────────────────────────────
const builder = new GlbBuilder();
const SKIP_TOP_NODES = new Set(['ShotRig', 'perf-inst', 'world-skirt', '广场上的社区居民', '人群']);
const DECIMATE_PREFIXES = [
  { prefix: '空调外机', cell: 0.14 },
  { prefix: '太阳能热水器', cell: 0.15 },
  { prefix: '垃圾桶', cell: 0.12 },
  { prefix: '长椅', cell: 0.12 },
  { prefix: '树', cell: 0.35 },
  { prefix: '落地伞', cell: 0.14 },
  { prefix: '井盖', cell: 0.14 },
  { prefix: '流动小吃车', cell: 0.1 },
  { prefix: '烧烤摊', cell: 0.1 },
  { prefix: '蛋烘糕车', cell: 0.1 },
  { prefix: '集市摊位', cell: 0.1 },
  { prefix: '墙挂件', cell: 0.12 },
  { prefix: '跨巷挂件', cell: 0.14 },
  { prefix: '变电箱', cell: 0.12 },
  { prefix: '长柄件立架', cell: 0.12 },
  { prefix: '挑阳台单元', cell: 0.1 },
];

let outTris = 0;
let groundTilesKept = 0;
const meshCache = new Map();
const decimateCache = new Map();

function copyMesh(srcMeshIdx, decimateCell = 0) {
  const cacheKey = `${srcMeshIdx}:${decimateCell}`;
  if (meshCache.has(cacheKey)) return meshCache.get(cacheKey);
  const srcMesh = gltf.meshes[srcMeshIdx];
  const primitives = [];
  for (const p of srcMesh.primitives) {
    const posAcc = gltf.accessors[p.attributes.POSITION];
    const srcTris = p.indices !== undefined ? gltf.accessors[p.indices].count / 3 : posAcc.count / 3;
    const mat = builder.cloneMaterial(gltf, bin, p.material);

    if (decimateCell > 0 && srcTris > 240) {
      const dKey = `${p.attributes.POSITION}:${p.indices ?? -1}:${decimateCell}`;
      let cached = decimateCache.get(dKey);
      if (!cached) {
        const pos = readAccessorArray(gltf, bin, p.attributes.POSITION);
        const idx = p.indices !== undefined ? readIndicesArray(gltf, bin, p.indices) : null;
        const sim = simplifyPrimitive(pos, idx, decimateCell);
        if (sim.indices.length >= 12) {
          cached = {
            posAcc: builder.addFloatAccessor(sim.positions, 'VEC3'),
            normAcc: builder.addFloatAccessor(sim.normals, 'VEC3'),
            idxAcc: builder.addIndexAccessor(sim.indices),
            tris: sim.indices.length / 3,
          };
          decimateCache.set(dKey, cached);
        }
      }
      if (cached) {
        const prim = {
          attributes: { POSITION: cached.posAcc, NORMAL: cached.normAcc },
          indices: cached.idxAcc,
        };
        if (mat !== undefined) prim.material = mat;
        outTris += cached.tris;
        primitives.push(prim);
        continue;
      }
    }

    const attrs = { POSITION: builder.cloneAccessor(gltf, bin, p.attributes.POSITION) };
    if (p.attributes.NORMAL !== undefined) attrs.NORMAL = builder.cloneAccessor(gltf, bin, p.attributes.NORMAL);
    if (p.attributes.TEXCOORD_0 !== undefined) attrs.TEXCOORD_0 = builder.cloneAccessor(gltf, bin, p.attributes.TEXCOORD_0);
    const prim = { attributes: attrs };
    if (p.indices !== undefined) prim.indices = builder.cloneAccessor(gltf, bin, p.indices);
    if (mat !== undefined) prim.material = mat;
    outTris += srcTris;
    primitives.push(prim);
  }
  const meshIdx = builder.meshes.length;
  builder.meshes.push({ name: srcMesh.name, primitives });
  meshCache.set(cacheKey, meshIdx);
  return meshIdx;
}

function copySubtree(srcNodeIdx, parentDecimateCell = 0) {
  const src = gltf.nodes[srcNodeIdx];
  const name = src.name || '';
  if (SKIP_TOP_NODES.has(name)) return null;

  let decimateCell = parentDecimateCell;
  for (const rule of DECIMATE_PREFIXES) {
    if (name.startsWith(rule.prefix)) decimateCell = rule.cell;
  }

  const outNode = {};
  if (src.name) outNode.name = src.name;
  if (src.translation) outNode.translation = [...src.translation];
  if (src.rotation) outNode.rotation = [...src.rotation];
  if (src.scale) outNode.scale = [...src.scale];
  if (src.matrix) outNode.matrix = [...src.matrix];
  if (src.extras) outNode.extras = structuredClone(src.extras);

  if (src.mesh !== undefined) {
    outNode.mesh = copyMesh(src.mesh, decimateCell);
  }
  if (src.children && src.children.length > 0) {
    const kids = [];
    for (const c of src.children) {
      const k = copySubtree(c, decimateCell);
      if (k !== null) kids.push(k);
    }
    if (kids.length) outNode.children = kids;
  }
  const idx = builder.nodes.length;
  builder.nodes.push(outNode);
  return idx;
}

// Build cropped 2-tri flat quads for central ground tiles (cuts 2.1M tris -> 72 tris!)
function buildCroppedGroundNode(groundRootIdx) {
  const tileNodes = [];
  function walkGround(idx, pm) {
    const n = gltf.nodes[idx];
    const m = mat4Mul(pm, nodeLocalMat(n));
    if (n.mesh !== undefined) {
      const b = subtreeBBox(idx, pm);
      const cx = (b.min[0] + b.max[0]) / 2;
      const cz = (b.min[2] + b.max[2]) / 2;
      if (Math.abs(cx) <= GROUND_KEEP_HALF_EXTENT_M && Math.abs(cz) <= GROUND_KEEP_HALF_EXTENT_M) {
        const prim = gltf.meshes[n.mesh].primitives[0];
        const uvAcc = gltf.accessors[prim.attributes.TEXCOORD_0];
        const u0 = uvAcc?.min?.[0] ?? 0.0076923;
        const v0 = uvAcc?.min?.[1] ?? 0.0076923;
        const u1 = uvAcc?.max?.[0] ?? 0.9923077;
        const v1 = uvAcc?.max?.[1] ?? 0.9923077;

        // 4 corners in world space (Y = 0), CCW looking from +Y
        const positions = new Float32Array([
          b.min[0], 0, b.min[2],
          b.min[0], 0, b.max[2],
          b.max[0], 0, b.max[2],
          b.max[0], 0, b.min[2],
        ]);
        const normals = new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]);
        const uvs = new Float32Array([u0, v0, u0, v1, u1, v1, u1, v0]);
        const indices = new Uint32Array([0, 1, 2, 0, 2, 3]);

        const mat = builder.cloneMaterial(gltf, bin, prim.material);
        const meshIdx = builder.meshes.length;
        builder.meshes.push({
          name: n.name,
          primitives: [{
            attributes: {
              POSITION: builder.addFloatAccessor(positions, 'VEC3'),
              NORMAL: builder.addFloatAccessor(normals, 'VEC3'),
              TEXCOORD_0: builder.addFloatAccessor(uvs, 'VEC2'),
            },
            indices: builder.addIndexAccessor(indices),
            material: mat,
          }],
        });
        outTris += 2;
        groundTilesKept++;
        const nodeIdx = builder.nodes.length;
        builder.nodes.push({ name: n.name, mesh: meshIdx });
        tileNodes.push(nodeIdx);
      }
    }
    for (const c of n.children || []) walkGround(c, m);
  }
  walkGround(groundRootIdx, I4);
  const rootIdx = builder.nodes.length;
  builder.nodes.push({ name: '地面系统', children: tileNodes });
  return rootIdx;
}

const sceneSrcIdx = srcScene.nodes.find((i) => gltf.nodes[i].name === '场景');
const groundSrcIdx = srcScene.nodes.find((i) => gltf.nodes[i].name === '地面系统');
if (sceneSrcIdx === undefined || groundSrcIdx === undefined) {
  throw new Error('Expected root nodes "场景" and "地面系统" in GLB');
}

const outRootNodes = [];
const outSceneNodeIdx = copySubtree(sceneSrcIdx, 0);
if (outSceneNodeIdx !== null) outRootNodes.push(outSceneNodeIdx);
outRootNodes.push(buildCroppedGroundNode(groundSrcIdx));

const outGlbBuf = builder.toGlbBuffer(outRootNodes);
fs.mkdirSync(path.dirname(outGlbPath), { recursive: true });
fs.writeFileSync(outGlbPath, outGlbBuf);

// ── 2. Bake 0.5m Collision Grid & Semantic Scene Manifest ─────────────────────
const sceneWorldMat = nodeLocalMat(gltf.nodes[sceneSrcIdx]);
const sceneChildren = gltf.nodes[sceneSrcIdx].children || [];

// Compute tight community bounds from all non-ignored children
let cMinX = Infinity, cMaxX = -Infinity, cMinZ = Infinity, cMaxZ = -Infinity;
for (const ci of sceneChildren) {
  const name = gltf.nodes[ci].name || '';
  if (SKIP_TOP_NODES.has(name)) continue;
  const b = subtreeBBox(ci, sceneWorldMat);
  if (!isFinite(b.min[0])) continue;
  if (b.min[0] < cMinX) cMinX = b.min[0];
  if (b.max[0] > cMaxX) cMaxX = b.max[0];
  if (b.min[2] < cMinZ) cMinZ = b.min[2];
  if (b.max[2] > cMaxZ) cMaxZ = b.max[2];
}
const padM = 8;
const bounds = {
  minX: Math.floor((cMinX - padM) / 2) * 2,
  maxX: Math.ceil((cMaxX + padM) / 2) * 2,
  minZ: Math.floor((cMinZ - padM) / 2) * 2,
  maxZ: Math.ceil((cMaxZ + padM) / 2) * 2,
};
const cols = Math.ceil((bounds.maxX - bounds.minX) / CELL_SIZE_M);
const rows = Math.ceil((bounds.maxZ - bounds.minZ) / CELL_SIZE_M);
// 1 = walkable, 0 = blocked
const walkable = new Uint8Array(cols * rows).fill(1);

function markBlockedRect(x0, z0, x1, z1, inflate = HUMAN_RADIUS_M) {
  const c0 = Math.max(0, Math.floor((x0 - inflate - bounds.minX) / CELL_SIZE_M));
  const c1 = Math.min(cols - 1, Math.floor((x1 + inflate - bounds.minX) / CELL_SIZE_M));
  const r0 = Math.max(0, Math.floor((z0 - inflate - bounds.minZ) / CELL_SIZE_M));
  const r1 = Math.min(rows - 1, Math.floor((z1 + inflate - bounds.minZ) / CELL_SIZE_M));
  for (let r = r0; r <= r1; r++) {
    const rowOff = r * cols;
    for (let c = c0; c <= c1; c++) walkable[rowOff + c] = 0;
  }
}

// Rasterize a 2D world triangle (with small inflation) into blocked grid
function markTriangleBlocked(ax, az, bx, bz, cx, cz) {
  const minX = Math.min(ax, bx, cx) - HUMAN_RADIUS_M;
  const maxX = Math.max(ax, bx, cx) + HUMAN_RADIUS_M;
  const minZ = Math.min(az, bz, cz) - HUMAN_RADIUS_M;
  const maxZ = Math.max(az, bz, cz) + HUMAN_RADIUS_M;
  const c0 = Math.max(0, Math.floor((minX - bounds.minX) / CELL_SIZE_M));
  const c1 = Math.min(cols - 1, Math.floor((maxX - bounds.minX) / CELL_SIZE_M));
  const r0 = Math.max(0, Math.floor((minZ - bounds.minZ) / CELL_SIZE_M));
  const r1 = Math.min(rows - 1, Math.floor((maxZ - bounds.minZ) / CELL_SIZE_M));
  for (let r = r0; r <= r1; r++) {
    const pz = bounds.minZ + (r + 0.5) * CELL_SIZE_M;
    const rowOff = r * cols;
    for (let c = c0; c <= c1; c++) {
      if (walkable[rowOff + c] === 0) continue;
      const px = bounds.minX + (c + 0.5) * CELL_SIZE_M;
      if (pointNearTri2D(px, pz, ax, az, bx, bz, cx, cz, HUMAN_RADIUS_M)) {
        walkable[rowOff + c] = 0;
      }
    }
  }
}

function distPtSegSq(px, pz, x1, z1, x2, z2) {
  const dx = x2 - x1, dz = z2 - z1;
  const lenSq = dx * dx + dz * dz;
  let t = lenSq > 1e-8 ? ((px - x1) * dx + (pz - z1) * dz) / lenSq : 0;
  t = Math.max(0, Math.min(1, t));
  const cx = x1 + t * dx, cz = z1 + t * dz;
  return (px - cx) * (px - cx) + (pz - cz) * (pz - cz);
}

function pointNearTri2D(px, pz, ax, az, bx, bz, cx, cz, rad) {
  const d1 = (px - bx) * (az - bz) - (ax - bx) * (pz - bz);
  const d2 = (px - cx) * (bz - cz) - (bx - cx) * (pz - cz);
  const d3 = (px - ax) * (cz - az) - (cx - ax) * (pz - az);
  const hasNeg = d1 < 0 || d2 < 0 || d3 < 0;
  const hasPos = d1 > 0 || d2 > 0 || d3 > 0;
  if (!(hasNeg && hasPos)) return true;
  const rSq = rad * rad;
  return (
    distPtSegSq(px, pz, ax, az, bx, bz) <= rSq ||
    distPtSegSq(px, pz, bx, bz, cx, cz) <= rSq ||
    distPtSegSq(px, pz, cx, cz, ax, az) <= rSq
  );
}

// Rasterize all meshes below HUMAN_CLEARANCE_M (lets players walk under trees, overhead wires & bridges)
function rasterizeSubtree(nodeIdx, parentMat) {
  const n = gltf.nodes[nodeIdx];
  const m = mat4Mul(parentMat, nodeLocalMat(n));
  if (n.mesh !== undefined) {
    for (const p of gltf.meshes[n.mesh].primitives) {
      const pos = readAccessorArray(gltf, bin, p.attributes.POSITION);
      const idx = p.indices !== undefined ? readIndicesArray(gltf, bin, p.indices) : null;
      const triCount = idx ? idx.length / 3 : pos.length / 9;
      for (let t = 0; t < triCount; t++) {
        const ia = idx ? idx[t * 3] : t * 3;
        const ib = idx ? idx[t * 3 + 1] : t * 3 + 1;
        const ic = idx ? idx[t * 3 + 2] : t * 3 + 2;
        const A = xformPt(m, pos[ia * 3], pos[ia * 3 + 1], pos[ia * 3 + 2]);
        const B = xformPt(m, pos[ib * 3], pos[ib * 3 + 1], pos[ib * 3 + 2]);
        const C = xformPt(m, pos[ic * 3], pos[ic * 3 + 1], pos[ic * 3 + 2]);
        const minY = Math.min(A[1], B[1], C[1]);
        const maxY = Math.max(A[1], B[1], C[1]);
        if (minY >= HUMAN_CLEARANCE_M || maxY <= 0.08) continue;
        markTriangleBlocked(A[0], A[2], B[0], B[2], C[0], C[2]);
      }
    }
  }
  for (const c of n.children || []) rasterizeSubtree(c, m);
}

const SKIP_COLLISION_RE =
  /^(架空线|店面门头灯箱|world-skirt|perf-inst|广场上的社区居民|人群|井盖|空调外机|太阳能热水器|挑阳台|墙挂件|跨巷挂件|窗|立面墙面模块|长柄件立架)/;
const SOLID_BUILDING_RE =
  /^(独栋住宅|老公房楼|美式市中心办公高楼|鹤鸣茶社|悦来老茶馆|锦里汇购物中心|玉林生活广场|锦江惠民超市|锦城影院|蓉城银行|芙蓉大药房|火锅店|.*火锅|.*串串|.*冒菜|.*甜水面|.*蹄花|.*水饺|.*烧烤|.*卤味|.*豆花|.*烤鸭|.*豌豆面|.*兔头|.*凉粉|.*冷锅鱼|.*煎蛋面|.*杂货铺|.*便利店)/;

for (const ci of sceneChildren) {
  const name = gltf.nodes[ci].name || '';
  if (SKIP_TOP_NODES.has(name) || SKIP_COLLISION_RE.test(name)) continue;
  const b = subtreeBBox(ci, sceneWorldMat);
  if (name.startsWith('树')) {
    // Only collide with the tree trunk (small 0.45m radius at center), not canopy
    const cx = (b.min[0] + b.max[0]) / 2;
    const cz = (b.min[2] + b.max[2]) / 2;
    markBlockedRect(cx - 0.35, cz - 0.35, cx + 0.35, cz + 0.35, HUMAN_RADIUS_M);
    continue;
  }
  if (name.startsWith('连接体')) {
    // Ground-level corridors only (skip overhead skybridges)
    if (b.min[1] < HUMAN_CLEARANCE_M) {
      markBlockedRect(b.min[0], b.min[2], b.max[0], b.max[2], 0.15);
    }
    continue;
  }
  if (SOLID_BUILDING_RE.test(name)) {
    // Closed building shell: fill its entire interior footprint so nobody spawns or clips inside!
    markBlockedRect(b.min[0], b.min[2], b.max[0], b.max[2], 0.25);
    continue;
  }
  // Benches, trash bins, snack carts, bike racks, pavilion pillars: exact triangle rasterization below 2.3m
  rasterizeSubtree(ci, sceneWorldMat);
}

// Keep a 2-cell border blocked around the perimeter air-wall
for (let c = 0; c < cols; c++) {
  walkable[c] = 0;
  walkable[cols + c] = 0;
  walkable[(rows - 1) * cols + c] = 0;
  walkable[(rows - 2) * cols + c] = 0;
}
for (let r = 0; r < rows; r++) {
  walkable[r * cols] = 0;
  walkable[r * cols + 1] = 0;
  walkable[r * cols + cols - 1] = 0;
  walkable[r * cols + cols - 2] = 0;
}

function isWalkableWorld(x, z) {
  const c = Math.floor((x - bounds.minX) / CELL_SIZE_M);
  const r = Math.floor((z - bounds.minZ) / CELL_SIZE_M);
  if (c < 0 || c >= cols || r < 0 || r >= rows) return false;
  return walkable[r * cols + c] === 1;
}

function findNearestWalkable(x, z, maxRadiusM = 14) {
  if (isWalkableWorld(x, z)) return { x: +x.toFixed(2), z: +z.toFixed(2) };
  const sc = Math.floor((x - bounds.minX) / CELL_SIZE_M);
  const sr = Math.floor((z - bounds.minZ) / CELL_SIZE_M);
  const maxRing = Math.ceil(maxRadiusM / CELL_SIZE_M);
  for (let ring = 1; ring <= maxRing; ring++) {
    let best = null;
    let bestD = Infinity;
    for (let dr = -ring; dr <= ring; dr++) {
      for (let dc = -ring; dc <= ring; dc++) {
        if (Math.abs(dr) !== ring && Math.abs(dc) !== ring) continue;
        const nc = sc + dc, nr = sr + dr;
        if (nc < 0 || nc >= cols || nr < 0 || nr >= rows) continue;
        if (walkable[nr * cols + nc] !== 1) continue;
        const wx = bounds.minX + (nc + 0.5) * CELL_SIZE_M;
        const wz = bounds.minZ + (nr + 0.5) * CELL_SIZE_M;
        const d = Math.hypot(wx - x, wz - z);
        if (d < bestD) {
          bestD = d;
          best = { x: +wx.toFixed(2), z: +wz.toFixed(2) };
        }
      }
    }
    if (best) return best;
  }
  return { x: +x.toFixed(2), z: +z.toFixed(2) };
}

// Determine best entrance point outside a building facing toward the nearest open street/plaza
function computeEntrance(b) {
  const cx = (b.min[0] + b.max[0]) / 2;
  const cz = (b.min[2] + b.max[2]) / 2;
  const candidates = [
    { x: cx, z: b.max[2] + 1.8, facing: 'down' },
    { x: cx, z: b.min[2] - 1.8, facing: 'up' },
    { x: b.max[0] + 1.8, z: cz, facing: 'right' },
    { x: b.min[0] - 1.8, z: cz, facing: 'left' },
  ];
  // Prefer the side facing closer to the central plaza/avenue (0, 0) that has open walkable space
  let best = null;
  let bestScore = Infinity;
  for (const cand of candidates) {
    // Check 3m clearance outward
    const clear = isWalkableWorld(cand.x, cand.z);
    const distOrigin = Math.hypot(cand.x, cand.z);
    const score = (clear ? 0 : 1000) + distOrigin;
    if (score < bestScore) {
      bestScore = score;
      best = cand;
    }
  }
  const snapped = findNearestWalkable(best.x, best.z, 12);
  return { entranceX: snapped.x, entranceZ: snapped.z, entranceFacing: best.facing };
}

function classifyNode(name) {
  if (name.startsWith('独栋住宅') || name.startsWith('老公房楼')) return 'residential';
  if (name.startsWith('美式市中心办公高楼')) return 'office';
  if (/茶社|茶馆/.test(name)) return 'teahouse';
  if (/火锅|串串|冒菜|甜水面|蹄花|水饺|烧烤|卤味|豆花|烤鸭|豌豆面|兔头|凉粉|冷锅鱼|煎蛋面/.test(name)) return 'food';
  if (/小车|三轮车|推车|小吃车|烧烤摊|面摊|集市摊位|蛋烘糕车/.test(name)) return 'cart';
  if (/影院/.test(name)) return 'cinema';
  if (/超市|购物中心|生活广场|杂货铺|便利店/.test(name)) return 'retail';
  if (/银行|药房/.test(name)) return 'civic';
  if (name === '邻里亭') return 'pavilion';
  return 'other';
}

const buildings = [];
const rawLightboxes = [];
const seats = [];

for (const ci of sceneChildren) {
  const name = gltf.nodes[ci].name || '';
  if (SKIP_TOP_NODES.has(name)) continue;
  const b = subtreeBBox(ci, sceneWorldMat);
  if (!isFinite(b.min[0])) continue;
  const cx = +((b.min[0] + b.max[0]) / 2).toFixed(2);
  const cz = +((b.min[2] + b.max[2]) / 2).toFixed(2);
  const sx = +(b.max[0] - b.min[0]).toFixed(2);
  const sy = +(b.max[1] - b.min[1]).toFixed(2);
  const sz = +(b.max[2] - b.min[2]).toFixed(2);

  if (name.startsWith('店面门头灯箱')) {
    rawLightboxes.push({
      id: `lb_${rawLightboxes.length + 1}`,
      nodeName: name,
      centerX: cx,
      centerY: +((b.min[1] + b.max[1]) / 2).toFixed(2),
      centerZ: cz,
      sizeX: sx,
      sizeY: sy,
      sizeZ: sz,
    });
    continue;
  }
  if (name.startsWith('长椅')) {
    // Create an interactive seat right in front of each bench
    const ent = findNearestWalkable(cx, cz + (sz < sx ? 1.1 : 0), 4);
    seats.push({
      id: `seat_bench_${seats.length + 1}`,
      label: '街边长椅',
      x: ent.x,
      z: ent.z,
      benchX: cx,
      benchZ: cz,
      facing: sz <= sx ? (ent.z >= cz ? 'down' : 'up') : (ent.x >= cx ? 'right' : 'left'),
    });
    continue;
  }
  if (
    /^(连接体|树|垃圾桶|非机动车停放区|架空线|落地伞|空调外机|太阳能热水器|井盖|挑阳台|墙挂件|跨巷挂件|窗|变电箱|长柄件立架|立面墙面模块)/.test(
      name,
    )
  )
    continue;

  const kind = classifyNode(name);
  const ent = computeEntrance(b);
  buildings.push({
    id: `glb_bldg_${buildings.length + 1}`,
    name,
    kind,
    minX: +b.min[0].toFixed(2),
    maxX: +b.max[0].toFixed(2),
    minZ: +b.min[2].toFixed(2),
    maxZ: +b.max[2].toFixed(2),
    height: sy,
    centerX: cx,
    centerZ: cz,
    ...ent,
  });
}

// Pair each lightbox to its nearest named shop/building
const shopPool = buildings.filter((b) => b.kind !== 'residential' && b.kind !== 'cart' && b.kind !== 'pavilion');
const lightboxes = rawLightboxes.map((lb) => {
  let best = null;
  let bestD = Infinity;
  for (const s of shopPool) {
    const d = Math.hypot(lb.centerX - s.centerX, lb.centerZ - s.centerZ);
    if (d < bestD) {
      bestD = d;
      best = s;
    }
  }
  // Determine which horizontal axis is wide (sign width) and face outward away from host building
  const wideAlongX = lb.sizeX >= lb.sizeZ;
  let facingYaw = 0;
  if (best) {
    if (wideAlongX) {
      facingYaw = lb.centerZ >= best.centerZ ? 0 : Math.PI;
    } else {
      facingYaw = lb.centerX >= best.centerX ? Math.PI / 2 : -Math.PI / 2;
    }
  }
  return {
    ...lb,
    facingYaw: +facingYaw.toFixed(4),
    boundShopName: best && bestD < 26 ? best.name : '玉林商铺',
    boundBuildingId: best && bestD < 26 ? best.id : null,
  };
});

// Pack walkable Uint8Array into base64 bitset (1 bit per cell)
const bitBytes = Buffer.alloc(Math.ceil((cols * rows) / 8));
let walkableCount = 0;
for (let i = 0; i < cols * rows; i++) {
  if (walkable[i] === 1) {
    bitBytes[i >> 3] |= 1 << (i & 7);
    walkableCount++;
  }
}

const manifest = {
  slug,
  modelUrl: `/models/scenes/${slug}.glb`,
  bounds,
  cellSizeMeters: CELL_SIZE_M,
  cols,
  rows,
  walkableBitsBase64: bitBytes.toString('base64'),
  buildings,
  lightboxes,
  seats,
};

fs.mkdirSync(path.dirname(outManifestPath), { recursive: true });
fs.writeFileSync(outManifestPath, `${JSON.stringify(manifest)}\n`, 'utf8');

const inMB = (fs.statSync(inputPath).size / 1024 / 1024).toFixed(2);
const outMB = (outGlbBuf.byteLength / 1024 / 1024).toFixed(2);
const manKB = (fs.statSync(outManifestPath).size / 1024).toFixed(1);
console.log(
  `[import-scene-glb] Done!\n` +
  `  GLB: ${inMB} MB -> ${outMB} MB (${outTris.toLocaleString()} tris, ${groundTilesKept} ground tiles)\n` +
  `  Grid: ${cols}x${rows} @ ${CELL_SIZE_M}m (${((walkableCount / (cols * rows)) * 100).toFixed(1)}% walkable)\n` +
  `  Manifest: ${manKB} KB (${buildings.length} buildings, ${lightboxes.length} lightboxes, ${seats.length} bench seats)\n` +
  `  Outputs:\n    - ${outGlbPath}\n    - ${outManifestPath}`,
);
