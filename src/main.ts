import './style.css';
import * as THREE from 'three';
import { InputManager } from './input/InputManager';
import { StadiumTrack } from './track/StadiumTrack';
import { EndlessTrackManager } from './track/EndlessTrackManager';
import {
  computeBiomeBlend,
  DEFAULT_TRACK_ID,
  ENDLESS_TRACK_ID,
  getTrackPreset,
  isEndlessTrackId,
  isValidTrackId,
  TrackId,
} from './track/TrackRegistry';
import { buildTrackVisuals } from './track/TrackMeshBuilder';
import { TrackCollider } from './physics/TrackCollider';
import { FIXED_DT, VehicleLockMode, VehiclePhysics, VehiclePhysicsSnapshot } from './physics/VehiclePhysics';
import { StadiumEnvironment } from './scene/StadiumEnvironment';
import { CarMesh } from './scene/CarMesh';
import { CameraController } from './scene/CameraController';
import { ReplayController } from './scene/ReplayController';
import { EffectsManager } from './scene/EffectsManager';
import { PracticeMarker } from './scene/PracticeMarker';
import { SoundEngine } from './audio/SoundEngine';
import { NetworkManager } from './net/NetworkManager';
import { RemoteGhost } from './net/RemoteGhost';
import { PbGhostPlayer, PbGhostRecorder } from './net/PbGhost';
import { SharedGhostPlayer } from './net/SharedGhost';
import { decodeSharedGhost, encodeSharedGhost } from './net/GhostShareCodec';
import { formatTimeMs, HudManager } from './ui/HudManager';
import { MinimapRenderer, MinimapRival } from './ui/MinimapRenderer';
import {
  applySaveBackup,
  buildBackupFilename,
  buildSaveBackup,
  ENDLESS_DIFFICULTY_STORAGE_KEY,
  ExportBackupOptions,
  getPbSplitsStorageKey,
  getPbTimeStorageKey,
  ImportBackupOptions,
  ImportBackupResult,
  INPUT_OVERLAY_ENABLED_KEY,
  inspectLocalSaveSummary,
  MINIMAP_ENABLED_KEY,
  PB_GHOST_ENABLED_KEY,
  readEndlessBestDistance,
  SaveBackupV1,
  TRACK_STORAGE_KEY,
  writeEndlessBestDistance,
} from './storage/SaveBackup';
import {
  CupState,
  DEFAULT_CUP_CONFIG,
  DEFAULT_ENDLESS_DIFFICULTY,
  ENDLESS_DIFFICULTY_PRESETS,
  EndlessDifficultyId,
  EndlessDifficultyPreset,
  isValidEndlessDifficulty,
  packInputMask,
  RoomPlayerInfo,
  SLOT_COLORS,
  STATE_FLAG_BOOSTING,
  STATE_FLAG_BRAKING,
  STATE_FLAG_DRIFTING,
} from './types';

interface PracticeSnapshot {
  physics: VehiclePhysicsSnapshot;
  activeCpIndex: number;
  lapTimeMs: number;
  timerRunning: boolean;
  currentSplits: number[];
  lastHintSampleIdx: number;
  currentProgress: number;
  wasBoosting: boolean;
}

function generateRandomSeed(): number {
  return ((Math.random() * 0xffffffff) >>> 0) || 1;
}

class GameApp {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private currentTrackId: TrackId;
  private track: StadiumTrack;
  private trackVisuals: ReturnType<typeof buildTrackVisuals> | null = null;
  private endlessManager: EndlessTrackManager | null = null;
  private collider: TrackCollider;
  private readonly physics: VehiclePhysics;
  private readonly environment: StadiumEnvironment;
  private readonly carMesh: CarMesh;
  private readonly camController: CameraController;
  private readonly replayController = new ReplayController();
  private readonly replayPos = new THREE.Vector3();
  private readonly replayQuat = new THREE.Quaternion();
  private readonly replaySharedPos = new THREE.Vector3();
  private readonly replaySharedQuat = new THREE.Quaternion();
  private readonly effects: EffectsManager;
  private readonly practiceMarker: PracticeMarker;
  private readonly sound: SoundEngine;
  private readonly hud: HudManager;
  private readonly minimap: MinimapRenderer;
  private readonly minimapFwd = new THREE.Vector3();
  private readonly minimapRivals: MinimapRival[] = [];
  private readonly network: NetworkManager;
  private readonly input: InputManager;
  private readonly nameplateRoot = document.getElementById('nameplates')!;

  private readonly ghosts = new Map<string, RemoteGhost>();
  private readonly pbRecorder = new PbGhostRecorder();
  private readonly pbGhost: PbGhostPlayer;
  private readonly sharedGhost: SharedGhostPlayer;
  private localColor: string = SLOT_COLORS[0];

  // Race state
  private lapTimeMs = 0;
  private prevLapTimeMs = 0;
  private timerRunning = false;
  private finished = false;
  private lastFinishIsNewPb = false;
  private activeCpIndex = 0;
  private lastHintSampleIdx = 0;
  private currentProgress = 0;
  private currentSplits: number[] = [];
  private pbTimeMs: number | null = null;
  private pbSplits: number[] = [];
  private pbGhostEnabled = true;
  private inputOverlayEnabled = false;
  private minimapEnabled = true;

  // Practice Mode state (Quicksave/Quickload & PB pollution protection)
  private savedPracticeState: PracticeSnapshot | null = null;
  private isPracticeRun = false;

  // Spectator state (auto-activated on finish when teammates are still racing)
  private spectateTargetId: string | null = null;

  // Endless Survival Mode state
  private endlessDifficulty: EndlessDifficultyId = DEFAULT_ENDLESS_DIFFICULTY;
  private endlessSeed = 1;
  private endlessStartOffsetS = 0;
  private endlessRemainingMs = ENDLESS_DIFFICULTY_PRESETS[DEFAULT_ENDLESS_DIFFICULTY].initialTimeMs;
  private endlessMaxDistance = 0;
  private endlessCpCount = 0;
  private endlessNextCpIdx = 1;
  private endlessRespawnCpIdx = 0;
  private endlessLastCpSpeed = 0;
  private readonly endlessPrevPos = new THREE.Vector3();
  private endlessHasPrevPos = false;
  private readonly cpPrevRelVec = new THREE.Vector3();
  private endlessActiveChunkIdx = 0;
  private endlessLastBiomeIdx = 0;
  private endlessBestDistance: number | null = null;
  private endlessLastFinishIsNewBest = false;
  private endlessLastWarnSec = 5;
  private endlessCurrentBiomeName = '经典白昼';
  private endlessCurrentSpeedScale = 1.0;
  private readonly endlessAccentA = new THREE.Color();
  private readonly endlessAccentB = new THREE.Color();
  private readonly cpRelVec = new THREE.Vector3();

  private get isEndlessMode(): boolean {
    return isEndlessTrackId(this.currentTrackId);
  }

  private get endlessPreset(): EndlessDifficultyPreset {
    return ENDLESS_DIFFICULTY_PRESETS[this.endlessDifficulty];
  }

