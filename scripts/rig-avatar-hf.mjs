#!/usr/bin/env node
/**
 * End-to-end 3D NPC Avatar pipeline via HuggingFace ZeroGPU Gradio API:
 *   A-pose PNG/JPG -> microsoft/TRELLIS.2 (GLB) -> WebP->PNG normalize -> jasongzy/Make-It-Animatable (Mixamo rigged GLB)
 *
 * Usage:
 *   node scripts/rig-avatar-hf.mjs <residentId> [inputImgPath] [--skip-trellis] [--skip-rig] [--decimate=100000]
 * Example:
 *   node scripts/rig-avatar-hf.mjs res_lin_xiaoyu assets_for_3d/residents/res_lin_xiaoyu.jpg
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

const envPath = path.join(repoRoot, '.env');
if (fs.existsSync(envPath)) {
  process.loadEnvFile(envPath);
}

const HF_TOKEN = (process.env.HF_TOKEN || '').trim();
if (!HF_TOKEN) {
  console.error('[rig-avatar-hf] Missing HF_TOKEN in .env or environment.');
  process.exit(1);
}

const args = process.argv.slice(2);
const flags = new Set(args.filter((a) => a.startsWith('--')));
const posArgs = args.filter((a) => !a.startsWith('--'));
const residentId = posArgs[0];
if (!residentId) {
  console.error('Usage: node scripts/rig-avatar-hf.mjs <residentId> [inputImgPath]');
  process.exit(1);
}

const inputImg =
  posArgs[1] ||
  ['.jpg', '.png', '.webp']
    .map((ext) => path.join(repoRoot, 'assets_for_3d/residents', `${residentId}${ext}`))
    .find((p) => fs.existsSync(p)) ||
  path.join(repoRoot, 'assets_for_3d/residents', `${residentId}.jpg`);

const rawGlbDir = path.join(repoRoot, 'assets_for_3d/residents_raw_glb');
const rawGlbPath = path.join(rawGlbDir, `${residentId}_raw.glb`);
const pngGlbPath = path.join(rawGlbDir, `${residentId}_png.glb`);
const outDir = path.join(repoRoot, 'frontend/public/assets/models/residents');
const outGlbPath = path.join(outDir, `${residentId}.glb`);

const decimateArg = args.find((a) => a.startsWith('--decimate='));
const decimationTarget = Math.max(100000, decimateArg ? Number(decimateArg.split('=')[1]) : 140000);
const texArg = args.find((a) => a.startsWith('--tex='));
const textureSize = texArg ? Number(texArg.split('=')[1]) : 2048;
const engineArg = args.find((a) => a.startsWith('--engine='));
const engine = engineArg ? engineArg.split('=')[1] : 'hunyuan';
const skipTrellis = flags.has('--skip-trellis') || flags.has('--skip-gen');
const skipRig = flags.has('--skip-rig');

const HUNYUAN_BASE = 'https://tencent-hunyuan3d-2-1.hf.space';
const TRELLIS_BASE = 'https://microsoft-trellis-2.hf.space';
const RIG_BASE = 'https://jasongzy-make-it-animatable.hf.space';

function authHeaders(extra = {}) {
  return {
    Authorization: `Bearer ${HF_TOKEN}`,
    ...extra,
  };
}

async function gradioUpload(baseUrl, localFilePath, apiPrefix = '/gradio_api') {
  const bytes = fs.readFileSync(localFilePath);
  const filename = path.basename(localFilePath);
  const ext = path.extname(filename).toLowerCase();
  const mimeType =
    ext === '.png'
      ? 'image/png'
      : ext === '.jpg' || ext === '.jpeg'
        ? 'image/jpeg'
        : ext === '.glb'
          ? 'model/gltf-binary'
          : 'application/octet-stream';
  const form = new FormData();
  form.append('files', new Blob([bytes], { type: mimeType }), filename);

  const res = await fetch(`${baseUrl}${apiPrefix}/upload`, {
    method: 'POST',
    headers: authHeaders(),
    body: form,
  });
  if (!res.ok) {
    throw new Error(`Upload to ${baseUrl} failed (${res.status}): ${await res.text()}`);
  }
  const arr = await res.json();
  const remotePath = Array.isArray(arr) ? arr[0] : arr;
  return {
    path: remotePath,
    url: `${baseUrl}${apiPrefix}/file=${remotePath}`,
    orig_name: filename,
    size: bytes.byteLength,
    mime_type: mimeType,
    is_stream: false,
    meta: { _type: 'gradio.FileData' },
  };
}

async function gradioCall(baseUrl, endpoint, data, apiPrefix = '/gradio_api') {
  const cleanEp = endpoint.replace(/^\//, '');
  const postRes = await fetch(`${baseUrl}${apiPrefix}/call/${cleanEp}`, {
    method: 'POST',
    headers: authHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ data }),
  });
  if (!postRes.ok) {
    throw new Error(`POST ${baseUrl}${apiPrefix}/call/${cleanEp} failed (${postRes.status}): ${await postRes.text()}`);
  }
  const { event_id: eventId } = await postRes.json();
  if (!eventId) throw new Error(`Missing event_id from ${cleanEp}`);

  const sseRes = await fetch(`${baseUrl}${apiPrefix}/call/${cleanEp}/${eventId}`, {
    headers: authHeaders({ Accept: 'text/event-stream' }),
  });
  if (!sseRes.ok || !sseRes.body) {
    throw new Error(`SSE ${cleanEp}/${eventId} failed (${sseRes.status})`);
  }

  const reader = sseRes.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  let currentEvent = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let idx;
    while ((idx = buf.indexOf('\n')) !== -1) {
      const line = buf.slice(0, idx).trimEnd();
      buf = buf.slice(idx + 1);
      if (line.startsWith('event:')) {
        currentEvent = line.slice(6).trim();
      } else if (line.startsWith('data:')) {
        const rawData = line.slice(5).trim();
        if (currentEvent === 'complete') {
          return JSON.parse(rawData);
        }
        if (currentEvent === 'error') {
          throw new Error(`Gradio ${cleanEp} error: ${rawData}`);
        }
      }
    }
  }
  throw new Error(`Gradio ${cleanEp} stream closed without complete event`);
}

function extractDownloadUrl(baseUrl, item, apiPrefix = '/gradio_api') {
  if (!item) return null;
  if (typeof item === 'string') {
    if (!item.includes('/') && !item.startsWith('http')) return null;
    return item.startsWith('http') ? item : `${baseUrl}${apiPrefix}/file=${item}`;
  }
  if (typeof item === 'object') {
    if (item.value && item.value !== item) {
      const nested = extractDownloadUrl(baseUrl, item.value, apiPrefix);
      if (nested) return nested;
    }
    if (typeof item.url === 'string' && item.url) return item.url;
    if (typeof item.path === 'string' && item.path) return `${baseUrl}${apiPrefix}/file=${item.path}`;
  }
  return null;
}

async function gradioDownload(baseUrl, fileObj, destPath, apiPrefix = '/gradio_api') {
  const url = extractDownloadUrl(baseUrl, fileObj, apiPrefix);
  if (!url) throw new Error(`Invalid downloadable file object: ${JSON.stringify(fileObj)}`);
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  execFileSync(
    'curl',
    ['-sS', '-f', '--max-time', '120', '-H', `Authorization: Bearer ${HF_TOKEN}`, url, '-o', destPath],
    { stdio: 'inherit' },
  );
  return fs.statSync(destPath).size;
}

/**
 * Compress embedded GLB textures to 512x512 JPEG and re-pack binary buffer tightly
 * while preserving all Mixamo skinning weights and bone transforms untouched.
 */
