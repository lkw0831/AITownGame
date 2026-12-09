import fs from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { detectImageFormat, isLocalAddress } from '../security.js';

// Minimal valid 1x1 PNG binary
const VALID_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
  'hex',
);

const VALID_WEBP_HEADER = Buffer.concat([
  Buffer.from('RIFF'),
  Buffer.from([0x10, 0x00, 0x00, 0x00]),
  Buffer.from('WEBP'),
  Buffer.from('VP8 '),
]);

describe('security utilities', () => {
  it('validates PNG and WebP magic bytes and rejects forged files', () => {
    expect(detectImageFormat(VALID_PNG)).toBe('png');
    expect(detectImageFormat(VALID_WEBP_HEADER)).toBe('webp');
    expect(detectImageFormat(Buffer.from('<html>not an image</html>'))).toBeNull();
  });

  it('recognizes loopback addresses only', () => {
    expect(isLocalAddress('127.0.0.1')).toBe(true);
    expect(isLocalAddress('::1')).toBe(true);
    expect(isLocalAddress('::ffff:127.0.0.1')).toBe(true);
    expect(isLocalAddress('192.168.1.50')).toBe(false);
  });
});

describe('backend map & upload API', () => {
  let tmpDir: string;
  let baseUrl: string;
  let closeServer: () => Promise<void>;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'aitown-api-'));
    const app = createApp({ dataDir: tmpDir, editorToken: 'secret-token' });
    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const { port } = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${port}`;
    closeServer = () => new Promise<void>((resolve) => server.close(() => resolve()));
  });

  afterEach(async () => {
    await closeServer();
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('seeds town_map.json on first GET and creates .bak on PUT', async () => {
    const res1 = await fetch(`${baseUrl}/api/map`);
    expect(res1.status).toBe(200);
    const map = (await res1.json()) as { meta: { townName: string } };
    expect(map.meta.townName).toContain('成都·玉林社区');

    map.meta.townName = '成都·玉林社区·测试更新';
    const res2 = await fetch(`${baseUrl}/api/map`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(map),
    });
    expect(res2.status).toBe(200);

    const bakStat = await fs.stat(path.join(tmpDir, 'town_map.json.bak'));
    expect(bakStat.size).toBeGreaterThan(100);
  });

  it('rejects invalid map payloads with 400', async () => {
    const res = await fetch(`${baseUrl}/api/map`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ meta: {} }),
    });
    expect(res.status).toBe(400);
  });

  it('accepts valid PNG uploads and rejects forged files', async () => {
    const okForm = new FormData();
    okForm.append('file', new Blob([VALID_PNG], { type: 'image/png' }), 'test.png');
    const okRes = await fetch(`${baseUrl}/api/uploads`, { method: 'POST', body: okForm });
    expect(okRes.status).toBe(200);
    const okBody = (await okRes.json()) as { url: string; format: string };
    expect(okBody.format).toBe('png');
    expect(okBody.url.startsWith('/uploads/')).toBe(true);

    const badForm = new FormData();
    badForm.append('file', new Blob(['fake png text'], { type: 'image/png' }), 'evil.png');
    const badRes = await fetch(`${baseUrl}/api/uploads`, { method: 'POST', body: badForm });
    expect(badRes.status).toBe(400);
  });

  it('serves built static frontend when staticDir has index.html', async () => {
    const staticDir = await fs.mkdtemp(path.join(os.tmpdir(), 'aitown-static-'));
    await fs.writeFile(path.join(staticDir, 'index.html'), '<!doctype html><title>Built</title>');
    const app = createApp({ dataDir: tmpDir, staticDir });
    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const { port } = server.address() as AddressInfo;
    try {
      const res = await fetch(`http://127.0.0.1:${port}/`);
      expect(res.status).toBe(200);
      expect(await res.text()).toContain('<title>Built</title>');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await fs.rm(staticDir, { recursive: true, force: true });
    }
  });
});
