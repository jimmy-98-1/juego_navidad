import { roomQr } from './qr.js';
import { api } from './api.js?v=presentador2';

const root = document.querySelector('#app');
const params = new URLSearchParams(location.search);
const base = new URL('./', location.href).href;
const letters = ['A', 'B', 'C', 'D'];
const categories = ['Cultura general', '¿Cuánto conoces a tu familia?', 'Memoria visual y fotos familiares', 'Música ecuatoriana'];
const phaseLabels = { lobby: 'Sala de espera', countdown: 'Cuenta atrás', question_open: 'Pregunta abierta',
  reveal: 'Resultado', ranking: 'Clasificación', category_podium: 'Podio de categoría',
  final_podium: 'Clasificación final', paused: 'Partida en pausa', tie_pending: 'Desempate pendiente' };
const avatars = {
  reno: ['🦌', 'Reno'], estrella: ['⭐', 'Estrella'], regalo: ['🎁', 'Regalo'],
  nieve: ['⛄', 'Muñeco de nieve'], arbol: ['🎄', 'Árbol'], campana: ['🔔', 'Campana']
};
let stopWatching = () => {};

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

function button(text, onClick, className = 'primary') {
  const control = el('button', { type: 'button', class: className }, text);
  control.addEventListener('click', onClick);
  return control;
}

function liveClock(node, onTick = () => {}) {
  let deadline = 0;
  const update = () => {
    const seconds = Math.max(0, Math.ceil((deadline - performance.now()) / 1000));
    const text = seconds ? String(seconds) : '';
    if (node.textContent !== text) {
      node.textContent = text;
      onTick(seconds);
    }
    return seconds;
  };
  const timer = setInterval(update, 100);
  return {
    set(milliseconds) { deadline = milliseconds > 0 ? performance.now() + milliseconds : 0; update(); },
    stop() { clearInterval(timer); }
  };
}

function liveWatch(read, update, error, delay, clock) {
  watch(read, update, error, delay);
  const stop = stopWatching;
  stopWatching = () => { stop(); clock.stop(); };
}

function panel(title, ...children) {
  return el('section', { class: 'panel' }, el('h1', {}, title), ...children);
}

function notification() {
  return p('', { class: 'notice', role: 'status' });
}

function page(query = {}, hash = '') {
  const url = new URL(base);
  url.search = new URLSearchParams(query);
  url.hash = hash;
  return url.href;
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
  const form = el('form', { action: page(), method: 'get' },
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
      link('Entrar desde este dispositivo', page({ sala: next }), 'button primary')] : []));
  }
  const onError = error => {
    status.textContent = error.code === 'ADMIN_REQUIRED' || error.code === 'SESSION_EXPIRED'
      ? 'El QR no está disponible en esta sesión. Puedes introducir un código de sala.'
      : explain(error);
  };
  show(panel('Únete al concurso', el('div', { class: 'join-options' }, card,
    el('div', {}, p('También puedes entrar con el código de sala.'), form)), status,
    link('Panel del presentador', page({ vista: 'admin' }))));
  read().then(update, onError);
  watch(read, update, onError, 4000);
}

