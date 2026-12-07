import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { atlasPages, safePath, fileRecord, skeletonVersion, spineVersion, validateManifest } from '../scripts/manifest.mjs';

const header = (...strings) => Buffer.concat(strings.map((string) => Buffer.concat([Buffer.from([Buffer.byteLength(string) + 1]), Buffer.from(string)])));

test('atlas pages exclude named regions and preserve multiple pages', () => {
  const atlas = '\nfirst.png\nsize: 128,128\nformat: RGBA8888\nregion.png\n  rotate: false\n  xy: 0,0\n\nsecond.png\nsize: 128,128\nfilter: Linear,Linear\nregion2\n  bounds: 0,0,1,1\n';
  assert.deepEqual(atlasPages(atlas), ['first.png', 'second.png']);
  assert.deepEqual(atlasPages(atlas.replaceAll('\n', '\r\n')), ['first.png', 'second.png']);
  assert.throws(() => atlasPages('\n../outside.png\nsize: 1,1\n'));
  assert.throws(() => atlasPages('page.png\nsize: 1,1\n\npage.png\nsize: 1,1\n'));
});

test('source and delivery paths cannot escape the repository', () => {
  for (const value of ['/root', 'x/../y', 'x\\y', 'x//y', './x', 'https://x', 'x%2fy', 'x\0y', 'x?ref=main']) assert.throws(() => safePath(value));
  assert.equal(safePath('models/operator/id/Front/a.png'), 'models/operator/id/Front/a.png');
});

test('skeleton versions are read from the binary header, never assumed', () => {
  assert.equal(spineVersion(header('hash', '3.8.99')), '3.8.99');
  assert.throws(() => spineVersion(Buffer.from([128])));
  assert.throws(() => spineVersion(header('hash', 'bad')));
});

test('a skeleton file extension must tell the truth about its content', () => {
  const json = Buffer.from(JSON.stringify({ skeleton: { hash: 'hash', spine: '3.8.99' }, bones: [{ name: 'root' }] }));
  assert.equal(skeletonVersion('unit.skel', header('hash', '3.8.99')), '3.8.99');
  assert.equal(skeletonVersion('unit.json', json), '3.8.99');
  assert.equal(skeletonVersion('unit.json', Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), json])), '3.8.99');
  assert.throws(() => skeletonVersion('unit.skel', json), /stored as \.skel/);
  assert.throws(() => skeletonVersion('unit.json', header('hash', '3.8.99')), /not Spine JSON/);
  assert.throws(() => skeletonVersion('unit.json', Buffer.from('{"skeleton":{"spine":"3.8.99"}}')), /Unrecognized/);
  assert.throws(() => skeletonVersion('unit.json', Buffer.from('{"bones":[],"skeleton":{"spine":"new"}}')), /Unrecognized/);
  assert.throws(() => skeletonVersion('unit.json', Buffer.from('{broken')), /Invalid Spine JSON/);
  assert.throws(() => skeletonVersion('unit.txt', json), /Unknown skeleton file type/);
});

