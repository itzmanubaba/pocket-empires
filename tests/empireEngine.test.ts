import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import type { Building, GameState, MapTile, SkirmishSpec, Team, UnitKind } from '../src/types/rts.ts';

// Allow Node v24 native TypeScript loader to resolve TypeScript siblings imported with `.js` specifiers.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      specifier.endsWith('.js') &&
      (specifier.startsWith('./') || specifier.startsWith('../')) &&
      context.parentURL
    ) {
      const jsUrl = new URL(specifier, context.parentURL);
      if (!existsSync(fileURLToPath(jsUrl))) {
        const tsUrl = new URL(`${specifier.slice(0, -3)}.ts`, context.parentURL);
        if (existsSync(fileURLToPath(tsUrl))) {
          return nextResolve(tsUrl.href, context);
        }
      }
    }
    return nextResolve(specifier, context);
  },
});

const { BUILDINGS, CASTLE_AGE_COST, MAP_SIZE, UNITS } = await import('../src/types/rts.ts');
const { createRng, hashString, puzzleNumberForDate } = await import('../src/engine/rng.ts');
const {
  buildMapTiles,
  decodeSkirmishCode,
  encodeSkirmishCode,
  generateDailySpec,
} = await import('../src/engine/dailyGenerator.ts');
const { buildBlockedGrid, findPath, isTileWalkable } = await import('../src/engine/pathfinding.ts');
const {
  POP_HARD_CAP,
  RAID_TIME_LIMIT_SEC,
  SUDDEN_DEATH_SEC,
  canPlaceBuilding,
  cmdAdvanceAge,
  cmdAttackEnemyKeep,
  cmdCancelQueueItem,
  cmdDemolishBuilding,
  cmdIssueOrder,
  cmdPlaceBuilding,
  cmdRingTownBell,
  cmdSetRallyPoint,
  cmdTrainUnit,
  cmdTriggerRoyalAttack,
  cmdTriggerTaunt,
  computeRaidDestruction,
  computeScoreSummary,
  countTamedHorses,
  createBaseBuilderState,
  createInitialState,
  createPlayerRaidState,
  exportBaseBlueprint,
  formatChronicleComment,
  getEffectiveBuildingCost,
  getEffectiveBuildingRange,
  getEffectiveUnitCost,
  getEffectiveUnitStats,
  getTeamPop,
  stepGame,
} = await import('../src/engine/sim.ts');
const { generateDailyBounties, evaluateDailyBounties } = await import(
  '../src/engine/dailyBounties.ts'
);
const {
  CAREER_SCHEMA_VERSION,
  DEFAULT_STARTER_TREASURY,
  IMPERIAL_RANKS,
  buildRecentWeekLedger,
  createEmptyCareerProfile,
  getCareerRankInfo,
  recordCareerMatch,
  sanitizeCareerProfile,
  shiftUtcDateKey,
} = await import('../src/engine/career.ts');
const {
  buildLiveDailyStandings,
  computeRivalChallenge,
  formatUtcResetCountdown,
} = await import('../src/engine/leaderboardModel.ts');

function makeNeutralSpec(overrides: Partial<SkirmishSpec> = {}): SkirmishSpec {
  return {
    seed: 123456,
    dateKey: '2026-11-21',
    puzzleNumber: 113,
    mapName: 'Test Meadow of Oakvale',
    biome: 'sherwood',
    playerCiv: 'byzantines', // Does not alter pikeman/militia/knight melee damage or HP
    enemyCiv: 'britons', // Does not alter pikeman/militia/knight melee damage or HP
    aiPersona: 'viking_jarl',
    aiLeaderName: 'Jarl Haakon',
    modifier: 'standard',
    parSec: 140,
    chokepointStyle: 'open_steppe',
    ...overrides,
  };
}

function makeFlatGrassTiles(size: number): MapTile[] {
  const tiles: MapTile[] = [];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      tiles.push({
        x,
        y,
        kind: 'grass',
        amount: 0,
        maxAmount: 0,
        variant: 0,
      });
    }
  }
  return tiles;
}

/** Helper that builds a production structure and trains a real unit via engine commands. */
function trainUnitViaBuilding(
  state: GameState,
  team: Team,
  unitKind: UnitKind,
  tileX: number,
  tileY: number,
) {
  const bKind = UNITS[unitKind].trainedAt;
  state.resources[team].wood += 300;
  state.resources[team].food += 300;
  state.resources[team].gold += 300;

  let producer = state.buildings.find((b) => b.team === team && b.kind === bKind && b.hp > 0);
  if (!producer) {
    let px = tileX;
    let py = tileY;
    if (team === 'player') {
      state.fog[py * state.mapSize + px] = 2;
    }
    if (!canPlaceBuilding(state, team, bKind, px, py)) {
      outer: for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const cx = tileX + dx;
          const cy = tileY + dy;
          if (cx >= 0 && cy >= 0 && cx < state.mapSize && cy < state.mapSize) {
            if (team === 'player') state.fog[cy * state.mapSize + cx] = 2;
            if (canPlaceBuilding(state, team, bKind, cx, cy)) {
              px = cx;
              py = cy;
              break outer;
            }
          }
        }
      }
    }
    const site = cmdPlaceBuilding(state, team, bKind, px, py);
    assert.ok(site, `Expected to place ${bKind} at (${px}, ${py})`);
    producer = site;
  }
  if (!producer.built) {
    state.enemyWaveTimer = 999;
    for (let i = 0; i < 400 && !producer.built; i++) {
      stepGame(state, 0.05);
    }
    assert.equal(producer.built, true, `Expected ${bKind} construction to complete`);
  }

  const beforeIds = new Set(state.units.map((u) => u.id));
  const queued = cmdTrainUnit(state, team, unitKind, producer.id);
  assert.equal(queued, true, `Expected cmdTrainUnit(${team}, ${unitKind}) to succeed`);

  for (let i = 0; i < 300; i++) {
    state.enemyWaveTimer = 999;
    stepGame(state, 0.05);
    const spawned = state.units.find(
      (u) => !beforeIds.has(u.id) && u.team === team && u.kind === unitKind,
    );
    if (spawned) return spawned;
  }
  assert.fail(`Unit ${unitKind} did not spawn in time`);
}

describe('Daily Generator & Share Codes', () => {
  test('deterministic daily generation yields identical spec & tiles for same date and varied puzzles across dates', () => {
    const specA = generateDailySpec('2026-11-21');
    const specB = generateDailySpec('2026-11-21');
    assert.deepEqual(specA, specB);

    const tilesA = buildMapTiles(specA);
    const tilesB = buildMapTiles(specB);
    assert.equal(tilesA.length, MAP_SIZE * MAP_SIZE);
    assert.deepEqual(tilesA, tilesB);

    // PRNG & epoch helpers
    assert.equal(hashString('pocket-empires:v1:2026-11-21'), specA.seed);
    assert.equal(puzzleNumberForDate('2026-08-01'), 1);
    assert.equal(puzzleNumberForDate('2026-08-02'), 2);
    const r1 = createRng(42);
    const r2 = createRng(42);
    assert.deepEqual([r1(), r1(), r1()], [r2(), r2(), r2()]);

    // Varied puzzles across 15 consecutive dates
    const biomes = new Set<string>();
    const modifiers = new Set<string>();
    const seeds = new Set<number>();
    for (let d = 1; d <= 15; d++) {
      const dateKey = `2026-11-${String(d).padStart(2, '0')}`;
      const s = generateDailySpec(dateKey);
      assert.notEqual(s.playerCiv, s.enemyCiv);
      assert.ok(s.puzzleNumber > 0);
      biomes.add(s.biome);
      modifiers.add(s.modifier);
      seeds.add(s.seed);
    }
    assert.equal(seeds.size, 15);
    assert.ok(biomes.size >= 3, 'Expected multiple biomes across 15 days');
    assert.ok(modifiers.size >= 3, 'Expected multiple daily modifiers across 15 days');
  });

  test('encodeSkirmishCode and decodeSkirmishCode handle valid and invalid inputs', () => {
    const spec = generateDailySpec('2026-11-15');
    const code = encodeSkirmishCode(spec);
    assert.match(code, /^PE-[0-5]{4}[0-3]{2}-[0-9A-F]{6}$/);

    const decoded = decodeSkirmishCode(code);
    assert.ok(decoded);
    assert.equal(decoded.biome, spec.biome);
    assert.equal(decoded.playerCiv, spec.playerCiv);
    assert.equal(decoded.enemyCiv, spec.enemyCiv);
    assert.equal(decoded.modifier, spec.modifier);
    assert.equal(decoded.chokepointStyle, spec.chokepointStyle);
    assert.equal(decoded.aiPersona, spec.aiPersona);
    assert.equal(decoded.isCustom, true);
    assert.equal(decoded.seed, (spec.seed >>> 8) >>> 0);

    // Lowercase + surrounding whitespace should decode identically
    const sloppy = decodeSkirmishCode(`   ${code.toLowerCase()} \n`);
    assert.ok(sloppy);
    assert.equal(sloppy.seed, decoded.seed);
    assert.equal(sloppy.biome, decoded.biome);

    // Valid 4-char and 8-char hex seeds
    assert.ok(decodeSkirmishCode('PE-012301-BEEF'));
    assert.ok(decodeSkirmishCode('PE-012301-CAFEBABE'));

    // Invalid codes must return null
    const invalidInputs = [
      '',
      '   ',
      'PE-012301',
      'AOE-012301-ABCDEF',
      'PE-612301-ABCDEF', // biome index 6 out of range 0..5
      'PE-062301-ABCDEF', // playerCiv index 6 out of range 0..5
      'PE-012341-ABCDEF', // chokepoint index 4 out of range 0..3
      'PE-012304-ABCDEF', // persona index 4 out of range 0..3
      'PE-012301-123', // hex seed too short (< 4)
      'PE-012301-123456789', // hex seed too long (> 8)
      'PE-012301-ZZZZZZ', // non-hex characters
    ];
    for (const bad of invalidInputs) {
      assert.equal(decodeSkirmishCode(bad), null, `Expected null for invalid code "${bad}"`);
    }
  });
});

