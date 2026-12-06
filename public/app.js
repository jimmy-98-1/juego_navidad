import { roomQr } from './qr.js';

const root = document.querySelector('#app');
const params = new URLSearchParams(location.search);
const avatars = {
  reno: ['🦌', 'Reno'], estrella: ['⭐', 'Estrella'], regalo: ['🎁', 'Regalo'],
  nieve: ['⛄', 'Muñeco de nieve'], arbol: ['🎄', 'Árbol'], campana: ['🔔', 'Campana']
};
let stopWatching = () => {};
let presenterPasswordRequired = false;

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, val] of Object.entries(attrs)) {
    if (key === 'class') node.className = val;
    else node.setAttribute(key, val);
  }
  node.append(...children);
  return node;
}

function p(text, attrs = {}) {
  return el('p', attrs, text);
}

function link(text, href, className = '') {
  return el('a', { href, class: className }, text);
}

function show(content) {
  stopWatching();
  root.replaceChildren(content);
}

function panel(title, ...children) {
  return el('section', { class: 'panel' }, el('h1', {}, title), ...children);
}

function notification() {
  return p('', { class: 'notice', role: 'status' });
}

async function api(path, body) {
  const res = await fetch('/api/' + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(8500)
  });
  const result = await res.json();
  if (!res.ok) throw Object.assign(new Error(result.message), { code: result.code });
  return result;
}

function explain(error) {
  return error.code ? error.message : 'Se ha perdido la conexión. Comprueba tu red.';
}

function watch(read, update, error, delay) {
  let active = true;
  let timer;
  let failures = 0;
  function schedule() {
    const interval = Math.min(delay * 2 ** failures, 15000);
    // Spread periodic requests out after a group joins at the same time.
    timer = setTimeout(poll, interval + Math.random() * 500);
  }
  stopWatching = () => {
    active = false;
    clearTimeout(timer);
  };
  async function poll() {
    try {
      const data = await read();
      failures = 0;
      if (active) update(data);
    } catch (issue) {
      failures = Math.min(3, failures + 1);
      if (active) error(issue);
    }
    if (active) schedule();
  }
  schedule();
}

function emoji(avatar) {
  const [icon, label] = avatars[avatar] ?? ['✦', 'Avatar'];
  return el('span', { class: 'avatar', role: 'img', 'aria-label': label }, icon);
}

function field(label, attrs) {
  const input = el('input', attrs);
  return { input, label: el('label', { class: 'field' }, label, input) };
}

function roomPicker() {
  const code = field('Código de sala', {
    id: 'code', name: 'sala', required: '', maxlength: '6', minlength: '6',
    autocapitalize: 'characters', autocomplete: 'off', spellcheck: 'false',
    pattern: '[A-Za-z0-9]{6}', placeholder: 'ABC123'
  });
  const form = el('form', { action: '/jugar', method: 'get' },
    code.label, el('button', { class: 'primary' }, 'Continuar'));
  const status = notification();
  status.textContent = 'Buscando una sala abierta…';
  const card = el('div', { class: 'lobby-card', hidden: '' });
  let activeCode = null;
  const read = () => api('lobby');
  function update(room) {
    const next = room.code ?? null;
    status.textContent = next ? '' : 'El QR aparecerá aquí cuando el presentador abra una sala.';
    if (activeCode === next) return;
    activeCode = next;
    card.hidden = !next;
    card.replaceChildren(...(next ? [joinCard(next),
      el('div', { class: 'room-code' }, p('Código de sala'), el('strong', {}, next)),
      link('Entrar desde este dispositivo', '/jugar?sala=' + encodeURIComponent(next), 'button primary')] : []));
  }
  const onError = error => {
    status.textContent = error.code === 'ADMIN_REQUIRED' || error.code === 'SESSION_EXPIRED'
      ? 'El QR no está disponible en esta sesión. Puedes introducir un código de sala.'
      : explain(error);
  };
  show(panel('Únete al concurso', el('div', { class: 'join-options' }, card,
    el('div', {}, p('También puedes entrar con el código de sala.'), form)), status,
    link('Panel del presentador', '/admin')));
  read().then(update, onError);
  watch(read, update, onError, 4000);
}

