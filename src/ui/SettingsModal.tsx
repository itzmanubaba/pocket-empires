import React, { useState } from 'react';
import {
  MAX_CAMPAIGN_CROWNS,
  TOTAL_CAMPAIGN_LEVELS,
  type CampaignProgress,
} from '../engine/campaign.js';
import { TAUNTS, type TauntId } from '../types/rts.js';
import { EmpireIcon } from './EmpireIcons.js';

export interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  inMatch?: boolean;
  currentLevel?: number;
  muted?: boolean;
  onToggleMute?: () => void;
  ambienceEnabled?: boolean;
  onToggleAmbience?: () => void;
  gameSpeed?: 1 | 1.5 | 2;
  onToggleSpeed?: () => void;
  showMinimap?: boolean;
  onToggleMinimap?: () => void;
  onTaunt?: (id: TauntId) => void;
  onRestartLevel?: () => void;
  onExitToLevels?: () => void;
  campaignProgress?: CampaignProgress;
  onResetCampaign?: () => void;
  onPlayTutorial?: () => void;
}

function GearGlyph({ size = 18 }: { size?: number }) {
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
        stroke="#fef3c7"
        strokeWidth="1.5"
        strokeLinejoin="round"
        fill="rgba(254,243,199,0.14)"
      />
    </svg>
  );
}

const SETTINGS_CSS = `
.pe-settings-backdrop {
  position: fixed;
  inset: 0;
  z-index: 70;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 14px;
  background: rgba(8, 12, 18, 0.56);
  backdrop-filter: blur(8px);
  -webkit-backdrop-filter: blur(8px);
  font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
  color: #f8fafc;
  user-select: none;
}
.pe-settings-backdrop *, .pe-settings-backdrop *::before, .pe-settings-backdrop *::after {
  box-sizing: border-box;
}
.pe-settings-drawer {
  width: 100%;
  max-width: 400px;
  max-height: min(88dvh, 580px);
  border-radius: 20px;
  background: rgba(14, 20, 30, 0.88);
  backdrop-filter: blur(22px);
  -webkit-backdrop-filter: blur(22px);
  border: 1px solid rgba(255, 255, 255, 0.22);
  box-shadow:
    0 24px 56px rgba(0, 0, 0, 0.62),
    inset 0 1px 0 rgba(255, 255, 255, 0.18);
  display: flex;
  flex-direction: column;
  overflow: hidden;
}
.pe-settings-serif {
  font-family: 'Cinzel', 'Palatino Linotype', 'Book Antiqua', Georgia, serif;
  letter-spacing: 0.04em;
}
.pe-settings-tabular {
  font-variant-numeric: tabular-nums;
}
.pe-settings-header {
  padding: 12px 14px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.12);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}
.pe-settings-close {
  cursor: pointer;
  width: 30px;
  height: 30px;
  border-radius: 999px;
  border: 1px solid rgba(255, 255, 255, 0.22);
  background: rgba(255, 255, 255, 0.08);
  color: #f8fafc;
  font-size: 14px;
  font-weight: 800;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}
.pe-settings-close:hover {
  background: rgba(255, 255, 255, 0.16);
}
.pe-settings-body {
  padding: 12px 14px 14px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.pe-glass-row {
  padding: 9px 11px;
  border-radius: 12px;
  background: rgba(255, 255, 255, 0.05);
  border: 1px solid rgba(255, 255, 255, 0.12);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}
.pe-glass-toggle-btn {
  cursor: pointer;
  min-width: 68px;
  padding: 5px 12px;
  border-radius: 999px;
  border: 1px solid rgba(255, 255, 255, 0.2);
  background: rgba(255, 255, 255, 0.08);
  color: #e2e8f0;
  font-size: 11.5px;
  font-weight: 800;
}
.pe-glass-toggle-on {
  background: rgba(245, 166, 35, 0.26);
  border-color: rgba(253, 224, 71, 0.6);
  color: #fef3c7;
}
.pe-action-btn {
  width: 100%;
  cursor: pointer;
  padding: 10px 12px;
  border-radius: 12px;
  border: 1px solid rgba(255, 255, 255, 0.18);
  background: rgba(255, 255, 255, 0.08);
  color: #f8fafc;
  font-size: 12.5px;
  font-weight: 800;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
}
.pe-action-btn:hover {
  background: rgba(255, 255, 255, 0.14);
}
`;

