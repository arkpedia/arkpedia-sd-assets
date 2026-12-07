import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

export const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

export function safePath(value) {
  if (typeof value !== 'string' || !value || value.includes('\\') || value.includes('\0') ||
      value.split('/').some((part) => !part || part === '.' || part === '..') ||
      /[\r\n?#:%]/.test(value)) throw new Error(`Unsafe relative path: ${value}`);
  return value;
}

export function component(value) {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(value)) {
    throw new Error(`Invalid model identifier: ${value}`);
  }
  return value;
}

/** A page starts at the beginning or after a blank line. Region metadata follows it. */
export function atlasPages(text) {
  const pages = [...text.replace(/^\uFEFF/, '').replace(/\r/g, '').trimStart().matchAll(/(?:^|\n\s*\n)([^\n]+)\n(?=(?:size|format|filter|repeat|pma)\s*:)/g)]
    .map((match) => safePath(match[1].trim()));
  if (!pages.length || new Set(pages).size !== pages.length || pages.some((p) => !/\.png$/i.test(p))) {
    throw new Error('Atlas must declare unique PNG texture pages');
  }
  return pages;
}

/** Read only the two strings in the Spine binary header; this is not a skeleton decoder. */
export function spineVersion(bytes) {
  let offset = 0;
  const string = () => {
    let length = 0;
    let shift = 0;
    let byte;
    do {
      if (offset >= bytes.length || shift > 28) throw new Error('Invalid Spine header');
      byte = bytes[offset++];
      length += (byte & 127) * 2 ** shift;
      shift += 7;
    } while (byte & 128);
    if (length < 2 || offset + length - 1 > bytes.length) throw new Error('Invalid Spine header string');
    const result = bytes.subarray(offset, offset + length - 1).toString('utf8');
    offset += length - 1;
    return result;
  };
  string(); // skeleton hash
  const version = string();
  if (!/^\d+\.\d+(?:\.\d+)?$/.test(version)) throw new Error(`Unrecognized Spine version: ${version}`);
  return version;
}

/** Whether a path names a skeleton file: Spine binary (.skel) or the JSON export a few original bodies ship as (.json). */
export const isSkeletonFile = name => /\.(?:skel|json)$/.test(name);

/**
 * The Spine version of a skeleton file. The extension must tell the truth about the content,
 * because a player picks its parser by extension: JSON under .skel, or binary under .json, is refused.
 */
export function skeletonVersion(name, bytes) {
  let at = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 3 : 0;
  while (at < bytes.length && [0x20, 0x09, 0x0a, 0x0d].includes(bytes[at])) at++;
  const json = bytes[at] === 0x7b;
  if (name.endsWith('.skel')) {
    if (json) throw new Error('Spine JSON skeleton stored as .skel');
    return spineVersion(bytes);
  }
  if (!name.endsWith('.json')) throw new Error('Unknown skeleton file type');
  if (!json) throw new Error('Skeleton stored as .json is not Spine JSON');
  let data;
  try { data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); } catch { throw new Error('Invalid Spine JSON skeleton'); }
  const version = data?.skeleton?.spine;
  if (!Array.isArray(data.bones) || typeof version !== 'string' || !/^\d+\.\d+(?:\.\d+)?$/.test(version))
    throw new Error('Unrecognized Spine JSON skeleton');
  return version;
}

export function fileRecord(relativePath, bytes) {
  return { path: safePath(relativePath), bytes: bytes.length, sha256: sha256(bytes) };
}

/** Model identity is pinned either to a Git tree or to the verified original bundle bytes. */
export function modelPrefix(key, source) {
  if (source?.kind === 'assetbundle') {
    const b = source.bundle;
    if (!b || !/^[a-f0-9]{64}$/.test(b.sha256) || !/^[a-f0-9]{32}$/.test(b.md5)
      || !Number.isSafeInteger(b.bytes) || b.bytes <= 0
      || !/^[a-z0-9_-]+$/i.test(b.resourceVersion)) throw new Error(`${key}: missing verified original bundle`);
    const url = new URL(b.url);
    safePath(b.path);
    const client = b.client ?? 'global';
    if (!['global', 'cn'].includes(client) || (source.key != null && source.key !== `${client}-client`))
      throw new Error(`${key}: invalid original client identity`);
    if (client === 'cn') {
      const archive = encodeURIComponent(b.path.replaceAll('/', '_').replace(/\.ab$/, '.dat'));
      const expected = `https://ak.hycdn.cn/assetbundle/official/Android/assets/${b.resourceVersion}/${archive}`;
      if (source.key !== 'cn-client' || !b.path.endsWith('.ab') || url.href !== expected)
        throw new Error(`${key}: invalid original CN bundle URL`);
    } else if (url.protocol !== 'https:' || url.hostname !== 'ark-us-static-online.yo-star.com'
      || !url.pathname.includes(`/${b.resourceVersion}/`)) throw new Error(`${key}: invalid original bundle URL`);
    return `models/${key}/${b.sha256}/`;
  }
  if (!source || !/^[\w-]+\/[\w.-]+$/.test(source.repository) || !/^[a-f0-9]{40}$/.test(source.commit))
    throw new Error(`${key}: missing pinned source`);
  return `models/${key}/${source.commit}/`;
}

