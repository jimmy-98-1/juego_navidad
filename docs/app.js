import { roomQr } from './qr.js';
import { api } from './api.js?v=estudio1';

const root = document.querySelector('#app');
const params = new URLSearchParams(location.search);
const base = new URL('./', location.href).href;
const letters = ['A', 'B', 'C', 'D'];
const categories = ['Cultura general', '¿Cuánto conoces a tu familia?', 'Memoria visual y fotos familiares', 'Música ecuatoriana'];
const phaseLabels = { lobby: 'Sala de espera', countdown: 'Cuenta atrás', observation: 'Observa la imagen', question_open: 'Pregunta abierta',
  reveal: 'Resultado', ranking: 'Clasificación', category_podium: 'Podio de categoría',
  final_podium: 'Clasificación final', paused: 'Partida en pausa', tie_pending: 'Desempate pendiente',
  tie_observation: 'Memoriza los objetos', tie_open: 'Desempate', tie_duel: 'Duelo relámpago', tie_result: 'Resultado del desempate' };
const avatars = {
  duende: 'Duende', santa: 'Papá Noel', galleta: 'Galleta de jengibre', reno: 'Reno',
  nieve: 'Muñeco de nieve', abuela: 'Abuela Noel', pinguino: 'Pingüino', cascanueces: 'Cascanueces',
  petirrojo: 'Petirrojo', arbol: 'Árbol de Navidad', oso: 'Oso polar', regalo: 'Regalo'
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
  if (Object.hasOwn(avatars, avatar)) {
    return el('span', { class: 'avatar portrait portrait-' + avatar, role: 'img', 'aria-label': avatars[avatar] });
  }
  const [icon, label] = avatar === 'estrella' ? ['⭐', 'Estrella'] : avatar === 'campana' ? ['🔔', 'Campana'] : ['✦', 'Avatar'];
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
    const key = JSON.stringify([state.phase, state.ready, state.questionId, state.tieRoundId, state.tieEligible, state.selected]);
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
        const tieOpen = ['tie_open', 'tie_duel'].includes(state.phase);
        const answering = state.phase === 'question_open' || (tieOpen && state.tieEligible);
        if (state.phase === 'countdown' || answering) {
          if (tieOpen) body.append(el('h2', {}, phaseLabels[state.phase]), p('Mira las opciones en la televisión.'));
          answerButtons = letters.map(letter => {
            const control = button(letter, () => send(tieOpen ? 'tie-answer' : 'answer',
              { choice: letter, questionId: tieOpen ? state.tieRoundId : state.questionId }),
              'answer answer-' + letter.toLowerCase());
            control.setAttribute('aria-label', 'Respuesta ' + letter);
            control.setAttribute('aria-pressed', String(state.selected === letter));
            control.disabled = !answering || state.remainingMs <= 0 || Boolean(state.selected);
            return control;
          });
          body.append(el('div', { class: 'answer-grid' }, ...answerButtons));
          if (state.selected) body.append(p('Respuesta ' + state.selected + ' guardada.'));
        } else {
          body.append(p(tieOpen ? 'Se está jugando un desempate. Espera a la próxima ronda.' :
            phaseLabels[state.phase] ?? 'Esperando al presentador.'));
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
  const options = Object.entries(avatars).map(([key, label]) => {
    const input = el('input', { type: 'radio', name: 'avatar', value: key, required: '' });
    const badge = el('small', { class: 'avatar-availability' });
    const node = el('label', { class: 'avatar-option' }, input,
      el('span', { class: 'avatar-choice' }, emoji(key), el('span', {}, label), badge));
    return { key, input, badge, node };
  });
  const status = notification();
  const submit = el('button', { class: 'primary' }, 'Entrar en la sala');
  const form = el('form', {}, name.label,
    el('fieldset', {}, el('legend', {}, 'Escoge tu avatar'), el('div', { class: 'avatars' }, ...options.map(option => option.node))),
    submit, status);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    submit.disabled = true;
    const data = new FormData(form);
    try { joined(code, await api('join', { code, name: data.get('alias'), avatar: data.get('avatar') })); }
    catch (error) { status.textContent = explain(error); if (error.code === 'AVATAR_TAKEN') refresh(); }
    finally { submit.disabled = false; }
  });
  show(panel('Únete al concurso', p('Sala ' + code, { class: 'code-label' }), form, link('Cambiar código', page())));
  function showAvailability(taken) {
    for (const option of options) {
      const reserved = taken.includes(option.key);
      if (reserved && option.input.checked) option.input.checked = false;
      option.input.disabled = reserved;
      option.badge.textContent = reserved ? 'Ocupado' : '';
    }
  }
  const read = () => api('avatars', { code });
  const refresh = () => read().then(showAvailability, () => {});
  refresh();
  watch(read, showAvailability, () => {}, 2500);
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
  const heading = el('h1', {}, 'Bienvenido al Gran Concurso de Navidad');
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
      body.querySelector('audio')?.play().catch(() => {});
    } catch { message.textContent = 'El navegador no ha permitido activar el sonido.'; }
  }, 'secondary');
  function update(room) {
    state = room;
    heading.textContent = room.phase === 'lobby' ? 'Bienvenido · ' + (room.title ?? 'El Gran Concurso de Navidad') : (room.title ?? 'El Gran Concurso de Navidad');
    clock.set(room.remainingMs);
    if (message.textContent) message.textContent = '';
    const snapshot = JSON.stringify([room.phase, room.questionId, room.question, room.votes, room.ranking, room.tie, room.audioOn, room.publishedAt,
      room.phase === 'lobby' ? room.players : null]);
    if (snapshot === previous) return;
    previous = snapshot;
    body.querySelector('audio')?.pause();
    if (room.phase === 'lobby') {
      if (room.publishedAt === null) {
        body.replaceChildren(p('Sala en borrador. El QR aparecerá cuando el presentador la publique.'));
        return;
      }
      const online = room.players.filter(player => player.online !== false).length;
      body.replaceChildren(el('div', { class: 'tv-access' }, joinCard(code),
        el('div', { class: 'room-code' }, p('Código de sala'), el('strong', {}, code))),
        p(online === 1 ? '1 participante conectado' : online + ' participantes conectados', { class: 'count' }),
        el('ul', { class: 'roster' }, ...roster(room.players)));
    } else {
      const screen = gameDisplay(room);
      body.replaceChildren(screen);
      if (room.phase === 'observation' || room.question?.hasImage || room.question?.hasAudio) {
        const media = el('div', { class: 'question-media' });
        screen.prepend(media);
        showTvMedia(media, room, code, token, Boolean(audio && room.audioOn), message);
      }
    }
  }
  show(el('section', { class: 'panel tv' }, heading,
    clockLabel, body, enableAudio, message));
  try { update(await read()); }
  catch (error) { message.textContent = explain(error); }
  liveWatch(read, update, error => { message.textContent = explain(error); }, 1000, clock);
}