function compressRiggedGlbTextures(srcGlb, dstGlb, maxSize = 2048) {
  const py = `
import json, struct, io, os, sys
from PIL import Image

src, dst, max_sz = sys.argv[1], sys.argv[2], int(sys.argv[3])
os.makedirs(os.path.dirname(dst), exist_ok=True)
with open(src, "rb") as f:
    data = f.read()

json_len = struct.unpack_from("<I", data, 12)[0]
gltf = json.loads(data[20:20+json_len].decode("utf-8"))
bin_off = 20 + json_len
bin_len = struct.unpack_from("<I", data, bin_off)[0]
old_bin = data[bin_off+8:bin_off+8+bin_len]

img_bvs = {img["bufferView"]: img for img in gltf.get("images", []) if "bufferView" in img}
new_bin = bytearray()

for idx, bv in enumerate(gltf.get("bufferViews", [])):
    off = bv.get("byteOffset", 0)
    raw = old_bin[off:off+bv["byteLength"]]
    if idx in img_bvs:
        im = Image.open(io.BytesIO(raw)).convert("RGB")
        if max(im.size) > max_sz:
            im = im.resize((max_sz, max_sz), Image.LANCZOS)
        out = io.BytesIO()
        im.save(out, format="JPEG", quality=93, optimize=True)
        raw = out.getvalue()
        img_bvs[idx]["mimeType"] = "image/jpeg"
    while len(new_bin) % 4 != 0:
        new_bin.append(0)
    bv["byteOffset"] = len(new_bin)
    bv["byteLength"] = len(raw)
    new_bin.extend(raw)

while len(new_bin) % 4 != 0:
    new_bin.append(0)
gltf["buffers"][0]["byteLength"] = len(new_bin)

new_json = json.dumps(gltf, separators=(",", ":")).encode("utf-8")
while len(new_json) % 4 != 0:
    new_json += b" "

total = 12 + 8 + len(new_json) + 8 + len(new_bin)
out_buf = bytearray()
out_buf.extend(struct.pack("<III", 0x46546C67, 2, total))
out_buf.extend(struct.pack("<II", len(new_json), 0x4E4F534A))
out_buf.extend(new_json)
out_buf.extend(struct.pack("<II", len(new_bin), 0x004E4942))
out_buf.extend(new_bin)
with open(dst, "wb") as f:
    f.write(out_buf)
`;
  execFileSync('python3', ['-c', py, srcGlb, dstGlb, String(maxSize)], { stdio: 'inherit' });
}