  // Custom Cup / Rounds Points Mode local lap state
  private cupState: CupState = {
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
  private cupCurrentLap = 1;
  private cupLapStartMs = 0;
  private cupLapTimesMs: number[] = [];

  private countdownRemaining = 0;
  private countdownPhase = -1;
  private controlsLocked = false;
  private wasBoosting = false;

  // Fixed-timestep loop state
  private lastFrameTime = performance.now();
  private accumulator = 0;
  private readonly interpPos = new THREE.Vector3();
  private readonly interpQuat = new THREE.Quaternion();

  constructor() {
    const initialTrackId = this.resolveInitialTrackId();
    this.currentTrackId = initialTrackId;
    const bootEndless = isEndlessTrackId(initialTrackId);
    this.endlessDifficulty = this.loadEndlessDifficultyFromStorage();
    this.endlessRemainingMs = this.endlessPreset.initialTimeMs;
    this.loadEndlessBestFromStorage();
    if (!bootEndless) {
      this.loadTrackPbFromStorage(initialTrackId);
    }
    try {
      const savedGhostPref = localStorage.getItem(PB_GHOST_ENABLED_KEY);
      if (savedGhostPref === '0') this.pbGhostEnabled = false;
      const savedInputPref = localStorage.getItem(INPUT_OVERLAY_ENABLED_KEY);
      if (savedInputPref === '1') this.inputOverlayEnabled = true;
      const savedMinimapPref = localStorage.getItem(MINIMAP_ENABLED_KEY);
      if (savedMinimapPref === '0') this.minimapEnabled = false;
    } catch {
      // ignore
    }

    // Three.js Renderer, Scene & Camera
    const container = document.getElementById('app')!;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(65, window.innerWidth / window.innerHeight, 0.25, 3400);

    // Track & Physics (boot either standard StadiumTrack or Endless Survival mode)
    const standardTrackId = bootEndless ? DEFAULT_TRACK_ID : initialTrackId;
    this.track = new StadiumTrack(standardTrackId);

    this.minimap = new MinimapRenderer(
      document.getElementById('minimap-wrap')!,
      document.getElementById('minimap-canvas') as HTMLCanvasElement,
      this.track
    );
    this.minimap.setVisible(this.minimapEnabled);

    if (bootEndless) {
      this.trackVisuals = null;
      this.collider = new TrackCollider();
      const initialBlend = computeBiomeBlend(0);
      this.environment = new StadiumEnvironment(this.scene, initialBlend.fromTheme);
      this.environment.setEndlessMode(true);
      this.environment.applyBlendedTheme(initialBlend.fromTheme, initialBlend.toTheme, initialBlend.alpha);
      this.minimap.setEndlessMode(true);
    } else {
      this.trackVisuals = buildTrackVisuals(this.track);
      this.scene.add(this.trackVisuals.group);
      this.collider = new TrackCollider(this.track);
      this.environment = new StadiumEnvironment(this.scene, this.track.theme);
    }
    this.physics = new VehiclePhysics();
    this.physics.setEndlessWallGlide(bootEndless);

    // Local Car (defaults to 1P Fluorescent Yellow), PB Ghost, Camera & FX
    this.carMesh = new CarMesh({ color: SLOT_COLORS[0], isGhost: false });
    this.scene.add(this.carMesh.group);

    this.pbGhost = new PbGhostPlayer(this.scene, this.nameplateRoot, standardTrackId);
    this.sharedGhost = new SharedGhostPlayer(this.scene, this.nameplateRoot);

    this.camController = new CameraController();
    const speedCanvas = document.getElementById('speedlines') as HTMLCanvasElement;
    this.effects = new EffectsManager(this.scene, this.carMesh.group, speedCanvas);
    this.effects.setTrailColor(SLOT_COLORS[0]);
    this.practiceMarker = new PracticeMarker(this.scene);
    this.sound = new SoundEngine();

    // HUD & Networking
    this.network = new NetworkManager({
      onStatusChange: (status, connected) => this.hud.setNetworkStatus(status, connected),
      onRosterChange: (players, localId, isHost, roomCode) => {
        this.hud.updateRoster(players, localId, isHost, roomCode);
        if (roomCode !== null) {
          this.handleEnterMultiplayerRoom();
        }
        this.syncGhostInstances(players, localId);
        // Sync local car livery & trail to assigned/chosen color
        const me = players.find((p) => p.id === localId);
        const col = me?.color ?? this.localColor;
        this.localColor = col;
        this.carMesh.setAccentColor(col);
        this.effects.setTrailColor(col);
        this.hud.setSelectedColor(col);
        this.refreshSpectateTarget();
      },
      onRemoteState: (state) => {
        const ghost = this.ghosts.get(state.id);
        if (ghost) ghost.pushState(state);
      },
      onCountdownTrigger: (delayMs, endlessSeed, endlessDifficulty) => {
        if (this.isEndlessMode) {
          if (endlessDifficulty && isValidEndlessDifficulty(endlessDifficulty)) {
            this.endlessDifficulty = endlessDifficulty;
            this.loadEndlessBestFromStorage();
            this.hud.setEndlessDifficulty(endlessDifficulty);
            this.hud.setEndlessBestDistance(this.endlessBestDistance, this.endlessPreset.label);
          }
          if (endlessSeed !== undefined) {
            this.rebuildEndlessTrack(endlessSeed);
            this.resetForNewRace();
            this.physics.freezeAtRest();
            this.controlsLocked = true;
          }
        }
        window.setTimeout(() => this.startCountdown(), delayMs);
      },
      onFinishUpdate: (players) => {
        if (this.isEndlessMode) return;
        if (this.finished && !this.isCupActive()) {
          this.hud.updateLeaderboard(players);
          this.refreshSpectateTarget();
        } else if (this.finished && this.isCupActive()) {
          this.refreshSpectateTarget();
        }
      },
      onTrackChange: (trackId, endlessSeed, endlessDifficulty) => {
        this.switchTrack(trackId, { broadcast: false, endlessSeed, endlessDifficulty });
      },
      onEndlessUpdate: (players) => {
        if (this.isEndlessMode && this.finished) {
          this.hud.updateEndlessLeaderboard(players);
          this.refreshSpectateTarget();
        }
      },
      onCupStateChange: (state) => {
        this.cupState = state;
        this.hud.updateCupState(state);
        this.hud.updateRoster(
          this.network.getPlayers(),
          this.network.getLocalId(),
          this.network.getIsHost(),
          this.network.getRoomCode()
        );
        this.syncCupProgressHud();
      },
      onCupRoundStart: (_round, _config, delayMs, trackId) => {
        if (this.replayController.active) this.exitReplayMode();
        if (trackId && trackId !== this.currentTrackId) {
          this.switchTrack(trackId, { broadcast: false, silent: true });
        }
        this.cupCurrentLap = 1;
        this.cupLapStartMs = 0;
        this.cupLapTimesMs = [];
        this.hud.hideCupSetupModal();
        this.hud.hideCupModal();
        this.hud.hideFinishModal();
        this.hud.setCupFinishCountdown(null);
        this.syncCupProgressHud();
        window.setTimeout(() => this.startCountdown(), delayMs);
      },
      onCupRoundEnd: (state, isFinal) => {
        this.cupState = state;
        const wasFinished = this.finished;
        this.finished = true;
        this.timerRunning = false;
        this.controlsLocked = true;
        this.spectateTargetId = null;
        this.hud.setSpectateHud(null);
        this.hud.setCupFinishCountdown(null);
        if (!wasFinished) {
          this.sound.playFinish();
          if (state.instantEndedByName) {
            this.hud.showPracticeToast('头名已冲线，本轮自动结束', 'warn');
          }
        }
        this.hud.showCupModal(state, this.network.getLocalId(), isFinal);
      },
      onCupReset: (state) => {
        this.cupState = state;
        this.cupCurrentLap = 1;
        this.cupLapStartMs = 0;
        this.cupLapTimesMs = [];
        this.hud.hideCupModal();
        this.hud.setCupFinishCountdown(null);
        this.syncCupProgressHud();
        this.resetForNewRace();
        this.hud.showPracticeToast('已结束杯赛，返回自由练习联机', 'load');
      },
      onError: (msg) => this.hud.showErrorToast(msg),
    });

    this.hud = new HudManager({
      onCreateRoom: () => {
        this.handleEnterMultiplayerRoom();
        this.network.createRoom();
      },
      onJoinRoom: (code) => {
        this.handleEnterMultiplayerRoom();
        this.network.joinRoom(code);
      },
      onLeaveRoom: () => {
        this.network.leaveRoom();
        this.hud.hideCupSetupModal();
        this.hud.hideCupModal();
        this.hud.setCupFinishCountdown(null);
        this.syncCupProgressHud();
        const url = new URL(window.location.href);
        if (url.searchParams.has('room')) {
          url.searchParams.delete('room');
          window.history.replaceState({}, '', url.toString());
        }
      },
      onStartRace: () => this.network.triggerSyncCountdown(),
      onNameChange: (name) => this.network.setLocalName(name),
      onColorChange: (hex) => {
        this.localColor = hex;
        this.carMesh.setAccentColor(hex);
        this.effects.setTrailColor(hex);
        this.network.setLocalColor(hex);
      },
      onTrackChange: (trackId) => {
        this.switchTrack(trackId, { broadcast: true });
      },
      onEndlessDifficultyChange: (difficulty) => {
        this.setEndlessDifficulty(difficulty, { broadcast: true });
      },
      onTogglePbGhost: () => {
        this.pbGhostEnabled = !this.pbGhostEnabled;
        try {
          localStorage.setItem(PB_GHOST_ENABLED_KEY, this.pbGhostEnabled ? '1' : '0');
        } catch {
          // ignore
        }
        return this.pbGhostEnabled;
      },
      onToggleInputOverlay: () => {
        this.inputOverlayEnabled = !this.inputOverlayEnabled;
        try {
          localStorage.setItem(INPUT_OVERLAY_ENABLED_KEY, this.inputOverlayEnabled ? '1' : '0');
        } catch {
          // ignore
        }
        return this.inputOverlayEnabled;
      },
      onStartReplay: () => this.enterReplayMode(),
      onReplayTogglePlay: () => this.replayController.togglePlay(),
      onReplaySeek: (frac) => this.replayController.seekFraction(frac),
      onReplaySpeed: (s) => this.replayController.setSpeed(s),
      onReplayCamera: (mode) => this.replayController.setCameraMode(mode),
      onReplayExit: () => this.exitReplayMode(),
      onToggleMute: () => this.sound.toggleMute(),
      onRestartLap: () => this.restartLap(),
      onTuningChange: (tuning) => this.physics.setTuning(tuning),
      onShowLeaderboard: () => {
        if (this.finished) {
          if (this.isEndlessMode) {
            this.hud.showEndlessFinishModal(
              this.endlessMaxDistance,
              this.endlessCpCount,
              this.endlessLastFinishIsNewBest,
              this.network.getPlayers(),
              this.endlessPreset.label
            );
            return;
          }
          if (this.isCupActive()) {
            this.hud.showCupModal(this.cupState, this.network.getLocalId(), this.cupState.phase === 'podium');
            return;
          }
          this.hud.showFinishModal(
            this.lapTimeMs,
            this.lastFinishIsNewPb,
            this.network.getPlayers(),
            this.isPracticeRun,
            this.getSharedGhostCompare()
          );
        }
      },
      onShareGhost: () => {
        void this.shareLocalPbGhost();
      },
      onCompareSharedGhost: () => this.toggleCompareMode(),
      onCompareTargetChange: (target) => {
        if (!this.replayController.active || !this.replayController.compareMode) return;
        this.replayController.setCompareTarget(target);
        this.hud.setCompareTarget(target);
      },
      onToggleSharedGhost: () => this.toggleSharedGhost(),
      onCloseSharedGhost: () => this.closeSharedGhost(),
      onCupConfigChange: (partial) => this.network.setCupConfig(partial),
      onStartCup: () => this.network.startCup(),
      onForceEndCupRound: () => this.network.forceEndCupRound(),
      onResetCup: () => this.network.resetCup(),
      onGetBackupSummary: () => this.getBackupSummary(),
      onExportBackup: (options) => this.exportBackupFile(options),
      onImportBackup: (backup, options) => this.importBackupData(backup, options),
    });
    this.hud.setPbGhostEnabled(this.pbGhostEnabled);
    this.hud.setInputOverlayEnabled(this.inputOverlayEnabled);
    this.hud.setCanShareGhost(this.pbGhost.hasRecording());
    this.hud.setBackupSummaryCount(this.getBackupSummary());
    this.hud.setCameraLabel(this.camController.mode);
    this.hud.setSelectedTrack(initialTrackId);
    this.hud.setEndlessDifficulty(this.endlessDifficulty);
    this.network.setEndlessDifficulty(this.endlessDifficulty);
    this.network.setTrackId(initialTrackId);

    if (bootEndless) {
      this.rebuildEndlessTrack(this.network.getEndlessSeed());
      this.hud.setEndlessMode(true);
      this.hud.setEndlessBestDistance(this.endlessBestDistance, this.endlessPreset.label);
    } else {
      this.hud.setPersonalBest(this.pbTimeMs);
    }

    // Apply persisted driver name & car color once both HUD and NetworkManager are constructed
    this.network.setLocalName(this.hud.getLocalPlayerName());
    const initialColor = this.hud.getSelectedColor();
    this.localColor = initialColor;
    this.carMesh.setAccentColor(initialColor);
    this.effects.setTrailColor(initialColor);
    this.network.setLocalColor(initialColor);

    // Input Bindings (including Tab spectate & G/F/1-4 Practice Mode shortcuts)
    this.input = new InputManager({
      onResetCheckpoint: () => this.resetToCheckpoint(),
      onRestartLap: () => this.restartLap(),
      onToggleCamera: () => {
        const mode = this.camController.toggleMode();
        this.hud.setCameraLabel(mode);
      },
      onToggleMinimap: () => {
        this.toggleMinimap();
      },
      onCycleSpectate: () => this.cycleSpectateTarget(),
      onQuickSave: () => this.quickSaveState(),
      onQuickLoad: () => this.quickLoadState(),
      onTeleportCheckpoint: (cpNumber) => this.teleportToCheckpoint(cpNumber),
      onFirstInteraction: () => this.sound.unlock(),
    });

    window.addEventListener('resize', this.handleResize);
    window.addEventListener('hashchange', this.handleHashChange);
    window.addEventListener('keydown', this.handleGlobalKeyDown);

    // Spawn at Start Gantry (or optional test spawn via ?spawn=jump|bank|finish_approach)
    this.resetForNewRace();
    if (!bootEndless) {
      this.applyOptionalSpawnParam();
      void this.loadSharedGhostFromHash();
    }

    // Auto-join room when opened via invite link (?room=XXXX)
    const rawRoom = new URLSearchParams(window.location.search).get('room');
    if (rawRoom) {
      const cleanRoom = rawRoom.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (cleanRoom.length === 4) {
        this.hud.setRoomCodeInput(cleanRoom);
        this.handleEnterMultiplayerRoom();
        this.network.joinRoom(cleanRoom);
      }
    }

    // Read-only telemetry debug hook
    (window as unknown as Record<string, unknown>).__gameDebug = {
      getTelemetry: () => {
        const t = this.physics.getTelemetry();
        return {
          speedKmh: Math.round(t.speedKmh * 10) / 10,
          position: this.physics.position.toArray().map((n) => Math.round(n * 100) / 100),
          groundedCount: t.groundedCount,
          isDrifting: t.isDrifting,
          isBoosting: t.isBoosting,
          isAirBraking: t.isAirBraking,
          gear: t.gear,
          cpIndex: this.activeCpIndex,
          lapTimeMs: Math.round(this.lapTimeMs),
          progress: Math.round(this.currentProgress * 1000) / 1000,
          cameraMode: this.camController.mode,
          roomCode: this.network.getRoomCode(),
          peerCount: this.network.getPeerCount(),
          hasPbGhost: this.pbGhost.hasRecording(),
          pbGhostVisible: this.pbGhost.carMesh.group.visible,
          hasSharedGhost: this.sharedGhost.hasGhost(),
          isPracticeRun: this.isPracticeRun,
          hasSavedState: this.savedPracticeState !== null,
          practiceMarkerVisible: this.practiceMarker.isVisible(),
          spectateTargetId: this.spectateTargetId,
          tuning: this.physics.getTuning(),
          trackId: this.currentTrackId,
          trackName: this.isEndlessMode ? getTrackPreset(ENDLESS_TRACK_ID).name : this.track.name,
          trackLength: this.isEndlessMode ? 0 : Math.round(this.track.totalLength),
          isEndless: this.isEndlessMode,
          endlessDifficulty: this.endlessDifficulty,
          endlessSeed: this.endlessSeed,
          endlessRemainingMs: Math.round(this.endlessRemainingMs),
          endlessDistance: Math.round(this.endlessMaxDistance * 10) / 10,
          endlessCpCount: this.endlessCpCount,
          endlessActiveChunks: this.endlessManager ? this.endlessManager.getActiveChunkIds() : [],
          endlessBiome: this.endlessCurrentBiomeName,
          endlessSpeedScale: Math.round(this.endlessCurrentSpeedScale * 1000) / 1000,
          endlessBestDistance: this.endlessBestDistance,
          cupActive: this.isCupActive(),
          cupPhase: this.cupState.phase,
          cupRound: this.cupState.currentRound,
          cupTotalRounds: this.cupState.config.totalRounds,
          cupLap: this.cupCurrentLap,
          cupLapsPerRound: this.cupState.config.lapsPerRound,
          cupFinishRule: this.cupState.config.finishRule,
          cupTotals: this.cupState.totals,
        };
      },
    };

    requestAnimationFrame(this.loop);
  }

  private resolveInitialTrackId(): TrackId {
    const paramTrack = new URLSearchParams(window.location.search).get('track');
    if (isValidTrackId(paramTrack)) {
      return paramTrack;
    }
    try {
      const saved = localStorage.getItem(TRACK_STORAGE_KEY);
      if (isValidTrackId(saved)) {
        return saved;
      }
    } catch {
      // ignore
    }
    return DEFAULT_TRACK_ID;
  }

  private getPbTimeKey(trackId: TrackId): string {
    return getPbTimeStorageKey(trackId);
  }

  private getPbSplitsKey(trackId: TrackId): string {
    return getPbSplitsStorageKey(trackId);
  }

  private getBackupSummary() {
    return inspectLocalSaveSummary({
      playerName: this.hud.getLocalPlayerName(),
      carColor: this.localColor,
      tuning: this.physics.getTuning(),
    });
  }

  private exportBackupFile(options: ExportBackupOptions): void {
    const payload = buildSaveBackup({
      ...options,
      fallbackPlayerName: this.hud.getLocalPlayerName(),
      fallbackCarColor: this.localColor,
      fallbackTuning: this.physics.getTuning(),
    });

    const json = JSON.stringify(payload, null, 2);
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const filename = buildBackupFilename();

    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);

    const trackCount = Object.keys(payload.tracks).length;
    const sizeKb = (json.length / 1024).toFixed(1);
    const btnOpen = document.getElementById('btn-open-backup');
    if (btnOpen) {
      btnOpen.dataset.lastExportFilename = filename;
      btnOpen.dataset.lastExportTrackCount = String(trackCount);
    }
    this.hud.showPracticeToast(`已导出备份 ${filename} (${sizeKb} KB)`, 'save');
    this.sound.playPracticeCue('save');
  }

