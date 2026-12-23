// Stage scenes are game artwork; this validation code is MIT-licensed.
import { readFile, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import path from 'node:path';

const AXES = { position: 3, uv: 2, uv1: 2, normal: 3, colour: 4 };
/** Checks every stages/scenes/<client version>/manifest.json, its scenes, their meshes and pictures. Returns the count. */
export async function validateStageScenes(root) {
  const base = path.join(root, 'stages/scenes');
  let count = 0;
  for (const version of await readdir(base)) {
    const manifest = JSON.parse(await readFile(path.join(base, version, 'manifest.json'), 'utf8'));
    if (manifest.schemaVersion !== 1 || manifest.version !== version || manifest.provider !== 'official-global-android') throw Error('Invalid scene manifest');
    const used = new Map([['manifest.json', '']]);
    const checked = async entry => {
      if (!/^[A-Za-z0-9_-]+\.(json|webp|bin)$/.test(entry?.path ?? '')) throw Error('Invalid scene file reference');
      // Scenes share pictures: each is read once, but every reference to it has to agree.
      if (used.has(entry.path)) { if (used.get(entry.path) !== entry.sha256) throw Error(`Scene checksum mismatch: ${entry.path}`); return null; }
      const bytes = await readFile(path.join(base, version, entry.path));
      if (bytes.length !== entry.bytes || createHash('sha256').update(bytes).digest('hex') !== entry.sha256) throw Error(`Scene checksum mismatch: ${entry.path}`);
      used.set(entry.path, entry.sha256);
      return bytes;
    };
    for (const [level, entry] of Object.entries(manifest.scenes)) {
      const scene = JSON.parse(await checked(entry)), blob = gunzipSync(await checked(scene.geometry));
      if (scene.schemaVersion !== 1 || !scene.meshes?.length || scene.tiles.length !== scene.rows || scene.heights.length !== scene.rows
        || [...scene.tiles, ...scene.heights].some(row => row.length !== scene.cols) || scene.tiles.flat().some(tile => !scene.tileKeys[tile])) throw Error(`Invalid scene: ${level}`);
      if (blob.length !== scene.geometry.unpacked) throw Error(`Incomplete scene geometry: ${level}`);
      for (const picture of Object.values(scene.files)) await checked(picture);
      for (const material of scene.materials) for (const key of ['map', 'map2', 'metalMap', 'relief', 'glowMap']) if (material[key] && !scene.files[material[key]]) throw Error(`Missing scene picture: ${level}`);
      for (const light of scene.lights) if (!scene.files[light.map] || light.shade && !scene.files[light.shade]) throw Error(`Missing scene light: ${level}`);
      const inside = (at, bytes) => { if (!Number.isInteger(at) || at < 0 || at + bytes > blob.length) throw Error(`Scene geometry out of range: ${level}`); };
      for (const mesh of scene.meshes) {
        if (!scene.materials[mesh.material] || mesh.light !== undefined && !scene.lights[mesh.light] || !mesh.position) throw Error(`Invalid scene mesh: ${level}`);
        for (const [name, axes] of Object.entries(AXES)) if (mesh[name]) {
          const [at, size, ...range] = mesh[name];
          if (![1, 2].includes(size) || at % size || range.length !== 2 * axes || !range.every(Number.isFinite)) throw Error(`Invalid scene mesh: ${level}`);
          inside(at, mesh.vertices * axes * size);
        }
        const [at, length, size] = mesh.index; if (![2, 4].includes(size) || at % size || length % 3) throw Error(`Invalid scene mesh: ${level}`);
        inside(at, length * size);
        for (let i = 0; i < length; i++) if ((size === 4 ? blob.readUInt32LE(at + i * 4) : blob.readUInt16LE(at + i * 2)) >= mesh.vertices) throw Error(`Invalid scene index: ${level}`);
      }
      if (scene.around) { let bytes = 0; for (let side = scene.around.side; side; side >>= 1) bytes += side * side * 18; inside(scene.around.at, bytes); }
      count++;
    }
    for (const file of await readdir(path.join(base, version))) if (!used.has(file)) throw Error(`Unlisted scene file: ${file}`);
  }
  return count;
}
