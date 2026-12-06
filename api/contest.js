import { readFileSync } from 'node:fs';
import { createHandler } from '../handler.mjs';
import { siteAssets } from '../server.mjs';

const assets = Object.fromEntries(siteAssets.map(([file, type]) => [
  '/' + file, [readFileSync(new URL('../public/' + file, import.meta.url)), type + '; charset=utf-8']
]));
const handle = createHandler({
  ...process.env, PRESENTER_AUTH_MODE: 'supabase', SECURE_COOKIES: 'true'
}, assets);

export default {
  fetch(request) {
    const url = new URL(request.url);
    const route = url.searchParams.get('__concurso_route');
    if (!route) return handle(request);
    if (!route.startsWith('/') || route.startsWith('//')) return new Response(null, { status: 404 });
    url.pathname = route;
    url.searchParams.delete('__concurso_route');
    return handle(new Request(url, request));
  }
};