  private importBackupData(backup: SaveBackupV1, options: ImportBackupOptions): ImportBackupResult {
    if (this.replayController.active) {
      this.exitReplayMode();
    }

    const res = applySaveBackup(backup, options);

    // Hot-reload current track PB & Ghost immediately (standard tracks only; never overwrite Endless BEST)
    if (!this.isEndlessMode) {
      this.loadTrackPbFromStorage(this.track.id);
      this.pbGhost.setTrack(this.track.id);
      this.hud.setPersonalBest(this.pbTimeMs);
      this.hud.setCanShareGhost(this.pbGhost.hasRecording());
    }

    // Hot-reload profile (livery, tuning, driver name, HUD toggles, endless difficulty)
    let importedEndlessDiffChanged = false;
    if (res.appliedProfile && backup.profile) {
      const p = backup.profile;
      if (p.playerName) {
        this.hud.applyExternalPlayerName(p.playerName);
        this.network.setLocalName(p.playerName);
      }
      if (p.carColor) {
        this.localColor = p.carColor;
        this.carMesh.setAccentColor(p.carColor);
        this.effects.setTrailColor(p.carColor);
        this.network.setLocalColor(p.carColor);
        this.hud.applyExternalColor(p.carColor);
      }
      if (p.tuning) {
        this.physics.setTuning(p.tuning);
        this.hud.applyExternalTuning(this.physics.getTuning());
      }
      if (p.preferences) {
        if (typeof p.preferences.pbGhostEnabled === 'boolean') {
          this.pbGhostEnabled = p.preferences.pbGhostEnabled;
          this.hud.setPbGhostEnabled(this.pbGhostEnabled);
        }
        if (typeof p.preferences.inputOverlayEnabled === 'boolean') {
          this.inputOverlayEnabled = p.preferences.inputOverlayEnabled;
          this.hud.setInputOverlayEnabled(this.inputOverlayEnabled);
        }
        if (typeof p.preferences.minimapEnabled === 'boolean') {
          this.minimapEnabled = p.preferences.minimapEnabled;
          this.minimap.setVisible(this.minimapEnabled);
        }
        if (
          p.preferences.endlessDifficulty &&
          isValidEndlessDifficulty(p.preferences.endlessDifficulty) &&
          !this.isInMultiplayerRoom()
        ) {
          if (p.preferences.endlessDifficulty !== this.endlessDifficulty) {
            this.endlessDifficulty = p.preferences.endlessDifficulty;
            importedEndlessDiffChanged = true;
          }
          this.hud.setEndlessDifficulty(this.endlessDifficulty);
          this.network.setEndlessDifficulty(this.endlessDifficulty);
        }
      }
    }

    // Hot-reload Endless Best Distance (and rebuild if difficulty changed while in Endless mode)
    this.loadEndlessBestFromStorage();
    if (this.isEndlessMode) {
      this.hud.setEndlessBestDistance(this.endlessBestDistance, this.endlessPreset.label);
      if (importedEndlessDiffChanged && !this.isInMultiplayerRoom()) {
        this.network.setTrackId(ENDLESS_TRACK_ID);
        this.rebuildEndlessTrack(this.network.getEndlessSeed());
        this.resetForNewRace();
      }
    }

    this.hud.setBackupSummaryCount(this.getBackupSummary());

    if (res.failedTracks.length > 0) {
      this.hud.showErrorToast(`部分赛道写入失败（浏览器存储空间不足）`);
    } else if (res.updatedTracks === 0 && !res.appliedProfile) {
      this.hud.showPracticeToast(`导入完成：本地已有更优成绩（跳过 ${res.skippedTracks} 条）`, 'teleport');
    } else {
      const msgParts: string[] = [];
      if (res.updatedTracks > 0) msgParts.push(`更新 ${res.updatedTracks} 条赛道`);
      if (res.skippedTracks > 0) msgParts.push(`保留 ${res.skippedTracks} 条本地更快PB`);
      if (res.appliedProfile) msgParts.push('涂装与调参已恢复');
      this.hud.showPracticeToast(`导入成功：${msgParts.join(' · ')}`, 'load');
      this.sound.playPracticeCue('load');
    }

    return res;
  }

  private loadTrackPbFromStorage(trackId: TrackId): void {
    this.pbTimeMs = null;
    this.pbSplits = [];
    if (isEndlessTrackId(trackId)) return;
    try {
      const savedPb = localStorage.getItem(this.getPbTimeKey(trackId));
      if (savedPb) {
        const parsed = Number(savedPb);
        if (Number.isFinite(parsed) && parsed > 0) this.pbTimeMs = parsed;
      }
      const savedSplits = localStorage.getItem(this.getPbSplitsKey(trackId));
      if (savedSplits) {
        const arr = JSON.parse(savedSplits);
        if (Array.isArray(arr)) this.pbSplits = arr;
      }
    } catch {
      // ignore invalid storage
    }
  }

  private loadEndlessDifficultyFromStorage(): EndlessDifficultyId {
    try {
      const raw = localStorage.getItem(ENDLESS_DIFFICULTY_STORAGE_KEY);
      if (isValidEndlessDifficulty(raw)) {
        return raw;
      }
    } catch {
      // ignore invalid storage
    }
    return DEFAULT_ENDLESS_DIFFICULTY;
  }

  private loadEndlessBestFromStorage(): void {
    this.endlessBestDistance = readEndlessBestDistance(this.endlessDifficulty);
  }

  private saveEndlessBestToStorage(distanceMeters: number): void {
    writeEndlessBestDistance(this.endlessDifficulty, distanceMeters);
  }

  private disposeEndlessManager(): void {
    if (this.endlessManager) {
      this.scene.remove(this.endlessManager.group);
      this.endlessManager.dispose();
      this.endlessManager = null;
    }
  }

  private rebuildEndlessTrack(seed: number): void {
    this.disposeEndlessManager();
    this.endlessSeed = (seed >>> 0) || 1;
    this.collider = new TrackCollider();
    this.endlessManager = new EndlessTrackManager(this.collider, this.endlessSeed, this.endlessDifficulty);
    this.scene.add(this.endlessManager.group);
    this.endlessStartOffsetS = this.endlessManager.getCheckpoint(0)?.sTotal ?? 0;
    this.endlessActiveChunkIdx = 0;
    this.endlessLastBiomeIdx = 0;
    const blend = computeBiomeBlend(0);
    this.endlessCurrentBiomeName = blend.biomeName;
    this.endlessCurrentSpeedScale = 1.0;
    this.environment.applyBlendedTheme(blend.fromTheme, blend.toTheme, blend.alpha);
    this.minimap.setEndlessData(this.endlessManager.getMinimapSnapshot(0), blend.fromTheme.arenaGlow, 0);
  }

  public setEndlessDifficulty(
    difficulty: EndlessDifficultyId,
    options?: { broadcast?: boolean; silent?: boolean; endlessSeed?: number }
  ): void {
    if (!isValidEndlessDifficulty(difficulty)) return;
    const shouldBroadcast = options?.broadcast !== false;

    if (shouldBroadcast && this.isInMultiplayerRoom() && !this.network.getIsHost()) {
      return;
    }

    if (difficulty === this.endlessDifficulty && options?.endlessSeed === undefined) {
      this.hud.setEndlessDifficulty(difficulty);
      return;
    }

    this.endlessDifficulty = difficulty;
    if (!this.isInMultiplayerRoom()) {
      try {
        localStorage.setItem(ENDLESS_DIFFICULTY_STORAGE_KEY, difficulty);
      } catch {
        // ignore storage quota errors
      }
    }

    this.loadEndlessBestFromStorage();
    const preset = this.endlessPreset;
    this.hud.setEndlessDifficulty(difficulty);
    this.hud.setEndlessBestDistance(this.endlessBestDistance, preset.label);

    if (this.isEndlessMode) {
      let seed: number;
      if (shouldBroadcast && this.isInMultiplayerRoom() && this.network.getIsHost()) {
        this.network.setEndlessDifficulty(difficulty);
        seed = this.network.getEndlessSeed();
      } else if (shouldBroadcast) {
        this.network.setEndlessDifficulty(difficulty);
        this.network.setTrackId(ENDLESS_TRACK_ID);
        seed = this.network.getEndlessSeed();
      } else {
        seed = options?.endlessSeed ?? generateRandomSeed();
      }
      this.rebuildEndlessTrack(seed);
      this.resetForNewRace();
    } else if (!this.isInMultiplayerRoom()) {
      this.network.setEndlessDifficulty(difficulty);
    }

    if (!options?.silent) {
      this.hud.showPracticeToast(
        `无尽难度 · ${preset.label} (${preset.initialTimeMs / 1000}s / +${preset.cpBonusMs / 1000}s)`,
        'load'
      );
    }
  }

