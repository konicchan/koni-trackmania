import {
  CupConfig,
  CupFinishRule,
  CupMapRotation,
  CupState,
  DEFAULT_CUP_CONFIG,
  DEFAULT_TUNING,
  INPUT_MASK_A,
  INPUT_MASK_D,
  INPUT_MASK_S,
  INPUT_MASK_W,
  parsePointsPerRank,
  RoomPlayerInfo,
  SLOT_COLORS,
  VehicleTelemetry,
  VehicleTuning,
} from '../types';
import { SharedGhostInfo } from '../net/SharedGhost';
import { ReplayCameraMode } from '../scene/ReplayController';
import { isValidTrackId, TRACK_PRESETS, TrackId } from '../track/TrackRegistry';

const TUNING_STORAGE_KEY = 'tm_stadium_tuning_v1';
const COLOR_STORAGE_KEY = 'tm_stadium_car_color_v1';

export interface HudCallbacks {
  onCreateRoom: () => void;
  onJoinRoom: (code: string) => void;
  onLeaveRoom: () => void;
  onStartRace: () => void;
  onNameChange: (name: string) => void;
  onColorChange: (hexColor: string) => void;
  onTrackChange: (trackId: TrackId) => void;
  onTogglePbGhost: () => boolean;
  onToggleInputOverlay: () => boolean;
  onStartReplay: () => void;
  onReplayTogglePlay: () => boolean;
  onReplaySeek: (frac: number) => void;
  onReplaySpeed: (speed: 0.5 | 1) => void;
  onReplayCamera: (mode: ReplayCameraMode) => void;
  onReplayExit: () => void;
  onToggleMute: () => boolean;
  onRestartLap: () => void;
  onTuningChange: (tuning: VehicleTuning) => void;
  onShowLeaderboard: () => void;
  onShareGhost: () => void;
  onCompareSharedGhost: () => void;
  onCompareTargetChange: (target: 'pb' | 'shared') => void;
  onToggleSharedGhost: () => void;
  onCloseSharedGhost: () => void;
  onCupConfigChange: (partial: Partial<CupConfig>) => void;
  onStartCup: () => void;
  onForceEndCupRound: () => void;
  onResetCup: () => void;
}

export interface SpectateHudInfo {
  name: string;
  color: string;
  rank: number;
  total: number;
  speedKmh: number;
}