/**
 * Strip TRELLIS.2 EXT_texture_webp extension by converting embedded WebP images to PNG
 * so trimesh/Blender inside Make-It-Animatable preserves all PBR textures cleanly.
 */
function normalizeWebpGlbToPng(srcGlb, dstGlb) {
  const py = `
import json, struct, io, sys
from PIL import Image

src, dst = sys.argv[1], sys.argv[2]
with open(src, "rb") as f:
    data = f.read()

json_len = struct.unpack_from("<I", data, 12)[0]
gltf = json.loads(data[20:20+json_len].decode("utf-8"))
bin_off = 20 + json_len
bin_len = struct.unpack_from("<I", data, bin_off)[0]
bin_data = bytearray(data[bin_off+8:bin_off+8+bin_len])

if "EXT_texture_webp" not in (gltf.get("extensionsUsed") or []):
    with open(dst, "wb") as f:
        f.write(data)
    sys.exit(0)

for img in gltf.get("images", []):
    if img.get("mimeType") == "image/webp" and "bufferView" in img:
        bv = gltf["bufferViews"][img["bufferView"]]
        off = bv.get("byteOffset", 0)
        raw = bytes(bin_data[off:off+bv["byteLength"]])
        im = Image.open(io.BytesIO(raw))
        out = io.BytesIO()
        im.save(out, format="PNG", optimize=True)
        png_bytes = out.getvalue()
        while len(bin_data) % 4 != 0:
            bin_data.append(0)
        bv["byteOffset"] = len(bin_data)
        bv["byteLength"] = len(png_bytes)
        bin_data.extend(png_bytes)
        img["mimeType"] = "image/png"

for tex in gltf.get("textures", []):
    ext = tex.get("extensions", {})
    if "EXT_texture_webp" in ext:
        tex["source"] = ext["EXT_texture_webp"]["source"]
        del ext["EXT_texture_webp"]
        if not ext:
            del tex["extensions"]

for k in ("extensionsUsed", "extensionsRequired"):
    if k in gltf:
        gltf[k] = [e for e in gltf[k] if e != "EXT_texture_webp"]
        if not gltf[k]:
            del gltf[k]

gltf["buffers"][0]["byteLength"] = len(bin_data)
new_json = json.dumps(gltf, separators=(",", ":")).encode("utf-8")
while len(new_json) % 4 != 0:
    new_json += b" "
while len(bin_data) % 4 != 0:
    bin_data.append(0)

total_len = 12 + 8 + len(new_json) + 8 + len(bin_data)
out_buf = bytearray()
out_buf.extend(struct.pack("<III", 0x46546C67, 2, total_len))
out_buf.extend(struct.pack("<II", len(new_json), 0x4E4F534A))
out_buf.extend(new_json)
out_buf.extend(struct.pack("<II", len(bin_data), 0x004E4942))
out_buf.extend(bin_data)
with open(dst, "wb") as f:
    f.write(out_buf)
`;
  execFileSync('python3', ['-c', py, srcGlb, dstGlb], { stdio: 'inherit' });
}

