import React, { useState } from 'react';
import {
  CAMPAIGN_CHAPTERS,
  MAX_CAMPAIGN_CROWNS,
  TOTAL_CAMPAIGN_LEVELS,
  getCampaignLevelSpec,
  getChapterForLevel,
  type CampaignProgress,
} from '../engine/campaign.js';
import { BIOMES, CIVS, DAILY_MODIFIERS } from '../types/rts.js';
import { CivCrest, EmpireIcon } from './EmpireIcons.js';

export interface WarRoomScreenProps {
  progress: CampaignProgress;
  selectedLevel: number;
  onSelectLevel: (level: number) => void;
  onStartLevel: (level: number) => void;
  onStartTutorial?: () => void;
  onStartDailySiege?: () => void;
  todayDateLabel?: string;
  dailyPuzzleNumber?: number;
  dailyClearedToday?: boolean;
  onOpenSettings?: () => void;
}

function SettingsGearSvg({ size = 18 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      style={{ flexShrink: 0 }}
    >
      <path
        d="M12 8.6a3.4 3.4 0 1 0 0 6.8 3.4 3.4 0 0 0 0-6.8Zm8.4 3.4c0-.46-.04-.9-.12-1.34l2.02-1.58a.5.5 0 0 0 .12-.64l-1.92-3.32a.5.5 0 0 0-.6-.22l-2.38.96a8.3 8.3 0 0 0-2.32-1.34l-.36-2.54a.49.49 0 0 0-.49-.42h-3.84a.49.49 0 0 0-.49.42l-.36 2.54a8.3 8.3 0 0 0-2.32 1.34l-2.38-.96a.5.5 0 0 0-.6.22L2.46 8.44a.49.49 0 0 0 .12.64L4.6 10.66a8.6 8.6 0 0 0 0 2.68l-2.02 1.58a.5.5 0 0 0-.12.64l1.92 3.32c.13.22.4.31.6.22l2.38-.96c.7.56 1.48 1.02 2.32 1.34l.36 2.54c.05.24.25.42.49.42h3.84c.24 0 .44-.18.49-.42l.36-2.54a8.3 8.3 0 0 0 2.32-1.34l2.38.96c.22.09.47 0 .6-.22l1.92-3.32a.5.5 0 0 0-.12-.64l-2.02-1.58c.08-.44.12-.88.12-1.34Z"
        stroke="#f1f5f9"
        strokeWidth="1.55"
        strokeLinejoin="round"
        fill="rgba(255,255,255,0.12)"
      />
    </svg>
  );
}

function LockSvg({ size = 11 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <rect
        x="5"
        y="11"
        width="14"
        height="10"
        rx="2.2"
        stroke="rgba(148,163,184,0.85)"
        strokeWidth="1.8"
        fill="rgba(15,23,42,0.55)"
      />
      <path
        d="M8 11V7.8C8 5.6 9.8 3.8 12 3.8C14.2 3.8 16 5.6 16 7.8V11"
        stroke="rgba(148,163,184,0.85)"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
    </svg>
  );
}

function formatMmSs(totalSec: number): string {
  const s = Math.max(0, Math.round(totalSec));
  const mins = Math.floor(s / 60);
  const secs = String(s % 60).padStart(2, '0');
  return `${mins}:${secs}`;
}