  private handleGlobalKeyDown = (e: KeyboardEvent): void => {
    if (e.code === 'Escape' && this.replayController.active) {
      e.preventDefault();
      this.exitReplayMode();
    }
  };

  public enterReplayMode(): void {
    if (this.isEndlessMode) return;
    const raw = this.pbGhost.getRawRecording();
    if (!raw) {
      this.hud.showPracticeToast('请先完成一圈正式成绩以生成 PB 回放', 'warn');
      return;
    }
    this.hud.hideFinishModal();
    this.replayController.start(raw.totalTimeMs, false);
    this.minimap.setVisible(false);
    this.hud.setReplayMode(true, this.replayController.speed, this.replayController.cameraMode, false);
    this.effects.clearSkids();
  }

  public toggleCompareMode(): void {
    if (this.isEndlessMode) return;
    if (this.replayController.active && this.replayController.compareMode) {
      this.exitReplayMode();
      return;
    }
    const pbRaw = this.pbGhost.getRawRecording();
    const sharedInfo = this.sharedGhost.getInfo();
    if (!sharedInfo) return;
    if (!pbRaw) {
      this.hud.showPracticeToast('请先在本赛道跑出正式 PB 成绩再进行对比', 'warn');
      return;
    }

    // Auto-enable Input Overlay when entering PB vs Rival comparison
    if (!this.inputOverlayEnabled) {
      this.inputOverlayEnabled = true;
      try {
        localStorage.setItem(INPUT_OVERLAY_ENABLED_KEY, '1');
      } catch {
        // ignore
      }
      this.hud.setInputOverlayEnabled(true);
    }

    this.hud.hideFinishModal();
    const durationMs = Math.max(pbRaw.totalTimeMs, sharedInfo.totalTimeMs);
    this.replayController.start(durationMs, true);
    this.minimap.setVisible(false);
    this.hud.setReplayMode(true, this.replayController.speed, this.replayController.cameraMode, true, sharedInfo.name);
    this.effects.clearSkids();
  }

  private toggleMinimap(): boolean {
    this.minimapEnabled = !this.minimapEnabled;
    try {
      localStorage.setItem(MINIMAP_ENABLED_KEY, this.minimapEnabled ? '1' : '0');
    } catch {
      // ignore
    }
    if (!this.replayController.active) {
      this.minimap.setVisible(this.minimapEnabled);
    }
    return this.minimapEnabled;
  }

  public exitReplayMode(): void {
    if (!this.replayController.active) return;
    this.replayController.stop();
    this.carMesh.group.visible = true;
    this.minimap.setVisible(this.minimapEnabled);
    this.hud.setReplayMode(false);
    this.camController.snap();
  }

  public switchTrack(
    trackId: TrackId,
    options?: {
      broadcast?: boolean;
      silent?: boolean;
      endlessSeed?: number;
      endlessDifficulty?: EndlessDifficultyId;
    }
  ): void {
    if (!isValidTrackId(trackId)) return;
    if (this.replayController.active) this.exitReplayMode();
    const shouldBroadcast = options?.broadcast !== false;

    const prevDifficulty = this.endlessDifficulty;
    let difficultyChanged = false;
    if (options?.endlessDifficulty && isValidEndlessDifficulty(options.endlessDifficulty)) {
      difficultyChanged = options.endlessDifficulty !== prevDifficulty;
      this.endlessDifficulty = options.endlessDifficulty;
      this.loadEndlessBestFromStorage();
      this.hud.setEndlessDifficulty(this.endlessDifficulty);
    }

    if (trackId === this.currentTrackId) {
      if (isEndlessTrackId(trackId)) {
        if (shouldBroadcast) {
          this.network.setTrackId(trackId);
          this.rebuildEndlessTrack(this.network.getEndlessSeed());
          this.resetForNewRace();
        } else if (
          difficultyChanged ||
          (options?.endlessSeed !== undefined && options.endlessSeed !== this.endlessSeed)
        ) {
          this.rebuildEndlessTrack(options?.endlessSeed ?? this.endlessSeed);
          this.hud.setEndlessBestDistance(this.endlessBestDistance, this.endlessPreset.label);
          this.resetForNewRace();
          if (difficultyChanged && !options?.silent) {
            const preset = this.endlessPreset;
            this.hud.showPracticeToast(
              `无尽难度 · ${preset.label} (${preset.initialTimeMs / 1000}s / +${preset.cpBonusMs / 1000}s)`,
              'load'
            );
          }
        }
      } else if (shouldBroadcast) {
        this.network.setTrackId(trackId);
      }
      this.hud.setSelectedTrack(trackId);
      return;
    }

    const switchingToEndless = isEndlessTrackId(trackId);
    const wasEndless = this.isEndlessMode;

    // Dispose old track / endless visuals cleanly
    if (this.trackVisuals) {
      this.scene.remove(this.trackVisuals.group);
      this.trackVisuals.dispose();
      this.trackVisuals = null;
    }
    this.disposeEndlessManager();

    this.currentTrackId = trackId;
    this.savedPracticeState = null;
    this.practiceMarker.setVisible(false);
    this.closeSharedGhost();

    if (!this.isInMultiplayerRoom()) {
      try {
        localStorage.setItem(TRACK_STORAGE_KEY, trackId);
      } catch {
        // ignore
      }
    }

    if (switchingToEndless) {
      if (shouldBroadcast) {
        this.network.setEndlessDifficulty(this.endlessDifficulty);
        this.network.setTrackId(trackId);
      }
      const seed =
        options?.endlessSeed ??
        (this.isInMultiplayerRoom() || shouldBroadcast ? this.network.getEndlessSeed() : generateRandomSeed());

      this.pbGhost.carMesh.group.visible = false;
      this.physics.setEndlessWallGlide(true);
      this.environment.setEndlessMode(true);
      this.minimap.setEndlessMode(true);
      this.rebuildEndlessTrack(seed);
      this.loadEndlessBestFromStorage();
      this.hud.setEndlessDifficulty(this.endlessDifficulty);
      this.hud.setEndlessMode(true);
      this.hud.setEndlessBestDistance(this.endlessBestDistance, this.endlessPreset.label);
      this.hud.setSelectedTrack(trackId);

      this.resetForNewRace();

      if (!options?.silent) {
        this.hud.showPracticeToast(`模式 · ${getTrackPreset(ENDLESS_TRACK_ID).name} (${this.endlessPreset.label})`, 'load');
      }
      return;
    }

    // Switching to a standard track (from Endless or from another standard track)
    if (wasEndless) {
      this.physics.setEndlessSpeedScale(1.0);
      this.physics.setEndlessWallGlide(false);
      this.environment.setEndlessMode(false);
      this.minimap.setEndlessMode(false);
      this.hud.setEndlessMode(false);
    }

    this.track = new StadiumTrack(trackId);
    this.trackVisuals = buildTrackVisuals(this.track);
    this.scene.add(this.trackVisuals.group);
    this.minimap.setTrack(this.track);
    this.collider = new TrackCollider(this.track);
    this.environment.applyTheme(this.track.theme);

    this.loadTrackPbFromStorage(trackId);
    this.pbGhost.setTrack(trackId);
    this.hud.setPersonalBest(this.pbTimeMs);
    this.hud.setPbGhostEnabled(this.pbGhostEnabled);
    this.hud.setInputOverlayEnabled(this.inputOverlayEnabled);
    this.hud.setCanShareGhost(this.pbGhost.hasRecording());
    this.hud.setSelectedTrack(trackId);

    this.resetForNewRace();

    if (shouldBroadcast) {
      this.network.setTrackId(trackId);
    }

    if (!options?.silent) {
      this.hud.showPracticeToast(`赛道 · ${this.track.name}`, 'load');
    }
  }

  private handleResize = (): void => {
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.effects.resize();
  };

  private handleHashChange = (): void => {
    void this.loadSharedGhostFromHash();
  };

  private getSharedGhostCompare(): { name: string; deltaMs: number } | null {
    const info = this.sharedGhost.getInfo();
    if (!info) return null;
    return {
      name: info.name,
      deltaMs: this.lapTimeMs - info.totalTimeMs,
    };
  }

  private async copyTextToClipboard(text: string): Promise<boolean> {
    if (navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch {
        // fallback below
      }
    }
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try {
      ok = document.execCommand('copy');
    } catch {
      ok = false;
    }
    ta.remove();
    return ok;
  }

  public async shareLocalPbGhost(): Promise<void> {
    if (this.isEndlessMode) return;
    const raw = this.pbGhost.getRawRecording();
    if (!raw) {
      this.hud.showPracticeToast('请先完成一圈正式成绩以生成 PB Ghost', 'warn');
      return;
    }

    const token = await encodeSharedGhost({
      name: this.hud.getLocalPlayerName(),
      color: this.localColor,
      totalTimeMs: raw.totalTimeMs,
      sourceHz: raw.sampleHz,
      frames: raw.frames,
      inputs: raw.inputs,
    });
    if (!token) {
      this.hud.showErrorToast('Ghost 编码失败，请重试');
      return;
    }

    const trackQuery = this.track.id === DEFAULT_TRACK_ID ? '' : `?track=${this.track.id}`;
    const shareUrl = `${window.location.origin}${window.location.pathname}${trackQuery}#ghost=${token}`;
    const btnShare = document.getElementById('btn-share-ghost');
    if (btnShare) {
      btnShare.dataset.lastSharedGhostUrl = shareUrl;
    }

    const copied = await this.copyTextToClipboard(shareUrl);
    const sizeKb = (shareUrl.length / 1024).toFixed(1);
    if (copied) {
      this.hud.showPracticeToast(`已复制 Ghost 分享链接 (${sizeKb} KB)`, 'save');
    } else {
      window.location.hash = `ghost=${token}`;
      this.hud.showPracticeToast(`已生成 Ghost 链接至地址栏 (${sizeKb} KB)`, 'save');
    }
    this.sound.playPracticeCue('save');
  }

  private async loadSharedGhostFromHash(): Promise<void> {
    if (this.isEndlessMode) return;
    const hash = window.location.hash || '';
    if (!hash.startsWith('#ghost=')) return;
    const token = hash.slice('#ghost='.length).trim();
    if (!token) return;

    const payload = await decodeSharedGhost(token);
    if (!payload) {
      this.hud.showErrorToast('Ghost 分享链接无效或已损坏');
      return;
    }

    this.sharedGhost.load(payload);
    this.hud.setSharedGhostBanner(this.sharedGhost.getInfo());
    this.hud.showPracticeToast(`已加载幽灵: ${payload.name} (${formatTimeMs(payload.totalTimeMs)})`, 'load');
  }

  private toggleSharedGhost(): void {
    if (!this.sharedGhost.hasGhost()) return;
    this.sharedGhost.setEnabled(!this.sharedGhost.isEnabled());
    this.hud.setSharedGhostBanner(this.sharedGhost.getInfo());
  }