function inspectGlbSummary(filePath) {
  const buf = fs.readFileSync(filePath);
  if (buf.readUInt32LE(0) !== 0x46546c67) return 'NOT_GLB';
  const gltf = JSON.parse(buf.subarray(20, 20 + buf.readUInt32LE(12)).toString('utf8'));
  let tris = 0;
  for (const m of gltf.meshes || []) {
    for (const p of m.primitives || []) {
      tris +=
        p.indices !== undefined
          ? gltf.accessors[p.indices].count / 3
          : gltf.accessors[p.attributes.POSITION].count / 3;
    }
  }
  const skins = (gltf.skins || []).length;
  const joints = skins > 0 ? (gltf.skins[0].joints || []).length : 0;
  const anims = (gltf.animations || []).map((a) => a.name || 'unnamed');
  const jointNames = skins > 0 ? gltf.skins[0].joints.slice(0, 8).map((j) => gltf.nodes[j]?.name) : [];
  return `${(buf.byteLength / 1024 / 1024).toFixed(2)}MB, ${Math.round(tris)} tris, skins=${skins}, joints=${joints} (${jointNames.join(', ')}), anims=[${anims.join(', ')}]`;
}

// ── Step 1: Image -> Textured GLB (Hunyuan3D-2.1 default, or TRELLIS.2) ──────
if (!skipTrellis) {
  if (!fs.existsSync(inputImg)) {
    throw new Error(`Input image not found: ${inputImg}`);
  }
  if (engine === 'hunyuan') {
    console.log(`[1/2] Hunyuan3D-2.1 generating textured PBR GLB for ${residentId}...`);
    const cfg = await (await fetch(`${HUNYUAN_BASE}/config`, { headers: authHeaders() })).json();
    const dep = cfg.dependencies.find((d) => d.api_name === 'generation_all');
    if (!dep) throw new Error('Hunyuan3D-2.1 generation_all dependency not found');

    const uploadedImg = await gradioUpload(HUNYUAN_BASE, inputImg, '');
    const sessionHash = `hy_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const data = [
      null, // gr.State
      uploadedImg, // image
      null, // mv_image_front
      null, // mv_image_back
      null, // mv_image_left
      null, // mv_image_right
      30, // steps
      5.5, // guidance_scale
      42, // seed
      384, // octree_resolution
      true, // check_box_rembg
      8000, // num_chunks
      false, // randomize_seed
    ];

    const joinRes = await fetch(`${HUNYUAN_BASE}/queue/join`, {
      method: 'POST',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ data, fn_index: dep.id, session_hash: sessionHash, trigger_id: dep.trigger_id ?? 40 }),
    });
    if (!joinRes.ok) {
      throw new Error(`Hunyuan3D-2.1 queue/join failed (${joinRes.status}): ${await joinRes.text()}`);
    }
    const sseRes = await fetch(`${HUNYUAN_BASE}/queue/data?session_hash=${sessionHash}`, {
      headers: authHeaders({ Accept: 'text/event-stream' }),
    });
    if (!sseRes.ok || !sseRes.body) {
      throw new Error(`Hunyuan3D-2.1 queue/data failed (${sseRes.status})`);
    }
    const reader = sseRes.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    let genOut = null;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let idx;
      while ((idx = buf.indexOf('\n')) !== -1) {
        const line = buf.slice(0, idx).trim();
        buf = buf.slice(idx + 1);
        if (!line.startsWith('data:')) continue;
        const msg = JSON.parse(line.slice(5).trim());
        if (msg.msg === 'log' && msg.log) {
          console.log(`  [hy3d] ${msg.log}`);
        } else if (msg.msg === 'process_completed') {
          if (!msg.success) {
            throw new Error(`Hunyuan3D-2.1 failed: ${JSON.stringify(msg.output)}`);
          }
          genOut = msg.output?.data;
          break;
        }
      }
      if (genOut) break;
    }
    // In Gradio queue/data, genOut[0] may be state or file; collect all downloadable .glb/.obj URLs
    const urls = (genOut || [])
      .map((item) => extractDownloadUrl(HUNYUAN_BASE, item, ''))
      .filter((u) => u && /\.(glb|gltf|obj)(\?|$)/i.test(u));
    console.log('  Hunyuan3D outputs:', urls);
    const texturedUrl = urls.find((u) => /textured|paint/i.test(u)) ?? urls[urls.length - 1];
    if (!texturedUrl) {
      throw new Error(`Hunyuan3D-2.1 returned no textured mesh: ${JSON.stringify(genOut).slice(0, 500)}`);
    }
    await gradioDownload(HUNYUAN_BASE, texturedUrl, rawGlbPath, '');
    console.log(`  Saved raw GLB: ${rawGlbPath} (${inspectGlbSummary(rawGlbPath)})`);
  } else {
    console.log(`[1/2] TRELLIS.2 generating GLB for ${residentId} (decimate=${decimationTarget}, tex=${textureSize})...`);
    const uploadedImg = await gradioUpload(TRELLIS_BASE, inputImg);
    const prepOut = await gradioCall(TRELLIS_BASE, '/preprocess_image', [uploadedImg]);
    const preppedImg = prepOut?.[0] ?? uploadedImg;

    const genOut = await gradioCall(TRELLIS_BASE, '/generate_glb', [
      preppedImg,
      42, // seed
      '1024', // resolution
      7.5, // ss_guidance_strength
      0.7, // ss_guidance_rescale
      12, // ss_sampling_steps
      5.0, // ss_rescale_t
      7.5, // shape_slat_guidance_strength
      0.5, // shape_slat_guidance_rescale
      12, // shape_slat_sampling_steps
      3.0, // shape_slat_rescale_t
      1.0, // tex_slat_guidance_strength (MUST stay 1.0 to prevent chalky blowout!)
      0.0, // tex_slat_guidance_rescale
      12, // tex_slat_sampling_steps
      3.0, // tex_slat_rescale_t
      decimationTarget, // decimation_target
      textureSize, // texture_size
    ]);
    await gradioDownload(TRELLIS_BASE, genOut?.[0], rawGlbPath);
    console.log(`  Saved raw GLB: ${rawGlbPath} (${inspectGlbSummary(rawGlbPath)})`);
  }
}

// ── Step 2: Auto-Rig & Skinning via Make-It-Animatable (queue/join) ──────────
if (!skipRig) {
  if (!fs.existsSync(rawGlbPath)) {
    throw new Error(`Raw GLB not found: ${rawGlbPath}`);
  }
  normalizeWebpGlbToPng(rawGlbPath, pngGlbPath);
  console.log(`[2/2] Make-It-Animatable auto-rigging ${residentId}...`);

  const cfg = await (await fetch(`${RIG_BASE}/config`, { headers: authHeaders() })).json();
  const dep = cfg.dependencies.find((d) => d.api_name === 'pipeline');
  if (!dep) throw new Error('Make-It-Animatable pipeline dependency not found in /config');
  const compById = Object.fromEntries(cfg.components.map((c) => [c.id, c]));
  const animDefault = compById[28]?.props?.value ?? null;

  const uploadedGlb = await gradioUpload(RIG_BASE, pngGlbPath);
  const sessionHash = `aitown_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;

  // Matches dep.inputs order: [state, input_3d, no_fingers, rest_pose, rest_parts, is_gs, opacity, use_normal, bw_fix, bw_vis_bone, reset_to_rest, anim_file, retarget, inplace]
  const data = [
    null,
    uploadedGlb,
    true, // No Fingers (cleaner skinning for web game)
    'No', // Input Rest Pose
    [], // Input Rest Parts
    false, // Input is GS
    0.01, // Opacity Threshold
    false, // Use Normal
    true, // Weight Post-Processing
    'LeftArm', // Bone Name of Weight Visualization
    true, // Reset to Rest
    animDefault,
    false, // Retarget Animation -> keep clean Rest Pose skeleton
    true, // In Place
  ];

  const joinRes = await fetch(`${RIG_BASE}/gradio_api/queue/join`, {
    method: 'POST',
    headers: authHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ data, fn_index: dep.id, session_hash: sessionHash, trigger_id: dep.trigger_id ?? 33 }),
  });
  if (!joinRes.ok) {
    throw new Error(`Make-It-Animatable queue/join failed (${joinRes.status}): ${await joinRes.text()}`);
  }

  const sseRes = await fetch(`${RIG_BASE}/gradio_api/queue/data?session_hash=${sessionHash}`, {
    headers: authHeaders({ Accept: 'text/event-stream' }),
  });
  if (!sseRes.ok || !sseRes.body) {
    throw new Error(`Make-It-Animatable queue/data failed (${sseRes.status})`);
  }

  const reader = sseRes.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  const capturedUrls = new Map(); // outputIndex -> url

  const captureFromData = (arr) => {
    if (!Array.isArray(arr)) return;
    for (let i = 0; i < arr.length; i++) {
      const url = extractDownloadUrl(RIG_BASE, arr[i]);
      if (url && (url.toLowerCase().endsWith('.glb') || url.toLowerCase().endsWith('.fbx'))) {
        capturedUrls.set(i, url);
      }
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let idx;
    while ((idx = buf.indexOf('\n')) !== -1) {
      const line = buf.slice(0, idx).trim();
      buf = buf.slice(idx + 1);
      if (!line.startsWith('data:')) continue;
      const msg = JSON.parse(line.slice(5).trim());
      if (msg.msg === 'log' && msg.log) {
        console.log(`  [rig] ${msg.log}`);
      } else if (msg.msg === 'process_generating') {
        captureFromData(msg.output?.data);
      } else if (msg.msg === 'process_completed') {
        captureFromData(msg.output?.data);
        if (!msg.success) {
          throw new Error(`Make-It-Animatable failed: ${JSON.stringify(msg.output)}`);
        }
        break;
      }
    }
  }

  const remoteDir = path.posix.dirname(uploadedGlb.path);
  const remoteBase = path.posix.basename(uploadedGlb.path, path.posix.extname(uploadedGlb.path));
  const deterministicRestUrl = `${RIG_BASE}/gradio_api/file=${remoteDir}/${remoteBase}/rest.glb`;

  const allCaptured = Array.from(capturedUrls.entries());
  const glbs = allCaptured.filter(([, u]) => u.toLowerCase().endsWith('.glb'));
  const chosenUrl =
    glbs.find(([, u]) => /rest/i.test(u))?.[1] ??
    deterministicRestUrl;

  const tmpRigPath = path.join(rawGlbDir, `${residentId}_rig_uncompressed.glb`);
  await gradioDownload(RIG_BASE, chosenUrl, tmpRigPath);
  if (fs.existsSync(inputImg) && fs.existsSync(rawGlbPath)) {
    execFileSync(
      'node',
      [path.join(__dirname, 'refine-avatar-glb.mjs'), rawGlbPath, tmpRigPath, inputImg, outGlbPath],
      { stdio: 'inherit' },
    );
  } else {
    compressRiggedGlbTextures(tmpRigPath, outGlbPath, textureSize);
  }
  console.log(`  Saved RIGGED GLB: ${outGlbPath} (${inspectGlbSummary(outGlbPath)})`);
}
