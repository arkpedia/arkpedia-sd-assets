import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateStageScenes } from '../scripts/stage-scenes.mjs';

test('every stage scene matches its manifest', async () => { assert.ok(await validateStageScenes(fileURLToPath(new URL('..', import.meta.url))) >= 414); });
test('changed, unlisted, missing and broken scenes are refused', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'scenes-')), dir = path.join(root, 'stages/scenes/v');
  t.after(() => rm(root, { recursive: true }));
  await mkdir(dir, { recursive: true });
  const write = async (name, data) => { await writeFile(path.join(dir, name), data); return { path: name, bytes: Buffer.byteLength(data), sha256: createHash('sha256').update(data).digest('hex') }; };
  const picture = await write('light.webp', 'picture'), blob = Buffer.alloc(24 + 18); blob.writeUInt16LE(1, 20); blob.writeUInt16LE(2, 22);
  const geometry = { ...await write('a.bin', gzipSync(blob)), unpacked: blob.length };
  const scene = { schemaVersion: 1, rows: 1, cols: 1, tileKeys: ['tile_road'], tiles: [[0]], heights: [[0]], lights: [{ map: 'light.webp', most: 1 }], materials: [{ kind: 'lit' }],
    meshes: [{ material: 0, light: 0, vertices: 3, position: [0, 2, 0, 0, 0, 1, 1, 1], index: [18, 3, 2] }], around: { side: 1, most: 1, at: 24 }, geometry, files: { 'light.webp': picture } };
  const save = async value => writeFile(path.join(dir, 'manifest.json'), JSON.stringify({ schemaVersion: 1, version: 'v', provider: 'official-global-android', scenes: { a: await write('a.json', JSON.stringify(value)) } }));
  const refused = async (value, why) => { await save(value); await assert.rejects(validateStageScenes(root), why); };
  await save(scene); assert.equal(await validateStageScenes(root), 1);
  await refused({ ...scene, tiles: [[1]] }, /Invalid scene/);
  await refused({ ...scene, lights: [{ map: 'gone.webp' }] }, /Missing scene light/);
  await refused({ ...scene, materials: [{ kind: 'lit', relief: 'gone.webp' }] }, /Missing scene picture/);
  await refused({ ...scene, meshes: [{ ...scene.meshes[0], vertices: 2 }] }, /Invalid scene index/);
  await refused({ ...scene, meshes: [{ ...scene.meshes[0], position: [30, 2, 0, 0, 0, 1, 1, 1] }] }, /out of range/);
  await refused({ ...scene, around: { side: 2, most: 1, at: 24 } }, /out of range/);
  await save(scene); await write('extra.webp', 'x'); await assert.rejects(validateStageScenes(root), /Unlisted/);
  await rm(path.join(dir, 'extra.webp')); await write('light.webp', 'changed'); await assert.rejects(validateStageScenes(root), /checksum/);
});
