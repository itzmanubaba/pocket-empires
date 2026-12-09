import {
  BUILDINGS,
  CASTLE_AGE_COST,
  MAP_SIZE,
  ROYAL_ATTACKS,
  TAUNTS,
  UNITS,
  type Building,
  type BuildingKind,
  type CivId,
  type FogState,
  type GameState,
  type PlayerBaseBlueprint,
  type Projectile,
  type Relic,
  type ResourceKind,
  type Resources,
  type RoyalAttackId,
  type SavedBuildingPlacement,
  type SkirmishSpec,
  type SoundEventKind,
  type TauntId,
  type Team,
  type TileKind,
  type Unit,
  type UnitKind,
  type WildHorse,
} from '../types/rts.js';
import { isUnitUnlockedForSpec } from './campaign.js';
import {
  buildMapTiles,
  ENEMY_TC_POS,
  generateDailySpec,
  PLAYER_TC_POS,
} from './dailyGenerator.js';
import {
  buildBlockedGrid,
  findPath,
  inBounds,
  isTileWalkable,
  nearestWalkableTile,
} from './pathfinding.js';
import { hashString } from './rng.js';

export const POP_HARD_CAP = 22;
export const SUDDEN_DEATH_SEC = 270;
export const RAID_TIME_LIMIT_SEC = 165;

const WILD_HORSE_MEADOWS: ReadonlyArray<{
  x: number;
  y: number;
  coat: WildHorse['coat'];
  facing: number;
}> = [
  { x: 5.5, y: 11.5, coat: 'chestnut', facing: 1 },
  { x: 10.5, y: 4.5, coat: 'bay', facing: -1 },
  { x: 12.5, y: 9.5, coat: 'dapple', facing: 1 },
  { x: 3.5, y: 6.5, coat: 'chestnut', facing: -1 },
];

const FLUFFY_SHEEP_PASTURES: ReadonlyArray<{
  x: number;
  y: number;
  facing: number;
}> = [
  { x: 10.5, y: 14.3, facing: -1 },
  { x: 7.5, y: 15.2, facing: 1 },
  { x: 13.5, y: 10.5, facing: -1 },
  { x: 5.5, y: 1.7, facing: 1 },
  { x: 8.5, y: 0.8, facing: -1 },
  { x: 2.5, y: 5.5, facing: 1 },
];

const WILD_BOAR_CLEARINGS: ReadonlyArray<{
  x: number;
  y: number;
  facing: number;
}> = [
  { x: 4.5, y: 10.5, facing: 1 },
  { x: 11.5, y: 5.5, facing: -1 },
];

export function tileToResource(kind: TileKind): ResourceKind | null {
  if (kind === 'forest') return 'wood';
  if (kind === 'berry' || kind === 'fish') return 'food';
  if (kind === 'gold') return 'gold';
  return null;
}

export function countTamedHorses(state: GameState, team: Team): number {
  if (!state.horses) return 0;
  let count = 0;
  for (const h of state.horses) {
    if (h.team === team && (h.kind === undefined || h.kind === 'horse')) count++;
  }
  return count;
}

export function getCivForTeam(state: GameState, team: Team) {
  return team === 'player' ? state.spec.playerCiv : state.spec.enemyCiv;
}

export function getEffectiveBuildingCost(
  spec: SkirmishSpec,
  team: Team,
  kind: BuildingKind,
): Resources {
  const base = BUILDINGS[kind].cost;
  const civ = team === 'player' ? spec.playerCiv : spec.enemyCiv;
  let wood = base.wood ?? 0;
  let food = base.food ?? 0;
  let gold = base.gold ?? 0;
  if (civ === 'teutons' && kind === 'watchtower') {
    wood = Math.max(40, wood - 15);
  }
  if (spec.modifier === 'wololo_sabbath' && kind === 'monastery') {
    wood = Math.round(wood * 0.7);
    gold = Math.round(gold * 0.7);
  }
  return { wood, food, gold };
}

export function getEffectiveBuildingRange(
  spec: SkirmishSpec,
  team: Team,
  kind: BuildingKind,
): number {
  const bSpec = BUILDINGS[kind];
  if (bSpec.attackRange <= 0) return 0;
  const civ = team === 'player' ? spec.playerCiv : spec.enemyCiv;
  let range = bSpec.attackRange + (civ === 'teutons' ? 1.5 : 0);
  if (spec.modifier === 'fletchers_wind') range += 1.0;
  return range;
}

export function getEffectiveUnitCost(
  spec: SkirmishSpec,
  team: Team,
  kind: UnitKind,
): Resources {
  const base = UNITS[kind].cost;
  let wood = base.wood ?? 0;
  let food = base.food ?? 0;
  let gold = base.gold ?? 0;
  if (spec.modifier === 'wololo_sabbath' && kind === 'monk') {
    gold = Math.round(gold * 0.7);
  }
  if (
    team === 'player' &&
    kind === 'dragon' &&
    (spec.specialtyRule === 'dragon_awakening' || spec.specialtyRule === 'dragon_skies')
  ) {
    gold = Math.max(50, gold - 20);
  }
  return { wood, food, gold };
}

export function getEffectiveUnitStats(
  spec: SkirmishSpec,
  team: Team,
  kind: UnitKind,
  tamedHorses = 0,
  age: 1 | 2 = 1,
  warCryActive = false,
) {
  const base = UNITS[kind];
  const civ = team === 'player' ? spec.playerCiv : spec.enemyCiv;
  let maxHp = base.maxHp;
  let speed = base.speed;
  let damage = base.damage;
  let range = base.range;
  let attackCooldownSec = base.attackCooldownSec;
  let trainTimeSec = base.trainTimeSec;
  let vision = base.vision;
  let convertSpeedMult = 1.0;

  if (civ === 'britons' && kind === 'archer') {
    range += 1.4;
    attackCooldownSec *= 0.86;
  }
  if (civ === 'franks' && (kind === 'knight' || kind === 'war_elephant')) {
    maxHp = Math.round(maxHp * 1.28);
    damage += 2;
  }
  if (civ === 'byzantines' && kind === 'monk') {
    maxHp += 25;
    convertSpeedMult = 1.35;
  }
  if (civ === 'vikings' && (kind === 'militia' || kind === 'pikeman')) {
    maxHp = Math.round(maxHp * 1.22);
    speed *= 1.18;
  }
  if (civ === 'mongols' && (kind === 'scout' || kind === 'knight' || kind === 'dragon')) {
    speed *= 1.22;
    if (kind === 'scout') vision += 2.0;
  }

  if (tamedHorses > 0 && (kind === 'scout' || kind === 'knight')) {
    speed *= 1 + Math.min(0.15, tamedHorses * 0.05);
  }

  if (age === 2 && !base.requiresCastleAge) {
    maxHp = Math.round(maxHp * 1.15);
    if (damage > 0) {
      damage = Math.round(damage * 1.15);
    }
  }

  if (spec.modifier === 'iron_vanguard' && (kind === 'militia' || kind === 'pikeman')) {
    trainTimeSec *= 0.65;
  }
  if (spec.modifier === 'fletchers_wind' && (kind === 'archer' || kind === 'ballista')) {
    range += 1.0;
  }

  // Per-level Campaign Specialty perks for Player
  if (team === 'player' && spec.specialtyRule) {
    const rule = spec.specialtyRule;
    if (rule === 'vanguard_steel' && kind === 'militia') {
      damage = Math.round(damage * 1.25);
      trainTimeSec *= 0.78;
    } else if (rule === 'fletcher_longbows' && kind === 'archer') {
      range += 1.1;
      damage += 2;
    } else if (rule === 'halberd_wall' && kind === 'pikeman') {
      damage = Math.round(damage * 1.25);
      maxHp += 15;
    } else if (rule === 'heavy_lances' && (kind === 'knight' || kind === 'scout')) {
      speed *= 1.2;
    } else if (rule === 'piercing_ballista' && kind === 'ballista') {
      attackCooldownSec *= 0.72;
      range += 0.6;
    } else if (rule === 'sacred_wololo' && kind === 'monk') {
      convertSpeedMult *= 1.35;
    } else if (rule === 'dragon_skies' && (kind === 'dragon' || kind === 'knight')) {
      speed *= 1.2;
    } else if (rule === 'royal_trebuchets' && kind === 'trebuchet') {
      damage = Math.round(damage * 1.2);
    } else if (rule === 'elephant_stampede' && kind === 'war_elephant') {
      maxHp += 60;
      speed *= 1.12;
    } else if (rule === 'black_powder' && (kind === 'hand_cannoneer' || kind === 'trebuchet')) {
      damage = Math.round(damage * 1.22);
    }
  }

  if (warCryActive && kind !== 'villager') {
    speed *= 1.3;
    attackCooldownSec *= 0.74;
  }

  return {
    maxHp,
    speed,
    damage,
    range,
    attackCooldownSec,
    trainTimeSec,
    vision,
    convertSpeedMult,
  };
}

export function getTeamPop(state: GameState, team: Team): { current: number; cap: number } {
  let current = 0;
  for (const u of state.units) {
    if (u.team === team && u.hp > 0) current++;
  }
  for (const b of state.buildings) {
    if (b.team === team && b.hp > 0) current += b.queue.length;
  }
  let cap = 0;
  for (const b of state.buildings) {
    if (b.team === team && b.hp > 0 && b.built) {
      cap += BUILDINGS[b.kind].popProvided;
    }
  }
  return { current, cap: Math.min(POP_HARD_CAP, Math.max(5, cap)) };
}

export function canAfford(have: Resources, cost: Resources): boolean {
  return have.wood >= cost.wood && have.food >= cost.food && have.gold >= cost.gold;
}

function spendResources(have: Resources, cost: Resources) {
  have.wood -= cost.wood;
  have.food -= cost.food;
  have.gold -= cost.gold;
}

function addCallout(
  state: GameState,
  x: number,
  y: number,
  text: string,
  color = '#fde68a',
  ttl = 1.4,
) {
  state.callouts.push({
    id: state.nextId++,
    x,
    y,
    text,
    color,
    ttl,
    maxTtl: ttl,
  });
}

function emitSound(state: GameState, kind: SoundEventKind) {
  if (state.soundEvents.length < 12 && !state.soundEvents.includes(kind)) {
    state.soundEvents.push(kind);
  }
}

function spawnUnit(
  state: GameState,
  team: Team,
  kind: UnitKind,
  x: number,
  y: number,
): Unit {
  const st = getEffectiveUnitStats(
    state.spec,
    team,
    kind,
    countTamedHorses(state, team),
    state.ages?.[team] ?? 1,
  );
  const unit: Unit = {
    id: state.nextId++,
    team,
    kind,
    x,
    y,
    hp: st.maxHp,
    maxHp: st.maxHp,
    order: { type: 'idle' },
    path: [],
    pathCooldown: 0,
    attackTimer: 0,
    harvestTimer: 0,
    carryKind: null,
    carryAmount: 0,
    convertTargetId: null,
    convertProgress: 0,
    monkCooldown: 0,
    facing: team === 'player' ? 1 : -1,
    animPhase: (state.nextId * 0.37) % (Math.PI * 2),
  };
  state.units.push(unit);
  return unit;
}

function spawnBuilding(
  state: GameState,
  team: Team,
  kind: BuildingKind,
  tileX: number,
  tileY: number,
  built: boolean,
): Building {
  const spec = BUILDINGS[kind];
  const rawRallyX = tileX + spec.size / 2;
  const rawRallyY = team === 'player' ? tileY - 0.8 : tileY + spec.size + 0.8;
  const building: Building = {
    id: state.nextId++,
    team,
    kind,
    tileX,
    tileY,
    size: spec.size,
    hp: built ? spec.maxHp : Math.round(spec.maxHp * 0.2),
    maxHp: spec.maxHp,
    built,
    buildProgress: built ? 1 : 0.08,
    queue: [],
    rallyX: Math.max(0.5, Math.min(state.mapSize - 0.5, rawRallyX)),
    rallyY: Math.max(0.5, Math.min(state.mapSize - 0.5, rawRallyY)),
    attackTimer: kind === 'farm' ? 2.5 : 0,
  };
  state.buildings.push(building);
  return building;
}

function resolveFaunaSpawnCoords(
  state: GameState,
  blocked: Uint8Array,
  rawX: number,
  rawY: number,
): { x: number; y: number } {
  const mx = Math.floor(rawX);
  const my = Math.floor(rawY);
  if (inBounds(mx, my, state.mapSize) && blocked[my * state.mapSize + mx] === 0) {
    return { x: rawX, y: rawY };
  }
  const spot = nearestWalkableTile(blocked, state.mapSize, mx, my, rawX, rawY, 1);
  return spot ? { x: spot.x + 0.5, y: spot.y + 0.5 } : { x: rawX, y: rawY };
}

function spawnSymmetricWildHorses(state: GameState) {
  const blocked = buildBlockedGrid(state.tiles, state.buildings, state.mapSize);
  state.horses = [];

  for (const m of WILD_HORSE_MEADOWS) {
    const pos = resolveFaunaSpawnCoords(state, blocked, m.x, m.y);
    state.horses.push({
      id: state.nextId++,
      kind: 'horse',
      x: pos.x,
      y: pos.y,
      team: 'neutral',
      coat: m.coat,
      facing: m.facing,
      animPhase: (state.nextId * 0.53) % (Math.PI * 2),
      wanderTimer: 1.5 + (state.nextId % 3) * 0.8,
      targetX: pos.x,
      targetY: pos.y,
    });
  }

  for (const s of FLUFFY_SHEEP_PASTURES) {
    const pos = resolveFaunaSpawnCoords(state, blocked, s.x, s.y);
    state.horses.push({
      id: state.nextId++,
      kind: 'sheep',
      x: pos.x,
      y: pos.y,
      team: 'neutral',
      coat: 'wool',
      foodBanked: false,
      facing: s.facing,
      animPhase: (state.nextId * 0.41) % (Math.PI * 2),
      wanderTimer: 1.8 + (state.nextId % 3) * 0.7,
      targetX: pos.x,
      targetY: pos.y,
    });
  }

  for (const b of WILD_BOAR_CLEARINGS) {
    const pos = resolveFaunaSpawnCoords(state, blocked, b.x, b.y);
    state.horses.push({
      id: state.nextId++,
      kind: 'boar',
      x: pos.x,
      y: pos.y,
      team: 'neutral',
      coat: 'tusk',
      hp: 55,
      maxHp: 55,
      aggroUnitId: null,
      homeX: pos.x,
      homeY: pos.y,
      leashTimer: 0,
      attackCooldown: 0,
      facing: b.facing,
      animPhase: (state.nextId * 0.67) % (Math.PI * 2),
      wanderTimer: 2.0 + (state.nextId % 3) * 0.6,
      targetX: pos.x,
      targetY: pos.y,
    });
  }
}

function spawnSymmetricRelics(state: GameState) {
  const blocked = buildBlockedGrid(state.tiles, state.buildings, state.mapSize);
  state.relics = [];

  const nearFauna = (wx: number, wy: number) =>
    (state.horses ?? []).some((h) => Math.hypot(h.x - wx, h.y - wy) <= 1.5);

  const anchorX = 10;
  const anchorY = 7;
  let chosen: { x: number; y: number } | null = null;

  outer: for (let radius = 0; radius <= 5; radius++) {
    for (let dy = -radius; dy <= radius; dy++) {
      for (let dx = -radius; dx <= radius; dx++) {
        const tx = anchorX + dx;
        const ty = anchorY + dy;
        const mx = state.mapSize - 1 - tx;
        const my = state.mapSize - 1 - ty;
        if (!inBounds(tx, ty, state.mapSize) || !inBounds(mx, my, state.mapSize)) continue;
        if (tx + ty <= 15) continue;
        if (blocked[ty * state.mapSize + tx] !== 0) continue;
        if (blocked[my * state.mapSize + mx] !== 0) continue;
        if (nearFauna(tx + 0.5, ty + 0.5) || nearFauna(mx + 0.5, my + 0.5)) continue;
        chosen = { x: tx + 0.5, y: ty + 0.5 };
        break outer;
      }
    }
  }

  if (!chosen) {
    outerFallback: for (let radius = 0; radius <= 5; radius++) {
      for (let dy = -radius; dy <= radius; dy++) {
        for (let dx = -radius; dx <= radius; dx++) {
          const tx = anchorX + dx;
          const ty = anchorY + dy;
          const mx = state.mapSize - 1 - tx;
          const my = state.mapSize - 1 - ty;
          if (!inBounds(tx, ty, state.mapSize) || !inBounds(mx, my, state.mapSize)) continue;
          if (tx + ty <= 15) continue;
          if (blocked[ty * state.mapSize + tx] !== 0 || blocked[my * state.mapSize + mx] !== 0) continue;
          chosen = { x: tx + 0.5, y: ty + 0.5 };
          break outerFallback;
        }
      }
    }
  }

  if (!chosen) {
    chosen = { x: 9.5, y: 10.5 };
  }
  const twinX = state.mapSize - chosen.x;
  const twinY = state.mapSize - chosen.y;

  const makeRelic = (rx: number, ry: number): Relic => ({
    id: state.nextId++,
    x: rx,
    y: ry,
    homeX: rx,
    homeY: ry,
    owner: 'neutral',
    carrierUnitId: null,
    autoReturn: false,
    goldTimer: 1.5,
  });

  state.relics.push(makeRelic(chosen.x, chosen.y));
  state.relics.push(makeRelic(twinX, twinY));
}

function computeTeamPowerScore(state: GameState, team: Team): number {
  let power = 0;
  for (const u of state.units) {
    if (u.team !== team || u.hp <= 0) continue;
    const c = UNITS[u.kind].cost;
    const unitCost = (c.wood ?? 0) + (c.food ?? 0) + (c.gold ?? 0);
    const hpRatio = u.maxHp > 0 ? Math.max(0.25, u.hp / u.maxHp) : 1;
    power += unitCost * (0.4 + 0.6 * hpRatio);
  }
  for (const b of state.buildings) {
    if (b.team !== team || b.hp <= 0) continue;
    const hpRatio = b.maxHp > 0 ? Math.max(0.1, b.hp / b.maxHp) : 1;
    power += (b.kind === 'town_center' ? 180 : 75) * hpRatio;
  }
  const res = state.resources[team];
  power += 0.3 * (res.wood + res.food + res.gold);
  return Math.max(0, Math.round(power));
}

function recordTimelinePoint(state: GameState) {
  if (!state.timeline) state.timeline = [];
  const t = Math.max(0, Math.round(state.timeSec));
  const last = state.timeline[state.timeline.length - 1];
  const playerPower = computeTeamPowerScore(state, 'player');
  const enemyPower = computeTeamPowerScore(state, 'enemy');
  if (last && last.t === t) {
    last.playerPower = playerPower;
    last.enemyPower = enemyPower;
    return;
  }
  state.timeline.push({ t, playerPower, enemyPower });
}

export function recomputeFog(state: GameState) {
  if (state.mode === 'base_builder') {
    state.fog.fill(2);
    return;
  }
  for (let i = 0; i < state.fog.length; i++) {
    if (state.fog[i] === 2) state.fog[i] = 1;
  }
  const revealCircle = (cx: number, cy: number, radius: number) => {
    const rSq = radius * radius;
    const minX = Math.max(0, Math.floor(cx - radius));
    const maxX = Math.min(state.mapSize - 1, Math.ceil(cx + radius));
    const minY = Math.max(0, Math.floor(cy - radius));
    const maxY = Math.min(state.mapSize - 1, Math.ceil(cy + radius));
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const dx = x + 0.5 - cx;
        const dy = y + 0.5 - cy;
        if (dx * dx + dy * dy <= rSq) {
          state.fog[y * state.mapSize + x] = 2;
        }
      }
    }
  };

  for (const b of state.buildings) {
    if (b.team !== 'player' || b.hp <= 0) continue;
    const v = BUILDINGS[b.kind].vision;
    revealCircle(b.tileX + b.size / 2, b.tileY + b.size / 2, b.built ? v : 3.2);
  }
  const playerHorses = countTamedHorses(state, 'player');
  const playerAge = state.ages?.player ?? 1;
  for (const u of state.units) {
    if (u.team !== 'player' || u.hp <= 0) continue;
    const st = getEffectiveUnitStats(state.spec, 'player', u.kind, playerHorses, playerAge);
    revealCircle(u.x, u.y, st.vision);
  }
  if (state.horses) {
    for (const h of state.horses) {
      if (h.team === 'player') {
        revealCircle(h.x, h.y, 2.8);
      }
    }
  }
}

export function isPointVisibleToPlayer(state: GameState, wx: number, wy: number): boolean {
  if (state.mode === 'base_builder') return true;
  const tx = Math.max(0, Math.min(state.mapSize - 1, Math.floor(wx)));
  const ty = Math.max(0, Math.min(state.mapSize - 1, Math.floor(wy)));
  if (state.fog[ty * state.mapSize + tx] === 2) return true;

  for (const b of state.buildings) {
    if (b.team !== 'player' || b.hp <= 0) continue;
    const r = b.built ? BUILDINGS[b.kind].vision : 3.2;
    const cx = b.tileX + b.size / 2;
    const cy = b.tileY + b.size / 2;
    if ((wx - cx) * (wx - cx) + (wy - cy) * (wy - cy) <= r * r) return true;
  }

  const playerHorses = countTamedHorses(state, 'player');
  const playerAge = state.ages?.player ?? 1;
  for (const u of state.units) {
    if (u.team !== 'player' || u.hp <= 0) continue;
    const st = getEffectiveUnitStats(state.spec, 'player', u.kind, playerHorses, playerAge);
    if ((wx - u.x) * (wx - u.x) + (wy - u.y) * (wy - u.y) <= st.vision * st.vision) return true;
  }

  if (state.horses) {
    for (const h of state.horses) {
      if (h.team === 'player' && (wx - h.x) * (wx - h.x) + (wy - h.y) * (wy - h.y) <= 2.8 * 2.8) {
        return true;
      }
    }
  }

  return false;
}

export function isTileKnownToPlayer(state: GameState, tx: number, ty: number): boolean {
  if (!inBounds(tx, ty, state.mapSize)) return false;
  if (state.mode === 'base_builder') return true;
  if (state.fog[ty * state.mapSize + tx] > 0) return true;
  return isPointVisibleToPlayer(state, tx + 0.5, ty + 0.5);
}

function isBuildingKnownToPlayer(state: GameState, b: Building): boolean {
  if (state.mode === 'base_builder') return true;
  for (let dy = 0; dy < b.size; dy++) {
    for (let dx = 0; dx < b.size; dx++) {
      if (isTileKnownToPlayer(state, b.tileX + dx, b.tileY + dy)) return true;
    }
  }
  return false;
}