function joined(code, player) {
  const status = notification();
  const body = el('div');
  const clockLabel = p('', { class: 'live-clock' });
  let snapshot;
  let pending = false;
  let version = 0;
  let answerButtons = [];
  const clock = liveClock(clockLabel, seconds => {
    if (seconds === 0) answerButtons.forEach(control => { control.disabled = true; });
  });
  const read = async () => ({ version, state: await api('player', { code }) });
  async function send(action, data) {
    if (pending) return;
    pending = true;
    version++;
    try { update(await api(action, { code, ...data })); }
    catch (error) { status.textContent = explain(error); }
    finally { pending = false; }
  }
  function update(state) {
    status.textContent = '';
    const key = JSON.stringify([state.phase, state.ready, state.questionId, state.selected]);
    if (snapshot !== key) {
      snapshot = key;
      answerButtons = [];
      body.replaceChildren();
      if (state.phase === 'lobby') {
        if (typeof state.ready !== 'boolean') {
          body.append(p('Estás dentro. Esperando al presentador.'));
        } else {
          const yes = button('Sí', () => send('ready', { ready: true }), 'ready-choice yes');
          const no = button('No', () => send('ready', { ready: false }), 'ready-choice no');
          yes.setAttribute('aria-pressed', String(state.ready));
          no.setAttribute('aria-pressed', String(!state.ready));
          body.append(el('h2', {}, '¿Estás listo?'), el('div', { class: 'ready-options' }, yes, no),
            p(state.ready ? 'Ya estás listo. Esperando al presentador.' : 'Pulsa Sí cuando estés listo.'));
        }
      } else {
        if (state.phase === 'countdown' || state.phase === 'question_open') {
          answerButtons = letters.map(letter => {
            const control = button(letter, () => send('answer', { choice: letter, questionId: state.questionId }),
              'answer answer-' + letter.toLowerCase());
            control.setAttribute('aria-label', 'Respuesta ' + letter);
            control.setAttribute('aria-pressed', String(state.selected === letter));
            control.disabled = state.phase !== 'question_open' || state.remainingMs <= 0;
            return control;
          });
          body.append(el('div', { class: 'answer-grid' }, ...answerButtons));
          if (state.selected) body.append(p('Has elegido ' + state.selected + '. Puedes cambiarla mientras quede tiempo.'));
        } else {
          body.append(p(phaseLabels[state.phase] ?? 'Esperando al presentador.'));
        }
      }
    }
    clock.set(state.remainingMs);
  }
  show(panel('Tu partida', el('div', { class: 'identity' }, emoji(player.avatar), el('strong', {}, player.name)),
    clockLabel, body, status));
  update(player);
  liveWatch(read, response => {
    if (!pending && version === response.version) update(response.state);
  }, error => { status.textContent = explain(error); }, 900, clock);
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
  show(panel('Únete al concurso', p('Sala ' + code, { class: 'code-label' }), form, link('Cambiar código', page())));
}

async function playerScreen() {
  const code = params.get('sala')?.trim().toUpperCase();
  if (!code) return roomPicker();
  try { joined(code, await api('player', { code })); }
  catch (error) {
    if (error.code === 'NOT_JOINED') return joinForm(code);
    show(panel('Acceso a la sala', p(explain(error)), link('Volver a intentarlo', page())));
  }
}

function tvUrl(room) {
  return page({ vista: 'tv', sala: room.code }, room.screenKey);
}

function roster(players) {
  return players.map(player => el('li', {},
    emoji(player.avatar), el('span', { class: 'player-name' }, player.name),
    typeof player.online === 'boolean' ? el('span', {
      class: 'presence' + (player.online ? ' online' : '')
    }, !player.online ? 'Desconectado' : (typeof player.ready === 'boolean' ? player.ready ? 'Listo' : 'Pendiente' : 'Conectado')) : ''));
}

