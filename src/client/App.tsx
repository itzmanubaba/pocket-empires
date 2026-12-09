import { useCallback, useRef, useState } from 'react';
import {
  askHybridScoutAdvisor,
  composeBattleEpigraph,
  getInstantAdvisorWhisper,
  type AdvisorWhisper,
} from '../ai/hybridAdvisor.js';
import {
  TOTAL_CAMPAIGN_LEVELS,
  clampCampaignLevel,
  createEmptyCampaignProgress,
  getCampaignLevelSpec,
  getTodayDailySiegeSpec,
  getTutorialSpec,
  recordCampaignResult,
  recordDailySiegeResult,
  sanitizeCampaignProgress,
  type CampaignProgress,
} from '../engine/campaign.js';
import { todayDateKey } from '../engine/rng.js';
import {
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
  computeScoreSummary,
  countTamedHorses,
  createInitialState,
  getTeamPop,
  stepGame,
} from '../engine/sim.js';
import IsoCanvas from '../rendering/IsoCanvas.js';
import type {
  BuildingKind,
  GameState,
  RoyalAttackId,
  SkirmishSpec,
  TauntId,
  UnitKind,
} from '../types/rts.js';
import BuildingInfoModal from '../ui/BuildingInfoModal.js';
import ChronicleModal from '../ui/ChronicleModal.js';
import EmpireHud, {
  type HudSnapshot,
  type SelectedBuildingInspector,
  type SelectedUnitGroupInspector,
} from '../ui/EmpireHud.js';
import SettingsModal from '../ui/SettingsModal.js';
import {
  flushStateSounds,
  playTauntSound,
  setAmbienceEnabled,
  setMuted as setAudioMuted,
  stepAmbienceAudio,
  unlockAudio,
} from '../ui/sound.js';
import WarRoomScreen from '../ui/WarRoomScreen.js';
import {
  useFixedSimulationLoop,
  useMountTask,
  useWindowKeydown,
} from './hooks.js';
import { journeys } from './telemetry.js';

const isLocalHost = ['localhost', '127.0.0.1'].includes(window.location.hostname);

function loadLocal<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function saveLocal(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    return;
  }
}

function createAmbientPreviewState(level: number): GameState {
  const preview = createInitialState(getCampaignLevelSpec(level));
  preview.enemyWaveTimer = 999999;
  return preview;
}

function makeSnapshot(
  state: GameState,
  selectedBuildingId: number | null = null,
  selectedUnitIds: readonly number[] = [],
): HudSnapshot {
  const pop = getTeamPop(state, 'player');
  let idleVillagerCount = 0;
  let villagerCount = 0;
  let armyCount = 0;
  let monkCount = 0;
  for (const u of state.units) {
    if (u.team !== 'player' || u.hp <= 0) continue;
    if (u.kind === 'villager') {
      villagerCount++;
      if (u.order.type === 'idle') idleVillagerCount++;
    } else {
      armyCount++;
      if (u.kind === 'monk') monkCount++;
    }
  }
  const ownedBuildings: Partial<Record<BuildingKind, number>> = {};
  const unitQueues: Partial<Record<UnitKind, number>> = {};
  for (const b of state.buildings) {
    if (b.team !== 'player' || b.hp <= 0) continue;
    if (b.built) {
      ownedBuildings[b.kind] = (ownedBuildings[b.kind] ?? 0) + 1;
    }
    for (const q of b.queue) {
      unitQueues[q.unit] = (unitQueues[q.unit] ?? 0) + 1;
    }
  }

  const relicsTotal = state.relics?.length ?? 0;
  const relicsPlayer = state.relics?.filter((r) => r.owner === 'player').length ?? 0;
  const townBellSec = state.townBellSec ?? 0;

  let selectedBuilding: SelectedBuildingInspector | null = null;
  if (selectedBuildingId !== null) {
    const sb = state.buildings.find(
      (b) => b.id === selectedBuildingId && b.hp > 0,
    );
    if (sb) {
      const head = sb.queue[0];
      const trainProgressPct =
        head && head.totalSec > 0
          ? Math.max(
              0,
              Math.min(
                100,
                Math.round(((head.totalSec - head.remainingSec) / head.totalSec) * 100),
              ),
            )
          : 0;
      selectedBuilding = {
        id: sb.id,
        team: sb.team,
        kind: sb.kind,
        hp: sb.hp,
        maxHp: sb.maxHp,
        built: sb.built,
        queue: sb.queue.map((q) => q.unit),
        trainProgressPct,
      };
    }
  }

  let selectedUnitGroups: SelectedUnitGroupInspector[] = [];
  if (selectedUnitIds.length > 0 && selectedBuilding === null) {
    const selSet = new Set(selectedUnitIds);
    const byKind = new Map<UnitKind, SelectedUnitGroupInspector>();
    for (const u of state.units) {
      if (!selSet.has(u.id) || u.team !== 'player' || u.hp <= 0) continue;
      const prev = byKind.get(u.kind);
      if (prev) {
        prev.count += 1;
        prev.totalHp += u.hp;
        prev.maxHp += u.maxHp;
      } else {
        byKind.set(u.kind, {
          kind: u.kind,
          count: 1,
          totalHp: u.hp,
          maxHp: u.maxHp,
        });
      }
    }
    selectedUnitGroups = Array.from(byKind.values());
  }

  return {
    resources: { ...state.resources.player },
    popCurrent: pop.current,
    popCap: pop.cap,
    timeSec: state.timeSec,
    parSec: state.spec.parSec,
    idleVillagerCount,
    villagerCount,
    armyCount,
    monkCount,
    ownedBuildings,
    unitQueues,
    playerAge: state.ages?.player ?? 1,
    tamedHorses: countTamedHorses(state, 'player'),
    relicsPlayer,
    relicsTotal,
    townBellActive: townBellSec > 0,
    townBellSec,
    warCrySec: state.warCrySec ?? 0,
    attackCooldowns: state.attackCooldowns ? { ...state.attackCooldowns } : undefined,
    surgeActive: Boolean(state.surgeActive),
    selectedBuilding,
    selectedUnitGroups,
  };
}