  private closeSharedGhost(): void {
    if (this.replayController.active && this.replayController.compareMode) {
      this.exitReplayMode();
    }
    this.sharedGhost.clear();
    this.hud.setSharedGhostBanner(null);
    if (window.location.hash.startsWith('#ghost=')) {
      window.history.replaceState({}, '', `${window.location.pathname}${window.location.search}`);
    }
  }

  private syncGhostInstances(players: RoomPlayerInfo[], localId: string): void {
    const activeIds = new Set(players.filter((p) => p.id !== localId).map((p) => p.id));

    this.ghosts.forEach((ghost, id) => {
      if (!activeIds.has(id)) {
        ghost.dispose(this.scene);
        this.ghosts.delete(id);
      }
    });

    for (const p of players) {
      if (p.id === localId) continue;
      const existing = this.ghosts.get(p.id);
      if (existing) {
        existing.updateInfo(p);
      } else {
        this.ghosts.set(p.id, new RemoteGhost(p, this.scene, this.nameplateRoot));
      }
    }
  }

  private getUnfinishedRemotePlayers(): RoomPlayerInfo[] {
    const localId = this.network.getLocalId();
    if (this.isEndlessMode) {
      return this.network
        .getPlayers()
        .filter((p) => p.id !== localId && !p.endlessEliminated && this.ghosts.has(p.id))
        .sort((a, b) => (b.endlessDistance ?? b.progress ?? 0) - (a.endlessDistance ?? a.progress ?? 0));
    }
    return this.network
      .getPlayers()
      .filter((p) => p.id !== localId && p.finishTimeMs === null && this.ghosts.has(p.id))
      .sort((a, b) => b.progress - a.progress);
  }

  private refreshSpectateTarget(): void {
    if (!this.finished) {
      this.spectateTargetId = null;
      this.hud.setSpectateHud(null);
      return;
    }

    const candidates = this.getUnfinishedRemotePlayers();
    if (candidates.length === 0) {
      // Everyone finished/eliminated (or solo) -> exit spectate & show final leaderboard modal
      if (this.spectateTargetId !== null) {
        this.spectateTargetId = null;
        this.hud.setSpectateHud(null);
        if (this.isEndlessMode) {
          this.hud.showEndlessFinishModal(
            this.endlessMaxDistance,
            this.endlessCpCount,
            this.endlessLastFinishIsNewBest,
            this.network.getPlayers(),
            this.endlessPreset.label
          );
        } else if (!this.isCupActive()) {
          this.hud.showFinishModal(
            this.lapTimeMs,
            this.lastFinishIsNewPb,
            this.network.getPlayers(),
            this.isPracticeRun,
            this.getSharedGhostCompare()
          );
        }
      }
      return;
    }

    if (!this.spectateTargetId || !candidates.some((c) => c.id === this.spectateTargetId)) {
      this.spectateTargetId = candidates[0].id;
    }
  }

  private cycleSpectateTarget(): void {
    if (!this.finished) return;
    const candidates = this.getUnfinishedRemotePlayers();
    if (candidates.length === 0) return;

    const curIdx = candidates.findIndex((c) => c.id === this.spectateTargetId);
    const nextIdx = (curIdx + 1) % candidates.length;
    this.spectateTargetId = candidates[nextIdx].id;
  }

  private startCountdown(): void {
    this.resetForNewRace();
    this.physics.freezeAtRest();
    this.controlsLocked = true;
    this.timerRunning = false;
    this.countdownRemaining = 3.0;
    this.countdownPhase = 4;
  }

  private applyOptionalSpawnParam(): void {
    const params = new URLSearchParams(window.location.search);
    const spawn = params.get('spawn');
    const speedParam = Number(params.get('speed') ?? '0');

    if (spawn === 'jump' && this.track.checkpoints[2]) {
      const cp = this.track.checkpoints[2];
      this.activeCpIndex = 2;
      this.physics.resetToTransform(cp.pos, cp.tangent, cp.up);
      if (Number.isFinite(speedParam) && speedParam > 0) {
        this.physics.velocity.copy(cp.tangent).multiplyScalar(speedParam);
      }
      this.camController.snap();
    } else if (spawn === 'bank' && this.track.checkpoints[3]) {
      const cp = this.track.checkpoints[3];
      this.activeCpIndex = 3;
      this.physics.resetToTransform(cp.pos, cp.tangent, cp.up);
      if (Number.isFinite(speedParam) && speedParam > 0) {
        this.physics.velocity.copy(cp.tangent).multiplyScalar(speedParam);
      }
      this.camController.snap();
    } else if (spawn === 'loop') {
      const startCp = this.track.checkpoints[0];
      const spawnPos = startCp.pos.clone().addScaledVector(startCp.tangent, 320);
      this.activeCpIndex = 0;
      this.physics.resetToTransform(spawnPos, startCp.tangent, startCp.up);
      const launchSpeed = Number.isFinite(speedParam) && speedParam > 0 ? speedParam : 90;
      this.physics.velocity.copy(startCp.tangent).multiplyScalar(launchSpeed);
      this.camController.snap();
    } else if (spawn === 'finish_approach') {
      const finishCp = this.track.checkpoints[this.track.checkpoints.length - 1];
      this.activeCpIndex = this.track.checkpoints.length - 2; // ready to cross Finish next
      const spawnPos = finishCp.pos.clone().addScaledVector(finishCp.tangent, -55);
      this.physics.resetToTransform(spawnPos, finishCp.tangent, finishCp.up);
      if (Number.isFinite(speedParam) && speedParam > 0) {
        this.physics.velocity.copy(finishCp.tangent).multiplyScalar(speedParam);
      }
      this.camController.snap();
    }
  }

  private isInMultiplayerRoom(): boolean {
    return this.network.getRoomCode() !== null;
  }

  private isCupActive(): boolean {
    return this.cupState.active && this.network.getRoomCode() !== null;
  }

  private syncCupProgressHud(): void {
    const visible = this.isCupActive() && this.cupState.currentRound > 0;
    this.hud.setCupProgress(
      this.cupState.currentRound,
      this.cupState.config.totalRounds,
      this.cupCurrentLap,
      this.cupState.config.lapsPerRound,
      visible
    );
  }

  private setPracticeMode(active: boolean): void {
    this.isPracticeRun = active;
    this.hud.setPracticeMode(active);
  }

  private syncCheckpointVisuals(passedUpToIndex: number): void {
    if (!this.trackVisuals) return;
    this.trackVisuals.resetCheckpoints();
    for (let i = 1; i <= passedUpToIndex; i++) {
      this.trackVisuals.flashCheckpoint(i);
    }
  }

  private handleEnterMultiplayerRoom(): void {
    this.savedPracticeState = null;
    this.practiceMarker.setVisible(false);
    if (this.isPracticeRun) {
      this.restartLap();
    }
  }

  public quickSaveState(): void {
    if (this.isEndlessMode) {
      this.hud.showPracticeToast('无尽生存模式已禁用练习存读档', 'warn');
      return;
    }
    if (this.isInMultiplayerRoom() || this.isCupActive()) {
      this.hud.showPracticeToast(
        this.isCupActive() ? '联机积分赛期间已禁用练习存读档' : '联机房间内已禁用练习存读档',
        'warn'
      );
      return;
    }
    if (this.countdownRemaining > 0 || this.controlsLocked || this.finished) {
      return;
    }

    const physicsSnap = this.physics.captureState();
    this.savedPracticeState = {
      physics: physicsSnap,
      activeCpIndex: this.activeCpIndex,
      lapTimeMs: this.lapTimeMs,
      timerRunning: this.timerRunning,
      currentSplits: [...this.currentSplits],
      lastHintSampleIdx: this.lastHintSampleIdx,
      currentProgress: this.currentProgress,
      wasBoosting: this.wasBoosting,
    };

    this.practiceMarker.setPose(physicsSnap.position, physicsSnap.quaternion);
    this.hud.showPracticeToast('SAVED STATE', 'save');
    this.sound.playPracticeCue('save');
  }

  public quickLoadState(): void {
    if (this.isEndlessMode) {
      this.hud.showPracticeToast('无尽生存模式已禁用练习存读档', 'warn');
      return;
    }
    if (this.isInMultiplayerRoom() || this.isCupActive()) {
      this.hud.showPracticeToast(
        this.isCupActive() ? '联机积分赛期间已禁用练习存读档' : '联机房间内已禁用练习存读档',
        'warn'
      );
      return;
    }
    if (this.countdownRemaining > 0) {
      return;
    }
    if (!this.savedPracticeState) {
      this.hud.showPracticeToast('NO SAVED STATE (按 G 保存)', 'warn');
      return;
    }

    const snap = this.savedPracticeState;
    if (this.finished) {
      this.finished = false;
      this.controlsLocked = false;
      this.lastFinishIsNewPb = false;
      this.spectateTargetId = null;
      this.hud.hideFinishModal();
      this.hud.setSpectateHud(null);
    }

    this.physics.restoreState(snap.physics);
    this.activeCpIndex = snap.activeCpIndex;
    this.lapTimeMs = snap.lapTimeMs;
    this.prevLapTimeMs = snap.lapTimeMs;
    this.timerRunning = snap.timerRunning;
    this.currentSplits = [...snap.currentSplits];
    this.lastHintSampleIdx = snap.lastHintSampleIdx;
    this.currentProgress = snap.currentProgress;
    this.wasBoosting = snap.wasBoosting;
    this.accumulator = 0;

    this.practiceMarker.setPose(snap.physics.position, snap.physics.quaternion);
    this.syncCheckpointVisuals(this.activeCpIndex);
    this.effects.breakSkids();
    this.camController.snap();
    this.setPracticeMode(true);
    this.hud.showPracticeToast('LOADED STATE', 'load');
    this.sound.playPracticeCue('load');
  }

  public teleportToCheckpoint(cpNumber: number): void {
    if (this.isEndlessMode) {
      this.hud.showPracticeToast('无尽生存模式已禁用检查点传送', 'warn');
      return;
    }
    if (this.isInMultiplayerRoom() || this.isCupActive()) {
      this.hud.showPracticeToast(
        this.isCupActive() ? '联机积分赛期间已禁用检查点传送' : '联机房间内已禁用检查点传送',
        'warn'
      );
      return;
    }
    if (this.countdownRemaining > 0) {
      return;
    }

    const cp = this.track.checkpoints.find((c) => !c.isStart && !c.isFinish && c.index === cpNumber);
    if (!cp) {
      return;
    }

    if (this.finished) {
      this.finished = false;
      this.controlsLocked = false;
      this.lastFinishIsNewPb = false;
      this.spectateTargetId = null;
      this.hud.hideFinishModal();
      this.hud.setSpectateHud(null);
    }

    this.physics.resetToTransform(cp.pos, cp.tangent, cp.up);
    this.activeCpIndex = cp.index;
    this.lapTimeMs = 0;
    this.prevLapTimeMs = 0;
    this.timerRunning = false;
    this.currentSplits = [];
    this.wasBoosting = false;
    this.accumulator = 0;

    const prog = this.track.getProgressAtPosition(this.physics.position, 0);
    this.lastHintSampleIdx = prog.sampleIdx;
    this.currentProgress = prog.progress;

    this.syncCheckpointVisuals(this.activeCpIndex);
    this.effects.breakSkids();
    this.camController.snap();
    this.setPracticeMode(true);
    this.hud.showPracticeToast(`TELEPORT → CP ${cpNumber}`, 'teleport');
    this.sound.playPracticeCue('teleport');
  }

