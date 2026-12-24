import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateShotEffects, validateStageEffects } from '../scripts/shot-effects.mjs';

test('every shot effect matches its manifest', async () => { assert.ok(await validateShotEffects(fileURLToPath(new URL('..', import.meta.url))) >= 8800); });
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
  // How enemies are shown: their effects, buffs, projectiles and clip rates have to be known.
  const kit = { buffs: ['b'], birth: 'fly', death: 0, wears: { s1: ['fly'] }, shots: { Ring: 'p' }, casts: { Cast: { begin: 'Begin', rate: { begin: .4 }, start: [{ n: 'fly', end: 1 }], target: [{ n: 'fly' }], hit: ['fly'], main: ['fly'] } },
    strikes: { '*': { cast: [{ n: 'fly', late: 1 }], nearHit: ['fly'], groups: [['fly'], []] } }, deaths: { s1: 'fly' }, rebornIn: { s1: ['fly'] }, shows: { b: 0, c: 'fly' }, poses: { s1: { Idle: 'A' } }, rates: { s1: { Idle: .5 } } }, kits = kit => ({ ...manifest, kits: { units: { enemy_1: kit }, buffs: { b: { show: 'fly', start: ['fly'] } } } });
  await save(kits(kit)); assert.equal(await validateShotEffects(root), 1);
  for (const [wrong, why] of [[{ birth: 'gone' }, /Unknown effect of enemy_1/], [{ buffs: ['c'] }, /Unknown buff/], [{ shots: { Ring: 'q' } }, /Unknown projectile/], [{ casts: { Cast: { clip: 'A', main: ['gone'] } } }, /Unknown effect of enemy_1/], [{ casts: { Cast: { clip: 'A', rate: { begin: 1 } } } }, /clip rate/],
    [{ casts: { Cast: { clip: 'A', target: [{ n: 'gone' }] } } }, /Unknown effect of enemy_1/], [{ strikes: { '*': { groups: [['gone']] } } }, /Unknown effect of enemy_1/], [{ strikes: { '*': { after: ['fly'] } } }, /Unknown part of a strike/], [{ deaths: { s1: 'gone' } }, /Unknown effect/], [{ rebornIn: { s1: ['gone'] } }, /Unknown effect/], [{ shows: { b: 'gone' } }, /Unknown effect/], [{ rates: { s2: { Idle: 1 } } }, /clip rate/]]) { await save(kits({ ...kit, ...wrong })); await assert.rejects(validateShotEffects(root), why); }
  const other = async (node, more = {}) => save({ ...manifest, effects: { fly: await write('fly.json', JSON.stringify({ schemaVersion: 1, ...more, nodes: [node], meshes: { m: {} }, textures: { TX: picture } })) } });
  const part = { matrix: Array(12).fill(0), solid: { mesh: 'm', material: { map: 'TX', cut: { map: 'TX', amount: 0, edge: 1 } } } };
  await other({ ...part, paint: { tint: [[0, 1, 1, 1, 0], [1, 1, 1, 1, 1]] } }); assert.equal(await validateShotEffects(root), 1);
  await other({ ...part, shown: [[1, 0], [0, 1]] }); await assert.rejects(validateShotEffects(root), /Invalid shot clip/);
  await other({ ...part, solid: { mesh: 'm', material: { map: 'TX', wave: { map: 'gone' } } } }); await assert.rejects(validateShotEffects(root), /Missing shot picture/);
  // A beam names its width, colour and picture; an effect may say with which clips it shows.
  const beam = { matrix: Array(12).fill(0), line: { width: { c: [[0, 1]] }, color: [[0, 1, 1, 1, 1]], tile: 0, material: { map: 'TX' } } };
  await other(beam, { only: ['Idle'], cut: 1 }); assert.equal(await validateShotEffects(root), 1);
  await other({ ...beam, line: { ...beam.line, points: [[0, 0, 0]] } }); await assert.rejects(validateShotEffects(root), /Invalid beam/);
  await other({ ...beam, line: { ...beam.line, material: { map: 'gone' } } }); await assert.rejects(validateShotEffects(root), /Missing shot picture/);
  await other(part, { never: [] }); await assert.rejects(validateShotEffects(root), /Invalid clips/);
  await other(part);
  await write('extra.webp', 'x'); await assert.rejects(validateShotEffects(root), /Unlisted/);
  await rm(path.join(dir, 'extra.webp')); await write('tx.webp', 'changed'); await assert.rejects(validateShotEffects(root), /checksum/);
});
test('every stage effect matches its manifest, and a level names only known ones', async t => {
  assert.ok(await validateStageEffects(fileURLToPath(new URL('..', import.meta.url))) >= 137);
  const root = await mkdtemp(path.join(tmpdir(), 'stage-effects-')), dir = path.join(root, 'effects/stages/v');
  t.after(() => rm(root, { recursive: true }));
  await mkdir(dir, { recursive: true });
  const save = levels => writeFile(path.join(dir, 'manifest.json'), JSON.stringify({ schemaVersion: 1, version: 'v', provider: 'official-global-android', effects: {}, levels }));
  const haze = { from: [0, 0, 0], way: [0, 1, 0], far: 9, color: [1, 1, 1, 1] };
  await save({ a: { haze } }); assert.equal(await validateStageEffects(root), 0);
  await save({ a: { map: [['gone', 0, 0, 0]] } }); await assert.rejects(validateStageEffects(root), /Unknown effect of a/);
  await save({ a: { screen: 'gone' } }); await assert.rejects(validateStageEffects(root), /Unknown effect of a/);
  await save({ a: { haze: { ...haze, far: 0 } } }); await assert.rejects(validateStageEffects(root), /Invalid haze/);
});
