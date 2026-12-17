import fsSync from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createTownServer } from './app.js';
import { loadLlmYamlConfig } from './llmClient.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');

// Load local .env via Node 24 native loader (zero extra dependency)
const envPath = path.join(repoRoot, '.env');
if (fsSync.existsSync(envPath)) {
  process.loadEnvFile(envPath);
}

const dataDir = path.join(repoRoot, 'data-diorama');
const staticDir = path.join(repoRoot, 'frontend', 'dist');
const port = Number(process.env.PORT ?? 3001);
const editorToken = process.env.EDITOR_TOKEN || undefined;
const inviteCode = process.env.INVITE_CODE || undefined;
const authSecret = process.env.AUTH_SECRET || undefined;

const llmConfigPath = process.env.LLM_CONFIG_PATH || path.join(repoRoot, 'backend', 'llm.yml');
const llmConfig = loadLlmYamlConfig(llmConfigPath);

const { httpServer, realtime } = await createTownServer({
  dataDir,
  editorToken,
  staticDir,
  inviteCode,
  authSecret,
  llmConfig,
});

httpServer.listen(port, () => {
  const llm = realtime.residents.getLlmClient();
  const routine = llm.resolveEndpoint('routine');
  const chat = llm.resolveEndpoint('chat');
  const llmState = llm.enabled
    ? `LLM: routine=${routine.model}, chat=${chat.model}`
    : 'LLM: local Sichuan fallback';
  console.log(`[backend] listening on http://localhost:${port} (diorama, ${llmState}, data: ${dataDir})`);
});
