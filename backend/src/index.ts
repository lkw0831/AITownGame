import fsSync from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createTownServer } from './app.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');

// Load local .env via Node 24 native loader (zero extra dependency)
const envPath = path.join(repoRoot, '.env');
if (fsSync.existsSync(envPath)) {
  process.loadEnvFile(envPath);
}

const rawMode = process.env.WORLD_MODE;
const worldMode = rawMode === 'legacy' ? 'legacy' : rawMode === 'glb' ? 'glb' : 'diorama';
const dataDir = path.join(
  repoRoot,
  worldMode === 'diorama' ? 'data-diorama' : worldMode === 'glb' ? 'data-glb' : 'data',
);
const staticDir = path.join(repoRoot, 'frontend', 'dist');
const port = Number(process.env.PORT ?? 3001);
const editorToken = process.env.EDITOR_TOKEN || undefined;
const inviteCode = process.env.INVITE_CODE || undefined;
const authSecret = process.env.AUTH_SECRET || undefined;

const { httpServer } = await createTownServer({
  dataDir,
  worldMode,
  editorToken,
  staticDir,
  inviteCode,
  authSecret,
});

httpServer.listen(port, () => {
  const llmState = process.env.LLM_API_KEY
    ? `LLM: ${process.env.LLM_MODEL ?? 'hy4flash-free'}`
    : 'LLM: local Sichuan fallback';
  console.log(`[backend] listening on http://localhost:${port} (world: ${worldMode}, ${llmState}, data: ${dataDir})`);
});