function createBlankMatchStats(): GameState['stats'] {
  return {
    villagersTrained: 0,
    militaryTrained: 0,
    unitsLost: 0,
    enemyUnitsSlain: 0,
    buildingsBuilt: 0,
    enemyBuildingsRazed: 0,
    wololoConversions: 0,
    woodGathered: 0,
    foodGathered: 0,
    goldGathered: 0,
    tauntsUsed: 0,
    cheekyWololo: false,
    horsesTamed: 0,
    sheepHerded: 0,
    boarsHunted: 0,
    relicsCaptured: 0,
    townBellsRung: 0,
    countsByUnit: {},
  };
}

export function createInitialState(spec: SkirmishSpec): GameState {
  const tiles = buildMapTiles(spec);
  const fog = new Array<FogState>(MAP_SIZE * MAP_SIZE).fill(0);
  const campaignLv = spec.campaignLevel;
  const isFastSiege = Boolean(campaignLv || spec.isTutorial || spec.isDailySiege);
  const goldStart =
    (campaignLv ? 165 : spec.isTutorial ? 320 : spec.isDailySiege ? 190 : 65) +
    (spec.startingGoldBonus ?? 0);
  const isImperial = spec.difficulty === 'imperial';
  const initialWaveSec = campaignLv
    ? Math.max(11, Math.round(25 - campaignLv * 0.28))
    : isImperial
      ? 54
      : spec.difficulty === 'veteran'
        ? 66
        : 84;

  const state: GameState = {
    spec,
    mode: 'skirmish',
    ages: { player: 1, enemy: 1 },
    initialEnemyBuildingCount: 1,
    mapSize: MAP_SIZE,
    tiles,
    fog,
    timeSec: 0,
    tick: 0,
    outcome: 'playing',
    nextId: 1,
    resources: {
      player: spec.isTutorial
        ? { wood: 420, food: 420, gold: goldStart }
        : isFastSiege
          ? { wood: 240, food: 240, gold: goldStart }
          : { wood: 125, food: 115, gold: goldStart },
      enemy: campaignLv
        ? {
            wood: 135 + campaignLv * 2,
            food: 130 + campaignLv * 2,
            gold: 80 + campaignLv * 2 + (spec.startingGoldBonus ?? 0),
          }
        : {
            wood: 125 + (isImperial ? 45 : 0),
            food: 115 + (isImperial ? 45 : 0),
            gold: goldStart + (isImperial ? 35 : 0),
          },
    },
    buildings: [],
    units: [],
    horses: [],
    relics: [],
    timeline: [],
    townBellSec: 0,
    projectiles: [],
    callouts: [],
    soundEvents: [],
    stats: createBlankMatchStats(),
    enemyWaveTimer: initialWaveSec,
    enemyBuildStage: 0,
    lastUnderAttackHornSec: -30,
    recentTauntSec: -30,
    lastEnemyTauntSec: -40,
    suddenDeathWarned: false,
    warchestTimer: 1.0,
    surgeActive: false,
    warCrySec: 0,
    attackCooldowns: {},
    blastEffects: [],
    ghostBreach: null,
  };

  // Town Centers
  const playerTc = spawnBuilding(state, 'player', 'town_center', PLAYER_TC_POS.x, PLAYER_TC_POS.y, true);
  const enemyTc = spawnBuilding(state, 'enemy', 'town_center', ENEMY_TC_POS.x, ENEMY_TC_POS.y, true);

  if (isFastSiege) {
    // Scale Rival Keep HP smoothly: 220 HP in 45s Tutorial, 640..1000 HP across Campaign, 820 HP in Daily Siege
    if (spec.isTutorial) {
      enemyTc.maxHp = 220;
      enemyTc.hp = 220;
    } else if (spec.isDailySiege) {
      enemyTc.maxHp = 820;
      enemyTc.hp = 820;
    } else if (campaignLv && campaignLv < 14) {
      const scaledHp = Math.round(640 + (campaignLv - 1) * 28);
      enemyTc.maxHp = scaledHp;
      enemyTc.hp = scaledHp;
    } else if (campaignLv && campaignLv >= 45 && spec.isBossLevel) {
      enemyTc.maxHp = 1160;
      enemyTc.hp = 1160;
    }

    const placeSafeCampaignBuilding = (
      team: Team,
      kind: BuildingKind,
      candidates: ReadonlyArray<readonly [number, number]>,
    ) => {
      for (const [cx, cy] of candidates) {
        const prevTiles = state.tiles.map((t) => ({ ...t }));
        const placed = placeBlueprintBuilding(state, team, kind, cx, cy);
        if (!placed) continue;
        const testBlocked = buildBlockedGrid(
          state.tiles,
          state.buildings.filter((b) => b.kind !== 'stone_wall'),
          state.mapSize,
        );
        if (
          findPath(testBlocked, state.mapSize, 9.5, 11.5, ENEMY_TC_POS.x, ENEMY_TC_POS.y, 2)
            .length > 0
        ) {
          return placed;
        }
        state.buildings = state.buildings.filter((b) => b.id !== placed.id);
        state.tiles = prevTiles;
      }
      return null;
    };

    // Player Forward War Camp: Homestead + Barracks + River Guard Watchtower ready at 0:00!
    placeSafeCampaignBuilding('player', 'homestead', [
      [11, 13],
      [11, 14],
      [8, 13],
    ]);
    placeSafeCampaignBuilding('player', 'barracks', [
      [8, 12],
      [11, 12],
      [8, 13],
    ]);
    placeSafeCampaignBuilding('player', 'watchtower', [
      [11, 11],
      [8, 11],
      [11, 10],
      [8, 10],
    ]);

    if (spec.isTutorial) {
      // Gentle training target camp across the bridge (no Guard Tower firing at learning players!)
      placeSafeCampaignBuilding('enemy', 'homestead', [
        [4, 2],
        [7, 2],
      ]);
    } else {
      // CPU Rival Citadel across the river: Homestead + Persona Military Camp + Escalating Guard Towers & Boss Walls
      placeSafeCampaignBuilding('enemy', 'homestead', [
        [4, 2],
        [7, 2],
        [4, 1],
      ]);
      const enemyPrimaryBld: BuildingKind =
        spec.aiPersona === 'longbow_earl'
          ? 'archery_range'
          : spec.aiPersona === 'knight_baron'
            ? 'stable'
            : 'barracks';
      placeSafeCampaignBuilding('enemy', enemyPrimaryBld, [
        [7, 3],
        [7, 2],
        [3, 3],
      ]);
      if (spec.aiPersona === 'monk_abbot' && (campaignLv ?? 20) >= 18) {
        placeSafeCampaignBuilding('enemy', 'monastery', [
          [4, 3],
          [3, 3],
          [8, 3],
        ]);
      }

      if ((campaignLv ?? 0) >= 21 || spec.isDailySiege) {
        // Clash-Royale Twin Flanking Guard Towers overlooking the river crossings
        placeSafeCampaignBuilding('enemy', 'watchtower', [
          [4, 5],
          [3, 5],
          [3, 4],
        ]);
        placeSafeCampaignBuilding('enemy', 'watchtower', [
          [7, 5],
          [8, 4],
          [7, 4],
        ]);
      } else {
        placeSafeCampaignBuilding('enemy', 'watchtower', [
          [6, 5],
          [5, 5],
          [7, 4],
        ]);
      }

      if (spec.isBossLevel) {
        placeBlueprintBuilding(state, 'enemy', 'stone_wall', 5, 4);
        placeBlueprintBuilding(state, 'enemy', 'stone_wall', 6, 4);
      }
    }
  }

  state.initialEnemyBuildingCount = state.buildings.filter(
    (b) => b.team === 'enemy' && b.hp > 0,
  ).length;

  // Player starting villagers: 1 on Wood, 1 on Berries, 1 on Gold in Campaign (or ready next to Gold in Daily)
  const pv1 = spawnUnit(state, 'player', 'villager', 8.5, 13.5);
  pv1.order = { type: 'gather', tileX: 6, tileY: 13, resource: 'wood' };
  const pv2 = spawnUnit(state, 'player', 'villager', 11.5, 12.5);
  pv2.order = { type: 'gather', tileX: 12, tileY: 11, resource: 'food' };
  const pv3 = spawnUnit(state, 'player', 'villager', 8.5, 11.6);
  if (isFastSiege) {
    pv3.order = { type: 'gather', tileX: 7, tileY: 11, resource: 'gold' };
  }
  spawnUnit(state, 'player', 'scout', 9.5, 10.6);
  if (isFastSiege) {
    spawnUnit(state, 'player', 'militia', 10.3, 10.6);
    if (spec.startingPlayerUnits && spec.startingPlayerUnits.length > 0) {
      spawnUnitsAroundKeep(state, 'player', spec.startingPlayerUnits, playerTc);
      if (spec.startingPlayerUnits.includes('dragon')) {
        addCallout(state, playerTc.tileX + 1, playerTc.tileY - 0.5, 'FIRE DRAGON HATCHED!', '#fb923c', 2.2);
        emitSound(state, 'dragon_roar');
      }
    }
  }

  // Enemy starting villagers + scout (+ Boss honour guard & level specialty vanguard)
  const ev1 = spawnUnit(state, 'enemy', 'villager', 7.5, 2.5);
  ev1.order = { type: 'gather', tileX: 9, tileY: 2, resource: 'wood' };
  const ev2 = spawnUnit(state, 'enemy', 'villager', 4.5, 3.5);
  ev2.order = { type: 'gather', tileX: 3, tileY: 4, resource: 'food' };
  const ev3 = spawnUnit(state, 'enemy', 'villager', 7.5, 4.2);
  ev3.order = { type: 'gather', tileX: 8, tileY: 4, resource: 'gold' };
  spawnUnit(state, 'enemy', 'scout', 6.5, 5.2);
  if (campaignLv && spec.isBossLevel) {
    const bossGuardKind: UnitKind =
      spec.aiPersona === 'longbow_earl'
        ? 'archer'
        : spec.aiPersona === 'knight_baron' && campaignLv >= 15
          ? 'knight'
          : 'militia';
    spawnUnit(state, 'enemy', bossGuardKind, 5.6, 4.6);
  }
  if (spec.isTutorial) {
    // Spawn 2 stationary training dummy guards just north of the central bridge in vision range for Arrow Rain!
    const d1 = spawnUnit(state, 'enemy', 'militia', 8.8, 7.2);
    const d2 = spawnUnit(state, 'enemy', 'militia', 9.4, 7.1);
    d1.hp = 35;
    d1.maxHp = 35;
    d2.hp = 35;
    d2.maxHp = 35;
  }
  if (isFastSiege && spec.startingEnemyUnits && spec.startingEnemyUnits.length > 0) {
    spawnUnitsAroundKeep(state, 'enemy', spec.startingEnemyUnits, enemyTc);
  }

  // Spawn symmetric wild fauna & contested Sacred Relics
  spawnSymmetricWildHorses(state);
  spawnSymmetricRelics(state);

  if (spec.isRevengeMatch) {
    state.resources.player.gold += 60;
    state.warCrySec = 6.5;
    addCallout(
      state,
      playerTc.tileX + 1,
      playerTc.tileY - 0.6,
      'REVENGE FURY! +60 GOLD & +30% HASTE!',
      '#fde047',
      2.6,
    );
    emitSound(state, 'war_horn');
  } else if (isFastSiege && !spec.isTutorial) {
    addCallout(
      state,
      9.2,
      9.4,
      `${spec.aiLeaderName}: "Try crossing MY river if you dare!"`,
      '#fca5a5',
      2.4,
    );
  }

  recordTimelinePoint(state);

  recomputeFog(state);
  return state;
}

function canFitBlueprintFootprint(
  state: GameState,
  tileX: number,
  tileY: number,
  size: number,
  allowClearResource: boolean,
): boolean {
  if (!inBounds(tileX, tileY, state.mapSize)) return false;
  if (!inBounds(tileX + size - 1, tileY + size - 1, state.mapSize)) return false;
  for (let dy = 0; dy < size; dy++) {
    for (let dx = 0; dx < size; dx++) {
      const tx = tileX + dx;
      const ty = tileY + dy;
      const tile = state.tiles[ty * state.mapSize + tx];
      if (!tile) return false;
      const isClearGround = tile.kind === 'grass' || tile.kind === 'road';
      const isClearableResource =
        allowClearResource &&
        (tile.kind === 'forest' || tile.kind === 'berry' || tile.kind === 'gold');
      if (!isClearGround && !isClearableResource) return false;
      for (const b of state.buildings) {
        if (b.hp <= 0) continue;
        if (tx >= b.tileX && tx < b.tileX + b.size && ty >= b.tileY && ty < b.tileY + b.size) {
          return false;
        }
      }
    }
  }
  return true;
}

function placeBlueprintBuilding(
  state: GameState,
  team: Team,
  kind: BuildingKind,
  rawX: number,
  rawY: number,
): Building | null {
  const size = BUILDINGS[kind].size;
  const baseX = Math.max(0, Math.min(state.mapSize - size, Math.round(rawX)));
  const baseY = Math.max(0, Math.min(state.mapSize - size, Math.round(rawY)));

  let chosen: { x: number; y: number } | null = null;
  if (canFitBlueprintFootprint(state, baseX, baseY, size, false)) {
    chosen = { x: baseX, y: baseY };
  } else if (canFitBlueprintFootprint(state, baseX, baseY, size, true)) {
    chosen = { x: baseX, y: baseY };
  } else {
    outer: for (let radius = 1; radius <= 3; radius++) {
      for (let dy = -radius; dy <= radius; dy++) {
        for (let dx = -radius; dx <= radius; dx++) {
          const cx = baseX + dx;
          const cy = baseY + dy;
          if (!inBounds(cx, cy, state.mapSize) || !inBounds(cx + size - 1, cy + size - 1, state.mapSize)) {
            continue;
          }
          if (team === 'enemy' && cx + cy > 15) continue;
          if (team === 'player' && cx + cy < 15) continue;
          if (canFitBlueprintFootprint(state, cx, cy, size, true)) {
            chosen = { x: cx, y: cy };
            break outer;
          }
        }
      }
    }
  }

  if (!chosen) return null;
  for (let dy = 0; dy < size; dy++) {
    for (let dx = 0; dx < size; dx++) {
      const t = state.tiles[(chosen.y + dy) * state.mapSize + (chosen.x + dx)];
      if (t && t.kind !== 'road') {
        t.kind = 'grass';
        t.amount = 0;
        t.maxAmount = 0;
      }
    }
  }
  return spawnBuilding(state, team, kind, chosen.x, chosen.y, true);
}

function spawnUnitsAroundKeep(
  state: GameState,
  team: Team,
  unitKinds: readonly UnitKind[],
  keep: Building,
) {
  const blocked = buildBlockedGrid(state.tiles, state.buildings, state.mapSize);
  const frontY = team === 'player' ? keep.tileY - 1 : keep.tileY + keep.size;
  const centerX = keep.tileX + keep.size / 2;

  unitKinds.forEach((kind, idx) => {
    const aliveCount = state.units.filter((u) => u.team === team && u.hp > 0).length;
    if (aliveCount >= POP_HARD_CAP) return;
    const angle = (idx * 2.39996) % (Math.PI * 2);
    const ring = 0.8 + Math.floor(idx / 5) * 0.9;
    const goalX = Math.max(0, Math.min(state.mapSize - 1, Math.round(centerX + Math.cos(angle) * ring)));
    const goalY = Math.max(0, Math.min(state.mapSize - 1, Math.round(frontY + Math.sin(angle) * ring)));
    const tileSpot = nearestWalkableTile(
      blocked,
      state.mapSize,
      goalX,
      goalY,
      centerX,
      frontY + 0.5,
      1,
    );
    const sx = tileSpot
      ? tileSpot.x + 0.32 + ((idx * 0.17) % 0.36)
      : Math.max(0.5, Math.min(state.mapSize - 0.5, centerX));
    const sy = tileSpot
      ? tileSpot.y + 0.32 + (((idx + 2) * 0.19) % 0.36)
      : Math.max(0.5, Math.min(state.mapSize - 0.5, frontY + 0.5));
    spawnUnit(state, team, kind, sx, sy);
  });
}

/**
 * Creates a peaceful Clash-of-Clans / AoE Homestead sandbox (`mode = 'base_builder'`)
 * with full map visibility, generous starting resources, and zero enemy AI.
 */
export function createBaseBuilderState(
  saved?: PlayerBaseBlueprint | null,
  ownerName?: string,
  treasury?: Resources,
): GameState {
  const daily = generateDailySpec();
  const owner = saved?.owner?.trim() || ownerName?.trim() || 'Commander';
  const civ = saved?.civ ?? daily.playerCiv;
  const biome = saved?.biome ?? 'sherwood';
  const enemyCiv: CivId = civ === 'vikings' ? 'britons' : 'vikings';

  const spec: SkirmishSpec = {
    ...daily,
    seed: hashString(`homestead:v1:${biome}`),
    mapName: saved?.empireName?.trim() || `${owner}'s Homestead`,
    biome,
    playerCiv: civ,
    enemyCiv,
    modifier: 'standard',
    chokepointStyle: 'twin_fords',
    parSec: 150,
    isCustom: true,
    customPrompt: `Homestead Builder (${owner})`,
  };

  const tiles = buildMapTiles(spec);
  const fog = new Array<FogState>(MAP_SIZE * MAP_SIZE).fill(2);

  const state: GameState = {
    spec,
    mode: 'base_builder',
    ages: { player: 1, enemy: 1 },
    initialEnemyBuildingCount: 0,
    mapSize: MAP_SIZE,
    tiles,
    fog,
    timeSec: 0,
    tick: 0,
    outcome: 'playing',
    nextId: 1,
    resources: {
      player: treasury
        ? {
            wood: Math.max(0, Math.round(treasury.wood)),
            food: Math.max(0, Math.round(treasury.food)),
            gold: Math.max(0, Math.round(treasury.gold)),
          }
        : { wood: 650, food: 500, gold: 400 },
      enemy: { wood: 0, food: 0, gold: 0 },
    },
    buildings: [],
    units: [],
    horses: [],
    relics: [],
    timeline: [],
    townBellSec: 0,
    projectiles: [],
    callouts: [],
    soundEvents: [],
    stats: createBlankMatchStats(),
    enemyWaveTimer: 999999,
    enemyBuildStage: 0,
    lastUnderAttackHornSec: -30,
    recentTauntSec: -30,
    ghostBreach: null,
  };

  if (saved && saved.buildings.length > 0) {
    // Place Town Center first if present so fortifications align around it
    const ordered = [...saved.buildings].sort((a, b) =>
      a.kind === 'town_center' ? -1 : b.kind === 'town_center' ? 1 : 0,
    );
    for (const item of ordered) {
      const size = BUILDINGS[item.kind].size;
      let tx = item.tileX;
      let ty = item.tileY;
      // If blueprint coordinates were normalized to the northern raid half, reflect back to player half
      if (tx + ty + (size - 1) <= 14) {
        tx = MAP_SIZE - 1 - tx - (size - 1);
        ty = MAP_SIZE - 1 - ty - (size - 1);
      }
      placeBlueprintBuilding(state, 'player', item.kind, tx, ty);
    }
  }

  let playerTc = state.buildings.find((b) => b.team === 'player' && b.kind === 'town_center');
  if (!playerTc) {
    playerTc =
      placeBlueprintBuilding(state, 'player', 'town_center', PLAYER_TC_POS.x, PLAYER_TC_POS.y) ??
      spawnBuilding(state, 'player', 'town_center', PLAYER_TC_POS.x, PLAYER_TC_POS.y, true);
  }

  // Spawn 3 homestead villagers ready to gather, farm, fish, and construct walls
  spawnUnitsAroundKeep(state, 'player', ['villager', 'villager', 'villager'], playerTc);
  const vills = state.units.filter((u) => u.team === 'player' && u.kind === 'villager');
  if (vills[0]) vills[0].order = { type: 'gather', tileX: 6, tileY: 13, resource: 'wood' };
  if (vills[1]) vills[1].order = { type: 'gather', tileX: 12, tileY: 11, resource: 'food' };

  const garrisonToSpawn: UnitKind[] =
    saved && saved.garrison.length > 0 ? saved.garrison.slice(0, 12) : ['scout'];
  spawnUnitsAroundKeep(state, 'player', garrisonToSpawn, playerTc);

  spawnSymmetricWildHorses(state);
  recomputeFog(state);
  return state;
}

/**
 * Serializes all living `'player'` buildings and up to 12 military garrison units
 * into a shareable `PlayerBaseBlueprint` (normalized to northern raid orientation when raided).
 */
