import React from 'react';
import { TOTAL_CAMPAIGN_LEVELS } from '../engine/campaign.js';
import { computeScoreSummary } from '../engine/sim.js';
import { CIVS, type GameState } from '../types/rts.js';
import { CivCrest, EmpireIcon, stripEmoji, type EmpireIconName } from './EmpireIcons.js';

export interface ChronicleModalProps {
  state: GameState;
  epigraph: string;
  isNewBestCrowns?: boolean;
  isNewBestTime?: boolean;
  totalCampaignCrowns?: number;
  onNextLevel?: () => void;
  onReplay: () => void;
  onBackToLevels: () => void;
}

function formatMmSs(totalSec: number): string {
  const s = Math.max(0, Math.round(totalSec));
  const mins = Math.floor(s / 60);
  const secs = String(s % 60).padStart(2, '0');
  return `${mins}:${secs}`;
}

function strategyIconFor(label: string): EmpireIconName {
  if (label.includes('Dragon')) return 'dragon';
  if (label.includes('Black-Powder')) return 'hand_cannoneer';
  if (label.includes('War-Beast')) return 'war_elephant';
  if (label.includes('Wololo')) return 'wololo';
  if (label.includes('Relic')) return 'relic';
  if (label.includes('Cavalry')) return 'knight';
  if (label.includes('Longbow')) return 'archer';
  if (label.includes('Siege') && label.includes('Counterweight')) return 'tower';
  if (label.includes('Blitz')) return 'bolt';
  return 'swords';
}

function MomentumSparkline({ state }: { state: GameState }) {
  const pts = state.timeline && state.timeline.length >= 2 ? state.timeline : null;
  const w = 340;
  const h = 44;
  const padX = 6;
  const padY = 5;

  if (!pts) {
    return (
      <svg
        data-testid="chronicle-momentum-chart"
        viewBox={`0 0 ${w} ${h}`}
        style={{ width: '100%', height: '42px', display: 'block' }}
      >
        <line
          x1={padX}
          y1={h / 2}
          x2={w - padX}
          y2={h / 2}
          stroke="rgba(148,163,184,0.3)"
          strokeDasharray="3 3"
        />
      </svg>
    );
  }

  let maxVal = 10;
  for (const p of pts) {
    if (p.playerPower > maxVal) maxVal = p.playerPower;
    if (p.enemyPower > maxVal) maxVal = p.enemyPower;
  }

  const toCoord = (idx: number, val: number) => {
    const x = padX + (idx / Math.max(1, pts.length - 1)) * (w - padX * 2);
    const y = h - padY - (Math.max(0, val) / maxVal) * (h - padY * 2);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  };

  const blueLine = pts.map((p, i) => toCoord(i, p.playerPower)).join(' ');
  const redLine = pts.map((p, i) => toCoord(i, p.enemyPower)).join(' ');
  const blueArea = `${padX},${h - padY} ${blueLine} ${w - padX},${h - padY}`;

  return (
    <svg
      data-testid="chronicle-momentum-chart"
      viewBox={`0 0 ${w} ${h}`}
      style={{ width: '100%', height: '42px', display: 'block' }}
      aria-label="Battle Momentum over time"
    >
      <polygon points={blueArea} fill="rgba(59, 130, 246, 0.2)" />
      <polyline
        points={redLine}
        fill="none"
        stroke="#f87171"
        strokeWidth="1.7"
        strokeDasharray="3.5 2.5"
        strokeLinecap="round"
      />
      <polyline
        points={blueLine}
        fill="none"
        stroke="#60a5fa"
        strokeWidth="2.1"
        strokeLinecap="round"
      />
    </svg>
  );
}

