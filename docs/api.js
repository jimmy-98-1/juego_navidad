const origin = 'https://mimzzbpzdfstqkzbglff.supabase.co';
const publishableKey = 'sb_publishable_58WBKV40pbtLt5J5obYFFA_nFMbcPt-';
const sessionKey = 'juego-navidad-presenter';
const presenterName = 'jimmy';
const presenterLogin = '/functions/v1/navidad-presenter-login';
const errorMessages = {
  ROOM_CLOSED: 'Esta sala está cerrada.',
  ROOM_NOT_FOUND: 'No se ha encontrado esa sala.',
  INVALID_NAME: 'Escribe un nombre de entre 2 y 24 caracteres.',
  INVALID_AVATAR: 'Escoge un avatar.',
  NAME_TAKEN: 'Ese nombre ya está en uso. Añade un apellido o un apodo.',
  NOT_JOINED: 'Introduce tu nombre y elige un avatar para entrar.',
  ADMIN_REQUIRED: 'Esta cuenta no tiene acceso de presentador.',
  PLAYERS_NOT_READY: 'Todos los participantes deben estar conectados y confirmar «Sí».',
  QUESTIONS_INCOMPLETE: 'Publica las 40 preguntas del concurso o carga una partida de prueba.',
  REHEARSAL_EMPTY: 'Guarda al menos una pregunta marcada como lista para jugar.',
  REHEARSAL_RETRY: 'La sala no se pudo reabrir en este intento. Vuelve a pulsar el botón.',
  QUESTIONS_LOCKED: 'El contenido de esta sala está bloqueado.',
  INVALID_QUESTION: 'Revisa la categoría, el enunciado, las cuatro opciones y la respuesta correcta.',
  INVALID_ACTION: 'Esa acción no está disponible en este momento.',
  ANSWER_CLOSED: 'Esta pregunta ya está cerrada.',
  ANSWER_LOCKED: 'Tu primera respuesta ya está guardada.',
  AVATAR_TAKEN: 'Alguien acaba de elegir ese avatar. Escoge otro.',
  ROOM_NOT_PUBLISHED: 'Esta sala todavía está en borrador.',
  ROOM_ARCHIVED: 'Recupera esta sala del archivo para editarla.',
  GAME_IN_PROGRESS: 'La partida está en curso. Puedes borrarla cuando termine.',
  INVALID_MEDIA: 'El archivo no pertenece a esta sala o su formato no es compatible.',
  INVALID_SETTINGS: 'Revisa los tiempos y el título de la partida.',
  INVALID_ANSWER: 'Elige una de las cuatro letras.'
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
  if (path === presenterLogin && [400, 401, 403].includes(response.status)) {
    throw failure('INVALID_LOGIN', 'Revisa el nombre y la contraseña.');
  }
  if (response.status === 401) throw failure('SESSION_EXPIRED', 'Vuelve a iniciar sesión.');
  if (body?.code === 'PGRST202') {
    throw failure('SUPABASE_SETUP', 'Falta activar esta función en Supabase.');
  }
  throw failure('BACKEND_ERROR', 'Supabase no pudo completar la operación.');
}

const rpc = (name, data, token) => request('/rest/v1/rpc/' + name, data, token);

async function compatibleRpc(name, data, previous, previousData, token) {
  try { return await rpc(name, data, token); }
  catch (error) {
    if (error.code !== 'SUPABASE_SETUP') throw error;
    return rpc(previous, previousData, token);
  }
}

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

const mediaTypes = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'image/avif': 'avif',
  'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'audio/ogg': 'ogg', 'audio/wav': 'wav', 'audio/x-wav': 'wav',
  'audio/webm': 'webm', 'audio/aac': 'aac'
};

function storagePath(path) {
  return path.split('/').map(encodeURIComponent).join('/');
}

function playerMediaLink(path) {
  if (!path) return null;
  const resolved = new URL(path.startsWith('/object/') ? '/storage/v1' + path : path, origin);
  if (resolved.origin !== origin || !resolved.pathname.startsWith('/storage/v1/object/sign/navidad-media/')) {
    throw failure('INVALID_MEDIA');
  }
  return resolved.href;
}

