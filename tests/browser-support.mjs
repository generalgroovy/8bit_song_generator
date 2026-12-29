import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
export const { chromium } = await import(process.env.PLAYWRIGHT_PATH
  ? pathToFileURL(process.env.PLAYWRIGHT_PATH).href : 'playwright');
const root = new URL('../', import.meta.url);

export async function localServer() {
  const files = new Set(['index.html', 'studio.css', 'icon.svg', 'project-state.js', 'pattern-tools.js',
    'composer.js', 'audio-engine.js', 'midi.js', 'skyline.js', 'sequencer.js', 'app.js']);
  const types = { html: 'text/html', css: 'text/css', js: 'text/javascript', svg: 'image/svg+xml' };
  const host = createServer(async (req, res) => {
    const file = new URL(req.url, 'http://localhost').pathname.slice(1) || 'index.html';
    if (!files.has(file)) return res.writeHead(404).end();
    try {
      const body = await readFile(new URL(file, root));
      res.writeHead(200, { 'Content-Type': types[file.split('.').at(-1)], 'Cache-Control': 'no-store' }).end(body);
    } catch { res.writeHead(404).end(); }
  });
  await new Promise(resolve => host.listen(0, '127.0.0.1', resolve));
  return host;
}
