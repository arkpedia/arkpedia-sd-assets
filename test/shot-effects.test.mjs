import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateShotEffects } from '../scripts/shot-effects.mjs';

test('every shot effect matches its manifest', async () => { assert.ok(await validateShotEffects(fileURLToPath(new URL('..', import.meta.url))) >= 6900); });
test('a changed, an unlisted and an unknown file are refused', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'shots-')), dir = path.join(root, 'effects/shots/v');
  t.after(() => rm(root, { recursive: true }));
  await mkdir(dir, { recursive: true });
  const write = async (name, text) => { await writeFile(path.join(dir, name), text); return { path: name, bytes: Buffer.byteLength(text), sha256: createHash('sha256').update(text).digest('hex') }; };
  const picture = await write('tx.webp', 'picture');
  const effect = await write('fly.json', JSON.stringify({ schemaVersion: 1, nodes: [{ matrix: Array(12).fill(0), solid: { mesh: 'm', material: { map: 'TX' } } }], meshes: { m: {} }, textures: { TX: picture } }));
  const manifest = { schemaVersion: 1, version: 'v', provider: 'official-global-android', units: { char_1: { attack: 'p' } }, projectiles: { p: { fly: 'fly' } }, effects: { fly: effect } };
  const save = value => writeFile(path.join(dir, 'manifest.json'), JSON.stringify(value));
  await save(manifest); assert.equal(await validateShotEffects(root), 1);
  await save({ ...manifest, projectiles: { p: { fly: 'other' } } }); await assert.rejects(validateShotEffects(root), /Unknown effect/);
  await save({ ...manifest, units: { char_1: { attack: 'q' } } }); await assert.rejects(validateShotEffects(root), /Unknown projectile/);
  const acted = { ...manifest, acts: { char_1: { attack: { cast: [{ n: ['fly', 'fly', 'fly', 'fly'], late: 1 }] } } }, skills: { skchr_1_1: { buff: ['fly'] } } };
  await save(acted); assert.equal(await validateShotEffects(root), 1);
  await save({ ...acted, skills: { skchr_1_1: { buff: ['gone'] } } }); await assert.rejects(validateShotEffects(root), /Unknown effect of skchr_1_1/);
  await save(manifest); await write('extra.webp', 'x'); await assert.rejects(validateShotEffects(root), /Unlisted/);
  await rm(path.join(dir, 'extra.webp')); await write('tx.webp', 'changed'); await assert.rejects(validateShotEffects(root), /checksum/);
});