describe('A* Pathfinding', () => {
  test('avoids water, cliffs, and buildings while traversing shallows and respecting ignoreBuildingId', () => {
    const size = 8;
    const tiles = makeFlatGrassTiles(size);

    // Vertical river at x = 4 except a shallows ford at (4, 6)
    for (let y = 0; y < size; y++) {
      tiles[y * size + 4].kind = y === 6 ? 'shallows' : y < 3 ? 'cliff' : 'water';
    }
    assert.equal(isTileWalkable(tiles[6 * size + 4]), true);
    assert.equal(isTileWalkable(tiles[5 * size + 4]), false);
    assert.equal(isTileWalkable(tiles[1 * size + 4]), false);

    // Place a building obstacle at (2, 6) forcing a slight detour on the left bank
    const obstacleBuilding: Building = {
      id: 77,
      team: 'player',
      kind: 'barracks',
      tileX: 2,
      tileY: 6,
      size: 1,
      hp: 320,
      maxHp: 320,
      built: true,
      buildProgress: 1,
      queue: [],
      rallyX: 2.5,
      rallyY: 5.2,
      attackTimer: 0,
    };

    const blocked = buildBlockedGrid(tiles, [obstacleBuilding], size);
    assert.equal(blocked[6 * size + 2], 1);

    const ignoredBlocked = buildBlockedGrid(tiles, [obstacleBuilding], size, 77);
    assert.equal(ignoredBlocked[6 * size + 2], 0);

    const path = findPath(blocked, size, 1.5, 6.5, 6, 1);
    assert.ok(path.length > 0, 'Expected valid path across shallows ford');
    assert.deepEqual(path[path.length - 1], { x: 6.5, y: 1.5 });

    // Must cross through (4.5, 6.5) shallows and never touch blocked tiles
    assert.ok(
      path.some((wp) => wp.x === 4.5 && wp.y === 6.5),
      'Expected path to cross via the shallows tile (4, 6)',
    );
    for (const wp of path) {
      const tx = Math.floor(wp.x);
      const ty = Math.floor(wp.y);
      assert.equal(blocked[ty * size + tx], 0, `Path stepped onto blocked tile (${tx}, ${ty})`);
    }

    // Seal the ford -> unreachable far bank must return []
    tiles[6 * size + 4].kind = 'water';
    const sealed = buildBlockedGrid(tiles, [], size);
    const noPath = findPath(sealed, size, 1.5, 1.5, 6, 6);
    assert.deepEqual(noPath, []);
  });

  test('enforces diagonal corner safety around water/cliff/building corners', () => {
    const size = 8;
    const tiles = makeFlatGrassTiles(size);

    // Block (3, 2) with water while leaving (2, 2), (2, 3), and (3, 3) walkable grass
    tiles[2 * size + 3].kind = 'water';
    const blocked = buildBlockedGrid(tiles, [], size);

    // Moving from (2.5, 2.5) to tile (3, 3) cannot cut diagonally past (3, 2)
    const path = findPath(blocked, size, 2.5, 2.5, 3, 3);
    assert.deepEqual(path, [
      { x: 2.5, y: 3.5 },
      { x: 3.5, y: 3.5 },
    ]);

    // Pinch both orthogonal neighbors (3, 2) and (2, 3) with water -> must route around, never squeeze diagonally
    tiles[3 * size + 2].kind = 'water';
    const pinched = buildBlockedGrid(tiles, [], size);
    const detour = findPath(pinched, size, 2.5, 2.5, 3, 3);
    assert.ok(detour.length >= 4, `Expected multi-step detour around diagonal pinch, got ${detour.length}`);
    assert.notDeepEqual(detour[0], { x: 3.5, y: 3.5 });
  });
});

describe('Economy, Construction & Population', () => {
  test('villager gathering and drop-off increases state.resources.player for wood, food, and gold', () => {
    const state = createInitialState(makeNeutralSpec());
    state.enemyWaveTimer = 999;

    const startWood = state.resources.player.wood;
    const startFood = state.resources.player.food;
    const startGold = state.resources.player.gold;

    // Order the idle starting villager near (8.5, 11.6) onto the safe Gold vein at (7, 11)
    const idleVillager = state.units.find(
      (u) => u.team === 'player' && u.kind === 'villager' && u.order.type === 'idle',
    );
    assert.ok(idleVillager, 'Expected one idle starting villager');
    const orderKind = cmdIssueOrder(state, 'player', [idleVillager.id], 7, 11);
    assert.equal(orderKind, 'gather');

    // Step 16 seconds of economy without spending
    for (let i = 0; i < 320; i++) {
      stepGame(state, 0.05);
    }

    assert.ok(state.resources.player.wood > startWood, 'Expected player wood to increase');
    assert.ok(state.resources.player.food > startFood, 'Expected player food to increase');
    assert.ok(state.resources.player.gold > startGold, 'Expected player gold to increase');
    assert.equal(state.resources.player.wood - startWood, state.stats.woodGathered);
    assert.equal(state.resources.player.food - startFood, state.stats.foodGathered);
    assert.equal(state.resources.player.gold - startGold, state.stats.goldGathered);
  });

  test('cmdPlaceBuilding dispatches villager, completes construction, and increases pop cap for homestead', () => {
    const state = createInitialState(makeNeutralSpec());
    state.enemyWaveTimer = 999;

    const popBefore = getTeamPop(state, 'player');
    assert.equal(popBefore.cap, 10);
    assert.equal(popBefore.current, 4);

    // Reject placement on occupied TC tile (9, 12) or unexplored fog (0, 0)
    assert.equal(cmdPlaceBuilding(state, 'player', 'homestead', 9, 12), null);
    assert.equal(cmdPlaceBuilding(state, 'player', 'homestead', 0, 0), null);

    const woodBefore = state.resources.player.wood;
    const homestead = cmdPlaceBuilding(state, 'player', 'homestead', 8, 11);
    assert.ok(homestead, 'Expected homestead placement at (8, 11) to succeed');
    assert.equal(homestead.built, false);
    assert.equal(state.resources.player.wood, woodBefore - (BUILDINGS.homestead.cost.wood ?? 0));

    // Unbuilt homestead must not increase pop cap yet
    assert.equal(getTeamPop(state, 'player').cap, 10);

    // A villager should have been automatically assigned to build the homestead
    const builder = state.units.find(
      (u) =>
        u.team === 'player' &&
        u.kind === 'villager' &&
        u.order.type === 'build' &&
        u.order.buildingId === homestead.id,
    );
    assert.ok(builder, 'Expected a villager assigned to build the new homestead');

    for (let i = 0; i < 200 && !homestead.built; i++) {
      stepGame(state, 0.05);
    }

    assert.equal(homestead.built, true);
    assert.equal(homestead.hp, homestead.maxHp);
    assert.equal(state.stats.buildingsBuilt, 1);
    assert.equal(getTeamPop(state, 'player').cap, 15);
  });
});

describe('Combat & Monk Wololo Mechanics', () => {
  test('rock-paper-scissors combat bonuses: pikeman deals 3x vs knight and militia deals 2x vs building', () => {
    const state = createInitialState(makeNeutralSpec());
    state.enemyWaveTimer = 999;

    const pikeman = trainUnitViaBuilding(state, 'player', 'pikeman', 11, 10);
    const playerMilitia = trainUnitViaBuilding(state, 'player', 'militia', 11, 10);
    const enemyKnight = trainUnitViaBuilding(state, 'enemy', 'knight', 4, 5);
    const enemyMilitia = trainUnitViaBuilding(state, 'enemy', 'militia', 7, 5);
    const enemyBarracks = state.buildings.find((b) => b.team === 'enemy' && b.kind === 'barracks');
    assert.ok(enemyBarracks);

    // Clear active projectiles and isolate combatants in open meadow out of TC range
    state.projectiles = [];

    // 1a. Pikeman vs Enemy Militia (non-cavalry baseline = 8 dmg)
    pikeman.x = 2.5;
    pikeman.y = 9.5;
    pikeman.attackTimer = 0;
    enemyMilitia.x = 3.2;
    enemyMilitia.y = 9.5;
    enemyMilitia.attackTimer = 99;
    const militiaHpBefore = enemyMilitia.hp;
    assert.equal(cmdIssueOrder(state, 'player', [pikeman.id], 3, 9), 'attack');
    stepGame(state, 0.05);
    const basePikeDmg = militiaHpBefore - enemyMilitia.hp;
    assert.equal(basePikeDmg, UNITS.pikeman.damage); // 8

    // Park enemyMilitia away so it doesn't interfere
    enemyMilitia.x = 1.5;
    enemyMilitia.y = 1.5;
    enemyMilitia.order = { type: 'idle' };

    // 1b. Pikeman vs Enemy Knight (3x vs cavalry = 24 dmg)
    pikeman.x = 2.5;
    pikeman.y = 9.5;
    pikeman.attackTimer = 0;
    enemyKnight.x = 3.2;
    enemyKnight.y = 9.5;
    enemyKnight.attackTimer = 99;
    const knightHpBefore = enemyKnight.hp;
    assert.equal(cmdIssueOrder(state, 'player', [pikeman.id], 3, 9), 'attack');
    stepGame(state, 0.05);
    const bonusPikeDmg = knightHpBefore - enemyKnight.hp;
    assert.equal(bonusPikeDmg, UNITS.pikeman.damage * 3); // 24
    assert.equal(bonusPikeDmg, basePikeDmg * 3);

    // Park pikeman away
    pikeman.x = 11.5;
    pikeman.y = 14.5;
    pikeman.order = { type: 'idle' };

    // 2a. Militia vs Enemy Knight unit (unit baseline = 11 dmg)
    playerMilitia.x = 2.5;
    playerMilitia.y = 9.5;
    playerMilitia.attackTimer = 0;
    enemyKnight.x = 3.2;
    enemyKnight.y = 9.5;
    enemyKnight.attackTimer = 99;
    const knightHpBeforeMilitia = enemyKnight.hp;
    assert.equal(cmdIssueOrder(state, 'player', [playerMilitia.id], 3, 9), 'attack');
    stepGame(state, 0.05);
    const baseMilitiaDmg = knightHpBeforeMilitia - enemyKnight.hp;
    assert.equal(baseMilitiaDmg, UNITS.militia.damage); // 11

    // Park enemyKnight away
    enemyKnight.x = 1.5;
    enemyKnight.y = 2.5;
    enemyKnight.order = { type: 'idle' };

    // 2b. Militia vs Enemy Building (2x siege bonus = 22 dmg)
    enemyBarracks.tileX = 2;
    enemyBarracks.tileY = 8;
    enemyBarracks.hp = enemyBarracks.maxHp;
    playerMilitia.x = 2.5;
    playerMilitia.y = 9.5; // distance 0.5 to building [2..3, 8..9] <= melee range
    playerMilitia.attackTimer = 0;
    const bldHpBefore = enemyBarracks.hp;
    assert.equal(cmdIssueOrder(state, 'player', [playerMilitia.id], 2, 8), 'attack');
    stepGame(state, 0.05);
    const siegeMilitiaDmg = bldHpBefore - enemyBarracks.hp;
    assert.equal(siegeMilitiaDmg, UNITS.militia.damage * 2); // 22
    assert.equal(siegeMilitiaDmg, baseMilitiaDmg * 2);
  });

  test("Monk 'Wololo!' conversion flips enemy Knight to player team and sets cheekyWololo after taunt '30'", () => {
    const state = createInitialState(makeNeutralSpec({ modifier: 'wololo_sabbath' }));
    state.enemyWaveTimer = 999;

    const monk = trainUnitViaBuilding(state, 'player', 'monk', 11, 10);
    const enemyKnight1 = trainUnitViaBuilding(state, 'enemy', 'knight', 4, 5);
    const enemyKnight2 = trainUnitViaBuilding(state, 'enemy', 'knight', 4, 5);

    // Park all other military units far away so nobody kills the Knights mid-chant
    for (const u of state.units) {
      if (u.id !== monk.id && u.id !== enemyKnight1.id && u.id !== enemyKnight2.id && u.kind !== 'villager') {
        u.x = u.team === 'player' ? 14.5 : 1.5;
        u.y = u.team === 'player' ? 14.5 : 1.5;
        u.order = { type: 'idle' };
      }
    }
    enemyKnight2.x = 1.5;
    enemyKnight2.y = 1.5;
    enemyKnight2.order = { type: 'idle' };

    // Place Monk at (3.5, 10.5) and enemyKnight1 at (3.5, 6.3):
    // Distance = 4.2 <= Monk range (5.0), but > Knight idle aggro (3.6) and outside Enemy TC range!
    monk.x = 3.5;
    monk.y = 10.5;
    monk.monkCooldown = 0;
    enemyKnight1.x = 3.5;
    enemyKnight1.y = 6.3;
    enemyKnight1.order = { type: 'idle' };

    const goldBeforeWololo = state.resources.player.gold;
    const convertAction = cmdIssueOrder(state, 'player', [monk.id], 3, 6);
    assert.equal(convertAction, 'convert');

    for (let i = 0; i < 80 && enemyKnight1.team === 'enemy'; i++) {
      state.enemyWaveTimer = 999;
      stepGame(state, 0.05);
    }

    assert.equal(enemyKnight1.team, 'player', 'Expected enemy Knight #1 to flip to player team');
    assert.equal(state.stats.wololoConversions, 1);
    assert.equal(state.stats.cheekyWololo, false, 'cheekyWololo should remain false without taunt 30');
    assert.ok(
      state.resources.player.gold >= goldBeforeWololo + 50,
      'Expected +50 gold relic bonus under wololo_sabbath',
    );

    // Recharge monk faith, sound Taunt '30', and convert enemyKnight2 -> cheekyWololo = true!
    monk.monkCooldown = 0;
    monk.x = 3.5;
    monk.y = 10.5;
    enemyKnight1.x = 14.5;
    enemyKnight1.y = 14.5;
    enemyKnight2.x = 3.5;
    enemyKnight2.y = 6.3;
    enemyKnight2.order = { type: 'idle' };

    cmdTriggerTaunt(state, '30');
    assert.equal(state.stats.tauntsUsed, 1);
    assert.equal(cmdIssueOrder(state, 'player', [monk.id], 3, 6), 'convert');

    for (let i = 0; i < 80 && enemyKnight2.team === 'enemy'; i++) {
      state.enemyWaveTimer = 999;
      stepGame(state, 0.05);
    }

    assert.equal(enemyKnight2.team, 'player', 'Expected enemy Knight #2 to flip to player team');
    assert.equal(state.stats.wololoConversions, 2);
    assert.equal(state.stats.cheekyWololo, true, "Expected cheekyWololo=true when preceded by taunt '30'");
  });
});