function joined(code, player) {
  const status = notification();
  show(panel('Estás dentro', el('div', { class: 'identity' }, emoji(player.avatar), el('strong', {}, player.name)),
    p('Esperando al presentador.'), status));
  watch(() => api('player', { code }), () => { status.textContent = ''; },
    error => { status.textContent = explain(error); }, 5000);
}

function joinForm(code) {
  const name = field('Tu nombre', {
    name: 'alias', required: '', minlength: '2', maxlength: '24', autocomplete: 'nickname'
  });
  const options = Object.entries(avatars).map(([key, [, label]]) =>
    el('label', { class: 'avatar-option' },
      el('input', { type: 'radio', name: 'avatar', value: key, required: '' }),
      el('span', { class: 'avatar-choice' }, emoji(key), el('span', {}, label))));
  const status = notification();
  const submit = el('button', { class: 'primary' }, 'Entrar en la sala');
  const form = el('form', {}, name.label,
    el('fieldset', {}, el('legend', {}, 'Escoge tu avatar'), el('div', { class: 'avatars' }, ...options)),
    submit, status);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    submit.disabled = true;
    const data = new FormData(form);
    try { joined(code, await api('join', { code, name: data.get('alias'), avatar: data.get('avatar') })); }
    catch (error) { status.textContent = explain(error); }
    finally { submit.disabled = false; }
  });
  show(panel('Únete al concurso', p('Sala ' + code, { class: 'code-label' }), form, link('Cambiar código', '/jugar')));
}

async function playerScreen() {
  const code = params.get('sala')?.trim().toUpperCase();
  if (!code) return roomPicker();
  try { joined(code, await api('player', { code })); }
  catch (error) {
    if (error.code === 'NOT_JOINED') return joinForm(code);
    show(panel('Acceso a la sala', p(explain(error)), link('Volver a intentarlo', '/jugar')));
  }
}

function tvUrl(room) {
  return '/tv?sala=' + encodeURIComponent(room.code) + '#' + encodeURIComponent(room.screenKey);
}

function roster(players) {
  return players.map(player => el('li', {},
    emoji(player.avatar), el('span', { class: 'player-name' }, player.name),
    typeof player.online === 'boolean' ? el('span', {
      class: 'presence' + (player.online ? ' online' : '')
    }, player.online ? 'Conectado' : 'Desconectado') : ''));
}

function joinCard(code) {
  const url = new URL('/jugar', location.origin);
  url.searchParams.set('sala', code);
  const grid = roomQr(url.href);
  const address = el('div', {}, p(grid ? 'Escanea el QR con la cámara del móvil.' : 'Abre esta dirección en tu móvil.'),
    link(location.host + '/jugar', url.href, 'address'));
  if (!grid) return address;
  const quietZone = 4;
  const scale = 8;
  const size = (grid.length + quietZone * 2) * scale;
  const qr = el('canvas', { class: 'join-qr', width: size, height: size,
    role: 'img', 'aria-label': 'Código QR para entrar en la sala ' + code });
  const context = qr.getContext('2d');
  if (!context) return address;
  context.fillStyle = '#fff';
  context.fillRect(0, 0, size, size);
  context.fillStyle = '#000';
  grid.forEach((row, y) => row.forEach((dark, x) => {
    if (dark) context.fillRect((x + quietZone) * scale, (y + quietZone) * scale, scale, scale);
  }));
  return el('div', { class: 'join-card' }, qr, address);
}

async function tvScreen() {
  const code = params.get('sala')?.trim().toUpperCase();
  const token = location.hash.slice(1);
  if (!code || !token) {
    show(panel('Pantalla de TV', p('Abre esta pantalla desde la sala en el panel del presentador.'), link('Ir al panel', '/admin')));
    return;
  }
  const message = notification();
  const count = p('', { class: 'count', 'aria-live': 'polite' });
  const list = el('ul', { class: 'roster' });
  const read = () => api('tv', { code, token });
  let previousRoster;
  function update(room) {
    if (message.textContent) message.textContent = '';
    const snapshot = JSON.stringify(room.players);
    if (snapshot === previousRoster) return;
    previousRoster = snapshot;
    const size = room.players.length;
    const summary = size === 1 ? '1 participante conectado' : size + ' participantes conectados';
    if (count.textContent !== summary) count.textContent = summary;
    list.replaceChildren(...roster(room.players));
  }
  show(el('section', { class: 'panel tv' }, el('h1', {}, 'Bienvenido al Gran Concurso de Navidad'),
    el('div', { class: 'tv-access' },
      joinCard(code),
      el('div', { class: 'room-code' }, p('Código de sala'), el('strong', {}, code))),
    count, list, message));
  try { update(await read()); }
  catch (error) { message.textContent = explain(error); }
  watch(read, update, error => { message.textContent = explain(error); }, 2500);
}