async function uploadMedia(code, file, kind) {
  if (!mediaTypes[file?.type] || !file.type.startsWith(kind + '/') || !file.size || file.size > 25 * 1024 * 1024) {
    throw failure('INVALID_MEDIA', 'Escoge un archivo compatible de hasta 25 MB.');
  }
  const token = presenterToken();
  const payload = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
  const path = payload.sub + '/' + roomCode(code) + '/' + crypto.randomUUID() + '.' + mediaTypes[file.type];
  const response = await fetch(origin + '/storage/v1/object/navidad-media/' + storagePath(path), {
    method: 'POST', headers: { apikey: publishableKey, Authorization: 'Bearer ' + token, 'Content-Type': file.type },
    body: file, signal: AbortSignal.timeout(90000)
  });
  if (response.status === 401) throw failure('SESSION_EXPIRED', 'Vuelve a iniciar sesión.');
  if (!response.ok) throw failure('INVALID_MEDIA', 'No se pudo subir el archivo. Comprueba el formato y el acceso a la sala.');
  return path;
}

export async function api(action, input = {}) {
  switch (action) {
    case 'lobby':
      return rpc('navidad_public_lobby');
    case 'avatars':
      return rpc('navidad_available_avatars', { room_code: roomCode(input.code) });
    case 'player':
    case 'join':
    case 'ready':
    case 'tie-answer':
    case 'answer': {
      const code = roomCode(input.code);
      const data = { room_code: code, player_key: playerToken(code) };
      if (action === 'join') {
        await rpc('navidad_join', { ...data, display_name: input.name, avatar_choice: input.avatar });
        return api('player', { code });
      }
      const live = { ...data, operation: action === 'player' ? 'state' : action.replace('-', '_'), ready_value: input.ready ?? null,
        answer_choice: input.choice ?? null, question_key: input.questionId ?? null };
      return action === 'player'
        ? compatibleRpc('navidad_live_player', live, 'navidad_player_state', data)
        : rpc('navidad_live_player', live);
    }
    case 'tv': {
      const data = { room_code: roomCode(input.code), screen_key: input.token };
      return compatibleRpc('navidad_live_tv', data, 'navidad_tv_state', data);
    }
    case 'tv/media': {
      const links = await request('/functions/v1/navidad-tv-media', { code: roomCode(input.code), token: input.token });
      return { image: playerMediaLink(links.image), audio: playerMediaLink(links.audio) };
    }
    case 'admin/login': {
      if (typeof input.name !== 'string' || input.name.trim().toLowerCase() !== presenterName || !input.password) {
        throw failure('INVALID_LOGIN', 'Revisa el nombre y la contraseña.');
      }
      const auth = await request(presenterLogin, {
        name: input.name.trim(), password: input.password
      });
      const games = await compatibleRpc('navidad_live_rooms', {}, 'navidad_admin_games', {}, auth.access_token);
      sessionStorage.setItem(sessionKey, JSON.stringify({
        token: auth.access_token, expires: Date.now() + auth.expires_in * 1000
      }));
      return games;
    }
    case 'admin/games':
      return compatibleRpc('navidad_live_rooms', {}, 'navidad_admin_games', {}, presenterToken());
    case 'admin/control':
      return rpc('navidad_game_control', {
        room_code: roomCode(input.code), operation: input.operation, question_data: input.question ?? null
      }, presenterToken());
    case 'admin/upload':
      return uploadMedia(input.code, input.file, input.kind);
    case 'admin/media-preview': {
      const path = '/storage/v1/object/sign/navidad-media/' + storagePath(input.path);
      const data = await request(path, { expiresIn: 120 }, presenterToken());
      return playerMediaLink(data.signedURL ?? data.signedUrl);
    }
    case 'admin/create':
      return rpc('navidad_create_game', {}, presenterToken());
    case 'admin/rehearsal':
      if (input.from) return rpc('navidad_publish_rehearsal_from', {
        room_code: roomCode(input.code), from_category: input.from.category, from_position: input.from.position
      }, presenterToken());
      return rpc('navidad_publish_rehearsal', { room_code: roomCode(input.code) }, presenterToken());
    case 'admin/reopen-rehearsal':
      return rpc('navidad_reopen_rehearsal', { room_code: roomCode(input.code), edit_settings: Boolean(input.edit) }, presenterToken());
    case 'admin/delete':
      return rpc('navidad_delete_game', { room_code: roomCode(input.code), screen_key: input.screenKey }, presenterToken());
    case 'admin/logout':
      sessionStorage.removeItem(sessionKey);
      return;
    default:
      throw new Error('Operación desconocida');
  }
}
