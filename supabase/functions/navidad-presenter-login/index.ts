import { presenter } from './deployment.ts';

const headers = {
  'Access-Control-Allow-Origin': 'https://jimmy-98-1.github.io',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'content-type, apikey',
  'Cache-Control': 'no-store',
  'Content-Type': 'application/json; charset=utf-8'
};

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers });
const failed = () => reply(401, { message: 'INVALID_LOGIN' });
const unavailable = () => reply(503, { message: 'PRESENTER_UNAVAILABLE' });

Deno.serve(async request => {
  if (request.headers.get('origin') !== headers['Access-Control-Allow-Origin']) {
    return reply(403, { message: 'ORIGIN_NOT_ALLOWED' });
  }
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (request.method !== 'POST') return reply(405, { message: 'METHOD_NOT_ALLOWED' });
  if (!request.headers.get('content-type')?.startsWith('application/json')) {
    return reply(415, { message: 'INVALID_REQUEST' });
  }
  if (Number(request.headers.get('content-length')) > 2048) return failed();

  const body = await request.json().catch(() => null);
  if (typeof body?.name !== 'string' || body.name.trim().toLowerCase() !== 'jimmy' ||
      typeof body.password !== 'string' || !body.password || body.password.length > 200) return failed();

  const url = Deno.env.get('SUPABASE_URL');
  const publicKey = Deno.env.get('SUPABASE_ANON_KEY');
  if (!url || !publicKey || !presenter.email || !presenter.uid) return unavailable();
  try {
    const response = await fetch(url + '/auth/v1/token?grant_type=password', {
      method: 'POST',
      headers: { apikey: publicKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: presenter.email, password: body.password }),
      signal: AbortSignal.timeout(6000),
      redirect: 'error'
    });
    if (response.status === 429) return reply(429, { message: 'RATE_LIMITED' });
    if ([400, 401, 403, 422].includes(response.status)) return failed();
    if (!response.ok) return unavailable();
    const auth = await response.json();
    if (auth.user?.id !== presenter.uid || typeof auth.access_token !== 'string') return failed();
    return reply(200, {
      access_token: auth.access_token,
      expires_in: auth.expires_in
    });
  } catch {
    return unavailable();
  }
});