export function exportBaseBlueprint(
  state: GameState,
  owner: string,
  empireName?: string,
): PlayerBaseBlueprint {
  const cleanOwner = owner.trim() || 'Commander';
  const cleanName =
    empireName?.trim() || state.spec.mapName?.trim() || `${cleanOwner}'s Keep`;

  const livingPlayerBuildings = state.buildings.filter(
    (b) => b.team === 'player' && b.hp > 0,
  );
  const buildings: SavedBuildingPlacement[] = livingPlayerBuildings.map((b) => ({
    kind: b.kind,
    tileX: b.tileX,
    tileY: b.tileY,
  }));
  if (!buildings.some((b) => b.kind === 'town_center')) {
    buildings.unshift({
      kind: 'town_center',
      tileX: PLAYER_TC_POS.x,
      tileY: PLAYER_TC_POS.y,
    });
  }

  const garrison: UnitKind[] = state.units
    .filter((u) => u.team === 'player' && u.hp > 0 && u.kind !== 'villager')
    .slice(0, 12)
    .map((u) => u.kind);

  return {
    owner: cleanOwner,
    empireName: cleanName,
    civ: state.spec.playerCiv,
    biome: state.spec.biome,
    buildings,
    garrison,
    defenseWins: 0,
    raidsPlayed: 0,
    trophies: 1000,
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Creates a Clash-of-Clans style Player Base Raid (`mode = 'raid'`) against `target`:
 * - Reflects player-half fortress coordinates `(tx, ty)` via 180-deg rotation onto the northern Defender bank.
 * - Spawns `target.garrison` as Red defenders guarding their fortified Keep.
 * - Grants the raiding player a Raider Warchest (`220W, 220F, 160G`) + raiding vanguard!
 */
export function createPlayerRaidState(
  target: PlayerBaseBlueprint,
  playerCiv?: CivId,
): GameState {
  const daily = generateDailySpec();
  const resolvedPlayerCiv: CivId =
    playerCiv ??
    (daily.playerCiv === target.civ
      ? target.civ === 'britons'
        ? 'franks'
        : 'britons'
      : daily.playerCiv);

  const spec: SkirmishSpec = {
    ...daily,
    seed: hashString(`homestead:v1:${target.biome}`),
    mapName: target.empireName || `${target.owner}'s Fortress`,
    biome: target.biome,
    playerCiv: resolvedPlayerCiv,
    enemyCiv: target.civ,
    aiLeaderName: target.owner || 'Defender',
    modifier: 'standard',
    chokepointStyle: 'twin_fords',
    parSec: 120,
    isCustom: true,
    customPrompt: `Raid vs ${target.owner}`,
  };

  const tiles = buildMapTiles(spec);
  const fog = new Array<FogState>(MAP_SIZE * MAP_SIZE).fill(0);

  const state: GameState = {
    spec,
    mode: 'raid',
    raidTargetOwner: target.owner,
    ages: { player: 1, enemy: 1 },
    initialEnemyBuildingCount: 0,
    mapSize: MAP_SIZE,
    tiles,
    fog,
    timeSec: 0,
    tick: 0,
    outcome: 'playing',
    nextId: 1,
    resources: {
      player: { wood: 280, food: 280, gold: 220 },
      enemy: { wood: 140, food: 140, gold: 90 },
    },
    buildings: [],
    units: [],
    horses: [],
    relics: [],
    timeline: [],
    townBellSec: 0,
    projectiles: [],
    callouts: [],
    soundEvents: [],
    stats: createBlankMatchStats(),
    enemyWaveTimer: 72,
    enemyBuildStage: 0,
    lastUnderAttackHornSec: -30,
    recentTauntSec: -30,
    ghostBreach: null,
  };

  // 1. Raiding Player Forward Siege Camp + Raider Host
  spawnBuilding(state, 'player', 'town_center', PLAYER_TC_POS.x, PLAYER_TC_POS.y, true);
  placeBlueprintBuilding(state, 'player', 'homestead', 12, 13);
  placeBlueprintBuilding(state, 'player', 'barracks', 9, 12);
  placeBlueprintBuilding(state, 'player', 'watchtower', 10, 11);
  const pv1 = spawnUnit(state, 'player', 'villager', 8.5, 13.5);
  pv1.order = { type: 'gather', tileX: 6, tileY: 13, resource: 'wood' };
  const pv2 = spawnUnit(state, 'player', 'villager', 11.5, 12.5);
  pv2.order = { type: 'gather', tileX: 12, tileY: 11, resource: 'food' };
  const pv3 = spawnUnit(state, 'player', 'villager', 8.5, 11.6);
  pv3.order = { type: 'gather', tileX: 7, tileY: 11, resource: 'gold' };

  // Raiding vanguard: 2 Men-at-Arms, 2 Archers, 2 Heavy Knights, 1 Scout
  spawnUnit(state, 'player', 'militia', 9.2, 10.6);
  spawnUnit(state, 'player', 'militia', 10.2, 10.6);
  spawnUnit(state, 'player', 'archer', 8.7, 11.2);
  spawnUnit(state, 'player', 'archer', 10.7, 11.2);
  spawnUnit(state, 'player', 'knight', 9.3, 11.3);
  spawnUnit(state, 'player', 'knight', 10.1, 11.3);
  spawnUnit(state, 'player', 'scout', 9.7, 9.9);

  // 2. Defender Fortress on Northern Half (180-degree reflection if tx + ty > 15)
  const orderedDefenderBlds = [...target.buildings].sort((a, b) =>
    a.kind === 'town_center' ? -1 : b.kind === 'town_center' ? 1 : 0,
  );
  for (const item of orderedDefenderBlds) {
    const size = BUILDINGS[item.kind].size;
    let bx = item.tileX;
    let by = item.tileY;
    if (bx + by > 15) {
      bx = MAP_SIZE - 1 - bx - (size - 1);
      by = MAP_SIZE - 1 - by - (size - 1);
    }
    placeBlueprintBuilding(state, 'enemy', item.kind, bx, by);
  }

  let enemyTc = state.buildings.find((b) => b.team === 'enemy' && b.kind === 'town_center');
  if (!enemyTc) {
    enemyTc =
      placeBlueprintBuilding(state, 'enemy', 'town_center', ENEMY_TC_POS.x, ENEMY_TC_POS.y) ??
      spawnBuilding(state, 'enemy', 'town_center', ENEMY_TC_POS.x, ENEMY_TC_POS.y, true);
  }
  state.initialEnemyBuildingCount = state.buildings.filter(
    (b) => b.team === 'enemy' && b.hp > 0,
  ).length;

  // Spawn Defender Garrison + 2 base villagers
  const defenderGarrison: UnitKind[] =
    target.garrison.length > 0 ? target.garrison.slice(0, 12) : ['pikeman', 'archer', 'militia'];
  spawnUnitsAroundKeep(state, 'enemy', defenderGarrison, enemyTc);
  spawnUnitsAroundKeep(state, 'enemy', ['villager', 'villager'], enemyTc);

  spawnSymmetricWildHorses(state);
  spawnSymmetricRelics(state);
  recordTimelinePoint(state);
  recomputeFog(state);
  return state;
}

export function canPlaceBuilding(
  state: GameState,
  team: Team,
  kind: BuildingKind,
  tileX: number,
  tileY: number,
): boolean {
  const size = BUILDINGS[kind].size;
  if (!inBounds(tileX, tileY, state.mapSize)) return false;
  if (!inBounds(tileX + size - 1, tileY + size - 1, state.mapSize)) return false;

  for (let dy = 0; dy < size; dy++) {
    for (let dx = 0; dx < size; dx++) {
      const tx = tileX + dx;
      const ty = tileY + dy;
      const idx = ty * state.mapSize + tx;
      const tile = state.tiles[idx];
      if (tile.kind !== 'grass' && tile.kind !== 'road') return false;
      if (team === 'player' && state.fog[idx] === 0) return false;
      for (const b of state.buildings) {
        if (b.hp <= 0) continue;
        if (tx >= b.tileX && tx < b.tileX + b.size && ty >= b.tileY && ty < b.tileY + b.size) {
          return false;
        }
      }
    }
  }
  return true;
}

export function cmdPlaceBuilding(
  state: GameState,
  team: Team,
  kind: BuildingKind,
  tileX: number,
  tileY: number,
  preferredUnitIds?: number[],
): Building | null {
  if (state.outcome !== 'playing') return null;
  if (!canPlaceBuilding(state, team, kind, tileX, tileY)) return null;
  const cost = getEffectiveBuildingCost(state.spec, team, kind);
  if (!canAfford(state.resources[team], cost)) return null;

  spendResources(state.resources[team], cost);
  const b = spawnBuilding(state, team, kind, tileX, tileY, false);

  // Dispatch nearest villager (or selected villagers) to hammer the site
  const candidates = state.units.filter(
    (u) =>
      u.team === team &&
      u.hp > 0 &&
      u.kind === 'villager' &&
      (!preferredUnitIds?.length || preferredUnitIds.includes(u.id)),
  );
  const pool =
    candidates.length > 0
      ? candidates
      : state.units.filter((u) => u.team === team && u.hp > 0 && u.kind === 'villager');

  if (pool.length > 0) {
    // Prefer an idle villager first, else closest villager
    pool.sort((a, bUnit) => {
      const aIdle = a.order.type === 'idle' ? 0 : 1;
      const bIdle = bUnit.order.type === 'idle' ? 0 : 1;
      if (aIdle !== bIdle) return aIdle - bIdle;
      const da = Math.hypot(a.x - (tileX + 0.5), a.y - (tileY + 0.5));
      const db = Math.hypot(bUnit.x - (tileX + 0.5), bUnit.y - (tileY + 0.5));
      return da - db;
    });
    const chosen = preferredUnitIds?.length ? pool.slice(0, 2) : pool.slice(0, 1);
    for (const v of chosen) {
      v.order = { type: 'build', buildingId: b.id };
      v.path = [];
    }
  }

  if (team === 'player') {
    emitSound(state, 'build_place');
    recomputeFog(state);
  }
  return b;
}

export function cmdDemolishBuilding(
  state: GameState,
  team: Team,
  tileX: number,
  tileY: number,
): boolean {
  if (state.outcome !== 'playing') return false;
  const tx = Math.floor(tileX);
  const ty = Math.floor(tileY);
  const idx = state.buildings.findIndex(
    (b) =>
      b.team === team &&
      b.hp > 0 &&
      b.kind !== 'town_center' &&
      tx >= b.tileX &&
      tx < b.tileX + b.size &&
      ty >= b.tileY &&
      ty < b.tileY + b.size,
  );
  if (idx === -1) return false;

  const target = state.buildings[idx];
  const cost = getEffectiveBuildingCost(state.spec, team, target.kind);
  state.resources[team].wood += Math.round(cost.wood * 0.75);
  state.resources[team].food += Math.round(cost.food * 0.75);
  state.resources[team].gold += Math.round(cost.gold * 0.75);

  state.buildings.splice(idx, 1);
  for (const u of state.units) {
    if (
      (u.order.type === 'build' ||
        u.order.type === 'attack_building' ||
        u.order.type === 'farm' ||
        u.order.type === 'repair') &&
      u.order.buildingId === target.id
    ) {
      u.order = { type: 'idle' };
      u.path = [];
    }
  }

  addCallout(
    state,
    target.tileX + target.size / 2,
    target.tileY + target.size / 2,
    'Cleared +Refund',
    '#93c5fd',
    1.1,
  );
  if (team === 'player') {
    emitSound(state, 'build_place');
    recomputeFog(state);
  }
  return true;
}

export function cmdAdvanceAge(state: GameState, team: Team): boolean {
  if (state.outcome !== 'playing') return false;
  if (!state.ages) {
    state.ages = { player: 1, enemy: 1 };
  }
  if (state.ages[team] === 2) return false;
  if (!canAfford(state.resources[team], CASTLE_AGE_COST)) return false;

  spendResources(state.resources[team], CASTLE_AGE_COST);
  state.ages[team] = 2;

  let calloutX = team === 'player' ? PLAYER_TC_POS.x + 1 : ENEMY_TC_POS.x + 1;
  let calloutY = team === 'player' ? PLAYER_TC_POS.y + 0.5 : ENEMY_TC_POS.y + 0.5;
  for (const b of state.buildings) {
    if (b.team === team && b.hp > 0 && b.kind === 'town_center') {
      b.maxHp += 250;
      b.hp += 250;
      calloutX = b.tileX + b.size / 2;
      calloutY = b.tileY + 0.4;
    }
  }

  const tamed = countTamedHorses(state, team);
  for (const u of state.units) {
    if (u.team === team && u.hp > 0) {
      const nextSt = getEffectiveUnitStats(state.spec, team, u.kind, tamed, 2);
      if (nextSt.maxHp > u.maxHp) {
        const hpGain = nextSt.maxHp - u.maxHp;
        u.maxHp = nextSt.maxHp;
        u.hp = Math.min(u.maxHp, u.hp + hpGain);
      }
    }
  }

  emitSound(state, 'age_up');
  addCallout(state, calloutX, calloutY, 'CASTLE AGE REACHED!', '#fde047', 2.4);
  return true;
}

export function cmdTrainUnit(
  state: GameState,
  team: Team,
  kind: UnitKind,
  preferredBuildingId?: number,
): boolean {
  if (state.outcome !== 'playing') return false;
  if (
    team === 'player' &&
    (state.spec.campaignLevel || state.spec.isTutorial || state.spec.isDailySiege) &&
    !isUnitUnlockedForSpec(state.spec, kind)
  ) {
    return false;
  }
  if (UNITS[kind].requiresCastleAge && (state.ages?.[team] ?? 1) < 2) return false;
  const requiredBuilding = UNITS[kind].trainedAt;
  const producers = state.buildings.filter(
    (b) => b.team === team && b.hp > 0 && b.built && b.kind === requiredBuilding && b.queue.length < 5,
  );
  if (producers.length === 0) return false;

  const pop = getTeamPop(state, team);
  if (pop.current >= pop.cap) return false;

  const cost = getEffectiveUnitCost(state.spec, team, kind);
  if (!canAfford(state.resources[team], cost)) return false;

  producers.sort((a, b) => {
    if (a.id === preferredBuildingId) return -1;
    if (b.id === preferredBuildingId) return 1;
    return a.queue.length - b.queue.length;
  });

  const producer = producers[0];
  spendResources(state.resources[team], cost);
  const st = getEffectiveUnitStats(
    state.spec,
    team,
    kind,
    countTamedHorses(state, team),
    state.ages?.[team] ?? 1,
  );
  producer.queue.push({
    unit: kind,
    remainingSec: st.trainTimeSec,
    totalSec: st.trainTimeSec,
  });
  return true;
}

export function cmdIssueOrder(
  state: GameState,
  team: Team,
  unitIds: number[],
  tileX: number,
  tileY: number,
): 'gather' | 'build' | 'attack' | 'convert' | 'move' | null {
  if (state.outcome !== 'playing' || unitIds.length === 0) return null;
  const selected = state.units.filter((u) => u.team === team && u.hp > 0 && unitIds.includes(u.id));
  if (selected.length === 0) return null;

  const tx = Math.max(0, Math.min(state.mapSize - 1, Math.floor(tileX)));
  const ty = Math.max(0, Math.min(state.mapSize - 1, Math.floor(tileY)));
  const clickX = tx + 0.5;
  const clickY = ty + 0.5;

  // 1. Check enemy unit near target tile (player cannot lock onto units hidden in Fog of War)
  const enemyUnits = state.units
    .filter(
      (u) =>
        u.team !== team &&
        u.hp > 0 &&
        Math.hypot(u.x - clickX, u.y - clickY) <= 1.25 &&
        (team !== 'player' || isPointVisibleToPlayer(state, u.x, u.y)),
    )
    .sort((a, b) => Math.hypot(a.x - clickX, a.y - clickY) - Math.hypot(b.x - clickX, b.y - clickY));

  if (enemyUnits.length > 0) {
    const target = enemyUnits[0];
    let anyConvert = false;
    for (const u of selected) {
      u.path = [];
      if (u.kind === 'monk') {
        u.order = { type: 'convert', targetId: target.id };
        anyConvert = true;
      } else {
        u.order = { type: 'attack_unit', targetId: target.id };
      }
    }
    if (team === 'player') emitSound(state, anyConvert ? 'wololo' : 'order_attack');
    return anyConvert ? 'convert' : 'attack';
  }

  // 1b. Check clickable Wild Boar near target tile (lurable AoE II big game!)
  if (state.horses && state.horses.length > 0) {
    const clickedBoar = state.horses
      .filter(
        (h) =>
          h.kind === 'boar' &&
          (h.hp === undefined || h.hp > 0) &&
          Math.hypot(h.x - clickX, h.y - clickY) <= 1.35 &&
          (team !== 'player' || isPointVisibleToPlayer(state, h.x, h.y)),
      )
      .sort(
        (a, b) =>
          Math.hypot(a.x - clickX, a.y - clickY) - Math.hypot(b.x - clickX, b.y - clickY),
      )[0];
    if (clickedBoar && selected.some((u) => u.kind !== 'monk')) {
      for (const u of selected) {
        if (u.kind === 'monk') continue;
        u.path = [];
        u.order = { type: 'hunt_boar', boarId: clickedBoar.id };
      }
      if (team === 'player') emitSound(state, 'order_attack');
      return 'attack';
    }
  }

  // 2. Check building on target tile
  const clickedBuilding = state.buildings.find(
    (b) =>
      b.hp > 0 &&
      tx >= b.tileX &&
      tx < b.tileX + b.size &&
      ty >= b.tileY &&
      ty < b.tileY + b.size,
  );
  if (clickedBuilding) {
    if (clickedBuilding.team !== team) {
      if (team !== 'player' || isBuildingKnownToPlayer(state, clickedBuilding)) {
        for (const u of selected) {
          u.path = [];
          u.order = { type: 'attack_building', buildingId: clickedBuilding.id };
        }
        if (team === 'player') emitSound(state, 'order_attack');
        return 'attack';
      }
    } else if (!clickedBuilding.built) {
      let assigned = false;
      for (const u of selected) {
        if (u.kind === 'villager') {
          u.path = [];
          u.order = { type: 'build', buildingId: clickedBuilding.id };
          assigned = true;
        }
      }
      if (assigned) {
        if (team === 'player') emitSound(state, 'order_move');
        return 'build';
      }
    } else if (clickedBuilding.hp < clickedBuilding.maxHp) {
      let assigned = false;
      for (const u of selected) {
        if (u.kind === 'villager') {
          u.path = [];
          u.order = { type: 'repair', buildingId: clickedBuilding.id };
          assigned = true;
        }
      }
      if (assigned) {
        if (team === 'player') emitSound(state, 'order_move');
        return 'build';
      }
    } else if (clickedBuilding.kind === 'farm') {
      let assigned = false;
      for (const u of selected) {
        if (u.kind === 'villager') {
          u.path = [];
          u.order = { type: 'farm', buildingId: clickedBuilding.id };
          assigned = true;
        }
      }
      if (assigned) {
        if (team === 'player') emitSound(state, 'order_move');
        return 'gather';
      }
    }
  }

  // 3. Check resource tile for villagers (requires explored/visible tile for player)
  const tile = state.tiles[ty * state.mapSize + tx];
  const resKind = tile ? tileToResource(tile.kind) : null;
  if (resKind && tile.amount > 0 && (team !== 'player' || isTileKnownToPlayer(state, tx, ty))) {
    let anyVillager = false;
    for (const u of selected) {
      u.path = [];
      if (u.kind === 'villager') {
        u.order = { type: 'gather', tileX: tx, tileY: ty, resource: resKind };
        anyVillager = true;
      } else {
        u.order = { type: 'move', tx: clickX, ty: clickY, attackMove: true };
      }
    }
    if (anyVillager) {
      if (team === 'player') emitSound(state, 'order_move');
      return 'gather';
    }
  }

  // 3b. Check neutral uncarried Relic on/near target tile for military & monk units
  if (state.relics && state.relics.length > 0) {
    const targetRelic = state.relics.find(
      (r) =>
        r.carrierUnitId === null &&
        r.owner === 'neutral' &&
        (team !== 'player' || isTileKnownToPlayer(state, Math.floor(r.x), Math.floor(r.y))) &&
        Math.hypot(r.x - clickX, r.y - clickY) <= 1.35,
    );
    if (targetRelic && selected.some((u) => u.kind !== 'villager')) {
      for (const u of selected) {
        u.path = [];
        u.order = {
          type: 'move',
          tx: targetRelic.x,
          ty: targetRelic.y,
          attackMove: false,
        };
      }
      if (team === 'player') emitSound(state, 'order_move');
      return 'move';
    }
  }

  // 4. Standard move / attack-move with gentle formation spread
  selected.forEach((u, idx) => {
    const spreadAngle = (idx * 2.39996) % (Math.PI * 2);
    const radius = idx === 0 ? 0 : Math.min(1.1, 0.35 * Math.ceil(idx / 4));
    const gx = Math.max(0.5, Math.min(state.mapSize - 0.5, clickX + Math.cos(spreadAngle) * radius));
    const gy = Math.max(0.5, Math.min(state.mapSize - 0.5, clickY + Math.sin(spreadAngle) * radius));
    u.path = [];
    u.order = {
      type: 'move',
      tx: gx,
      ty: gy,
      attackMove: u.kind !== 'villager' && u.kind !== 'monk',
    };
  });
  if (team === 'player') emitSound(state, 'order_move');
  return 'move';
}

export function cmdSetRallyPoint(
  state: GameState,
  team: Team,
  buildingId: number,
  tileX: number,
  tileY: number,
): boolean {
  if (state.outcome !== 'playing') return false;
  const b = state.buildings.find(
    (bld) =>
      bld.id === buildingId &&
      bld.team === team &&
      bld.hp > 0 &&
      (bld.kind === 'town_center' ||
        bld.kind === 'barracks' ||
        bld.kind === 'archery_range' ||
        bld.kind === 'stable' ||
        bld.kind === 'monastery' ||
        bld.kind === 'watchtower'),
  );
  if (!b) return false;

  const tx = Math.max(0, Math.min(state.mapSize - 1, Math.floor(tileX)));
  const ty = Math.max(0, Math.min(state.mapSize - 1, Math.floor(tileY)));
  b.rallyX = tx + 0.5;
  b.rallyY = ty + 0.5;
  if (team === 'player') {
    emitSound(state, 'rally_set');
    addCallout(state, b.rallyX, b.rallyY - 0.2, 'Rally Flag Set', '#93c5fd', 1.1);
  }
  return true;
}

export function cmdCancelQueueItem(
  state: GameState,
  team: Team,
  buildingId: number,
  queueIndex?: number,
): boolean {
  if (state.outcome !== 'playing') return false;
  const b = state.buildings.find(
    (bld) => bld.id === buildingId && bld.team === team && bld.hp > 0 && bld.queue.length > 0,
  );
  if (!b) return false;

  const idx = queueIndex === undefined ? b.queue.length - 1 : Math.floor(queueIndex);
  if (idx < 0 || idx >= b.queue.length) return false;

  const [removed] = b.queue.splice(idx, 1);
  if (!removed) return false;

  const refund = getEffectiveUnitCost(state.spec, team, removed.unit);
  state.resources[team].wood += refund.wood;
  state.resources[team].food += refund.food;
  state.resources[team].gold += refund.gold;
  return true;
}

function reTaskIdleTownVillagers(state: GameState, team: Team, tc: Building) {
  const villagers = state.units.filter(
    (u) => u.team === team && u.hp > 0 && u.kind === 'villager',
  );
  const resCycle: readonly ResourceKind[] = ['wood', 'food', 'gold'];
  let idx = 0;
  for (const v of villagers) {
    const isReturningFromBell =
      v.order.type === 'move' &&
      !v.order.attackMove &&
      Math.hypot(v.order.tx - (tc.tileX + 1), v.order.ty - (tc.tileY + 1)) <= 1.2;
    if (v.order.type !== 'idle' && !isReturningFromBell) continue;
    const desired = resCycle[idx % resCycle.length];
    idx++;
    const tile =
      findNearestResourceTile(state, desired, v.x, v.y, 10, team) ??
      findNearestResourceTile(state, 'wood', v.x, v.y, 12, team) ??
      findNearestResourceTile(state, 'gold', v.x, v.y, 12, team);
    if (tile) {
      const res = tileToResource(state.tiles[tile.y * state.mapSize + tile.x]?.kind ?? 'grass');
      if (res) {
        v.path = [];
        v.order = { type: 'gather', tileX: tile.x, tileY: tile.y, resource: res };
      }
    }
  }
}

export function cmdRingTownBell(state: GameState, team: Team): boolean {
  if (state.outcome !== 'playing') return false;
  const tc = state.buildings.find(
    (b) => b.team === team && b.hp > 0 && b.kind === 'town_center',
  );
  if (!tc) return false;

  if (team === 'player') {
    if ((state.townBellSec ?? 0) > 0) {
      state.townBellSec = 0;
      reTaskIdleTownVillagers(state, 'player', tc);
      addCallout(state, tc.tileX + 1, tc.tileY + 0.4, 'All Clear! Back to Work', '#86efac', 1.4);
      return true;
    }
    state.townBellSec = 12;
    state.stats.townBellsRung = (state.stats.townBellsRung ?? 0) + 1;
    emitSound(state, 'town_bell');
    addCallout(state, tc.tileX + 1, tc.tileY + 0.4, 'TOWN BELL! To the Keep!', '#fde047', 1.9);
  }

  const tcCx = tc.tileX + tc.size / 2;
  const tcCy = tc.tileY + tc.size / 2;
  for (const u of state.units) {
    if (u.team !== team || u.hp <= 0 || u.kind !== 'villager') continue;
    if (Math.hypot(u.x - tcCx, u.y - tcCy) <= 8.5) {
      u.path = [];
      u.order = { type: 'move', tx: tcCx, ty: tcCy, attackMove: false };
    }
  }
  return true;
}

export function cmdAttackEnemyKeep(state: GameState, team: Team): number {
  if (state.outcome !== 'playing') return 0;
  const enemyTc = state.buildings.find((b) => b.team !== team && b.kind === 'town_center' && b.hp > 0);
  const army = state.units.filter((u) => u.team === team && u.hp > 0 && u.kind !== 'villager');
  if (!enemyTc || army.length === 0) return 0;
  for (const u of army) {
    u.path = [];
    if (u.kind === 'monk') {
      u.order = {
        type: 'move',
        tx: enemyTc.tileX + 1,
        ty: enemyTc.tileY + (team === 'player' ? 2.8 : -0.8),
        attackMove: false,
      };
    } else {
      u.order = {
        type: 'move',
        tx: enemyTc.tileX + 1,
        ty: enemyTc.tileY + 1,
        attackMove: true,
      };
    }
  }
  if (team === 'player') emitSound(state, 'order_attack');
  return army.length;
}

export function cmdTriggerTaunt(state: GameState, tauntId: TauntId) {
  if (state.outcome !== 'playing') return;
  const taunt = TAUNTS.find((t) => t.id === tauntId);
  if (!taunt) return;
  const tc = state.buildings.find((b) => b.team === 'player' && b.kind === 'town_center');
  const cx = tc ? tc.tileX + 1 : 9.5;
  const cy = tc ? tc.tileY + 0.5 : 12;
  addCallout(state, cx, cy, `[Taunt] ${taunt.quote}`, '#f59e0b', 2.2);
  state.stats.tauntsUsed++;
  if (tauntId === '30') state.recentTauntSec = state.timeSec;
  if (state.timeSec - (state.lastEnemyTauntSec ?? -40) < 28) {
    state.warCrySec = Math.max(state.warCrySec ?? 0, 2.8);
    addCallout(state, cx, cy - 0.55, 'CLAPBACK FURY! +30% HASTE!', '#fde047', 1.8);
  }
}

function addBlastEffect(state: GameState, x: number, y: number, radius: number, color: string, ttl = 0.65) {
  if (!state.blastEffects) state.blastEffects = [];
  state.blastEffects.push({
    id: state.nextId++,
    x,
    y,
    radius,
    color,
    ttl,
    maxTtl: ttl,
  });
}

function findRoyalAttackTarget(
  state: GameState,
  preferBuildings: boolean,
): { x: number; y: number } {
  const visibleEnemyUnits = state.units.filter(
    (u) => u.team === 'enemy' && u.hp > 0 && isPointVisibleToPlayer(state, u.x, u.y),
  );
  const enemyBuildings = state.buildings.filter((b) => b.team === 'enemy' && b.hp > 0);

  if (preferBuildings && enemyBuildings.length > 0) {
    const frontTower = enemyBuildings
      .filter((b) => b.kind === 'watchtower')
      .sort((a, b) => b.tileY - a.tileY)[0];
    const chosenB = frontTower ?? enemyBuildings.find((b) => b.kind === 'town_center') ?? enemyBuildings[0];
    return {
      x: chosenB.tileX + chosenB.size / 2,
      y: chosenB.tileY + chosenB.size / 2,
    };
  }

  if (visibleEnemyUnits.length > 0) {
    let best = visibleEnemyUnits[0];
    let bestCluster = -1;
    for (const cand of visibleEnemyUnits) {
      let neighbors = 0;
      for (const other of visibleEnemyUnits) {
        if (Math.hypot(other.x - cand.x, other.y - cand.y) <= 2.3) neighbors++;
      }
      if (neighbors > bestCluster || (neighbors === bestCluster && cand.y > best.y)) {
        bestCluster = neighbors;
        best = cand;
      }
    }
    return { x: best.x, y: best.y };
  }

  const fallbackB =
    enemyBuildings.filter((b) => b.kind === 'watchtower').sort((a, b) => b.tileY - a.tileY)[0] ??
    enemyBuildings.find((b) => b.kind === 'town_center');
  if (fallbackB) {
    return {
      x: fallbackB.tileX + fallbackB.size / 2,
      y: fallbackB.tileY + fallbackB.size / 2,
    };
  }
  return { x: ENEMY_TC_POS.x + 1, y: ENEMY_TC_POS.y + 1 };
}

export function getEffectiveAttackCooldown(spec: SkirmishSpec, attackId: RoyalAttackId): number {
  let cd = ROYAL_ATTACKS[attackId].cooldownSec;
  if (spec.specialtyRule === 'sky_volley' && (attackId === 'arrow_volley' || attackId === 'dragon_strike')) {
    cd -= 4;
  } else if (spec.specialtyRule === 'war_horn_fury' && attackId === 'war_cry') {
    cd -= 4;
  } else if (spec.specialtyRule === 'greek_naphtha' && attackId === 'greek_fire') {
    cd -= 5;
  }
  return Math.max(8, cd);
}

/**
 * Fires a one-tap Tactical Royal Attack / Siege Weapon power (`arrow_volley`, `war_cry`,
 * `greek_fire`, or `dragon_strike`) in Campaign Mode!
 */
export function cmdTriggerRoyalAttack(state: GameState, attackId: RoyalAttackId): boolean {
  if (state.outcome !== 'playing') return false;
  const spec = ROYAL_ATTACKS[attackId];
  if (!spec) return false;
  const lv = state.spec.isTutorial ? 15 : state.spec.campaignLevel ?? 50;
  if (lv < spec.unlockLevel) return false;
  if (!state.attackCooldowns) state.attackCooldowns = {};
  if ((state.attackCooldowns[attackId] ?? 0) > 0) return false;

  state.attackCooldowns[attackId] = getEffectiveAttackCooldown(state.spec, attackId);
  const playerTc = state.buildings.find((b) => b.team === 'player' && b.kind === 'town_center' && b.hp > 0);
  const originX = playerTc ? playerTc.tileX + 1 : PLAYER_TC_POS.x + 1;
  const originY = playerTc ? playerTc.tileY + 1 : PLAYER_TC_POS.y + 1;

  if (attackId === 'war_cry') {
    state.warCrySec = 7.0;
    const army = state.units.filter((u) => u.team === 'player' && u.hp > 0 && u.kind !== 'villager');
    let cx = originX;
    let cy = originY - 1;
    if (army.length > 0) {
      let sx = 0;
      let sy = 0;
      for (const u of army) {
        u.hp = Math.min(u.maxHp, u.hp + 22);
        sx += u.x;
        sy += u.y;
      }
      cx = sx / army.length;
      cy = sy / army.length;
    }
    addBlastEffect(state, cx, cy, 2.2, '#fde047', 0.85);
    addCallout(state, cx, cy - 0.35, 'WAR-HORN FURY! +30% SPEED & ATK', '#fde047', 2.0);
    emitSound(state, 'war_horn');
    return true;
  }

  const target = findRoyalAttackTarget(state, attackId === 'greek_fire');

  if (attackId === 'arrow_volley') {
    const offsets: ReadonlyArray<readonly [number, number]> = [
      [0, 0],
      [-0.7, -0.4],
      [0.7, -0.4],
      [-0.5, 0.6],
      [0.6, 0.5],
      [0, -0.8],
      [0.2, 0.8],
    ];
    for (const [ox, oy] of offsets) {
      state.projectiles.push({
        id: state.nextId++,
        team: 'player',
        kind: 'arrow',
        fromX: Math.max(0.5, Math.min(state.mapSize - 0.5, target.x + ox - 1.5)),
        fromY: Math.max(0.5, Math.min(state.mapSize - 0.5, target.y + oy + 3.2)),
        toX: Math.max(0.5, Math.min(state.mapSize - 0.5, target.x + ox)),
        toY: Math.max(0.5, Math.min(state.mapSize - 0.5, target.y + oy)),
        progress: 0,
        speed: 11.5,
        damage: 0,
      });
    }
    for (const u of state.units) {
      if (u.team === 'enemy' && u.hp > 0 && Math.hypot(u.x - target.x, u.y - target.y) <= spec.radius) {
        applyUnitHit(state, u, spec.unitDamage);
      }
    }
    for (const b of state.buildings) {
      if (b.team === 'enemy' && b.hp > 0 && distanceToBuilding(target.x, target.y, b) <= spec.radius) {
        applyBuildingHit(state, b, spec.buildingDamage);
      }
    }
    addBlastEffect(state, target.x, target.y, spec.radius, '#fb923c', 0.75);
    addCallout(state, target.x, target.y - 0.35, 'FLAMING ARROW RAIN!', '#fdba74', 1.8);
    emitSound(state, 'spell_cast');
    return true;
  }

  if (attackId === 'greek_fire') {
    state.projectiles.push({
      id: state.nextId++,
      team: 'player',
      kind: 'fireball',
      fromX: originX,
      fromY: originY,
      toX: target.x,
      toY: target.y,
      progress: 0,
      speed: 9.2,
      damage: 0,
    });
    for (const u of state.units) {
      if (u.team === 'enemy' && u.hp > 0 && Math.hypot(u.x - target.x, u.y - target.y) <= spec.radius) {
        applyUnitHit(state, u, spec.unitDamage);
      }
    }
    for (const b of state.buildings) {
      if (b.team === 'enemy' && b.hp > 0 && distanceToBuilding(target.x, target.y, b) <= spec.radius) {
        applyBuildingHit(state, b, spec.buildingDamage);
      }
    }
    addBlastEffect(state, target.x, target.y, spec.radius, '#ef4444', 0.85);
    addCallout(state, target.x, target.y - 0.35, 'GREEK FIRE STRIKE!', '#fca5a5', 1.9);
    emitSound(state, 'cannon_boom');
    return true;
  }

  // dragon_strike: Sky Dragon Fury!
  const drakeOffsets: ReadonlyArray<readonly [number, number]> = [
    [0, 0],
    [-0.9, 0.4],
    [0.9, -0.4],
  ];
  for (const [ox, oy] of drakeOffsets) {
    state.projectiles.push({
      id: state.nextId++,
      team: 'player',
      kind: 'fireball',
      fromX: Math.max(0.5, Math.min(state.mapSize - 0.5, target.x + ox - 2.2)),
      fromY: Math.max(0.5, Math.min(state.mapSize - 0.5, target.y + oy + 2.6)),
      toX: Math.max(0.5, Math.min(state.mapSize - 0.5, target.x + ox)),
      toY: Math.max(0.5, Math.min(state.mapSize - 0.5, target.y + oy)),
      progress: 0,
      speed: 10.5,
      damage: 0,
    });
  }
  for (const u of state.units) {
    if (u.team === 'enemy' && u.hp > 0 && Math.hypot(u.x - target.x, u.y - target.y) <= spec.radius) {
      applyUnitHit(state, u, spec.unitDamage);
    }
  }
  for (const b of state.buildings) {
    if (b.team === 'enemy' && b.hp > 0 && distanceToBuilding(target.x, target.y, b) <= spec.radius) {
      applyBuildingHit(state, b, spec.buildingDamage);
    }
  }
  addBlastEffect(state, target.x, target.y, spec.radius, '#f97316', 0.95);
  addCallout(state, target.x, target.y - 0.4, 'SKY DRAGON FURY!', '#fb923c', 2.2);
  emitSound(state, 'dragon_roar');
  return true;
}

function findNearestDropoff(state: GameState, team: Team, x: number, y: number): Building | null {
  let best: Building | null = null;
  let bestDist = Infinity;
  for (const b of state.buildings) {
    if (b.team !== team || b.hp <= 0 || !b.built) continue;
    if (b.kind !== 'town_center' && b.kind !== 'homestead') continue;
    const cx = b.tileX + b.size / 2;
    const cy = b.tileY + b.size / 2;
    const d = Math.hypot(cx - x, cy - y);
    if (d < bestDist) {
      bestDist = d;
      best = b;
    }
  }
  return best;
}

function findNearestResourceTile(
  state: GameState,
  resource: ResourceKind,
  fromX: number,
  fromY: number,
  maxDist = 9,
  team?: Team,
): { x: number; y: number } | null {
  let best: { x: number; y: number } | null = null;
  let bestDist = maxDist;
  for (const t of state.tiles) {
    if (t.amount <= 0) continue;
    if (tileToResource(t.kind) !== resource) continue;
    if (team === 'player' && !isTileKnownToPlayer(state, t.x, t.y)) continue;
    const d = Math.hypot(t.x + 0.5 - fromX, t.y + 0.5 - fromY);
    if (d < bestDist) {
      bestDist = d;
      best = { x: t.x, y: t.y };
    }
  }
  return best;
}

function moveUnitToward(
  state: GameState,
  blocked: Uint8Array,
  unit: Unit,
  goalX: number,
  goalY: number,
  dt: number,
  goalFootprint = 1,
) {
  const st = getEffectiveUnitStats(
    state.spec,
    unit.team,
    unit.kind,
    countTamedHorses(state, unit.team),
    state.ages?.[unit.team] ?? 1,
    unit.team === 'player' && (state.warCrySec ?? 0) > 0,
  );
  unit.pathCooldown = Math.max(0, unit.pathCooldown - dt);

  // Flying units (Fire Dragons!) soar straight over rivers, cliffs, forests & Stone Walls!
  if (UNITS[unit.kind].flying) {
    const flyGoalX = goalFootprint > 1 ? goalX + goalFootprint * 0.5 : goalX;
    const flyGoalY = goalFootprint > 1 ? goalY + goalFootprint * 0.5 : goalY;
    const fdx = flyGoalX - unit.x;
    const fdy = flyGoalY - unit.y;
    const fDist = Math.hypot(fdx, fdy);
    if (Math.abs(fdx - fdy) > 0.02) {
      unit.facing = fdx - fdy >= 0 ? 1 : -1;
    }
    if (fDist > 0.16) {
      const fStep = Math.min(fDist, st.speed * dt);
      unit.x = Math.max(0.3, Math.min(state.mapSize - 0.3, unit.x + (fdx / fDist) * fStep));
      unit.y = Math.max(0.3, Math.min(state.mapSize - 0.3, unit.y + (fdy / fDist) * fStep));
      unit.animPhase += dt * st.speed * 3.8;
    }
    return;
  }

  if (unit.path.length === 0 && unit.pathCooldown <= 0) {
    unit.path = findPath(blocked, state.mapSize, unit.x, unit.y, goalX, goalY, goalFootprint);
    if (
      unit.path.length === 0 &&
      unit.kind !== 'villager' &&
      state.buildings.some((b) => b.hp > 0 && b.team !== unit.team && b.kind === 'stone_wall')
    ) {
      // Goal is sealed behind enemy Stone Walls: route across river crossings up to the outer wall face so troops can breach it!
      const wallFree = buildBlockedGrid(
        state.tiles,
        state.buildings.filter((b) => !(b.team !== unit.team && b.kind === 'stone_wall')),
        state.mapSize,
        undefined,
        unit.team,
      );
      const fullRoute = findPath(wallFree, state.mapSize, unit.x, unit.y, goalX, goalY, goalFootprint);
      const approach: Array<{ x: number; y: number }> = [];
      for (const wp of fullRoute) {
        const wtx = Math.floor(wp.x);
        const wty = Math.floor(wp.y);
        if (blocked[wty * state.mapSize + wtx]) break;
        approach.push(wp);
      }
      unit.path = approach;
    }
    unit.pathCooldown = 0.55;
  }

  const next = unit.path[0] ?? { x: goalX, y: goalY };
  const dx = next.x - unit.x;
  const dy = next.y - unit.y;
  const dist = Math.hypot(dx, dy);
  if (Math.abs(dx - dy) > 0.02) {
    // Isometric horizontal direction corresponds to (dx - dy)
    unit.facing = dx - dy >= 0 ? 1 : -1;
  }
  if (dist <= 0.16) {
    if (unit.path.length > 0) unit.path.shift();
    return;
  }
  const step = Math.min(dist, st.speed * dt);
  const nx = Math.max(0.15, Math.min(state.mapSize - 0.15, unit.x + (dx / dist) * step));
  const ny = Math.max(0.15, Math.min(state.mapSize - 0.15, unit.y + (dy / dist) * step));
  const curTx = Math.floor(unit.x);
  const curTy = Math.floor(unit.y);
  const curBlocked =
    inBounds(curTx, curTy, state.mapSize) && blocked[curTy * state.mapSize + curTx] !== 0;
  const ntx = Math.floor(nx);
  const nty = Math.floor(ny);
  if (
    inBounds(ntx, nty, state.mapSize) &&
    (blocked[nty * state.mapSize + ntx] === 0 || (curBlocked && ntx === curTx && nty === curTy))
  ) {
    unit.x = nx;
    unit.y = ny;
    unit.animPhase += dt * st.speed * 4.2;
  } else {
    unit.path = [];
  }
}

function distanceToBuilding(x: number, y: number, b: Building): number {
  const cx = Math.max(b.tileX, Math.min(b.tileX + b.size, x));
  const cy = Math.max(b.tileY, Math.min(b.tileY + b.size, y));
  return Math.hypot(x - cx, y - cy);
}

function computeUnitVsUnitDamage(state: GameState, attacker: Unit, target: Unit): number {
  const st = getEffectiveUnitStats(
    state.spec,
    attacker.team,
    attacker.kind,
    0,
    state.ages?.[attacker.team] ?? 1,
  );
  const spec = UNITS[attacker.kind];
  let dmg = st.damage;
  if (
    spec.bonusVs === 'cavalry' &&
    (target.kind === 'knight' ||
      target.kind === 'scout' ||
      target.kind === 'war_elephant' ||
      target.kind === 'dragon')
  ) {
    dmg *= spec.bonusMultiplier ?? 1;
  }
  if (spec.bonusVs === 'infantry' && (target.kind === 'militia' || target.kind === 'pikeman')) {
    dmg *= spec.bonusMultiplier ?? 1;
  }
  return Math.round(dmg);
}

function computeUnitVsBuildingDamage(
  state: GameState,
  attacker: Unit,
  building?: Building,
): number {
  const age = state.ages?.[attacker.team] ?? 1;
  const st = getEffectiveUnitStats(state.spec, attacker.team, attacker.kind, 0, age);
  const spec = UNITS[attacker.kind];
  let dmg = st.damage;
  if (spec.bonusVs === 'building') {
    const isFortifiedFeudalKeep =
      building?.kind === 'town_center' && attacker.kind !== 'trebuchet' && age < 2;
    const mult = isFortifiedFeudalKeep ? 1.3 : (spec.bonusMultiplier ?? 1);
    dmg *= mult;
    if (
      state.spec.modifier === 'iron_vanguard' &&
      (attacker.kind === 'militia' || attacker.kind === 'pikeman')
    ) {
      dmg *= 1.15;
    }
  }
  if (attacker.kind === 'archer') {
    dmg = Math.max(3, Math.round(dmg * 0.55));
  }
  return Math.round(dmg);
}

function findNearestEnemyUnit(state: GameState, unit: Unit, maxRange: number): Unit | null {
  let best: Unit | null = null;
  let bestDist = maxRange;
  for (const other of state.units) {
    if (other.team === unit.team || other.hp <= 0) continue;
    if (unit.team === 'player' && !isPointVisibleToPlayer(state, other.x, other.y)) continue;
    const d = Math.hypot(other.x - unit.x, other.y - unit.y);
    if (d <= bestDist) {
      bestDist = d;
      best = other;
    }
  }
  return best;
}

function findNearestEnemyBuilding(state: GameState, unit: Unit, maxRange: number): Building | null {
  let best: Building | null = null;
  let bestDist = maxRange;
  for (const b of state.buildings) {
    if (b.team === unit.team || b.hp <= 0) continue;
    const d = distanceToBuilding(unit.x, unit.y, b);
    if (d <= bestDist) {
      bestDist = d;
      best = b;
    }
  }
  return best;
}

function applyUnitHit(state: GameState, target: Unit, dmg: number) {
  target.hp -= dmg;
  if (
    target.team === 'player' &&
    state.timeSec - state.lastUnderAttackHornSec > 22 &&
    target.hp > 0
  ) {
    state.lastUnderAttackHornSec = state.timeSec;
    emitSound(state, 'war_horn');
  }
  if (target.hp <= 0) {
    target.hp = 0;
    if (target.team === 'player') {
      state.stats.unitsLost++;
      if (state.stats.unitsLost === 1 && !state.spec.isTutorial) {
        emitEnemyWarlordTaunt(state, '11', "Hahaha! Is THAT all your 'empire' has?!");
      }
    } else {
      state.stats.enemyUnitsSlain++;
    }
  }
}

function applyBuildingHit(state: GameState, building: Building, dmg: number) {
  building.hp -= dmg;
  if (
    building.team === 'player' &&
    state.timeSec - state.lastUnderAttackHornSec > 18 &&
    building.hp > 0
  ) {
    state.lastUnderAttackHornSec = state.timeSec;
    emitSound(state, 'war_horn');
  }
  if (
    building.team === 'enemy' &&
    building.kind === 'town_center' &&
    building.hp > 0 &&
    building.hp < building.maxHp * 0.78 &&
    !state.spec.isTutorial
  ) {
    emitEnemyWarlordTaunt(state, '14', "Lucky scratch! You'll NEVER take my Keep!");
  }
  if (building.hp <= 0) {
    building.hp = 0;
    if (building.team === 'enemy') {
      state.stats.enemyBuildingsRazed++;
      addCallout(
        state,
        building.tileX + building.size / 2,
        building.tileY + building.size / 2,
        building.kind === 'town_center' ? 'KEEP RAZED!' : 'RAZED!',
        '#f59e0b',
        2.0,
      );
    }
    if (building.kind === 'town_center') {
      state.outcome = building.team === 'enemy' ? 'victory' : 'defeat';
      recordTimelinePoint(state);
      emitSound(state, state.outcome === 'victory' ? 'victory' : 'defeat');
    }
  }
}

function performUnitAttackOnUnit(state: GameState, unit: Unit, target: Unit) {
  const st = getEffectiveUnitStats(
    state.spec,
    unit.team,
    unit.kind,
    0,
    state.ages?.[unit.team] ?? 1,
    unit.team === 'player' && (state.warCrySec ?? 0) > 0,
  );
  const uSpec = UNITS[unit.kind];
  const dmg = computeUnitVsUnitDamage(state, unit, target);
  unit.attackTimer = st.attackCooldownSec;
  unit.facing = target.x - unit.x - (target.y - unit.y) >= 0 ? 1 : -1;

  if (st.range > 1.5) {
    const projKind =
      uSpec.projectileKind ?? (unit.kind === 'trebuchet' ? 'boulder' : 'arrow');
    const projSpeed =
      projKind === 'boulder'
        ? 5.2
        : projKind === 'fireball'
          ? 7.4
          : projKind === 'cannonball'
            ? 9.2
            : 8.8;
    const proj: Projectile = {
      id: state.nextId++,
      team: unit.team,
      kind: projKind,
      fromX: unit.x,
      fromY: unit.y,
      toX: target.x,
      toY: target.y,
      progress: 0,
      speed: projSpeed,
      damage: dmg,
      splashRadius: uSpec.splashRadius,
      targetUnitId: target.id,
    };
    state.projectiles.push(proj);
    if (unit.team === 'player') {
      emitSound(
        state,
        projKind === 'boulder'
          ? 'trebuchet_fire'
          : projKind === 'fireball'
            ? 'dragon_roar'
            : projKind === 'cannonball'
              ? 'cannon_boom'
              : 'bow_shoot',
      );
    }
  } else {
    applyUnitHit(state, target, dmg);
    // War Elephant trample cleave splashes adjacent enemies!
    if (uSpec.splashRadius) {
      const cleaveDmg = Math.max(4, Math.round(dmg * 0.5));
      for (const other of state.units) {
        if (
          other.team !== unit.team &&
          other.hp > 0 &&
          other.id !== target.id &&
          Math.hypot(other.x - target.x, other.y - target.y) <= uSpec.splashRadius
        ) {
          applyUnitHit(state, other, cleaveDmg);
        }
      }
    }
    if (unit.team === 'player') emitSound(state, 'sword_hit');
  }
}

function performUnitAttackOnBuilding(state: GameState, unit: Unit, building: Building) {
  const st = getEffectiveUnitStats(
    state.spec,
    unit.team,
    unit.kind,
    0,
    state.ages?.[unit.team] ?? 1,
    unit.team === 'player' && (state.warCrySec ?? 0) > 0,
  );
  const uSpec = UNITS[unit.kind];
  const dmg = computeUnitVsBuildingDamage(state, unit, building);
  unit.attackTimer = st.attackCooldownSec;
  const bx = building.tileX + building.size / 2;
  const by = building.tileY + building.size / 2;
  unit.facing = bx - unit.x - (by - unit.y) >= 0 ? 1 : -1;

  if (st.range > 1.5) {
    const projKind =
      uSpec.projectileKind ?? (unit.kind === 'trebuchet' ? 'boulder' : 'arrow');
    const projSpeed =
      projKind === 'boulder'
        ? 5.2
        : projKind === 'fireball'
          ? 7.4
          : projKind === 'cannonball'
            ? 9.2
            : 8.8;
    state.projectiles.push({
      id: state.nextId++,
      team: unit.team,
      kind: projKind,
      fromX: unit.x,
      fromY: unit.y,
      toX: bx,
      toY: by,
      progress: 0,
      speed: projSpeed,
      damage: dmg,
      splashRadius: uSpec.splashRadius,
      targetBuildingId: building.id,
    });
    if (unit.team === 'player') {
      emitSound(
        state,
        projKind === 'boulder'
          ? 'trebuchet_fire'
          : projKind === 'fireball'
            ? 'dragon_roar'
            : projKind === 'cannonball'
              ? 'cannon_boom'
              : 'bow_shoot',
      );
    }
  } else {
    applyBuildingHit(state, building, dmg);
    if (unit.team === 'player') emitSound(state, 'sword_hit');
  }
}

function emitEnemyWarlordTaunt(
  state: GameState,
  code: TauntId,
  quote: string,
  sound: SoundEventKind = 'war_horn',
) {
  if (state.mode === 'base_builder' || state.outcome !== 'playing') return;
  const prev = state.lastEnemyTauntSec ?? -40;
  if (state.timeSec - prev < 26) return;
  state.lastEnemyTauntSec = state.timeSec;
  const enemyTc = state.buildings.find(
    (b) => b.team === 'enemy' && b.kind === 'town_center' && b.hp > 0,
  );
  const cx = enemyTc ? (enemyTc.tileX + 1 + 9.2) * 0.5 : 8.8;
  const cy = enemyTc ? Math.max(7.6, enemyTc.tileY + 4.4) : 8.8;
  addCallout(
    state,
    cx,
    cy,
    `[${code}] ${state.spec.aiLeaderName}: ${quote}`,
    '#fca5a5',
    2.6,
  );
  emitSound(state, sound);
}

/**
 * Asymmetric 2-minute Citadel Raid defender AI:
 * Holds the defender's published fortress & garrison without expanding extra buildings
 * or marching cross-river base-wipe waves; intercepts raiders entering the northern stronghold.
 */
function stepRaidDefenderGarrison(state: GameState) {
  const enemyBuildings = state.buildings.filter((b) => b.team === 'enemy' && b.hp > 0);
  const enemyUnits = state.units.filter((u) => u.team === 'enemy' && u.hp > 0);
  const tc = enemyBuildings.find((b) => b.kind === 'town_center');
  if (!tc) return;

  const villagers = enemyUnits.filter((u) => u.kind === 'villager');
  const garrison = enemyUnits.filter((u) => u.kind !== 'villager');

  // Living defender villagers gently patch Keep masonry (+4 HP/s) unless eliminated
  if (tc.hp < tc.maxHp && villagers.length > 0) {
    const repairer = villagers.find(
      (v) => Math.hypot(v.x - (tc.tileX + 1), v.y - (tc.tileY + 1)) <= 4.8,
    );
    if (repairer) {
      tc.hp = Math.min(tc.maxHp, tc.hp + 4);
      repairer.animPhase += 1.4;
    }
  }

  // Engage raiders entering the northern stronghold (y <= 9.2); pull back if overextended (y > 10.4)
  const raidersInCitadel = state.units
    .filter(
      (u) =>
        u.team === 'player' &&
        u.hp > 0 &&
        (u.y <= 9.2 || Math.hypot(u.x - (tc.tileX + 1), u.y - (tc.tileY + 1)) <= 6.8),
    )
    .sort(
      (a, b) =>
        Math.hypot(a.x - (tc.tileX + 1), a.y - (tc.tileY + 1)) -
        Math.hypot(b.x - (tc.tileX + 1), b.y - (tc.tileY + 1)),
    );

  if (raidersInCitadel.length > 0) {
    const primaryTarget = raidersInCitadel[0];
    for (const g of garrison) {
      if (g.order.type === 'idle') {
        g.path = [];
        g.order =
          g.kind === 'monk'
            ? { type: 'convert', targetId: primaryTarget.id }
            : { type: 'attack_unit', targetId: primaryTarget.id };
      }
    }
    if (state.timeSec >= 18) {
      emitEnemyWarlordTaunt(state, '11', 'Hold the walls! Repel the raiders!');
    }
    return;
  }

  // Leash hysteresis: return overextended garrison defenders back to Citadel courtyard
  for (const g of garrison) {
    if (g.y > 10.4) {
      g.path = [];
      g.order = {
        type: 'move',
        tx: tc.tileX + 1,
        ty: Math.min(8.5, tc.tileY + 2.6),
        attackMove: false,
      };
    }
  }
}

function stepEnemyAI(state: GameState) {
  if (state.spec.isTutorial) return;
  const res = state.resources.enemy;
  const enemyBuildings = state.buildings.filter((b) => b.team === 'enemy' && b.hp > 0);
  const enemyUnits = state.units.filter((u) => u.team === 'enemy' && u.hp > 0);
  const tc = enemyBuildings.find((b) => b.kind === 'town_center');
  if (!tc) return;

  const diff = state.spec.difficulty ?? 'standard';
  const campaignLv = state.spec.campaignLevel;
  const villagerCap = campaignLv
    ? campaignLv >= 35
      ? 6
      : campaignLv >= 16
        ? 5
        : 4
    : diff === 'imperial'
      ? 7
      : diff === 'veteran'
        ? 6
        : 4;
  const militaryCap = campaignLv
    ? Math.min(13, 4 + Math.floor(campaignLv / 6))
    : diff === 'imperial'
      ? 13
      : diff === 'veteran'
        ? 10
        : 7;
  const ageUpSec = campaignLv
    ? campaignLv >= 41
      ? 58
      : campaignLv >= 31
        ? 68
        : 999
    : diff === 'imperial'
      ? 68
      : diff === 'veteran'
        ? 85
        : 155;
  const waveInterval = campaignLv
    ? Math.max(14, Math.round(25 - campaignLv * 0.22))
    : diff === 'imperial'
      ? 31
      : diff === 'veteran'
        ? 37
        : 48;

  const villagers = enemyUnits.filter((u) => u.kind === 'villager');
  const military = enemyUnits.filter((u) => u.kind !== 'villager');

  // 1. Keep villagers working wood/food/gold (and repair damaged Enemy Keep on Veteran/Imperial)
  if (villagers.length < villagerCap && tc.queue.length === 0) {
    cmdTrainUnit(state, 'enemy', 'villager', tc.id);
  }
  if ((diff === 'veteran' || diff === 'imperial') && tc.hp < tc.maxHp * 0.85 && villagers.length > 0) {
    const repairer = villagers.find((v) => Math.hypot(v.x - (tc.tileX + 1), v.y - (tc.tileY + 1)) <= 4.5);
    if (repairer) {
      tc.hp = Math.min(tc.maxHp, tc.hp + 6);
    }
  }
  villagers.forEach((v, idx) => {
    if (v.order.type !== 'idle') return;
    const desired: ResourceKind = idx % 3 === 0 ? 'wood' : idx % 3 === 1 ? 'food' : 'gold';
    const tile = findNearestResourceTile(state, desired, tc.tileX + 1, tc.tileY + 1, 10);
    if (tile) {
      v.order = { type: 'gather', tileX: tile.x, tileY: tile.y, resource: desired };
    }
  });

  // 2. Construct base tech buildings around Enemy TC (5..6, 2..3)
  const hasKind = (k: BuildingKind) => enemyBuildings.some((b) => b.kind === k);
  const tryPlaceAround = (kind: BuildingKind, spots: ReadonlyArray<readonly [number, number]>) => {
    for (const [sx, sy] of spots) {
      if (canPlaceBuilding(state, 'enemy', kind, sx, sy)) {
        return cmdPlaceBuilding(state, 'enemy', kind, sx, sy);
      }
    }
    return null;
  };

  if (!hasKind('homestead') && state.timeSec >= 16) {
    tryPlaceAround('homestead', [
      [8, 2],
      [3, 2],
      [8, 3],
    ]);
  }

  const persona = state.spec.aiPersona;
  const primaryBld: BuildingKind =
    persona === 'longbow_earl'
      ? 'archery_range'
      : persona === 'knight_baron'
        ? 'stable'
        : 'barracks';

  if (!hasKind(primaryBld) && state.timeSec >= 24) {
    tryPlaceAround(primaryBld, [
      [4, 5],
      [7, 5],
      [3, 5],
      [8, 5],
    ]);
  }
  if (persona === 'monk_abbot' && !hasKind('monastery') && state.timeSec >= 46) {
    tryPlaceAround('monastery', [
      [7, 5],
      [4, 5],
      [6, 5],
    ]);
  }

  const secondaryBld: BuildingKind =
    persona === 'viking_jarl'
      ? 'archery_range'
      : 'barracks';
  if (!hasKind(secondaryBld) && state.timeSec >= 52) {
    tryPlaceAround(secondaryBld, [
      [7, 5],
      [4, 5],
      [8, 5],
      [3, 5],
    ]);
  }

  const tertiaryBld: BuildingKind =
    persona === 'knight_baron' ? 'archery_range' : 'stable';
  if (!hasKind(tertiaryBld) && state.timeSec >= 78 && res.wood >= 85) {
    tryPlaceAround(tertiaryBld, [
      [8, 4],
      [3, 4],
      [8, 5],
      [3, 5],
    ]);
  }

  const towerSec = diff === 'standard' ? 115 : 65;
  if (!hasKind('watchtower') && state.timeSec >= towerSec && res.wood >= 80) {
    tryPlaceAround('watchtower', [
      [6, 6],
      [5, 6],
      [7, 6],
    ]);
  }

  // Advance to Castle Age if the enemy treasury can afford it
  if ((state.ages?.enemy ?? 1) < 2 && state.timeSec >= ageUpSec) {
    if (cmdAdvanceAge(state, 'enemy')) {
      emitEnemyWarlordTaunt(state, '11', 'Hahaha! My Keep rises to Castle Age!');
    }
  }

  // 3. Train persona & adaptive counter units smoothly
  if (military.length < militaryCap) {
    const playerKnights = state.units.filter(
      (u) => u.team === 'player' && u.hp > 0 && u.kind === 'knight',
    ).length;
    const playerArchers = state.units.filter(
      (u) => u.team === 'player' && u.hp > 0 && u.kind === 'archer',
    ).length;

    if (
      campaignLv &&
      campaignLv >= 22 &&
      hasKind('watchtower') &&
      military.filter((u) => u.kind === 'dragon').length < (state.spec.isBossLevel ? 2 : 1) &&
      cmdTrainUnit(state, 'enemy', 'dragon')
    ) {
      // Enemy hatches a Fire Dragon on Lv.22+ (up to 2 on Boss levels)
    } else if (
      campaignLv &&
      campaignLv >= 34 &&
      hasKind('barracks') &&
      military.filter((u) => u.kind === 'hand_cannoneer').length < 2 &&
      cmdTrainUnit(state, 'enemy', 'hand_cannoneer')
    ) {
      // Enemy fields black-powder Hand Cannoneers on Lv.34+
    } else if (
      campaignLv &&
      campaignLv >= 26 &&
      hasKind('stable') &&
      military.filter((u) => u.kind === 'war_elephant').length < 2 &&
      cmdTrainUnit(state, 'enemy', 'war_elephant')
    ) {
      // Enemy fields armored War Elephants on Lv.26+
    } else if (
      campaignLv &&
      campaignLv >= 12 &&
      hasKind('archery_range') &&
      military.filter((u) => u.kind === 'ballista').length < 2 &&
      cmdTrainUnit(state, 'enemy', 'ballista')
    ) {
      // Enemy fields anti-cavalry/anti-dragon Scorpion Ballistas on Lv.12+
    } else if (
      (diff === 'veteran' || diff === 'imperial') &&
      (state.ages?.enemy ?? 1) >= 2 &&
      hasKind('watchtower') &&
      !military.some((u) => u.kind === 'trebuchet') &&
      cmdTrainUnit(state, 'enemy', 'trebuchet')
    ) {
      // Queued siege trebuchet on Veteran/Imperial
    } else if (
      (diff === 'veteran' || diff === 'imperial') &&
      playerKnights >= 2 &&
      hasKind('barracks') &&
      cmdTrainUnit(state, 'enemy', 'pikeman')
    ) {
      // Adaptive anti-cavalry pikemen
    } else if (
      (diff === 'veteran' || diff === 'imperial') &&
      playerArchers >= 3 &&
      hasKind('stable') &&
      cmdTrainUnit(state, 'enemy', 'knight')
    ) {
      // Adaptive anti-archer knights
    } else if (persona === 'longbow_earl') {
      cmdTrainUnit(state, 'enemy', 'archer') || cmdTrainUnit(state, 'enemy', 'pikeman');
    } else if (persona === 'knight_baron') {
      const enemyKnights = military.filter((u) => u.kind === 'knight').length;
      if (diff !== 'standard' || enemyKnights < 2) {
        cmdTrainUnit(state, 'enemy', 'knight') || cmdTrainUnit(state, 'enemy', 'militia');
      } else {
        cmdTrainUnit(state, 'enemy', 'militia') || cmdTrainUnit(state, 'enemy', 'knight');
      }
    } else if (persona === 'monk_abbot') {
      const hasMonk = military.some((u) => u.kind === 'monk');
      if (!hasMonk) cmdTrainUnit(state, 'enemy', 'monk');
      cmdTrainUnit(state, 'enemy', 'militia') || cmdTrainUnit(state, 'enemy', 'pikeman');
    } else {
      cmdTrainUnit(state, 'enemy', 'militia') || cmdTrainUnit(state, 'enemy', 'pikeman');
    }
  }

  // On Veteran/Imperial, send an idle scout or monk to claim an unclaimed neutral Relic
  if ((diff === 'veteran' || diff === 'imperial') && state.relics && state.relics.length > 0) {
    const unclaimedRelic = state.relics.find(
      (r) => r.owner === 'neutral' && r.carrierUnitId === null,
    );
    if (unclaimedRelic) {
      const courier = military.find(
        (m) =>
          (m.kind === 'scout' || m.kind === 'monk') &&
          m.order.type === 'idle' &&
          !state.relics?.some((r) => r.carrierUnitId === m.id),
      );
      if (courier) {
        courier.path = [];
        courier.order = {
          type: 'move',
          tx: unclaimedRelic.x,
          ty: unclaimedRelic.y,
          attackMove: false,
        };
      }
    }
  }

  // 4. Defend Enemy TC if player units step close, else send periodic skirmish raids
  const threatNearTc = state.units.find(
    (u) => u.team === 'player' && u.hp > 0 && Math.hypot(u.x - (tc.tileX + 1), u.y - (tc.tileY + 1)) <= 6.2,
  );
  if (threatNearTc) {
    for (const m of military) {
      if (m.order.type === 'idle') {
        m.order =
          m.kind === 'monk'
            ? { type: 'convert', targetId: threatNearTc.id }
            : { type: 'attack_unit', targetId: threatNearTc.id };
      }
    }
    return;
  }

  if (state.enemyWaveTimer <= 0 && military.length >= 3) {
    state.enemyWaveTimer = waveInterval;
    const waveSize = campaignLv
      ? Math.min(6, 3 + Math.floor(campaignLv / 15))
      : diff === 'imperial'
        ? 6
        : diff === 'veteran'
          ? 5
          : 3;
    const raiders = military
      .filter((m) => !state.relics?.some((r) => r.carrierUnitId === m.id))
      .slice(0, Math.min(waveSize, military.length));
    for (const r of raiders) {
      r.path = [];
      r.order = {
        type: 'move',
        tx: PLAYER_TC_POS.x + 1,
        ty: PLAYER_TC_POS.y + 0.5,
        attackMove: r.kind !== 'monk',
      };
    }
    if (raiders.length >= 3) {
      addCallout(
        state,
        raiders[0].x,
        raiders[0].y - 0.35,
        `${state.spec.aiLeaderName}'s Raiders March!`,
        '#fca5a5',
        1.8,
      );
      emitEnemyWarlordTaunt(state, '14', 'Start the game already! Forward!');
    }
  }
}

function isNearTeamDropoff(state: GameState, team: Team, x: number, y: number): boolean {
  for (const b of state.buildings) {
    if (b.team !== team || b.hp <= 0 || !b.built) continue;
    if (b.kind !== 'town_center' && b.kind !== 'homestead') continue;
    const cx = b.tileX + b.size / 2;
    const cy = b.tileY + b.size / 2;
    if (Math.hypot(x - cx, y - cy) <= 2.65) return true;
  }
  return false;
}

function damageWildBoar(
  state: GameState,
  boar: WildHorse,
  dmg: number,
  attacker: Unit | null,
  team: Team,
): boolean {
  boar.hp = (boar.hp ?? 55) - dmg;
  boar.animPhase += 0.35;
  if (boar.hp > 0) {
    if (attacker) {
      const wasCalm = boar.aggroUnitId == null;
      boar.aggroUnitId = attacker.id;
      boar.leashTimer = 8.5;
      if (wasCalm && team === 'player') {
        addCallout(state, boar.x, boar.y - 0.35, 'SNORT! Boar Charging!', '#fca5a5', 1.3);
      }
    }
    return false;
  }

  boar.hp = 0;
  boar.aggroUnitId = null;
  state.resources[team].food += 120;
  if (team === 'player') {
    state.stats.boarsHunted = (state.stats.boarsHunted ?? 0) + 1;
    state.stats.foodGathered += 120;
    addCallout(state, boar.x, boar.y - 0.35, 'Boar Hunted! +120 Food', '#fde68a', 1.8);
    emitSound(state, 'sword_hit');
  }
  return true;
}

function stepWildHorses(
  state: GameState,
  blockedNeutral: Uint8Array,
  blockedForPlayer: Uint8Array,
  blockedForEnemy: Uint8Array,
  dt: number,
) {
  if (!state.horses || state.horses.length === 0) return;

  let anyBoarSlain = false;

  for (const animal of state.horses) {
    const faunaKind = animal.kind ?? 'horse';

    // 1. Wild Boar: clickable, feisty lurable big-game hunt (+120 Food, counter-charges & leashes)
    if (faunaKind === 'boar') {
      animal.hp = animal.hp ?? 55;
      animal.maxHp = animal.maxHp ?? 55;
      const homeX = animal.homeX ?? animal.x;
      const homeY = animal.homeY ?? animal.y;
      animal.homeX = homeX;
      animal.homeY = homeY;
      animal.attackCooldown = Math.max(0, (animal.attackCooldown ?? 0) - dt);

      let huntingCount = 0;
      let killerTeam: Team | null = null;
      let nearestHunter: Unit | null = null;
      let nearestHunterDist = Infinity;
      for (const u of state.units) {
        if (u.hp <= 0 || u.kind === 'monk') continue;
        const d = Math.hypot(u.x - animal.x, u.y - animal.y);
        if (d <= 1.6) {
          huntingCount++;
          if (d < nearestHunterDist) {
            nearestHunterDist = d;
            killerTeam = u.team;
            nearestHunter = u;
          }
          const fdx = animal.x - u.x;
          const fdy = animal.y - u.y;
          if (Math.abs(fdx - fdy) > 0.02) {
            u.facing = fdx - fdy >= 0 ? 1 : -1;
            animal.facing = -u.facing;
          }
          u.animPhase += dt * 7;
        }
      }

      if (huntingCount > 0 && killerTeam) {
        if (damageWildBoar(state, animal, 20 * huntingCount * dt, nearestHunter, killerTeam)) {
          anyBoarSlain = true;
          continue;
        }
      }

      // Feisty Boar Chase & Tusk Gore while aggroed (lure back under Town Center arrows!)
      if (animal.aggroUnitId != null && animal.hp > 0) {
        animal.leashTimer = Math.max(0, (animal.leashTimer ?? 0) - dt);
        const prey = state.units.find((u) => u.id === animal.aggroUnitId && u.hp > 0);
        const distFromHome = Math.hypot(animal.x - homeX, animal.y - homeY);
        if (!prey || (animal.leashTimer ?? 0) <= 0 || distFromHome > 11.5) {
          animal.aggroUnitId = null;
          animal.targetX = homeX;
          animal.targetY = homeY;
          animal.wanderTimer = 1.5;
        } else {
          const pdx = prey.x - animal.x;
          const pdy = prey.y - animal.y;
          const pdist = Math.hypot(pdx, pdy);
          if (Math.abs(pdx - pdy) > 0.02) {
            animal.facing = pdx - pdy >= 0 ? 1 : -1;
          }
          if (pdist <= 1.08) {
            animal.animPhase += dt * 9;
            if ((animal.attackCooldown ?? 0) <= 0) {
              animal.attackCooldown = 1.15;
              applyUnitHit(state, prey, 6);
              if (prey.team === 'player') emitSound(state, 'sword_hit');
            }
          } else {
            const step = Math.min(pdist - 0.85, 2.36 * dt);
            const nx = Math.max(0.35, Math.min(state.mapSize - 0.35, animal.x + (pdx / pdist) * step));
            const ny = Math.max(0.35, Math.min(state.mapSize - 0.35, animal.y + (pdy / pdist) * step));
            const ntx = Math.floor(nx);
            const nty = Math.floor(ny);
            if (
              inBounds(ntx, nty, state.mapSize) &&
              isTileWalkable(state.tiles[nty * state.mapSize + ntx]) &&
              blockedNeutral[nty * state.mapSize + ntx] === 0
            ) {
              animal.x = nx;
              animal.y = ny;
              animal.animPhase += dt * 7.5;
            }
          }
          continue;
        }
      }

      animal.wanderTimer -= dt;
      const distHome = Math.hypot(animal.x - homeX, animal.y - homeY);
      if (distHome > 1.1) {
        animal.targetX = homeX;
        animal.targetY = homeY;
      } else if (animal.wanderTimer <= 0) {
        animal.wanderTimer = 3.0 + ((state.tick + animal.id * 7) % 4) * 0.5;
        const angle = (state.tick * 0.47 + animal.id * 2.13) % (Math.PI * 2);
        const radius = 0.25 + ((state.tick + animal.id * 3) % 3) * 0.16;
        const candX = Math.max(0.5, Math.min(state.mapSize - 0.5, homeX + Math.cos(angle) * radius));
        const candY = Math.max(0.5, Math.min(state.mapSize - 0.5, homeY + Math.sin(angle) * radius));
        const ctx = Math.floor(candX);
        const cty = Math.floor(candY);
        if (
          inBounds(ctx, cty, state.mapSize) &&
          isTileWalkable(state.tiles[cty * state.mapSize + ctx]) &&
          blockedNeutral[cty * state.mapSize + ctx] === 0 &&
          Math.hypot(candX - homeX, candY - homeY) <= 0.85
        ) {
          animal.targetX = candX;
          animal.targetY = candY;
        } else {
          animal.targetX = homeX;
          animal.targetY = homeY;
        }
      }

      const dx = animal.targetX - animal.x;
      const dy = animal.targetY - animal.y;
      const dist = Math.hypot(dx, dy);
      if (dist > 0.08) {
        if (Math.abs(dx - dy) > 0.02) {
          animal.facing = dx - dy >= 0 ? 1 : -1;
        }
        const returnSpeed = distHome > 1.1 ? 1.45 : 0.52;
        const step = Math.min(dist, returnSpeed * dt);
        const nx = Math.max(0.3, Math.min(state.mapSize - 0.3, animal.x + (dx / dist) * step));
        const ny = Math.max(0.3, Math.min(state.mapSize - 0.3, animal.y + (dy / dist) * step));
        const ntx = Math.floor(nx);
        const nty = Math.floor(ny);
        if (
          inBounds(ntx, nty, state.mapSize) &&
          isTileWalkable(state.tiles[nty * state.mapSize + ntx]) &&
          blockedNeutral[nty * state.mapSize + ntx] === 0
        ) {
          animal.x = nx;
          animal.y = ny;
          animal.animPhase += dt * (distHome > 1.1 ? 5.0 : 2.6);
        } else {
          animal.targetX = animal.x;
          animal.targetY = animal.y;
        }
      }
      continue;
    }

    // 2. Traditional AoE herding/taming (Sheep trot home to Keep before banking Food & can be stolen!)
    if (animal.team === 'neutral') {
      let claimer: Unit | null = null;
      let bestDist = 1.5;
      for (const u of state.units) {
        if (u.hp <= 0) continue;
        const d = Math.hypot(u.x - animal.x, u.y - animal.y);
        if (d <= bestDist) {
          bestDist = d;
          claimer = u;
        }
      }
      if (claimer) {
        animal.team = claimer.team;
        animal.wanderTimer = 0;
        if (faunaKind === 'sheep') {
          if (isNearTeamDropoff(state, claimer.team, animal.x, animal.y)) {
            animal.foodBanked = true;
            state.resources[claimer.team].food += 45;
            if (claimer.team === 'player') {
              state.stats.sheepHerded = (state.stats.sheepHerded ?? 0) + 1;
              state.stats.foodGathered += 45;
              addCallout(state, animal.x, animal.y - 0.3, 'Sheep Herded! +45 Food', '#fde68a', 1.6);
              emitSound(state, 'villager_spawn');
            }
          } else {
            animal.foodBanked = false;
            if (claimer.team === 'player') {
              addCallout(state, animal.x, animal.y - 0.3, 'Sheep Found! Trotting to Keep', '#d9f99d', 1.5);
              emitSound(state, 'villager_spawn');
            }
          }
        } else {
          animal.foodBanked = true;
          state.resources[claimer.team].food += 35;
          if (claimer.team === 'player') {
            state.stats.horsesTamed = (state.stats.horsesTamed ?? 0) + 1;
            state.stats.foodGathered += 35;
            addCallout(state, animal.x, animal.y - 0.3, 'Horse Tamed! +35 Food', '#fde68a', 1.6);
            emitSound(state, 'military_spawn');
          }
        }
      }
    } else if (faunaKind === 'sheep' && !animal.foodBanked) {
      // Unescorted field sheep can be intercepted & stolen by an opposing Scout!
      const guarded = state.units.some(
        (u) => u.team === animal.team && u.hp > 0 && Math.hypot(u.x - animal.x, u.y - animal.y) <= 2.3,
      );
      if (!guarded) {
        const thief = state.units.find(
          (u) => u.team !== animal.team && u.hp > 0 && Math.hypot(u.x - animal.x, u.y - animal.y) <= 1.45,
        );
        if (thief) {
          animal.team = thief.team;
          animal.wanderTimer = 0;
          if (thief.team === 'player') {
            addCallout(state, animal.x, animal.y - 0.3, 'Sheep Stolen! Trotting Home', '#fde047', 1.5);
            emitSound(state, 'villager_spawn');
          }
        }
      }
      if (isNearTeamDropoff(state, animal.team, animal.x, animal.y)) {
        animal.foodBanked = true;
        state.resources[animal.team].food += 45;
        if (animal.team === 'player') {
          state.stats.sheepHerded = (state.stats.sheepHerded ?? 0) + 1;
          state.stats.foodGathered += 45;
          addCallout(state, animal.x, animal.y - 0.3, 'Sheep Penned! +45 Food', '#fde68a', 1.6);
          emitSound(state, 'villager_spawn');
        }
      }
    }

    animal.wanderTimer -= dt;

    if (animal.team === 'neutral') {
      const homeList = faunaKind === 'sheep' ? FLUFFY_SHEEP_PASTURES : WILD_HORSE_MEADOWS;
      let home = homeList[0];
      let bestHomeDist = Math.hypot(animal.x - home.x, animal.y - home.y);
      for (let i = 1; i < homeList.length; i++) {
        const d = Math.hypot(animal.x - homeList[i].x, animal.y - homeList[i].y);
        if (d < bestHomeDist) {
          bestHomeDist = d;
          home = homeList[i];
        }
      }

      const maxRoam = faunaKind === 'sheep' ? 0.25 : 1.45;
      if (animal.wanderTimer <= 0) {
        animal.wanderTimer = 2.6 + ((state.tick + animal.id * 7) % 5) * 0.45;
        const angle = (state.tick * 0.63 + animal.id * 2.39996) % (Math.PI * 2);
        const radius =
          faunaKind === 'sheep'
            ? 0.1 + ((state.tick + animal.id * 3) % 3) * 0.06
            : 0.35 + ((state.tick + animal.id * 3) % 3) * 0.22;
        const candX = Math.max(0.5, Math.min(state.mapSize - 0.5, home.x + Math.cos(angle) * radius));
        const candY = Math.max(0.5, Math.min(state.mapSize - 0.5, home.y + Math.sin(angle) * radius));
        const ctx = Math.floor(candX);
        const cty = Math.floor(candY);
        if (
          inBounds(ctx, cty, state.mapSize) &&
          state.tiles[cty * state.mapSize + ctx]?.kind === 'grass' &&
          blockedNeutral[cty * state.mapSize + ctx] === 0 &&
          Math.hypot(candX - home.x, candY - home.y) <= maxRoam
        ) {
          animal.targetX = candX;
          animal.targetY = candY;
        } else {
          animal.targetX = home.x;
          animal.targetY = home.y;
        }
      }

      const dx = animal.targetX - animal.x;
      const dy = animal.targetY - animal.y;
      const dist = Math.hypot(dx, dy);
      if (dist > 0.08) {
        if (Math.abs(dx - dy) > 0.02) {
          animal.facing = dx - dy >= 0 ? 1 : -1;
        }
        const roamSpeed = faunaKind === 'sheep' ? 0.42 : 0.72;
        const step = Math.min(dist, roamSpeed * dt);
        const nx = Math.max(0.3, Math.min(state.mapSize - 0.3, animal.x + (dx / dist) * step));
        const ny = Math.max(0.3, Math.min(state.mapSize - 0.3, animal.y + (dy / dist) * step));
        const ntx = Math.floor(nx);
        const nty = Math.floor(ny);
        if (
          inBounds(ntx, nty, state.mapSize) &&
          state.tiles[nty * state.mapSize + ntx]?.kind === 'grass' &&
          blockedNeutral[nty * state.mapSize + ntx] === 0
        ) {
          animal.x = nx;
          animal.y = ny;
          animal.animPhase += dt * (faunaKind === 'sheep' ? 2.4 : 3.2);
        } else {
          animal.targetX = animal.x;
          animal.targetY = animal.y;
        }
      }
    } else {
      // Claimed fauna: sheep trot gently to Town Center; horses trot to Stable (if built) or Town Center
      const teamBlocked = animal.team === 'player' ? blockedForPlayer : blockedForEnemy;
      const stable =
        faunaKind === 'horse'
          ? state.buildings.find(
              (b) => b.team === animal.team && b.hp > 0 && b.built && b.kind === 'stable',
            )
          : undefined;
      const homeBld =
        stable ??
        state.buildings.find(
          (b) => b.team === animal.team && b.hp > 0 && b.kind === 'town_center',
        );
      if (!homeBld) continue;

      const anchorX = homeBld.tileX + homeBld.size / 2;
      const anchorY = homeBld.tileY + homeBld.size / 2;
      const distToAnchor = Math.hypot(animal.x - anchorX, animal.y - anchorY);

      if (distToAnchor > 2.6) {
        if (animal.wanderTimer <= 0) {
          animal.wanderTimer = 0.65;
          const path = findPath(
            teamBlocked,
            state.mapSize,
            animal.x,
            animal.y,
            homeBld.tileX,
            homeBld.tileY,
            homeBld.size,
          );
          if (path.length > 0) {
            animal.targetX = path[0].x;
            animal.targetY = path[0].y;
          }
        }
        const dx = animal.targetX - animal.x;
        const dy = animal.targetY - animal.y;
        const dist = Math.hypot(dx, dy);
        if (dist <= 0.18) {
          animal.wanderTimer = 0;
        } else {
          if (Math.abs(dx - dy) > 0.02) {
            animal.facing = dx - dy >= 0 ? 1 : -1;
          }
          const trotSpeed = faunaKind === 'sheep' ? 1.75 : 2.35;
          const step = Math.min(dist, trotSpeed * dt);
          const nx = Math.max(0.3, Math.min(state.mapSize - 0.3, animal.x + (dx / dist) * step));
          const ny = Math.max(0.3, Math.min(state.mapSize - 0.3, animal.y + (dy / dist) * step));
          const ntx = Math.floor(nx);
          const nty = Math.floor(ny);
          if (inBounds(ntx, nty, state.mapSize) && teamBlocked[nty * state.mapSize + ntx] === 0) {
            animal.x = nx;
            animal.y = ny;
            animal.animPhase += dt * (faunaKind === 'sheep' ? 5.6 : 7.5);
          } else {
            animal.wanderTimer = 0;
          }
        }
      } else {
        if (animal.wanderTimer <= 0) {
          animal.wanderTimer = 2.5 + ((state.tick + animal.id * 5) % 4) * 0.5;
          const angle = (state.tick * 0.51 + animal.id * 1.91) % (Math.PI * 2);
          const ringR = homeBld.size * 0.7 + 0.85;
          const gx = Math.max(0.5, Math.min(state.mapSize - 0.5, anchorX + Math.cos(angle) * ringR));
          const gy = Math.max(0.5, Math.min(state.mapSize - 0.5, anchorY + Math.sin(angle) * ringR));
          const gtx = Math.floor(gx);
          const gty = Math.floor(gy);
          if (
            inBounds(gtx, gty, state.mapSize) &&
            isTileWalkable(state.tiles[gty * state.mapSize + gtx]) &&
            blockedNeutral[gty * state.mapSize + gtx] === 0
          ) {
            animal.targetX = gx;
            animal.targetY = gy;
          } else {
            const near = nearestWalkableTile(
              blockedNeutral,
              state.mapSize,
              homeBld.tileX,
              homeBld.tileY,
              animal.x,
              animal.y,
              homeBld.size,
            );
            if (near) {
              animal.targetX = near.x + 0.5;
              animal.targetY = near.y + 0.5;
            }
          }
        }
        const dx = animal.targetX - animal.x;
        const dy = animal.targetY - animal.y;
        const dist = Math.hypot(dx, dy);
        if (dist > 0.1) {
          if (Math.abs(dx - dy) > 0.02) {
            animal.facing = dx - dy >= 0 ? 1 : -1;
          }
          const grazeSpeed = faunaKind === 'sheep' ? 0.52 : 0.78;
          const step = Math.min(dist, grazeSpeed * dt);
          const nx = Math.max(0.3, Math.min(state.mapSize - 0.3, animal.x + (dx / dist) * step));
          const ny = Math.max(0.3, Math.min(state.mapSize - 0.3, animal.y + (dy / dist) * step));
          const ntx = Math.floor(nx);
          const nty = Math.floor(ny);
          if (inBounds(ntx, nty, state.mapSize) && teamBlocked[nty * state.mapSize + ntx] === 0) {
            animal.x = nx;
            animal.y = ny;
            animal.animPhase += dt * (faunaKind === 'sheep' ? 2.6 : 3.2);
          }
        }
      }
    }
  }

  if (anyBoarSlain) {
    state.horses = state.horses.filter((h) => h.kind !== 'boar' || (h.hp ?? 55) > 0);
  }
}

function stepRelics(
  state: GameState,
  blockedNeutral: Uint8Array,
  dt: number,
) {
  if (!state.relics || state.relics.length === 0) return;

  const findHomeSanctuary = (team: Team, fromX: number, fromY: number): Building | null => {
    const builtMonastery = state.buildings
      .filter((b) => b.team === team && b.hp > 0 && b.built && b.kind === 'monastery')
      .sort(
        (a, b) =>
          Math.hypot(a.tileX + 0.5 - fromX, a.tileY + 0.5 - fromY) -
          Math.hypot(b.tileX + 0.5 - fromX, b.tileY + 0.5 - fromY),
      )[0];
    if (builtMonastery) return builtMonastery;
    return (
      state.buildings.find((b) => b.team === team && b.hp > 0 && b.kind === 'town_center') ?? null
    );
  };

  for (const relic of state.relics) {
    if (relic.carrierUnitId !== null) {
      const carrier = state.units.find((u) => u.id === relic.carrierUnitId && u.hp > 0);
      if (!carrier) {
        const dropTile = nearestWalkableTile(
          blockedNeutral,
          state.mapSize,
          Math.floor(relic.x),
          Math.floor(relic.y),
          relic.x,
          relic.y,
          1,
        );
        relic.x = dropTile
          ? dropTile.x + 0.5
          : Math.max(0.5, Math.min(state.mapSize - 0.5, relic.x));
        relic.y = dropTile
          ? dropTile.y + 0.5
          : Math.max(0.5, Math.min(state.mapSize - 0.5, relic.y));
        relic.carrierUnitId = null;
        relic.owner = 'neutral';
        relic.autoReturn = false;
        continue;
      }

      relic.x = carrier.x;
      relic.y = carrier.y;

      const sanctuary = findHomeSanctuary(carrier.team, carrier.x, carrier.y);
      if (sanctuary && distanceToBuilding(carrier.x, carrier.y, sanctuary) <= 1.55) {
        const spot = nearestWalkableTile(
          blockedNeutral,
          state.mapSize,
          sanctuary.tileX,
          sanctuary.tileY,
          carrier.x,
          carrier.y,
          sanctuary.size,
        );
        relic.x = spot
          ? spot.x + 0.5
          : Math.max(0.5, Math.min(state.mapSize - 0.5, sanctuary.tileX + 0.5));
        relic.y = spot
          ? spot.y + 0.5
          : Math.max(0.5, Math.min(state.mapSize - 0.5, sanctuary.tileY + 0.5));
        relic.carrierUnitId = null;
        relic.owner = carrier.team;
        const wasAuto = relic.autoReturn;
        relic.autoReturn = false;
        relic.goldTimer = 1.5;

        if (wasAuto) {
          carrier.order = { type: 'idle' };
          carrier.path = [];
        }
        if (carrier.team === 'player') {
          state.stats.relicsCaptured = (state.stats.relicsCaptured ?? 0) + 1;
          emitSound(state, 'relic_capture');
          addCallout(state, relic.x, relic.y - 0.35, 'Relic Enshrined! +Gold', '#fde047', 1.9);
        }
        continue;
      }

      relic.goldTimer -= dt;
      if (relic.goldTimer <= 0) {
        relic.goldTimer += 1.5;
        if (relic.goldTimer <= 0) relic.goldTimer = 1.5;
        state.resources[carrier.team].gold += 1;
        if (carrier.team === 'player') {
          state.stats.goldGathered += 1;
        }
      }
      continue;
    }

    if (relic.owner === 'neutral') {
      let claimer: Unit | null = null;
      let bestDist = 1.25;
      for (const u of state.units) {
        if (u.hp <= 0 || u.kind === 'villager' || UNITS[u.kind].flying) continue;
        if (state.relics.some((other) => other.carrierUnitId === u.id)) continue;
        const d = Math.hypot(u.x - relic.x, u.y - relic.y);
        if (d <= bestDist) {
          bestDist = d;
          claimer = u;
        }
      }
      if (claimer) {
        relic.carrierUnitId = claimer.id;
        relic.goldTimer = 1.5;
        const isEscortOrder = claimer.order.type === 'move' && !claimer.order.attackMove;
        if (claimer.kind === 'monk' || isEscortOrder) {
          const dest = findHomeSanctuary(claimer.team, claimer.x, claimer.y);
          if (dest) {
            relic.autoReturn = true;
            claimer.path = [];
            claimer.order = {
              type: 'move',
              tx: dest.tileX + dest.size / 2,
              ty: dest.tileY + dest.size / 2,
              attackMove: false,
            };
          }
        } else {
          relic.autoReturn = false;
        }
        if (claimer.team === 'player') {
          emitSound(state, 'relic_capture');
          addCallout(state, claimer.x, claimer.y - 0.4, 'Relic Claimed!', '#fde047', 1.5);
        }
      }
      continue;
    }

    const owner = relic.owner;
    const guardingBld = state.buildings.find(
      (b) =>
        b.team === owner &&
        b.hp > 0 &&
        b.built &&
        (b.kind === 'monastery' || b.kind === 'town_center') &&
        distanceToBuilding(relic.x, relic.y, b) <= 2.4,
    );
    if (!guardingBld) {
      relic.owner = 'neutral';
      relic.goldTimer = 1.5;
      continue;
    }

    relic.goldTimer -= dt;
    if (relic.goldTimer <= 0) {
      relic.goldTimer += 1.5;
      if (relic.goldTimer <= 0) relic.goldTimer = 1.5;
      const hasMonastery = state.buildings.some(
        (b) => b.team === owner && b.hp > 0 && b.built && b.kind === 'monastery',
      );
      const goldGain = hasMonastery ? 4 : 3;
      state.resources[owner].gold += goldGain;
      if (owner === 'player') {
        state.stats.goldGathered += goldGain;
        if ((state.tick + relic.id * 5) % 2 === 0) {
          addCallout(state, relic.x, relic.y - 0.25, `+${goldGain} Relic`, '#fde047', 1.1);
        }
      }
    }
  }
}

export function stepGame(state: GameState, dt: number) {
  if (state.outcome !== 'playing') return;
  state.timeSec += dt;
  state.tick++;

  // Royal War-Cry buff & Royal Attack cooldowns
  if ((state.warCrySec ?? 0) > 0) {
    state.warCrySec = Math.max(0, (state.warCrySec ?? 0) - dt);
  }
  if (state.attackCooldowns) {
    for (const key of Object.keys(state.attackCooldowns) as RoyalAttackId[]) {
      const rem = state.attackCooldowns[key];
      if (rem !== undefined && rem > 0) {
        state.attackCooldowns[key] = Math.max(0, rem - dt);
      }
    }
  }
  if (state.blastEffects && state.blastEffects.length > 0) {
    for (let i = state.blastEffects.length - 1; i >= 0; i--) {
      state.blastEffects[i].ttl -= dt;
      if (state.blastEffects[i].ttl <= 0) {
        state.blastEffects.splice(i, 1);
      }
    }
  }

  // Town Bell countdown & automatic return to work
  if ((state.townBellSec ?? 0) > 0) {
    state.townBellSec = Math.max(0, (state.townBellSec ?? 0) - dt);
    if (state.townBellSec <= 0) {
      const playerTc = state.buildings.find(
        (b) => b.team === 'player' && b.hp > 0 && b.kind === 'town_center',
      );
      if (playerTc) {
        reTaskIdleTownVillagers(state, 'player', playerTc);
        addCallout(
          state,
          playerTc.tileX + 1,
          playerTc.tileY + 0.4,
          'All Clear! Back to Work',
          '#86efac',
          1.4,
        );
      }
    }
  }

  const blockedNeutral = buildBlockedGrid(state.tiles, state.buildings, state.mapSize);
  const blockedForPlayer = buildBlockedGrid(
    state.tiles,
    state.buildings,
    state.mapSize,
    undefined,
    'player',
  );
  const blockedForEnemy = buildBlockedGrid(
    state.tiles,
    state.buildings,
    state.mapSize,
    undefined,
    'enemy',
  );
  const blockedForTeam = (team: Team) => (team === 'player' ? blockedForPlayer : blockedForEnemy);

  // Continuous Royal Warchest Supply (Elixir-style flow + 2x Surge in final 45s for Campaign, Tutorial & Daily Siege)
  const isFastSiegeMatch = Boolean(
    state.spec.campaignLevel || state.spec.isTutorial || state.spec.isDailySiege,
  );
  if (isFastSiegeMatch && state.mode === 'skirmish') {
    const campLv = state.spec.campaignLevel ?? (state.spec.isDailySiege ? 25 : 1);
    const limitSec = state.spec.battleLimitSec ?? 150;
    if (!state.surgeActive && state.timeSec >= limitSec - 45) {
      state.surgeActive = true;
      const pTc = state.buildings.find((b) => b.team === 'player' && b.kind === 'town_center');
      addCallout(
        state,
        pTc ? pTc.tileX + 1 : 9.5,
        pTc ? pTc.tileY + 0.3 : 11.5,
        '2x WARCHEST SURGE — CHARGE!',
        '#fde047',
        2.6,
      );
      emitSound(state, 'war_horn');
    }
    state.warchestTimer = (state.warchestTimer ?? 1.0) - dt;
    if (state.warchestTimer <= 0) {
      state.warchestTimer += 1.0;
      if (state.warchestTimer <= 0) state.warchestTimer = 1.0;
      const blitzMult = state.spec.specialtyRule === 'blitz_warchest' ? 1.5 : 1;
      const pMult = (state.surgeActive ? 2 : 1) * blitzMult;
      const pWood = Math.round(6 * pMult);
      const pFood = Math.round(7 * pMult);
      const pGold = Math.round(5 * pMult);
      state.resources.player.wood += pWood;
      state.resources.player.food += pFood;
      state.resources.player.gold += pGold;
      state.stats.woodGathered += pWood;
      state.stats.foodGathered += pFood;
      state.stats.goldGathered += pGold;

      const eMult = state.surgeActive && campLv >= 31 ? 2 : 1;
      const eWood = Math.round((2 + campLv * 0.1) * eMult);
      const eFood = Math.round((2.4 + campLv * 0.11) * eMult);
      const eGold = Math.round((1.5 + campLv * 0.09) * eMult);
      state.resources.enemy.wood += eWood;
      state.resources.enemy.food += eFood;
      state.resources.enemy.gold += eGold;
    }
  }

  // 1. Update buildings: self-assembly progress, farms, training queues, tower/TC arrows
  const buildSpeedMult =
    (state.spec.modifier === 'timber_boom' ? 1.35 : 1.0) * (isFastSiegeMatch ? 2.8 : 1.0);
  const trainSpeedMult = isFastSiegeMatch ? 2.6 : 1.0;
  for (const b of state.buildings) {
    if (b.hp <= 0) continue;
    if (!b.built) {
      // Gentle baseline progress so unassisted buildings still finish eventually
      const spec = BUILDINGS[b.kind];
      b.buildProgress = Math.min(1, b.buildProgress + (dt / (spec.buildTimeSec * 2.6)) * buildSpeedMult);
      b.hp = Math.min(b.maxHp, Math.round(b.maxHp * (0.2 + 0.8 * b.buildProgress)));
      if (b.buildProgress >= 1) {
        b.built = true;
        b.hp = b.maxHp;
        if (b.kind === 'farm') b.attackTimer = 2.5;
        if (b.team === 'player') {
          state.stats.buildingsBuilt++;
          emitSound(state, 'build_done');
          addCallout(state, b.tileX + 0.5, b.tileY + 0.5, `${spec.shortName} Ready!`, '#86efac', 1.5);
        }
      }
      continue;
    }

    // Traditional AoE Wheat Farm continuous Food yield (+2 passive, +4 when tended by nearby villager)
    if (b.kind === 'farm') {
      b.attackTimer -= dt;
      if (b.attackTimer <= 0) {
        b.attackTimer += 2.5;
        if (b.attackTimer <= 0) b.attackTimer = 2.5;
        const fx = b.tileX + 0.5;
        const fy = b.tileY + 0.5;
        const tended = state.units.some(
          (u) =>
            u.team === b.team &&
            u.hp > 0 &&
            u.kind === 'villager' &&
            Math.hypot(u.x - fx, u.y - fy) <= 1.6,
        );
        const yieldFood = tended ? 4 : 2;
        state.resources[b.team].food += yieldFood;
        if (b.team === 'player') {
          state.stats.foodGathered += yieldFood;
          if (tended || (state.tick + b.id * 7) % 2 === 0) {
            addCallout(state, fx, fy - 0.15, `+${yieldFood} Farm`, '#fde68a', 1.1);
          }
        }
      }
      continue;
    }

    // Production queue
    if (b.queue.length > 0) {
      const head = b.queue[0];
      head.remainingSec -= dt * trainSpeedMult;
      if (head.remainingSec <= 0) {
        b.queue.shift();
        const spawnSpot = findPath(
          blockedForTeam(b.team),
          state.mapSize,
          b.tileX + b.size / 2,
          b.tileY + b.size / 2,
          b.rallyX,
          b.rallyY,
          1,
        );
        const sx = Math.max(0.5, Math.min(state.mapSize - 0.5, spawnSpot[0]?.x ?? b.rallyX));
        const sy = Math.max(0.5, Math.min(state.mapSize - 0.5, spawnSpot[0]?.y ?? b.rallyY));
        const u = spawnUnit(state, b.team, head.unit, sx, sy);
        const defaultRallyX = b.tileX + b.size / 2;
        const defaultRallyY = Math.max(
          0.5,
          Math.min(state.mapSize - 0.5, b.team === 'player' ? b.tileY - 0.8 : b.tileY + b.size + 0.8),
        );
        const hasCustomRally = Math.hypot(b.rallyX - defaultRallyX, b.rallyY - defaultRallyY) > 0.9;

        if (b.team === 'player') {
          if (head.unit === 'villager') {
            state.stats.villagersTrained++;
            emitSound(state, 'villager_spawn');
            const rtx = Math.max(0, Math.min(state.mapSize - 1, Math.floor(b.rallyX)));
            const rty = Math.max(0, Math.min(state.mapSize - 1, Math.floor(b.rallyY)));
            const rallyTile = state.tiles[rty * state.mapSize + rtx];
            const rallyRes = rallyTile ? tileToResource(rallyTile.kind) : null;
            if (rallyRes && rallyTile.amount > 0) {
              u.order = { type: 'gather', tileX: rtx, tileY: rty, resource: rallyRes };
            } else if (hasCustomRally) {
              u.order = { type: 'move', tx: b.rallyX, ty: b.rallyY, attackMove: false };
            } else {
              const nearWood = findNearestResourceTile(state, 'wood', sx, sy, 5.5, 'player');
              if (nearWood) {
                u.order = { type: 'gather', tileX: nearWood.x, tileY: nearWood.y, resource: 'wood' };
              }
            }
          } else {
            state.stats.militaryTrained++;
            state.stats.countsByUnit[head.unit] = (state.stats.countsByUnit[head.unit] ?? 0) + 1;
            if (head.unit === 'dragon') {
              emitSound(state, 'dragon_roar');
              addCallout(state, sx, sy - 0.5, 'FIRE DRAGON HATCHED!', '#fb923c', 1.9);
            } else {
              emitSound(state, 'military_spawn');
            }
            if (hasCustomRally) {
              u.order = {
                type: 'move',
                tx: b.rallyX,
                ty: b.rallyY,
                attackMove: head.unit !== 'monk',
              };
            } else if (state.spec.campaignLevel) {
              u.order = {
                type: 'move',
                tx: Math.max(2.5, Math.min(state.mapSize - 2.5, b.tileX + b.size / 2)),
                ty: Math.min(10.2, Math.max(8.8, b.tileY - 0.9)),
                attackMove: head.unit !== 'monk',
              };
            }
          }
        }
      }
    }

    // Defensive arrow fire (Town Center & Watchtower)
    const bSpec = BUILDINGS[b.kind];
    if (bSpec.attackDamage > 0) {
      b.attackTimer = Math.max(0, b.attackTimer - dt);
      if (b.attackTimer <= 0) {
        const civ = getCivForTeam(state, b.team);
        const range = getEffectiveBuildingRange(state.spec, b.team, b.kind);
        const bellActive =
          b.team === 'player' && b.kind === 'town_center' && (state.townBellSec ?? 0) > 0;
        const cx = b.tileX + b.size / 2;
        const cy = b.tileY + b.size / 2;
        let garrisonBonus = 0;
        if (b.kind === 'town_center') {
          let nearVills = 0;
          for (const v of state.units) {
            if (v.team === b.team && v.hp > 0 && v.kind === 'villager') {
              if (Math.hypot(v.x - cx, v.y - cy) <= 2.8) nearVills++;
            }
          }
          garrisonBonus = Math.min(4, nearVills);
        }
        const dmg =
          Math.round(bSpec.attackDamage * (civ === 'teutons' ? 1.35 : 1.0)) +
          garrisonBonus +
          (bellActive ? 3 : 0);

        let target: Unit | null = null;
        let bestDist = range;
        for (const u of state.units) {
          if (u.team === b.team || u.hp <= 0) continue;
          const d = Math.hypot(u.x - cx, u.y - cy);
          if (d <= bestDist) {
            bestDist = d;
            target = u;
          }
        }
        if (target) {
          b.attackTimer = bellActive ? bSpec.attackCooldownSec * 0.58 : bSpec.attackCooldownSec;
          state.projectiles.push({
            id: state.nextId++,
            team: b.team,
            kind: 'bolt',
            fromX: cx,
            fromY: cy,
            toX: target.x,
            toY: target.y,
            progress: 0,
            speed: 9.5,
            damage: dmg,
            targetUnitId: target.id,
          });
        } else if (state.horses && state.horses.length > 0) {
          // Town Center & Watchtower bolts also help fell an aggroed charging Wild Boar lured home!
          const chargingBoar = state.horses.find(
            (h) =>
              h.kind === 'boar' &&
              (h.hp ?? 0) > 0 &&
              h.aggroUnitId != null &&
              Math.hypot(h.x - cx, h.y - cy) <= range,
          );
          if (chargingBoar) {
            b.attackTimer = bellActive ? bSpec.attackCooldownSec * 0.58 : bSpec.attackCooldownSec;
            state.projectiles.push({
              id: state.nextId++,
              team: b.team,
              kind: 'bolt',
              fromX: cx,
              fromY: cy,
              toX: chargingBoar.x,
              toY: chargingBoar.y,
              progress: 0,
              speed: 9.5,
              damage: dmg,
              targetBoarId: chargingBoar.id,
            });
          }
        }
      }
    }
  }

  // 1b. Update Wild Horses, Fluffy Sheep, Wild Boars & Contested Sacred Relics
  stepWildHorses(state, blockedNeutral, blockedForPlayer, blockedForEnemy, dt);
  stepRelics(state, blockedNeutral, dt);

  // 2. Update units
  const playerHorses = countTamedHorses(state, 'player');
  const enemyHorses = countTamedHorses(state, 'enemy');
  for (const u of state.units) {
    if (u.hp <= 0) continue;
    const unitBlocked = blockedForTeam(u.team);
    u.attackTimer = Math.max(0, u.attackTimer - dt);
    u.monkCooldown = Math.max(0, u.monkCooldown - dt);
    const st = getEffectiveUnitStats(
      state.spec,
      u.team,
      u.kind,
      u.team === 'player' ? playerHorses : enemyHorses,
      state.ages?.[u.team] ?? 1,
      u.team === 'player' && (state.warCrySec ?? 0) > 0,
    );

    // Monk passive ally healing when not actively converting
    if (u.kind === 'monk' && u.order.type !== 'convert' && u.attackTimer <= 0) {
      const wounded = state.units.find(
        (ally) =>
          ally.team === u.team &&
          ally.hp > 0 &&
          ally.hp < ally.maxHp &&
          ally.id !== u.id &&
          Math.hypot(ally.x - u.x, ally.y - u.y) <= 3.6,
      );
      if (wounded) {
        u.attackTimer = 1.4;
        wounded.hp = Math.min(wounded.maxHp, wounded.hp + 10);
        state.projectiles.push({
          id: state.nextId++,
          team: u.team,
          kind: 'heal',
          fromX: u.x,
          fromY: u.y,
          toX: wounded.x,
          toY: wounded.y,
          progress: 0,
          speed: 7,
          damage: 0,
        });
      } else if (
        u.order.type === 'idle' &&
        u.monkCooldown <= 0 &&
        getTeamPop(state, u.team).current < POP_HARD_CAP
      ) {
        // Auto-Wololo nearby enemy units in range!
        const nearbyEnemy = findNearestEnemyUnit(state, u, st.range);
        if (nearbyEnemy && nearbyEnemy.kind !== 'monk') {
          u.order = { type: 'convert', targetId: nearbyEnemy.id };
        }
      }
    }

    if (u.order.type === 'idle') {
      u.convertTargetId = null;
      u.convertProgress = 0;
      if (u.kind !== 'villager' && u.kind !== 'monk') {
        const enemy = findNearestEnemyUnit(state, u, Math.max(3.6, st.range + 0.6));
        if (enemy) {
          if (Math.hypot(enemy.x - u.x, enemy.y - u.y) <= st.range + 0.2) {
            if (u.attackTimer <= 0) performUnitAttackOnUnit(state, u, enemy);
          } else {
            moveUnitToward(state, unitBlocked, u, enemy.x, enemy.y, dt);
          }
        } else {
          const enemyBld = findNearestEnemyBuilding(state, u, Math.max(2.6, st.range));
          if (enemyBld && distanceToBuilding(u.x, u.y, enemyBld) <= st.range + 0.25) {
            if (u.attackTimer <= 0) performUnitAttackOnBuilding(state, u, enemyBld);
          }
        }
      }
      continue;
    }

    if (u.order.type === 'move') {
      u.convertTargetId = null;
      u.convertProgress = 0;
      if (u.order.attackMove) {
        // Trebuchets prioritize enemy fortifications within 7.2 range unless threatened at close quarters
        if (u.kind === 'trebuchet') {
          const closeThreat = findNearestEnemyUnit(state, u, 3.8);
          if (closeThreat) {
            if (u.attackTimer <= 0) performUnitAttackOnUnit(state, u, closeThreat);
            continue;
          }
          const siegeBld = findNearestEnemyBuilding(state, u, st.range + 0.3);
          if (siegeBld) {
            if (u.attackTimer <= 0) performUnitAttackOnBuilding(state, u, siegeBld);
            continue;
          }
        }

        const nearEnemy = findNearestEnemyUnit(state, u, Math.max(3.8, st.range + 0.4));
        if (nearEnemy) {
          if (Math.hypot(nearEnemy.x - u.x, nearEnemy.y - u.y) <= st.range + 0.2) {
            if (u.attackTimer <= 0) performUnitAttackOnUnit(state, u, nearEnemy);
          } else {
            moveUnitToward(state, unitBlocked, u, nearEnemy.x, nearEnemy.y, dt);
          }
          continue;
        }
        const nearBld = findNearestEnemyBuilding(state, u, Math.max(2.8, st.range));
        if (nearBld) {
          if (distanceToBuilding(u.x, u.y, nearBld) <= st.range + 0.3) {
            if (u.attackTimer <= 0) performUnitAttackOnBuilding(state, u, nearBld);
          } else {
            moveUnitToward(
              state,
              unitBlocked,
              u,
              nearBld.tileX,
              nearBld.tileY,
              dt,
              nearBld.size,
            );
          }
          continue;
        }
      }

      const dGoal = Math.hypot(u.order.tx - u.x, u.order.ty - u.y);
      if (dGoal <= 0.28) {
        u.order = { type: 'idle' };
        u.path = [];
      } else {
        moveUnitToward(state, unitBlocked, u, u.order.tx, u.order.ty, dt);
      }
      continue;
    }

    if (u.order.type === 'build') {
      const site = state.buildings.find((b) => b.id === (u.order as { buildingId: number }).buildingId);
      if (!site || site.hp <= 0) {
        u.order = { type: 'idle' };
        continue;
      }
      if (site.built) {
        u.order =
          site.kind === 'farm' && u.kind === 'villager'
            ? { type: 'farm', buildingId: site.id }
            : { type: 'idle' };
        continue;
      }
      const dist = distanceToBuilding(u.x, u.y, site);
      if (dist <= 1.25) {
        u.animPhase += dt * 7;
        const spec = BUILDINGS[site.kind];
        site.buildProgress = Math.min(
          1,
          site.buildProgress + (dt / spec.buildTimeSec) * buildSpeedMult,
        );
        site.hp = Math.min(site.maxHp, Math.round(site.maxHp * (0.2 + 0.8 * site.buildProgress)));
        if (site.buildProgress >= 1) {
          site.built = true;
          site.hp = site.maxHp;
          if (site.kind === 'farm') site.attackTimer = 2.5;
          if (site.kind === 'farm' && u.kind === 'villager') {
            u.order = { type: 'farm', buildingId: site.id };
          } else if (state.spec.campaignLevel && u.kind === 'villager' && site.team === 'player') {
            const nearRes =
              findNearestResourceTile(state, 'wood', u.x, u.y, 7, 'player') ??
              findNearestResourceTile(state, 'gold', u.x, u.y, 7, 'player');
            u.order = nearRes
              ? { type: 'gather', tileX: nearRes.x, tileY: nearRes.y, resource: state.tiles[nearRes.y * state.mapSize + nearRes.x]?.kind === 'gold' ? 'gold' : 'wood' }
              : { type: 'idle' };
          } else {
            u.order = { type: 'idle' };
          }
          if (site.team === 'player') {
            state.stats.buildingsBuilt++;
            emitSound(state, 'build_done');
            addCallout(
              state,
              site.tileX + 0.5,
              site.tileY + 0.5,
              `${spec.shortName} Built!`,
              '#86efac',
              1.6,
            );
          }
        }
      } else {
        moveUnitToward(state, unitBlocked, u, site.tileX, site.tileY, dt, site.size);
      }
      continue;
    }

    if (u.order.type === 'farm') {
      const farmId = u.order.buildingId;
      const farm = state.buildings.find(
        (b) => b.id === farmId && b.team === u.team && b.hp > 0 && b.kind === 'farm' && b.built,
      );
      if (!farm) {
        u.order = { type: 'idle' };
        continue;
      }
      if (u.carryAmount >= 10 && u.carryKind === 'food') {
        const drop = findNearestDropoff(state, u.team, u.x, u.y);
        if (!drop) {
          u.order = { type: 'idle' };
          continue;
        }
        if (distanceToBuilding(u.x, u.y, drop) <= 1.35) {
          state.resources[u.team].food += u.carryAmount;
          if (u.team === 'player') {
            state.stats.foodGathered += u.carryAmount;
            addCallout(
              state,
              drop.tileX + drop.size / 2,
              drop.tileY + 0.3,
              `+${u.carryAmount} Wheat`,
              '#fde68a',
              1.0,
            );
          }
          u.carryAmount = 0;
          u.carryKind = null;
          u.path = [];
        } else {
          moveUnitToward(state, unitBlocked, u, drop.tileX, drop.tileY, dt, drop.size);
        }
        continue;
      }

      // Gently walk the tilled furrows of the 1x1 Wheat Farm plot like classic AoE II farmers
      const furrowPhase = (state.timeSec * 0.65 + u.id * 1.7) % (Math.PI * 2);
      const fx = farm.tileX + 0.5 + Math.cos(furrowPhase) * 0.24;
      const fy = farm.tileY + 0.5 + Math.sin(furrowPhase) * 0.24;
      const dFarm = Math.hypot(fx - u.x, fy - u.y);
      if (dFarm <= 0.72) {
        if (dFarm > 0.08) {
          const step = Math.min(dFarm, 0.55 * dt);
          u.x += ((fx - u.x) / dFarm) * step;
          u.y += ((fy - u.y) / dFarm) * step;
          if (Math.abs(fx - u.x - (fy - u.y)) > 0.02) {
            u.facing = fx - u.x - (fy - u.y) >= 0 ? 1 : -1;
          }
        }
        u.animPhase += dt * 7.2;
        u.harvestTimer += dt * 3.4;
        if (u.harvestTimer >= 2) {
          u.harvestTimer -= 2;
          u.carryKind = 'food';
          u.carryAmount = Math.min(10, u.carryAmount + 2);
        }
      } else {
        moveUnitToward(state, unitBlocked, u, farm.tileX + 0.5, farm.tileY + 0.5, dt, 1);
      }
      continue;
    }

    if (u.order.type === 'repair') {
      const bId = u.order.buildingId;
      const site = state.buildings.find(
        (b) => b.id === bId && b.team === u.team && b.hp > 0 && b.built,
      );
      if (!site || site.hp >= site.maxHp) {
        if (site && site.hp >= site.maxHp) site.hp = site.maxHp;
        u.order =
          site && site.kind === 'farm' && u.kind === 'villager'
            ? { type: 'farm', buildingId: site.id }
            : { type: 'idle' };
        continue;
      }
      const dist = distanceToBuilding(u.x, u.y, site);
      if (dist <= 1.3) {
        if (state.resources[u.team].wood <= 0) {
          if (u.team === 'player') {
            addCallout(state, site.tileX + site.size / 2, site.tileY + 0.3, 'Need Wood to Repair', '#fca5a5', 1.2);
          }
          u.order = { type: 'idle' };
          continue;
        }
        u.animPhase += dt * 7.5;
        u.harvestTimer += dt * 24;
        if (u.harvestTimer >= 6) {
          const heal = Math.min(6, site.maxHp - site.hp);
          site.hp = Math.min(site.maxHp, site.hp + heal);
          u.harvestTimer -= 6;
          if ((state.tick + u.id) % 4 === 0 && state.resources[u.team].wood > 0) {
            state.resources[u.team].wood = Math.max(0, state.resources[u.team].wood - 1);
          }
          if (u.team === 'player' && state.tick % 24 === 0) {
            emitSound(state, 'wood_chop');
          }
          if (site.hp >= site.maxHp) {
            site.hp = site.maxHp;
            if (u.team === 'player') {
              addCallout(
                state,
                site.tileX + site.size / 2,
                site.tileY + 0.3,
                `${BUILDINGS[site.kind].shortName} Repaired!`,
                '#86efac',
                1.3,
              );
            }
            u.order =
              site.kind === 'farm' && u.kind === 'villager'
                ? { type: 'farm', buildingId: site.id }
                : { type: 'idle' };
          }
        }
      } else {
        moveUnitToward(state, unitBlocked, u, site.tileX, site.tileY, dt, site.size);
      }
      continue;
    }

    if (u.order.type === 'hunt_boar') {
      const boarId = u.order.boarId;
      const boar = state.horses?.find(
        (h) => h.id === boarId && h.kind === 'boar' && (h.hp === undefined || h.hp > 0),
      );
      if (!boar || (u.team === 'player' && !isPointVisibleToPlayer(state, boar.x, boar.y))) {
        u.order = { type: 'idle' };
        continue;
      }
      const huntRange = u.kind === 'villager' ? 2.6 : Math.max(1.3, st.range + 0.2);
      const dBoar = Math.hypot(boar.x - u.x, boar.y - u.y);
      if (dBoar <= huntRange) {
        u.facing = boar.x - u.x - (boar.y - u.y) >= 0 ? 1 : -1;
        if (u.attackTimer <= 0) {
          const huntDmg = u.kind === 'villager' ? 6 : Math.max(6, st.damage);
          u.attackTimer = u.kind === 'villager' ? 1.1 : st.attackCooldownSec;
          if (huntRange > 1.55) {
            state.projectiles.push({
              id: state.nextId++,
              team: u.team,
              kind: u.kind === 'trebuchet' ? 'boulder' : 'arrow',
              fromX: u.x,
              fromY: u.y,
              toX: boar.x,
              toY: boar.y,
              progress: 0,
              speed: 8.5,
              damage: huntDmg,
              targetBoarId: boar.id,
            });
            // Pull boar aggro immediately when hunter looses arrow so luring feels snappy!
            const wasCalm = boar.aggroUnitId == null;
            boar.aggroUnitId = u.id;
            boar.leashTimer = 8.5;
            if (wasCalm && u.team === 'player') {
              addCallout(state, boar.x, boar.y - 0.35, 'SNORT! Boar Charging!', '#fca5a5', 1.3);
            }
            if (u.team === 'player') emitSound(state, 'bow_shoot');
          } else {
            damageWildBoar(state, boar, huntDmg, u, u.team);
            if (u.team === 'player') emitSound(state, 'sword_hit');
          }
        }
      } else {
        moveUnitToward(state, unitBlocked, u, boar.x, boar.y, dt);
      }
      continue;
    }

    if (u.order.type === 'gather') {
      const { tileX, tileY, resource } = u.order;
      // Carrying full load -> walk back to dropoff
      if (u.carryAmount >= 10 && u.carryKind) {
        const drop = findNearestDropoff(state, u.team, u.x, u.y);
        if (!drop) {
          u.order = { type: 'idle' };
          continue;
        }
        if (distanceToBuilding(u.x, u.y, drop) <= 1.35) {
          state.resources[u.team][u.carryKind] += u.carryAmount;
          if (u.team === 'player') {
            if (u.carryKind === 'wood') state.stats.woodGathered += u.carryAmount;
            if (u.carryKind === 'food') state.stats.foodGathered += u.carryAmount;
            if (u.carryKind === 'gold') state.stats.goldGathered += u.carryAmount;
            const gatherTile = state.tiles[tileY * state.mapSize + tileX];
            const isFishLoad =
              u.carryKind === 'food' &&
              Boolean(gatherTile && (gatherTile.kind === 'fish' || gatherTile.kind === 'water'));
            const label =
              u.carryKind === 'wood'
                ? 'Wood'
                : u.carryKind === 'gold'
                  ? 'Gold'
                  : isFishLoad
                    ? 'Fish'
                    : 'Food';
            addCallout(
              state,
              drop.tileX + drop.size / 2,
              drop.tileY + 0.3,
              `+${u.carryAmount} ${label}`,
              u.carryKind === 'gold' ? '#fde047' : isFishLoad ? '#7dd3fc' : '#d9f99d',
              1.0,
            );
          }
          u.carryAmount = 0;
          u.carryKind = null;
          u.path = [];
        } else {
          moveUnitToward(state, unitBlocked, u, drop.tileX, drop.tileY, dt, drop.size);
        }
        continue;
      }

      // Walk to resource tile (or adjacent shore bank for Pond Fish) and harvest
      const tile = state.tiles[tileY * state.mapSize + tileX];
      if (!tile || tile.amount <= 0 || tileToResource(tile.kind) !== resource) {
        const nextTile = findNearestResourceTile(state, resource, u.x, u.y, 7, u.team);
        if (nextTile) {
          u.order = { type: 'gather', tileX: nextTile.x, tileY: nextTile.y, resource };
          u.path = [];
        } else {
          u.order = { type: 'idle' };
        }
        continue;
      }

      const isFishing = tile.kind === 'fish';
      const harvestReach = isFishing ? 1.75 : 1.55;
      const dTile = Math.hypot(tileX + 0.5 - u.x, tileY + 0.5 - u.y);
      if (dTile <= harvestReach) {
        let rate = 4.2; // units per second -> 10 in ~2.4s (faster for AoE shore fishing!)
        if (isFishing) rate *= 1.45;
        if (resource === 'gold' && state.spec.modifier === 'gold_fever') rate *= 1.45;
        if (resource === 'wood' && state.spec.modifier === 'timber_boom') rate *= 1.45;
        const fdx = tileX + 0.5 - u.x;
        const fdy = tileY + 0.5 - u.y;
        if (Math.abs(fdx - fdy) > 0.02) {
          u.facing = fdx - fdy >= 0 ? 1 : -1;
        }
        u.animPhase += dt * 8;
        u.harvestTimer += dt * rate;
        if (u.harvestTimer >= 2) {
          const take = Math.min(2, tile.amount);
          tile.amount -= take;
          u.harvestTimer -= 2;
          u.carryKind = resource;
          u.carryAmount = Math.min(10, u.carryAmount + take);
          if (u.team === 'player' && state.tick % 30 === 0) {
            emitSound(state, resource === 'gold' ? 'gold_clink' : 'wood_chop');
          }
          if (tile.amount <= 0) {
            tile.kind = isFishing ? 'water' : 'grass';
            tile.maxAmount = 0;
          }
        }
      } else {
        moveUnitToward(state, unitBlocked, u, tileX, tileY, dt, 1);
      }
      continue;
    }

    if (u.order.type === 'attack_unit') {
      const targetId = u.order.targetId;
      const target = state.units.find((other) => other.id === targetId && other.hp > 0 && other.team !== u.team);
      if (!target || (u.team === 'player' && !isPointVisibleToPlayer(state, target.x, target.y))) {
        u.order = { type: 'idle' };
        continue;
      }
      const d = Math.hypot(target.x - u.x, target.y - u.y);
      if (d <= st.range + 0.2) {
        if (u.attackTimer <= 0) performUnitAttackOnUnit(state, u, target);
      } else {
        moveUnitToward(state, unitBlocked, u, target.x, target.y, dt);
      }
      continue;
    }

    if (u.order.type === 'attack_building') {
      const bId = u.order.buildingId;
      const target = state.buildings.find((b) => b.id === bId && b.hp > 0 && b.team !== u.team);
      if (!target) {
        u.order = { type: 'idle' };
        continue;
      }
      const d = distanceToBuilding(u.x, u.y, target);
      if (d <= st.range + 0.3) {
        if (u.attackTimer <= 0) performUnitAttackOnBuilding(state, u, target);
      } else {
        moveUnitToward(state, unitBlocked, u, target.tileX, target.tileY, dt, target.size);
        if (u.path.length === 0 && u.attackTimer <= 0) {
          const blockingWall = state.buildings.find(
            (b) =>
              b.team !== u.team &&
              b.hp > 0 &&
              b.kind === 'stone_wall' &&
              distanceToBuilding(u.x, u.y, b) <= st.range + 0.35,
          );
          if (blockingWall) {
            performUnitAttackOnBuilding(state, u, blockingWall);
          }
        }
      }
      continue;
    }

    if (u.order.type === 'convert') {
      const targetId = u.order.targetId;
      const target = state.units.find(
        (other) => other.id === targetId && other.hp > 0 && other.team !== u.team,
      );
      if (!target || (u.team === 'player' && !isPointVisibleToPlayer(state, target.x, target.y))) {
        u.convertTargetId = null;
        u.convertProgress = 0;
        u.order = { type: 'idle' };
        continue;
      }
      if (getTeamPop(state, u.team).current >= POP_HARD_CAP) {
        if (u.team === 'player' && u.convertTargetId !== null) {
          addCallout(state, u.x, u.y - 0.3, 'Pop Cap Full!', '#fca5a5', 1.2);
        }
        u.convertTargetId = null;
        u.convertProgress = 0;
        u.order = { type: 'idle' };
        continue;
      }
      if (u.monkCooldown > 0) {
        // Keep safe distance while recharging faith
        u.convertTargetId = null;
        u.convertProgress = 0;
        continue;
      }
      const d = Math.hypot(target.x - u.x, target.y - u.y);
      if (d <= st.range + 0.25) {
        if (u.convertTargetId !== target.id) {
          u.convertTargetId = target.id;
          u.convertProgress = 0;
          if (u.team === 'player') emitSound(state, 'wololo');
          addCallout(state, u.x, u.y - 0.3, 'Wololo…', '#fde047', 1.2);
        }
        u.animPhase += dt * 6;
        u.convertProgress += (dt / 2.45) * st.convertSpeedMult;
        if (u.convertProgress >= 1) {
          target.team = u.team;
          target.order = { type: 'idle' };
          target.path = [];
          u.convertTargetId = null;
          u.convertProgress = 0;
          u.monkCooldown = 6.5;
          u.order = { type: 'idle' };
          addCallout(state, target.x, target.y - 0.4, 'WOLOLO!', '#facc15', 2.0);
          if (u.team === 'player') {
            state.stats.wololoConversions++;
            if (state.timeSec - state.recentTauntSec <= 9) {
              state.stats.cheekyWololo = true;
            }
            if (state.spec.modifier === 'wololo_sabbath') {
              state.resources.player.gold += 50;
              state.stats.goldGathered += 50;
              addCallout(state, target.x, target.y - 0.9, '+50 Gold Relic!', '#fde047', 1.5);
            }
            emitSound(state, 'wololo');
          } else {
            emitEnemyWarlordTaunt(state, '30', 'Wololo! Your soldier serves my Keep!', 'wololo');
          }
        }
      } else {
        u.convertTargetId = null;
        u.convertProgress = 0;
        moveUnitToward(state, unitBlocked, u, target.x, target.y, dt);
      }
    }
  }

  // Soft unit separation so stacked troops fan out visibly like AoE formations
  for (let i = 0; i < state.units.length; i++) {
    const a = state.units[i];
    if (a.hp <= 0) continue;
    const blockedA = blockedForTeam(a.team);
    for (let j = i + 1; j < state.units.length; j++) {
      const b = state.units[j];
      if (b.hp <= 0) continue;
      const blockedB = blockedForTeam(b.team);
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const d = Math.hypot(dx, dy);
      if (d > 0.001 && d < 0.42) {
        const push = (0.42 - d) * 0.25;
        const ux = (dx / d) * push;
        const uy = (dy / d) * push;
        const ax = a.x - ux;
        const ay = a.y - uy;
        const bx = b.x + ux;
        const by = b.y + uy;
        const aFlying = Boolean(UNITS[a.kind].flying);
        const bFlying = Boolean(UNITS[b.kind].flying);
        if (
          inBounds(Math.floor(ax), Math.floor(ay), state.mapSize) &&
          (aFlying || !blockedA[Math.floor(ay) * state.mapSize + Math.floor(ax)])
        ) {
          a.x = ax;
          a.y = ay;
        }
        if (
          inBounds(Math.floor(bx), Math.floor(by), state.mapSize) &&
          (bFlying || !blockedB[Math.floor(by) * state.mapSize + Math.floor(bx)])
        ) {
          b.x = bx;
          b.y = by;
        }
      }
    }
  }

  // 3. Advance projectiles
  for (let i = state.projectiles.length - 1; i >= 0; i--) {
    const p = state.projectiles[i];
    const dist = Math.max(0.6, Math.hypot(p.toX - p.fromX, p.toY - p.fromY));
    p.progress += (p.speed * dt) / dist;
    if (p.progress >= 1) {
      if (p.targetUnitId !== undefined) {
        const t = state.units.find((u) => u.id === p.targetUnitId && u.hp > 0);
        if (t && p.damage > 0) applyUnitHit(state, t, p.damage);
      } else if (p.targetBuildingId !== undefined) {
        const b = state.buildings.find((bld) => bld.id === p.targetBuildingId && bld.hp > 0);
        if (b && p.damage > 0) applyBuildingHit(state, b, p.damage);
      } else if (p.targetBoarId !== undefined && state.horses) {
        const boar = state.horses.find(
          (h) => h.id === p.targetBoarId && h.kind === 'boar' && (h.hp ?? 0) > 0,
        );
        if (boar && p.damage > 0) {
          damageWildBoar(state, boar, p.damage, null, p.team);
        }
      }

      if (p.splashRadius && p.splashRadius > 0 && p.damage > 0) {
        addBlastEffect(
          state,
          p.toX,
          p.toY,
          p.splashRadius,
          p.kind === 'fireball' ? '#f97316' : '#fbbf24',
          0.55,
        );
        const splashUnitDmg = Math.max(4, Math.round(p.damage * 0.55));
        for (const other of state.units) {
          if (other.team === p.team || other.hp <= 0 || other.id === p.targetUnitId) continue;
          if (Math.hypot(other.x - p.toX, other.y - p.toY) <= p.splashRadius) {
            applyUnitHit(state, other, splashUnitDmg);
          }
        }
        const splashBldDmg = Math.max(4, Math.round(p.damage * 0.4));
        for (const eb of state.buildings) {
          if (eb.team === p.team || eb.hp <= 0 || eb.id === p.targetBuildingId) continue;
          if (distanceToBuilding(p.toX, p.toY, eb) <= p.splashRadius * 0.85) {
            applyBuildingHit(state, eb, splashBldDmg);
          }
        }
      }

      state.projectiles.splice(i, 1);
    }
  }

  // 4. Prune dead entities & decay callouts
  state.units = state.units.filter((u) => u.hp > 0);
  state.buildings = state.buildings.filter((b) => b.hp > 0);
  if (state.horses) {
    state.horses = state.horses.filter((h) => h.kind !== 'boar' || (h.hp ?? 55) > 0);
  }
  for (let i = state.callouts.length - 1; i >= 0; i--) {
    state.callouts[i].ttl -= dt;
    if (state.callouts[i].ttl <= 0) state.callouts.splice(i, 1);
  }

  // 5. Step Rival AI once per second (asymmetric garrison AI in raid; full warlord AI in skirmish)
  if (state.mode === 'raid') {
    if (state.tick % 20 === 0 && state.outcome === 'playing') {
      stepRaidDefenderGarrison(state);
    }
  } else if (state.mode !== 'base_builder') {
    state.enemyWaveTimer -= dt;
    if (state.tick % 20 === 0 && state.outcome === 'playing') {
      stepEnemyAI(state);
    }
  }

  // 5b. Pocket Session Clock Climax (2:45 Raid Timer / 4:30 Daily Siege Sudden Death Tiebreak)
  if (state.outcome === 'playing' && state.mode === 'raid' && state.timeSec >= RAID_TIME_LIMIT_SEC) {
    const { destructionPct } = computeRaidDestruction(state);
    state.outcome = destructionPct >= 50 ? 'victory' : 'defeat';
    recordTimelinePoint(state);
    emitSound(state, state.outcome === 'victory' ? 'victory' : 'defeat');
  } else if (state.outcome === 'playing' && state.mode === 'skirmish') {
    const matchLimitSec = state.spec.battleLimitSec ?? SUDDEN_DEATH_SEC;
    if (!state.suddenDeathWarned && state.timeSec >= matchLimitSec - 25) {
      state.suddenDeathWarned = true;
      const pTc = state.buildings.find((b) => b.team === 'player' && b.kind === 'town_center');
      addCallout(
        state,
        pTc ? pTc.tileX + 1 : 9.5,
        pTc ? pTc.tileY + 0.4 : 12,
        'FINAL 25s — Tower & Keep Tiebreak!',
        '#fde047',
        2.4,
      );
      emitSound(state, 'war_horn');
    }
    if (state.timeSec >= matchLimitSec) {
      const pTowers = state.buildings.filter(
        (b) => b.team === 'player' && b.hp > 0 && b.kind === 'watchtower',
      ).length;
      const eTowers = state.buildings.filter(
        (b) => b.team === 'enemy' && b.hp > 0 && b.kind === 'watchtower',
      ).length;
      const pRelics = state.relics?.filter((r) => r.owner === 'player').length ?? 0;
      const eRelics = state.relics?.filter((r) => r.owner === 'enemy').length ?? 0;
      const pTc = state.buildings.find((b) => b.team === 'player' && b.kind === 'town_center');
      const eTc = state.buildings.find((b) => b.team === 'enemy' && b.kind === 'town_center');
      const pKeepPct = pTc && pTc.maxHp > 0 ? pTc.hp / pTc.maxHp : 0;
      const eKeepPct = eTc && eTc.maxHp > 0 ? eTc.hp / eTc.maxHp : 0;
      let playerWins = false;
      if (state.spec.campaignLevel && state.stats.enemyBuildingsRazed !== 0 && pTowers !== eTowers) {
        playerWins = pTowers > eTowers;
      } else if (pRelics !== eRelics) {
        playerWins = pRelics > eRelics;
      } else if (Math.abs(pKeepPct - eKeepPct) > 0.05) {
        playerWins = pKeepPct > eKeepPct;
      } else {
        playerWins =
          computeTeamPowerScore(state, 'player') >= computeTeamPowerScore(state, 'enemy');
      }
      state.outcome = playerWins ? 'victory' : 'defeat';
      recordTimelinePoint(state);
      emitSound(state, playerWins ? 'victory' : 'defeat');
    }
  }

  // 6. Refresh Player Fog of War every 4 ticks & record Momentum Timeline every 10s
  if (state.tick % 4 === 0) {
    recomputeFog(state);
  }
  if (state.tick % 200 === 0 && state.outcome === 'playing') {
    recordTimelinePoint(state);
  }
}

export interface RaidDestructionSummary {
  destructionPct: number;
  raidStars: 0 | 1 | 2 | 3;
}

export function computeRaidDestruction(state: GameState): RaidDestructionSummary {
  const livingEnemy = state.buildings.filter((b) => b.team === 'enemy' && b.hp > 0);
  const initialCount = state.initialEnemyBuildingCount ?? livingEnemy.length;
  const destroyedCount = Math.max(
    state.stats.enemyBuildingsRazed,
    Math.max(0, initialCount - livingEnemy.length),
  );
  const totalCount = livingEnemy.length + destroyedCount;
  if (totalCount <= 0) {
    return { destructionPct: 0, raidStars: 0 };
  }

  let damagedUnits = destroyedCount;
  for (const b of livingEnemy) {
    const ratio = b.maxHp > 0 ? Math.max(0, Math.min(1, 1 - b.hp / b.maxHp)) : 0;
    damagedUnits += ratio;
  }

  const rawPct = Math.max(0, Math.min(100, Math.round((damagedUnits / totalCount) * 100)));
  const destructionPct = livingEnemy.length > 0 ? Math.min(99, rawPct) : 100;

  const tcRazed = !livingEnemy.some((b) => b.kind === 'town_center');
  let stars = 0;
  if (destructionPct >= 50) stars++;
  if (tcRazed) stars++;
  if (
    destructionPct >= 100 ||
    (tcRazed && Math.round(state.timeSec) <= state.spec.parSec)
  ) {
    stars++;
  }

  return {
    destructionPct,
    raidStars: Math.min(3, stars) as 0 | 1 | 2 | 3,
  };
}

export interface ScoreSummary {
  victory: boolean;
  crowns: 0 | 1 | 2 | 3;
  score: number;
  timeSec: number;
  strategyLabel: string;
  strategyIcon: string;
}

export function computeScoreSummary(state: GameState): ScoreSummary {
  const victory = state.outcome === 'victory';
  const t = Math.round(state.timeSec);
  const twoCrownMargin = state.spec.campaignLevel ? 32 : 65;
  const crowns: 0 | 1 | 2 | 3 = !victory
    ? 0
    : t <= state.spec.parSec
      ? 3
      : t <= state.spec.parSec + twoCrownMargin
        ? 2
        : 1;

  const base = victory ? 1600 : 250;
  const speedBonus = victory ? Math.max(0, Math.round((310 - t) * 7)) : 0;
  const cappedWololos = Math.min(6, state.stats.wololoConversions);
  const combatBonus =
    state.stats.enemyUnitsSlain * 55 +
    state.stats.enemyBuildingsRazed * 110 +
    cappedWololos * 200 +
    (state.stats.relicsCaptured ?? 0) * 175 -
    state.stats.unitsLost * 20;
  const diffMult =
    state.spec.difficulty === 'imperial'
      ? 1.35
      : state.spec.difficulty === 'veteran'
        ? 1.2
        : 1.0;
  const score = Math.max(100, Math.round((base + speedBonus + combatBonus) * diffMult));

  let strategyLabel = 'Combined Arms Siege';
  let strategyIcon = '⚔️';
  if ((state.stats.countsByUnit.dragon ?? 0) >= 1) {
    strategyLabel = 'Dragonlord Skies';
    strategyIcon = '🐉';
  } else if ((state.stats.countsByUnit.hand_cannoneer ?? 0) >= 2) {
    strategyLabel = 'Black-Powder Armada';
    strategyIcon = '💣';
  } else if ((state.stats.countsByUnit.war_elephant ?? 0) >= 1) {
    strategyLabel = 'War-Beast Stampede';
    strategyIcon = '🐘';
  } else if (state.stats.wololoConversions >= 2) {
    strategyLabel = 'Wololo Cult';
    strategyIcon = '🧙';
  } else if ((state.stats.relicsCaptured ?? 0) >= 2) {
    strategyLabel = 'Relic Crusader';
    strategyIcon = '🏆';
  } else if ((state.stats.countsByUnit.knight ?? 0) >= 3) {
    strategyLabel = 'Heavy Cavalry Charge';
    strategyIcon = '🐎';
  } else if ((state.stats.countsByUnit.archer ?? 0) >= 4) {
    strategyLabel = 'Yeoman Longbow Volley';
    strategyIcon = '🏹';
  } else if ((state.stats.countsByUnit.trebuchet ?? 0) >= 1) {
    strategyLabel = 'Counterweight Siege';
    strategyIcon = '🏰';
  } else if (victory && t <= 105) {
    strategyLabel = 'Feudal Blitz';
    strategyIcon = '⚡';
  }

  return {
    victory,
    crowns,
    score,
    timeSec: t,
    strategyLabel,
    strategyIcon,
  };
}

export function formatChronicleComment(
  state: GameState,
  streak = 1,
  bountyBonusScore = 0,
): string {
  const s = computeScoreSummary(state);
  const totalScore = s.score + (s.victory ? Math.max(0, Math.round(bountyBonusScore)) : 0);
  const mins = Math.floor(s.timeSec / 60);
  const secs = String(s.timeSec % 60).padStart(2, '0');
  const crownStr = s.victory ? '👑'.repeat(s.crowns) + '▫️'.repeat(3 - s.crowns) : '💀 Fallen Keep';
  const title =
    state.mode === 'raid'
      ? `Citadel Raid "${state.spec.mapName}"`
      : state.spec.isArchiveDaily
        ? `Archive Siege #${state.spec.puzzleNumber} (${state.spec.mapName})`
        : state.spec.isCustom
          ? `Custom Skirmish "${state.spec.mapName}"`
          : `Daily Siege #${state.spec.puzzleNumber} (${state.spec.mapName})`;
  const wololoNote =
    state.stats.wololoConversions > 0 ? ` · ✨ ${state.stats.wololoConversions} Wololo'd` : '';
  return [
    `🏰 **Pocket Empires** — ${title}`,
    `${crownStr} · ⏱️ ${mins}:${secs} · **${totalScore.toLocaleString()} pts** · 🔥 Streak ${streak}`,
    `${s.strategyIcon} Strategy: *${s.strategyLabel}*${wololoNote}`,
  ].join('\n');
}
