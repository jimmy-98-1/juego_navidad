import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { Readable } from 'node:stream';
import { pathToFileURL } from 'node:url';
import { createHandler } from './handler.mjs';

export const siteAssets = [
  ['index.html', 'text/html'],
  ['app.js', 'text/javascript'],
  ['qr.js', 'text/javascript'],
  ['style.css', 'text/css']
];

export function createApp(env = process.env, fetchBackend = fetch, siteIdentity) {
  const assets = Object.fromEntries(siteAssets.map(([file, type]) => [
    '/' + file, [readFileSync(new URL('./public/' + file, import.meta.url)), type + '; charset=utf-8']
  ]));
  const handle = createHandler(env, assets, fetchBackend, siteIdentity);
  return createServer(async (req, res) => {
    try {
      const method = req.method;
      const body = method === 'GET' || method === 'HEAD' ? undefined : Readable.toWeb(req);
      const response = await handle(new Request('http://localhost' + req.url, {
        method, headers: req.headers, body, duplex: 'half'
      }));
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(Buffer.from(await response.arrayBuffer()));
    } catch {
      res.writeHead(500);
      res.end();
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT ?? 3000);
  const host = process.env.HOST ?? '127.0.0.1';
  createApp().listen(port, host, () => console.log(`El Gran Concurso de Navidad · http://${host}:${port}`));
}
