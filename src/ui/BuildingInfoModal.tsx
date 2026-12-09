import React from 'react';
import {
  BUILDINGS,
  UNITS,
  type Building,
  type BuildingKind,
  type SkirmishSpec,
  type UnitSpec,
} from '../types/rts.js';
import { isUnitUnlockedForSpec } from '../engine/campaign.js';
import { EmpireIcon, type EmpireIconName } from './EmpireIcons.js';

export interface BuildingInfoModalProps {
  building: Building | null;
  spec: SkirmishSpec;
  onClose: () => void;
}

const BUILDING_TACTICAL_TIPS: Record<
  BuildingKind,
  { whyYouNeedIt: string; counterAndPlacementTip: string }
> = {
  town_center: {
    whyYouNeedIt:
      'Your royal headquarters. If your Town Center falls, you lose the battle; raze the Rival Town Center across the river to win!',
    counterAndPlacementTip:
      'Ring the Town Bell [B] during enemy raids to garrison nearby Villagers inside and fire defensive Keep bolts faster.',
  },
  homestead: {
    whyYouNeedIt:
      'Raises your Maximum Population by +5 so you can field bigger armies, AND acts as a forward drop-off camp for Wood, Food & Gold.',
    counterAndPlacementTip:
      'Place Homestead Camps right next to rich Gold veins or forests to cut Villager walking time in half.',
  },
  farm: {
    whyYouNeedIt:
      'Walkable tilled wheat field that generates steady Food automatically—doubled when a Villager tends it!',
    counterAndPlacementTip:
      'Tuck Farms safely behind your Town Center where enemy river raids cannot reach your farmers.',
  },
  stone_wall: {
    whyYouNeedIt:
      'Thick 420-HP masonry wall that blocks enemy Knights, Swordsmen, and War Elephants at river bridges and fords.',
    counterAndPlacementTip:
      'Warning: Flying Fire Dragons soar straight over Stone Walls, and Trebuchets shatter walls from afar!',
  },
  barracks: {
    whyYouNeedIt:
      'Your frontline infantry camp—trains fast Swordsmen (2x damage vs buildings), anti-cavalry Pikemen, and explosive Hand Cannoneers.',
    counterAndPlacementTip:
      'Use Rally Points to stream fresh Swordsmen & Pikemen directly to the river crossing.',
  },
  archery_range: {
    whyYouNeedIt:
      'Trains ranged Longbowmen to snipe Infantry & Monks, plus heavy Scorpion Ballistas (2.3x anti-Dragon & anti-Cavalry bolts!).',
    counterAndPlacementTip:
      'Keep Archers & Ballistas behind Swordsmen or Stone Walls so enemy Knights cannot trample them.',
  },
  stable: {
    whyYouNeedIt:
      'Breeds fast Scout Cavalry, armored Knights that crush Archers, and 265-HP War Elephants that trample clumped defenders.',
    counterAndPlacementTip:
      'Watch out for enemy Pikemen and Scorpion Ballistas—they deal massive bonus damage against mounted beasts!',
  },
  monastery: {
    whyYouNeedIt:
      'Trains Monks who heal wounded allies automatically and chant WOLOLO to convert enemy Knights & Elephants to YOUR side!',
    counterAndPlacementTip:
      'Enshrine neutral river Relics near your Monastery or Town Center for continuous free Gold income.',
  },
  watchtower: {
    whyYouNeedIt:
      'Fires long-range defensive bolts over river crossings AND hatches flying Fire Dragons (Lv.15+) & Castle Age Trebuchets (Lv.20+)!',
    counterAndPlacementTip:
      'Build a Watchtower overlooking the river ford to control the crossing while hatching a Fire Dragon.',
  },
};

function iconForBuilding(kind: BuildingKind): EmpireIconName {
  return kind;
}

function iconForUnit(kind: UnitSpec['kind']): EmpireIconName {
  if (kind === 'militia') return 'swords';
  return kind;
}