function joinCard(code) {
  const url = new URL(page({ sala: code }));
  const grid = roomQr(url.href);
  const address = el('div', {}, p(grid ? 'Escanea el QR con la cámara del móvil.' : 'Abre esta dirección en tu móvil.'),
    link('Abrir el acceso de jugadores', url.href, 'address'));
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
    show(panel('Pantalla de TV', p('Abre esta pantalla desde la sala en el panel del presentador.'), link('Ir al panel', page({ vista: 'admin' }))));
    return;
  }
  const message = notification();
  const body = el('div');
  const clockLabel = p('', { class: 'live-clock' });
  const read = () => api('tv', { code, token });
  let previous;
  let audio;
  let state;
  const clock = liveClock(clockLabel, seconds => {
    if (!audio || !state?.audioOn || state.phase !== 'countdown' || !seconds) return;
    const tone = audio.createOscillator();
    const gain = audio.createGain();
    gain.gain.value = 0.06;
    tone.frequency.value = seconds === 1 ? 740 : 440;
    tone.connect(gain).connect(audio.destination);
    tone.start();
    tone.stop(audio.currentTime + 0.15);
  });
  const enableAudio = button('Activar sonido en esta TV', async () => {
    try {
      audio ??= new AudioContext();
      await audio.resume();
      enableAudio.hidden = true;
    } catch { message.textContent = 'El navegador no ha permitido activar el sonido.'; }
  }, 'secondary');
  function update(room) {
    state = room;
    clock.set(room.remainingMs);
    if (message.textContent) message.textContent = '';
    const snapshot = JSON.stringify([room.phase, room.questionId, room.question, room.votes, room.ranking, room.players]);
    if (snapshot === previous) return;
    previous = snapshot;
    if (room.phase === 'lobby') {
      const online = room.players.filter(player => player.online !== false).length;
      body.replaceChildren(el('div', { class: 'tv-access' }, joinCard(code),
        el('div', { class: 'room-code' }, p('Código de sala'), el('strong', {}, code))),
        p(online === 1 ? '1 participante conectado' : online + ' participantes conectados', { class: 'count' }),
        el('ul', { class: 'roster' }, ...roster(room.players)));
    } else {
      body.replaceChildren(gameDisplay(room));
    }
  }
  show(el('section', { class: 'panel tv' }, el('h1', {}, 'Bienvenido al Gran Concurso de Navidad'),
    clockLabel, body, enableAudio, message));
  try { update(await read()); }
  catch (error) { message.textContent = explain(error); }
  liveWatch(read, update, error => { message.textContent = explain(error); }, 1000, clock);
}

function gameDisplay(room) {
  const content = el('div', { class: 'game-display' });
  const question = room.question;
  if (question) {
    content.append(p(question.category + ' · Pregunta ' + question.position + ' · ' + question.points + ' puntos'),
      el('h2', { class: 'question-title' }, question.prompt));
    const total = Object.values(room.votes ?? {}).reduce((sum, count) => sum + count, 0);
    content.append(el('div', { class: 'answer-grid tv-answers' }, ...letters.map((letter, index) => {
      const percent = total ? Math.round((room.votes?.[letter] ?? 0) * 100 / total) : 0;
      const cell = el('div', { class: 'answer answer-' + letter.toLowerCase() },
        el('strong', {}, letter + ' · ' + question.options[index]));
      if (room.phase === 'reveal') {
        cell.append(el('progress', { max: '100', value: String(percent), 'aria-label': 'Votos de la opción ' + letter }),
          el('span', {}, (question.correct === letter ? 'Correcta · ' : '') + percent + ' %'));
      }
      return cell;
    })));
    return content;
  }
  content.append(el('h2', {}, phaseLabels[room.phase] ?? 'Esperando partida'));
  if (room.ranking) {
    const podium = ['category_podium', 'final_podium'].includes(room.phase);
    content.append(el('ol', { class: 'ranking-list' }, ...room.ranking.map(player =>
      el('li', { class: podium && player.place <= 3 ? 'podium-place' : '' },
        el('strong', {}, String(player.place) + '.º'), emoji(player.avatar),
        el('span', {}, player.name), el('strong', {}, player.points + ' puntos')))));
  }
  if (room.phase === 'tie_pending') content.append(p('Hay puntuaciones empatadas. La partida está detenida.'));
  return content;
}

function allReady(room) {
  return room.players.length > 0 && room.players.every(player => player.ready && player.online);
}

function readySummary(room) {
  const count = room.players.filter(player => player.ready && player.online).length;
  return count + ' de ' + room.players.length + ' listos';
}