test('a published model may carry a Spine JSON skeleton, validated like a binary one', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'arkpedia-sd-json-'));
  const skeleton = Buffer.from(JSON.stringify({ skeleton: { hash: 'hash', spine: '3.8.99' }, bones: [{ name: 'root' }] }));
  const atlas = Buffer.from('one.png\nsize: 1,1\n'), texture = Buffer.from('test texture');
  const model = { kind: 'operator', id: 'char_test', variant: 'default', facing: 'front', spineVersion: '3.8.99',
    source: { repository: 'example/models', commit: 'a'.repeat(40), directory: 'spine/char_test' } };
  const operatorKey = 'operator/char_test/default/front', operatorPrefix = `models/${operatorKey}/${'a'.repeat(40)}`;
  await mkdir(path.join(root, operatorPrefix), { recursive: true });
  for (const [name, bytes] of [['unit.json', skeleton], ['unit.skel', skeleton], ['unit.atlas', atlas], ['one.png', texture]]) await writeFile(path.join(root, operatorPrefix, name), bytes);
  const at = name => fileRecord(`${operatorPrefix}/${name}`, name.endsWith('.atlas') ? atlas : name.endsWith('.png') ? texture : skeleton);
  const published = { ...model, skeleton: at('unit.json'), atlas: at('unit.atlas'), textures: [at('one.png')] };
  try {
    await validateManifest({ schemaVersion: 1, models: { [operatorKey]: published } }, root);
    await assert.rejects(validateManifest({ schemaVersion: 1, models: { [operatorKey]: { ...published, skeleton: at('unit.skel') } } }, root), /stored as \.skel/);
    await assert.rejects(validateManifest({ schemaVersion: 1, models: { [operatorKey]: { ...published, spineVersion: '4.1.0' } } }, root), /skeleton version/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('manifest publication requires all texture pages and detects altered bytes', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'arkpedia-sd-test-'));
  const key = 'operator/char_test/default/front';
  const commit = 'a'.repeat(40);
  const prefix = `models/${key}/${commit}`;
  const skeleton = header('hash', '3.8.99');
  const atlas = Buffer.from('one.png\nsize: 1,1\n\ntwo.png\nsize: 1,1\n');
  const texture = Buffer.from('test texture');
  await mkdir(path.join(root, prefix), { recursive: true });
  for (const [name, bytes] of [['unit.skel', skeleton], ['unit.atlas', atlas], ['one.png', texture], ['two.png', texture]]) await writeFile(path.join(root, prefix, name), bytes);
  const model = {
    kind: 'operator', id: 'char_test', variant: 'default', facing: 'front', spineVersion: '3.8.99',
    source: { repository: 'example/models', commit, directory: 'spine/char_test' },
    skeleton: fileRecord(`${prefix}/unit.skel`, skeleton), atlas: fileRecord(`${prefix}/unit.atlas`, atlas),
    textures: ['one.png', 'two.png'].map((name) => fileRecord(`${prefix}/${name}`, texture))
  };
  const manifest = { schemaVersion: 1, models: { [key]: model } };
  try {
    await validateManifest(manifest, root);
    await assert.rejects(validateManifest({ ...manifest, models: { [key]: { ...model, textures: model.textures.slice(0, 1) } } }, root), /texture pages/);
    await assert.rejects(validateManifest({ ...manifest, models: { [key]: { ...model, spineVersion: '4.1.0' } } }, root), /skeleton version/);
    await writeFile(path.join(root, prefix, 'two.png'), 'corrupt');
    await assert.rejects(validateManifest(manifest, root), /corrupt file/);
    await rm(path.join(root, prefix, 'two.png'));
    await assert.rejects(validateManifest(manifest, root), /ENOENT/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('original bundle provenance uses content hashes and rejects unpinned or unrelated resource URLs', async () => {
 const {modelPrefix}=await import('../scripts/manifest.mjs');
 const source={kind:'assetbundle',bundle:{sha256:'a'.repeat(64),md5:'b'.repeat(32),bytes:123,
  resourceVersion:'26-09-23-17-49-43_b9cc4a',path:'pkgrps/btl_pfb_tokens_0.ab',
  url:'https://ark-us-static-online.yo-star.com/assetbundle/official/Android/assets/26-09-23-17-49-43_b9cc4a/pkgrps_btl_pfb_tokens_0.dat'}};
 const key='operator/token_test/default/front';assert.equal(modelPrefix(key,source),`models/${key}/${'a'.repeat(64)}/`);
 for(const patch of [{sha256:'a'.repeat(40)},{md5:null},{bytes:0},{url:'https://example.com/26-09-23-17-49-43_b9cc4a/a.dat'},{resourceVersion:'../escape'}])
  assert.throws(()=>modelPrefix(key,{...source,bundle:{...source.bundle,...patch}}));
});

test('CN original bundles require explicit client provenance and the exact official resource/archive URL', async () => {
  const { modelPrefix } = await import('../scripts/manifest.mjs');
  const key = 'operator/token_cn/default/front';
  const source = { key: 'cn-client', kind: 'assetbundle', bundle: { client: 'cn', path: 'pkgrps/btl_pfb_tokens_4.ab',
    bytes: 123, sha256: 'a'.repeat(64), md5: 'b'.repeat(32), resourceVersion: '26-09-22-07-47-20_6c71fa',
    url: 'https://ak.hycdn.cn/assetbundle/official/Android/assets/26-09-22-07-47-20_6c71fa/pkgrps_btl_pfb_tokens_4.dat' } };
  assert.equal(modelPrefix(key, source), `models/${key}/${'a'.repeat(64)}/`);
  for (const patch of [{ key: 'global-client' }, { key: undefined },
    ...[{ client: undefined }, { client: 'other' }, { path: 'pkgrps/other.ab' },
      { url: source.bundle.url + '?unverified=1' }, { url: source.bundle.url + '#fragment' },
      { url: source.bundle.url.replace('https:', 'http:') },
      { url: source.bundle.url.replace('ak.hycdn.cn', 'ak.hycdn.cn.example.com') },
      { url: source.bundle.url.replace('ak.hycdn.cn', 'someone@ak.hycdn.cn') },
      { url: source.bundle.url.replace('/official/', '/another/') },
      { url: source.bundle.url.replace('tokens_4.dat', 'tokens_3.dat') }].map(bundle => ({ bundle: { ...source.bundle, ...bundle } }))])
    assert.throws(() => modelPrefix(key, { ...source, ...patch }));
});