export default function App() {
  const [campaignProgress, setCampaignProgress] = useState<CampaignProgress>(() =>
    sanitizeCampaignProgress(loadLocal('empire:campaign:v1', createEmptyCampaignProgress())),
  );
  const [selectedLevel, setSelectedLevel] = useState<number>(
    () => campaignProgress.selectedLevel || campaignProgress.unlockedLevel,
  );
  const [activeSpec, setActiveSpec] = useState<SkirmishSpec>(() =>
    getCampaignLevelSpec(selectedLevel),
  );

  const [screen, setScreen] = useState<'war_room' | 'game'>('war_room');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [showMinimap, setShowMinimap] = useState<boolean>(() =>
    loadLocal<boolean>('empire:pref:minimap', true),
  );
  const [demolishMode, setDemolishMode] = useState(false);
  const [rallyMode, setRallyMode] = useState(false);
  const [paused, setPaused] = useState(false);
  const [buildingInfoId, setBuildingInfoId] = useState<number | null>(null);
  const [tutorialStep, setTutorialStep] = useState<1 | 2 | 3 | 4 | 5 | 6 | 7 | null>(null);
  const [isNewBestCrowns, setIsNewBestCrowns] = useState(false);
  const [isNewBestTime, setIsNewBestTime] = useState(false);
  const [settledGrudge, setSettledGrudge] = useState(false);
  const [focusTarget, setFocusTarget] = useState<{
    tileX: number;
    tileY: number;
    seq: number;
  } | null>(null);

  const stateRef = useRef<GameState>(createAmbientPreviewState(selectedLevel));
  const accRef = useRef(0);
  const [snapshot, setSnapshot] = useState<HudSnapshot>(() => makeSnapshot(stateRef.current));
  const [selectedUnitIds, setSelectedUnitIds] = useState<number[]>([]);
  const [selectedBuildingId, setSelectedBuildingId] = useState<number | null>(null);
  const selectedUnitIdsRef = useRef<number[]>([]);
  selectedUnitIdsRef.current = selectedUnitIds;
  const selectedBuildingIdRef = useRef<number | null>(null);
  selectedBuildingIdRef.current = selectedBuildingId;
  const focusSeqRef = useRef(1);
  const idleCycleRef = useRef(0);
  const lastGroupKeyRef = useRef<{ key: string; atMs: number } | null>(null);
  const controlGroupsRef = useRef<Record<string, number[]>>({});

  const [placementKind, setPlacementKind] = useState<BuildingKind | null>(null);
  const [gameSpeed, setGameSpeed] = useState<1 | 1.5 | 2>(() => {
    const saved = loadLocal<number>('empire:pref:speed', 1);
    return saved === 1.5 || saved === 2 ? saved : 1;
  });
  const [muted, setMutedState] = useState<boolean>(() =>
    loadLocal<boolean>('empire:pref:muted', false),
  );
  const [ambienceOn, setAmbienceOn] = useState<boolean>(() =>
    loadLocal<boolean>('empire:pref:ambience', true),
  );
  const [whisper, setWhisper] = useState<AdvisorWhisper | null>(null);
  const [epigraph, setEpigraph] = useState('Build your army fast and charge across the river!');
  const completionHandledRef = useRef<string>('');
  const matchIdRef = useRef(0);

  useMountTask(() => {
    setAudioMuted(muted);
    setAmbienceEnabled(ambienceOn);
  });

  const panToTile = useCallback((tileX: number, tileY: number) => {
    focusSeqRef.current += 1;
    setFocusTarget({ tileX, tileY, seq: focusSeqRef.current });
  }, []);

  const handleSelectCampaignLevel = useCallback((levelInput: number) => {
    const lv = clampCampaignLevel(levelInput);
    setSelectedLevel(lv);
    setCampaignProgress((prev) => {
      const next = { ...prev, selectedLevel: Math.min(prev.unlockedLevel, lv) };
      saveLocal('empire:campaign:v1', next);
      return next;
    });
    const ambient = createAmbientPreviewState(lv);
    stateRef.current = ambient;
    setActiveSpec(ambient.spec);
    setSnapshot(makeSnapshot(ambient));
  }, []);

  const launchBattleWithSpec = useCallback((spec: SkirmishSpec, startTutStep: 1 | null) => {
    unlockAudio();
    const next = createInitialState(spec);
    matchIdRef.current += 1;
    completionHandledRef.current = '';
    accRef.current = 0;
    controlGroupsRef.current = {};
    stateRef.current = next;
    setActiveSpec(spec);
    setTutorialStep(startTutStep);
    if (startTutStep !== null) {
      setGameSpeed(1);
    }

    const vanguard = next.units
      .filter((u) => u.team === 'player' && u.hp > 0 && u.kind !== 'villager')
      .map((u) => u.id);
    selectedUnitIdsRef.current = vanguard;
    selectedBuildingIdRef.current = null;
    setSelectedUnitIds(vanguard);
    setSelectedBuildingId(null);
    setSnapshot(makeSnapshot(next, null, vanguard));
    setPlacementKind(null);
    setDemolishMode(false);
    setRallyMode(false);
    setPaused(false);
    setBuildingInfoId(null);
    setIsNewBestCrowns(false);
    setIsNewBestTime(false);
    setSettledGrudge(false);
    setSettingsOpen(false);
    setWhisper(getInstantAdvisorWhisper(next));
    setScreen('game');
    if (!isLocalHost) journeys.start();
  }, []);

  const startCampaignLevel = useCallback(
    (levelInput: number, forceRevenge = false) => {
      const lv = clampCampaignLevel(levelInput);
      setSelectedLevel(lv);
      const hasGrudge = forceRevenge || Boolean(campaignProgress.levels[lv]?.grudgeActive);
      const spec = getCampaignLevelSpec(lv);
      launchBattleWithSpec(hasGrudge ? { ...spec, isRevengeMatch: true } : spec, null);
    },
    [campaignProgress.levels, launchBattleWithSpec],
  );

  const startTutorialBattle = useCallback(() => {
    launchBattleWithSpec(getTutorialSpec(), 1);
  }, [launchBattleWithSpec]);

  const startDailySiegeBattle = useCallback(() => {
    launchBattleWithSpec(getTodayDailySiegeSpec(), null);
  }, [launchBattleWithSpec]);

  const returnToCampaignHome = useCallback(
    (levelToPreview?: number) => {
      const lv = clampCampaignLevel(levelToPreview ?? selectedLevel);
      setSettingsOpen(false);
      setPaused(false);
      setBuildingInfoId(null);
      setPlacementKind(null);
      setDemolishMode(false);
      setRallyMode(false);
      setTutorialStep(null);
      selectedUnitIdsRef.current = [];
      selectedBuildingIdRef.current = null;
      setSelectedUnitIds([]);
      setSelectedBuildingId(null);
      const ambient = createAmbientPreviewState(lv);
      stateRef.current = ambient;
      setActiveSpec(ambient.spec);
      setSnapshot(makeSnapshot(ambient));
      setScreen('war_room');
    },
    [selectedLevel],
  );

  const handleResetCampaign = useCallback(() => {
    const fresh = createEmptyCampaignProgress();
    setCampaignProgress(fresh);
    setSelectedLevel(1);
    saveLocal('empire:campaign:v1', fresh);
    const ambient = createAmbientPreviewState(1);
    stateRef.current = ambient;
    setActiveSpec(ambient.spec);
    setSnapshot(makeSnapshot(ambient));
  }, []);

  const handleMatchCompletion = useCallback((st: GameState) => {
    if (st.outcome === 'playing') return;
    const key = `${matchIdRef.current}:${st.outcome}`;
    if (completionHandledRef.current === key) return;
    completionHandledRef.current = key;

    const summary = computeScoreSummary(st);
    const lv = st.spec.campaignLevel ?? 1;

    setCampaignProgress((prev) => {
      if (st.spec.isTutorial) {
        const nextProg: CampaignProgress = {
          ...prev,
          tutorialCompleted: summary.victory ? true : prev.tutorialCompleted,
          matchesPlayed: prev.matchesPlayed + 1,
          wins: prev.wins + (summary.victory ? 1 : 0),
        };
        setIsNewBestCrowns(false);
        setIsNewBestTime(false);
        saveLocal('empire:campaign:v1', nextProg);
        return nextProg;
      }

      if (st.spec.isDailySiege) {
        const dailyRes = recordDailySiegeResult(
          prev,
          st.spec.dateKey || todayDateKey(),
          summary.victory,
          summary.crowns,
        );
        setIsNewBestCrowns(dailyRes.isNewBestCrowns);
        setIsNewBestTime(false);
        saveLocal('empire:campaign:v1', dailyRes.nextProgress);
        return dailyRes.nextProgress;
      }

      const result = recordCampaignResult(
        prev,
        lv,
        summary.victory,
        summary.crowns,
        summary.timeSec,
        summary.score,
      );
      setIsNewBestCrowns(result.isNewBestCrowns);
      setIsNewBestTime(result.isNewBestTime);
      setSettledGrudge(Boolean(result.settledGrudge));
      if (summary.victory && lv < TOTAL_CAMPAIGN_LEVELS) {
        setSelectedLevel(result.nextProgress.selectedLevel);
      }
      saveLocal('empire:campaign:v1', result.nextProgress);
      return result.nextProgress;
    });

    void composeBattleEpigraph(st, 1).then((res) => {
      setEpigraph(res.epigraph);
    });

    if (!isLocalHost) journeys.end(summary.victory, summary.timeSec);
  }, []);

  const effectiveSimSpeed =
    screen === 'war_room'
      ? 0.35
      : paused || settingsOpen || buildingInfoId !== null
        ? 0
        : gameSpeed;

  useFixedSimulationLoop(true, effectiveSimSpeed, (elapsedSec) => {
    const st = stateRef.current;
    if (st.outcome !== 'playing') {
      accRef.current = 0;
    } else {
      accRef.current += elapsedSec;
    }

    const STEP = 0.05;
    let stepped = false;
    while (accRef.current >= STEP && st.outcome === 'playing') {
      if (screen === 'war_room') {
        st.enemyWaveTimer = 999999;
      }
      stepGame(st, STEP);
      accRef.current -= STEP;
      stepped = true;
    }

    if (screen === 'war_room') {
      st.soundEvents.length = 0;
      return;
    }

    stepAmbienceAudio(
      !paused && !settingsOpen && buildingInfoId === null && st.outcome === 'playing',
      true,
    );

    if (st.soundEvents.length > 0) {
      flushStateSounds(st.soundEvents);
    }

    if (stepped && (st.tick % 3 === 0 || st.outcome !== 'playing')) {
      const aliveSel = selectedUnitIdsRef.current.filter((id) =>
        st.units.some((u) => u.id === id && u.team === 'player' && u.hp > 0),
      );
      if (aliveSel.length !== selectedUnitIdsRef.current.length) {
        selectedUnitIdsRef.current = aliveSel;
        setSelectedUnitIds(aliveSel);
      }
      if (
        selectedBuildingIdRef.current !== null &&
        !st.buildings.some(
          (b) => b.id === selectedBuildingIdRef.current && b.team === 'player' && b.hp > 0,
        )
      ) {
        selectedBuildingIdRef.current = null;
        setSelectedBuildingId(null);
      }
      setSnapshot(makeSnapshot(st, selectedBuildingIdRef.current, aliveSel));
    }

    if (stepped && st.tick % 90 === 0 && st.outcome === 'playing') {
      setWhisper(getInstantAdvisorWhisper(st));
    }

    if (st.outcome !== 'playing') {
      handleMatchCompletion(st);
    }
  });

  const handleFocusKeep = useCallback(() => {
    unlockAudio();
    const st = stateRef.current;
    const tc = st.buildings.find((b) => b.team === 'player' && b.kind === 'town_center' && b.hp > 0);
    if (!tc) return;
    setPlacementKind(null);
    setDemolishMode(false);
    setRallyMode(false);
    selectedUnitIdsRef.current = [];
    selectedBuildingIdRef.current = tc.id;
    setSelectedUnitIds([]);
    setSelectedBuildingId(tc.id);
    setSnapshot(makeSnapshot(st, tc.id, []));
    panToTile(tc.tileX + tc.size * 0.5, tc.tileY + tc.size * 0.5);
  }, [panToTile]);

  const handleOpenBuildingInfo = useCallback(
    (targetId?: number) => {
      unlockAudio();
      const st = stateRef.current;
      const resolvedId =
        targetId ??
        selectedBuildingIdRef.current ??
        st.buildings.find((b) => b.team === 'player' && b.hp > 0 && b.kind === 'town_center')?.id ??
        null;
      if (resolvedId === null) return;
      selectedUnitIdsRef.current = [];
      selectedBuildingIdRef.current = resolvedId;
      setSelectedUnitIds([]);
      setSelectedBuildingId(resolvedId);
      setBuildingInfoId(resolvedId);
      if (tutorialStep === 3) {
        setTutorialStep(4);
      }
      setSnapshot(makeSnapshot(st, resolvedId, []));
    },
    [tutorialStep],
  );

  useWindowKeydown(screen === 'game', (e) => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    const st = stateRef.current;

    if (isLocalHost && e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'v') {
      e.preventDefault();
      if (st.outcome !== 'playing') return;
      const enemyTc = st.buildings.find(
        (b) => b.team === 'enemy' && b.kind === 'town_center' && b.hp > 0,
      );
      if (enemyTc) {
        enemyTc.hp = 1;
        st.units.push({
          id: st.nextId++,
          team: 'player',
          kind: 'knight',
          x: enemyTc.tileX + 1,
          y: enemyTc.tileY + enemyTc.size + 0.35,
          hp: 138,
          maxHp: 138,
          order: { type: 'attack_building', buildingId: enemyTc.id },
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
        });
        st.timeSec = 51.95;
        st.stats.wololoConversions = 2;
        st.stats.cheekyWololo = true;
        st.stats.enemyUnitsSlain = 11;
        st.stats.enemyBuildingsRazed = 2;
        stepGame(st, 0.05);
      }
      st.outcome = 'victory';
      st.timeSec = 52;
      st.stats.wololoConversions = 2;
      st.stats.cheekyWololo = true;
      st.stats.enemyUnitsSlain = 11;
      st.stats.enemyBuildingsRazed = 3;
      if (!st.timeline) st.timeline = [];
      if (st.timeline.length < 2) {
        st.timeline.push({ t: 26, playerPower: 310, enemyPower: 230 });
      }
      st.timeline.push({ t: 52, playerPower: 540, enemyPower: 60 });
      flushStateSounds(st.soundEvents);
      setSnapshot(makeSnapshot(st, selectedBuildingIdRef.current, selectedUnitIdsRef.current));
      handleMatchCompletion(st);
      return;
    }

    if (isLocalHost && e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'd') {
      e.preventDefault();
      if (st.outcome !== 'playing') return;
      st.outcome = 'defeat';
      st.timeSec = 64;
      st.stats.unitsLost = 4;
      if (!st.timeline) st.timeline = [];
      st.timeline.push({ t: 32, playerPower: 220, enemyPower: 260 });
      st.timeline.push({ t: 64, playerPower: 40, enemyPower: 410 });
      setSnapshot(makeSnapshot(st, selectedBuildingIdRef.current, selectedUnitIdsRef.current));
      handleMatchCompletion(st);
      return;
    }

    if (e.ctrlKey && !e.shiftKey && !e.altKey && ['1', '2', '3', '4'].includes(e.key)) {
      e.preventDefault();
      if (selectedUnitIdsRef.current.length > 0) {
        controlGroupsRef.current[e.key] = [...selectedUnitIdsRef.current];
      }
      return;
    }

    if (e.ctrlKey || e.metaKey || e.altKey) return;

    if (e.key === 'Escape') {
      if (buildingInfoId !== null) setBuildingInfoId(null);
      else if (settingsOpen) setSettingsOpen(false);
      else if (rallyMode) setRallyMode(false);
      else if (demolishMode) setDemolishMode(false);
      else setPlacementKind(null);
      return;
    }

    if (e.key.toLowerCase() === 'i' && st.outcome === 'playing') {
      e.preventDefault();
      if (buildingInfoId !== null) {
        setBuildingInfoId(null);
      } else {
        handleOpenBuildingInfo();
      }
      return;
    }

    if (['1', '2', '3', '4'].includes(e.key)) {
      const savedIds = (controlGroupsRef.current[e.key] ?? []).filter((id) =>
        st.units.some((u) => u.id === id && u.team === 'player' && u.hp > 0),
      );
      let chosenIds = savedIds;
      if (chosenIds.length === 0) {
        if (e.key === '1') {
          chosenIds = st.units
            .filter((u) => u.team === 'player' && u.hp > 0 && u.kind !== 'villager')
            .map((u) => u.id);
        } else if (e.key === '2') {
          const idle = st.units.filter(
            (u) => u.team === 'player' && u.hp > 0 && u.kind === 'villager' && u.order.type === 'idle',
          );
          const pool =
            idle.length > 0
              ? idle
              : st.units.filter((u) => u.team === 'player' && u.hp > 0 && u.kind === 'villager');
          chosenIds = pool.map((u) => u.id);
        } else if (e.key === '3') {
          chosenIds = st.units
            .filter((u) => u.team === 'player' && u.hp > 0 && u.kind === 'monk')
            .map((u) => u.id);
        } else if (e.key === '4') {
          chosenIds = st.units
            .filter(
              (u) =>
                u.team === 'player' &&
                u.hp > 0 &&
                (u.kind === 'knight' ||
                  u.kind === 'scout' ||
                  u.kind === 'dragon' ||
                  u.kind === 'war_elephant'),
            )
            .map((u) => u.id);
        }
      }
      if (chosenIds.length > 0 || savedIds.length > 0 || e.key === '1' || e.key === '2') {
        selectedUnitIdsRef.current = chosenIds;
        selectedBuildingIdRef.current = null;
        setSelectedUnitIds(chosenIds);
        setSelectedBuildingId(null);
        setRallyMode(false);
        setSnapshot(makeSnapshot(st, null, chosenIds));
        const now = performance.now();
        const prev = lastGroupKeyRef.current;
        if (prev && prev.key === e.key && now - prev.atMs < 400 && chosenIds.length > 0) {
          const u = st.units.find((x) => x.id === chosenIds[0]);
          if (u) panToTile(u.x, u.y);
          lastGroupKeyRef.current = null;
        } else {
          lastGroupKeyRef.current = { key: e.key, atMs: now };
        }
      }
    } else if (e.key === '.') {
      const idle = st.units.filter(
        (u) => u.team === 'player' && u.hp > 0 && u.kind === 'villager' && u.order.type === 'idle',
      );
      if (idle.length > 0) {
        const pickU = idle[idleCycleRef.current % idle.length];
        idleCycleRef.current += 1;
        selectedUnitIdsRef.current = [pickU.id];
        selectedBuildingIdRef.current = null;
        setSelectedUnitIds([pickU.id]);
        setSelectedBuildingId(null);
        setRallyMode(false);
        setSnapshot(makeSnapshot(st, null, [pickU.id]));
        panToTile(pickU.x, pickU.y);
      }
    } else if (e.key.toLowerCase() === 'h') {
      handleFocusKeep();
    } else if (e.key.toLowerCase() === 'b') {
      unlockAudio();
      if (cmdRingTownBell(st, 'player')) {
        flushStateSounds(st.soundEvents);
        setSnapshot(makeSnapshot(st, selectedBuildingIdRef.current, selectedUnitIdsRef.current));
      }
    } else if (e.key.toLowerCase() === 'a') {
      unlockAudio();
      cmdAttackEnemyKeep(st, 'player');
      flushStateSounds(st.soundEvents);
    } else if (e.key === ' ') {
      e.preventDefault();
      if (selectedUnitIdsRef.current.length > 0) {
        const u = st.units.find((x) => x.id === selectedUnitIdsRef.current[0] && x.hp > 0);
        if (u) panToTile(u.x, u.y);
      } else if (selectedBuildingIdRef.current !== null) {
        const b = st.buildings.find((x) => x.id === selectedBuildingIdRef.current && x.hp > 0);
        if (b) panToTile(b.tileX + b.size * 0.5, b.tileY + b.size * 0.5);
      } else {
        handleFocusKeep();
      }
    } else if (e.key.toLowerCase() === 'p' && st.outcome === 'playing') {
      setPaused((v) => !v);
    } else if (e.key.toLowerCase() === 'g') {
      unlockAudio();
      if (cmdAdvanceAge(st, 'player')) {
        flushStateSounds(st.soundEvents);
        setSnapshot(makeSnapshot(st, selectedBuildingIdRef.current, selectedUnitIdsRef.current));
      }
    } else if (['c', 'v', 'n', 'm'].includes(e.key.toLowerCase())) {
      const attackKeyMap: Record<string, RoyalAttackId> = {
        c: 'arrow_volley',
        v: 'war_cry',
        n: 'greek_fire',
        m: 'dragon_strike',
      };
      const atkId = attackKeyMap[e.key.toLowerCase()];
      if (atkId) {
        unlockAudio();
        if (cmdTriggerRoyalAttack(st, atkId)) {
          flushStateSounds(st.soundEvents);
          setSnapshot(makeSnapshot(st, selectedBuildingIdRef.current, selectedUnitIdsRef.current));
        }
      }
    } else {
      const buildMap: Record<string, BuildingKind> = {
        q: 'homestead',
        f: 'farm',
        z: 'stone_wall',
        w: 'barracks',
        e: 'archery_range',
        r: 'stable',
        t: 'monastery',
        y: 'watchtower',
      };
      const bk = buildMap[e.key.toLowerCase()];
      if (bk) {
        setDemolishMode(false);
        setRallyMode(false);
        setPlacementKind((prev) => (prev === bk ? null : bk));
      }
    }
  });

  const handleSelectSquad = (kind: 'idle_villager' | 'all_villagers' | 'all_army' | 'monks') => {
    unlockAudio();
    const st = stateRef.current;
    setPlacementKind(null);
    setDemolishMode(false);
    setRallyMode(false);
    selectedBuildingIdRef.current = null;
    setSelectedBuildingId(null);
    let nextIds: number[] = [];
    if (kind === 'idle_villager') {
      const idle = st.units.filter(
        (u) => u.team === 'player' && u.hp > 0 && u.kind === 'villager' && u.order.type === 'idle',
      );
      if (idle.length > 0) {
        const pickU = idle[idleCycleRef.current % idle.length];
        idleCycleRef.current += 1;
        nextIds = [pickU.id];
        panToTile(pickU.x, pickU.y);
      } else {
        nextIds = st.units
          .filter((u) => u.team === 'player' && u.hp > 0 && u.kind === 'villager')
          .map((u) => u.id);
      }
    } else if (kind === 'all_villagers') {
      nextIds = st.units
        .filter((u) => u.team === 'player' && u.hp > 0 && u.kind === 'villager')
        .map((u) => u.id);
    } else if (kind === 'all_army') {
      nextIds = st.units
        .filter((u) => u.team === 'player' && u.hp > 0 && u.kind !== 'villager')
        .map((u) => u.id);
    } else if (kind === 'monks') {
      nextIds = st.units
        .filter((u) => u.team === 'player' && u.hp > 0 && u.kind === 'monk')
        .map((u) => u.id);
    }
    selectedUnitIdsRef.current = nextIds;
    setSelectedUnitIds(nextIds);
    setSnapshot(makeSnapshot(st, null, nextIds));
  };

  const handleIssueTileOrder = (tileX: number, tileY: number) => {
    unlockAudio();
    const st = stateRef.current;
    cmdIssueOrder(st, 'player', selectedUnitIds, tileX, tileY);
    flushStateSounds(st.soundEvents);
    setSnapshot(makeSnapshot(st, selectedBuildingIdRef.current, selectedUnitIds));
  };

  const handlePlaceBuildingAt = (tileX: number, tileY: number) => {
    if (!placementKind) return;
    unlockAudio();
    const st = stateRef.current;
    const placed = cmdPlaceBuilding(st, 'player', placementKind, tileX, tileY, selectedUnitIds);
    if (placed) {
      if (placementKind !== 'stone_wall') {
        setPlacementKind(null);
      }
      if (tutorialStep === 2) {
        setTutorialStep(3);
      }
      flushStateSounds(st.soundEvents);
      setSnapshot(makeSnapshot(st, selectedBuildingIdRef.current, selectedUnitIds));
    }
  };

  const handleQuickPlaceTutorialCamp = () => {
    unlockAudio();
    const st = stateRef.current;
    const spots: ReadonlyArray<readonly [number, number]> = [
      [11, 14],
      [8, 14],
      [12, 13],
      [7, 13],
      [10, 14],
    ];
    for (const [sx, sy] of spots) {
      if (canPlaceBuilding(st, 'player', 'homestead', sx, sy)) {
        if (cmdPlaceBuilding(st, 'player', 'homestead', sx, sy, selectedUnitIds)) {
          setPlacementKind(null);
          if (tutorialStep === 2) setTutorialStep(3);
          flushStateSounds(st.soundEvents);
          setSnapshot(makeSnapshot(st, selectedBuildingIdRef.current, selectedUnitIds));
          return;
        }
      }
    }
    if (tutorialStep === 2) setTutorialStep(3);
  };

  const handleDemolishAt = (tileX: number, tileY: number) => {
    unlockAudio();
    const st = stateRef.current;
    if (cmdDemolishBuilding(st, 'player', tileX, tileY)) {
      flushStateSounds(st.soundEvents);
      setSnapshot(makeSnapshot(st, selectedBuildingIdRef.current, selectedUnitIds));
    }
  };

  const handleDemolishSelectedBuilding = (buildingId: number) => {
    unlockAudio();
    const st = stateRef.current;
    const b = st.buildings.find(
      (bld) =>
        bld.id === buildingId && bld.team === 'player' && bld.hp > 0 && bld.kind !== 'town_center',
    );
    if (!b) return;
    if (cmdDemolishBuilding(st, 'player', b.tileX, b.tileY)) {
      selectedBuildingIdRef.current = null;
      setSelectedBuildingId(null);
      setRallyMode(false);
      flushStateSounds(st.soundEvents);
      setSnapshot(makeSnapshot(st, null, selectedUnitIds));
    }
  };

  const handleSetRallyPoint = (buildingId: number, tileX: number, tileY: number) => {
    unlockAudio();
    const st = stateRef.current;
    if (cmdSetRallyPoint(st, 'player', buildingId, tileX, tileY)) {
      setRallyMode(false);
      flushStateSounds(st.soundEvents);
      setSnapshot(makeSnapshot(st, selectedBuildingIdRef.current, selectedUnitIds));
    }
  };

  const handleCancelQueueItem = (buildingId: number, queueIndex: number) => {
    unlockAudio();
    const st = stateRef.current;
    if (cmdCancelQueueItem(st, 'player', buildingId, queueIndex)) {
      flushStateSounds(st.soundEvents);
      setSnapshot(makeSnapshot(st, selectedBuildingIdRef.current, selectedUnitIds));
    }
  };

  const handleRingTownBell = () => {
    unlockAudio();
    const st = stateRef.current;
    if (cmdRingTownBell(st, 'player')) {
      flushStateSounds(st.soundEvents);
      setSnapshot(makeSnapshot(st, selectedBuildingIdRef.current, selectedUnitIds));
    }
  };

  const handleFilterSelectedKind = (kind: UnitKind) => {
    unlockAudio();
    const st = stateRef.current;
    const filtered = selectedUnitIds.filter((id) =>
      st.units.some((u) => u.id === id && u.team === 'player' && u.hp > 0 && u.kind === kind),
    );
    if (filtered.length > 0) {
      selectedUnitIdsRef.current = filtered;
      setSelectedUnitIds(filtered);
      setSnapshot(makeSnapshot(st, null, filtered));
    }
  };

  const handleAdvanceAge = () => {
    unlockAudio();
    const st = stateRef.current;
    if (cmdAdvanceAge(st, 'player')) {
      flushStateSounds(st.soundEvents);
      setSnapshot(makeSnapshot(st, selectedBuildingIdRef.current, selectedUnitIds));
    }
  };

  const handleTrainUnit = (kind: UnitKind) => {
    unlockAudio();
    const st = stateRef.current;
    const ok = cmdTrainUnit(st, 'player', kind, selectedBuildingId ?? undefined);
    if (ok) {
      if (tutorialStep === 1) {
        setTutorialStep(2);
      }
      flushStateSounds(st.soundEvents);
      setSnapshot(makeSnapshot(st, selectedBuildingIdRef.current, selectedUnitIds));
    }
  };

  const handleTriggerRoyalAttack = (attackId: RoyalAttackId) => {
    unlockAudio();
    const st = stateRef.current;
    if (cmdTriggerRoyalAttack(st, attackId)) {
      if (tutorialStep === 5) {
        setTutorialStep(6);
      }
      flushStateSounds(st.soundEvents);
      setSnapshot(makeSnapshot(st, selectedBuildingIdRef.current, selectedUnitIds));
    }
  };

  const handleTaunt = (id: TauntId) => {
    unlockAudio();
    playTauntSound(id);
    cmdTriggerTaunt(stateRef.current, id);
  };

  const st = stateRef.current;
  const currentActiveLevel = activeSpec.campaignLevel ?? selectedLevel;

  const toggleMute = () => {
    const next = !muted;
    setMutedState(next);
    setAudioMuted(next);
    saveLocal('empire:pref:muted', next);
  };

  const cycleSpeed = () => {
    if (tutorialStep === 4) {
      setTutorialStep(5);
    }
    setGameSpeed((s) => {
      const next = s === 1 ? 1.5 : s === 1.5 ? 2 : 1;
      saveLocal('empire:pref:speed', next);
      return next;
    });
  };

  const todayKey = todayDateKey();
  const dailySpecPreview = getTodayDailySiegeSpec(todayKey);
  const todayDateLabel = new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
  }).format(new Date());
  const dailyClearedToday = (campaignProgress.dailyCrownsByDate?.[todayKey] ?? 0) > 0;

  const isTerminalOutcome = st.outcome === 'victory' || st.outcome === 'defeat';

  return (
    <main
      style={{
        position: 'relative',
        width: '100%',
        height: '100dvh',
        overflow: 'hidden',
        background: '#141814',
        touchAction: 'none',
        userSelect: 'none',
      }}
    >
      <IsoCanvas
        stateRef={stateRef}
        interactive={screen === 'game'}
        showMinimap={screen === 'game' && showMinimap}
        selectedUnitIds={selectedUnitIds}
        selectedBuildingId={selectedBuildingId}
        placementKind={placementKind}
        demolishMode={demolishMode}
        rallyMode={rallyMode}
        focusTarget={focusTarget}
        onSelectUnits={(ids) => {
          unlockAudio();
          selectedUnitIdsRef.current = ids;
          setSelectedUnitIds(ids);
          if (ids.length > 0) {
            selectedBuildingIdRef.current = null;
            setSelectedBuildingId(null);
            setRallyMode(false);
          }
          setSnapshot(makeSnapshot(stateRef.current, selectedBuildingIdRef.current, ids));
        }}
        onSelectBuilding={(id) => {
          unlockAudio();
          selectedBuildingIdRef.current = id;
          setSelectedBuildingId(id);
          setRallyMode(false);
          if (id !== null) {
            selectedUnitIdsRef.current = [];
            setSelectedUnitIds([]);
          }
          setSnapshot(makeSnapshot(stateRef.current, id, selectedUnitIdsRef.current));
        }}
        onIssueTileOrder={handleIssueTileOrder}
        onPlaceBuildingAt={handlePlaceBuildingAt}
        onSetRallyPoint={handleSetRallyPoint}
        onDemolishAt={handleDemolishAt}
        onOpenBuildingInfo={handleOpenBuildingInfo}
        onCancelPlacement={() => {
          setPlacementKind(null);
          setDemolishMode(false);
          setRallyMode(false);
        }}
      />

      {screen === 'war_room' ? (
        <WarRoomScreen
          progress={campaignProgress}
          selectedLevel={selectedLevel}
          onSelectLevel={handleSelectCampaignLevel}
          onStartLevel={startCampaignLevel}
          onStartTutorial={startTutorialBattle}
          onStartDailySiege={startDailySiegeBattle}
          todayDateLabel={todayDateLabel}
          dailyPuzzleNumber={dailySpecPreview.puzzleNumber}
          dailyClearedToday={dailyClearedToday}
          onOpenSettings={() => setSettingsOpen(true)}
        />
      ) : (
        <>
          <EmpireHud
            spec={activeSpec}
            mode="skirmish"
            snapshot={snapshot}
            selectedUnitIds={selectedUnitIds}
            selectedBuildingId={selectedBuildingId}
            placementKind={placementKind}
            whisper={whisper}
            muted={muted}
            gameSpeed={gameSpeed}
            paused={paused}
            onTogglePause={() => setPaused((v) => !v)}
            demolishMode={demolishMode}
            onDemolishSelectedBuilding={handleDemolishSelectedBuilding}
            rallyMode={rallyMode}
            onToggleDemolish={() => {
              unlockAudio();
              setRallyMode(false);
              setDemolishMode((prev) => {
                const next = !prev;
                if (next) setPlacementKind(null);
                return next;
              });
            }}
            onToggleRally={() => {
              unlockAudio();
              setPlacementKind(null);
              setDemolishMode(false);
              setRallyMode((prev) => !prev);
            }}
            onCancelQueueItem={handleCancelQueueItem}
            onRingTownBell={handleRingTownBell}
            onFocusKeep={handleFocusKeep}
            onFilterSelectedKind={handleFilterSelectedKind}
            onAdvanceAge={handleAdvanceAge}
            onToggleSpeed={cycleSpeed}
            onToggleMute={toggleMute}
            onOpenBuildingInfo={handleOpenBuildingInfo}
            onOpenSettings={() => {
              if (tutorialStep === 4) {
                setTutorialStep(5);
              }
              setSettingsOpen(true);
            }}
            onAskScout={() => {
              unlockAudio();
              void askHybridScoutAdvisor(stateRef.current).then((w) => setWhisper(w));
            }}
            onSelectSquad={handleSelectSquad}
            onSiegeEnemyKeep={() => {
              unlockAudio();
              if (tutorialStep === 6) {
                setTutorialStep(7);
              }
              cmdAttackEnemyKeep(stateRef.current, 'player');
              flushStateSounds(stateRef.current.soundEvents);
            }}
            onTrainUnit={handleTrainUnit}
            onTriggerRoyalAttack={handleTriggerRoyalAttack}
            tutorialStep={activeSpec.isTutorial ? tutorialStep : null}
            onAdvanceTutorialStep={() =>
              setTutorialStep((prev) =>
                prev && prev < 6 ? ((prev + 1) as 2 | 3 | 4 | 5 | 6) : 6,
              )
            }
            onQuickPlaceTutorialCamp={handleQuickPlaceTutorialCamp}
            onSelectPlacement={(kind) => {
              unlockAudio();
              if (kind !== null) {
                setDemolishMode(false);
                setRallyMode(false);
              }
              setPlacementKind(kind);
            }}
            onTaunt={handleTaunt}
            onExitToWarRoom={() => returnToCampaignHome(currentActiveLevel)}
          />

          {buildingInfoId !== null && !isTerminalOutcome && (
            <BuildingInfoModal
              building={
                st.buildings.find((b) => b.id === buildingInfoId && b.hp > 0) ?? null
              }
              spec={activeSpec}
              onClose={() => setBuildingInfoId(null)}
            />
          )}

          {isTerminalOutcome && (
            <ChronicleModal
              state={st}
              epigraph={epigraph}
              isNewBestCrowns={isNewBestCrowns}
              isNewBestTime={isNewBestTime}
              settledGrudge={settledGrudge}
              totalCampaignCrowns={campaignProgress.totalCrowns}
              dailyStreak={campaignProgress.dailyStreak ?? 0}
              onStartCampaignLevel1={() => startCampaignLevel(1)}
              onTakeRevenge={() => {
                if (activeSpec.isDailySiege) startDailySiegeBattle();
                else startCampaignLevel(currentActiveLevel, true);
              }}
              onNextLevel={
                !activeSpec.isTutorial &&
                !activeSpec.isDailySiege &&
                currentActiveLevel < TOTAL_CAMPAIGN_LEVELS
                  ? () => startCampaignLevel(currentActiveLevel + 1)
                  : undefined
              }
              onReplay={() => {
                if (activeSpec.isTutorial) startTutorialBattle();
                else if (activeSpec.isDailySiege) startDailySiegeBattle();
                else startCampaignLevel(currentActiveLevel);
              }}
              onBackToLevels={() =>
                returnToCampaignHome(
                  st.outcome === 'victory' && !activeSpec.isTutorial && !activeSpec.isDailySiege
                    ? Math.min(TOTAL_CAMPAIGN_LEVELS, currentActiveLevel + 1)
                    : currentActiveLevel,
                )
              }
            />
          )}
        </>
      )}

      <SettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        inMatch={screen === 'game'}
        currentLevel={currentActiveLevel}
        muted={muted}
        onToggleMute={toggleMute}
        ambienceEnabled={ambienceOn}
        onToggleAmbience={() => {
          const next = !ambienceOn;
          setAmbienceOn(next);
          setAmbienceEnabled(next);
          saveLocal('empire:pref:ambience', next);
        }}
        gameSpeed={gameSpeed}
        onToggleSpeed={cycleSpeed}
        showMinimap={showMinimap}
        onToggleMinimap={() =>
          setShowMinimap((v) => {
            const next = !v;
            saveLocal('empire:pref:minimap', next);
            return next;
          })
        }
        onTaunt={handleTaunt}
        onPlayTutorial={startTutorialBattle}
        onRestartLevel={() => {
          if (activeSpec.isTutorial) startTutorialBattle();
          else if (activeSpec.isDailySiege) startDailySiegeBattle();
          else startCampaignLevel(currentActiveLevel);
        }}
        onExitToLevels={() => returnToCampaignHome(currentActiveLevel)}
        campaignProgress={campaignProgress}
        onResetCampaign={handleResetCampaign}
      />
    </main>
  );
}