  public restartLap(): void {
    if (this.isEndlessMode) {
      if (this.isInMultiplayerRoom()) {
        if (!this.finished) {
          this.hud.showPracticeToast('联机无尽模式请按 R 回溯检查点，或等待房主同步发车', 'warn');
          return;
        }
        if (this.network.getIsHost()) {
          this.network.triggerSyncCountdown();
        } else {
          this.rebuildEndlessTrack(this.endlessSeed);
          this.resetForNewRace();
        }
        return;
      }
      // Solo Endless: generate a fresh random seed and rebuild cleanly
      this.network.setTrackId(ENDLESS_TRACK_ID);
      this.rebuildEndlessTrack(this.network.getEndlessSeed());
      this.resetForNewRace();
      return;
    }

    // During an active Cup round, Backspace resets vehicle to current lap start WITHOUT resetting round timer
    if (this.isCupActive()) {
      if (this.cupState.phase !== 'racing' || this.controlsLocked || this.finished || this.countdownRemaining > 0) {
        return;
      }
      const start = this.track.startSpawn;
      this.physics.resetToTransform(start.pos, start.tangent, start.up);
      this.camController.snap();
      this.effects.breakSkids();
      this.trackVisuals?.resetCheckpoints();
      this.activeCpIndex = 0;
      this.lastHintSampleIdx = 0;
      this.currentSplits = [];
      this.wasBoosting = false;
      this.accumulator = 0;
      return;
    }
    this.resetForNewRace();
  }

  private resetForNewRace(): void {
    if (this.isEndlessMode && this.endlessManager) {
      this.endlessManager.syncAroundChunk(0);
    }
    const start =
      this.isEndlessMode && this.endlessManager
        ? this.endlessManager.startSpawn
        : this.track.startSpawn;
    this.physics.resetToTransform(start.pos, start.tangent, start.up);
    this.physics.setEndlessSpeedScale(1.0);
    this.camController.snap();
    this.effects.clearSkids();
    if (!this.isEndlessMode && this.trackVisuals) {
      this.trackVisuals.resetCheckpoints();
    }
    this.practiceMarker.setVisible(false);
    this.hud.hideFinishModal();
    this.hud.setSpectateHud(null);
    this.hud.clearCpSplit();

    this.pbRecorder.reset();
    this.setPracticeMode(false);
    this.spectateTargetId = null;
    this.lapTimeMs = 0;
    this.prevLapTimeMs = 0;
    this.timerRunning = false;
    this.finished = false;
    this.lastFinishIsNewPb = false;
    this.activeCpIndex = 0;
    this.lastHintSampleIdx = 0;
    this.currentProgress = 0;
    this.currentSplits = [];
    this.wasBoosting = false;
    this.controlsLocked = false;
    this.countdownRemaining = 0;
    this.accumulator = 0;

    // Reset Endless Survival run state
    this.endlessStartOffsetS =
      this.isEndlessMode && this.endlessManager ? (this.endlessManager.getCheckpoint(0)?.sTotal ?? 0) : 0;
    this.endlessRemainingMs = this.endlessPreset.initialTimeMs;
    this.endlessMaxDistance = 0;
    this.endlessCpCount = 0;
    this.endlessNextCpIdx = 1;
    this.endlessRespawnCpIdx = 0;
    this.endlessLastCpSpeed = 0;
    this.endlessHasPrevPos = false;
    this.endlessActiveChunkIdx = 0;
    this.endlessLastBiomeIdx = 0;
    this.endlessLastFinishIsNewBest = false;
    this.endlessLastWarnSec = 5;
    this.endlessCurrentSpeedScale = 1.0;
    if (this.isEndlessMode && this.endlessManager) {
      const blend = computeBiomeBlend(0);
      this.endlessCurrentBiomeName = blend.biomeName;
      this.environment.applyBlendedTheme(blend.fromTheme, blend.toTheme, blend.alpha);
      this.minimap.setEndlessData(this.endlessManager.getMinimapSnapshot(0), blend.fromTheme.arenaGlow, 0);
    }

    this.hud.setCountdown(null);
    this.network.resetLocalProgress();
  }

  public resetToCheckpoint(): void {
    if (this.controlsLocked || this.finished) return;
    if (this.isEndlessMode && this.endlessManager) {
      const cp = this.endlessManager.getCheckpoint(this.endlessRespawnCpIdx);
      if (cp) {
        this.endlessManager.syncAroundDistance(cp.sTotal);
        this.physics.resetToTransform(cp.pos, cp.tangent, cp.up);
        if (this.endlessRespawnCpIdx > 0 && this.endlessLastCpSpeed > 1) {
          const safeRespawnSpeed = Math.min(this.endlessLastCpSpeed * 0.7, 46);
          this.physics.velocity.copy(cp.tangent).multiplyScalar(safeRespawnSpeed);
        }
        const prog = this.endlessManager.getProgressAtPosition(cp.pos);
        this.endlessActiveChunkIdx = prog.chunkIdx;
        this.endlessHasPrevPos = false;
        this.effects.breakSkids();
        this.camController.snap();
      }
      return;
    }
    const cp = this.track.checkpoints[this.activeCpIndex] ?? this.track.startSpawn;
    this.physics.resetToTransform(cp.pos, cp.tangent, cp.up);
    this.effects.breakSkids();
    this.camController.snap();
  }

  private updateEndlessProgress(dtMs: number): void {
    const manager = this.endlessManager;
    if (!manager) return;

    if (this.timerRunning && !this.finished) {
      this.lapTimeMs += dtMs;
      this.endlessRemainingMs = Math.max(0, this.endlessRemainingMs - dtMs);

      const ceilSec = Math.ceil(this.endlessRemainingMs / 1000);
      if (ceilSec >= 1 && ceilSec <= 4 && ceilSec < this.endlessLastWarnSec) {
        this.endlessLastWarnSec = ceilSec;
        this.sound.playLowTimeTick();
      } else if (this.endlessRemainingMs >= 5000) {
        this.endlessLastWarnSec = 5;
      }

      if (this.endlessRemainingMs <= 0) {
        this.handleEndlessTimeUp();
        return;
      }
    }

    const lastCp = manager.getCheckpoint(this.endlessRespawnCpIdx);
    const fallThreshold = lastCp ? Math.min(-25, lastCp.pos.y - 45) : -25;
    if (!this.finished && this.physics.position.y < fallThreshold) {
      this.resetToCheckpoint();
      return;
    }

    const prog = manager.getProgressAtPosition(this.physics.position, this.endlessActiveChunkIdx);
    this.endlessActiveChunkIdx = prog.chunkIdx;
    if (this.timerRunning && !this.finished) {
      const traveledMeters = Math.max(0, prog.sTotal - this.endlessStartOffsetS);
      this.endlessMaxDistance = Math.max(this.endlessMaxDistance, traveledMeters);
      this.currentProgress = this.endlessMaxDistance;
    }

    const diff = manager.getDifficulty(this.endlessMaxDistance);
    this.endlessCurrentSpeedScale = diff.speedScale;
    this.physics.setEndlessSpeedScale(diff.speedScale);

    if (!this.finished) {
      // Scan upcoming 3 checkpoints [endlessNextCpIdx .. endlessNextCpIdx + 2] so missed split-branch CPs can be skipped cleanly
      for (let k = this.endlessNextCpIdx; k <= this.endlessNextCpIdx + 2; k++) {
        const nextCp = manager.getCheckpoint(k);
        if (!nextCp) break;

        this.cpRelVec.subVectors(this.physics.position, nextCp.pos);
        const along = this.cpRelVec.dot(nextCp.tangent);
        const lateral = Math.abs(this.cpRelVec.dot(nextCp.right));
        const signedVertical = this.cpRelVec.dot(nextCp.up);

        let crossedPlane = false;
        if (this.endlessHasPrevPos) {
          this.cpPrevRelVec.subVectors(this.endlessPrevPos, nextCp.pos);
          const prevAlong = this.cpPrevRelVec.dot(nextCp.tangent);
          crossedPlane = prevAlong < 0 && along >= 0 && Math.abs(along - prevAlong) < 18.0;
        }

        // High-altitude flyover allowed (signedVertical > -4.0, no upper cap) with strict road-width lateral check
        if ((Math.abs(along) < 9.0 || crossedPlane) && lateral <= nextCp.halfWidth + 2.5 && signedVertical > -4.0) {
          const preset = this.endlessPreset;
          this.endlessCpCount += 1;
          this.endlessRespawnCpIdx = k;
          this.endlessNextCpIdx = k + 1;
          this.activeCpIndex = this.endlessCpCount;
          const fwdSpeed = this.physics.velocity.dot(nextCp.tangent);
          this.endlessLastCpSpeed = THREE.MathUtils.clamp(fwdSpeed, 0, 95);
          this.endlessRemainingMs = Math.min(preset.maxTimeMs, this.endlessRemainingMs + preset.cpBonusMs);
          if (this.endlessRemainingMs >= 5000) {
            this.endlessLastWarnSec = 5;
          } else {
            this.endlessLastWarnSec = Math.ceil(this.endlessRemainingMs / 1000);
          }
          manager.flashCheckpoint(k);
          this.hud.showEndlessTimeBonus(preset.cpBonusMs / 1000, this.endlessCpCount);
          this.sound.playCheckpoint(true);
          break;
        }
      }
    }

    this.endlessPrevPos.copy(this.physics.position);
    this.endlessHasPrevPos = true;
  }

  private handleEndlessTimeUp(): void {
    this.finished = true;
    this.timerRunning = false;
    this.controlsLocked = true;
    this.endlessRemainingMs = 0;
    this.sound.playFinish();

    let isNewBest = false;
    const distFloor = Math.floor(Math.max(0, this.endlessMaxDistance));
    if (
      !this.isInMultiplayerRoom() &&
      distFloor > 0 &&
      (this.endlessBestDistance === null || distFloor > Math.floor(this.endlessBestDistance))
    ) {
      this.endlessBestDistance = distFloor;
      this.saveEndlessBestToStorage(distFloor);
      this.hud.setEndlessBestDistance(this.endlessBestDistance, this.endlessPreset.label);
      isNewBest = true;
    }
    this.endlessLastFinishIsNewBest = isNewBest;

    this.network.reportEndlessEliminated(this.endlessMaxDistance, this.endlessCpCount);

    const alivePeers = this.getUnfinishedRemotePlayers();
    if (this.isInMultiplayerRoom() && alivePeers.length > 0) {
      this.spectateTargetId = alivePeers[0].id;
      this.hud.showPracticeToast(
        `TIME UP! ${distFloor.toLocaleString('en-US')} m — 自动观战存活队友 (Tab 切换)`,
        'warn'
      );
    } else {
      this.spectateTargetId = null;
      this.hud.setSpectateHud(null);
      this.hud.showEndlessFinishModal(
        this.endlessMaxDistance,
        this.endlessCpCount,
        isNewBest,
        this.network.getPlayers(),
        this.endlessPreset.label
      );
    }
  }

