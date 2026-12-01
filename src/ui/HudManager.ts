import { DEFAULT_TUNING, RoomPlayerInfo, SLOT_COLORS, VehicleTelemetry, VehicleTuning } from '../types';
import { SharedGhostInfo } from '../net/SharedGhost';

const TUNING_STORAGE_KEY = 'tm_stadium_tuning_v1';
const COLOR_STORAGE_KEY = 'tm_stadium_car_color_v1';

export interface HudCallbacks {
  onCreateRoom: () => void;
  onJoinRoom: (code: string) => void;
  onLeaveRoom: () => void;
  onStartRace: () => void;
  onNameChange: (name: string) => void;
  onColorChange: (hexColor: string) => void;
  onToggleMute: () => boolean;
  onRestartLap: () => void;
  onTuningChange: (tuning: VehicleTuning) => void;
  onShowLeaderboard: () => void;
  onShareGhost: () => void;
  onToggleSharedGhost: () => void;
  onCloseSharedGhost: () => void;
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
  private readonly btnToggleSharedGhost = document.getElementById('btn-toggle-shared-ghost')!;
  private readonly btnCloseSharedGhost = document.getElementById('btn-close-shared-ghost')!;
  private readonly splitToastEl = document.getElementById('split-toast')!;
  private readonly countdownEl = document.getElementById('countdown-banner')!;
  private readonly pbTimeEl = document.getElementById('pb-time')!;
  private readonly btnShareGhost = document.getElementById('btn-share-ghost')!;
  private readonly camLabelEl = document.getElementById('cam-label')!;
  private readonly btnMute = document.getElementById('btn-mute')!;
  private readonly btnHelp = document.getElementById('btn-help')!;
  private readonly helpPanel = document.getElementById('help-panel')!;
  private readonly btnHelpClose = document.getElementById('btn-help-close')!;

  private readonly netStatusEl = document.getElementById('net-status')!;
  private readonly playerNameInput = document.getElementById('player-name') as HTMLInputElement;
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

  private splitHideTimer: number | null = null;
  private isHostCache = false;
  private roomCodeCache: string | null = null;
  private canShareGhostCache = false;
  private currentTuning: VehicleTuning = { ...DEFAULT_TUNING };

  constructor(callbacks: HudCallbacks) {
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
    const btnCloseFinish = document.getElementById('btn-close-finish')!;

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

    btnCloseFinish.addEventListener('click', () => {
      blurBtn(btnCloseFinish);
      this.hideFinishModal();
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

    this.btnToggleSharedGhost.addEventListener('click', () => {
      blurBtn(this.btnToggleSharedGhost);
      callbacks.onToggleSharedGhost();
    });

    this.btnCloseSharedGhost.addEventListener('click', () => {
      blurBtn(this.btnCloseSharedGhost);
      callbacks.onCloseSharedGhost();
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
    this.speedNumEl.textContent = String(Math.round(t.speedKmh));
    this.gearEl.textContent = String(t.gear);
    this.lapTimerEl.textContent = formatTimeMs(lapTimeMs);
    this.cpBadgeEl.textContent = `CP ${cpCount} / ${totalCps}`;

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

  public showSplit(deltaMs: number | null, cpLabel: string): void {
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

    if (deltaMs === null) {
      this.splitToastEl.textContent = `${cpLabel} CHECKPOINT`;
      this.splitToastEl.classList.add('neutral');
    } else {
      const sec = deltaMs / 1000;
      const sign = sec >= 0 ? '+' : '';
      this.splitToastEl.textContent = `${cpLabel}  ${sign}${sec.toFixed(3)}s`;
      this.splitToastEl.classList.add(sec <= 0 ? 'faster' : 'slower');
    }

    this.splitHideTimer = window.setTimeout(() => {
      this.splitToastEl.classList.add('hidden');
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

  public setCameraLabel(mode: 'chase' | 'bumper'): void {
    this.camLabelEl.textContent = mode === 'chase' ? '跟车' : '车头';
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
      return;
    }

    this.roomLobbyControls.classList.add('hidden');
    this.roomActiveControls.classList.remove('hidden');
    this.displayRoomCodeEl.textContent = roomCode;
    this.btnStartRace.classList.toggle('hidden', !isHost);
    this.btnFinishSync.classList.toggle('hidden', !isHost);

    this.playerListEl.innerHTML = '';
    for (const p of players) {
      const li = document.createElement('li');
      const dot = document.createElement('span');
      dot.className = 'player-dot';
      dot.style.background = p.color;

      const name = document.createElement('span');
      name.textContent = `${p.slot + 1}P ${p.name}${p.id === localId ? ' (你)' : ''}${p.isHost ? ' [房主]' : ''}`;

      const time = document.createElement('span');
      time.className = 'player-time';
      time.textContent = p.finishTimeMs !== null ? formatTimeMs(p.finishTimeMs) : `CP ${p.cpIndex}`;

      li.append(dot, name, time);
      this.playerListEl.appendChild(li);
    }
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
