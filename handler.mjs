const screens = new Set(['/', '/tv', '/jugar', '/admin']);
const messages = {
  ROOM_CLOSED: 'Esta sala está cerrada.',
  ROOM_NOT_FOUND: 'No se ha encontrado esa sala.',
  INVALID_NAME: 'Escribe un nombre de entre 2 y 24 caracteres.',
  INVALID_AVATAR: 'Escoge un avatar.',
  NAME_TAKEN: 'Ese nombre ya está en uso. Añade un apellido o un apodo.',
  NOT_JOINED: 'Introduce tu nombre y elige un avatar para entrar.',
  ADMIN_REQUIRED: 'Esta cuenta no tiene acceso de presentador.',
  PRESENTER_SETUP: 'Falta activar el panel en Supabase.'
};

class RequestError extends Error {
  constructor(status, code, message) {
    super(message ?? messages[code] ?? 'No se ha podido completar la solicitud.');
    this.status = status;
    this.code = code;
  }
}

async function readJson(req) {
  if (req.headers.get('content-type')?.split(';')[0] !== 'application/json' ||
      req.headers.get('sec-fetch-site') === 'cross-site') {
    throw new RequestError(415, 'INVALID_REQUEST');
  }
  const chunks = [];
  let size = 0;
  const reader = req.body?.getReader();
  if (!reader) throw new RequestError(400, 'INVALID_REQUEST');
  while (true) {
    const { done, value: chunk } = await reader.read();
    if (done) break;
    size += chunk.length;
    if (size > 8192) {
      await reader.cancel().catch(() => {});
      throw new RequestError(413, 'REQUEST_TOO_LARGE');
    }
    chunks.push(chunk);
  }
  let payload;
  try {
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.length;
    }
    payload = JSON.parse(new TextDecoder().decode(bytes));
  }
  catch { throw new RequestError(400, 'INVALID_REQUEST'); }
  if (!payload || Array.isArray(payload) || typeof payload !== 'object') {
    throw new RequestError(400, 'INVALID_REQUEST');
  }
  return payload;
}

function roomCode(value) {
  if (typeof value !== 'string' || !/^[A-Z0-9]{6}$/.test(value)) {
    throw new RequestError(400, 'INVALID_ROOM', 'Escribe un código de sala de seis caracteres.');
  }
  return value;
}

function readCookie(req, name) {
  const part = req.headers.get('cookie')?.split(';').map(value => value.trim())
    .find(value => value.startsWith(name + '='));
  return part?.slice(name.length + 1);
}

function setCookie(headers, name, value, maxAge, secure) {
  headers.set('Set-Cookie',
    `${name}=${value}; Path=/api; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure ? '; Secure' : ''}`);
}

function loadConfig(env) {
  const url = env.SUPABASE_URL?.trim();
  const key = env.SUPABASE_PUBLISHABLE_KEY?.trim();
  if (!url && !key) return null;
  if (!url || !key?.startsWith('sb_publishable_')) {
    throw new Error('Configura SUPABASE_URL y una clave pública sb_publishable_.');
  }
  const parsed = new URL(url);
  const isLoopback = ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname);
  if ((parsed.protocol !== 'https:' && !(isLoopback && parsed.protocol === 'http:')) ||
      parsed.pathname !== '/' || parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error('SUPABASE_URL debe ser el origen HTTPS del proyecto o la URL local de Supabase.');
  }
  return { origin: parsed.origin, key };
}