  private updateRaceProgress(dtMs: number): void {
    if (this.timerRunning && !this.finished) {
      this.lapTimeMs += dtMs;
    }

    if (this.physics.position.y < -40) {
      this.resetToCheckpoint();
      return;
    }

    const prog = this.track.getProgressAtPosition(this.physics.position, this.lastHintSampleIdx);
    this.lastHintSampleIdx = prog.sampleIdx;
    if (this.isCupActive() && this.cupState.phase === 'racing' && this.cupState.config.lapsPerRound > 1) {
      this.currentProgress = (this.cupCurrentLap - 1 + prog.progress) / this.cupState.config.lapsPerRound;
    } else {
      this.currentProgress = prog.progress;
    }

    const nextCpIdx = this.activeCpIndex + 1;
    if (!this.finished && nextCpIdx < this.track.checkpoints.length) {
      const cp = this.track.checkpoints[nextCpIdx];
      const rel = this.physics.position.clone().sub(cp.pos);
      const along = rel.dot(cp.tangent);
      const lateral = Math.abs(rel.dot(cp.right));
      const vertical = Math.abs(rel.dot(cp.up));

      if (Math.abs(along) < 6.0 && lateral < cp.halfWidth + 4.5 && vertical < 10.0) {
        this.activeCpIndex = nextCpIdx;
        if (cp.isFinish) {
          if (
            this.isCupActive() &&
            this.cupState.phase === 'racing' &&
            this.cupCurrentLap < this.cupState.config.lapsPerRound
          ) {
            this.handleCupIntermediateLap();
          } else {
            this.handleFinish();
          }
        } else {
          this.trackVisuals?.flashCheckpoint(cp.index);
          const splitTime = this.lapTimeMs;
          this.currentSplits[cp.index - 1] = splitTime;
          const pbSplit = this.pbSplits[cp.index - 1];
          const delta = Number.isFinite(pbSplit) ? splitTime - pbSplit : null;
          this.hud.showSplit(delta, `CP ${cp.index}`);
          this.sound.playCheckpoint(delta !== null ? delta <= 0 : null);
        }
      }
    }
  }

  private handleCupIntermediateLap(): void {
    const completedLap = this.cupCurrentLap;
    const totalLaps = this.cupState.config.lapsPerRound;
    const thisLapMs = this.lapTimeMs - this.cupLapStartMs;
    this.cupLapTimesMs.push(thisLapMs);
    this.cupLapStartMs = this.lapTimeMs;
    this.cupCurrentLap = completedLap + 1;

    // Smoothly reset vehicle back to start line for the next lap while keeping round timer running
    const start = this.track.startSpawn;
    this.physics.resetToTransform(start.pos, start.tangent, start.up);
    this.activeCpIndex = 0;
    this.lastHintSampleIdx = 0;
    this.currentSplits = [];
    this.wasBoosting = false;
    this.trackVisuals?.resetCheckpoints();
    this.effects.breakSkids();
    this.camController.snap();

    this.syncCupProgressHud();
    this.sound.playCheckpoint(true);
    this.hud.showPracticeToast(`LAP ${completedLap}/${totalLaps} · ${formatTimeMs(thisLapMs)} → 进入第 ${this.cupCurrentLap} 圈`, 'load');
  }

  private handleFinish(): void {
    const inActiveCup = this.isCupActive() && this.cupState.phase === 'racing';
    const isMultiLapCup = inActiveCup && this.cupState.config.lapsPerRound > 1;

    this.finished = true;
    this.timerRunning = false;
    this.controlsLocked = true; // Smoothly brake & park local car in finish runoff
    this.sound.playFinish();

    let isNewPb = false;
    if (!this.isPracticeRun && !isMultiLapCup && (this.pbTimeMs === null || this.lapTimeMs < this.pbTimeMs)) {
      this.pbTimeMs = this.lapTimeMs;
      this.pbSplits = [...this.currentSplits];
      localStorage.setItem(this.getPbTimeKey(this.track.id), String(Math.round(this.pbTimeMs)));
      localStorage.setItem(this.getPbSplitsKey(this.track.id), JSON.stringify(this.pbSplits));
      this.hud.setPersonalBest(this.pbTimeMs);
      isNewPb = true;

      // Compress & save 30Hz PB Ghost trajectory to localStorage
      const ghostData = this.pbRecorder.encode(this.lapTimeMs);
      if (ghostData) {
        this.pbGhost.saveAndLoad(ghostData);
        this.hud.setCanShareGhost(this.pbGhost.hasRecording());
      }
      this.hud.setBackupSummaryCount(this.getBackupSummary());
    }
    this.lastFinishIsNewPb = isNewPb;

    this.network.reportLocalFinish(this.lapTimeMs);

    // In Cup Mode, round settlement & modals are driven by NetworkManager (cup_round_end)
    if (inActiveCup) {
      if (this.cupState.phase === 'racing') {
        const unfinished = this.getUnfinishedRemotePlayers();
        if (unfinished.length > 0) {
          this.spectateTargetId = unfinished[0].id;
          this.hud.showFinishBannerToast(this.lapTimeMs, isNewPb);
        } else {
          this.hud.showPracticeToast(`本轮完赛 ${formatTimeMs(this.lapTimeMs)} — 等待积分结算`, 'save');
        }
      }
      return;
    }

    // If in multiplayer and teammates are still racing, auto-enter Spectator Mode!
    const unfinished = this.getUnfinishedRemotePlayers();
    if (this.network.getRoomCode() && unfinished.length > 0) {
      this.spectateTargetId = unfinished[0].id;
      this.hud.showFinishBannerToast(this.lapTimeMs, isNewPb);
    } else {
      this.spectateTargetId = null;
      this.hud.setSpectateHud(null);
      this.hud.showFinishModal(
        this.lapTimeMs,
        isNewPb,
        this.network.getPlayers(),
        this.isPracticeRun,
        this.getSharedGhostCompare()
      );
    }
  }

  private computeRankForPlayer(playerId: string): { rank: number; total: number } {
    const players = this.network.getPlayers();
    const sorted = this.isEndlessMode
      ? [...players].sort(
          (a, b) => (b.endlessDistance ?? b.progress ?? 0) - (a.endlessDistance ?? a.progress ?? 0)
        )
      : [...players].sort((a, b) => {
          if (a.finishTimeMs !== null && b.finishTimeMs !== null) return a.finishTimeMs - b.finishTimeMs;
          if (a.finishTimeMs !== null) return -1;
          if (b.finishTimeMs !== null) return 1;
          return b.progress - a.progress;
        });
    const idx = sorted.findIndex((p) => p.id === playerId);
    return { rank: idx >= 0 ? idx + 1 : 1, total: sorted.length };
  }

