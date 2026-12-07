import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from './app.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');
const dataDir = path.join(repoRoot, 'data');
const staticDir = path.join(repoRoot, 'frontend', 'dist');
const port = Number(process.env.PORT ?? 3001);
const editorToken = process.env.EDITOR_TOKEN || undefined;

const app = createApp({ dataDir, editorToken, staticDir });

app.listen(port, () => {
  console.log(`[backend] listening on http://localhost:${port} (data: ${dataDir})`);
});
