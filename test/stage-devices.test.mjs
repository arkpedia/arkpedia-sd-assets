import test from 'node:test';
import assert from 'node:assert/strict';
import { cp, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateStageDevices } from '../scripts/stage-devices.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
test('every stage device model matches its manifest', async () => { assert.ok(await validateStageDevices(root) >= 18); });
test('a changed or an unlisted file is refused', async t => {
  const copy = await mkdtemp(path.join(tmpdir(), 'devices-'));
  t.after(() => rm(copy, { recursive: true }));
  await cp(path.join(root, 'stages/devices'), path.join(copy, 'stages/devices'), { recursive: true });
  const [version] = await readdir(path.join(copy, 'stages/devices')), dir = path.join(copy, 'stages/devices', version);
  await writeFile(path.join(dir, 'extra.webp'), 'x');
  await assert.rejects(validateStageDevices(copy), /Unlisted/);
  await rm(path.join(dir, 'extra.webp'));
  const file = path.join(dir, 'trap_007_ballis.json');
  await writeFile(file, (await readFile(file, 'utf8')).replace('ballis', 'balls'));
  await assert.rejects(validateStageDevices(copy), /checksum/);
});