  private loop = (now: number): void => {
    requestAnimationFrame(this.loop);

    const frameDt = Math.min((now - this.lastFrameTime) / 1000, 0.05);
    this.lastFrameTime = now;

    // PB Cinematic Replay / PB-vs-Rival Compare Mode loop
    if (this.replayController.active) {
      this.replayController.tick(frameDt);
      const sampled = this.pbGhost.sampleAtTime(this.replayController.timeMs, this.replayPos, this.replayQuat);
      if (sampled) {
        const isCompare = this.replayController.compareMode;
        const trackShared =
          isCompare && this.replayController.compareTarget === 'shared'
            ? this.sharedGhost.sampleAtTime(this.replayController.timeMs, this.replaySharedPos, this.replaySharedQuat)
            : null;
        const focusPos = trackShared ? this.replaySharedPos : this.replayPos;
        const focusQuat = trackShared ? this.replaySharedQuat : this.replayQuat;
        const focusSpeed = trackShared ? trackShared.speedMs : sampled.speedMs;

        this.carMesh.group.visible = !(this.replayController.cameraMode === 'bumper' && !trackShared);
        this.carMesh.group.position.copy(this.replayPos);
        this.carMesh.group.quaternion.copy(this.replayQuat);
        this.carMesh.updateVisuals(
          frameDt,
          sampled.speedMs,
          0,
          [0.22, 0.22, 0.22, 0.22],
          sampled.inputMask !== null && (sampled.inputMask & 2) !== 0,
          sampled.speedMs > 78
        );
        const trackProg = this.track.getProgressAtPosition(focusPos, this.lastHintSampleIdx);
        const trackTangent = this.track.samples[trackProg.sampleIdx]?.tangent;
        this.replayController.updateCamera(frameDt, this.camera, focusPos, focusQuat, focusSpeed, trackTangent);
        this.camera.updateMatrixWorld();
        this.environment.update(focusPos);
        this.pbGhost.update(frameDt, this.replayController.timeMs, this.camera, false);

        this.sharedGhost.update(frameDt, this.replayController.timeMs, this.camera, isCompare, isCompare);
        this.trackVisuals?.update(frameDt);
        this.hud.updateReplayBar(this.replayController.timeMs, this.replayController.durationMs, this.replayController.playing);

        const sharedInfo = isCompare ? this.sharedGhost.getInfo() : null;
        this.hud.updateInputOverlay({
          enabled: this.inputOverlayEnabled,
          pb: {
            visible: isCompare || this.pbGhost.hasInputRecording(),
            mask: sampled.inputMask ?? 0,
          },
          shared: {
            visible: Boolean(isCompare && sharedInfo),
            name: sharedInfo?.name ?? '对手',
            color: sharedInfo?.color ?? '#00F5D4',
            mask: this.sharedGhost.getCurrentInputMask() ?? 0,
          },
        });
      }
      this.renderer.render(this.scene, this.camera);
      return;
    }

    // Handle 3-2-1 Sync Countdown
    if (this.countdownRemaining > 0) {
      this.countdownRemaining -= frameDt;
      const ceilSec = Math.ceil(this.countdownRemaining);
      if (ceilSec !== this.countdownPhase && ceilSec >= 1) {
        this.countdownPhase = ceilSec;
        this.hud.setCountdown(String(ceilSec));
        this.sound.playCountdownBeep(false);
      }
      if (this.countdownRemaining <= 0) {
        this.countdownRemaining = 0;
        // Guarantee zero residual velocity/impulse at exact GO! unlock moment
        this.physics.freezeAtRest();
        this.controlsLocked = false;
        this.timerRunning = true;
        this.hud.setCountdown('GO!');
        this.sound.playCountdownBeep(true);
        window.setTimeout(() => this.hud.setCountdown(null), 700);
      }
    }

    // Strict 120Hz Fixed-Timestep Physics Loop
    const inputState = this.input.getState();
    const lockMode: VehicleLockMode =
      this.countdownRemaining > 0
        ? 'countdown_freeze'
        : this.finished
        ? 'finish_park'
        : 'none';

    this.accumulator += frameDt;
    while (this.accumulator >= FIXED_DT) {
      this.prevLapTimeMs = this.lapTimeMs;
      // Start timer and capture pre-step pose BEFORE physics.step so Ghost frame[0] is exact t=0.000ms (zero lead bias)
      if (!this.timerRunning && !this.finished && !this.controlsLocked) {
        if (inputState.throttle > 0.1 || inputState.brake > 0.1 || this.physics.velocity.lengthSq() > 4) {
          this.timerRunning = true;
        }
      }
      if (this.timerRunning && !this.finished && !this.isPracticeRun && !this.isEndlessMode) {
        this.pbRecorder.tick120Hz(this.physics.position, this.physics.quaternion, packInputMask(inputState));
      }
      this.physics.step(FIXED_DT, inputState, this.collider, lockMode);
      if (this.isEndlessMode) {
        this.updateEndlessProgress(FIXED_DT * 1000);
      } else {
        this.updateRaceProgress(FIXED_DT * 1000);
      }
      this.accumulator -= FIXED_DT;
    }

    const alpha = this.accumulator / FIXED_DT;
    this.physics.getInterpolatedTransform(alpha, this.interpPos, this.interpQuat);
    const renderLapTimeMs =
      this.timerRunning && !this.finished
        ? THREE.MathUtils.lerp(this.prevLapTimeMs, this.lapTimeMs, alpha)
        : this.lapTimeMs;
    const telemetry = this.physics.getTelemetry();

    // Update Local Car Visuals
    this.carMesh.group.position.copy(this.interpPos);
    this.carMesh.group.quaternion.copy(this.interpQuat);
    this.carMesh.updateVisuals(
      frameDt,
      telemetry.forwardSpeed,
      telemetry.steerAngle,
      telemetry.wheelCompressions,
      ((lockMode === 'none' && inputState.brake > 0.2) || (lockMode === 'finish_park' && telemetry.speedKmh > 1)) &&
        !telemetry.isAirBraking,
      telemetry.isBoosting
    );

    // Update Remote Ghosts before Camera so Spectator Mode follows fresh interpolated pose
    const localSpeedMs = this.physics.velocity.length();
    this.ghosts.forEach((ghost, id) => {
      ghost.update(
        frameDt,
        this.camera,
        this.currentProgress,
        localSpeedMs,
        this.lapTimeMs,
        this.track.totalLength,
        id === this.spectateTargetId,
        this.isEndlessMode
      );
    });

    // Camera: Spectator Mode (chase unfinished/alive teammate) OR Local Car
    const spectateGhost = this.spectateTargetId ? this.ghosts.get(this.spectateTargetId) : null;
    let focalPos = this.interpPos;
    let focalQuat = this.interpQuat;
    let focalColor = this.localColor;
    let focalDist = this.endlessMaxDistance;

    if (this.finished && spectateGhost) {
      const st = spectateGhost.getSpectateState();
      const targetPos = st.hasData ? st.pos : this.interpPos;
      const targetQuat = st.hasData ? st.quat : this.interpQuat;
      focalPos = targetPos;
      focalQuat = targetQuat;

      this.camController.update(
        frameDt,
        this.camera,
        targetPos,
        targetQuat,
        st.vel,
        st.speedKmh,
        st.isBoosting,
        true // force smooth chase camera while spectating
      );

      const info = this.network.getPlayers().find((p) => p.id === this.spectateTargetId);
      if (info) {
        focalColor = info.color;
        const { rank, total } = this.computeRankForPlayer(info.id);
        this.hud.setSpectateHud({
          name: `${info.slot + 1}P ${info.name}`,
          color: info.color,
          rank,
          total,
          speedKmh: st.speedKmh,
        });
      }

      if (this.isEndlessMode && this.endlessManager) {
        const spectateDist = Math.max(0, spectateGhost.lastProgress, info?.endlessDistance ?? 0);
        focalDist = spectateDist;
        this.endlessManager.syncAroundDistance(spectateDist + this.endlessStartOffsetS);
      }
    } else {
      this.camController.update(
        frameDt,
        this.camera,
        this.interpPos,
        this.interpQuat,
        this.physics.velocity,
        telemetry.speedKmh,
        telemetry.isBoosting,
        false
      );

      if (this.isEndlessMode && this.endlessManager) {
        this.endlessManager.syncAroundChunk(this.endlessActiveChunkIdx);
      }
    }

    // Dynamic Environment, Biome Gradient & Track Visuals Update
    if (this.isEndlessMode && this.endlessManager) {
      const blend = computeBiomeBlend(focalDist);
      this.endlessLastBiomeIdx = blend.alpha >= 0.5 ? blend.toIdx : blend.fromIdx;
      this.endlessCurrentBiomeName = blend.biomeName;
      this.environment.applyBlendedTheme(blend.fromTheme, blend.toTheme, blend.alpha);
      this.environment.update(focalPos);
      this.endlessManager.update(frameDt);

      this.endlessAccentA.set(blend.fromTheme.arenaGlow);
      this.endlessAccentB.set(blend.toTheme.arenaGlow);
      this.endlessAccentA.lerp(this.endlessAccentB, blend.alpha);
      const accentHex = `#${this.endlessAccentA.getHexString()}`;
      const radarTrailS = focalDist > 0 ? focalDist + this.endlessStartOffsetS : 0;
      this.minimap.setEndlessData(
        this.endlessManager.getMinimapSnapshot(this.endlessNextCpIdx - 1),
        accentHex,
        radarTrailS
      );
    } else {
      this.environment.update(focalPos);
      this.trackVisuals?.update(frameDt);
    }

    // Refresh camera world matrix once before projecting 3D ghost nameplates to prevent 1-frame lag
    this.camera.updateMatrixWorld();

    // Update PB Ghost & Shared Ghost playback strictly once per render frame (disabled in Endless mode)
    if (this.isEndlessMode) {
      this.pbGhost.update(frameDt, 0, this.camera, false);
      this.sharedGhost.update(frameDt, 0, this.camera, false);
    } else {
      this.pbGhost.update(frameDt, renderLapTimeMs, this.camera, !this.finished && this.pbGhostEnabled);
      this.sharedGhost.update(frameDt, renderLapTimeMs, this.camera, !this.finished);

      // Update Left-Docked Input Overlay (Ghost comparison only — never shows live local YOU keys during driving)
      const pbInputMask = this.pbGhost.getCurrentInputMask();
      const sharedInfo = this.sharedGhost.getInfo();
      const sharedInputMask = this.sharedGhost.getCurrentInputMask();
      this.hud.updateInputOverlay({
        enabled: this.inputOverlayEnabled && !this.finished,
        pb: {
          visible: this.pbGhostEnabled && this.pbGhost.hasInputRecording() && pbInputMask !== null,
          mask: pbInputMask ?? 0,
        },
        shared: {
          visible: Boolean(
            sharedInfo && sharedInfo.visible && this.sharedGhost.hasInputRecording() && sharedInputMask !== null
          ),
          name: sharedInfo?.name ?? '对手',
          color: sharedInfo?.color ?? '#00F5D4',
          mask: sharedInputMask ?? 0,
        },
      });
    }

    // Update Practice Save Marker, FX & Audio
    this.practiceMarker.update(frameDt);
    this.effects.update(
      frameDt,
      this.interpQuat,
      telemetry.speedKmh,
      telemetry.isDrifting,
      telemetry.driftIntensity,
      telemetry.isBoosting,
      telemetry.wheelHitPositions,
      telemetry.wheelHitNormals
    );

    if (telemetry.isBoosting && !this.wasBoosting) {
      this.sound.playBoost();
    }
    this.wasBoosting = telemetry.isBoosting;
    this.sound.update(telemetry.rpm, this.controlsLocked ? 0 : inputState.throttle, telemetry.driftIntensity, telemetry.isBoosting);

    // Broadcast 30Hz Full-Mesh Telemetry
    const flags =
      (telemetry.isDrifting ? STATE_FLAG_DRIFTING : 0) |
      (telemetry.isBoosting ? STATE_FLAG_BOOSTING : 0) |
      (inputState.brake > 0.2 ? STATE_FLAG_BRAKING : 0);

    this.network.sendState(
      this.physics.position.x,
      this.physics.position.y,
      this.physics.position.z,
      this.physics.quaternion.x,
      this.physics.quaternion.y,
      this.physics.quaternion.z,
      this.physics.quaternion.w,
      this.physics.velocity.x,
      this.physics.velocity.y,
      this.physics.velocity.z,
      telemetry.steerAngle,
      flags,
      this.activeCpIndex,
      this.currentProgress,
      this.lapTimeMs
    );

    // Update Cup Mode closing countdown banner & 5s inter-round progress bar when active
    if (this.isCupActive() && this.cupState.phase === 'racing' && this.cupState.finishCountdownEndsAt !== null) {
      const remSec = Math.max(0, (this.cupState.finishCountdownEndsAt - Date.now()) / 1000);
      this.hud.setCupFinishCountdown(remSec);
    } else {
      this.hud.setCupFinishCountdown(null);
    }
    if (this.isCupActive() && this.cupState.phase === 'round_summary' && this.cupState.nextRoundAtEpoch !== null) {
      const remMs = Math.max(0, this.cupState.nextRoundAtEpoch - Date.now());
      this.hud.updateCupNextRoundTimer(remMs, 5000);
    }

    // Update HUD & non-visual QA data attributes
    if (this.isEndlessMode) {
      this.hud.updateEndlessHud(
        telemetry,
        this.endlessRemainingMs,
        this.endlessMaxDistance,
        this.endlessCpCount,
        this.endlessCurrentBiomeName
      );
    } else {
      const totalCheckpoints = this.track.checkpoints.length - 2;
      this.hud.updateVehicle(telemetry, this.lapTimeMs, Math.min(this.activeCpIndex, totalCheckpoints), totalCheckpoints);
    }

    const hudRoot = document.getElementById('hud');
    if (hudRoot) {
      hudRoot.dataset.speed = String(Math.round(telemetry.speedKmh));
      hudRoot.dataset.y = this.physics.position.y.toFixed(2);
      hudRoot.dataset.z = this.physics.position.z.toFixed(1);
      hudRoot.dataset.grounded = String(telemetry.groundedCount);
      hudRoot.dataset.cp = String(this.activeCpIndex);
      hudRoot.dataset.gear = String(telemetry.gear);
      hudRoot.dataset.boosting = telemetry.isBoosting ? '1' : '0';
      hudRoot.dataset.drifting = telemetry.isDrifting ? '1' : '0';
      hudRoot.dataset.pbGhost = this.pbGhost.hasRecording() ? '1' : '0';
      hudRoot.dataset.sharedGhost = this.sharedGhost.hasGhost() ? '1' : '0';
      hudRoot.dataset.practice = this.isPracticeRun ? '1' : '0';
      hudRoot.dataset.hasSave = this.savedPracticeState ? '1' : '0';
      hudRoot.dataset.spectating = this.spectateTargetId ? '1' : '0';
      hudRoot.dataset.tuningSpeed = this.physics.getTuning().topSpeed.toFixed(2);
      hudRoot.dataset.carColor = this.localColor;
      hudRoot.dataset.cupActive = this.isCupActive() ? '1' : '0';
      hudRoot.dataset.cupPhase = this.cupState.phase;
      hudRoot.dataset.cupRound = String(this.cupState.currentRound);
      hudRoot.dataset.cupLap = String(this.cupCurrentLap);
      hudRoot.dataset.trackId = this.currentTrackId;
      hudRoot.dataset.endless = this.isEndlessMode ? '1' : '0';
      hudRoot.dataset.endlessDifficulty = this.endlessDifficulty;
    }

    // Update Bottom-Left Scheme B Minimap (local car arrow + multiplayer rival dots only; follows focal car in Endless spectate)
    const spectatingEndless = Boolean(this.isEndlessMode && this.finished && spectateGhost);
    this.minimapRivals.length = 0;
    const localId = this.network.getLocalId();
    for (const p of this.network.getPlayers()) {
      if (spectatingEndless) {
        if (p.id === this.spectateTargetId) continue;
        if (p.id === localId) {
          this.minimapRivals.push({ x: this.interpPos.x, z: this.interpPos.z, color: this.localColor });
          continue;
        }
      } else if (p.id === localId) {
        continue;
      }
      const ghost = this.ghosts.get(p.id);
      if (!ghost) continue;
      const st = ghost.getSpectateState();
      if (st.hasData) {
        this.minimapRivals.push({ x: st.pos.x, z: st.pos.z, color: p.color });
      }
    }
    const radarPos = spectatingEndless ? focalPos : this.interpPos;
    const radarQuat = spectatingEndless ? focalQuat : this.interpQuat;
    const radarColor = spectatingEndless ? focalColor : this.localColor;
    this.minimapFwd.set(0, 0, -1).applyQuaternion(radarQuat);
    const carHeading = Math.atan2(this.minimapFwd.x, -this.minimapFwd.z);
    this.minimap.render({
      carX: radarPos.x,
      carZ: radarPos.z,
      carHeading,
      carColor: radarColor,
      activeSampleIdx: this.lastHintSampleIdx,
      rivals: this.minimapRivals,
    });

    this.renderer.render(this.scene, this.camera);
  };
}

new GameApp();