function adminLogin(message = '') {
  const name = field('Nombre del presentador', {
    autocomplete: 'nickname', required: '', minlength: '2', maxlength: '24', placeholder: 'Tu nombre'
  });
  const status = notification();
  const password = presenterPasswordRequired ? field('Contraseña del presentador', {
    type: 'password', autocomplete: 'current-password', required: '', maxlength: '200'
  }) : null;
  status.textContent = message;
  const submit = el('button', { class: 'primary' }, 'Entrar al panel');
  const form = el('form', {}, name.label, ...(password ? [password.label] : []), submit, status);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    submit.disabled = true;
    try {
      const presenter = name.input.value.trim();
      const games = await api('admin/login', { name: presenter, password: password?.input.value });
      sessionStorage.setItem('navidad-presenter-name', presenter);
      adminDashboard(games, presenter);
    }
    catch (error) { status.textContent = explain(error); }
    finally {
      submit.disabled = false;
    }
  });
  show(panel('Panel del presentador', form));
}

function adminDashboard(games, presenter) {
  const rooms = el('div', { class: 'rooms' });
  const status = notification();
  const create = el('button', { class: 'primary', type: 'button' }, 'Crear sala');
  const logout = el('button', { class: 'secondary', type: 'button' }, presenterPasswordRequired ? 'Cerrar sesión' : 'Cambiar nombre');
  let previous;
  function update(next) {
    const snapshot = JSON.stringify(next);
    if (snapshot === previous) return;
    previous = snapshot;
    rooms.replaceChildren(...(next.length ? next.map(room =>
      el('article', { class: 'room' },
        el('h2', {}, 'Sala ' + room.code),
        el('div', { class: 'actions' }, link('Abrir pantalla TV', tvUrl(room), 'button secondary'),
          link('Enlace para jugadores', '/jugar?sala=' + room.code)),
        room.players.length ? el('ul', { class: 'roster' }, ...roster(room.players)) : p('Aún no hay participantes.')
      )) : [p('Todavía no hay salas.')]));
  }
  function onError(error) {
    if (error.code === 'SESSION_EXPIRED' || error.code === 'ADMIN_REQUIRED') return adminLogin(explain(error));
    status.textContent = explain(error);
  }
  create.addEventListener('click', async () => {
    create.disabled = true;
    try {
      await api('admin/create', { name: presenter });
      update(await api('admin/games', {}));
      status.textContent = 'Sala creada.';
    } catch (error) { onError(error); }
    finally { create.disabled = false; }
  });
  logout.addEventListener('click', async () => {
    try {
      if (presenterPasswordRequired) await api('admin/logout', {});
      sessionStorage.removeItem('navidad-presenter-name');
      adminLogin();
    } catch (error) {
      onError(error);
    }
  });
  show(panel('Panel del presentador', p('Presentador · ' + presenter),
    el('div', { class: 'actions' }, create, logout), status, rooms));
  update(games);
  watch(() => api('admin/games', {}), update, onError, 4000);
}

async function start() {
  const route = location.pathname;
  if (route === '/' || route === '/jugar') return playerScreen();
  const { configured, presenterPasswordRequired: passwordRequired } = await api('status');
  presenterPasswordRequired = Boolean(passwordRequired);
  if (!configured) {
    show(panel('Conexión pendiente', p('El concurso estará disponible cuando se conecte el proyecto de Supabase.'), link('Volver al inicio', '/')));
    return;
  }
  if (route === '/tv') return tvScreen();
  const presenter = sessionStorage.getItem('navidad-presenter-name');
  if (!presenter) return adminLogin();
  try { adminDashboard(await api('admin/games', {}), presenter); }
  catch (error) {
    adminLogin(error.code === 'SESSION_EXPIRED' ? '' : explain(error));
  }
}

start().catch(error => show(panel('No se pudo abrir el concurso', p(explain(error)))));