const MODAL_CSS = `
.pe-binfo-backdrop {
  position: fixed;
  inset: 0;
  z-index: 75;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 12px;
  background: rgba(6, 10, 18, 0.68);
  backdrop-filter: blur(10px);
  -webkit-backdrop-filter: blur(10px);
  font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
  color: #f8fafc;
  user-select: none;
}
.pe-binfo-backdrop *, .pe-binfo-backdrop *::before, .pe-binfo-backdrop *::after {
  box-sizing: border-box;
}
.pe-binfo-card {
  width: 100%;
  max-width: 430px;
  max-height: min(90dvh, 610px);
  overflow-y: auto;
  padding: 14px 15px;
  border-radius: 20px;
  background: linear-gradient(180deg, rgba(15, 23, 36, 0.96) 0%, rgba(10, 15, 24, 0.96) 100%);
  border: 1.5px solid rgba(253, 224, 71, 0.55);
  box-shadow:
    0 24px 56px rgba(0, 0, 0, 0.72),
    inset 0 1px 0 rgba(255, 255, 255, 0.2);
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.pe-binfo-serif {
  font-family: 'Cinzel', 'Palatino Linotype', 'Book Antiqua', Georgia, serif;
  letter-spacing: 0.04em;
}
.pe-binfo-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 7px;
}
.pe-binfo-stat {
  padding: 7px 9px;
  border-radius: 11px;
  background: rgba(255, 255, 255, 0.05);
  border: 1px solid rgba(255, 255, 255, 0.12);
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.pe-binfo-unit-row {
  padding: 7px 9px;
  border-radius: 11px;
  background: rgba(255, 255, 255, 0.045);
  border: 1px solid rgba(255, 255, 255, 0.11);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.pe-binfo-resume-btn {
  width: 100%;
  cursor: pointer;
  padding: 11px 14px;
  border-radius: 999px;
  background: linear-gradient(180deg, #f59e0b 0%, #d97706 58%, #b45309 100%);
  border: 1.5px solid #fef08a;
  color: #fffbeb;
  font-weight: 900;
  font-size: 13px;
  letter-spacing: 0.05em;
  text-transform: uppercase;
  box-shadow: 0 6px 18px rgba(245, 158, 11, 0.32);
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
}
.pe-binfo-resume-btn:hover {
  filter: brightness(1.08);
}
`;

