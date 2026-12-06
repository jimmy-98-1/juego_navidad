import { once } from 'node:events';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createApp } from '../server.mjs';

const config = {
  SUPABASE_URL: 'https://concurso.example',
  SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test',
  PRESENTER_APP_KEY: 'test-key',
  PRESENTER_SITE_USER_ID: 'owner',
  SECURE_COOKIES: 'true'
};

async function serve(t, env, backend) {
  const server = createApp(env, backend, req => req.headers.get('x-test-site-user'));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  return 'http://127.0.0.1:' + server.address().port;
}

function fakeSupabase() {
  const room = { code: 'ABC123', screenKey: 'a'.repeat(64), phase: 'lobby' };
  const players = new Map();
  let created = false;
  return (url, request) => {
    const path = new URL(url).pathname.split('/').pop();
    const input = JSON.parse(request.body);
    const reply = (data, status) => Response.json(data, { status });
    const error = (message, status = 400) => reply({ message }, status);
    const roster = () => [...players.values()];
    assert.equal(request.headers.apikey, config.SUPABASE_PUBLISHABLE_KEY);
    if (path === 'navidad_site_presenter') {
      assert.equal(input.app_key, config.PRESENTER_APP_KEY);
      if (input.operation === 'lobby') return reply({ code: created ? room.code : null });
      assert.equal(input.site_user, 'owner');
      if (input.operation === 'list') {
        return reply(created ? [{ ...room, players: roster().map(player => ({ ...player, online: true })) }] : []);
      }
      assert.equal(input.operation, 'create');
      assert.equal(input.display_name, 'Jimmy');
      created = true;
      return reply(room);
    }
    assert.equal(request.headers.Authorization, undefined);
    if (!created || input.room_code !== room.code) return error('ROOM_NOT_FOUND');
    if (path === 'navidad_tv_state') {
      if (input.screen_key !== room.screenKey) return error('ROOM_NOT_FOUND');
      return reply({ code: room.code, phase: room.phase, players: roster() });
    }
    const existing = players.get(input.player_key);
    if (existing) return reply(existing);
    if (path === 'navidad_player_state') return error('NOT_JOINED');
    if (roster().some(player => player.name.toLowerCase() === input.display_name.toLowerCase())) return error('NAME_TAKEN');
    const player = { name: input.display_name, avatar: input.avatar_choice, phase: room.phase };
    players.set(input.player_key, player);
    return reply(player);
  };
}

function post(base, route, payload, cookie, identity) {
  const headers = { 'Content-Type': 'application/json' };
  if (cookie) headers.Cookie = cookie;
  if (identity) headers['x-test-site-user'] = identity;
  return fetch(base + '/api/' + route, {
    method: 'POST', headers, body: JSON.stringify(payload)
  });
}

test('all three routes start without credentials and clearly report missing setup', async t => {
  const base = await serve(t, {}, () => assert.fail('Unexpected service call'));
  for (const route of ['/tv', '/jugar', '/admin']) {
    const response = await fetch(base + route);
    assert.equal(response.status, 200);
    assert.match(await response.text(), /El Gran Concurso de Navidad/);
    assert.match(response.headers.get('content-security-policy'), /script-src 'self'/);
  }
  assert.deepEqual(await (await fetch(base + '/api/status')).json(), { configured: false });
  assert.equal((await post(base, 'admin/login', { name: 'Jimmy' }, null, 'owner')).status, 503);
  assert.throws(() => createApp({ ...config, SUPABASE_PUBLISHABLE_KEY: 'sb_secret_test' }), /pública/);
});

test('12 concurrent players, presenter, TV, reconnection and an extra guest', async t => {
  const groupSize = 12;
  const base = await serve(t, config, fakeSupabase());
  assert.equal((await post(base, 'admin/create', { name: 'Jimmy' })).status, 403);
  const other = await post(base, 'admin/login', { name: 'Jimmy' }, null, 'guest');
  assert.equal(other.status, 403);
  assert.equal(other.headers.get('set-cookie'), null);
  const lobby = () => fetch(base + '/api/lobby', { headers: { 'x-test-site-user': 'owner' } });
  assert.equal((await fetch(base + '/api/lobby')).status, 403);
  assert.deepEqual(await (await lobby()).json(), { code: null });
  const login = await post(base, 'admin/login', { name: 'Jimmy' }, null, 'owner');
  assert.deepEqual(await login.json(), []);
  assert.equal(login.headers.get('set-cookie'), null);
  const { code, screenKey } = await (await post(base, 'admin/create', { name: 'Jimmy' }, null, 'owner')).json();
  assert.deepEqual(await (await lobby()).json(), { code });
  assert.equal((await post(base, 'tv', { code, token: 'b'.repeat(64) })).status, 404);
  assert.equal((await post(base, 'join', { code, name: 'Familiar', avatar: 'reno' })).status, 409);

  const cookies = await Promise.all(Array.from({ length: groupSize }, async () => {
    const player = await post(base, 'player', { code });
    assert.equal(player.status, 404);
    return player.headers.get('set-cookie').split(';')[0];
  }));
  assert.equal(new Set(cookies).size, groupSize);
  await Promise.all(cookies.map(async (cookie, index) => {
    const join = await post(base, 'join', { code, name: 'Familiar ' + index, avatar: 'reno' }, cookie);
    assert.equal(join.status, 200);
  }));

  const reload = await post(base, 'player', { code }, cookies[0]);
  assert.equal((await reload.json()).name, 'Familiar 0');
  assert.equal(reload.headers.get('set-cookie'), null);
  const extra = await post(base, 'player', { code });
  const duplicate = await post(base, 'join', {
    code, name: 'FAMILIAR 0', avatar: 'regalo'
  }, extra.headers.get('set-cookie').split(';')[0]);
  assert.equal((await duplicate.json()).code, 'NAME_TAKEN');
  assert.equal((await post(base, 'admin/create', { name: 'Jimmy' }, cookies[0])).status, 403);
  const [screen, panel, ...presence] = await Promise.all([
    post(base, 'tv', { code, token: screenKey }),
    post(base, 'admin/games', {}, null, 'owner'),
    ...cookies.map(cookie => post(base, 'player', { code }, cookie))
  ]);
  assert.ok(presence.every(response => response.ok));
  const screenData = await screen.json();
  assert.equal(screenData.players.length, groupSize);
  assert.equal(screenData.screenKey, undefined);
  assert.equal((await panel.json())[0].players.length, groupSize);
  const lateGuest = await post(base, 'join', { code, name: 'Invitado extra', avatar: 'regalo' },
    extra.headers.get('set-cookie').split(';')[0]);
  assert.equal(lateGuest.status, 200);
  const updatedScreen = await post(base, 'tv', { code, token: screenKey });
  assert.equal((await updatedScreen.json()).players.length, groupSize + 1);
});