async function showTvMedia(target, room, code, token, soundAllowed, status) {
  const sampleTime = performance.now();
  try {
    const files = await api('tv/media', { code, token });
    if (!target.isConnected) return;
    if (files.image) target.append(el('img', { src: files.image, alt: 'Imagen de la ronda', class: 'quiz-image' }));
    if (!files.audio) return;
    const clip = el('audio', { src: files.audio, controls: '', preload: 'auto', 'aria-label': 'Clip musical de la pregunta' });
    const question = room.question;
    const start = question.audioStart ?? 0;
    const limit = question.audioSeconds || question.duration;
    clip.addEventListener('loadedmetadata', () => {
      if (!target.isConnected) return;
      const elapsed = Math.max(0, question.duration - room.remainingMs / 1000 + (performance.now() - sampleTime) / 1000);
      const end = Math.min(start + limit, clip.duration);
      if (start + elapsed >= end) return;
      clip.currentTime = start + elapsed;
      if (soundAllowed) clip.play().catch(() => {});
    }, { once: true });
    clip.addEventListener('timeupdate', () => { if (clip.currentTime >= start + limit) clip.pause(); });
    target.append(clip);
  } catch (error) {
    if (target.isConnected) status.textContent = explain(error);
  }
}

function rankingBoard(ranking, podium) {
  const block = el('div', { class: 'ranking-board' });
  if (podium) {
    block.append(el('ol', { class: 'podium' }, ...ranking.slice(0, 3).map((player, index) => {
      const place = player.place;
      return el('li', { class: 'podium-card podium-order-' + (index + 1) },
        el('span', { class: 'podium-medal', 'aria-label': 'Puesto ' + place }, String(place)),
        emoji(player.avatar), el('strong', { class: 'podium-name' }, player.name),
        p(player.points + ' puntos', { class: 'podium-score' }));
    })));
  }
  block.append(el('ol', { class: 'ranking-list', 'aria-label': 'Clasificación completa' }, ...ranking.map(player =>
    el('li', {}, el('strong', { class: 'ranking-place' }, String(player.place) + '.º'), emoji(player.avatar),
      el('span', { class: 'rank-name' }, player.name), el('strong', { class: 'rank-score' }, player.points + ' puntos')))));
  return block;
}