export function BuildingInfoModal({ building, spec, onClose }: BuildingInfoModalProps) {
  if (!building) return null;

  const bSpec = BUILDINGS[building.kind];
  const tips = BUILDING_TACTICAL_TIPS[building.kind];
  const isEnemy = building.team === 'enemy';
  const trainableHere = (Object.values(UNITS) as UnitSpec[]).filter(
    (u) => u.trainedAt === building.kind,
  );

  const costParts: string[] = [];
  if (bSpec.cost.wood) costParts.push(`${bSpec.cost.wood} Wood`);
  if (bSpec.cost.food) costParts.push(`${bSpec.cost.food} Food`);
  if (bSpec.cost.gold) costParts.push(`${bSpec.cost.gold} Gold`);

  return (
    <div
      className="pe-binfo-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`${bSpec.name} Information`}
      onClick={onClose}
    >
      <style>{MODAL_CSS}</style>

      <div
        data-testid="building-info-modal"
        className="pe-binfo-card"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Paused Header Banner */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '8px',
          }}
        >
          <span
            style={{
              padding: '3px 9px',
              borderRadius: '999px',
              background: 'rgba(245, 158, 11, 0.22)',
              border: '1px solid rgba(253, 224, 71, 0.6)',
              fontSize: '10px',
              fontWeight: 900,
              letterSpacing: '0.06em',
              color: '#fef08a',
              textTransform: 'uppercase',
            }}
          >
            BATTLE PAUSED · BUILDING CODEX [I]
          </span>

          <span
            style={{
              padding: '3px 8px',
              borderRadius: '999px',
              background: isEnemy ? 'rgba(220, 38, 38, 0.28)' : 'rgba(37, 99, 235, 0.28)',
              border: `1px solid ${
                isEnemy ? 'rgba(252, 165, 165, 0.55)' : 'rgba(147, 197, 253, 0.55)'
              }`,
              fontSize: '10px',
              fontWeight: 800,
              color: isEnemy ? '#fecaca' : '#bfdbfe',
            }}
          >
            {isEnemy ? `${spec.aiLeaderName}'s Structure` : 'Your Structure'}
          </span>
        </div>

        {/* Building Name & Icon */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          <div
            style={{
              width: '42px',
              height: '42px',
              borderRadius: '12px',
              background: 'rgba(245, 158, 11, 0.16)',
              border: '1px solid rgba(253, 224, 71, 0.45)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
            }}
          >
            <EmpireIcon name={iconForBuilding(building.kind)} size={22} />
          </div>

          <div style={{ minWidth: 0 }}>
            <h2
              className="pe-binfo-serif"
              style={{
                margin: 0,
                fontSize: '18px',
                fontWeight: 900,
                color: '#fef3c7',
                lineHeight: 1.15,
              }}
            >
              {bSpec.name}
            </h2>
            <div style={{ fontSize: '11px', color: 'rgba(203, 213, 225, 0.84)', fontWeight: 600 }}>
              {building.built
                ? `Active on Battlefield · Hotkey [${bSpec.hotkey}]`
                : `Under Construction (${Math.round(building.buildProgress * 100)}%)`}
            </div>
          </div>
        </div>

        {/* Why You Need It */}
        <div
          style={{
            padding: '9px 11px',
            borderRadius: '12px',
            background: 'rgba(30, 41, 59, 0.65)',
            border: '1px solid rgba(148, 163, 184, 0.25)',
            fontSize: '11.5px',
            lineHeight: 1.38,
            color: '#f1f5f9',
          }}
        >
          <strong style={{ color: '#fde68a' }}>Why it matters: </strong>
          {tips.whyYouNeedIt}
        </div>

        {/* 2x2 Stats */}
        <div className="pe-binfo-grid">
          <div className="pe-binfo-stat">
            <span style={{ fontSize: '9.5px', fontWeight: 800, color: '#94a3b8', textTransform: 'uppercase' }}>
              Fortification HP
            </span>
            <span style={{ fontSize: '13.5px', fontWeight: 900, color: '#86efac' }}>
              {Math.ceil(building.hp)} / {building.maxHp} HP
            </span>
          </div>

          <div className="pe-binfo-stat">
            <span style={{ fontSize: '9.5px', fontWeight: 800, color: '#94a3b8', textTransform: 'uppercase' }}>
              Build Cost
            </span>
            <span style={{ fontSize: '13px', fontWeight: 800, color: '#fde68a' }}>
              {costParts.join(' · ') || 'Starter Keep'}
            </span>
          </div>

          <div className="pe-binfo-stat">
            <span style={{ fontSize: '9.5px', fontWeight: 800, color: '#94a3b8', textTransform: 'uppercase' }}>
              Defensive Fire
            </span>
            <span style={{ fontSize: '12.5px', fontWeight: 800, color: '#f8fafc' }}>
              {bSpec.attackDamage > 0
                ? `${bSpec.attackDamage} dmg · ${bSpec.attackRange} range`
                : 'None (Support / Camp)'}
            </span>
          </div>

          <div className="pe-binfo-stat">
            <span style={{ fontSize: '9.5px', fontWeight: 800, color: '#94a3b8', textTransform: 'uppercase' }}>
              Special Role
            </span>
            <span style={{ fontSize: '12.5px', fontWeight: 800, color: '#93c5fd' }}>
              {bSpec.popProvided > 0
                ? `+${bSpec.popProvided} Max Pop & Drop-Off`
                : building.kind === 'farm'
                  ? '+2 to +4 Food / 2.5s'
                  : building.kind === 'stone_wall'
                    ? 'Blocks Ground Troops'
                    : 'Trains Combat Troops'}
            </span>
          </div>
        </div>

        {/* Troops / Dragons / Weapons Trained Here */}
        {trainableHere.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '5px' }}>
            <span
              style={{
                fontSize: '10px',
                fontWeight: 900,
                letterSpacing: '0.06em',
                color: '#fde68a',
                textTransform: 'uppercase',
              }}
            >
              Unlocks & Trains Here ({trainableHere.length})
            </span>

            {trainableHere.map((u) => {
              const unlocked = isUnitUnlockedForSpec(spec, u.kind);
              return (
                <div key={u.kind} className="pe-binfo-unit-row">
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
                    <EmpireIcon name={iconForUnit(u.kind)} size={17} />
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: '12px', fontWeight: 800, color: '#fef3c7' }}>
                        {u.name}
                      </div>
                      <div style={{ fontSize: '10.5px', color: 'rgba(203, 213, 225, 0.8)', lineHeight: 1.25 }}>
                        {u.description}
                      </div>
                    </div>
                  </div>

                  <span
                    style={{
                      flexShrink: 0,
                      padding: '2.5px 7px',
                      borderRadius: '999px',
                      background: unlocked ? 'rgba(16, 185, 129, 0.22)' : 'rgba(148, 163, 184, 0.16)',
                      border: `1px solid ${
                        unlocked ? 'rgba(74, 222, 128, 0.5)' : 'rgba(148, 163, 184, 0.3)'
                      }`,
                      fontSize: '10px',
                      fontWeight: 800,
                      color: unlocked ? '#bbf7d0' : '#cbd5e1',
                    }}
                  >
                    {unlocked ? 'Unlocked' : `Unlocks Lv.${u.campaignUnlockLevel ?? 1}`}
                  </span>
                </div>
              );
            })}
          </div>
        )}

        {/* Tactical Tip */}
        <div
          style={{
            padding: '8px 10px',
            borderRadius: '11px',
            background: 'rgba(245, 158, 11, 0.1)',
            border: '1px solid rgba(251, 191, 36, 0.32)',
            fontSize: '11px',
            lineHeight: 1.35,
            color: '#fef3c7',
          }}
        >
          <strong>Tactical Tip: </strong>
          {tips.counterAndPlacementTip}
        </div>

        {/* Resume Battle Button */}
        <button
          type="button"
          data-testid="building-info-resume-btn"
          className="pe-binfo-resume-btn"
          onClick={onClose}
        >
          <EmpireIcon name="swords" size={15} />
          <span>Resume Battle [I / Esc]</span>
        </button>
      </div>
    </div>
  );
}

export default BuildingInfoModal;