const CHRONICLE_CSS = `
.pe-chronicle-backdrop {
  position: fixed;
  inset: 0;
  z-index: 65;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 12px;
  background: rgba(6, 10, 16, 0.62);
  backdrop-filter: blur(8px);
  -webkit-backdrop-filter: blur(8px);
  font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
  color: #f8fafc;
  user-select: none;
}
.pe-chronicle-backdrop *, .pe-chronicle-backdrop *::before, .pe-chronicle-backdrop *::after {
  box-sizing: border-box;
}
.pe-chronicle-card {
  width: 100%;
  max-width: 420px;
  max-height: calc(100dvh - 20px);
  overflow-y: auto;
  padding: 15px 16px;
  border-radius: 20px;
  background: rgba(13, 19, 29, 0.9);
  backdrop-filter: blur(22px);
  -webkit-backdrop-filter: blur(22px);
  border: 1.5px solid rgba(245, 168, 36, 0.55);
  box-shadow:
    0 24px 60px rgba(0, 0, 0, 0.68),
    inset 0 1px 0 rgba(255, 255, 255, 0.2);
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.pe-chronicle-serif {
  font-family: 'Cinzel', 'Palatino Linotype', 'Book Antiqua', Georgia, serif;
  letter-spacing: 0.05em;
}
.pe-chronicle-tabular {
  font-variant-numeric: tabular-nums;
}
.pe-stat-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 7px;
}
.pe-stat-box {
  padding: 8px 10px;
  border-radius: 12px;
  background: rgba(255, 255, 255, 0.045);
  border: 1px solid rgba(255, 255, 255, 0.11);
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.pe-stat-label {
  font-size: 9.5px;
  font-weight: 800;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: rgba(203, 213, 225, 0.72);
}
.pe-primary-next-btn {
  width: 100%;
  cursor: pointer;
  padding: 12px 16px;
  border-radius: 999px;
  background: linear-gradient(180deg, #f59e0b 0%, #d97706 55%, #b45309 100%);
  border: 1.5px solid #fef08a;
  color: #fffbeb;
  text-shadow: 0 1px 3px rgba(20, 10, 2, 0.8);
  font-size: 13.5px;
  font-weight: 900;
  letter-spacing: 0.05em;
  text-transform: uppercase;
  box-shadow:
    0 10px 24px rgba(245, 158, 11, 0.34),
    0 3px 0 #78350f;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
}
.pe-primary-next-btn:hover {
  filter: brightness(1.07);
}
.pe-secondary-btn {
  width: 100%;
  cursor: pointer;
  padding: 9px 12px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.07);
  border: 1px solid rgba(255, 255, 255, 0.2);
  color: #f1f5f9;
  font-size: 12px;
  font-weight: 800;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
}
.pe-secondary-btn:hover {
  background: rgba(255, 255, 255, 0.14);
}
`;