function adminLogin(message = '') {
  const name = field('Nombre del presentador', {
    name: 'username', autocomplete: 'username', required: '', minlength: '2', maxlength: '24', placeholder: 'Jimmy'
  });
  const status = notification();
  const password = field('Contraseña del presentador', {
    type: 'password', autocomplete: 'current-password', required: '', maxlength: '200'
  });
  status.textContent = message;
  const submit = el('button', { class: 'primary' }, 'Entrar al panel');
  const form = el('form', { method: 'post' }, name.label, password.label, submit, status);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    submit.disabled = true;
    try {
      const presenter = name.input.value.trim();
      const games = await api('admin/login', { name: presenter, password: password.input.value });
      sessionStorage.setItem('navidad-presenter-name', presenter);
      enterAdmin(games, presenter);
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
  const logout = el('button', { class: 'secondary', type: 'button' }, 'Cerrar sesión');
  let previous;
  function roomCard(room) {
    const controls = page({ vista: 'control', sala: room.code });
    const actions = [
      link('Abrir pantalla TV', tvUrl(room), 'button secondary'),
      link('Enlace para jugadores', page({ sala: room.code })),
      link('Control de partida', controls, 'button secondary')
    ];
    if (room.phase === 'lobby') {
      const start = button('Empezar partida', async () => {
        if (!window.confirm('¿Empezar la partida de la sala ' + room.code + '?')) return;
        start.disabled = true;
        try {
          await api('admin/control', { code: room.code, operation: 'start' });
          location.href = controls;
        } catch (error) {
          onError(error);
          start.disabled = false;
        }
      });
      start.disabled = !allReady(room) || room.published !== (room.practice ? 4 : 40);
      actions.unshift(start);
    }
    return el('article', { class: 'room' }, el('h2', {}, 'Sala ' + room.code),
      p(room.phase === 'lobby' ? readySummary(room) : phaseLabels[room.phase] ?? room.phase),
      el('div', { class: 'actions' }, ...actions),
      room.players.length ? el('ul', { class: 'roster' }, ...roster(room.players)) : p('Aún no hay participantes.'));
  }
  function update(next) {
    const snapshot = JSON.stringify(next);
    if (snapshot === previous) return;
    previous = snapshot;
    rooms.replaceChildren(...(next.length ? next.map(roomCard) : [p('Todavía no hay salas.')]));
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
      await api('admin/logout');
      sessionStorage.removeItem('navidad-presenter-name');
      adminLogin();
    } catch (error) {
      onError(error);
    }
  });
  show(panel('Panel del presentador', p('Presentador · ' + presenter),
    el('div', { class: 'actions' }, create, logout), status, rooms));
  update(games);
  watch(() => api('admin/games', {}), update, onError, 1300);
}

function questionEditor(run) {
  const chooser = (label, values) => {
    const select = el('select', {}, ...values.map(([value, name]) => el('option', { value }, name)));
    return { select, label: el('label', { class: 'field' }, label, select) };
  };
  const category = chooser('Categoría', categories.map((name, i) => [i + 1, name]));
  const position = chooser('Posición', Array.from({ length: 10 }, (_, i) => [i + 1, String(i + 1)]));
  const prompt = field('Enunciado', { maxlength: '280' });
  const options = letters.map(letter => field('Opción ' + letter, { maxlength: '140' }));
  const correct = chooser('Opción correcta', [['', 'Escoge una letra'], ...letters.map(letter => [letter, letter])]);
  const published = el('input', { type: 'checkbox' });
  const summary = p('');
  const save = el('button', { type: 'submit', class: 'primary' }, 'Guardar pregunta');
  const form = el('form', { class: 'question-editor' },
    el('div', { class: 'editor-row' }, category.label, position.label), prompt.label,
    ...options.map(option => option.label), correct.label, el('label', {}, published, ' Publicar esta pregunta'), save);
  const section = el('details', {}, el('summary', {}, 'Editar preguntas'), summary, form);
  let questions = [];
  function loadQuestion() {
    const match = questions.find(q => q.category === Number(category.select.value) && q.position === Number(position.select.value));
    prompt.input.value = match?.prompt ?? '';
    options.forEach((option, i) => { option.input.value = match?.[letters[i].toLowerCase()] ?? ''; });
    correct.select.value = match?.correct ?? '';
    published.checked = Boolean(match?.published);
  }
  category.select.addEventListener('change', loadQuestion);
  position.select.addEventListener('change', loadQuestion);
  form.addEventListener('submit', event => {
    event.preventDefault();
    const question = { category: Number(category.select.value), position: Number(position.select.value),
      prompt: prompt.input.value, correct: correct.select.value, published: published.checked };
    options.forEach((option, i) => { question[letters[i].toLowerCase()] = option.input.value; });
    run('save_question', question);
  });
  return {
    section,
    update(room) {
      const firstLoad = !questions.length;
      questions = room.questions;
      section.hidden = room.phase !== 'lobby' || room.practice;
      summary.textContent = questions.filter(q => q.published).length + ' de 40 preguntas publicadas';
      if (firstLoad && questions.length && !section.open) loadQuestion();
    }
  };
}