export function createHandler(env, assets, fetchBackend = fetch, siteIdentity = () => null) {
  const config = loadConfig(env);
  const secure = env.SECURE_COOKIES === 'true';
  const hosted = env.PRESENTER_AUTH_MODE === 'supabase';
  const adminCookie = 'navidad_admin';
  const playerCookie = 'navidad_player';

  async function backend(path, { data, jwt } = {}) {
    if (!config) throw new RequestError(503, 'SETUP_REQUIRED', 'El concurso está pendiente de conectar a Supabase.');
    const headers = { apikey: config.key, 'Content-Type': 'application/json' };
    if (jwt) headers.Authorization = 'Bearer ' + jwt;
    let response;
    try {
      response = await fetchBackend(config.origin + path, {
        method: 'POST', headers, body: JSON.stringify(data ?? {}),
        redirect: 'error', signal: AbortSignal.timeout(6000)
      });
    } catch {
      throw new RequestError(502, 'BACKEND_UNAVAILABLE', 'No se ha podido conectar con Supabase.');
    }
    const result = await response.json().catch(() => null);
    if (response.ok && result !== null) return result;
    if (path.startsWith('/auth/') && [400, 401, 403].includes(response.status)) {
      throw new RequestError(401, 'INVALID_LOGIN', 'La contraseña del presentador no coincide.');
    }
    if (response.status === 401) {
      throw new RequestError(401, 'SESSION_EXPIRED', 'Vuelve a iniciar sesión.');
    }
    const code = result?.message;
    if (Object.hasOwn(messages, code)) {
      const statuses = { ADMIN_REQUIRED: 403, PRESENTER_SETUP: 503, ROOM_NOT_FOUND: 404, ROOM_CLOSED: 409, NAME_TAKEN: 409, NOT_JOINED: 404 };
      throw new RequestError(statuses[code] ?? 400, code);
    }
    if (result?.code === 'PGRST202' && path.endsWith('/navidad_site_presenter')) throw new RequestError(503, 'PRESENTER_SETUP');
    if (response.status === 429) throw new RequestError(429, 'RATE_LIMITED', 'Espera un momento antes de volver a intentarlo.');
    throw new RequestError(502, 'BACKEND_ERROR', 'Supabase no pudo completar la operación. Revisa la configuración y las migraciones.');
  }

  function rpc(name, data = {}, jwt) {
    return backend('/rest/v1/rpc/' + name, { data, jwt });
  }

  function presenterRequest(req, operation, displayName = null) {
    const identity = siteIdentity(req);
    if (!identity || (env.PRESENTER_SITE_USER_ID && env.PRESENTER_SITE_USER_ID !== identity && operation !== 'lobby')) {
      throw new RequestError(403, 'ADMIN_REQUIRED');
    }
    if (!env.PRESENTER_APP_KEY) throw new RequestError(503, 'PRESENTER_SETUP');
    return rpc('navidad_site_presenter', {
      app_key: env.PRESENTER_APP_KEY, site_user: identity, operation, display_name: displayName
    });
  }

  return async req => {
    const headers = new Headers({
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'self'"
    });
    const send = (status, data, type = 'application/json; charset=utf-8') => {
      headers.set('Content-Type', type);
      return new Response(type.startsWith('application/json') ? JSON.stringify(data) : data, { status, headers });
    };
    try {
      const path = new URL(req.url).pathname;
      const asset = assets[screens.has(path) ? '/index.html' : path];
      if (req.method === 'GET' && Array.isArray(asset)) return send(200, asset[0], asset[1]);
      if (req.method === 'GET' && path === '/api/status') {
        return send(200, { configured: Boolean(config), ...(hosted && { presenterPasswordRequired: true }) });
      }
      if (req.method === 'GET' && path === '/api/lobby') {
        return send(200, await (hosted ? rpc('navidad_public_lobby') : presenterRequest(req, 'lobby')));
      }
      if (req.method !== 'POST' || !path.startsWith('/api/')) throw new RequestError(404, 'NOT_FOUND');
      const input = await readJson(req);
      const savedPlayer = readCookie(req, playerCookie);
      const player = /^[a-f0-9]{64}$/.test(savedPlayer ?? '') ? savedPlayer : null;
      if (path === '/api/admin/login') {
        const name = presenterName(input.name);
        if (hosted) {
          if (!env.PRESENTER_EMAIL) throw new RequestError(503, 'PRESENTER_SETUP');
          if (typeof input.password !== 'string' || !input.password || input.password.length > 200) {
            throw new RequestError(400, 'INVALID_LOGIN', 'Escribe la contraseña del presentador.');
          }
          const session = await backend('/auth/v1/token?grant_type=password', {
            data: { email: env.PRESENTER_EMAIL, password: input.password }
          });
          const games = await rpc('navidad_admin_games', {}, session.access_token);
          setCookie(headers, adminCookie, session.access_token, Math.min(3600, Number(session.expires_in) || 3600), secure);
          return send(200, games);
        }
        return send(200, await presenterRequest(req, 'list', name));
      }
      if (path === '/api/admin/logout' && hosted) {
        setCookie(headers, adminCookie, '', 0, secure);
        return send(200, { ok: true });
      }
      if (path === '/api/admin/games' || path === '/api/admin/create') {
        const create = path.endsWith('/create');
        if (hosted) {
          const jwt = readCookie(req, adminCookie);
          if (!jwt) throw new RequestError(401, 'SESSION_EXPIRED', 'Inicia sesión como presentador.');
          return send(200, await rpc(create ? 'navidad_create_game' : 'navidad_admin_games', {}, jwt));
        }
        return send(200, await presenterRequest(req, create ? 'create' : 'list', create ? presenterName(input.name) : null));
      }
      if (path === '/api/tv') {
        const token = typeof input.token === 'string' && /^[a-f0-9]{64}$/.test(input.token) ? input.token : '';
        return send(200, await rpc('navidad_tv_state', { room_code: roomCode(input.code), screen_key: token }));
      }
      if (path === '/api/join') {
        if (!player) throw new RequestError(409, 'PLAYER_COOKIE_REQUIRED', 'Permite las cookies de esta página y vuelve a entrar.');
        const data = await rpc('navidad_join', {
          room_code: roomCode(input.code), player_key: player,
          display_name: typeof input.name === 'string' ? input.name : '',
          avatar_choice: typeof input.avatar === 'string' ? input.avatar : ''
        });
        return send(200, data);
      }
      if (path === '/api/player') {
        const code = roomCode(input.code);
        let token = player;
        if (!token) {
          // Establish identity before the first write, including when a join response is lost.
          token = Array.from(crypto.getRandomValues(new Uint8Array(32)), byte => byte.toString(16).padStart(2, '0')).join('');
          setCookie(headers, playerCookie, token, 60 * 60 * 24 * 30, secure);
        }
        return send(200, await rpc('navidad_player_state', { room_code: code, player_key: token }));
      }
      throw new RequestError(404, 'NOT_FOUND');
    } catch (error) {
      if (error instanceof RequestError) return send(error.status, { code: error.code, message: error.message });
      console.error('Error interno procesando una solicitud:', error.name);
      return send(500, { code: 'INTERNAL_ERROR', message: 'Ha ocurrido un error interno.' });
    }
  };
}

function presenterName(value) {
  const name = typeof value === 'string' ? value.trim() : '';
  if ([...name].length < 2 || [...name].length > 24) throw new RequestError(400, 'INVALID_NAME');
  return name;
}
