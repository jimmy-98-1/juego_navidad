const origin = 'https://mimzzbpzdfstqkzbglff.supabase.co';
const publishableKey = 'sb_publishable_58WBKV40pbtLt5J5obYFFA_nFMbcPt-';
const sessionKey = 'juego-navidad-presenter';
const presenterAlias = { name: 'jimmy', authId: 'jimmy-juego-navidad@example.com' };
const errorMessages = {
  ROOM_CLOSED: 'Esta sala está cerrada.',
  ROOM_NOT_FOUND: 'No se ha encontrado esa sala.',
  INVALID_NAME: 'Escribe un nombre de entre 2 y 24 caracteres.',
  INVALID_AVATAR: 'Escoge un avatar.',
  NAME_TAKEN: 'Ese nombre ya está en uso. Añade un apellido o un apodo.',
  NOT_JOINED: 'Introduce tu nombre y elige un avatar para entrar.',
  ADMIN_REQUIRED: 'Esta cuenta no tiene acceso de presentador.'
};

function failure(code, message) {
  return Object.assign(new Error(message ?? errorMessages[code]), { code });
}

async function request(path, data, accessToken) {
  const headers = { apikey: publishableKey, 'Content-Type': 'application/json' };
  if (accessToken) headers.Authorization = 'Bearer ' + accessToken;
  const response = await fetch(origin + path, {
    method: 'POST', headers, body: JSON.stringify(data ?? {}), signal: AbortSignal.timeout(8500)
  });
  const body = await response.json().catch(() => null);
  if (response.ok) return body;
  if (Object.hasOwn(errorMessages, body?.message)) throw failure(body.message);
  if (response.status === 429) throw failure('RATE_LIMITED', 'Espera un momento antes de volver a intentarlo.');
  if (path === '/auth/v1/token?grant_type=password' && [400, 401, 403].includes(response.status)) {
    throw failure('INVALID_LOGIN', 'Revisa el nombre y la contraseña.');
  }
  if (response.status === 401) throw failure('SESSION_EXPIRED', 'Vuelve a iniciar sesión.');
  if (body?.code === 'PGRST202') {
    throw failure('SUPABASE_SETUP', 'Falta activar esta función en Supabase.');
  }
  throw failure('BACKEND_ERROR', 'Supabase no pudo completar la operación.');
}

const rpc = (name, data, token) => request('/rest/v1/rpc/' + name, data, token);

function roomCode(code) {
  if (typeof code !== 'string' || !/^[A-Z0-9]{6}$/.test(code)) {
    throw failure('INVALID_ROOM', 'Escribe un código de sala de seis caracteres.');
  }
  return code;
}

function playerToken(code) {
  const key = 'juego-navidad-player-' + code;
  const existing = localStorage.getItem(key);
  if (/^[a-f0-9]{64}$/.test(existing ?? '')) return existing;
  const token = Array.from(crypto.getRandomValues(new Uint8Array(32)), byte =>
    byte.toString(16).padStart(2, '0')).join('');
  localStorage.setItem(key, token);
  return token;
}

function presenterToken() {
  const session = JSON.parse(sessionStorage.getItem(sessionKey) ?? 'null');
  if (!session?.token || session.expires <= Date.now()) {
    sessionStorage.removeItem(sessionKey);
    throw failure('SESSION_EXPIRED', 'Inicia sesión como presentador.');
  }
  return session.token;
}

export async function api(action, input = {}) {
  switch (action) {
    case 'lobby':
      return rpc('navidad_public_lobby');
    case 'player':
    case 'join': {
      const code = roomCode(input.code);
      const data = { room_code: code, player_key: playerToken(code) };
      return action === 'join'
        ? rpc('navidad_join', { ...data, display_name: input.name, avatar_choice: input.avatar })
        : rpc('navidad_player_state', data);
    }
    case 'tv':
      return rpc('navidad_tv_state', { room_code: roomCode(input.code), screen_key: input.token });
    case 'admin/login': {
      if (typeof input.name !== 'string' || input.name.trim().toLowerCase() !== presenterAlias.name || !input.password) {
        throw failure('INVALID_LOGIN', 'Revisa el nombre y la contraseña.');
      }
      const auth = await request('/auth/v1/token?grant_type=password', {
        email: presenterAlias.authId, password: input.password
      });
      const games = await rpc('navidad_admin_games', {}, auth.access_token);
      sessionStorage.setItem(sessionKey, JSON.stringify({
        token: auth.access_token, expires: Date.now() + auth.expires_in * 1000
      }));
      return games;
    }
    case 'admin/games':
      return rpc('navidad_admin_games', {}, presenterToken());
    case 'admin/create':
      return rpc('navidad_create_game', {}, presenterToken());
    case 'admin/logout':
      sessionStorage.removeItem(sessionKey);
      return;
    default:
      throw new Error('Operación desconocida');
  }
}
