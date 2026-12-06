import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { siteAssets } from './server.mjs';

const source = path => new URL('./' + path, import.meta.url);
const assets = Object.fromEntries(await Promise.all(siteAssets.map(async ([name, type]) => [
  '/' + name, [await readFile(source('public/' + name), 'utf8'), type + '; charset=utf-8']
])));
const handler = await readFile(source('handler.mjs'), 'utf8');
await mkdir(source('dist/server/'), { recursive: true });
await writeFile(source('dist/server/index.js'), handler + `
const embeddedAssets = ${JSON.stringify(assets)};
export default {
  fetch(request, env) {
    return createHandler({ ...env, SECURE_COOKIES: 'true' }, embeddedAssets, fetch,
      req => req.headers.get('oai-authenticated-user-id'))(request);
  }
};
`);
