import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { sanitizeLabel } from '../src/services/sessions.js';
import { makeEnv } from './helpers.js';

let env;
before(async () => { env = await makeEnv(); });
after(async () => { await env.cleanup(); });

test('starting a session closes the previous one and numbers codes per day', () => {
  const day = new Date(2026, 11, 12, 10);
  const a = env.sessions.start('Smith family', day);
  const b = env.sessions.start(undefined, day);
  assert.equal(a.code, 'S20261212-001');
  assert.equal(b.code, 'S20261212-002');
  assert.equal(env.sessions.get(a.id).status, 'closed');
  assert.equal(env.sessions.getActive().id, b.id);
});

test('closing an already closed session is a 404', () => {
  const s = env.sessions.getActive();
  env.sessions.close(s.id);
  assert.equal(env.sessions.getActive(), null);
  assert.throws(() => env.sessions.close(s.id), { status: 404 });
});

test('labels are sanitised', () => {
  assert.equal(sanitizeLabel('  Jane\u0000  Doe\n '), 'Jane Doe');
  assert.equal(sanitizeLabel('   '), null);
  assert.equal(sanitizeLabel('x'.repeat(200)).length, 80);
  assert.throws(() => sanitizeLabel(42));
});