function gameDisplay(room) {
  const content = el('div', { class: 'game-display' });
  const question = room.question;
  if (question) {
    content.append(p(question.category + ' · Pregunta ' + question.position + ' · ' + (question.points ?? 'Valor por asignar') +
      (typeof question.points === 'number' ? ' puntos' : '')),
      el('h2', { class: 'question-title' }, question.prompt));
    const total = Object.values(room.votes ?? {}).reduce((sum, count) => sum + count, 0);
    content.append(el('div', { class: 'answer-grid tv-answers' }, ...letters.map((letter, index) => {
      const percent = total ? Math.round((room.votes?.[letter] ?? 0) * 100 / total) : 0;
      const cell = el('div', { class: 'answer answer-' + letter.toLowerCase() + (question.correct === letter ? ' correct-answer' : '') },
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
  if (room.tie && room.phase.startsWith('tie_')) content.append(tieBoard(room.phase, room.tie));
  if (room.phase === 'final_podium' && room.ranking?.length) {
    const champions = room.ranking.filter(player => player.place === 1).map(player => player.name);
    content.append(p('¡Enhorabuena, ' + new Intl.ListFormat('es').format(champions) + '!', { class: 'winner-banner' }));
  }
  if (room.ranking) {
    content.append(rankingBoard(room.ranking, ['category_podium', 'final_podium'].includes(room.phase)));
  }
  if (room.phase === 'tie_pending') content.append(p('El presentador está eligiendo el minijuego.'));
  return content;
}

function tieBoard(phase, tie) {
  const section = el('div', { class: 'tie-display' });
  const members = tie.members.map(player =>
    el('li', {}, emoji(player.avatar), el('strong', {}, player.name),
      ...(player.award ? [el('span', {}, '+' + player.award + ' puntos')] : [])));
  section.append(el('ul', { class: 'tie-members', 'aria-label': 'Participantes del grupo ' + tie.group }, ...members));
  if (phase === 'tie_pending' || phase === 'tie_result') return section;
  const prompt = {
    differences: '¿Cuántas casillas son diferentes?',
    missing: phase === 'tie_observation' ? 'Fíjate en todos los objetos antes de que desaparezca uno.' : '¿Qué objeto falta?',
    duel: '¿Cuántas estrellas doradas hay?'
  };
  const board = (symbols, label) => el('div', { class: 'tie-board', role: 'group', 'aria-label': label },
    ...symbols.map(symbol => el('span', {}, symbol)));
  section.append(p(prompt[tie.mode], { class: 'tie-prompt' }));
  if (tie.board) section.append(el('div', { class: 'tie-boards' }, board(tie.board, 'Tablero principal'),
    ...(tie.board2 ? [board(tie.board2, 'Tablero para comparar')] : [])));
  if (tie.labels) section.append(el('div', { class: 'answer-grid tv-answers tie-answers' }, ...tie.labels.map((label, index) =>
    el('div', { class: 'answer answer-' + letters[index].toLowerCase() }, letters[index] + ' · ' + label))));
  return section;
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
  let deleting = false;
  let readVersion = 0;
  async function remove(room) {
    if (deleting || !confirmDelete(room)) return;
    deleting = true;
    readVersion++;
    try {
      await api('admin/delete', room);
      update(await api('admin/games', {}));
      status.textContent = 'Sala ' + room.code + ' borrada.';
    } catch (error) { onError(error); }
    finally { deleting = false; }
  }
  function roomCard(room) {
    const controls = page({ vista: 'control', sala: room.code });
    const actions = [
      link('Abrir pantalla TV', tvUrl(room), 'button secondary'),
      link(room.archivedAt || room.publishedAt || room.phase !== 'lobby' ? 'Control de partida' : 'Preparar partida', controls, 'button secondary')
    ];
    if (room.publishedAt) actions.push(link('Enlace para jugadores', page({ sala: room.code })));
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
      if (room.publishedAt) actions.unshift(start);
    }
    if (canDelete(room)) actions.push(button('Borrar sala', () => remove(room), 'danger'));
    return el('article', { class: 'room' }, el('h2', {}, room.title ?? 'Sala ' + room.code),
      p('Sala ' + room.code + ' · ' + (room.archivedAt ? 'Archivada' : room.phase === 'lobby' ?
        room.publishedAt ? readySummary(room) : 'Borrador' : phaseLabels[room.phase] ?? room.phase)),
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
  watch(async () => ({ readVersion, rooms: await api('admin/games', {}) }), result => {
    if (!deleting && result.readVersion === readVersion) update(result.rooms);
  }, onError, 1300);
}

function canDelete(room) {
  return ['lobby', 'final_podium'].includes(room.phase);
}

function confirmDelete(room) {
  return window.confirm('¿Borrar «' + room.title + '» (sala ' + room.code +
    ')? Se cerrarán sus enlaces y dejará de aparecer en el panel.');
}

function numberField(label, min, max, initial) {
  const control = field(label, { type: 'number', min, max, required: '', step: '1' });
  control.input.value = String(initial);
  return control;
}

function mediaField(label, kind, onChange) {
  const input = el('input', { type: 'file', accept: kind === 'image' ? 'image/jpeg,image/png,image/webp,image/gif,image/avif' : 'audio/*' });
  const badge = p('');
  const preview = el('div', { class: 'editor-media-preview' });
  let path = null;
  let localUrl = null;
  let signedUrl = null;
  let signedAt = 0;
  async function source() {
    if (localUrl || !path) return localUrl;
    if (!signedUrl || Date.now() >= signedAt + 90000) {
      signedAt = Date.now();
      signedUrl = api('admin/media-preview', { path }).catch(error => {
        signedAt = 0;
        throw error;
      });
    }
    return signedUrl;
  }
  const open = button('Ver archivo guardado', async () => {
    try {
      const url = await source();
      preview.replaceChildren(kind === 'image'
        ? el('img', { src: url, alt: label }) : el('audio', { src: url, controls: '' }));
    } catch (error) { badge.textContent = explain(error); }
  }, 'secondary');
  const clear = button('Quitar archivo', () => { set(null); onChange(); }, 'secondary');
  function setLocal(file) {
    if (localUrl) URL.revokeObjectURL(localUrl);
    localUrl = file ? URL.createObjectURL(file) : null;
  }
  function set(next) {
    path = next;
    signedUrl = null;
    setLocal(null);
    input.value = '';
    preview.replaceChildren();
    badge.textContent = path ? 'Archivo guardado' : '';
    open.hidden = !path;
    clear.hidden = !path;
  }
  input.addEventListener('change', () => {
    setLocal(input.files[0]);
    badge.textContent = input.files[0]?.name ?? (path ? 'Archivo guardado' : '');
    clear.hidden = !(path || input.files.length);
    onChange();
  });
  set(null);
  return {
    section: el('div', { class: 'media-field' }, el('label', { class: 'field' }, label, input), badge,
      el('div', { class: 'actions' }, open, clear), preview),
    set,
    source,
    hasFile: () => Boolean(localUrl || path),
    dispose: () => setLocal(null),
    async save(code) {
      return input.files[0] ? api('admin/upload', { code, kind, file: input.files[0] }) : path;
    }
  };
}

function questionEditor(code, run, onError, onPreview) {
  const chooser = (label, values) => {
    const select = el('select', {}, ...values.map(([value, name]) => el('option', { value }, name)));
    return { select, label: el('label', { class: 'field' }, label, select) };
  };
  const category = chooser('Categoría', categories.map((name, i) => [i + 1, name]));
  const position = chooser('Posición', Array.from({ length: 10 }, (_, i) => [i + 1, String(i + 1)]));
  const prompt = field('Enunciado', { maxlength: '280' });
  const options = letters.map(letter => field('Opción ' + letter, { maxlength: '140' }));
  const correct = chooser('Opción correcta', [['', 'Escoge una letra'], ...letters.map(letter => [letter, letter])]);
  const duration = numberField('Segundos para responder', 5, 120, 20);
  const observation = numberField('Segundos de imagen antes de responder · 0 = junto a la pregunta', 0, 120, 0);
  const audioFrom = numberField('Empezar el audio en el segundo', 0, 3600, 0);
  const audioLength = numberField('Duración máxima del clip · 0 = tiempo de respuesta', 0, 120, 0);
  const image = mediaField('Foto o imagen', 'image', notifyPreview);
  const audio = mediaField('Archivo de audio', 'audio', notifyPreview);
  const published = el('input', { type: 'checkbox' });
  const summary = p('');
  const slotbar = el('div', { class: 'question-slots', 'aria-label': 'Posiciones de la categoría' });
  const save = el('button', { type: 'submit', class: 'primary' }, 'Guardar pregunta');
  const form = el('form', { class: 'question-editor' },
    el('div', { class: 'editor-row' }, category.label, position.label), slotbar, prompt.label,
    ...options.map(option => option.label), correct.label, duration.label,
    el('div', { class: 'media-row' }, image.section, audio.section),
    el('div', { class: 'editor-row' }, observation.label, audioFrom.label, audioLength.label),
    el('label', {}, published, ' Pregunta lista para publicar'), save);
  const section = el('details', { class: 'admin-section' }, el('summary', {}, 'Banco de preguntas'), summary, form);
  let questions = [];
  let initialized = false;
  function notifyPreview() {
    const categoryId = Number(category.select.value);
    onPreview({
      category: categories[categoryId - 1], position: Number(position.select.value),
      prompt: prompt.input.value.trim() || 'Escribe tu pregunta en el editor',
      options: options.map(option => option.input.value.trim() || 'Escribe una opción'),
      correct: correct.select.value || null, duration: Number(duration.input.value) || 20,
      imageSeconds: Number(observation.input.value), audioStart: Number(audioFrom.input.value),
      audioSeconds: Number(audioLength.input.value), hasImage: image.hasFile(), hasAudio: audio.hasFile(),
      imageSource: image.source, audioSource: audio.source
    });
  }
  function showSlots() {
    slotbar.replaceChildren(...Array.from({ length: 10 }, (_, index) => {
      const number = index + 1;
      const existing = questions.find(q => q.category === Number(category.select.value) && q.position === number);
      const control = button(String(number), () => {
        position.select.value = String(number);
        loadQuestion();
      }, 'slot ' + (existing?.published ? 'slot-ready' : existing ? 'slot-draft' : ''));
      control.setAttribute('aria-label', 'Pregunta ' + number + (existing?.published ? ', lista' : existing ? ', borrador' : ', vacía'));
      control.setAttribute('aria-pressed', String(Number(position.select.value) === number));
      return control;
    }));
  }
  function loadQuestion() {
    const match = questions.find(q => q.category === Number(category.select.value) && q.position === Number(position.select.value));
    prompt.input.value = match?.prompt ?? '';
    options.forEach((option, i) => { option.input.value = match?.[letters[i].toLowerCase()] ?? ''; });
    correct.select.value = match?.correct ?? '';
    published.checked = Boolean(match?.published);
    duration.input.value = String(match?.responseSeconds ?? 20);
    observation.input.value = String(match?.imageSeconds ?? 0);
    audioFrom.input.value = String(match?.audioStart ?? 0);
    audioLength.input.value = String(match?.audioSeconds ?? 0);
    image.set(match?.imagePath ?? null);
    audio.set(match?.audioPath ?? null);
    showSlots();
    notifyPreview();
  }
  category.select.addEventListener('change', loadQuestion);
  position.select.addEventListener('change', loadQuestion);
  form.addEventListener('input', event => {
    if (![category.select, position.select].includes(event.target) && event.target.type !== 'file') notifyPreview();
  });
  correct.select.addEventListener('change', notifyPreview);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const question = { category: Number(category.select.value), position: Number(position.select.value),
      prompt: prompt.input.value, correct: correct.select.value, published: published.checked,
      response_seconds: Number(duration.input.value), image_seconds: Number(observation.input.value),
      audio_seconds: Number(audioLength.input.value), audio_start: Number(audioFrom.input.value) };
    options.forEach((option, i) => { question[letters[i].toLowerCase()] = option.input.value; });
    save.disabled = true;
    try {
      [question.image_path, question.audio_path] = await Promise.all([image.save(code), audio.save(code)]);
      if (await run('save_question', question)) loadQuestion();
    } catch (error) { onError(error); }
    finally { save.disabled = false; }
  });
  return {
    section,
    dispose() { image.dispose(); audio.dispose(); },
    update(room) {
      questions = room.questions;
      section.hidden = room.phase !== 'lobby' || room.practice;
      summary.textContent = questions.filter(q => q.published).length + ' de 40 preguntas publicadas';
      if (!initialized) { initialized = true; loadQuestion(); }
      else showSlots();
    }
  };
}

function settingsEditor(run, onPreview) {
  const title = field('Nombre de la partida', { maxlength: '80', required: '' });
  const countdown = numberField('Cuenta atrás inicial', 3, 15, 5);
  const reveal = numberField('Segundos del resultado', 3, 30, 9);
  const ranking = numberField('Segundos de clasificación', 2, 20, 3);
  const podium = numberField('Segundos del podio de categoría', 4, 45, 9);
  const tieObservation = numberField('Observación del desempate', 3, 30, 8);
  const tieAnswer = numberField('Respuesta del desempate', 5, 45, 15);
  const duel = numberField('Duelo relámpago', 3, 30, 8);
  const form = el('form', {}, title.label, el('div', { class: 'editor-row' },
    countdown.label, reveal.label, ranking.label, podium.label, tieObservation.label, tieAnswer.label, duel.label),
    el('button', { type: 'submit', class: 'primary' }, 'Guardar configuración'));
  const section = el('details', { class: 'admin-section' }, el('summary', {}, 'Configuración de la partida'), form);
  let initialized = false;
  const values = () => ({ title: title.input.value, countdown: Number(countdown.input.value), reveal: Number(reveal.input.value),
      ranking: Number(ranking.input.value), podium: Number(podium.input.value), tie_observation: Number(tieObservation.input.value),
      tie_answer: Number(tieAnswer.input.value), duel: Number(duel.input.value) });
  form.addEventListener('input', () => onPreview(values()));
  form.addEventListener('submit', event => {
    event.preventDefault();
    run('settings', values());
  });
  return { section, update(room) {
    section.hidden = room.phase !== 'lobby';
    if (initialized) return;
    initialized = true;
    title.input.value = room.title;
    countdown.input.value = String(room.countdown);
    reveal.input.value = String(room.reveal);
    ranking.input.value = String(room.rankingSeconds);
    podium.input.value = String(room.podium);
    tieObservation.input.value = String(room.tieObservation ?? 8);
    tieAnswer.input.value = String(room.tieAnswer ?? 15);
    duel.input.value = String(room.duel ?? 8);
    onPreview(values());
  } };
}

function tvPreview() {
  const stages = [
    ['countdown', 'Cuenta atrás'], ['observation', 'Imagen'], ['question_open', 'Pregunta'],
    ['reveal', 'Resultado'], ['ranking', 'Clasificación'], ['category_podium', 'Podio'], ['final_podium', 'Final']
  ];
  const example = [
    { place: 1, name: 'Noa', avatar: 'reno', points: 550 },
    { place: 2, name: 'Alex', avatar: 'pinguino', points: 500 },
    { place: 3, name: 'Dani', avatar: 'regalo', points: 450 },
    { place: 4, name: 'Mar', avatar: 'arbol', points: 400 }
  ];
  const title = el('h3', { class: 'preview-title' });
  const timer = p('', { class: 'live-clock' });
  const screen = el('div', { class: 'preview-screen-body' });
  const stageSelector = el('select', {}, ...stages.map(([value, name]) => el('option', { value }, name)));
  const play = button('Ensayar secuencia', toggle, 'secondary');
  const options = el('div', { class: 'preview-controls' }, el('label', { class: 'field' }, 'Momento de la partida', stageSelector), play);
  const mode = p('Vista previa de TV', { class: 'preview-label' });
  const rules = p('', { class: 'preview-timing' });
  const panel = el('section', { class: 'studio-preview', 'aria-label': 'Vista previa de la pantalla de TV' },
    mode, options, el('div', { class: 'preview-screen' }, title, timer, screen), rules);
  let settings = {};
  let question;
  let room;
  let demoStage = 'question_open';
  let playing = false;
  let deadline = 0;
  let interval;
  let screenKey;
  let signature;

  function seconds(stage) {
    return {
      countdown: settings.countdown, observation: question?.hasImage ? question.imageSeconds : 0,
      question_open: question?.duration, reveal: settings.reveal, ranking: settings.ranking,
      category_podium: settings.podium, final_podium: 0
    }[stage] ?? 0;
  }
  function stop() {
    clearInterval(interval);
    playing = false;
    play.textContent = 'Ensayar secuencia';
  }
  function tick() {
    const remaining = Math.max(0, Math.ceil((deadline - performance.now()) / 1000));
    timer.textContent = remaining ? String(remaining) : '';
    if (remaining) return;
    const next = stages.slice(stages.findIndex(([value]) => value === demoStage) + 1)
      .find(([value]) => value !== 'observation' || seconds(value) > 0);
    if (next) setStage(next[0]);
    else stop();
  }
  function selectMedia(content, source, kind) {
    if (!source) return;
    void source().then(url => {
      if (!content.isConnected || !url) return;
      if (kind === 'image') {
        content.append(el('img', { src: url, alt: 'Imagen de la ronda', class: 'quiz-image' }));
        return;
      }
      const clip = el('audio', { src: url, controls: '', preload: 'metadata', 'aria-label': 'Escuchar el clip de la pregunta' });
      const start = question.audioStart;
      const end = start + (question.audioSeconds || question.duration);
      clip.addEventListener('loadedmetadata', () => { clip.currentTime = Math.min(start, clip.duration); });
      clip.addEventListener('play', () => { if (clip.currentTime < start || clip.currentTime >= end) clip.currentTime = start; });
      clip.addEventListener('timeupdate', () => { if (clip.currentTime >= end) clip.pause(); });
      content.append(clip);
    }).catch(() => { if (content.isConnected) content.append(p('No se pudo cargar el archivo en la vista previa.')); });
  }
  function render() {
    if (!room) return;
    const demo = room.phase === 'lobby' && !room.archivedAt;
    mode.textContent = demo ? 'Vista previa de TV · Simulación privada' : 'Pantalla de TV';
    options.hidden = !demo;
    title.textContent = (demo ? settings.title : room.title)?.trim() || 'El Gran Concurso de Navidad';
    screen.querySelector('audio')?.pause();
    if (!demo) {
      stop();
      timer.textContent = room.remainingMs > 0 ? String(Math.ceil(room.remainingMs / 1000)) : '';
      rules.textContent = '';
      const content = room.phase === 'lobby' ? p('Sala archivada.') : gameDisplay(room);
      screen.replaceChildren(content);
      if (room.phase === 'observation' || room.question?.hasImage || room.question?.hasAudio) {
        const media = el('div', { class: 'question-media' });
        content.prepend(media);
        showTvMedia(media, room, room.code, screenKey, false, rules);
      }
      return;
    }
    stageSelector.value = demoStage;
    const secondsInStage = seconds(demoStage);
    if (!playing) timer.textContent = secondsInStage ? String(secondsInStage) : '';
    rules.textContent = demoStage === 'ranking' || demoStage.endsWith('podium') ? 'Clasificación con jugadores de ejemplo.' : '';
    let content;
    if (question && ['question_open', 'reveal'].includes(demoStage)) {
      const revealed = demoStage === 'reveal';
      content = gameDisplay({
        phase: demoStage, question: { ...question, correct: revealed ? question.correct : null },
        votes: revealed ? { A: 5, B: 3, C: 1, D: 1 } : null
      });
      if (revealed) rules.textContent = 'El gráfico muestra votos de ejemplo.';
      if (!revealed && ((question.hasImage && !question.imageSeconds) || question.hasAudio)) {
        const media = el('div', { class: 'question-media' });
        content.prepend(media);
        if (question.hasImage && !question.imageSeconds) selectMedia(media, question.imageSource, 'image');
        if (question.hasAudio) selectMedia(media, question.audioSource, 'audio');
      }
    } else {
      content = gameDisplay({ phase: demoStage, ranking: ['ranking', 'category_podium', 'final_podium'].includes(demoStage) ? example : null });
      if (demoStage === 'observation') {
        if (question?.hasImage) selectMedia(content, question.imageSource, 'image');
        else content.append(p('Selecciona una imagen en el editor para verla aquí.'));
      }
    }
    screen.replaceChildren(content);
  }
  function setStage(stage) {
    demoStage = stage;
    deadline = performance.now() + seconds(stage) * 1000;
    render();
    if (playing) tick();
  }
  function toggle() {
    if (playing) { stop(); render(); return; }
    playing = true;
    play.textContent = 'Detener ensayo';
    interval = setInterval(tick, 100);
    setStage('countdown');
  }
  stageSelector.addEventListener('change', () => { stop(); setStage(stageSelector.value); });
  return {
    panel,
    stop,
    question(value) { question = value; render(); },
    settings(value) { settings = value; render(); },
    update(value) {
      room = value;
      screenKey = value.screenKey;
      const key = JSON.stringify([value.phase, value.archivedAt, value.question, value.ranking, value.votes, value.tie]);
      if (key !== signature) { signature = key; render(); }
      if (value.phase !== 'lobby') timer.textContent = value.remainingMs > 0 ? String(Math.ceil(value.remainingMs / 1000)) : '';
    }
  };
}

function controlScreen(code, presenter) {
  const status = notification();
  const toolbar = el('div', { class: 'actions' });
  const people = el('div');
  const preview = tvPreview();
  const read = () => api('admin/control', { code, operation: 'state' });
  const editor = questionEditor(code, run, onError, preview.question);
  const settings = settingsEditor(run, preview.settings);
  let busy = false;
  let version = 0;
  let previous;
  async function run(operation, question) {
    if (busy) return;
    if (operation === 'start' && !window.confirm('¿Empezar la partida de la sala ' + code + '?')) return;
    if (operation === 'archive' && !window.confirm('¿Archivar esta sala? Se cerrará el acceso de nuevos jugadores.')) return;
    busy = true;
    version++;
    try {
      update(await api('admin/control', { code, operation, question }));
      if (operation === 'save_question') status.textContent = 'Pregunta guardada.';
      if (operation === 'settings') status.textContent = 'Configuración guardada.';
      if (operation === 'publish') status.textContent = 'Partida publicada. Ya puedes compartir el QR.';
      if (operation === 'archive') status.textContent = 'Sala archivada.';
      if (operation === 'restore') status.textContent = 'Sala recuperada.';
      return true;
    } catch (error) { onError(error); }
    finally { busy = false; }
  }
  function onError(error) {
    if (error.code === 'SESSION_EXPIRED' || error.code === 'ADMIN_REQUIRED') return adminLogin(explain(error));
    status.textContent = explain(error);
  }
  async function remove(room) {
    if (busy || !confirmDelete(room)) return;
    busy = true;
    version++;
    try { await api('admin/delete', room); location.href = page({ vista: 'admin' }); }
    catch (error) { onError(error); }
    finally { busy = false; }
  }
  function update(room) {
    preview.update(room);
    const { remainingMs, ...snapshot } = room;
    const signature = JSON.stringify(snapshot);
    if (signature === previous) return;
    previous = signature;
    status.textContent = '';
    const actions = [link('Volver a salas', page({ vista: 'admin' })),
      link('Abrir pantalla TV', tvUrl(room), 'button secondary')];
    if (room.phase === 'lobby' && !room.archivedAt) {
      const start = button('Empezar partida', () => run('start'));
      const complete = room.questions.filter(question => question.published).length === (room.practice ? 4 : 40);
      start.disabled = !allReady(room) || !complete;
      if (room.publishedAt) {
        actions.unshift(start);
        actions.push(button('Volver a borrador', () => run('unpublish'), 'secondary'),
          link('Enlace de jugadores', page({ sala: code })));
      } else {
        const publish = button('Publicar sala', () => run('publish'));
        publish.disabled = !complete;
        actions.unshift(publish);
      }
      if (room.questions.length === 0) actions.push(button('Cargar 4 preguntas de prueba', () => run('practice'), 'secondary'));
    }
    if (remainingMs > 0) actions.push(button('Pausar', () => run('pause'), 'secondary'));
    if (room.phase === 'tie_pending') {
      actions.unshift(button('Encuentra las diferencias', () => run('tie_start', { mode: 'differences' })),
        button('El objeto desaparecido', () => run('tie_start', { mode: 'missing' })));
    }
    if (room.phase === 'paused') actions.push(button('Reanudar', () => run('resume')));
    if (room.archivedAt) {
      actions.push(button('Recuperar sala', () => run('restore')));
    } else {
      actions.push(button(room.audioOn ? 'Silenciar TV' : 'Activar audio TV', () => run('audio'), 'secondary'));
      if (['lobby', 'final_podium'].includes(room.phase)) actions.push(button('Archivar sala', () => run('archive'), 'secondary'));
    }
    if (canDelete(room)) actions.push(button('Borrar sala', () => remove(room), 'danger'));
    toolbar.replaceChildren(...actions);
    people.replaceChildren(p(readySummary(room)), el('ul', { class: 'roster' }, ...roster(room.players)));
    editor.update(room);
    settings.update(room);
    if (room.archivedAt) editor.section.hidden = settings.section.hidden = true;
  }
  editor.section.hidden = true;
  editor.section.open = true;
  settings.section.hidden = true;
  show(el('section', { class: 'panel studio' }, el('h1', {}, 'Control de partida'),
    p('Sala ' + code + ' · Presentador ' + presenter), toolbar, status,
    el('div', { class: 'studio-grid' }, preview.panel,
      el('aside', { class: 'studio-editor', 'aria-label': 'Configuración de la sala' }, settings.section, editor.section, people))));
  read().then(update, onError);
  watch(async () => ({ version, room: await read() }), result => {
    if (!busy && result.version === version) update(result.room);
  }, onError, 1000);
  const stop = stopWatching;
  stopWatching = () => { stop(); preview.stop(); editor.dispose(); };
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
