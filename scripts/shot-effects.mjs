// Shot effects are game artwork; this validation code is MIT-licensed.
import { readFile, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';

/** What a kit may say of an enemy's usual attack; `near` is for whom it blocks. */
const STRIKE_SLOTS = new Set(['cast', 'target', 'hit', 'groups', 'nearCast', 'nearTarget', 'nearHit', 'nearGroups']);

/** Checks every effects/stages/<client version>/manifest.json, its effects, their pictures and what each level names. Returns the count. */
export const validateStageEffects = root => validateShotEffects(root, 'effects/stages');
/** Checks every effects/shots/<client version>/manifest.json, its effects and their pictures. Returns the count. */
export async function validateShotEffects(root, folder = 'effects/shots') {
  const base = path.join(root, folder);
  let count = 0;
  for (const version of await readdir(base)) {
    const manifest = JSON.parse(await readFile(path.join(base, version, 'manifest.json'), 'utf8'));
    // Version 2, of the battle effects, lists an effect as [size, start of its checksum, file if not called as the effect].
    if (![1, 2].includes(manifest.schemaVersion) || manifest.version !== version || !['official-global-android', 'official-cn-android'].includes(manifest.provider)) throw Error('Invalid shot manifest');
    const used = new Map([['manifest.json', '']]);
    const checked = async entry => {
      if (!/^[a-z0-9_-]+\.(json|webp)$/.test(entry?.path ?? '')) throw Error('Invalid shot file reference');
      // Effects share pictures: each is read once, but every reference to it has to agree.
      if (used.has(entry.path)) { if (used.get(entry.path) !== entry.sha256) throw Error(`Shot checksum mismatch: ${entry.path}`); return null; }
      const bytes = await readFile(path.join(base, version, entry.path));
      if (!/^(?:[a-f0-9]{16}|[a-f0-9]{64})$/.test(entry.sha256) || bytes.length !== entry.bytes || !createHash('sha256').update(bytes).digest('hex').startsWith(entry.sha256)) throw Error(`Shot checksum mismatch: ${entry.path}`);
      used.set(entry.path, entry.sha256);
      return bytes;
    };
    for (const [unit, shots] of Object.entries(manifest.units ?? {})) for (const key of Object.values(shots)) if (!manifest.projectiles[key]) throw Error(`Unknown projectile of ${unit}: ${key}`);
    for (const [key, { fly, hit = [], mark = [], spent = [] }] of Object.entries(manifest.projectiles ?? {})) for (const name of [fly, ...hit, ...mark, ...spent]) if (name && !manifest.effects[name]) throw Error(`Unknown effect of ${key}: ${name}`);
    for (const [level, { map = [], screen, haze }] of Object.entries(manifest.levels ?? {})) {
      for (const [name, ...by] of [...map, ...(screen ? [[screen, 0, 0, 0]] : [])]) if (!manifest.effects[name] || by.length !== 3 || !by.every(Number.isFinite)) throw Error(`Unknown effect of ${level}: ${name}`);
      if (haze && (![haze.from, haze.way].every(v => v?.length === 3 && v.every(Number.isFinite)) || !(haze.far > 0) || haze.color?.length !== 4)) throw Error(`Invalid haze: ${level}`);
    }
    const listed = (name, entry) => manifest.schemaVersion === 1 ? entry : { path: `${entry?.[2] ?? name}.json`, bytes: entry?.[0], sha256: entry?.[1] };
    const names = value => typeof value === 'string' ? [value] : Array.isArray(value) ? value.flatMap(names) : names(value.n);
    for (const [owner, act] of [...Object.entries(manifest.acts ?? {}).flatMap(([unit, slots]) => Object.entries(slots).map(([slot, act]) => [`${unit} ${slot}`, act])), ...Object.entries(manifest.skills ?? {})])
      for (const name of names(Object.values(act))) if (!manifest.effects[name]) throw Error(`Unknown effect of ${owner}: ${name}`);
    // How the client shows its enemies: what each kit names has to be here.
    const { units: kits = {}, buffs = {} } = manifest.kits ?? {}, known = (owner, value) => { for (const name of names(value)) if (!manifest.effects[name]) throw Error(`Unknown effect of ${owner}: ${name}`); };
    for (const [name, shows] of Object.entries(buffs)) known(name, Object.values(shows));
    for (const [unit, kit] of Object.entries(kits)) {
      known(unit, [kit.birth || [], kit.death || [], kit.reborn ?? [], ...['wears', 'rebornIn', 'deaths', 'shows'].flatMap(part => Object.values(kit[part] ?? {})).filter(Boolean)]);
      for (const row of Object.values(kit.strikes ?? {})) {
        for (const slot of Object.keys(row)) if (!STRIKE_SLOTS.has(slot)) throw Error(`Unknown part of a strike of ${unit}: ${slot}`);
        known(unit, Object.values(row));
      }
      for (const [phase, rates] of Object.entries(kit.rates ?? {})) if (!kit.poses?.[phase] || !Object.values(rates).every(rate => rate > 0)) throw Error(`Invalid clip rate of ${unit}: ${phase}`);
      for (const name of kit.buffs ?? []) if (!buffs[name]) throw Error(`Unknown buff of ${unit}: ${name}`);
      for (const key of Object.values(kit.shots ?? {})) if (!manifest.projectiles[key]) throw Error(`Unknown projectile of ${unit}: ${key}`);
      for (const cast of Object.values(kit.casts ?? {})) {
        known(unit, [cast.start ?? [], cast.target ?? [], cast.hit ?? [], cast.main ?? [], cast.wears ?? []]);
        for (const [slot, rate] of Object.entries(cast.rate ?? {})) if (!cast[slot] || !(rate > 0)) throw Error(`Invalid clip rate of ${unit}: ${slot}`);
      }
    }
    for (const [name, entry] of Object.entries(manifest.effects)) {
      const effect = JSON.parse(await checked(listed(name, entry)));
      if (effect.schemaVersion !== 1 || !effect.nodes?.length) throw Error(`Invalid shot effect: ${name}`);
      for (const clips of [effect.only, effect.never]) if (clips && (!clips.length || clips.some(clip => typeof clip !== 'string' || !clip))) throw Error(`Invalid clips of a shot effect: ${name}`);
      if (effect.cut !== undefined && effect.cut !== 1) throw Error(`Invalid shot effect: ${name}`);
      for (const texture of Object.values(effect.textures)) await checked(texture);
      for (const node of effect.nodes) {
        const part = node.particles ?? node.trail ?? node.solid ?? node.line;
        if (!part || node.matrix?.length !== 12 || part.mesh && !effect.meshes[part.mesh]) throw Error(`Invalid shot effect part: ${name}`);
        if (node.line && (!part.width?.c?.length || !part.color?.length || !part.material || part.points && (part.points.length < 2 || part.points.some(point => point.length !== 3 || !point.every(Number.isFinite))))) throw Error(`Invalid beam: ${name}`);
        for (const material of [part.material, part.trail?.material]) for (const map of [material?.map, material?.ram, material?.cut?.map, material?.cut2?.map, material?.wave?.map]) if (map && !effect.textures[map]) throw Error(`Missing shot picture: ${name}`);
      }
      for (const node of effect.nodes) for (const steps of [node.move, node.shown, ...Object.values(node.paint ?? {})])
        if (steps && (!steps.length || steps.some((step, i) => step.some(v => !Number.isFinite(v)) || i && step[0] < steps[i - 1][0]))) throw Error(`Invalid shot clip: ${name}`);
      count++;
    }
    for (const file of await readdir(path.join(base, version))) if (!used.has(file)) throw Error(`Unlisted shot file: ${file}`);
  }
  return count;
}
