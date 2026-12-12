import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { createImporter, ImportSkipped, libraryPaths } from '../src/ingest/importer.js';
import { createHotFolderWatcher } from '../src/ingest/watcher.js';
import { makeEnv, makeJpeg, silentLogger } from './helpers.js';

let env;
let importFile;
beforeEach(async () => {
  env = await makeEnv();
  importFile = createImporter({ config: env.config, photos: env.photos, sessions: env.sessions, logger: silentLogger });
});
afterEach(async () => { await env.cleanup(); });

test('imports a JPEG into the active session with preview and thumb', async () => {
  const session = env.sessions.start('Test');
  const src = path.join(env.config.paths.hotFolder, 'DSC_0001.JPG');
  await fs.writeFile(src, await makeJpeg(3000, 2000));

  const { photo, duplicate } = await importFile(src);
  assert.equal(duplicate, false);
  assert.equal(photo.session_id, session.id);
  assert.equal(photo.width, 3000);
  assert.equal(photo.original_name, 'DSC_0001.JPG');

  const dirs = libraryPaths(env.config.paths.dataDir);
  for (const d of [dirs.originals, dirs.previews, dirs.thumbs]) {
    await fs.access(path.join(d, photo.stored_name));
  }
  await assert.rejects(fs.access(src), 'source should be removed from hot folder');
});

test('duplicate files are recognised and not stored twice', async () => {
  const buf = await makeJpeg();
  const a = path.join(env.config.paths.hotFolder, 'a.jpg');
  const b = path.join(env.config.paths.hotFolder, 'b.jpg');
  await fs.writeFile(a, buf);
  await fs.writeFile(b, buf);
  const first = await importFile(a);
  const second = await importFile(b);
  assert.equal(second.duplicate, true);
  assert.equal(second.photo.id, first.photo.id);
});

test('photos with no active session are left unassigned', async () => {
  const src = path.join(env.config.paths.hotFolder, 'x.jpg');
  await fs.writeFile(src, await makeJpeg());
  const { photo } = await importFile(src);
  assert.equal(photo.session_id, null);
  assert.equal(env.photos.listForSession(null).length, 1);
});

test('non-JPEG content with a .jpg name is rejected and quarantined', async () => {
  const src = path.join(env.config.paths.hotFolder, 'fake.jpg');
  await fs.writeFile(src, '<?php echo 1; ?>');
  await assert.rejects(importFile(src), ImportSkipped);
  const rejected = await fs.readdir(libraryPaths(env.config.paths.dataDir).rejected);
  assert.equal(rejected.length, 1);
});

test('RAW files are skipped and left in place', async () => {
  const src = path.join(env.config.paths.hotFolder, 'DSC_0001.NEF');
  await fs.writeFile(src, 'raw');
  await assert.rejects(importFile(src), ImportSkipped);
  await fs.access(src);
});

test('watcher imports files dropped into the hot folder', async () => {
  env.sessions.start();
  const watcher = createHotFolderWatcher({
    hotFolder: env.config.paths.hotFolder, importFile, stableChecks: 1, stableIntervalMs: 50, logger: silentLogger,
  });
  const imported = [];
  watcher.events.on('imported', (r) => imported.push(r));
  await watcher.start();
  await fs.writeFile(path.join(env.config.paths.hotFolder, 'live.jpg'), await makeJpeg());
  await fs.writeFile(path.join(env.config.paths.hotFolder, 'live.nef'), 'raw');

  const deadline = Date.now() + 5000;
  while (imported.length === 0 && Date.now() < deadline) await new Promise((r) => setTimeout(r, 50));
  await watcher.idle();
  await watcher.stop();
  assert.equal(imported.length, 1);
  assert.equal(imported[0].photo.original_name, 'live.jpg');
});