function controlScreen(code, presenter) {
  const status = notification();
  const toolbar = el('div', { class: 'actions' });
  const display = el('div');
  const people = el('div');
  const clockLabel = p('', { class: 'live-clock' });
  const clock = liveClock(clockLabel);
  const read = () => api('admin/control', { code, operation: 'state' });
  const editor = questionEditor(run);
  let busy = false;
  let version = 0;
  let previous;
  async function run(operation, question) {
    if (busy) return;
    if (operation === 'start' && !window.confirm('¿Empezar la partida de la sala ' + code + '?')) return;
    busy = true;
    version++;
    try {
      update(await api('admin/control', { code, operation, question }));
      if (operation === 'save_question') status.textContent = 'Pregunta guardada.';
    } catch (error) { onError(error); }
    finally { busy = false; }
  }
  function onError(error) {
    if (error.code === 'SESSION_EXPIRED' || error.code === 'ADMIN_REQUIRED') return adminLogin(explain(error));
    status.textContent = explain(error);
  }
  function update(room) {
    clock.set(room.remainingMs);
    const { remainingMs, ...snapshot } = room;
    const signature = JSON.stringify(snapshot);
    if (signature === previous) return;
    previous = signature;
    status.textContent = '';
    const actions = [link('Volver a salas', page({ vista: 'admin' })),
      link('Abrir pantalla TV', tvUrl(room), 'button secondary')];
    if (room.phase === 'lobby') {
      const start = button('Empezar partida', () => run('start'));
      start.disabled = !allReady(room) || room.questions.filter(question => question.published).length !== (room.practice ? 4 : 40);
      actions.unshift(start);
      if (room.questions.length === 0) actions.push(button('Cargar 4 preguntas de prueba', () => run('practice'), 'secondary'));
    }
    if (remainingMs > 0) actions.push(button('Pausar', () => run('pause'), 'secondary'));
    if (room.phase === 'paused') actions.push(button('Reanudar', () => run('resume')));
    actions.push(button(room.audioOn ? 'Silenciar TV' : 'Activar audio TV', () => run('audio'), 'secondary'));
    toolbar.replaceChildren(...actions);
    display.replaceChildren(room.phase === 'lobby'
      ? p(room.practice ? 'Partida de prueba · 4 preguntas' : 'Concurso · ' + room.questions.filter(q => q.published).length + ' de 40 preguntas publicadas')
      : gameDisplay(room));
    people.replaceChildren(p(readySummary(room)), el('ul', { class: 'roster' }, ...roster(room.players)));
    editor.update(room);
  }
  editor.section.hidden = true;
  show(panel('Control de partida', p('Sala ' + code + ' · Presentador ' + presenter),
    toolbar, status, clockLabel, display, people, editor.section));
  read().then(update, onError);
  liveWatch(async () => ({ version, room: await read() }), result => {
    if (!busy && result.version === version) update(result.room);
  }, onError, 1000, clock);
}

function enterAdmin(games, presenter) {
  const code = params.get('sala')?.trim().toUpperCase();
  if (params.get('vista') === 'control' && code) return controlScreen(code, presenter);
  return adminDashboard(games, presenter);
}

async function start() {
  const view = params.get('vista');
  if (view === 'tv') return tvScreen();
  if (view !== 'admin' && view !== 'control') return playerScreen();
  const presenter = sessionStorage.getItem('navidad-presenter-name');
  if (!presenter) return adminLogin();
  try { enterAdmin(await api('admin/games', {}), presenter); }
  catch (error) {
    adminLogin(error.code === 'SESSION_EXPIRED' ? '' : explain(error));
  }
}

start().catch(error => show(panel('No se pudo abrir el concurso', p(explain(error)))));