export function formatTimeMs(ms: number): string {
  const clamped = Math.max(0, ms);
  const mins = Math.floor(clamped / 60000);
  const secs = Math.floor((clamped % 60000) / 1000);
  const millis = Math.floor(clamped % 1000);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(millis).padStart(3, '0')}`;
}

export class HudManager {
  private readonly speedoCluster = document.getElementById('speedo-cluster')!;
  private readonly speedNumEl = document.getElementById('speed-num')!;
  private readonly gearEl = document.getElementById('gear-display')!;
  private readonly rpmBarsWrap = document.getElementById('rpm-bars')!;
  private readonly rpmSegments: HTMLSpanElement[] = [];

  private readonly badgeDrift = document.getElementById('badge-drift')!;
  private readonly badgeBoost = document.getElementById('badge-boost')!;
  private readonly badgeAirbrake = document.getElementById('badge-airbrake')!;

  private readonly lapTimerEl = document.getElementById('lap-timer')!;
  private readonly cpBadgeEl = document.getElementById('cp-badge')!;
  private readonly practiceBadgeEl = document.getElementById('practice-badge')!;
  private readonly sharedGhostBanner = document.getElementById('shared-ghost-banner')!;
  private readonly sharedGhostDot = document.getElementById('shared-ghost-dot')!;
  private readonly sharedGhostText = document.getElementById('shared-ghost-text')!;
  private readonly btnCompareSharedGhost = document.getElementById('btn-compare-shared-ghost')!;
  private readonly btnToggleSharedGhost = document.getElementById('btn-toggle-shared-ghost')!;
  private readonly btnCloseSharedGhost = document.getElementById('btn-close-shared-ghost')!;
  private readonly splitToastEl = document.getElementById('split-toast')!;
  private readonly countdownEl = document.getElementById('countdown-banner')!;
  private readonly pbTimeEl = document.getElementById('pb-time')!;
  private readonly btnShareGhost = document.getElementById('btn-share-ghost')!;
  private readonly btnTogglePbGhost = document.getElementById('btn-toggle-pb-ghost')!;
  private readonly btnToggleInputOverlay = document.getElementById('btn-toggle-input-overlay')!;
  private readonly camLabelEl = document.getElementById('cam-label');

  // Input Overlay (Left-Docked below room panel, Scheme C — Ghost comparison only)
  private readonly inputOverlayRow = document.getElementById('input-overlay-row')!;
  private readonly inputPadPb = document.getElementById('input-pad-pb')!;
  private readonly inputPadShared = document.getElementById('input-pad-shared')!;
  private readonly inputDotShared = document.getElementById('input-dot-shared')!;
  private readonly inputLabelShared = document.getElementById('input-label-shared')!;
  private readonly padKeysPb: Record<'w' | 'a' | 's' | 'd', HTMLElement>;
  private readonly padKeysShared: Record<'w' | 'a' | 's' | 'd', HTMLElement>;

  private cpSplitTimer: number | null = null;
  private cpSplitActive = false;
  private lastCpCount = 0;
  private lastTotalCps = 4;

  // Replay Control Bar UI
  private readonly replayBar = document.getElementById('replay-bar')!;
  private readonly btnReplayPlay = document.getElementById('btn-replay-play')!;
  private readonly replayTimeEl = document.getElementById('replay-time')!;
  private readonly replaySeekInput = document.getElementById('replay-seek') as HTMLInputElement;
  private readonly replaySpeedBtns: HTMLButtonElement[] = Array.from(
    document.querySelectorAll<HTMLButtonElement>('#replay-speed-group .replay-pill')
  );
  private readonly replayCamBtns: HTMLButtonElement[] = Array.from(
    document.querySelectorAll<HTMLButtonElement>('#replay-cam-group .replay-pill')
  );
  private readonly btnReplayExit = document.getElementById('btn-replay-exit')!;
  private readonly btnFinishReplay = document.getElementById('btn-finish-replay')!;
  private readonly btnMute = document.getElementById('btn-mute')!;
  private readonly btnHelp = document.getElementById('btn-help')!;
  private readonly helpPanel = document.getElementById('help-panel')!;
  private readonly btnHelpClose = document.getElementById('btn-help-close')!;

  private readonly roomPanel = document.getElementById('room-panel')!;
  private readonly netStatusEl = document.getElementById('net-status')!;
  private readonly playerNameInput = document.getElementById('player-name') as HTMLInputElement;
  private readonly trackSelect = document.getElementById('track-select') as HTMLSelectElement;
  private readonly roomLobbyControls = document.getElementById('room-lobby-controls')!;
  private readonly roomActiveControls = document.getElementById('room-active-controls')!;
  private readonly displayRoomCodeEl = document.getElementById('display-room-code')!;
  private readonly inputRoomCode = document.getElementById('input-room-code') as HTMLInputElement;
  private readonly playerListEl = document.getElementById('player-list')!;
  private readonly btnStartRace = document.getElementById('btn-start-race')!;

  private readonly finishModal = document.getElementById('finish-modal')!;
  private readonly finishTimeEl = document.getElementById('finish-personal-time')!;
  private readonly finishNewPbEl = document.getElementById('finish-new-pb')!;
  private readonly finishPracticeNoteEl = document.getElementById('finish-practice-note')!;
  private readonly finishGhostDeltaEl = document.getElementById('finish-ghost-delta')!;
  private readonly btnFinishShareGhost = document.getElementById('btn-finish-share-ghost')!;
  private readonly rankTbody = document.getElementById('rank-tbody')!;
  private readonly btnFinishSync = document.getElementById('btn-finish-sync')!;

  // Color Picker UI
  private readonly colorSwatches: HTMLButtonElement[] = [];
  private readonly colorCustomInput = document.getElementById('color-custom') as HTMLInputElement;

  // Tuning UI
  private readonly btnTuning = document.getElementById('btn-tuning')!;
  private readonly tuningPanel = document.getElementById('tuning-panel')!;
  private readonly btnTuningReset = document.getElementById('btn-tuning-reset')!;
  private readonly sliderSteer = document.getElementById('tune-steer') as HTMLInputElement;
  private readonly sliderDrift = document.getElementById('tune-drift') as HTMLInputElement;
  private readonly sliderSpeed = document.getElementById('tune-speed') as HTMLInputElement;
  private readonly sliderGravity = document.getElementById('tune-gravity') as HTMLInputElement;
  private readonly valSteer = document.getElementById('val-tune-steer')!;
  private readonly valDrift = document.getElementById('val-tune-drift')!;
  private readonly valSpeed = document.getElementById('val-tune-speed')!;
  private readonly valGravity = document.getElementById('val-tune-gravity')!;

  // Spectator Bar UI
  private readonly spectateBar = document.getElementById('spectate-bar')!;
  private readonly spectateDot = document.getElementById('spectate-dot')!;
  private readonly spectateName = document.getElementById('spectate-name')!;
  private readonly spectateRank = document.getElementById('spectate-rank')!;
  private readonly spectateSpeed = document.getElementById('spectate-speed')!;
  private readonly btnShowLeaderboard = document.getElementById('btn-show-leaderboard')!;

  // Custom Cup Mode UI (Scheme B Setup Modal + Scheme A Broadcast Settlement/Podium)
  private readonly cupSummaryText = document.getElementById('cup-summary-text')!;
  private readonly btnOpenCupSetup = document.getElementById('btn-open-cup-setup') as HTMLButtonElement;
  private readonly cupLiveActions = document.getElementById('cup-live-actions')!;
  private readonly btnForceEndRound = document.getElementById('btn-force-end-round') as HTMLButtonElement;
  private readonly btnResetCup = document.getElementById('btn-reset-cup') as HTMLButtonElement;

  private readonly cupSetupModal = document.getElementById('cup-setup-modal')!;
  private readonly btnCloseCupSetup = document.getElementById('btn-close-cup-setup') as HTMLButtonElement;
  private readonly btnCupSetupCancel = document.getElementById('btn-cup-setup-cancel') as HTMLButtonElement;
  private readonly cupRoleBadge = document.getElementById('cup-role-badge')!;
  private readonly cupRoundsInput = document.getElementById('cup-rounds') as HTMLInputElement;
  private readonly cupLapsInput = document.getElementById('cup-laps') as HTMLInputElement;
  private readonly cupPointsInput = document.getElementById('cup-points') as HTMLInputElement;
  private readonly cupPresetButtons: HTMLButtonElement[] = Array.from(
    document.querySelectorAll<HTMLButtonElement>('#cup-setup-modal .cup-preset-btn')
  );
  private readonly cupRuleCards: HTMLButtonElement[] = Array.from(
    document.querySelectorAll<HTMLButtonElement>('#cup-rule-cards .cup-rule-card')
  );
  private readonly cupRotationCards: HTMLButtonElement[] = Array.from(
    document.querySelectorAll<HTMLButtonElement>('#cup-rotation-cards .cup-rule-card')
  );
  private readonly cupCountdownRow = document.getElementById('cup-countdown-row')!;
  private readonly cupCountdownSecInput = document.getElementById('cup-countdown-sec') as HTMLInputElement;
  private readonly btnCupRoundsDec = document.getElementById('btn-cup-rounds-dec') as HTMLButtonElement;
  private readonly btnCupRoundsInc = document.getElementById('btn-cup-rounds-inc') as HTMLButtonElement;
  private readonly btnCupLapsDec = document.getElementById('btn-cup-laps-dec') as HTMLButtonElement;
  private readonly btnCupLapsInc = document.getElementById('btn-cup-laps-inc') as HTMLButtonElement;
  private readonly btnCupCdDec = document.getElementById('btn-cup-cd-dec') as HTMLButtonElement;
  private readonly btnCupCdInc = document.getElementById('btn-cup-cd-inc') as HTMLButtonElement;
  private readonly btnStartCup = document.getElementById('btn-start-cup') as HTMLButtonElement;

  private readonly cupProgressBadge = document.getElementById('cup-progress-badge')!;
  private readonly cupFinishCountdownEl = document.getElementById('cup-finish-countdown')!;
  private readonly cupFinishCountdownSecEl = document.getElementById('cup-finish-countdown-sec')!;

  private readonly cupModal = document.getElementById('cup-modal')!;
  private readonly cupBroadcastCard = this.cupModal.querySelector('.cup-broadcast-card')!;
  private readonly cupModalIcon = document.getElementById('cup-modal-icon')!;
  private readonly cupModalEyebrow = document.getElementById('cup-modal-eyebrow')!;
  private readonly cupModalTitle = document.getElementById('cup-modal-title')!;
  private readonly cupNextTimerBox = document.getElementById('cup-next-timer-box')!;
  private readonly cupNextSecEl = document.getElementById('cup-next-sec')!;
  private readonly cupFinalPill = document.getElementById('cup-final-pill')!;
  private readonly cupInstantAlert = document.getElementById('cup-instant-alert')!;
  private readonly cupPodium = document.getElementById('cup-podium')!;
  private readonly cupRankList = document.getElementById('cup-rank-list')!;
  private readonly cupNextFooter = document.getElementById('cup-next-footer')!;
  private readonly cupNextHint = document.getElementById('cup-next-hint')!;
  private readonly cupNextBar = document.getElementById('cup-next-bar')!;
  private readonly cupPodiumActions = document.getElementById('cup-podium-actions')!;
  private readonly btnCupPlayAgain = document.getElementById('btn-cup-play-again') as HTMLButtonElement;
  private readonly btnCupBackFree = document.getElementById('btn-cup-back-free') as HTMLButtonElement;
  private readonly btnCupCloseModal = document.getElementById('btn-cup-close-modal') as HTMLButtonElement;

  private splitHideTimer: number | null = null;
  private isHostCache = false;
  private roomCodeCache: string | null = null;
  private canShareGhostCache = false;
  private currentTuning: VehicleTuning = { ...DEFAULT_TUNING };
  private cupStateCache: CupState = {
    active: false,
    phase: 'idle',
    config: { ...DEFAULT_CUP_CONFIG, pointsPerRank: [...DEFAULT_CUP_CONFIG.pointsPerRank] },
    currentRound: 0,
    totals: {},
    roundResults: [],
    finishCountdownEndsAt: null,
    firstFinisherName: null,
    instantEndedByName: null,
    nextRoundAtEpoch: null,
  };

  constructor(callbacks: HudCallbacks) {
    const grabPadKeys = (pad: HTMLElement): Record<'w' | 'a' | 's' | 'd', HTMLElement> => ({
      w: pad.querySelector<HTMLElement>('[data-k="w"]')!,
      a: pad.querySelector<HTMLElement>('[data-k="a"]')!,
      s: pad.querySelector<HTMLElement>('[data-k="s"]')!,
      d: pad.querySelector<HTMLElement>('[data-k="d"]')!,
    });
    this.padKeysPb = grabPadKeys(this.inputPadPb);
    this.padKeysShared = grabPadKeys(this.inputPadShared);

    for (let i = 0; i < 18; i++) {
      const seg = document.createElement('span');
      seg.className = 'rpm-seg';
      this.rpmBarsWrap.appendChild(seg);
      this.rpmSegments.push(seg);
    }

    const blurBtn = (el: HTMLElement) => el.blur();

    const btnCreate = document.getElementById('btn-create-room')!;
    const btnJoin = document.getElementById('btn-join-room')!;
    const btnCopy = document.getElementById('btn-copy-code')!;
    const btnLeave = document.getElementById('btn-leave-room')!;
    const btnRestart = document.getElementById('btn-restart-lap')!;

    this.netStatusEl.addEventListener('click', () => {
      blurBtn(this.netStatusEl);
      this.roomPanel.classList.toggle('collapsed');
    });

    btnCreate.addEventListener('click', () => {
      blurBtn(btnCreate);
      callbacks.onCreateRoom();
    });

    btnJoin.addEventListener('click', () => {
      blurBtn(btnJoin);
      callbacks.onJoinRoom(this.inputRoomCode.value);
    });

    this.inputRoomCode.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        this.inputRoomCode.blur();
        callbacks.onJoinRoom(this.inputRoomCode.value);
      }
    });

    btnCopy.addEventListener('click', () => {
      blurBtn(btnCopy);
      if (this.roomCodeCache) {
        const inviteUrl = `${window.location.origin}${window.location.pathname}?room=${this.roomCodeCache}`;
        btnCopy.dataset.lastCopiedUrl = inviteUrl;
        if (navigator.clipboard?.writeText) {
          navigator.clipboard.writeText(inviteUrl).catch(() => {});
        } else {
          const ta = document.createElement('textarea');
          ta.value = inviteUrl;
          ta.style.position = 'fixed';
          ta.style.opacity = '0';
          document.body.appendChild(ta);
          ta.select();
          try {
            document.execCommand('copy');
          } catch {
            // ignore
          }
          ta.remove();
        }
        btnCopy.textContent = '已复制链接';
        setTimeout(() => {
          btnCopy.textContent = '复制链接';
        }, 1500);
      }
    });

    btnLeave.addEventListener('click', () => {
      blurBtn(btnLeave);
      callbacks.onLeaveRoom();
    });

    this.btnStartRace.addEventListener('click', () => {
      blurBtn(this.btnStartRace);
      callbacks.onStartRace();
    });

    this.btnFinishSync.addEventListener('click', () => {
      blurBtn(this.btnFinishSync);
      this.hideFinishModal();
      callbacks.onStartRace();
    });

    btnRestart.addEventListener('click', () => {
      blurBtn(btnRestart);
      this.hideFinishModal();
      callbacks.onRestartLap();
    });

    this.btnShowLeaderboard.addEventListener('click', () => {
      blurBtn(this.btnShowLeaderboard);
      callbacks.onShowLeaderboard();
    });

    this.btnShareGhost.addEventListener('click', () => {
      blurBtn(this.btnShareGhost);
      callbacks.onShareGhost();
    });

    this.btnFinishShareGhost.addEventListener('click', () => {
      blurBtn(this.btnFinishShareGhost);
      callbacks.onShareGhost();
    });

    this.btnCompareSharedGhost.addEventListener('click', () => {
      blurBtn(this.btnCompareSharedGhost);
      callbacks.onCompareSharedGhost();
    });

    this.inputPadPb.addEventListener('click', () => {
      callbacks.onCompareTargetChange('pb');
    });
    this.inputPadShared.addEventListener('click', () => {
      callbacks.onCompareTargetChange('shared');
    });

    this.btnToggleSharedGhost.addEventListener('click', () => {
      blurBtn(this.btnToggleSharedGhost);
      callbacks.onToggleSharedGhost();
    });

    this.btnCloseSharedGhost.addEventListener('click', () => {
      blurBtn(this.btnCloseSharedGhost);
      callbacks.onCloseSharedGhost();
    });

    this.btnTogglePbGhost.addEventListener('click', () => {
      blurBtn(this.btnTogglePbGhost);
      const enabled = callbacks.onTogglePbGhost();
      this.setPbGhostEnabled(enabled);
    });

    this.btnToggleInputOverlay.addEventListener('click', () => {
      blurBtn(this.btnToggleInputOverlay);
      const enabled = callbacks.onToggleInputOverlay();
      this.setInputOverlayEnabled(enabled);
    });

    this.btnFinishReplay.addEventListener('click', () => {
      blurBtn(this.btnFinishReplay);
      this.hideFinishModal();
      callbacks.onStartReplay();
    });

    this.btnReplayPlay.addEventListener('click', () => {
      blurBtn(this.btnReplayPlay);
      const playing = callbacks.onReplayTogglePlay();
      this.btnReplayPlay.textContent = playing ? '⏸' : '▶';
    });

    this.replaySeekInput.addEventListener('input', () => {
      callbacks.onReplaySeek(Number(this.replaySeekInput.value) / 1000);
    });
    this.replaySeekInput.addEventListener('change', () => {
      this.replaySeekInput.blur();
    });

    for (const btn of this.replaySpeedBtns) {
      btn.addEventListener('click', () => {
        blurBtn(btn);
        const s = Number(btn.dataset.speed) as 0.5 | 1;
        for (const b of this.replaySpeedBtns) b.classList.toggle('active', b === btn);
        callbacks.onReplaySpeed(s);
      });
    }

    for (const btn of this.replayCamBtns) {
      btn.addEventListener('click', () => {
        blurBtn(btn);
        const mode = btn.dataset.cam as ReplayCameraMode;
        for (const b of this.replayCamBtns) b.classList.toggle('active', b === btn);
        callbacks.onReplayCamera(mode);
      });
    }

    this.btnReplayExit.addEventListener('click', () => {
      blurBtn(this.btnReplayExit);
      callbacks.onReplayExit();
    });

    this.btnMute.addEventListener('click', () => {
      blurBtn(this.btnMute);
      const muted = callbacks.onToggleMute();
      this.btnMute.textContent = muted ? '🔇 静音' : '🔊 音效';
    });

    this.playerNameInput.addEventListener('change', () => {
      callbacks.onNameChange(this.playerNameInput.value);
      this.playerNameInput.blur();
    });

    // Restrained Track Selector (populated with concise track names only)
    this.trackSelect.innerHTML = '';
    for (const preset of TRACK_PRESETS) {
      const opt = document.createElement('option');
      opt.value = preset.id;
      opt.textContent = preset.name;
      this.trackSelect.appendChild(opt);
    }
    this.trackSelect.addEventListener('change', () => {
      const val = this.trackSelect.value;
      this.trackSelect.blur();
      if (isValidTrackId(val)) {
        callbacks.onTrackChange(val);
      }
    });

    // Custom Car Color Picker (6 preset swatches + native color input, persisted to localStorage)
    const swatchNodes = document.querySelectorAll<HTMLButtonElement>('#color-picker-row .color-swatch');
    swatchNodes.forEach((btn) => this.colorSwatches.push(btn));

    const applyColor = (hex: string, save = true) => {
      const normalized = /^#[0-9a-fA-F]{6}$/.test(hex) ? hex.toUpperCase() : SLOT_COLORS[0];
      this.setSelectedColor(normalized);
      if (save) {
        try {
          localStorage.setItem(COLOR_STORAGE_KEY, normalized);
        } catch {
          // ignore
        }
      }
      callbacks.onColorChange(normalized);
    };

    for (const btn of this.colorSwatches) {
      btn.addEventListener('click', () => {
        blurBtn(btn);
        const col = btn.dataset.color ?? SLOT_COLORS[0];
        applyColor(col, true);
      });
    }

    this.colorCustomInput.addEventListener('input', () => {
      applyColor(this.colorCustomInput.value, true);
    });
    this.colorCustomInput.addEventListener('change', () => {
      applyColor(this.colorCustomInput.value, true);
      this.colorCustomInput.blur();
    });

    // Load saved custom color UI state on boot (applied to car/network by GameApp right after construction)
    try {
      const savedColor = localStorage.getItem(COLOR_STORAGE_KEY);
      if (savedColor && /^#[0-9a-fA-F]{6}$/.test(savedColor)) {
        this.setSelectedColor(savedColor.toUpperCase());
      } else {
        this.setSelectedColor(SLOT_COLORS[0]);
      }
    } catch {
      this.setSelectedColor(SLOT_COLORS[0]);
    }

    // Tuning & Help Panel toggles (mutually exclusive so top-right stays clean)
    this.btnTuning.addEventListener('click', () => {
      blurBtn(this.btnTuning);
      const willOpen = this.tuningPanel.classList.contains('hidden');
      this.tuningPanel.classList.toggle('hidden', !willOpen);
      if (willOpen) {
        this.helpPanel.classList.add('hidden');
      }
    });

    this.btnHelp.addEventListener('click', () => {
      blurBtn(this.btnHelp);
      const willOpen = this.helpPanel.classList.contains('hidden');
      this.helpPanel.classList.toggle('hidden', !willOpen);
      if (willOpen) {
        this.tuningPanel.classList.add('hidden');
      }
    });

    this.btnHelpClose.addEventListener('click', () => {
      blurBtn(this.btnHelpClose);
      this.helpPanel.classList.add('hidden');
    });

    const loadSavedTuning = (): VehicleTuning => {
      try {
        const raw = localStorage.getItem(TUNING_STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw) as Partial<VehicleTuning>;
          return {
            steeringSensitivity: Number(parsed.steeringSensitivity) || DEFAULT_TUNING.steeringSensitivity,
            driftGrip: Number(parsed.driftGrip) || DEFAULT_TUNING.driftGrip,
            topSpeed: Number(parsed.topSpeed) || DEFAULT_TUNING.topSpeed,
            gravityScale: Number(parsed.gravityScale) || DEFAULT_TUNING.gravityScale,
          };
        }
      } catch {
        // ignore invalid storage
      }
      return { ...DEFAULT_TUNING };
    };

    const syncTuningUi = (t: VehicleTuning) => {
      this.currentTuning = { ...t };
      this.sliderSteer.value = t.steeringSensitivity.toFixed(2);
      this.sliderDrift.value = t.driftGrip.toFixed(2);
      this.sliderSpeed.value = t.topSpeed.toFixed(2);
      this.sliderGravity.value = t.gravityScale.toFixed(2);
      this.valSteer.textContent = `${t.steeringSensitivity.toFixed(2)}x`;
      this.valDrift.textContent = `${t.driftGrip.toFixed(2)}x`;
      this.valSpeed.textContent = `${t.topSpeed.toFixed(2)}x`;
      this.valGravity.textContent = `${t.gravityScale.toFixed(2)}x`;
    };

    const applyAndSaveTuning = () => {
      const next: VehicleTuning = {
        steeringSensitivity: parseFloat(this.sliderSteer.value),
        driftGrip: parseFloat(this.sliderDrift.value),
        topSpeed: parseFloat(this.sliderSpeed.value),
        gravityScale: parseFloat(this.sliderGravity.value),
      };
      syncTuningUi(next);
      try {
        localStorage.setItem(TUNING_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      callbacks.onTuningChange(next);
    };

    const sliders = [this.sliderSteer, this.sliderDrift, this.sliderSpeed, this.sliderGravity];
    for (const s of sliders) {
      s.addEventListener('input', applyAndSaveTuning);
      s.addEventListener('change', () => {
        applyAndSaveTuning();
        s.blur(); // Return keyboard control immediately after releasing slider
      });
    }

    this.btnTuningReset.addEventListener('click', () => {
      blurBtn(this.btnTuningReset);
      syncTuningUi(DEFAULT_TUNING);
      try {
        localStorage.setItem(TUNING_STORAGE_KEY, JSON.stringify(DEFAULT_TUNING));
      } catch {
        // ignore
      }
      callbacks.onTuningChange({ ...DEFAULT_TUNING });
    });

    // Initialize saved tuning on load
    const initialTuning = loadSavedTuning();
    syncTuningUi(initialTuning);
    callbacks.onTuningChange(initialTuning);

    // ==================== Custom Cup Config Bindings (Scheme B Setup Modal) ====================
    this.btnOpenCupSetup.addEventListener('click', () => {
      blurBtn(this.btnOpenCupSetup);
      this.cupSetupModal.classList.remove('hidden');
    });

    const closeSetupModal = () => {
      this.cupSetupModal.classList.add('hidden');
    };
    this.btnCloseCupSetup.addEventListener('click', () => {
      blurBtn(this.btnCloseCupSetup);
      closeSetupModal();
    });
    this.btnCupSetupCancel.addEventListener('click', () => {
      blurBtn(this.btnCupSetupCancel);
      closeSetupModal();
    });
    this.cupSetupModal.addEventListener('click', (e) => {
      if (e.target === this.cupSetupModal) {
        closeSetupModal();
      }
    });
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !this.cupSetupModal.classList.contains('hidden')) {
        closeSetupModal();
      }
    });

    const commitRounds = (val: number) => {
      const clamped = Math.max(1, Math.min(20, Math.round(val)));
      this.cupRoundsInput.value = String(clamped);
      callbacks.onCupConfigChange({ totalRounds: clamped });
    };
    const commitLaps = (val: number) => {
      const clamped = Math.max(1, Math.min(10, Math.round(val)));
      this.cupLapsInput.value = String(clamped);
      callbacks.onCupConfigChange({ lapsPerRound: clamped });
    };
    const commitCountdownSec = (val: number) => {
      const clamped = Math.max(3, Math.min(120, Math.round(val)));
      this.cupCountdownSecInput.value = String(clamped);
      callbacks.onCupConfigChange({ countdownSeconds: clamped });
    };
    const commitPoints = () => {
      const parsed = parsePointsPerRank(this.cupPointsInput.value);
      this.cupPointsInput.value = parsed.join(', ');
      callbacks.onCupConfigChange({ pointsPerRank: parsed });
    };

    this.btnCupRoundsDec.addEventListener('click', () => {
      blurBtn(this.btnCupRoundsDec);
      commitRounds((Number(this.cupRoundsInput.value) || 5) - 1);
    });
    this.btnCupRoundsInc.addEventListener('click', () => {
      blurBtn(this.btnCupRoundsInc);
      commitRounds((Number(this.cupRoundsInput.value) || 5) + 1);
    });
    this.cupRoundsInput.addEventListener('change', () => {
      commitRounds(Number(this.cupRoundsInput.value) || 5);
      this.cupRoundsInput.blur();
    });

    this.btnCupLapsDec.addEventListener('click', () => {
      blurBtn(this.btnCupLapsDec);
      commitLaps((Number(this.cupLapsInput.value) || 1) - 1);
    });
    this.btnCupLapsInc.addEventListener('click', () => {
      blurBtn(this.btnCupLapsInc);
      commitLaps((Number(this.cupLapsInput.value) || 1) + 1);
    });
    this.cupLapsInput.addEventListener('change', () => {
      commitLaps(Number(this.cupLapsInput.value) || 1);
      this.cupLapsInput.blur();
    });

    for (const presetBtn of this.cupPresetButtons) {
      presetBtn.addEventListener('click', () => {
        blurBtn(presetBtn);
        const preset = presetBtn.dataset.preset ?? '1, 0';
        this.cupPointsInput.value = preset;
        commitPoints();
      });
    }

    this.cupPointsInput.addEventListener('change', () => {
      commitPoints();
      this.cupPointsInput.blur();
    });
    this.cupPointsInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        commitPoints();
        this.cupPointsInput.blur();
      }
    });

    for (const card of this.cupRuleCards) {
      card.addEventListener('click', () => {
        blurBtn(card);
        const rule = (card.dataset.rule as CupFinishRule) || 'countdown';
        for (const c of this.cupRuleCards) {
          c.classList.toggle('selected', c.dataset.rule === rule);
        }
        this.cupCountdownRow.classList.toggle('hidden', rule !== 'countdown');
        callbacks.onCupConfigChange({ finishRule: rule });
      });
    }

    for (const card of this.cupRotationCards) {
      card.addEventListener('click', () => {
        blurBtn(card);
        const rot = (card.dataset.rotation as CupMapRotation) || 'single';
        for (const c of this.cupRotationCards) {
          c.classList.toggle('selected', c.dataset.rotation === rot);
        }
        callbacks.onCupConfigChange({ mapRotation: rot });
      });
    }

    this.btnCupCdDec.addEventListener('click', () => {
      blurBtn(this.btnCupCdDec);
      commitCountdownSec((Number(this.cupCountdownSecInput.value) || 15) - 1);
    });
    this.btnCupCdInc.addEventListener('click', () => {
      blurBtn(this.btnCupCdInc);
      commitCountdownSec((Number(this.cupCountdownSecInput.value) || 15) + 1);
    });
    this.cupCountdownSecInput.addEventListener('change', () => {
      commitCountdownSec(Number(this.cupCountdownSecInput.value) || 15);
      this.cupCountdownSecInput.blur();
    });

    this.btnStartCup.addEventListener('click', () => {
      blurBtn(this.btnStartCup);
      commitPoints();
      closeSetupModal();
      callbacks.onStartCup();
    });

    this.btnForceEndRound.addEventListener('click', () => {
      blurBtn(this.btnForceEndRound);
      callbacks.onForceEndCupRound();
    });

    this.btnResetCup.addEventListener('click', () => {
      blurBtn(this.btnResetCup);
      this.hideCupModal();
      closeSetupModal();
      callbacks.onResetCup();
    });

    this.btnCupPlayAgain.addEventListener('click', () => {
      blurBtn(this.btnCupPlayAgain);
      this.hideCupModal();
      callbacks.onStartCup();
    });

    this.btnCupBackFree.addEventListener('click', () => {
      blurBtn(this.btnCupBackFree);
      this.hideCupModal();
      callbacks.onResetCup();
    });

    this.btnCupCloseModal.addEventListener('click', () => {
      blurBtn(this.btnCupCloseModal);
      this.hideCupModal();
    });
  }

  public setRoomCodeInput(code: string): void {
    this.inputRoomCode.value = code;
  }

  public getLocalPlayerName(): string {
    return this.playerNameInput.value.trim().slice(0, 12) || 'Racer';
  }

  public setCanShareGhost(canShare: boolean): void {
    this.canShareGhostCache = canShare;
    this.btnShareGhost.classList.toggle('hidden', !canShare);
    this.btnFinishShareGhost.classList.toggle('hidden', !canShare);
    this.btnFinishReplay.classList.toggle('hidden', !canShare);
  }

  public setSharedGhostBanner(info: SharedGhostInfo | null): void {
    if (!info) {
      this.sharedGhostBanner.classList.add('hidden');
      return;
    }
    this.sharedGhostDot.style.background = info.color;
    this.sharedGhostText.textContent = `👻 幽灵: ${info.name} (${formatTimeMs(info.totalTimeMs)})`;
    this.btnToggleSharedGhost.textContent = info.visible ? '隐藏' : '显示';
    this.sharedGhostBanner.classList.remove('hidden');
  }

  public setSelectedTrack(trackId: TrackId): void {
    if (this.trackSelect.value !== trackId) {
      this.trackSelect.value = trackId;
    }
  }

  public getSelectedColor(): string {
    return this.colorCustomInput.value.toUpperCase();
  }

  public setSelectedColor(hexColor: string): void {
    const upper = hexColor.toUpperCase();
    for (const btn of this.colorSwatches) {
      btn.classList.toggle('selected', (btn.dataset.color ?? '').toUpperCase() === upper);
    }
    this.colorCustomInput.value = upper;
  }

  public getCurrentTuning(): VehicleTuning {
    return { ...this.currentTuning };
  }

  public updateVehicle(t: VehicleTelemetry, lapTimeMs: number, cpCount: number, totalCps: number): void {
    this.lastCpCount = cpCount;
    this.lastTotalCps = totalCps;
    this.speedNumEl.textContent = String(Math.round(t.speedKmh));
    this.gearEl.textContent = String(t.gear);
    this.lapTimerEl.textContent = formatTimeMs(lapTimeMs);
    if (!this.cpSplitActive) {
      this.cpBadgeEl.textContent = `CP ${cpCount} / ${totalCps}`;
    }

    const normRpm = Math.max(0, Math.min(1, (t.rpm - 1100) / 7600));
    const litCount = Math.round(normRpm * this.rpmSegments.length);
    for (let i = 0; i < this.rpmSegments.length; i++) {
      const seg = this.rpmSegments[i];
      const active = i < litCount;
      seg.classList.toggle('active', active);
      seg.classList.toggle('redline', active && i >= 14);
      seg.classList.toggle('mid', active && i >= 10 && i < 14);
    }

    this.badgeDrift.classList.toggle('hidden', !t.isDrifting);
    this.badgeBoost.classList.toggle('hidden', !t.isBoosting);
    this.badgeAirbrake.classList.toggle('hidden', !t.isAirBraking);
  }

  public setSpectateHud(info: SpectateHudInfo | null): void {
    if (!info) {
      this.spectateBar.classList.add('hidden');
      this.speedoCluster.classList.remove('hidden');
      return;
    }
    this.speedoCluster.classList.add('hidden');
    this.spectateBar.classList.remove('hidden');
    this.spectateDot.style.background = info.color;
    this.spectateName.textContent = info.name;
    this.spectateRank.textContent = `#${info.rank} / ${info.total}`;
    this.spectateSpeed.textContent = `${Math.round(info.speedKmh)} KM/H`;
  }

  public setPracticeMode(active: boolean): void {
    this.practiceBadgeEl.classList.toggle('hidden', !active);
  }

  public showPracticeToast(message: string, tone: 'save' | 'load' | 'teleport' | 'warn'): void {
    if (this.splitHideTimer !== null) {
      window.clearTimeout(this.splitHideTimer);
    }
    this.splitToastEl.classList.remove(
      'hidden',
      'faster',
      'slower',
      'neutral',
      'practice-save',
      'practice-load',
      'practice-warn'
    );
    const cls = tone === 'save' ? 'practice-save' : tone === 'warn' ? 'practice-warn' : 'practice-load';
    this.splitToastEl.classList.add(cls);
    this.splitToastEl.textContent = message;
    this.splitHideTimer = window.setTimeout(() => {
      this.splitToastEl.classList.add('hidden');
    }, tone === 'warn' ? 2400 : 1800);
  }

  public showFinishBannerToast(timeMs: number, isNewPb: boolean): void {
    if (this.splitHideTimer !== null) {
      window.clearTimeout(this.splitHideTimer);
    }
    this.splitToastEl.classList.remove(
      'hidden',
      'faster',
      'slower',
      'neutral',
      'practice-save',
      'practice-load',
      'practice-warn'
    );
    this.splitToastEl.classList.add('faster');
    this.splitToastEl.textContent = `FINISH ${formatTimeMs(timeMs)}${isNewPb ? ' · NEW PB!' : ''} — 自动观战队友`;
    this.splitHideTimer = window.setTimeout(() => {
      this.splitToastEl.classList.add('hidden');
    }, 3600);
  }

  public clearCpSplit(): void {
    if (this.cpSplitTimer !== null) {
      window.clearTimeout(this.cpSplitTimer);
      this.cpSplitTimer = null;
    }
    this.cpSplitActive = false;
    this.cpBadgeEl.classList.remove('split-faster', 'split-slower');
    this.cpBadgeEl.textContent = `CP ${this.lastCpCount} / ${this.lastTotalCps}`;
  }

  public showSplit(deltaMs: number | null, _cpLabel: string): void {
    if (deltaMs === null) {
      return;
    }
    if (this.cpSplitTimer !== null) {
      window.clearTimeout(this.cpSplitTimer);
    }

    const sec = deltaMs / 1000;
    const sign = sec >= 0 ? '+' : '';
    this.cpSplitActive = true;
    this.cpBadgeEl.textContent = `${sign}${sec.toFixed(3)}s`;
    this.cpBadgeEl.classList.remove('split-faster', 'split-slower');
    this.cpBadgeEl.classList.add(sec <= 0 ? 'split-faster' : 'split-slower');

    this.cpSplitTimer = window.setTimeout(() => {
      this.cpSplitTimer = null;
      this.cpSplitActive = false;
      this.cpBadgeEl.classList.remove('split-faster', 'split-slower');
      this.cpBadgeEl.textContent = `CP ${this.lastCpCount} / ${this.lastTotalCps}`;
    }, 2400);
  }

  public showErrorToast(msg: string): void {
    if (this.splitHideTimer !== null) {
      window.clearTimeout(this.splitHideTimer);
    }
    this.splitToastEl.classList.remove(
      'hidden',
      'faster',
      'slower',
      'neutral',
      'practice-save',
      'practice-load',
      'practice-warn'
    );
    this.splitToastEl.classList.add('slower');
    this.splitToastEl.textContent = msg;
    this.splitHideTimer = window.setTimeout(() => {
      this.splitToastEl.classList.add('hidden');
    }, 3200);
  }

  public setPersonalBest(pbMs: number | null): void {
    this.pbTimeEl.textContent = pbMs !== null ? formatTimeMs(pbMs) : '--:--.---';
  }

  public setPbGhostEnabled(enabled: boolean): void {
    this.btnTogglePbGhost.classList.toggle('off', !enabled);
  }

  public setInputOverlayEnabled(enabled: boolean): void {
    this.btnToggleInputOverlay.classList.toggle('off', !enabled);
    if (!enabled) {
      this.inputOverlayRow.classList.add('hidden');
    }
  }

  private applyMaskToKeys(keys: Record<'w' | 'a' | 's' | 'd', HTMLElement>, mask: number): void {
    keys.w.classList.toggle('lit', (mask & INPUT_MASK_W) !== 0);
    keys.a.classList.toggle('lit', (mask & INPUT_MASK_A) !== 0);
    keys.s.classList.toggle('lit-brake', (mask & INPUT_MASK_S) !== 0);
    keys.d.classList.toggle('lit', (mask & INPUT_MASK_D) !== 0);
  }

  public updateInputOverlay(opts: {
    enabled: boolean;
    pb: { visible: boolean; mask: number };
    shared: { visible: boolean; name: string; color: string; mask: number };
  }): void {
    const anyVisible = opts.enabled && (opts.pb.visible || opts.shared.visible);
    this.inputOverlayRow.classList.toggle('hidden', !anyVisible);
    if (!anyVisible) return;

    this.inputPadPb.classList.toggle('hidden', !opts.pb.visible);
    if (opts.pb.visible) {
      this.inputPadPb.style.setProperty('--pad-lit', '#facc15');
      this.applyMaskToKeys(this.padKeysPb, opts.pb.mask);
    }

    this.inputPadShared.classList.toggle('hidden', !opts.shared.visible);
    if (opts.shared.visible) {
      this.inputDotShared.style.background = opts.shared.color;
      this.inputLabelShared.textContent = opts.shared.name;
      this.inputPadShared.style.setProperty('--pad-lit', opts.shared.color);
      this.applyMaskToKeys(this.padKeysShared, opts.shared.mask);
    }
  }

  public setCompareTarget(target: 'pb' | 'shared'): void {
    this.inputPadPb.classList.toggle('active-focus', target === 'pb');
    this.inputPadShared.classList.toggle('active-focus', target === 'shared');
  }

  public setReplayMode(
    active: boolean,
    speed: 0.5 | 1 = 1,
    cam: ReplayCameraMode = 'chase',
    compareMode = false,
    rivalName = ''
  ): void {
    this.replayBar.classList.toggle('hidden', !active);
    this.speedoCluster.classList.toggle('hidden', active);
    // Both solo PB replay and Compare Mode show slim horizontal glass pills centered below the top timer
    this.inputOverlayRow.classList.toggle('is-replay', active);
    this.inputOverlayRow.classList.toggle('is-compare', active && compareMode);
    this.inputPadPb.title = active && compareMode ? '点击切换主视角到自己的 PB' : '';
    this.inputPadShared.title = active && compareMode ? '点击切换主视角到对方车手' : '';
    if (!active || !compareMode) {
      this.inputPadPb.classList.remove('active-focus');
      this.inputPadShared.classList.remove('active-focus');
    } else {
      this.setCompareTarget('pb');
    }
    this.btnCompareSharedGhost.textContent = active && compareMode ? '退出对比' : '对比';
    if (active) {
      this.clearCpSplit();
      this.spectateBar.classList.add('hidden');
      this.btnReplayPlay.textContent = '⏸';
      this.cpBadgeEl.textContent = compareMode ? `PB vs ${rivalName}` : 'PB REPLAY';
      for (const b of this.replaySpeedBtns) {
        b.classList.toggle('active', Number(b.dataset.speed) === speed);
      }
      for (const b of this.replayCamBtns) {
        b.classList.toggle('active', b.dataset.cam === cam);
      }
    }
  }

  public updateReplayBar(timeMs: number, durationMs: number, playing: boolean): void {
    this.lapTimerEl.textContent = formatTimeMs(timeMs);
    this.replayTimeEl.textContent = `${formatTimeMs(timeMs)} / ${formatTimeMs(durationMs)}`;
    this.btnReplayPlay.textContent = playing ? '⏸' : '▶';
    if (document.activeElement !== this.replaySeekInput) {
      const pct = durationMs > 0 ? Math.round((timeMs / durationMs) * 1000) : 0;
      this.replaySeekInput.value = String(Math.max(0, Math.min(1000, pct)));
    }
  }

  public setCameraLabel(mode: 'chase' | 'bumper'): void {
    if (this.camLabelEl) {
      this.camLabelEl.textContent = mode === 'chase' ? '跟车' : '车头';
    }
  }

  public setCountdown(text: string | null): void {
    if (!text) {
      this.countdownEl.classList.add('hidden');
      return;
    }
    this.countdownEl.textContent = text;
    this.countdownEl.classList.remove('hidden', 'go');
    if (text === 'GO!') {
      this.countdownEl.classList.add('go');
    }
  }

  public setNetworkStatus(status: string, connected: boolean): void {
    this.netStatusEl.textContent = status;
    this.netStatusEl.classList.toggle('connected', connected);
  }

  public updateRoster(
    players: RoomPlayerInfo[],
    localId: string,
    isHost: boolean,
    roomCode: string | null
  ): void {
    this.isHostCache = isHost;
    this.roomCodeCache = roomCode;

    if (!roomCode) {
      this.roomLobbyControls.classList.remove('hidden');
      this.roomActiveControls.classList.add('hidden');
      this.btnStartRace.classList.add('hidden');
      this.btnFinishSync.classList.add('hidden');
      this.syncCupControlsUi();
      return;
    }

    this.roomLobbyControls.classList.add('hidden');
    this.roomActiveControls.classList.remove('hidden');
    this.displayRoomCodeEl.textContent = roomCode;
    this.btnStartRace.classList.toggle('hidden', !isHost || this.cupStateCache.active);
    this.btnFinishSync.classList.toggle('hidden', !isHost || this.cupStateCache.active);

    const ordered = this.cupStateCache.active
      ? [...players].sort((a, b) => {
          const pa = this.cupStateCache.totals[a.id] ?? 0;
          const pb = this.cupStateCache.totals[b.id] ?? 0;
          if (pb !== pa) return pb - pa;
          return a.slot - b.slot;
        })
      : players;

    this.playerListEl.innerHTML = '';
    for (const p of ordered) {
      const li = document.createElement('li');
      const dot = document.createElement('span');
      dot.className = 'player-dot';
      dot.style.background = p.color;

      const name = document.createElement('span');
      name.textContent = `${p.slot + 1}P ${p.name}${p.id === localId ? ' (你)' : ''}${p.isHost ? ' [房主]' : ''}`;

      const time = document.createElement('span');
      time.className = 'player-time';
      time.textContent = p.finishTimeMs !== null ? formatTimeMs(p.finishTimeMs) : `CP ${p.cpIndex}`;

      if (this.cupStateCache.active) {
        const pts = document.createElement('span');
        pts.className = 'player-pts-badge';
        pts.textContent = `${this.cupStateCache.totals[p.id] ?? 0} 分`;
        li.append(dot, name, pts, time);
      } else {
        li.append(dot, name, time);
      }
      this.playerListEl.appendChild(li);
    }

    this.syncCupControlsUi();
  }

  public updateCupState(state: CupState): void {
    this.cupStateCache = state;
    this.syncCupControlsUi();
  }

  private syncCupControlsUi(): void {
    const { config, active, phase } = this.cupStateCache;
    const isHost = this.isHostCache && this.roomCodeCache !== null;
    const canEditConfig = isHost && (!active || phase === 'podium');

    // Lock track switching for non-hosts in multiplayer rooms or during an active Cup
    const inRoomAsGuest = this.roomCodeCache !== null && !this.isHostCache;
    const cupInProgress = active && phase !== 'podium';
    this.trackSelect.disabled = inRoomAsGuest || cupInProgress;
    this.trackSelect.title = inRoomAsGuest
      ? '仅房主可切换赛道'
      : cupInProgress
      ? '杯赛进行中不可切换赛道'
      : '切换赛道';

    // Update slim room HUD cup summary text
    const ruleLabel =
      config.finishRule === 'instant'
        ? '首名即停'
        : config.finishRule === 'countdown'
        ? `${config.countdownSeconds}s关门`
        : '全员完赛';
    const rotLabel =
      config.mapRotation === 'cycle' ? '顺播5图' : config.mapRotation === 'random' ? '随机图池' : `${config.lapsPerRound}圈`;
    this.cupSummaryText.textContent = `杯赛: ${config.totalRounds}轮 · ${rotLabel} · ${ruleLabel}`;
    this.btnOpenCupSetup.textContent = canEditConfig ? '配置杯赛' : '查看赛制';

    // Modal role badge & footer buttons
    this.cupRoleBadge.textContent = isHost ? (active && phase !== 'podium' ? '比赛进行中' : '房主可编辑') : '只读同步';
    this.cupRoleBadge.classList.toggle('readonly', !isHost);
    this.btnCupSetupCancel.textContent = canEditConfig ? '稍后开始' : '关闭';
    this.btnStartCup.classList.toggle('hidden', !canEditConfig);
    const startLabel = this.btnStartCup.querySelector('span');
    if (startLabel) {
      startLabel.textContent = phase === 'podium' ? '再来一届' : '开始积分赛';
    }

    // Sync form values without disrupting active typing if focused
    if (document.activeElement !== this.cupRoundsInput) {
      this.cupRoundsInput.value = String(config.totalRounds);
    }
    if (document.activeElement !== this.cupLapsInput) {
      this.cupLapsInput.value = String(config.lapsPerRound);
    }
    if (document.activeElement !== this.cupPointsInput) {
      this.cupPointsInput.value = config.pointsPerRank.join(', ');
    }
    if (document.activeElement !== this.cupCountdownSecInput) {
      this.cupCountdownSecInput.value = String(config.countdownSeconds);
    }
    for (const card of this.cupRuleCards) {
      card.classList.toggle('selected', card.dataset.rule === config.finishRule);
      card.disabled = !canEditConfig;
    }
    for (const card of this.cupRotationCards) {
      card.classList.toggle('selected', card.dataset.rotation === config.mapRotation);
      card.disabled = !canEditConfig;
    }
    for (const presetBtn of this.cupPresetButtons) {
      presetBtn.disabled = !canEditConfig;
    }
    this.cupCountdownRow.classList.toggle('hidden', config.finishRule !== 'countdown');

    // Enable/disable inputs
    this.cupRoundsInput.disabled = !canEditConfig;
    this.cupLapsInput.disabled = !canEditConfig;
    this.cupPointsInput.disabled = !canEditConfig;
    this.cupCountdownSecInput.disabled = !canEditConfig;
    this.btnCupRoundsDec.disabled = !canEditConfig;
    this.btnCupRoundsInc.disabled = !canEditConfig;
    this.btnCupLapsDec.disabled = !canEditConfig;
    this.btnCupLapsInc.disabled = !canEditConfig;
    this.btnCupCdDec.disabled = !canEditConfig;
    this.btnCupCdInc.disabled = !canEditConfig;

    // Slim HUD active-cup controls (Host only when cup is running)
    this.cupLiveActions.classList.toggle('hidden', !(isHost && active));
    this.btnForceEndRound.classList.toggle('hidden', !(isHost && active && phase === 'racing'));
    this.btnResetCup.classList.toggle('hidden', !(isHost && active));

    // Hide free-race start button while cup is active
    this.btnStartRace.classList.toggle('hidden', !isHost || active);
    this.btnFinishSync.classList.toggle('hidden', !isHost || active);
  }

  public hideCupSetupModal(): void {
    this.cupSetupModal.classList.add('hidden');
  }

  public updateCupNextRoundTimer(remainingMs: number, totalMs = 5000): void {
    const clampedMs = Math.max(0, remainingMs);
    const pct = Math.max(0, Math.min(100, (clampedMs / Math.max(1, totalMs)) * 100));
    this.cupNextSecEl.textContent = `${(clampedMs / 1000).toFixed(1)}s`;
    this.cupNextBar.style.width = `${pct.toFixed(1)}%`;
  }

  public setCupProgress(
    currentRound: number,
    totalRounds: number,
    currentLap: number,
    totalLaps: number,
    visible: boolean
  ): void {
    if (!visible) {
      this.cupProgressBadge.classList.add('hidden');
      return;
    }
    this.cupProgressBadge.textContent = `ROUND ${currentRound}/${totalRounds} · LAP ${currentLap}/${totalLaps}`;
    this.cupProgressBadge.classList.remove('hidden');
  }

  public setCupFinishCountdown(remainingSec: number | null): void {
    if (remainingSec === null || remainingSec <= 0) {
      this.cupFinishCountdownEl.classList.add('hidden');
      return;
    }
    this.cupFinishCountdownSecEl.textContent = `${remainingSec.toFixed(1)}s`;
    this.cupFinishCountdownEl.classList.remove('hidden');
  }

  public showCupModal(state: CupState, localId: string, isFinal: boolean): void {
    this.hideFinishModal();
    this.hideCupSetupModal();

    const FLAG_SVG =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><line x1="4" y1="22" x2="4" y2="15"/></svg>';
    const TROPHY_SVG =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6"/><path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18"/><path d="M4 22h16"/><path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22"/><path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22"/><path d="M18 2H6v7a6 6 0 0 0 12 0V2Z"/></svg>';
    const CROWN_SVG =
      '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M5 16L3 5l5.5 5L12 4l3.5 6L21 5l-2 11H5zm14 3c0 .6-.4 1-1 1H6c-.6 0-1-.4-1-1v-1h14v1z"/></svg>';
    const BOLT_SVG =
      '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>';

    this.cupBroadcastCard.classList.toggle('is-final', isFinal);
    this.cupModalIcon.innerHTML = isFinal ? TROPHY_SVG : FLAG_SVG;
    if (isFinal) {
      this.cupModalEyebrow.textContent = `FINAL STANDINGS · ${state.config.totalRounds} ROUNDS`;
      this.cupModalTitle.textContent = '杯赛最终领奖台';
    } else {
      this.cupModalEyebrow.textContent = `ROUND ${state.currentRound} OF ${state.config.totalRounds} · STAGE COMPLETE`;
      this.cupModalTitle.textContent = `第 ${state.currentRound} 轮积分结算`;
    }

    this.cupNextTimerBox.classList.toggle('hidden', isFinal);
    this.cupFinalPill.classList.toggle('hidden', !isFinal);

    // Instant End alert for unfinished players (or general notice)
    const localResult = state.roundResults.find((r) => r.id === localId);
    if (state.instantEndedByName && localResult?.isDnf) {
      this.cupInstantAlert.innerHTML = `${BOLT_SVG}<span>头名已冲线（${state.instantEndedByName}），本轮自动结束</span>`;
      this.cupInstantAlert.classList.remove('hidden');
    } else if (state.instantEndedByName) {
      this.cupInstantAlert.innerHTML = `${BOLT_SVG}<span>首名冲线即结束：${state.instantEndedByName} 率先完赛</span>`;
      this.cupInstantAlert.classList.remove('hidden');
    } else {
      this.cupInstantAlert.classList.add('hidden');
    }

    // Sort standings by total points desc, then round rank asc
    const sorted = [...state.roundResults].sort((a, b) => {
      if (b.totalPoints !== a.totalPoints) return b.totalPoints - a.totalPoints;
      return a.roundRank - b.roundRank;
    });

    // Scheme A 3-Stepped Podium Stage (2nd - 1st - 3rd) for all player counts
    if (isFinal && sorted.length > 0) {
      this.cupPodium.innerHTML = '';
      const stage = document.createElement('div');
      stage.className = 'cup-stepped-podium';

      const slots = [
        { item: sorted[1] ?? null, rank: 2 },
        { item: sorted[0] ?? null, rank: 1 },
        { item: sorted[2] ?? null, rank: 3 },
      ];

      for (const entry of slots) {
        const col = document.createElement('div');
        col.className = `podium-col rank-${entry.rank}${entry.item ? '' : ' is-empty'}`;

        if (entry.rank === 1 && entry.item) {
          const crown = document.createElement('div');
          crown.className = 'podium-crown';
          crown.innerHTML = CROWN_SVG;
          col.appendChild(crown);
        }

        const driver = document.createElement('div');
        driver.className = 'podium-driver';
        if (entry.item) {
          const dot = document.createElement('span');
          dot.className = 'player-dot';
          dot.style.background = entry.item.color;
          driver.append(dot, document.createTextNode(`${entry.item.slot + 1}P ${entry.item.name}`));
        } else {
          driver.textContent = '—';
        }

        const block = document.createElement('div');
        block.className = 'podium-block';
        const num = document.createElement('span');
        num.className = 'podium-rank-num';
        num.textContent = String(entry.rank);
        const pts = document.createElement('span');
        pts.className = 'podium-pts';
        pts.textContent = entry.item ? `${entry.item.totalPoints} 分` : '—';
        block.append(num, pts);

        col.append(driver, block);
        stage.appendChild(col);
      }

      this.cupPodium.appendChild(stage);
      this.cupPodium.classList.remove('hidden');
    } else {
      this.cupPodium.classList.add('hidden');
    }

    // Card-Row Standings List
    this.cupRankList.innerHTML = '';
    sorted.forEach((r, idx) => {
      const isLocal = r.id === localId;
      const row = document.createElement('div');
      row.className = `cup-rank-row${isLocal ? ' is-local' : idx === 0 ? ' is-leader' : ''}`;

      const rankEl = document.createElement('span');
      rankEl.className = `cup-row-rank${idx === 0 ? ' r1' : idx === 1 ? ' r2' : idx === 2 ? ' r3' : ''}`;
      rankEl.textContent = String(idx + 1);

      const driverEl = document.createElement('div');
      driverEl.className = 'cup-row-driver';
      const bar = document.createElement('span');
      bar.className = 'cup-color-bar';
      bar.style.background = r.color;
      const nameEl = document.createElement('span');
      nameEl.className = 'cup-row-name';
      nameEl.textContent = `${r.slot + 1}P ${r.name}`;
      driverEl.append(bar, nameEl);
      if (isLocal) {
        const you = document.createElement('span');
        you.className = 'cup-you-badge';
        you.textContent = 'YOU';
        driverEl.appendChild(you);
      }

      const timeEl = document.createElement('div');
      timeEl.className = 'cup-row-time col-right';
      if (r.isDnf || r.finishTimeMs === null) {
        const dnf = document.createElement('span');
        dnf.className = 'cup-dnf-pill';
        dnf.textContent = 'DNF';
        timeEl.appendChild(dnf);
      } else {
        timeEl.textContent = formatTimeMs(r.finishTimeMs);
      }

      const gainWrap = document.createElement('div');
      gainWrap.className = 'col-right';
      const gainPill = document.createElement('span');
      gainPill.className = `cup-pts-pill${r.roundPoints > 0 ? ' positive' : ''}`;
      gainPill.textContent = r.roundPoints > 0 ? `+${r.roundPoints}` : '0';
      gainWrap.appendChild(gainPill);

      const totalEl = document.createElement('div');
      totalEl.className = 'cup-row-total col-right';
      totalEl.innerHTML = `${r.totalPoints}<span class="cup-row-total-unit">分</span>`;

      row.append(rankEl, driverEl, timeEl, gainWrap, totalEl);
      this.cupRankList.appendChild(row);
    });

    // Footer: 5s Progress Bar (round summary) OR Balanced Action Bar (final podium)
    this.cupNextFooter.classList.toggle('hidden', isFinal);
    if (!isFinal) {
      const nextTrackSuffix = state.nextTrackName ? ` · 下一张: ${state.nextTrackName}` : '';
      this.cupNextHint.textContent = `5 秒后自动进入第 ${state.currentRound + 1} / ${state.config.totalRounds} 轮${nextTrackSuffix}`;
      const remMs = state.nextRoundAtEpoch !== null ? Math.max(0, state.nextRoundAtEpoch - Date.now()) : 5000;
      this.updateCupNextRoundTimer(remMs, 5000);
    }

    this.cupPodiumActions.classList.toggle('hidden', !isFinal);
    const isHost = this.isHostCache && this.roomCodeCache !== null;
    this.btnCupPlayAgain.classList.toggle('hidden', !isHost);
    this.btnCupBackFree.classList.toggle('hidden', !isHost);

    this.cupModal.classList.remove('hidden');
  }

  public hideCupModal(): void {
    this.cupModal.classList.add('hidden');
  }

  public showFinishModal(
    personalTimeMs: number,
    isNewPb: boolean,
    players: RoomPlayerInfo[],
    isPracticeRun = false,
    sharedGhostCompare: { name: string; deltaMs: number } | null = null
  ): void {
    this.finishTimeEl.textContent = formatTimeMs(personalTimeMs);
    this.finishNewPbEl.classList.toggle('hidden', !isNewPb || isPracticeRun);
    this.finishPracticeNoteEl.classList.toggle('hidden', !isPracticeRun);
    this.btnFinishShareGhost.classList.toggle('hidden', !this.canShareGhostCache);
    if (sharedGhostCompare) {
      const sec = sharedGhostCompare.deltaMs / 1000;
      const faster = sec <= 0;
      const sign = sec > 0 ? '+' : '';
      this.finishGhostDeltaEl.textContent = faster
        ? `👻 快于 ${sharedGhostCompare.name} (${sign}${sec.toFixed(3)}s)`
        : `👻 慢于 ${sharedGhostCompare.name} (${sign}${sec.toFixed(3)}s)`;
      this.finishGhostDeltaEl.classList.remove('hidden', 'faster', 'slower');
      this.finishGhostDeltaEl.classList.add(faster ? 'faster' : 'slower');
    } else {
      this.finishGhostDeltaEl.classList.add('hidden');
    }
    this.btnFinishSync.classList.toggle('hidden', !(this.isHostCache && this.roomCodeCache));
    this.updateLeaderboard(players);
    this.finishModal.classList.remove('hidden');
  }

  public updateLeaderboard(players: RoomPlayerInfo[]): void {
    const sorted = [...players].sort((a, b) => {
      if (a.finishTimeMs !== null && b.finishTimeMs !== null) {
        return a.finishTimeMs - b.finishTimeMs;
      }
      if (a.finishTimeMs !== null) return -1;
      if (b.finishTimeMs !== null) return 1;
      return b.progress - a.progress;
    });

    const bestTime = sorted[0]?.finishTimeMs ?? null;
    this.rankTbody.innerHTML = '';
    sorted.forEach((p, idx) => {
      const tr = document.createElement('tr');
      const rankTd = document.createElement('td');
      rankTd.textContent = String(idx + 1);

      const nameTd = document.createElement('td');
      const dot = document.createElement('span');
      dot.className = 'player-dot';
      dot.style.background = p.color;
      nameTd.append(dot, document.createTextNode(` ${p.slot + 1}P ${p.name}`));

      const timeTd = document.createElement('td');
      timeTd.textContent =
        p.finishTimeMs !== null
          ? formatTimeMs(p.finishTimeMs)
          : `赛道进度 ${Math.round(p.progress * 100)}%`;

      const gapTd = document.createElement('td');
      if (p.finishTimeMs !== null && bestTime !== null && idx > 0) {
        gapTd.textContent = `+${((p.finishTimeMs - bestTime) / 1000).toFixed(3)}s`;
      } else {
        gapTd.textContent = idx === 0 && p.finishTimeMs !== null ? 'WIN' : '--';
      }

      tr.append(rankTd, nameTd, timeTd, gapTd);
      this.rankTbody.appendChild(tr);
    });
  }

  public hideFinishModal(): void {
    this.finishModal.classList.add('hidden');
  }
}