describe('Score Summary & Chronicle Formatting', () => {
  test('computeScoreSummary awards crowns, combat/speed bonuses, and strategy badges accurately', () => {
    const state = createInitialState(makeNeutralSpec({ parSec: 140 }));

    // 3-crown fast Heavy Cavalry Charge victory
    state.outcome = 'victory';
    state.timeSec = 118;
    state.stats.countsByUnit.knight = 3;
    state.stats.enemyUnitsSlain = 10;
    state.stats.enemyBuildingsRazed = 3;
    const cavSummary = computeScoreSummary(state);
    assert.equal(cavSummary.victory, true);
    assert.equal(cavSummary.crowns, 3);
    assert.equal(cavSummary.strategyLabel, 'Heavy Cavalry Charge');
    assert.equal(cavSummary.strategyIcon, '🐎');
    assert.ok(cavSummary.score > 2500);

    // 2-crown Wololo Cult victory (parSec < timeSec <= parSec + 65, wololoConversions >= 2)
    state.timeSec = 180;
    state.stats.wololoConversions = 2;
    const wololoSummary = computeScoreSummary(state);
    assert.equal(wololoSummary.crowns, 2);
    assert.equal(wololoSummary.strategyLabel, 'Wololo Cult');
    assert.equal(wololoSummary.strategyIcon, '🧙');

    // 1-crown late victory (> parSec + 65)
    state.timeSec = 230;
    state.stats.wololoConversions = 0;
    state.stats.countsByUnit = { archer: 4 };
    const archerSummary = computeScoreSummary(state);
    assert.equal(archerSummary.crowns, 1);
    assert.equal(archerSummary.strategyLabel, 'Yeoman Longbow Volley');

    // Defeat -> 0 crowns
    state.outcome = 'defeat';
    const defeatSummary = computeScoreSummary(state);
    assert.equal(defeatSummary.victory, false);
    assert.equal(defeatSummary.crowns, 0);
  });

  test('formatChronicleComment renders Daily Siege, Custom Skirmish, Wololo notes, and Defeat', () => {
    const state = createInitialState(
      makeNeutralSpec({ puzzleNumber: 113, mapName: 'Gilded Basin of Antioch', parSec: 140 }),
    );
    state.outcome = 'victory';
    state.timeSec = 95; // 1:35 -> Feudal Blitz + 3 crowns
    state.stats.wololoConversions = 1;

    const dailyComment = formatChronicleComment(state, 5);
    assert.match(dailyComment, /Daily Siege #113 \(Gilded Basin of Antioch\)/);
    assert.match(dailyComment, /👑👑👑/);
    assert.match(dailyComment, /1:35/);
    assert.match(dailyComment, /Streak 5/);
    assert.match(dailyComment, /Feudal Blitz/);
    assert.match(dailyComment, /1 Wololo'd/);

    // Custom skirmish + defeat formatting
    state.spec.isCustom = true;
    state.outcome = 'defeat';
    const customDefeat = formatChronicleComment(state, 1);
    assert.match(customDefeat, /Custom Skirmish "Gilded Basin of Antioch"/);
    assert.match(customDefeat, /💀 Fallen Keep/);
  });
});

describe('AoE Pond Fish, Wild Horses, Farms, Walls & Clash Base Raids', () => {
  test('pond fish shore harvesting yields food and turns depleted pond into water', () => {
    const state = createInitialState(makeNeutralSpec());
    const fishTile = state.tiles.find((t: MapTile) => t.kind === 'fish' && t.x + t.y > 16);
    assert.ok(fishTile, 'Expected symmetric player-side pond fish tile');
    fishTile.amount = 10;

    const villager = state.units.find((u) => u.team === 'player' && u.kind === 'villager')!;
    villager.x = fishTile.x + 0.5;
    villager.y = Math.max(0.5, fishTile.y - 0.6);
    const order = cmdIssueOrder(state, 'player', [villager.id], fishTile.x, fishTile.y);
    assert.equal(order, 'gather');

    const foodBefore = state.resources.player.food;
    for (let i = 0; i < 200; i++) {
      state.enemyWaveTimer = 999;
      stepGame(state, 0.05);
    }
    assert.ok(state.resources.player.food > foodBefore, 'Expected shore fishing to increase player food');
    assert.equal(fishTile.kind, 'water', 'Depleted fish pond should become water, not grass');
  });

  test('wild horses tame on unit proximity (+35 food) and boost cavalry speed', () => {
    const state = createInitialState(makeNeutralSpec());
    assert.ok((state.horses?.length ?? 0) >= 4, 'Expected symmetric wild horses on initial map');
    const wild = state.horses!.find((h) => h.team === 'neutral')!;
    const scout = state.units.find((u) => u.team === 'player' && u.kind === 'scout')!;
    const baseSpeed = getEffectiveUnitStats(state.spec, 'player', 'scout', 0).speed;

    const foodBefore = state.resources.player.food;
    scout.x = wild.x + 0.3;
    scout.y = wild.y + 0.3;
    stepGame(state, 0.05);

    assert.equal(wild.team, 'player');
    assert.equal(countTamedHorses(state, 'player'), 1);
    assert.equal(state.resources.player.food, foodBefore + 35);
    const boostedSpeed = getEffectiveUnitStats(state.spec, 'player', 'scout', 1).speed;
    assert.ok(boostedSpeed > baseSpeed, 'Expected tamed horse to boost Scout Cavalry speed');
  });

  test('farms remain walkable while stone walls block movement, and base blueprints round-trip into raids', () => {
    const builder = createBaseBuilderState(null, 'LadyAethelflaed');
    assert.equal(builder.mode, 'base_builder');
    assert.equal(builder.buildings.filter((b) => b.team === 'enemy').length, 0);

    const farm = cmdPlaceBuilding(builder, 'player', 'farm', 11, 12);
    const wall = cmdPlaceBuilding(builder, 'player', 'stone_wall', 8, 10);
    assert.ok(farm, 'Expected farm placement to succeed');
    assert.ok(wall, 'Expected stone_wall placement to succeed');
    farm!.built = true;
    wall!.built = true;

    const blocked = buildBlockedGrid(builder.tiles, builder.buildings, builder.mapSize);
    assert.equal(blocked[12 * builder.mapSize + 11], 0, 'Wheat farms must remain walkable');
    assert.equal(blocked[10 * builder.mapSize + 8], 1, 'Stone walls must block enemy pathing');

    const friendlyBlocked = buildBlockedGrid(
      builder.tiles,
      builder.buildings,
      builder.mapSize,
      undefined,
      'player',
    );
    const enemyBlocked = buildBlockedGrid(
      builder.tiles,
      builder.buildings,
      builder.mapSize,
      undefined,
      'enemy',
    );
    assert.equal(
      friendlyBlocked[10 * builder.mapSize + 8],
      0,
      'Friendly stone walls act as passable portcullis gates for same-team units',
    );
    assert.equal(
      enemyBlocked[10 * builder.mapSize + 8],
      1,
      'Stone walls block opposing-team invaders',
    );

    const blueprint = exportBaseBlueprint(builder, 'LadyAethelflaed', 'Iron Pond Keep');
    assert.equal(blueprint.owner, 'LadyAethelflaed');
    assert.ok(blueprint.buildings.some((b) => b.kind === 'stone_wall'));
    assert.ok(blueprint.buildings.some((b) => b.kind === 'farm'));

    const raid = createPlayerRaidState(blueprint, 'vikings');
    assert.equal(raid.mode, 'raid');
    assert.equal(raid.raidTargetOwner, 'LadyAethelflaed');
    assert.ok(
      raid.buildings.some((b) => b.team === 'enemy' && b.kind === 'stone_wall'),
      'Expected defender walls spawned on raid battlefield',
    );
    assert.ok(
      raid.buildings.some((b) => b.team === 'enemy' && b.kind === 'town_center'),
      'Expected defender Town Center spawned on raid battlefield',
    );
  });

  test('fluffy sheep herd on proximity (+45 food) and wild boars yield +120 food when hunted', () => {
    const state = createInitialState(makeNeutralSpec());
    state.enemyWaveTimer = 999;

    const sheep = state.horses?.find((h) => h.kind === 'sheep' && h.team === 'neutral');
    const boar = state.horses?.find((h) => h.kind === 'boar' && h.team === 'neutral');
    assert.ok(sheep, 'Expected symmetric neutral fluffy sheep on initial map');
    assert.ok(boar, 'Expected symmetric neutral wild boar on initial map');

    const scout = state.units.find((u) => u.team === 'player' && u.kind === 'scout')!;
    const foodBeforeSheep = state.resources.player.food;
    scout.x = sheep.x + 0.25;
    scout.y = sheep.y + 0.25;
    stepGame(state, 0.05);
    assert.equal(sheep.team, 'player', 'Expected sheep to join player flock');
    assert.equal(state.resources.player.food, foodBeforeSheep + 45);
    assert.equal(state.stats.sheepHerded, 1);

    const militia = trainUnitViaBuilding(state, 'player', 'militia', 11, 10);
    for (const u of state.units) {
      if (u.kind === 'villager') u.order = { type: 'idle' };
    }
    for (const h of state.horses ?? []) {
      if (h.id !== boar.id && h.team === 'neutral') {
        h.x = 14.5;
        h.y = 14.5;
        h.targetX = 14.5;
        h.targetY = 14.5;
      }
    }
    const foodBeforeBoar = state.resources.player.food;
    militia.x = boar.x + 0.3;
    militia.y = boar.y + 0.3;
    militia.order = { type: 'idle' };
    scout.x = boar.x - 0.3;
    scout.y = boar.y - 0.3;
    scout.order = { type: 'idle' };

    for (let i = 0; i < 60 && state.horses?.some((h) => h.id === boar.id); i++) {
      state.enemyWaveTimer = 999;
      stepGame(state, 0.05);
    }

    assert.equal(
      state.horses?.some((h) => h.id === boar.id),
      false,
      'Expected hunted wild boar to be cleared once HP reaches 0',
    );
    assert.equal(state.resources.player.food, foodBeforeBoar + 120);
    assert.equal(state.stats.boarsHunted, 1);
  });

  test('Castle Age progression buffs TC & units (+15%) and unlocks Counterweight Trebuchet (90 siege boulder damage)', () => {
    const state = createInitialState(makeNeutralSpec());
    state.enemyWaveTimer = 999;

    const tower = cmdPlaceBuilding(state, 'player', 'watchtower', 11, 10);
    assert.ok(tower, 'Expected watchtower placement to succeed');
    tower.built = true;
    tower.hp = tower.maxHp;

    state.resources.player = { wood: 300, food: 300, gold: 300 };
    assert.equal(
      cmdTrainUnit(state, 'player', 'trebuchet', tower.id),
      false,
      'Trebuchet must remain locked in Feudal Age (Age 1)',
    );

    const playerTc = state.buildings.find((b) => b.team === 'player' && b.kind === 'town_center')!;
    const tcMaxBefore = playerTc.maxHp;
    const militiaAge1 = getEffectiveUnitStats(state.spec, 'player', 'militia', 0, 1);

    const advanced = cmdAdvanceAge(state, 'player');
    assert.equal(advanced, true, 'Expected cmdAdvanceAge to succeed with sufficient Food & Gold');
    assert.equal(state.ages?.player, 2);
    assert.equal(state.resources.player.food, 300 - CASTLE_AGE_COST.food);
    assert.equal(state.resources.player.gold, 300 - CASTLE_AGE_COST.gold);
    assert.equal(playerTc.maxHp, tcMaxBefore + 250);
    assert.equal(cmdAdvanceAge(state, 'player'), false, 'Cannot advance past Castle Age II');

    const militiaAge2 = getEffectiveUnitStats(state.spec, 'player', 'militia', 0, 2);
    assert.equal(militiaAge2.maxHp, Math.round(militiaAge1.maxHp * 1.15));
    assert.equal(militiaAge2.damage, Math.round(militiaAge1.damage * 1.15));

    const trebuchet = trainUnitViaBuilding(state, 'player', 'trebuchet', 11, 10);
    assert.equal(trebuchet.kind, 'trebuchet');

    for (const u of state.units) {
      if (u.id !== trebuchet.id) {
        u.order = { type: 'idle' };
        if (u.kind !== 'villager') {
          u.x = u.team === 'player' ? 14.5 : 1.5;
          u.y = u.team === 'player' ? 14.5 : 1.5;
        }
      }
    }
    state.projectiles = [];

    const enemyWall: Building = {
      id: state.nextId++,
      team: 'enemy',
      kind: 'stone_wall',
      tileX: 5,
      tileY: 5,
      size: 1,
      hp: BUILDINGS.stone_wall.maxHp,
      maxHp: BUILDINGS.stone_wall.maxHp,
      built: true,
      buildProgress: 1,
      queue: [],
      rallyX: 5.5,
      rallyY: 6.2,
      attackTimer: 0,
    };
    state.buildings.push(enemyWall);

    trebuchet.x = 5.5;
    trebuchet.y = 11.5;
    trebuchet.attackTimer = 0;
    assert.equal(cmdIssueOrder(state, 'player', [trebuchet.id], 5, 5), 'attack');

    stepGame(state, 0.05);
    const boulder = state.projectiles.find((p) => p.kind === 'boulder');
    assert.ok(boulder, 'Expected trebuchet to launch a boulder projectile');
    assert.equal(boulder.damage, 90, 'Expected 90 siege damage vs building');

    const wallHpBefore = enemyWall.hp;
    for (let i = 0; i < 60 && state.projectiles.some((p) => p.id === boulder.id); i++) {
      state.enemyWaveTimer = 999;
      stepGame(state, 0.05);
    }
    assert.equal(wallHpBefore - enemyWall.hp, 90);
  });

  test('cmdDemolishBuilding refunds 75% cost while protecting Town Center, and computeRaidDestruction tracks stars', () => {
    const builder = createBaseBuilderState(null, 'MasterBuilder');
    const tc = builder.buildings.find((b) => b.kind === 'town_center')!;
    assert.equal(
      cmdDemolishBuilding(builder, 'player', tc.tileX, tc.tileY),
      false,
      'Must never demolish own Town Center',
    );

    const towerCost = getEffectiveBuildingCost(builder.spec, 'player', 'watchtower');
    const placed = cmdPlaceBuilding(builder, 'player', 'watchtower', 8, 10);
    assert.ok(placed);
    const woodAfterPlace = builder.resources.player.wood;
    const goldAfterPlace = builder.resources.player.gold;

    assert.equal(cmdDemolishBuilding(builder, 'player', 8, 10), true);
    assert.equal(builder.resources.player.wood, woodAfterPlace + Math.round(towerCost.wood * 0.75));
    assert.equal(builder.resources.player.gold, goldAfterPlace + Math.round(towerCost.gold * 0.75));
    assert.equal(
      builder.buildings.some((b) => b.id === placed.id),
      false,
      'Demolished building must be removed from state.buildings',
    );

    const bp = exportBaseBlueprint(builder, 'DefenderX', 'Granite Citadel');
    bp.buildings.push(
      { kind: 'watchtower', tileX: 8, tileY: 10 },
      { kind: 'barracks', tileX: 11, tileY: 11 },
      { kind: 'stone_wall', tileX: 9, tileY: 10 },
    );
    const raid = createPlayerRaidState(bp, 'franks');
    assert.deepEqual(computeRaidDestruction(raid), { destructionPct: 0, raidStars: 0 });

    const nonTc = raid.buildings.filter((b) => b.team === 'enemy' && b.kind !== 'town_center');
    for (const b of nonTc) b.hp = 0;
    raid.buildings = raid.buildings.filter((b) => b.hp > 0);
    raid.stats.enemyBuildingsRazed = nonTc.length;

    const mid = computeRaidDestruction(raid);
    assert.ok(mid.destructionPct >= 50 && mid.destructionPct < 100);
    assert.equal(mid.raidStars, 1);

    raid.buildings = raid.buildings.filter((b) => b.team !== 'enemy');
    raid.stats.enemyBuildingsRazed += 1;
    raid.outcome = 'victory';
    raid.timeSec = 95;
    assert.deepEqual(computeRaidDestruction(raid), { destructionPct: 100, raidStars: 3 });
  });
});

describe('Sacred Relics, Rally Points, Queue Refund, Town Bell, Bounties & Career', () => {
  test('Sacred Relics spawn symmetrically, pick up, drop on death, enshrine, and credit both gold and goldGathered', () => {
    const state = createInitialState(makeNeutralSpec());
    state.enemyWaveTimer = 999;

    assert.equal(state.relics?.length, 2, 'Expected 2 symmetric Sacred Relics');
    const [r0, r1] = state.relics!;
    assert.equal(r0.owner, 'neutral');
    assert.ok(Math.abs(r0.x + r1.x - MAP_SIZE) < 1e-6);
    assert.ok(Math.abs(r0.y + r1.y - MAP_SIZE) < 1e-6);

    // Park villagers idle so goldGathered strictly reflects Relic passive income
    for (const u of state.units) {
      if (u.kind === 'villager') u.order = { type: 'idle' };
    }

    const scout = state.units.find((u) => u.team === 'player' && u.kind === 'scout')!;
    scout.x = r0.x + 0.2;
    scout.y = r0.y + 0.2;
    scout.order = { type: 'idle' };
    stepGame(state, 0.05);
    assert.equal(r0.carrierUnitId, scout.id, 'Expected scout to claim neutral Sacred Relic');

    // Dropping carrier on death restores neutral uncarried Relic
    state.units = state.units.filter((u) => u.id !== scout.id);
    stepGame(state, 0.05);
    assert.equal(r0.carrierUnitId, null);
    assert.equal(r0.owner, 'neutral');

    // Train a Knight, pick up Relic, bring near Player Town Center -> enshrines & ticks +Gold
    const knight = trainUnitViaBuilding(state, 'player', 'knight', 11, 10);
    knight.x = r0.x + 0.1;
    knight.y = r0.y + 0.1;
    knight.order = { type: 'idle' };
    stepGame(state, 0.05);
    assert.equal(r0.carrierUnitId, knight.id);

    const tc = state.buildings.find((b) => b.team === 'player' && b.kind === 'town_center')!;
    knight.x = tc.tileX + 0.5;
    knight.y = tc.tileY - 0.6;
    stepGame(state, 0.05);
    assert.equal(r0.owner, 'player');
    assert.equal(r0.carrierUnitId, null);
    assert.equal(state.stats.relicsCaptured, 1);

    const goldBeforeTick = state.resources.player.gold;
    const gatheredBeforeTick = state.stats.goldGathered;
    for (let i = 0; i < 35; i++) {
      state.enemyWaveTimer = 999;
      stepGame(state, 0.05);
    }
    const goldGain = state.resources.player.gold - goldBeforeTick;
    const gatheredGain = state.stats.goldGathered - gatheredBeforeTick;
    assert.ok(goldGain >= 3, `Expected enshrined Relic to yield >= 3 Gold, got ${goldGain}`);
    assert.equal(goldGain, gatheredGain, 'Relic passive gold must increment both treasury and goldGathered');
  });

  test('cmdSetRallyPoint auto-dispatches units, cmdCancelQueueItem refunds 100%, and cmdRingTownBell shelters/retasks villagers', () => {
    const state = createInitialState(makeNeutralSpec());
    state.enemyWaveTimer = 999;

    const barracks = cmdPlaceBuilding(state, 'player', 'barracks', 11, 10)!;
    assert.ok(barracks);
    barracks.built = true;
    barracks.hp = barracks.maxHp;

    // 100% queue refund check
    state.resources.player = { wood: 300, food: 300, gold: 300 };
    const militiaCost = getEffectiveUnitCost(state.spec, 'player', 'militia');
    assert.equal(cmdTrainUnit(state, 'player', 'militia', barracks.id), true);
    assert.equal(barracks.queue.length, 1);
    assert.equal(cmdCancelQueueItem(state, 'player', barracks.id, 0), true);
    assert.equal(barracks.queue.length, 0);
    assert.equal(state.resources.player.food, 300);
    assert.equal(state.resources.player.wood, 300);
    assert.equal(state.resources.player.gold, 300);
    assert.equal(militiaCost.food > 0, true);

    // Custom rally point auto-dispatches spawned military unit
    assert.equal(cmdSetRallyPoint(state, 'player', barracks.id, 8, 8), true);
    assert.equal(barracks.rallyX, 8.5);
    assert.equal(barracks.rallyY, 8.5);
    assert.equal(cmdTrainUnit(state, 'player', 'militia', barracks.id), true);
    const beforeIds = new Set(state.units.map((u) => u.id));
    for (let i = 0; i < 160; i++) {
      state.enemyWaveTimer = 999;
      stepGame(state, 0.05);
      const spawned = state.units.find((u) => !beforeIds.has(u.id) && u.kind === 'militia');
      if (spawned) {
        assert.equal(spawned.order.type, 'move');
        if (spawned.order.type === 'move') {
          assert.equal(spawned.order.tx, 8.5);
          assert.equal(spawned.order.ty, 8.5);
          assert.equal(spawned.order.attackMove, true);
        }
        break;
      }
    }

    // Town Bell shelters villagers and All Clear re-tasks them
    assert.equal(cmdRingTownBell(state, 'player'), true);
    assert.ok((state.townBellSec ?? 0) > 0);
    assert.equal(state.stats.townBellsRung, 1);
    assert.equal(cmdRingTownBell(state, 'player'), true);
    assert.equal(state.townBellSec, 0);
  });

  test('difficulty score multipliers, Daily Bounties, Career XP ranks, and Rival Challenge math work deterministically', () => {
    const stdState = createInitialState(makeNeutralSpec({ difficulty: 'standard' }));
    stdState.outcome = 'victory';
    stdState.timeSec = 120;
    const stdSummary = computeScoreSummary(stdState);

    const vetState = createInitialState(makeNeutralSpec({ difficulty: 'veteran' }));
    vetState.outcome = 'victory';
    vetState.timeSec = 120;
    const vetSummary = computeScoreSummary(vetState);

    const impState = createInitialState(makeNeutralSpec({ difficulty: 'imperial' }));
    impState.outcome = 'victory';
    impState.timeSec = 120;
    const impSummary = computeScoreSummary(impState);

    assert.equal(vetSummary.score, Math.round(stdSummary.score * 1.2));
    assert.equal(impSummary.score, Math.round(stdSummary.score * 1.35));

    // Daily Bounties
    const spec = generateDailySpec('2026-11-24');
    const bountiesA = generateDailyBounties(spec);
    const bountiesB = generateDailyBounties(spec);
    assert.deepEqual(bountiesA, bountiesB);
    assert.equal(bountiesA.length, 3);

    const evalState = createInitialState(spec);
    evalState.stats.goldGathered = 300;
    evalState.stats.foodGathered = 300;
    evalState.stats.buildingsBuilt = 5;
    evalState.stats.sheepHerded = 2;
    evalState.stats.horsesTamed = 1;
    evalState.stats.wololoConversions = 2;
    evalState.stats.relicsCaptured = 2;
    evalState.ages = { player: 2, enemy: 1 };
    evalState.stats.enemyBuildingsRazed = 3;
    evalState.stats.enemyUnitsSlain = 12;
    evalState.stats.unitsLost = 1;
    evalState.timeSec = spec.parSec - 10;
    evalState.outcome = 'victory';

    const evaluated = evaluateDailyBounties(evalState, bountiesA);
    assert.equal(evaluated.every((b) => b.completed), true);

    // Career progression & 7-day ledger
    let profile = createEmptyCareerProfile();
    assert.equal(getCareerRankInfo(0).title, IMPERIAL_RANKS[0].title);
    const recorded = recordCareerMatch(
      profile,
      evalState,
      evaluated.map((b) => b.id),
      impSummary.score + 600,
    );
    profile = recorded.nextProfile;
    assert.ok(recorded.xpGained >= 300);
    assert.equal(profile.totalWins, 1);
    assert.equal(profile.totalCrowns, 3);
    assert.equal(buildRecentWeekLedger('2026-11-24', profile).length, 7);

    // Leaderboard standings & Rival Challenge
    const standings = buildLiveDailyStandings(spec, [], {
      username: 'You',
      score: 2400,
      timeSec: 120,
      crowns: 3,
      strategy: 'Heavy Cavalry Charge',
      wololos: 1,
    });
    assert.equal(standings[0].username, 'Gold Sovereign');
    assert.equal(standings[1].username, 'You');
    const rival = computeRivalChallenge(standings, 2400, 120, spec.parSec);
    assert.equal(rival.playerRank, 2);
    assert.match(rival.headline, /480 pts behind #1 Gold Sovereign/);
    assert.match(formatUtcResetCountdown(Date.UTC(2026, 10, 24, 12, 0, 0)), /Next Siege in 12h 00m/);

    // When serverRows already include player at rank 1, passing playerServerRank=1 merges without duplicating
    const serverMerged = buildLiveDailyStandings(
      spec,
      [
        {
          username: 'Commander',
          score: 4219,
          timeSec: 112,
          crowns: 3,
          strategy: 'Wololo Cult',
          wololos: 2,
        },
        {
          username: 'TheViper_AoE',
          score: 3640,
          timeSec: 114,
          crowns: 3,
          strategy: 'Heavy Cavalry Charge',
          wololos: 1,
        },
      ],
      {
        username: 'You',
        score: 4219,
        timeSec: 112,
        crowns: 3,
        strategy: 'Wololo Cult',
        wololos: 2,
      },
      1,
    );
    assert.equal(serverMerged[0].username, 'Commander');
    assert.equal(serverMerged[0].isPlayer, true);
    assert.equal(serverMerged.filter((r) => r.isPlayer).length, 1);
    const serverRival = computeRivalChallenge(serverMerged, 4219, 112, spec.parSec);
    assert.equal(serverRival.playerRank, 1);
    assert.match(serverRival.headline, /Reigning #1 Sovereign Today/);
  });
});

describe('Phase 1 Fairness, Fog of War, Pop Cap & Archive Progression', () => {
  test('Fog of War blocks blind radar targeting, drops hidden unit lock, and guards terminal commands', () => {
    const state = createInitialState(
      makeNeutralSpec({
        playerCiv: 'teutons',
        modifier: 'fletchers_wind',
        chokepointStyle: 'canyon_pass',
      }),
    );

    assert.equal(
      getEffectiveBuildingRange(state.spec, 'player', 'watchtower'),
      BUILDINGS.watchtower.attackRange + 1.5 + 1.0,
    );

    const playerScout = state.units.find((u) => u.team === 'player' && u.kind === 'scout')!;
    const enemyScout = state.units.find((u) => u.team === 'enemy' && u.kind === 'scout')!;
    const enemyTc = state.buildings.find((b) => b.team === 'enemy' && b.kind === 'town_center')!;

    // Enemy scout at northern base (6.5, 5.2) is in black shroud (fog === 0, outside player LoS)
    enemyScout.x = 6.5;
    enemyScout.y = 2.5;
    state.fog[2 * state.mapSize + 6] = 0;
    const blindUnitClick = cmdIssueOrder(state, 'player', [playerScout.id], 6, 2);
    assert.equal(blindUnitClick, 'move', 'Clicking shrouded enemy unit must not radar-lock');

    const blindBuildingClick = cmdIssueOrder(
      state,
      'player',
      [playerScout.id],
      enemyTc.tileX,
      enemyTc.tileY,
    );
    assert.equal(blindBuildingClick, 'move', 'Clicking unexplored enemy Keep must not radar-lock');

    // Bring enemy scout into player scout vision -> attack locks; move enemy into grey fog -> lock drops
    enemyScout.x = playerScout.x;
    enemyScout.y = playerScout.y - 2.0;
    assert.equal(
      cmdIssueOrder(
        state,
        'player',
        [playerScout.id],
        Math.floor(enemyScout.x),
        Math.floor(enemyScout.y),
      ),
      'attack',
    );
    assert.equal(playerScout.order.type, 'attack_unit');

    enemyScout.x = 2.5;
    enemyScout.y = 2.5;
    state.fog[2 * state.mapSize + 2] = 1;
    stepGame(state, 0.05);
    assert.equal(playerScout.order.type, 'idle', 'Expected unit to drop lock when target enters fog');

    // Terminal state guards on cmdAttackEnemyKeep and cmdTriggerTaunt
    state.outcome = 'victory';
    const tauntsBefore = state.stats.tauntsUsed;
    assert.equal(cmdAttackEnemyKeep(state, 'player'), 0);
    cmdTriggerTaunt(state, '30');
    assert.equal(state.stats.tauntsUsed, tauntsBefore);
  });

  test('Monk Wololo credits goldGathered under wololo_sabbath and respects POP_HARD_CAP', () => {
    const state = createInitialState(makeNeutralSpec({ modifier: 'wololo_sabbath' }));
    state.enemyWaveTimer = 999;

    const monk: typeof state.units[number] = {
      id: state.nextId++,
      team: 'player',
      kind: 'monk',
      x: 4.5,
      y: 10.5,
      hp: 48,
      maxHp: 48,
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
      facing: 1,
      animPhase: 0,
    };
    const targetA: typeof state.units[number] = {
      ...monk,
      id: state.nextId++,
      team: 'enemy',
      kind: 'knight',
      x: 4.5,
      y: 7.5,
      hp: 138,
      maxHp: 138,
      attackTimer: 99,
    };
    state.units.push(monk, targetA);

    const goldGatheredBefore = state.stats.goldGathered;
    assert.equal(cmdIssueOrder(state, 'player', [monk.id], 4, 7), 'convert');
    for (let i = 0; i < 80 && targetA.team === 'enemy'; i++) {
      state.enemyWaveTimer = 999;
      stepGame(state, 0.05);
    }
    assert.equal(targetA.team, 'player');
    assert.equal(state.stats.goldGathered, goldGatheredBefore + 50);

    // Fill player population to POP_HARD_CAP (22) and verify Monk refuses to exceed cap
    while (getTeamPop(state, 'player').current < POP_HARD_CAP) {
      state.units.push({
        ...monk,
        id: state.nextId++,
        team: 'player',
        kind: 'militia',
        x: 10.5,
        y: 13.5,
        hp: 85,
        maxHp: 85,
      });
    }
    assert.equal(getTeamPop(state, 'player').current, POP_HARD_CAP);

    monk.monkCooldown = 0;
    const targetB: typeof state.units[number] = {
      ...targetA,
      id: state.nextId++,
      team: 'enemy',
      x: 4.5,
      y: 7.5,
    };
    state.units.push(targetB);
    assert.equal(cmdIssueOrder(state, 'player', [monk.id], 4, 7), 'convert');
    for (let i = 0; i < 80; i++) {
      state.enemyWaveTimer = 999;
      stepGame(state, 0.05);
    }
    assert.equal(targetB.team, 'enemy', 'Conversion must cancel at POP_HARD_CAP');
    assert.equal(getTeamPop(state, 'player').current, POP_HARD_CAP);
  });

  test('Archive Daily saves Crowns to career.days[dateKey] and formatChronicleComment includes bounty bonus', () => {
    const archiveSpec = makeNeutralSpec({
      dateKey: '2026-11-18',
      puzzleNumber: 107,
      mapName: 'Ford of Acre',
      parSec: 150,
      isArchiveDaily: true,
      isCustom: false,
    });
    const state = createInitialState(archiveSpec);
    state.outcome = 'victory';
    state.timeSec = 120;

    const baseSummary = computeScoreSummary(state);
    const totalWithBounties = baseSummary.score + 450;
    const { nextProfile } = recordCareerMatch(
      createEmptyCareerProfile(),
      state,
      ['b1', 'b2'],
      totalWithBounties,
    );
    assert.equal(nextProfile.days['2026-11-18']?.crowns, 3);
    assert.equal(nextProfile.days['2026-11-18']?.bestScore, totalWithBounties);
    assert.equal(nextProfile.totalCrowns, 3);

    const comment = formatChronicleComment(state, 4, 450);
    assert.match(comment, /Archive Siege #107 \(Ford of Acre\)/);
    assert.ok(
      comment.includes(totalWithBounties.toLocaleString()),
      `Expected comment to include total score ${totalWithBounties.toLocaleString()}, got:\n${comment}`,
    );
  });
});

describe('Phase 2 & Phase 3 Pocket Ritual, Procedural Coherence, Save Migration & AoE Mechanics', () => {
  test('200-seed procedural sweep guarantees determinism, thematic Civ/Biome pairings, and 3-min par window', () => {
    const allowedPersonas: Record<string, string[]> = {
      britons: ['longbow_earl'],
      franks: ['knight_baron'],
      byzantines: ['monk_abbot', 'longbow_earl'],
      vikings: ['viking_jarl'],
      teutons: ['knight_baron', 'monk_abbot'],
      mongols: ['knight_baron', 'longbow_earl'],
    };

    const seeds = new Set<number>();
    for (let i = 0; i < 200; i++) {
      const dateKey = shiftUtcDateKey('2026-06-01', i);
      const spec1 = generateDailySpec(dateKey);
      const spec2 = generateDailySpec(dateKey);
      assert.deepEqual(spec1, spec2);
      seeds.add(spec1.seed);

      assert.ok(
        allowedPersonas[spec1.enemyCiv].includes(spec1.aiPersona),
        `${dateKey}: incoherent enemyCiv=${spec1.enemyCiv} vs aiPersona=${spec1.aiPersona}`,
      );
      assert.notEqual(
        `${spec1.biome}:${spec1.chokepointStyle}`,
        'black_forest:open_steppe',
        `${dateKey}: Black Forest must never roll open_steppe`,
      );
      assert.notEqual(
        `${spec1.biome}:${spec1.chokepointStyle}`,
        'oasis:canyon_pass',
        `${dateKey}: Mirage Oasis must never roll canyon_pass`,
      );
      assert.ok(spec1.parSec >= 165 && spec1.parSec <= 190);
    }
    assert.ok(seeds.size >= 198, `Expected distinct daily seeds across 200 days, got ${seeds.size}`);
  });

  test('v1 career save migrates to v2 Royal Treasury and match plunder persists into My Base', () => {
    // Legacy v1 save missing schemaVersion & treasury
    const legacyV1Raw = {
      xp: 420,
      totalWins: 2,
      totalCrowns: 5,
      totalWololos: 3,
      totalRelics: 1,
      days: {},
    };
    const migrated = sanitizeCareerProfile(legacyV1Raw);
    assert.equal(migrated.schemaVersion, CAREER_SCHEMA_VERSION);
    assert.deepEqual(migrated.treasury, DEFAULT_STARTER_TREASURY);

    const state = createInitialState(makeNeutralSpec({ parSec: 180, isCustom: false }));
    state.outcome = 'victory';
    state.timeSec = 155;
    const summary = computeScoreSummary(state);
    const { nextProfile, plunderGained } = recordCareerMatch(migrated, state, [], summary.score);
    assert.ok(plunderGained.wood > 0 && plunderGained.food > 0 && plunderGained.gold > 0);
    assert.equal(nextProfile.treasury.gold, DEFAULT_STARTER_TREASURY.gold + plunderGained.gold);

    const roundTripped = sanitizeCareerProfile(JSON.parse(JSON.stringify(nextProfile)));
    assert.deepEqual(roundTripped.treasury, nextProfile.treasury);

    const myBaseState = createBaseBuilderState(null, 'Commander', roundTripped.treasury);
    assert.deepEqual(myBaseState.resources.player, roundTripped.treasury);
  });

  test('clickable Wild Boar lures & counter-charges under Keep bolts; outer Sheep trot home & can be stolen', () => {
    const state = createInitialState(makeNeutralSpec());
    state.enemyWaveTimer = 999;

    // 1. Clickable Wild Boar lure with a Villager hunting bow
    const boar = state.horses!.find((h) => h.kind === 'boar')!;
    const hunter = state.units.find((u) => u.team === 'player' && u.kind === 'villager')!;
    for (const u of state.units) {
      if (u.id !== hunter.id) {
        u.order = { type: 'idle' };
        if (u.kind !== 'villager') {
          u.x = u.team === 'player' ? 14.5 : 1.5;
          u.y = u.team === 'player' ? 14.5 : 1.5;
        }
      }
    }
    hunter.x = boar.x + 1.8;
    hunter.y = boar.y + 0.5;
    hunter.attackTimer = 0;

    const huntOrder = cmdIssueOrder(
      state,
      'player',
      [hunter.id],
      Math.floor(boar.x),
      Math.floor(boar.y),
    );
    assert.equal(huntOrder, 'attack');
    assert.equal(hunter.order.type, 'hunt_boar');

    stepGame(state, 0.05);
    assert.equal(boar.aggroUnitId, hunter.id, 'Expected Boar to aggro onto hunting villager');

    // Run hunter back toward Player Town Center — Boar gives chase and TC bolts help fell it!
    const playerTc = state.buildings.find((b) => b.team === 'player' && b.kind === 'town_center')!;
    const boarStartDistToTc = Math.hypot(boar.x - (playerTc.tileX + 1), boar.y - (playerTc.tileY + 1));
    cmdIssueOrder(state, 'player', [hunter.id], playerTc.tileX + 1, playerTc.tileY + 2);
    for (let i = 0; i < 40; i++) {
      state.enemyWaveTimer = 999;
      stepGame(state, 0.05);
    }
    const boarAfterDistToTc = Math.hypot(boar.x - (playerTc.tileX + 1), boar.y - (playerTc.tileY + 1));
    assert.ok(boarAfterDistToTc < boarStartDistToTc, 'Expected charging Boar to chase hunter toward Keep');

    // 2. Outer-pasture Sheep claims without instant food teleport, can be stolen if unguarded, and banks at Keep
    const outerSheep = state.horses!.find(
      (h) => h.kind === 'sheep' && h.team === 'neutral' && h.x > 12,
    );
    assert.ok(outerSheep, 'Expected contested outer-pasture sheep');
    const scout = state.units.find((u) => u.team === 'player' && u.kind === 'scout')!;
    const foodBeforeOuter = state.resources.player.food;
    scout.x = outerSheep.x + 0.2;
    scout.y = outerSheep.y + 0.2;
    stepGame(state, 0.05);
    assert.equal(outerSheep.team, 'player');
    assert.equal(outerSheep.foodBanked, false, 'Outer sheep must trot home before banking Food');
    assert.equal(state.resources.player.food, foodBeforeOuter);

    // Move player scout away; opposing enemy scout intercepts and steals unguarded sheep!
    scout.x = 14.5;
    scout.y = 14.5;
    const enemyScout = state.units.find((u) => u.team === 'enemy' && u.kind === 'scout')!;
    enemyScout.x = outerSheep.x + 0.2;
    enemyScout.y = outerSheep.y + 0.2;
    stepGame(state, 0.05);
    assert.equal(outerSheep.team, 'enemy', 'Expected unguarded field sheep to be stealable');

    // Player scout steals it back and escorts it to Player Town Center -> banks +45 Food!
    enemyScout.x = 1.5;
    enemyScout.y = 1.5;
    scout.x = outerSheep.x + 0.2;
    scout.y = outerSheep.y + 0.2;
    stepGame(state, 0.05);
    assert.equal(outerSheep.team, 'player');
    outerSheep.x = playerTc.tileX + 1;
    outerSheep.y = playerTc.tileY + 2.2;
    const foodBeforePen = state.resources.player.food;
    stepGame(state, 0.05);
    assert.equal(outerSheep.foodBanked, true);
    assert.equal(state.resources.player.food, foodBeforePen + 45);
  });

  test('Villagers auto-tend finished Farms, repair damaged Keeps, and Sudden Death / Raid caps resolve cleanly', () => {
    const state = createInitialState(makeNeutralSpec());
    state.enemyWaveTimer = 999;

    // 1. Finishing construction on a Wheat Farm transitions builder straight into active farming
    const farmer = state.units.find((u) => u.team === 'player' && u.kind === 'villager')!;
    state.resources.player.wood = 200;
    const farm = cmdPlaceBuilding(state, 'player', 'farm', 11, 13, [farmer.id]);
    assert.ok(farm);
    farmer.x = 11.4;
    farmer.y = 13.4;
    for (let i = 0; i < 200 && !farm.built; i++) {
      state.enemyWaveTimer = 999;
      stepGame(state, 0.05);
    }
    assert.equal(farm.built, true);
    assert.equal(farmer.order.type, 'farm', 'Builder villager should immediately tend completed Farm');

    // 2. Clicking a damaged Keep assigns Villager repair and restores HP
    const playerTc = state.buildings.find((b) => b.team === 'player' && b.kind === 'town_center')!;
    playerTc.hp = playerTc.maxHp - 40;
    const mason = state.units.find(
      (u) => u.team === 'player' && u.kind === 'villager' && u.id !== farmer.id,
    )!;
    mason.x = playerTc.tileX + 0.8;
    mason.y = playerTc.tileY + 2.1;
    assert.equal(
      cmdIssueOrder(state, 'player', [mason.id], playerTc.tileX, playerTc.tileY),
      'build',
    );
    assert.equal(mason.order.type, 'repair');
    const hpBeforeRepair = playerTc.hp;
    for (let i = 0; i < 40; i++) {
      state.enemyWaveTimer = 999;
      stepGame(state, 0.05);
    }
    assert.ok(playerTc.hp > hpBeforeRepair, 'Expected villager repair to restore Keep HP');

    // 3. Sudden Death at 270s awards victory to Sacred Relic holder
    state.relics![0].owner = 'player';
    state.relics![1].owner = 'neutral';
    state.timeSec = SUDDEN_DEATH_SEC - 0.02;
    stepGame(state, 0.05);
    assert.equal(state.outcome, 'victory');

    // 4. Raid Defender AI holds walled Citadel, cmdAttackEnemyKeep crosses river to breach sealed walls, and 50%+ Raid timer resolves as victory
    const bp = exportBaseBlueprint(createBaseBuilderState(null, 'Viper'), 'Viper', 'Viper Keep');
    bp.buildings.push({ kind: 'watchtower', tileX: 8, tileY: 10 });
    for (let wx = 9; wx <= 12; wx++) {
      for (let wy = 11; wy <= 15; wy++) {
        if (wx >= 10 && wx <= 11 && wy >= 13 && wy <= 14) continue;
        bp.buildings.push({ kind: 'stone_wall', tileX: wx, tileY: wy });
      }
    }
    const raid = createPlayerRaidState(bp, 'franks');
    const initialEnemyBlds = raid.buildings.filter((b) => b.team === 'enemy').length;
    cmdAttackEnemyKeep(raid, 'player');
    for (let i = 0; i < 400; i++) {
      stepGame(raid, 0.05);
    }
    assert.equal(
      raid.buildings.filter((b) => b.team === 'enemy').length,
      initialEnemyBlds < raid.buildings.filter((b) => b.team === 'enemy').length
        ? -1
        : raid.buildings.filter((b) => b.team === 'enemy').length,
      'Raid defender citadel must not construct extra AI buildings',
    );
    assert.ok(
      raid.buildings.filter((b) => b.team === 'enemy').length <= initialEnemyBlds,
      'Raid defender citadel must never expand beyond published blueprint',
    );
    const wallDamagedOrBreached =
      raid.buildings.filter((b) => b.team === 'enemy' && b.kind === 'stone_wall').length <
        bp.buildings.filter((b) => b.kind === 'stone_wall').length ||
      raid.buildings.some((b) => b.team === 'enemy' && b.kind === 'stone_wall' && b.hp < b.maxHp);
    assert.ok(wallDamagedOrBreached, 'Expected raiding vanguard to cross river and batter sealed Stone Wall');

    for (const b of raid.buildings) {
      if (b.team === 'enemy' && b.kind !== 'town_center') {
        b.hp = 0;
        raid.stats.enemyBuildingsRazed++;
      }
    }
    raid.buildings = raid.buildings.filter((b) => b.hp > 0);
    raid.timeSec = RAID_TIME_LIMIT_SEC - 0.02;
    stepGame(raid, 0.05);
    assert.equal(raid.outcome, 'victory');
  });
});

describe('50-Level Offline CPU Siege Campaign & Fast River-Crossing Tempo', async () => {
  const {
    CAMPAIGN_CHAPTERS,
    MAX_CAMPAIGN_CROWNS,
    TOTAL_CAMPAIGN_LEVELS,
    createEmptyCampaignProgress,
    getAllCampaignLevels,
    getCampaignLevelSpec,
    getRivalEgoTaunt,
    getTodayDailySiegeSpec,
    getTutorialSpec,
    getUnlockedRoyalAttacks,
    isUnitUnlockedForSpec,
    recordCampaignResult,
    recordDailySiegeResult,
    sanitizeCampaignProgress,
  } = await import('../src/engine/campaign.ts');

  test('all 50 CPU Campaign levels have unique names, thematic pairings, and unbroken river crossings', () => {
    assert.equal(TOTAL_CAMPAIGN_LEVELS, 50);
    assert.equal(MAX_CAMPAIGN_CROWNS, 150);
    assert.equal(CAMPAIGN_CHAPTERS.length, 5);

    const levels = getAllCampaignLevels();
    assert.equal(levels.length, 50);

    const names = new Set<string>();
    const allowedPersonas: Record<string, string[]> = {
      britons: ['longbow_earl'],
      franks: ['knight_baron'],
      byzantines: ['monk_abbot', 'longbow_earl'],
      vikings: ['viking_jarl'],
      teutons: ['knight_baron', 'monk_abbot'],
      mongols: ['knight_baron', 'longbow_earl'],
    };

    for (let i = 0; i < levels.length; i++) {
      const spec = levels[i];
      const lv = i + 1;
      assert.equal(spec.campaignLevel, lv);
      assert.notEqual(spec.playerCiv, spec.enemyCiv, `Level ${lv} must have distinct Civs`);
      assert.ok(!names.has(spec.mapName), `Duplicate mapName "${spec.mapName}" on Level ${lv}`);
      names.add(spec.mapName);
      assert.ok(allowedPersonas[spec.enemyCiv].includes(spec.aiPersona));
      assert.notEqual(`${spec.biome}:${spec.chokepointStyle}`, 'black_forest:open_steppe');
      assert.notEqual(`${spec.biome}:${spec.chokepointStyle}`, 'oasis:canyon_pass');
      assert.equal(spec.isBossLevel, lv % 5 === 0);
      assert.ok(spec.parSec >= 60 && spec.parSec <= 120);

      // Verify every single one of the 50 levels has a walkable river crossing between Keeps!
      const st = createInitialState(spec);
      const wallFree = buildBlockedGrid(
        st.tiles,
        st.buildings.filter((b) => b.kind !== 'stone_wall'),
        st.mapSize,
      );
      const path = findPath(wallFree, st.mapSize, 9.5, 11.5, 5, 2, 2);
      assert.ok(path.length > 0, `Level ${lv} (${spec.mapName}) missing walkable river crossing`);
    }
  });

  test('offline CampaignProgress unlocks Levels 1..50 sequentially and tracks 0..150 Crowns', () => {
    let prog = createEmptyCampaignProgress();
    assert.equal(prog.unlockedLevel, 1);
    assert.equal(prog.totalCrowns, 0);

    // Defeat on Level 1 does not unlock Level 2
    prog = recordCampaignResult(prog, 1, false, 0, 90, 350).nextProgress;
    assert.equal(prog.unlockedLevel, 1);
    assert.equal(prog.totalCrowns, 0);

    // 2-Crown victory on Level 1 unlocks Level 2 and selects Level 2
    const win1 = recordCampaignResult(prog, 1, true, 2, 74, 3100);
    prog = win1.nextProgress;
    assert.equal(prog.unlockedLevel, 2);
    assert.equal(prog.selectedLevel, 2);
    assert.equal(prog.totalCrowns, 2);
    assert.equal(win1.newlyUnlockedLevel, 2);

    // Faster 3-Crown replay of Level 1 upgrades totalCrowns from 2 -> 3 without double-counting
    const replay1 = recordCampaignResult(prog, 1, true, 3, 49, 4450);
    prog = replay1.nextProgress;
    assert.equal(prog.totalCrowns, 3);
    assert.equal(prog.levels[1]?.bestTimeSec, 49);
    assert.equal(replay1.isNewBestCrowns, true);
    assert.equal(replay1.isNewBestTime, true);

    // Round-trip sanitizeCampaignProgress preserves state and clamps corrupt payloads
    const restored = sanitizeCampaignProgress(JSON.parse(JSON.stringify(prog)));
    assert.deepEqual(restored, prog);
  });

  test('fast Campaign Siege spawns Forward War Camp, ticks 2x Warchest Surge, and trains rapidly', () => {
    const st = createInitialState(getCampaignLevelSpec(1));
    assert.ok(st.buildings.some((b) => b.team === 'player' && b.kind === 'barracks' && b.built));
    assert.ok(st.buildings.some((b) => b.team === 'player' && b.kind === 'homestead' && b.built));
    assert.ok(st.buildings.some((b) => b.team === 'player' && b.kind === 'watchtower' && b.built));
    assert.ok(st.resources.player.wood >= 240 && st.resources.player.food >= 240);

    // Queue a Swordsman at 0:00 from the pre-built Barracks — finishes in < 4.5s thanks to 2.6x Campaign train speed!
    assert.equal(cmdTrainUnit(st, 'player', 'militia'), true);
    const militiaBefore = st.units.filter((u) => u.team === 'player' && u.kind === 'militia').length;
    for (let i = 0; i < 95; i++) {
      stepGame(st, 0.05);
    }
    const militiaAfter = st.units.filter((u) => u.team === 'player' && u.kind === 'militia').length;
    assert.equal(militiaAfter, militiaBefore + 1, 'Expected fast Swordsman spawn in < 4.75s');

    // Entering the final 45s activates 2x WARCHEST SURGE
    st.timeSec = (st.spec.battleLimitSec ?? 135) - 44.9;
    stepGame(st, 0.05);
    assert.equal(st.surgeActive, true);
  });

  test('all 50 levels feature unique specialties and progressive unlocks for troops, weapons, dragons, and Royal Attacks', () => {
    const levels = getAllCampaignLevels();
    const specialtyTitles = new Set<string>();
    for (const spec of levels) {
      assert.ok(spec.specialtyTitle && spec.specialtyTitle.length > 3);
      assert.ok(spec.specialtySummary && spec.specialtySummary.length > 8);
      assert.ok(spec.specialtyRule);
      assert.equal(
        specialtyTitles.has(spec.specialtyTitle),
        false,
        `Duplicate specialtyTitle: ${spec.specialtyTitle}`,
      );
      specialtyTitles.add(spec.specialtyTitle);
    }

    const lv1 = getCampaignLevelSpec(1);
    assert.equal(isUnitUnlockedForSpec(lv1, 'militia'), true);
    assert.equal(isUnitUnlockedForSpec(lv1, 'dragon'), false);
    assert.deepEqual(getUnlockedRoyalAttacks(lv1).map((a) => a.id), []);

    const st1 = createInitialState(lv1);
    st1.resources.player = { wood: 500, food: 500, gold: 500 };
    assert.equal(cmdTrainUnit(st1, 'player', 'dragon'), false, 'Dragon must be locked on Lv.1');
    assert.equal(cmdTriggerRoyalAttack(st1, 'arrow_volley'), false, 'Arrow Rain unlocks at Lv.3');

    // Level 15 Boss ("Dragon's Awakening") unlocks & spawns a live Fire Dragon at 0:00!
    const lv15 = getCampaignLevelSpec(15);
    assert.equal(isUnitUnlockedForSpec(lv15, 'dragon'), true);
    assert.deepEqual(
      getUnlockedRoyalAttacks(lv15).map((a) => a.id),
      ['arrow_volley', 'war_cry'],
    );
    const st15 = createInitialState(lv15);
    const playerDragons = st15.units.filter((u) => u.team === 'player' && u.kind === 'dragon');
    assert.ok(playerDragons.length >= 1, 'Expected Lv.15 to spawn a player Fire Dragon vanguard');
    st15.resources.player = { wood: 500, food: 500, gold: 500 };
    assert.equal(cmdTrainUnit(st15, 'player', 'dragon'), true, 'Expected Lv.15 Watchtower to hatch Dragons');

    // Level 32+ unlocks all 12 units and all 4 Royal Attacks
    const lv32 = getCampaignLevelSpec(32);
    assert.equal(isUnitUnlockedForSpec(lv32, 'hand_cannoneer'), true);
    assert.equal(isUnitUnlockedForSpec(lv32, 'war_elephant'), true);
    assert.equal(isUnitUnlockedForSpec(lv32, 'ballista'), true);
    assert.deepEqual(
      getUnlockedRoyalAttacks(lv32).map((a) => a.id),
      ['arrow_volley', 'war_cry', 'greek_fire', 'dragon_strike'],
    );
  });

  test('flying Fire Dragon crosses river water directly, breathes AoE fireballs, and takes anti-drake Ballista bonus damage', () => {
    const lv32 = getCampaignLevelSpec(32);
    const st = createInitialState(lv32);

    // Paint a deep water band across y = 8..10 to prove flying Dragons cross deep water directly
    for (let y = 8; y <= 10; y++) {
      for (let x = 0; x < st.mapSize; x++) {
        st.tiles[y * st.mapSize + x].kind = 'water';
      }
    }

    const dragon = st.units.find((u) => u.team === 'player' && u.kind === 'dragon') ?? (() => {
      st.resources.player = { wood: 600, food: 600, gold: 600 };
      const tower = st.buildings.find((b) => b.team === 'player' && b.kind === 'watchtower')!;
      cmdTrainUnit(st, 'player', 'dragon', tower.id);
      for (let i = 0; i < 120; i++) stepGame(st, 0.05);
      return st.units.find((u) => u.team === 'player' && u.kind === 'dragon')!;
    })();
    assert.ok(dragon, 'Expected living player Fire Dragon');

    // Clear enemy interference along x = 9 and fly straight across deep water from y = 11.2 to y = 7.2
    st.units = st.units.filter((u) => u.id === dragon.id);
    dragon.x = 9.5;
    dragon.y = 11.2;
    dragon.order = { type: 'move', tx: 9.5, ty: 7.2, attackMove: false };
    for (let i = 0; i < 40; i++) {
      stepGame(st, 0.05);
    }
    assert.ok(dragon.y < 8.0, `Expected flying Fire Dragon to cross river water directly, got y=${dragon.y}`);

    // Spawn two clumped enemy militia and verify Dragon breathes an AoE fireball splashing both!
    st.units.push(
      {
        id: st.nextId++,
        team: 'enemy',
        kind: 'militia',
        x: 9.5,
        y: 5.5,
        hp: 85,
        maxHp: 85,
        order: { type: 'idle' },
        path: [],
        pathCooldown: 0,
        attackTimer: 99,
        harvestTimer: 0,
        carryKind: null,
        carryAmount: 0,
        convertTargetId: null,
        convertProgress: 0,
        monkCooldown: 0,
        facing: 1,
        animPhase: 0,
      },
      {
        id: st.nextId++,
        team: 'enemy',
        kind: 'militia',
        x: 10.1,
        y: 5.5,
        hp: 85,
        maxHp: 85,
        order: { type: 'idle' },
        path: [],
        pathCooldown: 0,
        attackTimer: 99,
        harvestTimer: 0,
        carryKind: null,
        carryAmount: 0,
        convertTargetId: null,
        convertProgress: 0,
        monkCooldown: 0,
        facing: 1,
        animPhase: 0,
      },
    );
    dragon.x = 9.5;
    dragon.y = 7.5;
    dragon.attackTimer = 0;
    dragon.order = { type: 'idle' };
    for (let i = 0; i < 20; i++) {
      stepGame(st, 0.05);
    }
    const enemies = st.units.filter((u) => u.team === 'enemy');
    assert.equal(enemies.length, 2);
    assert.ok(enemies[0].hp < 85 && enemies[1].hp < 85, 'Expected Dragon fireball splash to damage both clumped enemies');

    // Trigger Royal Attacks (War-Horn, Greek Fire, Dragon Strike) and verify cooldown enforcement
    assert.equal(cmdTriggerRoyalAttack(st, 'war_cry'), true);
    assert.ok((st.warCrySec ?? 0) >= 6.5);
    assert.equal(cmdTriggerRoyalAttack(st, 'war_cry'), false, 'War-Horn must enforce cooldown');
    assert.equal(cmdTriggerRoyalAttack(st, 'dragon_strike'), true);
    assert.ok((st.blastEffects?.length ?? 0) >= 1, 'Expected blast shockwave effect on Dragon Strike');
  });

  test('45s Interactive Onboarding Tutorial & Today Daily Siege work deterministically and track Daily Streaks', () => {
    const tutSpec = getTutorialSpec();
    assert.equal(tutSpec.isTutorial, true);
    const tutState = createInitialState(tutSpec);
    const enemyTc = tutState.buildings.find((b) => b.team === 'enemy' && b.kind === 'town_center')!;
    assert.equal(enemyTc.maxHp, 220, 'Tutorial Training Keep should have gentle 220 HP');
    assert.ok(
      tutState.units.some((u) => u.team === 'player' && u.kind === 'dragon'),
      'Tutorial should spawn a friendly Fire Dragon vanguard',
    );
    assert.equal(cmdTrainUnit(tutState, 'player', 'militia'), true);
    assert.equal(cmdTriggerRoyalAttack(tutState, 'arrow_volley'), true);

    // Daily Siege streak increments on consecutive UTC days
    const dailySpec = getTodayDailySiegeSpec('2026-12-08');
    assert.equal(dailySpec.isDailySiege, true);
    let prog = createEmptyCampaignProgress();
    prog = recordDailySiegeResult(prog, '2026-12-08', true, 3).nextProgress;
    assert.equal(prog.dailyStreak, 1);
    prog = recordDailySiegeResult(prog, '2026-12-09', true, 2).nextProgress;
    assert.equal(prog.dailyStreak, 2);
    assert.deepEqual(sanitizeCampaignProgress(JSON.parse(JSON.stringify(prog))), prog);

    // Rival Ego-Sting Grudge & Sweet Revenge Loop
    const lossRes = recordCampaignResult(prog, 2, false, 0, 88, 320);
    assert.equal(lossRes.nextProgress.levels[2]?.grudgeActive, true);
    const lv2Spec = getCampaignLevelSpec(2);
    const gloat = getRivalEgoTaunt(lv2Spec, false, 0, 88, false);
    assert.ok(gloat.includes(lv2Spec.aiLeaderName));

    const revengeState = createInitialState({ ...lv2Spec, isRevengeMatch: true });
    assert.ok((revengeState.warCrySec ?? 0) >= 6.0, 'Revenge match starts with War-Horn Haste');
    assert.ok(revengeState.resources.player.gold >= 225, 'Revenge match grants +60 Fury Gold');

    const settleRes = recordCampaignResult(lossRes.nextProgress, 2, true, 3, 55, 3800);
    assert.equal(settleRes.settledGrudge, true);
    assert.equal(settleRes.nextProgress.levels[2]?.grudgeActive, undefined);
    assert.equal(settleRes.nextProgress.levels[2]?.bestScore, 4300, 'Expected +500 Revenge Bonus');
  });
});
