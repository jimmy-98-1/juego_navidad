import { roomQr } from './qr.js';
import { api } from './api.js?v=abeto1';

const root = document.querySelector('#app');
const params = new URLSearchParams(location.search);
const base = new URL('./', location.href).href;
const letters = ['A', 'B', 'C', 'D'];
const audioReadSeconds = 5;
const answerSymbols = { A: '✦', B: '⬢', C: '☀', D: '✿' };
const categories = ['Cultura general', '¿Cuánto conoces a tu familia?', 'Memoria visual y fotos familiares', 'Música ecuatoriana'];
const phaseLabels = { lobby: 'Sala de espera', countdown: 'Cuenta atrás', observation: 'Observa la imagen', question_open: 'Pregunta abierta',
  reveal: 'Resultado', ranking: 'Clasificación', category_podium: 'Podio de categoría',
  final_podium: 'Clasificación final', paused: 'Partida en pausa', stopped: 'Prueba detenida', tie_pending: 'Desempate pendiente',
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

function enterPhase(element) {
  if (!element.animate || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  element.getAnimations().forEach(animation => animation.cancel());
  element.animate([{ opacity: .16, transform: 'translateY(7px)' }, { opacity: 1, transform: 'translateY(0)' }],
    { duration: 300, easing: 'cubic-bezier(.2,.7,.25,1)' });
}

function button(text, onClick, className = 'primary') {
  const control = el('button', { type: 'button', class: className }, text);
  control.addEventListener('click', onClick);
  return control;
}

function liveClock(node, onTick = () => {}) {
  let deadline = 0;
  let timer;
  const update = () => {
    clearTimeout(timer);
    const remaining = Math.max(0, deadline - performance.now());
    const seconds = Math.ceil(remaining / 1000);
    const text = seconds ? String(seconds) : '';
    if (node.textContent !== text) {
      node.textContent = text;
      onTick(seconds);
    }
    if (seconds) timer = setTimeout(update, remaining - (seconds - 1) * 1000 + 2);
  };
  return {
    set(milliseconds) { deadline = milliseconds > 0 ? performance.now() + milliseconds : 0; update(); },
    stop() { clearTimeout(timer); }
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

function statusPill(label, kind = 'neutral') {
  return el('span', { class: 'status-pill status-' + kind }, label);
}

function roomStatus(room) {
  if (room.archivedAt) return statusPill('Archivada');
  if (room.phase === 'lobby') return room.publishedAt ? statusPill('Abierta', 'live') : statusPill('Borrador', 'draft');
  if (room.phase === 'stopped' || room.phase === 'paused') return statusPill(phaseLabels[room.phase], 'draft');
  if (room.phase === 'final_podium') return statusPill('Finalizada');
  return statusPill('En juego', 'live');
}

function copyLink(url, notice) {
  return button('Copiar enlace', async () => {
    try { await navigator.clipboard.writeText(url); notice.textContent = 'Enlace copiado.'; }
    catch { notice.textContent = 'Puedes copiar la dirección abriendo el enlace de jugadores.'; }
  }, 'secondary');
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
  let polling = false;
  function schedule() {
    const interval = typeof delay === 'function' ? delay() : delay;
    const backedOff = Math.min(interval * 2 ** failures, 24000);
    const idle = document.hidden ? Math.max(14000, backedOff) : backedOff;
    // Spread periodic requests out after a group joins at the same time.
    timer = setTimeout(poll, idle + Math.random() * 400);
  }
  function onVisibility() {
    clearTimeout(timer);
    if (polling) return;
    if (document.hidden) schedule();
    else void poll();
  }
  document.addEventListener('visibilitychange', onVisibility);
  stopWatching = () => {
    active = false;
    clearTimeout(timer);
    document.removeEventListener('visibilitychange', onVisibility);
  };
  async function poll() {
    polling = true;
    try {
      const data = await read();
      failures = 0;
      if (active) update(data);
    } catch (issue) {
      failures = Math.min(3, failures + 1);
      if (active) error(issue);
    }
    polling = false;
    if (active) schedule();
  }
  schedule();
}

function roomPollDelay(phase) {
  if (['paused', 'stopped', 'final_podium'].includes(phase)) return 5500;
  return phase === 'lobby' ? 2300 : 1000;
}

function emoji(avatar) {
  if (Object.hasOwn(avatars, avatar)) {
    return el('span', { class: 'avatar portrait portrait-' + avatar, role: 'img', 'aria-label': avatars[avatar] });
  }
  const [icon, label] = avatar === 'estrella' ? ['⭐', 'Estrella'] : avatar === 'campana' ? ['🔔', 'Campana'] : ['✦', 'Avatar'];
  return el('span', { class: 'avatar', role: 'img', 'aria-label': label }, icon);
}

function field(label, attrs, hint) {
  const input = el('input', attrs);
  return { input, label: el('label', { class: 'field' }, label, input, ...(hint ? [el('small', { class: 'field-help' }, hint)] : [])) };
}

function answerMark(letter) {
  return el('span', { class: 'answer-mark', 'aria-hidden': 'true' }, answerSymbols[letter]);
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
  const entry = el('div', { class: 'entry-form' }, el('h2', {}, 'Únete al concurso'), form, status);
  show(el('section', { class: 'gala-entry' },
    el('div', { class: 'gala-hero' },
      el('div', { class: 'gala-crest', 'aria-hidden': 'true' }, '✦'),
      el('h1', {}, 'El Gran Concurso ', el('em', {}, 'de Navidad')),
      p('Una pantalla para las preguntas. Tu móvil para las respuestas.'),
      link('Panel del presentador', page({ vista: 'admin' }), 'gala-presenter-link')),
    el('div', { class: 'entry-card' }, card, entry)));
  read().then(update, onError);
  watch(read, update, onError, 4000);
}

function joined(code, player) {
  const status = notification();
  const body = el('div');
  const clockLabel = p('', { class: 'live-clock' });
  let snapshot;
  let visiblePhase;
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
    if (data.choice) {
      answerButtons.forEach((control, index) => {
        control.disabled = true;
        if (letters[index] === data.choice) control.classList.add('answer-pending');
      });
      status.textContent = 'Guardando respuesta…';
    }
    try { update(await api(action, { code, ...data })); }
    catch (error) {
      if (data.choice) snapshot = undefined;
      status.textContent = error.code ? explain(error) : 'Reconectando… Comprobaremos si se guardó tu respuesta.';
    }
    finally { pending = false; }
  }
  function update(state) {
    status.textContent = '';
    const key = JSON.stringify([state.phase, state.publishedAt, state.ready, state.questionId, state.tieRoundId, state.tieEligible, state.selected, state.answerResult]);
    if (snapshot !== key) {
      snapshot = key;
      answerButtons = [];
      body.replaceChildren();
      if (state.phase === 'lobby') {
        if (state.rehearsal && !state.publishedAt) {
          body.append(p('El presentador está configurando la prueba. Podrás continuar cuando la publique.'));
        } else if (typeof state.ready !== 'boolean') {
          body.append(p('Estás dentro. Esperando al presentador.'));
        } else {
          const yes = button('Sí', () => send('ready', { ready: true }), 'ready-choice yes');
          const no = button('No', () => send('ready', { ready: false }), 'ready-choice no');
          yes.setAttribute('aria-pressed', String(state.ready));
          no.setAttribute('aria-pressed', String(!state.ready));
          body.append(el('h2', {}, '¿Estás listo?'), el('div', { class: 'ready-options' }, yes, no),
            p(state.ready ? 'Ya estás listo. Esperando al presentador.' : 'Pulsa Sí cuando estés listo.'));
        }
      } else if (state.phase === 'countdown') {
        body.append(el('div', { class: 'player-countdown' },
          el('span', { 'aria-hidden': 'true' }, '✦'), el('h2', {}, 'Prepárate'),
          p('La primera pregunta aparecerá en la TV.')));
      } else if (state.answerResult && ['reveal', 'ranking'].includes(state.phase)) {
        body.append(playerResult(state.answerResult));
      } else {
        const tieOpen = ['tie_open', 'tie_duel'].includes(state.phase);
        const answering = state.phase === 'question_open' || (tieOpen && state.tieEligible);
        if (answering) {
          if (tieOpen) body.append(el('h2', {}, phaseLabels[state.phase]), p('Mira las opciones en la televisión.'));
          answerButtons = letters.map(letter => {
            const control = button(letter, () => send(tieOpen ? 'tie-answer' : 'answer',
              { choice: letter, questionId: tieOpen ? state.tieRoundId : state.questionId }),
              'answer answer-' + letter.toLowerCase());
            control.prepend(answerMark(letter));
            control.setAttribute('aria-label', 'Respuesta ' + letter);
            control.setAttribute('aria-pressed', String(state.selected === letter));
            control.disabled = state.remainingMs <= 0 || Boolean(state.selected);
            return control;
          });
          body.append(p('Mira la TV y elige una respuesta.', { class: 'player-instruction' }),
            el('div', { class: 'answer-grid' }, ...answerButtons));
          if (state.selected) body.append(p('Respuesta ' + state.selected + ' guardada', { class: 'answer-confirmation', role: 'status' }));
        } else {
          body.append(p(tieOpen ? 'Se está jugando un desempate. Espera a la próxima ronda.' :
            phaseLabels[state.phase] ?? 'Esperando al presentador.'));
        }
      }
      if (visiblePhase !== state.phase) {
        if (!(visiblePhase === 'reveal' && state.phase === 'ranking' && state.answerResult)) enterPhase(body);
        visiblePhase = state.phase;
      }
    }
    clock.set(state.remainingMs);
  }
  show(el('section', { class: 'panel player-console' }, el('h1', {}, 'Tu partida'),
    el('div', { class: 'identity' }, emoji(player.avatar), el('strong', {}, player.name)),
    clockLabel, body, status));
  update(player);
  liveWatch(read, response => {
    if (!pending && version === response.version) update(response.state);
  }, error => {
    if (error.code === 'NOT_JOINED') joinForm(code);
    else status.textContent = error.code ? explain(error) : 'Reconectando…';
  }, () => roomPollDelay(visiblePhase), clock);
}

function playerResult(result) {
  const [icon, heading, detail] = {
    correct: ['✓', '¡Has acertado!', '+' + result.points + ' puntos'],
    incorrect: ['×', 'Has fallado', '0 puntos en esta pregunta'],
    unanswered: ['–', 'No respondiste', '0 puntos en esta pregunta']
  }[result.status] ?? [];
  return el('div', { class: 'player-result player-result-' + result.status, role: 'status' },
    el('span', { class: 'player-result-icon', 'aria-hidden': 'true' }, icon),
    el('h2', {}, heading), p(detail));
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
  const scene = panel('Elige tu avatar', p('Sala ' + code, { class: 'code-label' }), form, link('Cambiar código', page()));
  scene.classList.add('player-entry');
  show(scene);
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
  const scale = 16;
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

function treeLights(players = [], opening = false) {
  const tree = el('div', { class: 'contest-tree' + (opening ? ' tree-opening' : ''), 'aria-hidden': 'true' },
    el('img', { class: 'tree-art', src: './assets/abeto-del-concurso.webp', alt: '', decoding: 'async', width: '640', height: '800' }),
    el('span', { class: 'tree-star' }, '✦'),
    el('div', { class: 'tree-lights' }, ...Array.from({ length: 12 }, (_, i) =>
      el('span', { class: 'tree-light tree-light-' + (i + 1) }))));
  paintTreeLights(tree, players);
  return tree;
}

function paintTreeLights(tree, players) {
  const ready = players.filter(player => player.ready && player.online !== false);
  const lights = tree.querySelector('.tree-lights').children;
  for (let i = 0; i < lights.length; i++) {
    const light = lights[i];
    const avatar = ready[i]?.avatar ?? '';
    if ((light.dataset.avatar ?? '') === avatar) continue;
    light.dataset.avatar = avatar;
    light.classList.toggle('lit', Boolean(avatar));
    light.replaceChildren(...(avatar ? [emoji(avatar)] : []));
  }
}

function ringChime(audio, frequency, volume) {
  const start = audio.currentTime;
  const tone = audio.createOscillator();
  const gain = audio.createGain();
  tone.type = 'sine';
  tone.frequency.value = frequency;
  gain.gain.setValueAtTime(.001, start);
  gain.gain.exponentialRampToValueAtTime(volume, start + .025);
  gain.gain.exponentialRampToValueAtTime(.001, start + .48);
  tone.connect(gain).connect(audio.destination);
  tone.start(start);
  tone.stop(start + .5);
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
  const surface = el('section', { class: 'panel tv' }, heading, clockLabel, body);
  const lobbyCount = p('', { class: 'count' });
  const lobbyRoster = el('ul', { class: 'roster' });
  const lobbyReady = el('progress', { max: '1', value: '0', 'aria-label': 'Participantes listos' });
  let lobbyScreen;
  let lobbyTree;
  let ornaments;
  const read = () => api('tv', { code, token });
  let previous;
  let audio;
  const tvClip = el('audio');
  let state;
  const clock = liveClock(clockLabel, seconds => {
    if (!audio || !state?.audioOn || state.phase !== 'countdown' || seconds < 1 || seconds > 3) return;
    ringChime(audio, [0, 880, 660, 523][seconds], .075);
  });
  const enableAudio = button('Activar sonido en esta TV', async () => {
    try {
      audio ??= new AudioContext();
      const resumed = audio.resume();
      await unlockAudio(tvClip);
      await resumed;
      enableAudio.hidden = true;
      body.querySelector('audio')?.dispatchEvent(new Event('tv-sound-enabled'));
    } catch { message.textContent = 'El navegador no ha permitido activar el sonido.'; }
  }, 'secondary');
  function update(room) {
    const newPhase = room.phase !== state?.phase || room.questionId !== state?.questionId;
    state = room;
    surface.dataset.phase = room.phase;
    const title = room.title ?? 'El Gran Concurso de Navidad';
    heading.textContent = room.rehearsal ? 'Prueba · ' + title : room.phase === 'lobby' ? 'Bienvenido · ' + title : title;
    clock.set(room.remainingMs);
    if (message.textContent) message.textContent = '';
    const snapshot = JSON.stringify([room.phase, room.questionId, room.question, room.votes, room.ranking, room.tie, room.audioOn, room.publishedAt,
      room.phase === 'lobby' ? room.players : null]);
    if (snapshot === previous) return;
    previous = snapshot;
    audioRuns.get(tvClip)?.abort();
    body.querySelector('audio')?.pause();
    if (room.phase === 'lobby') {
      if (room.publishedAt === null) {
        body.replaceChildren(p('Sala en borrador. El QR aparecerá cuando el presentador la publique.'));
        return;
      }
      const online = room.players.filter(player => player.online !== false).length;
      if (!lobbyScreen) {
        lobbyTree = treeLights();
        lobbyScreen = el('div', { class: 'tv-access tv-lobby' },
          el('div', { class: 'tv-lobby-join' }, joinCard(code),
            el('div', { class: 'room-code' }, p('Código de sala'), el('strong', {}, code))),
          el('div', { class: 'tv-lobby-side' }, lobbyTree),
          el('section', { class: 'tv-lobby-ready', 'aria-label': 'Jugadores listos' }, lobbyCount, lobbyReady, lobbyRoster));
      }
      const ready = room.players.filter(player => player.ready && player.online !== false).length;
      lobbyCount.textContent = online ? ready + ' de ' + online + ' listos' : 'Esperando a los jugadores';
      lobbyReady.max = online || 1;
      lobbyReady.value = ready;
      lobbyReady.hidden = !online;
      const lights = room.players.filter(player => player.ready && player.online !== false).map(player => player.avatar).join(',');
      if (ornaments !== lights) {
        ornaments = lights;
        paintTreeLights(lobbyTree, room.players);
      }
      lobbyRoster.replaceChildren(...roster(room.players));
      if (!lobbyScreen.isConnected) body.replaceChildren(lobbyScreen);
    } else {
      const screen = gameDisplay(room);
      body.replaceChildren(screen);
      if (shouldShowMedia(room)) {
        const media = el('div', { class: 'question-media' });
        placeMedia(screen, media);
        showTvMedia(media, room, code, token, () => Boolean(audio && room.audioOn), message, tvClip);
      }
    }
    if (newPhase) {
      enterPhase(body);
      if (audio && room.audioOn && room.phase === 'reveal') ringChime(audio, 698, .046);
    }
  }
  surface.append(enableAudio, message);
  show(surface);
  try { update(await read()); }
  catch (error) { message.textContent = explain(error); }
  liveWatch(read, update, error => { message.textContent = explain(error); }, () => roomPollDelay(state?.phase), clock);
}

async function showTvMedia(target, room, code, token, soundAllowed, status, clip) {
  const sampleTime = performance.now();
  const question = room.question;
  const elapsed = () => Math.max(0, question.duration - room.remainingMs / 1000 + (performance.now() - sampleTime) / 1000);
  try {
    const files = await api('tv/media', { code, token });
    if (!target.isConnected) return;
    if (files.image) {
      const seconds = question?.imageSeconds;
      const timed = seconds > 0 && room.phase === 'question_open';
      const left = timed ? (seconds - elapsed()) * 1000 : Infinity;
      if (left > 0) {
        const picture = el('img', { src: files.image, alt: 'Imagen de la ronda', class: 'quiz-image' });
        target.append(picture);
        if (timed) setTimeout(() => picture.remove(), left);
      }
    }
    if (!files.audio) return;
    attachQuestionAudio(target, files.audio, question, elapsed, soundAllowed, true, clip);
  } catch (error) {
    if (target.isConnected) status.textContent = explain(error);
  }
}

async function unlockAudio(clip) {
  if (clip.isConnected) {
    clip.muted = true;
    const position = clip.currentTime;
    try { await clip.play(); }
    finally { clip.pause(); clip.currentTime = position; clip.muted = false; }
    return;
  }
  // A tiny silent PCM WAV unlocks the same media element later used for the questions.
  const silence = new Uint8Array([
    82,73,70,70,40,0,0,0,87,65,86,69,102,109,116,32,16,0,0,0,1,0,1,0,64,31,0,0,
    128,62,0,0,2,0,16,0,100,97,116,97,4,0,0,0,0,0,0,0
  ]);
  const url = URL.createObjectURL(new Blob([silence], { type: 'audio/wav' }));
  clip.src = url;
  try { await clip.play(); }
  finally {
    if (clip.src === url) { clip.pause(); clip.removeAttribute('src'); }
    URL.revokeObjectURL(url);
  }
}

const audioRuns = new WeakMap();
function attachQuestionAudio(target, url, question, elapsed, soundAllowed, timed = true, clip = el('audio')) {
  const start = question.audioStart ?? 0;
  const available = question.duration - audioReadSeconds;
  const limit = Math.min(question.audioSeconds || available, available);
  const endsAt = audioReadSeconds + limit;
  if (limit <= 0 || (timed && elapsed() >= endsAt)) return;
  audioRuns.get(clip)?.abort();
  const controller = new AbortController();
  audioRuns.set(clip, controller);
  const { signal } = controller;
  clip.src = url;
  clip.preload = 'auto';
  clip.controls = !timed;
  clip.setAttribute('aria-label', 'Clip musical de la pregunta');
  const play = () => {
    const playedFor = elapsed() - audioReadSeconds;
    if (signal.aborted || !clip.isConnected || !clip.paused || clip.readyState < 1 || playedFor < -.025 ||
      playedFor >= limit || !soundAllowed()) return;
    const position = start + Math.max(0, playedFor);
    if (position >= clip.duration) return;
    clip.currentTime = position;
    clip.play().catch(() => { if (clip.isConnected) clip.controls = true; });
  };
  clip.addEventListener('loadedmetadata', () => {
    if (!timed) clip.currentTime = Math.min(start, clip.duration);
    else play();
  }, { once: true, signal });
  clip.addEventListener('timeupdate', () => { if (clip.currentTime >= start + limit) clip.pause(); }, { signal });
  target.append(clip);
  if (!timed) return;
  clip.addEventListener('tv-sound-enabled', play, { signal });
  setTimeout(play, Math.max(0, (audioReadSeconds - elapsed()) * 1000));
  setTimeout(() => { if (!signal.aborted && clip.isConnected) { clip.pause(); clip.remove(); } }, (endsAt - elapsed()) * 1000);
}

function placeMedia(screen, media) {
  screen.insertBefore(media, screen.querySelector('.tv-answers'));
}

function shouldShowMedia(room) {
  return room.phase === 'observation' || (room.phase === 'question_open' && (room.question?.hasImage || room.question?.hasAudio));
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
  const content = el('div', { class: 'game-display', 'data-scene': room.phase });
  const question = room.question;
  if (room.phase === 'countdown') {
    content.append(treeLights(room.players, true), el('h2', {}, 'El concurso está a punto de empezar'));
    return content;
  }
  if (room.phase === 'reveal' && question) return resultsDisplay(question, room.votes);
  if (question) {
    const categoryNumber = categories.indexOf(question.category) + 1;
    if (categoryNumber) content.dataset.category = String(categoryNumber);
    content.append(el('div', { class: 'question-meta' },
      el('span', {}, question.category), el('span', {}, 'Pregunta ' + question.position),
      ...(typeof question.points === 'number' ? [el('span', {}, question.points + ' puntos')] : [])),
      el('h2', { class: 'question-title' }, question.prompt));
    content.append(el('div', { class: 'answer-grid tv-answers' }, ...letters.map((letter, index) =>
      el('div', { class: 'answer answer-' + letter.toLowerCase() },
        el('div', { class: 'tv-option' },
          el('span', { class: 'tv-option-key', 'aria-label': 'Opción ' + letter },
            answerMark(letter), el('span', { class: 'tv-letter', 'aria-hidden': 'true' }, letter)),
          el('strong', { class: 'tv-option-text' }, question.options[index]))))));
    return content;
  }
  content.append(el('h2', {}, phaseLabels[room.phase] ?? 'Esperando partida'));
  if (room.tie && room.phase.startsWith('tie_')) content.append(tieBoard(room.phase, room.tie));
  if (room.phase === 'final_podium' && room.ranking?.length) {
    const champions = room.ranking.filter(player => player.place === 1).map(player => player.name);
    content.append(el('div', { class: 'winner-spotlight' },
      el('div', { class: 'winner-sparks', 'aria-hidden': 'true' },
        ...Array.from({ length: 8 }, () => el('span', {}, '✧'))),
      p('¡Enhorabuena, ' + new Intl.ListFormat('es').format(champions) + '!', { class: 'winner-banner' })));
  }
  if (room.ranking) {
    content.append(rankingBoard(room.ranking, ['category_podium', 'final_podium'].includes(room.phase)));
  }
  if (room.phase === 'tie_pending') content.append(p('El presentador está eligiendo el minijuego.'));
  return content;
}

function resultsDisplay(question, votes = {}) {
  const total = letters.reduce((sum, letter) => sum + (votes?.[letter] ?? 0), 0);
  const countText = count => count === 1 ? '1 voto' : count + ' votos';
  return el('section', { class: 'round-results', 'aria-label': 'Resultados de la pregunta ' + question.position },
    p('Pregunta ' + question.position + ' · ' + countText(total) + ' en total', { class: 'results-kicker' }),
    el('h2', {}, 'Así ha sido la votación'),
    el('ul', { class: 'vote-chart' }, ...letters.map((letter, index) => {
      const count = votes?.[letter] ?? 0;
      const correct = question.correct === letter;
      return el('li', { class: 'vote-row vote-' + letter.toLowerCase() + (correct ? ' vote-correct' : '') },
        el('span', { class: 'vote-key', 'aria-label': 'Opción ' + letter }, letter),
        el('div', { class: 'vote-detail' },
          el('div', { class: 'vote-label' }, el('strong', {}, question.options[index]),
            ...(correct ? [el('span', { class: 'correct-tag' }, '✓ Correcta')] : [])),
          el('progress', { max: String(total || 1), value: String(count), 'aria-label': question.options[index] + ' · ' + countText(count) })),
        el('strong', { class: 'vote-count' }, countText(count)));
    })));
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
  const search = field('Buscar salas', { type: 'search', placeholder: 'Nombre o código' });
  const filter = chooser('Mostrar', [['all', 'Todas las salas'], ['games', 'Concursos'], ['rehearsals', 'Pruebas'], ['archived', 'Archivadas']]);
  const count = p('', { class: 'dashboard-count', role: 'status' });
  let currentRooms = games;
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
  async function reopen(room, edit) {
    try {
      await api('admin/reopen-rehearsal', { code: room.code, edit });
      location.href = page({ vista: 'control', sala: room.code, ...(edit ? { editar: '1' } : {}) });
    } catch (error) { onError(error); }
  }
  function roomCard(room) {
    const controls = page({ vista: 'control', sala: room.code });
    const actions = [
      link(room.archivedAt || room.publishedAt || room.phase !== 'lobby' ? 'Control de partida' : 'Preparar partida', controls, 'button primary'),
      link('Abrir pantalla TV', tvUrl(room), 'button secondary')
    ];
    if (room.publishedAt && room.phase === 'lobby') actions.push(copyLink(page({ sala: room.code }), status));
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
      start.disabled = !allReady(room) || !canStartWith(room, room.published);
      if (room.publishedAt) actions.unshift(start);
    }
    if (room.phase === 'stopped') {
      actions.unshift(button('Volver al inicio', () => reopen(room, false)),
        button('Configurar prueba', () => reopen(room, true), 'secondary'));
    }
    if (canDelete(room)) actions.push(button('Borrar sala', () => remove(room), 'danger'));
    const information = room.phase === 'lobby' && room.publishedAt ? readySummary(room) : null;
    return el('article', { class: 'room dashboard-room' },
      el('div', { class: 'room-card-head' },
        el('div', {}, p((room.rehearsal || room.practice ? 'Prueba' : 'Concurso') + ' · ' + room.code, { class: 'room-code-line' }),
          el('h2', {}, room.title ?? 'Sala ' + room.code)), roomStatus(room)),
      ...(information ? [p(information)] : []),
      el('div', { class: 'actions' }, ...actions),
      room.players.length ? el('ul', { class: 'roster' }, ...roster(room.players)) : p('Aún no hay participantes.'));
  }
  function renderRooms() {
    const picked = filter.select.value;
    const terms = search.input.value.trim().toLocaleLowerCase('es');
    const matching = currentRooms.filter(room => {
      if (terms && ![room.title, room.code].some(value => value?.toLocaleLowerCase('es').includes(terms))) return false;
      if (picked === 'archived') return Boolean(room.archivedAt);
      if (picked === 'rehearsals') return room.rehearsal || room.practice;
      if (picked === 'games') return !room.rehearsal && !room.practice;
      return true;
    });
    count.textContent = matching.length + (matching.length === 1 ? ' sala' : ' salas');
    rooms.replaceChildren(...(matching.length ? matching.map(roomCard) :
      [p(currentRooms.length ? 'No hay salas con ese filtro.' : 'Todavía no hay salas.', { class: 'dashboard-empty' })]));
  }
  function update(next) {
    const snapshot = JSON.stringify(next);
    if (snapshot === previous) return;
    previous = snapshot;
    currentRooms = next;
    renderRooms();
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
  search.input.addEventListener('input', renderRooms);
  filter.select.addEventListener('change', renderRooms);
  show(el('section', { class: 'panel dashboard' },
    el('div', { class: 'dashboard-head' },
      el('div', {}, p('Presentador · ' + presenter, { class: 'room-code-line' }), el('h1', {}, 'Panel del presentador')),
      el('div', { class: 'actions' }, create, logout)),
    el('div', { class: 'dashboard-tools' }, search.label, filter.label, count), status, rooms));
  update(games);
  watch(async () => ({ readVersion, rooms: await api('admin/games', {}) }), result => {
    if (!deleting && result.readVersion === readVersion) update(result.rooms);
  }, onError, 4500);
}

function canDelete(room) {
  return ['lobby', 'final_podium', 'stopped'].includes(room.phase);
}

function canStartWith(room, questions) {
  return room.rehearsal ? questions > 0 : questions === (room.practice ? 4 : 40);
}

function publishChecklist(openQuestion) {
  const heading = el('summary', {}, 'Revisión antes de publicar');
  const results = el('div', { class: 'publish-check-body' });
  const panel = el('details', { class: 'publish-check' }, heading, results);
  let lastQuestions;
  return {
    panel,
    update(room) {
      panel.hidden = room.phase !== 'lobby' || room.practice || room.rehearsal || Boolean(room.archivedAt);
      if (panel.hidden) return;
      const signature = JSON.stringify(room.questions);
      if (signature === lastQuestions) return;
      lastQuestions = signature;
      const ready = room.questions.filter(q => q.published);
      const topics = categories.map((name, index) => {
        const category = index + 1;
        const questions = ready.filter(q => q.category === category);
        const positions = new Set(questions.map(q => q.position));
        const missing = Array.from({ length: 10 }, (_, i) => i + 1).find(position => !positions.has(position));
        return el('li', {}, el('strong', {}, name), statusPill(questions.length + '/10', missing ? 'draft' : 'live'),
          ...(missing ? [button('Abrir pregunta ' + missing, () => openQuestion(category, missing), 'secondary')] : []));
      });
      const warnings = ready.flatMap(q => {
        const notes = [];
        if (q.category === 3 && !q.imagePath) notes.push('sin imagen');
        if (q.category === 4 && !q.audioPath) notes.push('sin audio');
        if (q.audioPath && q.responseSeconds <= audioReadSeconds) notes.push('el tiempo termina antes de que suene el audio');
        if (!notes.length) return [];
        const label = categories[q.category - 1] + ' · Pregunta ' + q.position + ' · ' + notes.join(' y ');
        return [el('li', {}, button(label, () => openQuestion(q.category, q.position), 'secondary'))];
      });
      heading.textContent = 'Revisión antes de publicar · ' + ready.length + '/40 listas';
      results.replaceChildren(el('ul', { class: 'publish-topics' }, ...topics),
        ...(warnings.length ? [p('Avisos opcionales'), el('ul', { class: 'publish-warnings' }, ...warnings)] : []));
    }
  };
}

function confirmDelete(room) {
  return window.confirm('¿Borrar «' + room.title + '» (sala ' + room.code +
    ')? Se cerrarán sus enlaces y dejará de aparecer en el panel.');
}

function numberField(label, min, max, initial, hint) {
  const control = field(label, { type: 'number', min, max, required: '', step: '1' }, hint);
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

function chooser(label, values, hint) {
  const select = el('select', {}, ...values.map(([value, name]) => el('option', { value }, name)));
  return { select, label: el('label', { class: 'field' }, label, select,
    ...(hint ? [el('small', { class: 'field-help' }, hint)] : [])) };
}

function editorGroup(title, ...children) {
  return el('fieldset', { class: 'editor-group' }, el('legend', {}, title), ...children);
}

function questionEditor(code, run, onError, onPreview, rehearseHere, createRehearsal) {
  const category = chooser('Categoría', categories.map((name, i) => [i + 1, name]),
    'Bloque en el que se juega la pregunta.');
  const position = chooser('Posición', Array.from({ length: 10 }, (_, i) => [i + 1, String(i + 1)]),
    'Orden dentro de la categoría.');
  const prompt = field('Enunciado', { maxlength: '280', placeholder: 'Escribe lo que aparecerá en la TV' });
  const options = letters.map(letter => {
    const option = field('Opción ' + letter, { maxlength: '140' });
    option.label.classList.add('editor-answer', 'editor-answer-' + letter.toLowerCase());
    return option;
  });
  const correct = chooser('Opción correcta', [['', 'Escoge una letra'], ...letters.map(letter => [letter, letter])],
    'La respuesta que da puntos y se marca al revelar el resultado.');
  const duration = numberField('Tiempo para responder', 5, 120, 20,
    'Segundos que tienen los jugadores desde que aparece la pregunta (5–120).');
  const imageMode = chooser('Visibilidad de la foto', [['full', 'Toda la pregunta'], ['timed', 'Desaparece durante la pregunta']],
    'La foto se muestra en la TV al abrirse la pregunta.');
  const imageTime = numberField('Ocultar la foto después de…', 1, 120, 5,
    'Segundos desde el inicio. La pregunta y las respuestas seguirán en pantalla.');
  const audioFrom = numberField('Inicio del fragmento', 0, 3600, 0,
    'Posición dentro del archivo. Con 30, el fragmento arranca desde el segundo 30 de la grabación. La TV espera 5 segundos desde que aparece la pregunta.');
  const audioMode = chooser('Duración del audio', [['full', 'Hasta cerrar la pregunta'], ['timed', 'Cortar después de unos segundos']],
    'El audio se corta al acabarse el archivo o cerrarse la pregunta. Con solo 5 segundos para responder, no queda tiempo de reproducción.');
  const audioLength = numberField('Cortar el audio después de…', 1, 120, 10,
    'Segundos de reproducción desde el inicio del fragmento.');
  const image = mediaField('Foto o imagen', 'image', markEdited);
  const audio = mediaField('Archivo de audio', 'audio', markEdited);
  const published = el('input', { type: 'checkbox' });
  const summary = p('');
  const unsaved = p('', { class: 'editor-change', role: 'status' });
  const slotbar = el('div', { class: 'question-slots', 'aria-label': 'Posiciones de la categoría' });
  const save = el('button', { type: 'submit', class: 'primary' }, 'Guardar pregunta');
  const rehearse = button('Ensayar aquí', rehearseHere, 'secondary');
  const publishFrom = button('Publicar prueba desde aquí', () => createRehearsal({
    category: Number(category.select.value), position: Number(position.select.value)
  }), 'secondary');
  const form = el('form', { class: 'question-editor' },
    editorGroup('Ubicación', el('div', { class: 'editor-row' }, category.label, position.label), slotbar),
    editorGroup('Pregunta y respuestas', prompt.label,
      el('div', { class: 'editor-row editor-options' }, ...options.map(option => option.label)), correct.label, duration.label),
    editorGroup('Imagen en la TV', image.section, imageMode.label, imageTime.label),
    editorGroup('Audio en la TV', audio.section, audioFrom.label, audioMode.label, audioLength.label),
    el('label', { class: 'publish-option' }, published, el('span', {}, 'Pregunta lista para jugar',
      el('small', { class: 'field-help' }, 'Incluye esta pregunta al publicar la sala. Puedes guardar una pregunta incompleta como borrador.'))), unsaved,
    el('div', { class: 'actions editor-actions' }, save, rehearse, publishFrom));
  const section = el('details', { class: 'admin-section' }, el('summary', {}, 'Banco de preguntas'), summary, form);
  let questions = [];
  let initialized = false;
  let edited = false;
  let loadedCategory;
  let loadedPosition;
  let slotsSnapshot;
  function markEdited() {
    edited = true;
    unsaved.textContent = 'Cambios sin guardar';
    notifyPreview();
  }
  function confirmDiscard() {
    return !save.disabled && (!edited || window.confirm('¿Cambiar de pregunta? Hay cambios sin guardar.'));
  }
  function beforeLeave(event) {
    if (edited) { event.preventDefault(); event.returnValue = ''; }
  }
  window.addEventListener('beforeunload', beforeLeave);
  const imageSeconds = () => imageMode.select.value === 'timed' ? Number(imageTime.input.value) || 1 : 0;
  const audioSeconds = () => audioMode.select.value === 'timed' ? Number(audioLength.input.value) || 1 : 0;
  function notifyPreview() {
    imageTime.label.hidden = imageTime.input.disabled = imageMode.select.value !== 'timed';
    audioLength.label.hidden = audioLength.input.disabled = audioMode.select.value !== 'timed';
    const categoryId = Number(category.select.value);
    publishFrom.disabled = edited || !questions.some(q => q.published && q.category === categoryId && q.position === Number(position.select.value));
    onPreview({
      category: categories[categoryId - 1], position: Number(position.select.value),
      prompt: prompt.input.value.trim() || 'Escribe tu pregunta en el editor',
      options: options.map(option => option.input.value.trim() || 'Escribe una opción'),
      correct: correct.select.value || null, duration: Number(duration.input.value) || 20,
      imageSeconds: imageSeconds(), audioStart: Number(audioFrom.input.value),
      audioSeconds: audioSeconds(), hasImage: image.hasFile(), hasAudio: audio.hasFile(),
      imageSource: image.source, audioSource: audio.source
    });
  }
  function showSlots() {
    const categoryId = Number(category.select.value);
    const states = Array.from({ length: 10 }, (_, index) =>
      questions.find(q => q.category === categoryId && q.position === index + 1));
    const snapshot = JSON.stringify([categoryId, position.select.value, states.map(q => q ? Boolean(q.published) : null)]);
    if (slotsSnapshot === snapshot) return;
    slotsSnapshot = snapshot;
    slotbar.replaceChildren(...states.map((existing, index) => {
      const number = index + 1;
      const control = button(String(number), () => {
        if (position.select.value === String(number) || !confirmDiscard()) return;
        position.select.value = String(number);
        loadQuestion();
      }, 'slot ' + (existing?.published ? 'slot-ready' : existing ? 'slot-draft' : ''));
      control.setAttribute('aria-label', 'Pregunta ' + number + (existing?.published ? ', lista' : existing ? ', borrador' : ', vacía'));
      control.setAttribute('aria-pressed', String(Number(position.select.value) === number));
      return control;
    }));
  }
  function loadQuestion() {
    loadedCategory = category.select.value;
    loadedPosition = position.select.value;
    edited = false;
    unsaved.textContent = '';
    const match = questions.find(q => q.category === Number(category.select.value) && q.position === Number(position.select.value));
    prompt.input.value = match?.prompt ?? '';
    options.forEach((option, i) => { option.input.value = match?.[letters[i].toLowerCase()] ?? ''; });
    correct.select.value = match?.correct ?? '';
    published.checked = Boolean(match?.published);
    duration.input.value = String(match?.responseSeconds ?? 20);
    imageMode.select.value = match?.imageSeconds > 0 ? 'timed' : 'full';
    imageTime.input.value = String(match?.imageSeconds || 5);
    audioFrom.input.value = String(match?.audioStart ?? 0);
    audioMode.select.value = match?.audioSeconds > 0 ? 'timed' : 'full';
    audioLength.input.value = String(match?.audioSeconds || 10);
    image.set(match?.imagePath ?? null);
    audio.set(match?.audioPath ?? null);
    showSlots();
    notifyPreview();
  }
  function switchQuestion() {
    if (confirmDiscard()) loadQuestion();
    else { category.select.value = loadedCategory; position.select.value = loadedPosition; }
  }
  category.select.addEventListener('change', switchQuestion);
  position.select.addEventListener('change', switchQuestion);
  form.addEventListener('input', event => {
    if (![category.select, position.select].includes(event.target) && event.target.type !== 'file') markEdited();
  });
  correct.select.addEventListener('change', markEdited);
  imageMode.select.addEventListener('change', markEdited);
  audioMode.select.addEventListener('change', markEdited);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const question = { category: Number(category.select.value), position: Number(position.select.value),
      prompt: prompt.input.value, correct: correct.select.value, published: published.checked,
      response_seconds: Number(duration.input.value), image_seconds: imageSeconds(),
      audio_seconds: audioSeconds(), audio_start: Number(audioFrom.input.value) };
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
    open(categoryId, questionPosition) {
      if (category.select.value === String(categoryId) && position.select.value === String(questionPosition)) {
        return true;
      }
      if (!confirmDiscard()) return false;
      category.select.value = String(categoryId);
      position.select.value = String(questionPosition);
      loadQuestion();
      return true;
    },
    focus() { prompt.input.focus(); },
    dispose() { image.dispose(); audio.dispose(); window.removeEventListener('beforeunload', beforeLeave); },
    update(room) {
      questions = room.questions;
      section.hidden = room.phase !== 'lobby' || room.practice;
      publishFrom.hidden = room.practice || room.rehearsal;
      summary.textContent = questions.filter(q => q.published).length + (room.rehearsal ? ' preguntas listas para la prueba' : ' de 40 preguntas listas para jugar');
      if (!initialized) { initialized = true; loadQuestion(); }
      else {
        showSlots();
        publishFrom.disabled = edited || !questions.some(q => q.published &&
          q.category === Number(category.select.value) && q.position === Number(position.select.value));
      }
    }
  };
}

function settingsEditor(run, onPreview) {
  const title = field('Nombre de la partida', { maxlength: '80', required: '' }, 'Aparece en la TV y en tu lista de salas.');
  const countdown = numberField('Cuenta atrás inicial', 3, 15, 5, 'Segundos entre pulsar Empezar y abrir la primera pregunta.');
  const reveal = numberField('Resultado de la pregunta', 3, 30, 9, 'Segundos que la TV muestra la respuesta correcta y el reparto de votos.');
  const ranking = numberField('Clasificación entre preguntas', 2, 20, 3, 'Segundos que se ven los puestos y puntos antes de continuar.');
  const podium = numberField('Podio de categoría', 4, 45, 9, 'Segundos que se muestran los tres primeros al terminar un bloque. El podio final queda en pantalla.');
  const tieObservation = numberField('Memorizar objetos', 3, 30, 8, 'Segundos para mirar los objetos antes de que desaparezca uno, en ese minijuego de desempate.');
  const tieAnswer = numberField('Responder al desempate', 5, 45, 15, 'Segundos para que respondan los jugadores empatados en el minijuego.');
  const duel = numberField('Duelo relámpago', 3, 30, 8, 'Segundos por intento si el minijuego todavía deja un empate.');
  const form = el('form', {}, editorGroup('Datos de la sala', title.label),
    editorGroup('Ritmo de la partida', countdown.label, reveal.label, ranking.label, podium.label),
    editorGroup('Desempates', tieObservation.label, tieAnswer.label, duel.label),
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
    ['countdown', 'Cuenta atrás'], ['question_open', 'Pregunta'],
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
  const device = chooser('Dispositivo', [['tv','TV'], ['mobile','Móvil']]);
  const play = button('Ensayar secuencia', toggle, 'secondary');
  const options = el('div', { class: 'preview-controls' }, device.label,
    el('label', { class: 'field' }, 'Momento de la partida', stageSelector), play);
  const mode = p('Vista previa de TV', { class: 'preview-label' });
  const rules = p('', { class: 'preview-timing' });
  const panel = el('section', { class: 'studio-preview', 'aria-label': 'Vista previa de la partida' },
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
      countdown: settings.countdown,
      question_open: question?.duration, reveal: settings.reveal, ranking: settings.ranking,
      category_podium: settings.podium, final_podium: 0
    }[stage] ?? 0;
  }
  function stop() {
    clearTimeout(interval);
    playing = false;
    play.textContent = 'Ensayar secuencia';
  }
  function tick() {
    const remaining = Math.max(0, Math.ceil((deadline - performance.now()) / 1000));
    timer.textContent = remaining ? String(remaining) : '';
    if (remaining) {
      interval = setTimeout(tick, Math.max(12, deadline - performance.now() - (remaining - 1) * 1000 + 2));
      return;
    }
    const next = stages[stages.findIndex(([value]) => value === demoStage) + 1];
    if (next) setStage(next[0]);
    else stop();
  }
  function selectMedia(content, source, kind) {
    if (!source) return;
    const questionElapsed = () => playing ? Math.max(0, question.duration - (deadline - performance.now()) / 1000) : 0;
    void source().then(url => {
      if (!content.isConnected || !url) return;
      if (kind === 'image') {
        const left = (question.imageSeconds - questionElapsed()) * 1000;
        if (playing && question.imageSeconds && left <= 0) return;
        const picture = el('img', { src: url, alt: 'Imagen de la ronda', class: 'quiz-image' });
        content.append(picture);
        if (playing && question.imageSeconds) setTimeout(() => picture.remove(), left);
        return;
      }
      attachQuestionAudio(content, url, question, questionElapsed, () => true, playing);
    }).catch(() => { if (content.isConnected) content.append(p('No se pudo cargar el archivo en la vista previa.')); });
  }
  function render() {
    if (!room) return;
    const demo = room.phase === 'lobby' && !room.archivedAt && (!room.rehearsal || !room.publishedAt);
    const mobile = demo && device.select.value === 'mobile';
    mode.textContent = demo ? (mobile ? 'Vista previa de móvil' : 'Vista previa de TV') + ' · Simulación privada' : 'Pantalla de TV';
    panel.classList.toggle('studio-phone-view', mobile);
    options.hidden = !demo;
    title.textContent = mobile ? 'Tu partida' : (demo ? settings.title : room.title)?.trim() || 'El Gran Concurso de Navidad';
    screen.querySelector('audio')?.pause();
    if (!demo) {
      stop();
      timer.textContent = room.remainingMs > 0 ? String(Math.ceil(room.remainingMs / 1000)) : '';
      rules.textContent = '';
      const content = room.phase === 'lobby' ? p(room.rehearsal && !room.archivedAt
        ? 'Abre la pantalla de TV para mostrar el QR de esta prueba.' : 'Sala archivada.') : gameDisplay(room);
      screen.replaceChildren(content);
      if (shouldShowMedia(room)) {
        const media = el('div', { class: 'question-media' });
        placeMedia(content, media);
        showTvMedia(media, room, room.code, screenKey, () => false, rules);
      }
      return;
    }
    stageSelector.value = demoStage;
    const secondsInStage = seconds(demoStage);
    if (!playing) timer.textContent = secondsInStage ? String(secondsInStage) : '';
    rules.textContent = demoStage === 'ranking' || demoStage.endsWith('podium') ? 'Clasificación con jugadores de ejemplo.' : '';
    if (mobile) {
      const sample = example[0];
      let stage = p(phaseLabels[demoStage]);
      if (demoStage === 'question_open') {
        stage = el('div', { class: 'answer-grid' }, ...letters.map(letter =>
          el('button', { type: 'button', class: 'answer answer-' + letter.toLowerCase(), disabled: '' },
            answerMark(letter), letter)));
      } else if (['reveal', 'ranking'].includes(demoStage)) {
        stage = playerResult({ status: 'correct', points: 100 });
      }
      screen.replaceChildren(el('div', { class: 'identity' }, emoji(sample.avatar), el('strong', {}, sample.name)), stage);
      rules.textContent = 'Vista de ejemplo de un jugador.';
      return;
    }
    let content;
    if (question && ['question_open', 'reveal'].includes(demoStage)) {
      const revealed = demoStage === 'reveal';
      content = gameDisplay({
        phase: demoStage, question: { ...question, correct: revealed ? question.correct : null },
        votes: revealed ? { A: 5, B: 3, C: 1, D: 1 } : null
      });
      if (revealed) rules.textContent = 'El gráfico muestra votos de ejemplo.';
      if (!revealed && (question.hasImage || question.hasAudio)) {
        const media = el('div', { class: 'question-media' });
        placeMedia(content, media);
        if (question.hasImage) selectMedia(media, question.imageSource, 'image');
        if (question.hasAudio && !revealed) selectMedia(media, question.audioSource, 'audio');
      }
      if (!revealed && question.hasImage && question.imageSeconds) {
        rules.textContent = 'La foto se oculta a los ' + question.imageSeconds + ' s o cuando termina la pregunta.';
      }
    } else {
      content = gameDisplay({ phase: demoStage, ranking: ['ranking', 'category_podium', 'final_podium'].includes(demoStage) ? example : null });
    }
    screen.replaceChildren(content);
  }
  function setStage(stage) {
    demoStage = stage;
    deadline = performance.now() + seconds(stage) * 1000;
    render();
    enterPhase(screen);
    if (playing) tick();
  }
  function toggle() {
    if (playing) { stop(); render(); return; }
    playFrom('countdown');
  }
  function playFrom(stage) {
    stop();
    playing = true;
    play.textContent = 'Detener ensayo';
    setStage(stage);
  }
  stageSelector.addEventListener('change', () => { stop(); setStage(stageSelector.value); });
  device.select.addEventListener('change', render);
  return {
    panel,
    stop,
    rehearseHere() { playFrom('question_open'); },
    question(value) { question = value; render(); },
    settings(value) { settings = value; render(); },
    update(value) {
      room = value;
      screenKey = value.screenKey;
      const key = JSON.stringify([value.phase, value.archivedAt, value.publishedAt, value.question, value.ranking, value.votes, value.tie]);
      if (key !== signature) { signature = key; render(); if (value.phase !== 'lobby') enterPhase(screen); }
      if (value.phase !== 'lobby') timer.textContent = value.remainingMs > 0 ? String(Math.ceil(value.remainingMs / 1000)) : '';
    }
  };
}

function controlScreen(code, presenter) {
  const status = notification();
  const toolbar = el('div', { class: 'actions' });
  const roomNote = p('', { class: 'room-mode-note' });
  const people = el('div', { class: 'studio-players', id: 'studio-players' });
  const stateTag = el('div', { class: 'studio-state' });
  const preview = tvPreview();
  const read = () => api('admin/control', { code, operation: 'state' });
  const editor = questionEditor(code, run, onError, preview.question, preview.rehearseHere, publishRehearsal);
  const checklist = publishChecklist((category, position) => {
    if (editor.open(category, position)) { showSection('questions'); editor.focus(); }
  });
  const settings = settingsEditor(run, preview.settings);
  editor.section.id = 'studio-questions';
  settings.section.id = 'studio-settings';
  const sections = { questions: editor.section, settings: settings.section, people };
  let selected = params.get('editar') === '1' ? 'settings' : 'questions';
  let tabButtons;
  const sectionNav = el('nav', { class: 'studio-nav', 'aria-label': 'Secciones del editor' });
  function showSection(section = selected) {
    selected = section;
    for (const [name, node] of Object.entries(sections)) {
      node.classList.toggle('studio-pane-active', name === section);
      tabButtons[name].setAttribute('aria-pressed', String(name === section));
    }
    if (section !== 'people') sections[section].open = true;
  }
  tabButtons = Object.fromEntries([
    ['questions','Preguntas'], ['settings','Configuración'], ['people','Jugadores']
  ].map(([name,label]) => {
    const control = button(label, () => showSection(name), 'studio-tab');
    control.setAttribute('aria-controls', sections[name].id);
    sectionNav.append(control);
    return [name,control];
  }));
  showSection();
  let busy = false;
  let version = 0;
  let previous;
  let currentPhase;
  let lastRoom;
  async function pollRoom() {
    if (lastRoom?.screenKey && !lastRoom.archivedAt && !['lobby', 'stopped', 'final_podium'].includes(lastRoom.phase)) {
      try {
        const live = await api('tv', { code, token: lastRoom.screenKey });
        if (live.phase !== 'lobby') return { ...lastRoom, ...live };
      } catch (error) {
        if (error.code !== 'ROOM_NOT_FOUND' && error.code !== 'TV_NOT_ALLOWED' && error.code !== 'INVALID_SCREEN') throw error;
      }
    }
    return read();
  }
  async function run(operation, question) {
    if (busy) return;
    if (operation === 'start' && !window.confirm('¿Empezar la partida de la sala ' + code + '?')) return;
    if (operation === 'archive' && !window.confirm('¿Archivar esta sala? Se cerrará el acceso de nuevos jugadores.')) return;
    if (operation === 'stop_rehearsal' && !window.confirm('¿Detener esta prueba? Podrás volver al inicio o configurarla.')) return;
    busy = true;
    version++;
    try {
      update(await api('admin/control', { code, operation, question }));
      if (operation === 'save_question') status.textContent = 'Pregunta guardada.';
      if (operation === 'settings') status.textContent = 'Configuración guardada.';
      if (operation === 'publish') status.textContent = 'Partida publicada. Ya puedes compartir el QR.';
      if (operation === 'archive') status.textContent = 'Sala archivada.';
      if (operation === 'restore') status.textContent = 'Sala recuperada.';
      if (operation === 'stop_rehearsal') status.textContent = 'Prueba detenida.';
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
  async function publishRehearsal(from) {
    if (busy) return;
    busy = true;
    version++;
    try {
      const rehearsal = await api('admin/rehearsal', { code, from });
      location.href = page({ vista: 'control', sala: rehearsal.code });
    } catch (error) { onError(error); }
    finally { busy = false; }
  }
  async function reopenRehearsal(edit) {
    if (busy) return;
    busy = true;
    version++;
    try {
      update(await api('admin/reopen-rehearsal', { code, edit }));
      if (edit) showSection('settings');
      status.textContent = edit ? 'Prueba en borrador. Publícala cuando esté lista.' : 'Prueba de nuevo en la sala de espera.';
    } catch (error) { onError(error); }
    finally { busy = false; }
  }
  function update(room) {
    lastRoom = room;
    currentPhase = room.phase;
    preview.update(room);
    const { remainingMs, ...snapshot } = room;
    const signature = JSON.stringify(snapshot);
    if (signature === previous) return;
    previous = signature;
    status.textContent = '';
    stateTag.replaceChildren(roomStatus(room));
    const actions = [link('Volver a salas', page({ vista: 'admin' })),
      link('Abrir pantalla TV', tvUrl(room), 'button secondary')];
    roomNote.textContent = room.rehearsal
      ? room.phase === 'stopped' ? 'Puedes regresar al inicio o despublicar la prueba para editarla.'
        : room.publishedAt ? 'Sala de prueba · Comparte su enlace o QR con los jugadores del ensayo.'
          : 'Prueba en borrador · Los jugadores podrán volver a entrar cuando la publiques.'
      : '';
    if (room.phase === 'lobby' && !room.archivedAt) {
      const start = button('Empezar partida', () => run('start'));
      const ready = room.questions.filter(question => question.published).length;
      const complete = canStartWith(room, ready);
      start.disabled = !allReady(room) || !complete;
      if (room.publishedAt) {
        actions.unshift(start);
        actions.push(link('Enlace de jugadores', page({ sala: code })));
        actions.push(copyLink(page({ sala: code }), status));
        actions.push(button('Volver a borrador', () => run('unpublish'), 'secondary'));
      } else {
        const publish = button('Publicar sala', () => run('publish'));
        publish.disabled = !complete;
        actions.unshift(publish);
      }
      if (!room.rehearsal && !room.practice) {
        const rehearsal = button('Publicar prueba', () => publishRehearsal(), complete ? 'secondary' : 'primary');
        rehearsal.disabled = ready === 0;
        if (complete) actions.push(rehearsal);
        else actions.unshift(rehearsal);
        roomNote.textContent = ready ? 'La prueba crea otra sala con las preguntas listas y su propio QR. Puedes seguir editando aquí.'
          : 'Para publicar una prueba, guarda al menos una pregunta marcada como lista para jugar.';
      }
      if (room.questions.length === 0) actions.push(button('Cargar 4 preguntas de prueba', () => run('practice'), 'secondary'));
    }
    if (remainingMs > 0) actions.push(button('Pausar', () => run('pause'), 'secondary'));
    if (room.phase === 'tie_pending') {
      actions.unshift(button('Encuentra las diferencias', () => run('tie_start', { mode: 'differences' })),
        button('El objeto desaparecido', () => run('tie_start', { mode: 'missing' })));
    }
    if (room.phase === 'paused') actions.push(button('Reanudar', () => run('resume')));
    if (room.phase === 'stopped') {
      actions.unshift(button('Volver al inicio', () => reopenRehearsal(false)),
        button('Configurar prueba', () => reopenRehearsal(true), 'secondary'));
    }
    if ((room.rehearsal || room.practice) && !['lobby', 'final_podium', 'stopped'].includes(room.phase)) {
      actions.push(button('STOP · Detener prueba', () => run('stop_rehearsal'), 'danger'));
    }
    if (room.archivedAt) {
      actions.push(button('Recuperar sala', () => run('restore')));
    } else {
      actions.push(button(room.audioOn ? 'Silenciar TV' : 'Activar audio TV', () => run('audio'), 'secondary'));
      if (!room.rehearsal && ['lobby', 'final_podium'].includes(room.phase)) {
        actions.push(button('Archivar sala', () => run('archive'), 'secondary'));
      }
    }
    if (canDelete(room)) actions.push(button('Borrar sala', () => remove(room), 'danger'));
    toolbar.replaceChildren(...actions);
    people.replaceChildren(el('h2', {}, 'Jugadores'), p(readySummary(room)),
      ...(room.players.length ? [el('ul', { class: 'roster' }, ...roster(room.players))] : [p('Todavía no hay jugadores en esta sala.')]));
    editor.update(room);
    checklist.update(room);
    settings.update(room);
    if (room.archivedAt || (room.rehearsal && room.publishedAt)) editor.section.hidden = settings.section.hidden = true;
    const canEdit = !editor.section.hidden || !settings.section.hidden;
    sectionNav.hidden = !canEdit;
    tabButtons.questions.hidden = editor.section.hidden;
    tabButtons.settings.hidden = settings.section.hidden;
    if (!canEdit) people.classList.add('studio-pane-active');
    else showSection(sections[selected].hidden ? (editor.section.hidden ? 'settings' : 'questions') : selected);
  }
  editor.section.hidden = true;
  editor.section.open = true;
  settings.section.hidden = true;
  settings.section.open = params.get('editar') === '1';
  show(el('section', { class: 'panel studio' }, el('div', { class: 'studio-head' },
    el('div', {}, p('Sala ' + code + ' · Presentador ' + presenter, { class: 'room-code-line' }),
      el('h1', {}, 'Control de partida')), stateTag), toolbar, roomNote, status,
    el('div', { class: 'studio-grid' }, preview.panel,
      el('aside', { class: 'studio-editor', 'aria-label': 'Configuración de la sala' },
        sectionNav, checklist.panel, settings.section, editor.section, people))));
  read().then(update, onError);
  watch(async () => ({ version, room: await pollRoom() }), result => {
    if (!busy && result.version === version) update(result.room);
  }, onError, () => roomPollDelay(currentPhase));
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
  if (view === 'control' && params.get('sala')) return enterAdmin([], presenter);
  try { enterAdmin(await api('admin/games', {}), presenter); }
  catch (error) {
    adminLogin(error.code === 'SESSION_EXPIRED' ? '' : explain(error));
  }
}

start().catch(error => show(panel('No se pudo abrir el concurso', p(explain(error)))));
