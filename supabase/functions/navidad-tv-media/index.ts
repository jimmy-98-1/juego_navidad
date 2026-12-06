const headers = {
  'Access-Control-Allow-Origin': 'https://jimmy-98-1.github.io',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'content-type, apikey',
  'Cache-Control': 'no-store',
  'Content-Type': 'application/json; charset=utf-8'
};

/** @param {number} status @param {unknown} body */
const reply = (status, body) =>
  new Response(JSON.stringify(body), { status, headers });
const empty = { image: null, audio: null };

Deno.serve(async request => {
  if (request.headers.get('origin') !== headers['Access-Control-Allow-Origin']) {
    return reply(403, { message: 'ORIGIN_NOT_ALLOWED' });
  }
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (request.method !== 'POST') return reply(405, { message: 'METHOD_NOT_ALLOWED' });
  const body = await request.json().catch(() => null);
  if (typeof body?.code !== 'string' || !/^[A-Z0-9]{6}$/.test(body.code) ||
      typeof body?.token !== 'string' || !/^[a-f0-9]{64}$/.test(body.token)) return reply(400, empty);
  const url = Deno.env.get('SUPABASE_URL');
  const anon = Deno.env.get('SUPABASE_ANON_KEY');
  const service = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !anon || !service) return reply(503, { message: 'MEDIA_SERVICE_UNAVAILABLE' });
  const json = { 'Content-Type': 'application/json' };

  /** @param {string | null} path */
  async function sign(path) {
    if (!path) return null;
    if (!/^[a-f0-9-]{36}\/[A-F0-9]{6}\/[a-f0-9-]{36}\.[a-z0-9]+$/.test(path)) {
      throw new Error('Invalid storage path');
    }
    const response = await fetch(url + '/storage/v1/object/sign/navidad-media/' + path, {
      method: 'POST', headers: { ...json, apikey: service, Authorization: 'Bearer ' + service },
      body: JSON.stringify({ expiresIn: 180 }), signal: AbortSignal.timeout(5000), redirect: 'error'
    });
    if (!response.ok) throw new Error('Could not sign asset');
    const data = await response.json();
    return data.signedURL ?? data.signedUrl ?? null;
  }

  try {
    const allowed = await fetch(url + '/rest/v1/rpc/navidad_tv_media', {
      method: 'POST', headers: { ...json, apikey: anon },
      body: JSON.stringify({ room_code: body.code, screen_key: body.token }),
      signal: AbortSignal.timeout(5000), redirect: 'error'
    });
    if (!allowed.ok) return reply(502, { message: 'MEDIA_LOOKUP_FAILED' });
    const paths = await allowed.json();
    if (!paths) return reply(200, empty);
    const [image, audio] = await Promise.all([sign(paths.image), sign(paths.audio)]);
    return reply(200, { image, audio });
  } catch {
    return reply(502, { message: 'MEDIA_LOOKUP_FAILED' });
  }
});