export function ChronicleModal({
  state,
  epigraph,
  isNewBestCrowns = false,
  isNewBestTime = false,
  totalCampaignCrowns,
  onNextLevel,
  onReplay,
  onBackToLevels,
}: ChronicleModalProps) {
  const summary = computeScoreSummary(state);
  const victory = summary.victory;
  const level = state.spec.campaignLevel ?? state.spec.puzzleNumber ?? 1;
  const hasNextLevel = victory && level < TOTAL_CAMPAIGN_LEVELS && Boolean(onNextLevel);
  const pCiv = CIVS[state.spec.playerCiv];
  const eCiv = CIVS[state.spec.enemyCiv];

  return (
    <div className="pe-chronicle-backdrop" role="dialog" aria-modal="true" aria-label="Battle Result">
      <style>{CHRONICLE_CSS}</style>

      <div data-testid="chronicle-modal" className="pe-chronicle-card">
        {/* 1-3 Golden Crowns */}
        <div style={{ display: 'flex', justifyContent: 'center', gap: '10px' }}>
          {[1, 2, 3].map((idx) => {
            const lit = idx <= summary.crowns;
            return (
              <div
                key={idx}
                style={{
                  width: '36px',
                  height: '36px',
                  borderRadius: '999px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  background: lit
                    ? 'radial-gradient(circle, rgba(250,204,21,0.34) 0%, rgba(180,83,9,0.28) 100%)'
                    : 'rgba(255,255,255,0.04)',
                  border: `1.5px solid ${
                    lit ? 'rgba(253, 224, 71, 0.85)' : 'rgba(148, 163, 184, 0.24)'
                  }`,
                  boxShadow: lit ? '0 0 16px rgba(250, 204, 21, 0.35)' : 'none',
                  opacity: lit ? 1 : 0.42,
                }}
              >
                <EmpireIcon name="crown" size={18} />
              </div>
            );
          })}
        </div>

        {/* Title & Matchup */}
        <div style={{ textAlign: 'center', display: 'flex', flexDirection: 'column', gap: '3px' }}>
          <div
            className="pe-chronicle-tabular"
            style={{
              fontSize: '10.5px',
              fontWeight: 800,
              letterSpacing: '0.12em',
              textTransform: 'uppercase',
              color: '#cbd5e1',
            }}
          >
            LEVEL {level} / {TOTAL_CAMPAIGN_LEVELS} · {state.spec.mapName}
          </div>

          <h2
            className="pe-chronicle-serif"
            style={{
              margin: 0,
              fontSize: 'clamp(18px, 4.6vw, 22px)',
              fontWeight: 900,
              color: victory ? '#fde047' : '#fca5a5',
            }}
          >
            {victory
              ? level === TOTAL_CAMPAIGN_LEVELS
                ? 'CAMPAIGN CONQUERED!'
                : 'VICTORY — KEEP RAZED!'
              : 'DEFEAT — KEEP FALLEN'}
          </h2>

          <div
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '5px',
              flexWrap: 'wrap',
              fontSize: '11.5px',
              fontWeight: 700,
              color: '#e2e8f0',
            }}
          >
            <CivCrest civ={state.spec.playerCiv} size={13} />
            <span>{pCiv.name}</span>
            <span style={{ opacity: 0.6 }}>vs</span>
            <CivCrest civ={state.spec.enemyCiv} size={13} />
            <span>
              {state.spec.aiLeaderName} ({eCiv.name})
            </span>
          </div>
        </div>

        {/* Short Battle Epigraph */}
        {epigraph && (
          <div
            style={{
              padding: '8px 11px',
              borderRadius: '11px',
              background: 'rgba(255, 255, 255, 0.04)',
              border: '1px solid rgba(255, 255, 255, 0.1)',
              fontSize: '11.5px',
              fontStyle: 'italic',
              lineHeight: 1.35,
              color: '#e2e8f0',
              textAlign: 'center',
            }}
          >
            “{stripEmoji(epigraph)}”
          </div>
        )}

        {/* 2x2 Battle Stats */}
        <div className="pe-stat-grid pe-chronicle-tabular">
          <div className="pe-stat-box">
            <span className="pe-stat-label">Clear Time vs 3-Crown</span>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: '5px', flexWrap: 'wrap' }}>
              <span style={{ fontSize: '15px', fontWeight: 900, color: '#fde68a' }}>
                {formatMmSs(summary.timeSec)}
              </span>
              <span style={{ fontSize: '11px', color: 'rgba(203, 213, 225, 0.72)' }}>
                / {formatMmSs(state.spec.parSec)}
              </span>
              {isNewBestTime && victory && (
                <span
                  style={{
                    padding: '1px 5px',
                    borderRadius: '999px',
                    background: 'rgba(16, 185, 129, 0.25)',
                    border: '1px solid rgba(52, 211, 153, 0.6)',
                    fontSize: '9px',
                    fontWeight: 800,
                    color: '#a7f3d0',
                  }}
                >
                  FASTEST!
                </span>
              )}
            </div>
          </div>

          <div className="pe-stat-box">
            <span className="pe-stat-label">Battle Score</span>
            <div style={{ display: 'flex', alignItems: 'center', gap: '5px' }}>
              <EmpireIcon name="trophy" size={14} />
              <span style={{ fontSize: '15px', fontWeight: 900, color: '#fef3c7' }}>
                {summary.score.toLocaleString()} pts
              </span>
            </div>
          </div>

          <div className="pe-stat-box">
            <span className="pe-stat-label">Strategy Earned</span>
            <div style={{ display: 'flex', alignItems: 'center', gap: '5px', minWidth: 0 }}>
              <EmpireIcon name={strategyIconFor(summary.strategyLabel)} size={13} />
              <span
                style={{
                  fontSize: '12px',
                  fontWeight: 800,
                  color: '#f8fafc',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {summary.strategyLabel}
              </span>
            </div>
          </div>

          <div className="pe-stat-box">
            <span className="pe-stat-label">Enemies Crushed</span>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px', fontWeight: 800 }}>
              <span>{state.stats.enemyUnitsSlain} Slain</span>
              <span style={{ opacity: 0.45 }}>·</span>
              <span>{state.stats.enemyBuildingsRazed} Razed</span>
            </div>
          </div>
        </div>

        {/* Battle Momentum Graph */}
        <div
          style={{
            padding: '7px 10px',
            borderRadius: '12px',
            background: 'rgba(255, 255, 255, 0.035)',
            border: '1px solid rgba(255, 255, 255, 0.1)',
            display: 'flex',
            flexDirection: 'column',
            gap: '4px',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: '9.5px', fontWeight: 800 }}>
            <span style={{ letterSpacing: '0.06em', textTransform: 'uppercase', color: 'rgba(203, 213, 225, 0.72)' }}>
              Battle Momentum
            </span>
            <span style={{ display: 'inline-flex', gap: '8px' }}>
              <span style={{ color: '#60a5fa' }}>Your Host</span>
              <span style={{ color: '#f87171' }}>CPU Rival</span>
            </span>
          </div>
          <MomentumSparkline state={state} />
        </div>

        {/* Campaign Crown Badge Row */}
        {(isNewBestCrowns || totalCampaignCrowns !== undefined || state.stats.wololoConversions > 0) && (
          <div
            className="pe-chronicle-tabular"
            style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: '6px' }}
          >
            {isNewBestCrowns && (
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px',
                  padding: '3.5px 10px',
                  borderRadius: '999px',
                  background: 'rgba(245, 158, 11, 0.22)',
                  border: '1px solid rgba(253, 224, 71, 0.55)',
                  fontSize: '11px',
                  fontWeight: 800,
                  color: '#fef3c7',
                }}
              >
                <EmpireIcon name="crown" size={12} />
                <span>New Crown Record!</span>
              </span>
            )}

            {totalCampaignCrowns !== undefined && (
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px',
                  padding: '3.5px 10px',
                  borderRadius: '999px',
                  background: 'rgba(255, 255, 255, 0.06)',
                  border: '1px solid rgba(255, 255, 255, 0.15)',
                  fontSize: '11px',
                  fontWeight: 700,
                  color: '#e2e8f0',
                }}
              >
                <EmpireIcon name="crown" size={12} />
                <span>Campaign Crowns: {totalCampaignCrowns} / 150</span>
              </span>
            )}

            {state.stats.wololoConversions > 0 && (
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px',
                  padding: '3.5px 10px',
                  borderRadius: '999px',
                  background: 'rgba(250, 204, 21, 0.14)',
                  border: '1px solid rgba(253, 224, 71, 0.45)',
                  fontSize: '11px',
                  fontWeight: 800,
                  color: '#fef08a',
                }}
              >
                <EmpireIcon name="wololo" size={12} />
                <span>
                  {state.stats.wololoConversions} Wololo
                  {state.stats.wololoConversions === 1 ? '' : 's'}!
                </span>
              </span>
            )}
          </div>
        )}

        {/* Clean Arcade CTAs: Next Level / Retry / All 50 Levels */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '7px', marginTop: '2px' }}>
          {hasNextLevel ? (
            <>
              <button
                type="button"
                data-testid="chronicle-next-level-btn"
                className="pe-primary-next-btn pe-chronicle-tabular"
                onClick={onNextLevel}
              >
                <EmpireIcon name="swords" size={16} />
                <span>NEXT LEVEL — LEVEL {level + 1}</span>
              </button>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '7px' }}>
                <button
                  type="button"
                  data-testid="chronicle-replay-btn"
                  className="pe-secondary-btn pe-chronicle-tabular"
                  onClick={onReplay}
                >
                  <EmpireIcon name="swords" size={13} />
                  <span>Replay Lv.{level}</span>
                </button>

                <button
                  type="button"
                  data-testid="chronicle-levels-btn"
                  className="pe-secondary-btn"
                  onClick={onBackToLevels}
                >
                  <EmpireIcon name="camp" size={13} />
                  <span>All 50 Levels</span>
                </button>
              </div>
            </>
          ) : (
            <>
              <button
                type="button"
                data-testid="chronicle-retry-btn"
                className="pe-primary-next-btn pe-chronicle-tabular"
                onClick={onReplay}
              >
                <EmpireIcon name="swords" size={16} />
                <span>{victory ? `REPLAY LEVEL ${level}` : `RETRY LEVEL ${level}`}</span>
              </button>

              <button
                type="button"
                data-testid="chronicle-levels-btn"
                className="pe-secondary-btn"
                onClick={onBackToLevels}
              >
                <EmpireIcon name="camp" size={13} />
                <span>All 50 Levels</span>
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

export default ChronicleModal;