const CAMPAIGN_HOME_CSS = `
.pe-home-overlay {
  position: absolute;
  inset: 0;
  z-index: 25;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 12px;
  overflow: hidden;
  background: radial-gradient(
    circle at 50% 44%,
    rgba(10, 16, 22, 0.14) 0%,
    rgba(6, 10, 16, 0.48) 100%
  );
  font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
  color: #f8fafc;
  user-select: none;
  -webkit-font-smoothing: antialiased;
}
.pe-home-overlay *, .pe-home-overlay *::before, .pe-home-overlay *::after {
  box-sizing: border-box;
}
.pe-home-serif {
  font-family: 'Cinzel', 'Palatino Linotype', 'Book Antiqua', Georgia, serif;
  letter-spacing: 0.06em;
}
.pe-home-tabular {
  font-variant-numeric: tabular-nums;
}
.pe-home-settings-btn {
  position: absolute;
  top: 12px;
  right: 12px;
  z-index: 30;
  cursor: pointer;
  width: 38px;
  height: 38px;
  border-radius: 999px;
  background: rgba(15, 22, 32, 0.48);
  backdrop-filter: blur(14px);
  -webkit-backdrop-filter: blur(14px);
  border: 1px solid rgba(255, 255, 255, 0.26);
  color: #f8fafc;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.3);
}
.pe-home-settings-btn:hover {
  background: rgba(24, 34, 48, 0.65);
  border-color: rgba(254, 240, 138, 0.6);
}
.pe-home-stack {
  width: 100%;
  max-width: 396px;
  max-height: calc(100dvh - 20px);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
}
.pe-campaign-panel {
  width: 100%;
  padding: 10px 11px;
  border-radius: 18px;
  background: rgba(12, 18, 28, 0.7);
  backdrop-filter: blur(18px);
  -webkit-backdrop-filter: blur(18px);
  border: 1px solid rgba(255, 255, 255, 0.2);
  box-shadow:
    0 16px 36px rgba(0, 0, 0, 0.42),
    inset 0 1px 0 rgba(255, 255, 255, 0.16);
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.pe-chapter-bar {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 4px;
  padding: 3px;
  border-radius: 11px;
  background: rgba(6, 10, 16, 0.56);
  border: 1px solid rgba(255, 255, 255, 0.12);
}
.pe-chapter-tab {
  cursor: pointer;
  padding: 5px 2px;
  border-radius: 8px;
  border: 1px solid transparent;
  background: transparent;
  color: rgba(226, 232, 240, 0.76);
  font-size: 10.5px;
  font-weight: 800;
  display: flex;
  flex-direction: column;
  align-items: center;
  line-height: 1.15;
  transition: all 0.12s ease;
}
.pe-chapter-tab:hover {
  color: #ffffff;
}
.pe-chapter-tab-active {
  background: rgba(245, 166, 35, 0.25);
  border-color: rgba(253, 224, 71, 0.55);
  color: #fef3c7;
}
.pe-level-grid {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 5px;
}
.pe-level-tile {
  cursor: pointer;
  position: relative;
  padding: 6px 2px 5px;
  border-radius: 11px;
  border: 1px solid rgba(255, 255, 255, 0.15);
  background: rgba(255, 255, 255, 0.06);
  color: #f8fafc;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 3px;
  transition: transform 0.08s ease, border-color 0.12s ease, background 0.12s ease;
}
.pe-level-tile:hover:not(:disabled) {
  border-color: rgba(253, 224, 71, 0.58);
  background: rgba(255, 255, 255, 0.12);
}
.pe-level-tile:active:not(:disabled) {
  transform: scale(0.95);
}
.pe-level-tile-selected {
  background: linear-gradient(180deg, rgba(245, 166, 35, 0.34) 0%, rgba(180, 83, 9, 0.32) 100%);
  border-color: #fde047;
  box-shadow: 0 0 0 1px rgba(253, 224, 71, 0.35), 0 4px 12px rgba(0, 0, 0, 0.35);
}
.pe-level-tile-boss:not(.pe-level-tile-locked):not(.pe-level-tile-selected) {
  border-color: rgba(248, 113, 113, 0.48);
  background: rgba(153, 27, 27, 0.22);
}
.pe-level-tile-locked {
  cursor: not-allowed;
  opacity: 0.45;
  background: rgba(15, 23, 42, 0.45);
  border-color: rgba(148, 163, 184, 0.16);
}
.pe-brief-card {
  width: 100%;
  padding: 9px 11px;
  border-radius: 14px;
  background: rgba(8, 13, 22, 0.62);
  border: 1px solid rgba(253, 224, 71, 0.28);
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.pe-battle-cta {
  width: 100%;
  cursor: pointer;
  padding: 13px 16px;
  border-radius: 999px;
  background: linear-gradient(180deg, #f59e0b 0%, #d97706 54%, #b45309 100%);
  border: 1.5px solid #fef08a;
  color: #fffbeb;
  text-shadow: 0 1px 3px rgba(20, 10, 2, 0.8);
  font-weight: 900;
  font-size: 14.5px;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  box-shadow:
    0 10px 26px rgba(245, 158, 11, 0.34),
    0 4px 0 #78350f,
    inset 0 1px 0 rgba(255, 253, 240, 0.65);
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  transition: transform 0.08s ease, filter 0.14s ease;
}
.pe-battle-cta:hover {
  filter: brightness(1.07);
}
@keyframes pe-tutorial-cta-pulse {
  0%, 100% {
    box-shadow: 0 0 0 1px rgba(253, 224, 71, 0.45), 0 4px 14px rgba(245, 158, 11, 0.28);
  }
  50% {
    box-shadow: 0 0 0 2px #fde047, 0 0 18px rgba(250, 204, 21, 0.52);
  }
}
.pe-quick-modes-row {
  width: 100%;
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 6px;
}
.pe-quick-mode-btn {
  cursor: pointer;
  padding: 6px 8px;
  border-radius: 12px;
  border: 1px solid rgba(255, 255, 255, 0.2);
  background: rgba(12, 18, 28, 0.72);
  backdrop-filter: blur(14px);
  -webkit-backdrop-filter: blur(14px);
  color: #f8fafc;
  font-size: 11px;
  font-weight: 800;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  transition: transform 0.08s ease, border-color 0.12s ease, background 0.12s ease;
}
.pe-quick-mode-btn:hover {
  border-color: rgba(253, 224, 71, 0.65);
  background: rgba(24, 34, 48, 0.82);
}
.pe-quick-mode-btn:active {
  transform: scale(0.97);
}
.pe-quick-mode-highlight {
  background: linear-gradient(135deg, rgba(234, 88, 12, 0.42) 0%, rgba(180, 83, 9, 0.38) 100%);
  border-color: #fde047;
  color: #fffbeb;
  animation: pe-tutorial-cta-pulse 1.5s infinite ease-in-out;
}
.pe-battle-cta:active {
  transform: translateY(2px);
}
@media (max-height: 700px) {
  .pe-home-overlay {
    padding: 6px 9px;
  }
  .pe-home-stack {
    gap: 5px;
  }
  .pe-campaign-panel {
    padding: 7px 9px;
    gap: 5px;
  }
  .pe-quick-mode-btn {
    padding: 5px 7px;
    font-size: 10.5px;
  }
  .pe-level-tile {
    padding: 4px 2px 3.5px;
  }
  .pe-brief-card {
    padding: 6px 9px;
    gap: 3.5px;
  }
  .pe-battle-cta {
    padding: 10px 14px;
    font-size: 13px;
  }
}
`;