export function SettingsModal({
  open,
  onClose,
  inMatch = false,
  currentLevel = 1,
  muted = false,
  onToggleMute,
  ambienceEnabled = true,
  onToggleAmbience,
  gameSpeed = 1,
  onToggleSpeed,
  showMinimap = true,
  onToggleMinimap,
  onTaunt,
  onRestartLevel,
  onExitToLevels,
  campaignProgress,
  onResetCampaign,
  onPlayTutorial,
}: SettingsModalProps) {
  const [confirmReset, setConfirmReset] = useState(false);

  if (!open) return null;

  const clearedCount = campaignProgress
    ? Object.values(campaignProgress.levels).filter((r) => r.wins > 0).length
    : 0;
  const totalCrowns = campaignProgress?.totalCrowns ?? 0;

  return (
    <div
      className="pe-settings-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Game Settings"
      onClick={() => {
        setConfirmReset(false);
        onClose();
      }}
    >
      <style>{SETTINGS_CSS}</style>

      <div
        data-testid="settings-modal"
        className="pe-settings-drawer"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="pe-settings-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
            <GearGlyph size={18} />
            <div style={{ minWidth: 0 }}>
              <div
                className="pe-settings-serif"
                style={{ fontSize: '15px', fontWeight: 800, color: '#fef3c7', lineHeight: 1.15 }}
              >
                {inMatch ? `Battle Settings · Level ${currentLevel}` : 'Campaign Settings'}
              </div>
              <div
                className="pe-settings-tabular"
                style={{ fontSize: '11px', color: 'rgba(226, 232, 240, 0.72)' }}
              >
                {inMatch
                  ? 'Battle paused while settings are open'
                  : `${clearedCount} / ${TOTAL_CAMPAIGN_LEVELS} Levels Cleared · ${totalCrowns} / ${MAX_CAMPAIGN_CROWNS} Crowns`}
              </div>
            </div>
          </div>

          <button
            type="button"
            data-testid="settings-close-btn"
            aria-label="Close Settings"
            className="pe-settings-close"
            onClick={() => {
              setConfirmReset(false);
              onClose();
            }}
          >
            ✕
          </button>
        </div>

        <div className="pe-settings-body">
          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
            <div className="pe-glass-row">
              <div style={{ display: 'flex', flexDirection: 'column', gap: '2px', minWidth: 0 }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '7px', fontSize: '12.5px', fontWeight: 700 }}>
                  <EmpireIcon name={muted ? 'mute' : 'speaker'} size={15} />
                  <span>Sound Effects & Horns</span>
                </span>
                <span style={{ fontSize: '10px', color: 'rgba(203, 213, 225, 0.76)', lineHeight: 1.25 }}>
                  Audio alerts for enemy raids, war-horns, dragon roars & idle villagers.
                </span>
              </div>
              <button
                type="button"
                data-testid="settings-toggle-sound"
                aria-pressed={!muted}
                className={`pe-glass-toggle-btn ${!muted ? 'pe-glass-toggle-on' : ''}`}
                onClick={() => onToggleMute?.()}
              >
                <span>{muted ? 'Muted' : 'On'}</span>
              </button>
            </div>

            {onToggleAmbience && (
              <div className="pe-glass-row">
                <div style={{ display: 'flex', flexDirection: 'column', gap: '2px', minWidth: 0 }}>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: '7px', fontSize: '12.5px', fontWeight: 700 }}>
                    <EmpireIcon name="scroll" size={15} />
                    <span>Medieval Lute Ambience</span>
                  </span>
                  <span style={{ fontSize: '10px', color: 'rgba(203, 213, 225, 0.76)', lineHeight: 1.25 }}>
                    Gentle procedural tavern melody; turn off for quiet focus or podcasts.
                  </span>
                </div>
                <button
                  type="button"
                  data-testid="settings-toggle-ambience"
                  aria-pressed={ambienceEnabled && !muted}
                  className={`pe-glass-toggle-btn ${ambienceEnabled && !muted ? 'pe-glass-toggle-on' : ''}`}
                  onClick={onToggleAmbience}
                >
                  <span>{ambienceEnabled ? 'On' : 'Off'}</span>
                </button>
              </div>
            )}

            <div className="pe-glass-row">
              <div style={{ display: 'flex', flexDirection: 'column', gap: '2px', minWidth: 0 }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '7px', fontSize: '12.5px', fontWeight: 700 }}>
                  <EmpireIcon name="bolt" size={15} />
                  <span>Battle Speed</span>
                </span>
                <span style={{ fontSize: '10px', color: 'rgba(203, 213, 225, 0.76)', lineHeight: 1.25 }}>
                  Use 1.5×/2× for fast gathering & buildup; drop to 1× for river micro.
                </span>
              </div>
              <button
                type="button"
                data-testid="settings-toggle-speed"
                aria-pressed={gameSpeed > 1}
                className={`pe-glass-toggle-btn pe-settings-tabular ${gameSpeed > 1 ? 'pe-glass-toggle-on' : ''}`}
                onClick={() => onToggleSpeed?.()}
              >
                <span>{gameSpeed === 2 ? '2×' : gameSpeed === 1.5 ? '1.5×' : '1×'}</span>
              </button>
            </div>

            <div className="pe-glass-row">
              <div style={{ display: 'flex', flexDirection: 'column', gap: '2px', minWidth: 0 }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '7px', fontSize: '12.5px', fontWeight: 700 }}>
                  <EmpireIcon name="map" size={15} />
                  <span>Diamond Minimap Radar</span>
                </span>
                <span style={{ fontSize: '10px', color: 'rgba(203, 213, 225, 0.76)', lineHeight: 1.25 }}>
                  Spots cross-river enemy waves early; hide on small phones for wider view.
                </span>
              </div>
              <button
                type="button"
                data-testid="settings-toggle-minimap"
                aria-pressed={showMinimap}
                className={`pe-glass-toggle-btn ${showMinimap ? 'pe-glass-toggle-on' : ''}`}
                onClick={() => onToggleMinimap?.()}
              >
                <span>{showMinimap ? 'Shown' : 'Hidden'}</span>
              </button>
            </div>
          </div>

          {onPlayTutorial && (
            <button
              type="button"
              data-testid="settings-play-tutorial-btn"
              className="pe-action-btn"
              style={{
                background: 'linear-gradient(90deg, rgba(245, 158, 11, 0.24) 0%, rgba(217, 119, 6, 0.18) 100%)',
                borderColor: 'rgba(253, 224, 71, 0.55)',
                color: '#fef3c7',
              }}
              onClick={() => {
                onClose();
                onPlayTutorial();
              }}
            >
              <EmpireIcon name="star" size={13} />
              <span>Play 45s Interactive Onboarding Game</span>
            </button>
          )}

          {inMatch && onTaunt && (
            <div
              style={{
                padding: '9px 10px',
                borderRadius: '12px',
                background: 'rgba(255, 255, 255, 0.04)',
                border: '1px solid rgba(255, 255, 255, 0.1)',
                display: 'flex',
                flexDirection: 'column',
                gap: '6px',
              }}
            >
              <div style={{ fontSize: '10.5px', fontWeight: 800, color: '#fde68a', letterSpacing: '0.06em', textTransform: 'uppercase' }}>
                War Horn Taunts
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: '6px' }}>
                {TAUNTS.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    className="pe-action-btn"
                    style={{ padding: '7px 6px', fontSize: '11px' }}
                    onClick={() => {
                      onTaunt(t.id);
                      onClose();
                    }}
                  >
                    <EmpireIcon name="horn" size={12} />
                    <span>
                      {t.code} {t.label}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {inMatch ? (
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px', marginTop: '2px' }}>
              {onRestartLevel && (
                <button
                  type="button"
                  data-testid="settings-restart-level-btn"
                  className="pe-action-btn"
                  style={{
                    background: 'rgba(245, 166, 35, 0.2)',
                    borderColor: 'rgba(253, 224, 71, 0.5)',
                    color: '#fef3c7',
                  }}
                  onClick={() => {
                    onClose();
                    onRestartLevel();
                  }}
                >
                  <EmpireIcon name="swords" size={13} />
                  <span>Restart Lv.{currentLevel}</span>
                </button>
              )}

              {onExitToLevels && (
                <button
                  type="button"
                  data-testid="settings-exit-levels-btn"
                  className="pe-action-btn"
                  style={{
                    background: 'rgba(185, 28, 28, 0.28)',
                    borderColor: 'rgba(248, 113, 113, 0.48)',
                    color: '#fee2e2',
                  }}
                  onClick={() => {
                    onClose();
                    onExitToLevels();
                  }}
                >
                  <EmpireIcon name="retreat" size={13} />
                  <span>All 50 Levels</span>
                </button>
              )}
            </div>
          ) : (
            onResetCampaign && (
              <button
                type="button"
                data-testid="settings-reset-campaign-btn"
                className="pe-action-btn"
                style={{
                  marginTop: '2px',
                  background: confirmReset ? 'rgba(185, 28, 28, 0.42)' : 'rgba(255, 255, 255, 0.05)',
                  borderColor: confirmReset
                    ? 'rgba(248, 113, 113, 0.65)'
                    : 'rgba(255, 255, 255, 0.14)',
                  color: confirmReset ? '#fee2e2' : 'rgba(226, 232, 240, 0.82)',
                }}
                onClick={() => {
                  if (!confirmReset) {
                    setConfirmReset(true);
                    return;
                  }
                  setConfirmReset(false);
                  onResetCampaign();
                  onClose();
                }}
              >
                <EmpireIcon name="alert" size={13} />
                <span>
                  {confirmReset
                    ? 'Tap Again to Reset All 50 Levels'
                    : 'Reset Campaign Progress'}
                </span>
              </button>
            )
          )}
        </div>
      </div>
    </div>
  );
}

export default SettingsModal;
