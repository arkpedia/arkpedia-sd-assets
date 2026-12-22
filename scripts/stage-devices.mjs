// Stage device models are game artwork; this validation code is MIT-licensed.
import { readFile, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';

/** Checks every stages/devices/<client version>/manifest.json, its model files and their textures. Returns the count. */
export async function validateStageDevices(root) {
  const base = path.join(root, 'stages/devices');
  let count = 0;
  for (const version of await readdir(base)) {
    const manifest = JSON.parse(await readFile(path.join(base, version, 'manifest.json'), 'utf8'));
    if (manifest.schemaVersion !== 1 || manifest.version !== version || manifest.provider !== 'official-global-android') throw Error('Invalid device manifest');
    const used = new Set(['manifest.json']);
    const checked = async entry => {
      if (!/^[a-z0-9_]+\.(json|webp)$/.test(entry?.path ?? '')) throw Error('Invalid device file reference');
      const bytes = await readFile(path.join(base, version, entry.path));
      if (bytes.length !== entry.bytes || createHash('sha256').update(bytes).digest('hex') !== entry.sha256) throw Error(`Device checksum mismatch: ${entry.path}`);
      used.add(entry.path);
      return bytes;
    };
    for (const [id, entry] of Object.entries(manifest.devices)) {
      const model = JSON.parse(await checked(entry));
      if (model.schemaVersion !== 1 || model.device !== id || !model.meshes?.length) throw Error(`Invalid device model: ${id}`);
      for (const texture of Object.values(model.textures)) await checked(texture);
      for (const mesh of model.meshes) {
        const length = name => Buffer.from(mesh[name], 'base64').length;
        if (length('position') !== mesh.vertices * 12 || length('normal') !== mesh.vertices * 12 || length('uv') !== mesh.vertices * 8) throw Error(`Invalid device geometry: ${id}`);
        const bytes = Buffer.from(mesh.index, 'base64'), index = new Uint16Array(Uint8Array.from(bytes).buffer);
        if (!index.length || index.length % 3 || index.some(i => i >= mesh.vertices)) throw Error(`Invalid device triangle: ${id}`);
        for (const name of [mesh.map, mesh.emissiveMap]) if (name && !model.textures[name]) throw Error(`Missing device texture: ${id}`);
      }
      count++;
    }
    for (const file of await readdir(path.join(base, version))) if (!used.has(file)) throw Error(`Unlisted device file: ${file}`);
  }
  return count;
}