export function WarRoomScreen({
  progress,
  selectedLevel,
  onSelectLevel,
  onStartLevel,
  onStartTutorial,
  onStartDailySiege,
  todayDateLabel,
  dailyPuzzleNumber = 1,
  dailyClearedToday = false,
  onOpenSettings,
}: WarRoomScreenProps) {
  const targetChapter = getChapterForLevel(selectedLevel).id;
  const [activeChapterId, setActiveChapterId] = useState<1 | 2 | 3 | 4 | 5>(targetChapter);
  const [trackedSelectedLevel, setTrackedSelectedLevel] = useState<number>(selectedLevel);

  if (selectedLevel !== trackedSelectedLevel) {
    setTrackedSelectedLevel(selectedLevel);
    if (targetChapter !== activeChapterId) {
      setActiveChapterId(targetChapter);
    }
  }

  const activeChapter =
    CAMPAIGN_CHAPTERS.find((c) => c.id === activeChapterId) ?? CAMPAIGN_CHAPTERS[0];
  const spec = getCampaignLevelSpec(selectedLevel);
  const pCiv = CIVS[spec.playerCiv];
  const eCiv = CIVS[spec.enemyCiv];
  const biome = BIOMES[spec.biome];
  const mod = DAILY_MODIFIERS[spec.modifier];
  const levelRecord = progress.levels[selectedLevel];
  const clearedCount = Object.values(progress.levels).filter((r) => r.wins > 0).length;

  const chapterLevels: number[] = [];
  for (let lv = activeChapter.startLevel; lv <= activeChapter.endLevel; lv++) {
    chapterLevels.push(lv);
  }

  return (
    <div data-testid="campaign-home" className="pe-home-overlay">
      <style>{CAMPAIGN_HOME_CSS}</style>

      {onOpenSettings && (
        <button
          type="button"
          data-testid="home-settings-btn"
          aria-label="Settings"
          title="Settings"
          className="pe-home-settings-btn"
          onClick={onOpenSettings}
        >
          <SettingsGearSvg size={18} />
        </button>
      )}

      <div className="pe-home-stack">
        {/* Streamlined Start Header: Game Name, Description, Date, Attribution & Stats */}
        <div style={{ textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '3px' }}>
          <h1
            className="pe-home-serif"
            style={{
              margin: 0,
              fontSize: 'clamp(20px, 5.2vw, 27px)',
              fontWeight: 900,
              lineHeight: 1.04,
              color: '#fef3c7',
              textShadow: '0 3px 14px rgba(0, 0, 0, 0.72)',
            }}
          >
            POCKET EMPIRES
          </h1>

          <div
            data-testid="campaign-header-meta"
            style={{
              fontSize: '10.5px',
              fontWeight: 700,
              color: 'rgba(226, 232, 240, 0.88)',
              textShadow: '0 1px 6px rgba(0, 0, 0, 0.8)',
            }}
          >
            2-Min Castle & Dragon Siege
            {todayDateLabel ? ` · ${todayDateLabel}` : ''} · by u/Equivalent-Bar-6822
          </div>

          <div
            data-testid="campaign-progress-pill"
            className="pe-home-tabular"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '7px',
              padding: '3px 11px',
              borderRadius: '999px',
              background: 'rgba(12, 18, 28, 0.76)',
              border: '1px solid rgba(253, 224, 71, 0.42)',
              fontSize: '11px',
              fontWeight: 800,
              color: '#fef3c7',
            }}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
              <EmpireIcon name="swords" size={11} />
              <span>
                Cleared {clearedCount}/{TOTAL_CAMPAIGN_LEVELS}
              </span>
            </span>
            <span style={{ opacity: 0.4 }}>·</span>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', color: '#fde047' }}>
              <EmpireIcon name="crown" size={11} />
              <span>
                {progress.totalCrowns}/{MAX_CAMPAIGN_CROWNS}
              </span>
            </span>
            {(progress.dailyStreak ?? 0) > 0 && (
              <>
                <span style={{ opacity: 0.4 }}>·</span>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '3px', color: '#fdba74' }}>
                  <EmpireIcon name="flame" size={11} />
                  <span>Streak {progress.dailyStreak}</span>
                </span>
              </>
            )}
          </div>
        </div>

        {/* 1-Tap Hands-On Onboarding Battle + Today's Calibrated Daily Siege */}
        {(onStartTutorial || onStartDailySiege) && (
          <div className="pe-quick-modes-row">
            {onStartTutorial && (
              <button
                type="button"
                data-testid="war-room-tutorial-btn"
                className={`pe-quick-mode-btn ${
                  !progress.tutorialCompleted ? 'pe-quick-mode-highlight' : ''
                }`}
                title="45-second hands-on interactive battle teaching troops, buildings, Royal Attacks, Dragons & Settings"
                onClick={onStartTutorial}
              >
                <EmpireIcon name={progress.tutorialCompleted ? 'check' : 'star'} size={12} />
                <span>
                  {progress.tutorialCompleted ? '45s Tutorial (Replay)' : 'New? 45s Training Game'}
                </span>
              </button>
            )}

            {onStartDailySiege && (
              <button
                type="button"
                data-testid="war-room-daily-siege-btn"
                className="pe-quick-mode-btn"
                style={{
                  borderColor: dailyClearedToday
                    ? 'rgba(74, 222, 128, 0.55)'
                    : 'rgba(251, 146, 60, 0.55)',
                  color: dailyClearedToday ? '#bbf7d0' : '#fed7aa',
                }}
                title="Play today’s shared Daily Siege challenge & build your Daily Streak!"
                onClick={onStartDailySiege}
              >
                <EmpireIcon name={dailyClearedToday ? 'check' : 'flame'} size={12} />
                <span>
                  Daily Siege #{dailyPuzzleNumber}
                  {dailyClearedToday ? ' (Won)' : ''}
                </span>
              </button>
            )}
          </div>
        )}

        {/* 50-Level Campaign Card */}
        <div className="pe-campaign-panel">
          {/* 5 Chapter Tabs */}
          <div data-testid="campaign-chapter-tabs" className="pe-chapter-bar">
            {CAMPAIGN_CHAPTERS.map((ch) => {
              const isActive = ch.id === activeChapter.id;
              const isUnlockedChapter = progress.unlockedLevel >= ch.startLevel;
              return (
                <button
                  key={ch.id}
                  type="button"
                  data-testid={`chapter-tab-${ch.id}`}
                  aria-pressed={isActive}
                  className={`pe-chapter-tab pe-home-tabular ${
                    isActive ? 'pe-chapter-tab-active' : ''
                  }`}
                  style={{ opacity: isUnlockedChapter ? 1 : 0.58 }}
                  onClick={() => setActiveChapterId(ch.id)}
                >
                  <span>{ch.roman}</span>
                  <span style={{ fontSize: '9px', opacity: 0.85 }}>{ch.shortTitle}</span>
                </button>
              );
            })}
          </div>

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '6px',
              padding: '0 2px',
            }}
          >
            <span style={{ fontSize: '11.5px', fontWeight: 800, color: '#fde68a' }}>
              Chapter {activeChapter.roman}: {activeChapter.title}
            </span>
            <span style={{ fontSize: '10px', color: 'rgba(203, 213, 225, 0.78)' }}>
              {activeChapter.subtitle}
            </span>
          </div>

          {/* 10-Level Grid for Active Chapter */}
          <div data-testid="campaign-level-grid" className="pe-level-grid pe-home-tabular">
            {chapterLevels.map((lv) => {
              const unlocked = lv <= progress.unlockedLevel;
              const isSelected = lv === selectedLevel;
              const isBoss = lv % 5 === 0;
              const crowns = progress.levels[lv]?.crowns ?? 0;
              const hasGrudge = Boolean(progress.levels[lv]?.grudgeActive);

              return (
                <button
                  key={lv}
                  type="button"
                  data-testid={`level-btn-${lv}`}
                  disabled={!unlocked}
                  aria-pressed={isSelected}
                  aria-label={`Level ${lv}${isBoss ? ' Boss' : ''}${hasGrudge ? ' Grudge Active' : ''}${
                    unlocked ? `, ${crowns} of 3 crowns` : ', Locked'
                  }`}
                  className={`pe-level-tile ${isSelected ? 'pe-level-tile-selected' : ''} ${
                    isBoss || hasGrudge ? 'pe-level-tile-boss' : ''
                  } ${!unlocked ? 'pe-level-tile-locked' : ''}`}
                  onClick={() => {
                    if (unlocked) onSelectLevel(lv);
                  }}
                >
                  <span
                    style={{
                      fontSize: '13px',
                      fontWeight: 900,
                      lineHeight: 1,
                      color: isSelected
                        ? '#fffbeb'
                        : hasGrudge
                          ? '#fca5a5'
                          : isBoss
                            ? '#fecaca'
                            : '#f8fafc',
                    }}
                  >
                    {lv}
                    {hasGrudge ? '!' : ''}
                  </span>

                  {unlocked ? (
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '2px' }}>
                      {[1, 2, 3].map((pip) => (
                        <span
                          key={pip}
                          style={{
                            width: '5.5px',
                            height: '5.5px',
                            borderRadius: '999px',
                            background:
                              pip <= crowns ? '#facc15' : 'rgba(148, 163, 184, 0.28)',
                            boxShadow:
                              pip <= crowns ? '0 0 5px rgba(250, 204, 21, 0.75)' : 'none',
                          }}
                        />
                      ))}
                    </span>
                  ) : (
                    <LockSvg size={10} />
                  )}
                </button>
              );
            })}
          </div>

          {/* Selected Level Rival Briefing */}
          <div data-testid="campaign-level-card" className="pe-brief-card">
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '6px',
                flexWrap: 'wrap',
              }}
            >
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', minWidth: 0 }}>
                <span
                  className="pe-home-tabular"
                  style={{
                    padding: '2px 7px',
                    borderRadius: '999px',
                    background: spec.isBossLevel
                      ? 'rgba(220, 38, 38, 0.35)'
                      : 'rgba(245, 158, 11, 0.24)',
                    border: `1px solid ${
                      spec.isBossLevel ? 'rgba(252, 165, 165, 0.6)' : 'rgba(253, 224, 71, 0.5)'
                    }`,
                    fontSize: '10px',
                    fontWeight: 900,
                    color: spec.isBossLevel ? '#fecaca' : '#fef3c7',
                    letterSpacing: '0.04em',
                  }}
                >
                  {spec.isBossLevel ? `BOSS · LV.${selectedLevel}` : `LEVEL ${selectedLevel}`}
                </span>
                <span
                  style={{
                    fontSize: '12.5px',
                    fontWeight: 800,
                    color: '#fef3c7',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {spec.mapName}
                </span>
              </div>

              <span
                className="pe-home-tabular"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '3px',
                  fontSize: '10.5px',
                  fontWeight: 800,
                  color: '#fde68a',
                }}
                title="Beat this time for 3 Crowns"
              >
                <EmpireIcon name="hourglass" size={11} />
                <span>3-Crown {formatMmSs(spec.parSec)}</span>
              </span>
            </div>

            {/* Level Unlock & Specialty Banner */}
            {(spec.unlockBadge || spec.specialtyTitle) && (
              <div
                data-testid="campaign-specialty-badge"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '5px',
                  padding: '3px 8px',
                  borderRadius: '8px',
                  background: spec.unlockBadge
                    ? 'linear-gradient(90deg, rgba(234, 88, 12, 0.34) 0%, rgba(217, 119, 6, 0.22) 100%)'
                    : 'rgba(30, 41, 59, 0.65)',
                  border: `1px solid ${
                    spec.unlockBadge ? 'rgba(253, 224, 71, 0.62)' : 'rgba(148, 163, 184, 0.3)'
                  }`,
                  fontSize: '10.5px',
                  fontWeight: 800,
                  color: spec.unlockBadge ? '#fef08a' : '#fde68a',
                  minWidth: 0,
                }}
              >
                <EmpireIcon
                  name={
                    spec.unlockBadge?.includes('DRAGON') || spec.specialtyRule?.includes('dragon')
                      ? 'dragon'
                      : spec.unlockBadge
                        ? 'star'
                        : 'flame'
                  }
                  size={12}
                />
                <span
                  style={{
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {spec.unlockBadge
                    ? `${spec.unlockBadge} · ${spec.specialtyTitle ?? ''}`
                    : `Specialty: ${spec.specialtyTitle}`}
                </span>
              </div>
            )}

            {/* Player Civ vs CPU Rival */}
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '6px',
                flexWrap: 'wrap',
                fontSize: '11.5px',
                fontWeight: 800,
              }}
            >
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', flexWrap: 'wrap' }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '3.5px', color: '#93c5fd' }}>
                  <CivCrest civ={spec.playerCiv} size={14} />
                  <span>{pCiv.name}</span>
                </span>
                <span style={{ color: 'rgba(203, 213, 225, 0.65)', fontWeight: 700 }}>vs</span>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '3.5px', color: '#fca5a5' }}>
                  <CivCrest civ={spec.enemyCiv} size={14} />
                  <span>
                    {spec.aiLeaderName} ({eCiv.name})
                  </span>
                </span>
              </div>

              <span style={{ fontSize: '10px', fontWeight: 700, color: 'rgba(203, 213, 225, 0.78)' }}>
                {biome.name}
                {spec.modifier !== 'standard' ? ` · ${mod.name}` : ''}
              </span>
            </div>

            {/* Level Specialty Rule & Fast Tactical Directive */}
            <div
              style={{
                fontSize: '10.5px',
                lineHeight: 1.28,
                color: '#e2e8f0',
                display: '-webkit-box',
                WebkitLineClamp: 2,
                WebkitBoxOrient: 'vertical',
                overflow: 'hidden',
              }}
            >
              {spec.specialtySummary ?? spec.tacticalHint}
            </div>

            {levelRecord?.grudgeActive ? (
              <div
                data-testid="campaign-grudge-banner"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '5px',
                  fontSize: '10px',
                  fontWeight: 800,
                  color: '#fecaca',
                  paddingTop: '2px',
                  borderTop: '1px solid rgba(248, 113, 113, 0.25)',
                }}
              >
                <EmpireIcon name="flame" size={11} />
                <span>
                  GRUDGE ACTIVE: {spec.aiLeaderName} mocked your last siege — +60 Fury Gold & Haste ready!
                </span>
              </div>
            ) : (
              levelRecord &&
              levelRecord.bestTimeSec !== null && (
                <div
                  className="pe-home-tabular"
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    fontSize: '10px',
                    fontWeight: 700,
                    color: '#86efac',
                    paddingTop: '2px',
                    borderTop: '1px solid rgba(255, 255, 255, 0.08)',
                  }}
                >
                  <span>
                    Best Clear: {formatMmSs(levelRecord.bestTimeSec)} ({levelRecord.crowns}/3 Crowns)
                  </span>
                  <span>Best Score: {levelRecord.bestScore.toLocaleString()} pts</span>
                </div>
              )
            )}
          </div>
        </div>

        {/* Primary Battle / Revenge Button */}
        <button
          type="button"
          data-testid="war-room-play-daily"
          className="pe-battle-cta pe-home-tabular"
          style={
            levelRecord?.grudgeActive
              ? {
                  background: 'linear-gradient(180deg, #ef4444 0%, #dc2626 54%, #991b1b 100%)',
                  boxShadow: '0 10px 26px rgba(239, 68, 68, 0.42), 0 4px 0 #450a0a',
                }
              : undefined
          }
          onClick={() => onStartLevel(selectedLevel)}
        >
          <EmpireIcon name={levelRecord?.grudgeActive ? 'flame' : 'swords'} size={17} />
          <span>
            {levelRecord?.grudgeActive
              ? `TAKE REVENGE — LEVEL ${selectedLevel} (+60G FURY)`
              : `BATTLE — LEVEL ${selectedLevel}${spec.isBossLevel ? ' (BOSS)' : ''}`}
          </span>
        </button>
      </div>
    </div>
  );
}

export default WarRoomScreen;
