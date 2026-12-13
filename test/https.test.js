import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import https from 'node:https';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { createApp } from '../src/server/app.js';
import { makeEnv, silentLogger } from './helpers.js';

let env;
let server;
let ca;
let opensslMissing = false;

before(async () => {
  env = await makeEnv();
  const key = path.join(env.root, 'key.pem');
  const cert = path.join(env.root, 'cert.pem');
  try {
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert, '-days', '1', '-subj', '/CN=localhost', '-addext', 'subjectAltName=IP:127.0.0.1'], { stdio: 'ignore' });
  } catch {
    opensslMissing = true;
    return;
  }
  ca = fs.readFileSync(cert);
  env.config.server.tls = { pfxFile: '', certFile: cert, keyFile: key };
  server = createApp({ ...env, exporter: {}, logger: silentLogger, tlsOptions: { cert: ca, key: fs.readFileSync(key) } });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  await env.staff.create({ name: 'Kabba', pin: '4821', role: 'admin' });
});
after(async () => {
  if (server) await new Promise((r) => server.close(r));
  await env.cleanup();
});

function request(method, p, body) {
  return new Promise((resolve, reject) => {
    const req = https.request({ host: '127.0.0.1', port: server.address().port, path: p, method, ca, headers: { 'Content-Type': 'application/json' } }, (res) => {
      res.resume();
      res.on('end', () => resolve(res));
    });
    req.on('error', reject);
    req.end(body ? JSON.stringify(body) : undefined);
  });
}

test('serves over HTTPS and marks the staff cookie Secure', async (t) => {
  if (opensslMissing) return t.skip('openssl not installed');
  const health = await request('GET', '/api/health');
  assert.equal(health.statusCode, 200);
  const login = await request('POST', '/api/staff/login', { name: 'Kabba', pin: '4821' });
  assert.equal(login.statusCode, 200);
  assert.match(String(login.headers['set-cookie']), /; Secure;/);
});