export async function validateManifest(manifest, root) {
  if (manifest.schemaVersion !== 1 || !manifest.models || Array.isArray(manifest.models) || typeof manifest.models !== 'object') {
    throw new Error('Expected SD manifest schemaVersion 1');
  }
  for (const [key, model] of Object.entries(manifest.models)) {
    if (!['operator', 'enemy', 'device'].includes(model.kind) || !['front', 'back', 'walk', 'default', 'down'].includes(model.facing)
      || model.kind === 'device' && (!model.id?.startsWith('trap_') || model.facing !== 'default')) throw new Error(`${key}: invalid kind or facing`);
    if (key !== `${model.kind}/${component(model.id)}/${component(model.variant)}/${model.facing}`) throw new Error(`${key}: identity mismatch`);
    const source = model.source;
    if (model.facing === 'down' && (model.kind !== 'operator' || !model.id.startsWith('token_')
      || source?.kind !== 'assetbundle' || source.facingAlias
      || ['skeletonAnimationPathId', 'skeletonDataAssetPathId', 'textAssetPathId'].some(name =>
        typeof source.originalPathIds?.[name] !== 'string'
        || !/^-?[1-9]\d*$/.test(source.originalPathIds[name]))))
      throw new Error(`${key}: down facing requires an original token skeleton chain`);
    let prefix = modelPrefix(key, source);
    if (model.assetAlias != null) {
      const original = manifest.models[model.assetAlias];
      if (typeof model.assetAlias !== 'string' || !original || model.assetAlias === key || original.assetAlias
        || !['enemy', 'device'].includes(model.kind) || original.kind !== model.kind || model.avatar
        || model.spineVersion !== original.spineVersion || model.premultipliedAlpha !== original.premultipliedAlpha
        || JSON.stringify([model.skeleton,model.atlas,model.textures]) !== JSON.stringify([original.skeleton,original.atlas,original.textures]))
        throw new Error(`${key}: invalid shared enemy body alias`);
      prefix = modelPrefix(model.assetAlias, original.source);
    }
    safePath(source.directory);
    if (!/^\d+\.\d+(?:\.\d+)?$/.test(model.spineVersion)) throw new Error(`${key}: missing Spine version`);
    if (!Array.isArray(model.textures) || !model.textures.length) throw new Error(`${key}: missing textures`);
    const files = [model.skeleton, model.atlas, ...model.textures, ...(model.avatar ? [model.avatar] : [])];
    if (files.some((file) => !file || typeof file.path !== 'string') || new Set(files.map((file) => file.path)).size !== files.length) throw new Error(`${key}: duplicate or missing files`);
    for (const file of files) {
      safePath(file.path);
      if (!file.path.startsWith(prefix) || !/^[a-f0-9]{64}$/.test(file.sha256) || !Number.isSafeInteger(file.bytes) || file.bytes <= 0) throw new Error(`${key}: invalid file record`);
      const bytes = await readFile(path.join(root, file.path));
      if (bytes.length !== file.bytes || sha256(bytes) !== file.sha256) throw new Error(`${key}: corrupt file ${file.path}`);
    }
    if (!isSkeletonFile(model.skeleton.path) || !model.atlas.path.endsWith('.atlas')) throw new Error(`${key}: incorrect file type`);
    let version;
    try { version = skeletonVersion(model.skeleton.path, await readFile(path.join(root, model.skeleton.path))); }
    catch (error) { throw new Error(`${key}: ${error.message}`); }
    if (version !== model.spineVersion) throw new Error(`${key}: incorrect skeleton version`);
    const atlas = await readFile(path.join(root, model.atlas.path), 'utf8');
    const expected = atlasPages(atlas).map((page) => `${path.posix.dirname(model.atlas.path)}/${page}`).sort();
    const actual = model.textures.map((file) => file.path).sort();
    if (JSON.stringify(expected) !== JSON.stringify(actual)) throw new Error(`${key}: atlas texture pages do not match manifest`);
  }
  if (manifest.websiteSkins !== undefined) {
    if (!manifest.websiteSkins || Array.isArray(manifest.websiteSkins) || typeof manifest.websiteSkins !== 'object') throw new Error('Invalid website skin catalogue');
    for (const [skin, facings] of Object.entries(manifest.websiteSkins)) {
      if (!/^char_[\w]+(?:@[\w]+)?#\d+\+?$/.test(skin) || !facings || Array.isArray(facings) || typeof facings !== 'object'
        || (!facings.front && !facings.back)) throw new Error(`Invalid website skin: ${skin}`);
      for (const [facing, key] of Object.entries(facings)) {
        if (!['front', 'back', 'walk'].includes(facing) || !manifest.models[key] || manifest.models[key].kind !== 'operator') throw new Error(`${skin}: missing ${facing} model ${key}`);
      }
    }
  }
  if (manifest.websiteDefaultSkins !== undefined) {
    const defaults = manifest.websiteDefaultSkins;
    if (!defaults || Array.isArray(defaults) || typeof defaults !== 'object') throw new Error('Invalid website default skins');
    for (const [id, skin] of Object.entries(defaults)) {
      component(id);
      if (!id.startsWith('char_') || typeof skin !== 'string' || !skin.startsWith(`${id}#`) || !manifest.websiteSkins?.[skin]) throw new Error(`${id}: missing native default skin`);
      for (const [facing, key] of Object.entries(manifest.websiteSkins[skin])) {
        if (facing === 'walk') continue; // Native building references may intentionally share the base character.
        const model = manifest.models[key];
        if (model.id !== id || typeof model.premultipliedAlpha !== 'boolean') throw new Error(`${id}: default skin must use its own reviewed battle model`);
      }
    }
  }
}
