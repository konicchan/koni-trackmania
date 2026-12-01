import './style.css';
import * as THREE from 'three';
import { InputManager } from './input/InputManager';
import { StadiumTrack } from './track/StadiumTrack';
import { buildTrackVisuals } from './track/TrackMeshBuilder';
import { TrackCollider } from './physics/TrackCollider';
import { FIXED_DT, VehicleLockMode, VehiclePhysics } from './physics/VehiclePhysics';
import { StadiumEnvironment } from './scene/StadiumEnvironment';
import { CarMesh } from './scene/CarMesh';
import { CameraController } from './scene/CameraController';
import { EffectsManager } from './scene/EffectsManager';
import { SoundEngine } from './audio/SoundEngine';
import { NetworkManager } from './net/NetworkManager';
import { RemoteGhost } from './net/RemoteGhost';
import { PbGhostPlayer, PbGhostRecorder } from './net/PbGhost';
import { HudManager } from './ui/HudManager';
import {
  RoomPlayerInfo,
  SLOT_COLORS,
  STATE_FLAG_BOOSTING,
  STATE_FLAG_BRAKING,
  STATE_FLAG_DRIFTING,
} from './types';

const PB_TIME_KEY = 'tm_stadium_pb_ms';
const PB_SPLITS_KEY = 'tm_stadium_pb_splits';

class GameApp {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly track: StadiumTrack;
  private readonly trackVisuals: ReturnType<typeof buildTrackVisuals>;
  private readonly collider: TrackCollider;
  private readonly physics: VehiclePhysics;
  private readonly environment: StadiumEnvironment;
  private readonly carMesh: CarMesh;
  private readonly camController: CameraController;
  private readonly effects: EffectsManager;
  private readonly sound: SoundEngine;
  private readonly hud: HudManager;
  private readonly network: NetworkManager;
  private readonly input: InputManager;
  private readonly nameplateRoot = document.getElementById('nameplates')!;

  private readonly ghosts = new Map<string, RemoteGhost>();
  private readonly pbRecorder = new PbGhostRecorder();
  private readonly pbGhost: PbGhostPlayer;
  private localColor: string = SLOT_COLORS[0];

  // Race state
  private lapTimeMs = 0;
  private timerRunning = false;
  private finished = false;
  private lastFinishIsNewPb = false;
  private activeCpIndex = 0;
  private lastHintSampleIdx = 0;
  private currentProgress = 0;
  private currentSplits: number[] = [];
  private pbTimeMs: number | null = null;
  private pbSplits: number[] = [];

  // Spectator state (auto-activated on finish when teammates are still racing)
  private spectateTargetId: string | null = null;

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
    const savedPb = localStorage.getItem(PB_TIME_KEY);
    if (savedPb) {
      const parsed = Number(savedPb);
      if (Number.isFinite(parsed) && parsed > 0) this.pbTimeMs = parsed;
    }
    const savedSplits = localStorage.getItem(PB_SPLITS_KEY);
    if (savedSplits) {
      try {
        const arr = JSON.parse(savedSplits);
        if (Array.isArray(arr)) this.pbSplits = arr;
      } catch {
        // ignore invalid storage
      }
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

    // Track & Physics
    this.track = new StadiumTrack();
    this.trackVisuals = buildTrackVisuals(this.track);
    this.scene.add(this.trackVisuals.group);

    this.collider = new TrackCollider(this.track);
    this.physics = new VehiclePhysics();

    // Environment, Local Car (defaults to 1P Fluorescent Yellow), PB Ghost, Camera & FX
    this.environment = new StadiumEnvironment(this.scene);
    this.carMesh = new CarMesh({ color: SLOT_COLORS[0], isGhost: false });
    this.scene.add(this.carMesh.group);

    this.pbGhost = new PbGhostPlayer(this.scene, this.nameplateRoot);

    this.camController = new CameraController();
    const speedCanvas = document.getElementById('speedlines') as HTMLCanvasElement;
    this.effects = new EffectsManager(this.scene, this.carMesh.group, speedCanvas);
    this.effects.setTrailColor(SLOT_COLORS[0]);
    this.sound = new SoundEngine();

    // HUD & Networking
    this.network = new NetworkManager({
      onStatusChange: (status, connected) => this.hud.setNetworkStatus(status, connected),
      onRosterChange: (players, localId, isHost, roomCode) => {
        this.hud.updateRoster(players, localId, isHost, roomCode);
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
      onCountdownTrigger: (delayMs) => {
        window.setTimeout(() => this.startCountdown(), delayMs);
      },
      onFinishUpdate: (players) => {
        if (this.finished) {
          this.hud.updateLeaderboard(players);
          this.refreshSpectateTarget();
        }
      },
      onError: (msg) => this.hud.showErrorToast(msg),
    });

    this.hud = new HudManager({
      onCreateRoom: () => this.network.createRoom(),
      onJoinRoom: (code) => this.network.joinRoom(code),
      onLeaveRoom: () => {
        this.network.leaveRoom();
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
      onToggleMute: () => this.sound.toggleMute(),
      onRestartLap: () => this.restartLap(),
      onTuningChange: (tuning) => this.physics.setTuning(tuning),
      onShowLeaderboard: () => {
        if (this.finished) {
          this.hud.showFinishModal(this.lapTimeMs, this.lastFinishIsNewPb, this.network.getPlayers());
        }
      },
    });
    this.hud.setPersonalBest(this.pbTimeMs);
    this.hud.setCameraLabel(this.camController.mode);

    // Apply persisted car color once both HUD and NetworkManager are constructed
    const initialColor = this.hud.getSelectedColor();
    this.localColor = initialColor;
    this.carMesh.setAccentColor(initialColor);
    this.effects.setTrailColor(initialColor);
    this.network.setLocalColor(initialColor);

    // Input Bindings (including Tab for cycling spectated teammates)
    this.input = new InputManager({
      onResetCheckpoint: () => this.resetToCheckpoint(),
      onRestartLap: () => this.restartLap(),
      onToggleCamera: () => {
        const mode = this.camController.toggleMode();
        this.hud.setCameraLabel(mode);
      },
      onCycleSpectate: () => this.cycleSpectateTarget(),
      onFirstInteraction: () => this.sound.unlock(),
    });

    window.addEventListener('resize', this.handleResize);

    // Spawn at Start Gantry (or optional test spawn via ?spawn=jump|bank|finish_approach)
    this.restartLap();
    this.applyOptionalSpawnParam();

    // Auto-join room when opened via invite link (?room=XXXX)
    const rawRoom = new URLSearchParams(window.location.search).get('room');
    if (rawRoom) {
      const cleanRoom = rawRoom.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (cleanRoom.length === 4) {
        this.hud.setRoomCodeInput(cleanRoom);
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
          spectateTargetId: this.spectateTargetId,
          tuning: this.physics.getTuning(),
          trackLength: Math.round(this.track.totalLength),
        };
      },
    };

    requestAnimationFrame(this.loop);
  }

  private handleResize = (): void => {
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.effects.resize();
  };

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
      // Everyone finished (or solo) -> exit spectate & show final leaderboard modal
      if (this.spectateTargetId !== null) {
        this.spectateTargetId = null;
        this.hud.setSpectateHud(null);
        this.hud.showFinishModal(this.lapTimeMs, this.lastFinishIsNewPb, this.network.getPlayers());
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
    this.restartLap();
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

  public restartLap(): void {
    const start = this.track.startSpawn;
    this.physics.resetToTransform(start.pos, start.tangent, start.up);
    this.camController.snap();
    this.effects.clearSkids();
    this.trackVisuals.resetCheckpoints();
    this.hud.hideFinishModal();
    this.hud.setSpectateHud(null);

    this.pbRecorder.reset();
    this.spectateTargetId = null;
    this.lapTimeMs = 0;
    this.timerRunning = false;
    this.finished = false;
    this.lastFinishIsNewPb = false;
    this.activeCpIndex = 0;
    this.lastHintSampleIdx = 0;
    this.currentProgress = 0;
    this.currentSplits = [];
    this.controlsLocked = false;
    this.countdownRemaining = 0;
    this.hud.setCountdown(null);
    this.network.resetLocalProgress();
  }

  public resetToCheckpoint(): void {
    if (this.controlsLocked || this.finished) return;
    const cp = this.track.checkpoints[this.activeCpIndex] ?? this.track.startSpawn;
    this.physics.resetToTransform(cp.pos, cp.tangent, cp.up);
    this.camController.snap();
  }

  private updateRaceProgress(dtMs: number): void {
    const input = this.input.getState();

    if (!this.timerRunning && !this.finished && !this.controlsLocked) {
      if (input.throttle > 0.1 || input.brake > 0.1 || this.physics.velocity.lengthSq() > 4) {
        this.timerRunning = true;
      }
    }

    if (this.timerRunning && !this.finished) {
      this.lapTimeMs += dtMs;
      this.pbRecorder.tick120Hz(this.physics.position, this.physics.quaternion);
    }

    if (this.physics.position.y < -40) {
      this.resetToCheckpoint();
      return;
    }

    const prog = this.track.getProgressAtPosition(this.physics.position, this.lastHintSampleIdx);
    this.lastHintSampleIdx = prog.sampleIdx;
    this.currentProgress = prog.progress;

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
          this.handleFinish();
        } else {
          this.trackVisuals.flashCheckpoint(cp.index);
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

  private handleFinish(): void {
    this.finished = true;
    this.timerRunning = false;
    this.controlsLocked = true; // Smoothly brake & park local car in finish runoff
    this.sound.playFinish();

    let isNewPb = false;
    if (this.pbTimeMs === null || this.lapTimeMs < this.pbTimeMs) {
      this.pbTimeMs = this.lapTimeMs;
      this.pbSplits = [...this.currentSplits];
      localStorage.setItem(PB_TIME_KEY, String(Math.round(this.pbTimeMs)));
      localStorage.setItem(PB_SPLITS_KEY, JSON.stringify(this.pbSplits));
      this.hud.setPersonalBest(this.pbTimeMs);
      isNewPb = true;

      // Compress & save 30Hz PB Ghost trajectory to localStorage
      const ghostData = this.pbRecorder.encode(this.lapTimeMs);
      if (ghostData) {
        this.pbGhost.saveAndLoad(ghostData);
      }
    }
    this.lastFinishIsNewPb = isNewPb;

    this.network.reportLocalFinish(this.lapTimeMs);

    // If in multiplayer and teammates are still racing, auto-enter Spectator Mode!
    const unfinished = this.getUnfinishedRemotePlayers();
    if (this.network.getRoomCode() && unfinished.length > 0) {
      this.spectateTargetId = unfinished[0].id;
      this.hud.showFinishBannerToast(this.lapTimeMs, isNewPb);
    } else {
      this.spectateTargetId = null;
      this.hud.setSpectateHud(null);
      this.hud.showFinishModal(this.lapTimeMs, isNewPb, this.network.getPlayers());
    }
  }

  private computeRankForPlayer(playerId: string): { rank: number; total: number } {
    const players = this.network.getPlayers();
    const sorted = [...players].sort((a, b) => {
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
      this.physics.step(FIXED_DT, inputState, this.collider, lockMode);
      this.updateRaceProgress(FIXED_DT * 1000);
      this.accumulator -= FIXED_DT;
    }

    const alpha = this.accumulator / FIXED_DT;
    this.physics.getInterpolatedTransform(alpha, this.interpPos, this.interpQuat);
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
        id === this.spectateTargetId
      );
    });

    // Camera: Spectator Mode (chase unfinished teammate) OR Local Car
    const spectateGhost = this.spectateTargetId ? this.ghosts.get(this.spectateTargetId) : null;
    if (this.finished && spectateGhost) {
      const st = spectateGhost.getSpectateState();
      const targetPos = st.hasData ? st.pos : this.interpPos;
      const targetQuat = st.hasData ? st.quat : this.interpQuat;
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
      this.environment.update(targetPos);

      const info = this.network.getPlayers().find((p) => p.id === this.spectateTargetId);
      if (info) {
        const { rank, total } = this.computeRankForPlayer(info.id);
        this.hud.setSpectateHud({
          name: `${info.slot + 1}P ${info.name}`,
          color: info.color,
          rank,
          total,
          speedKmh: st.speedKmh,
        });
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
      this.environment.update(this.interpPos);
    }

    // Update PB Ghost playback synchronized with current lap timer
    this.pbGhost.update(frameDt, this.lapTimeMs, this.camera, !this.finished);

    // Update Track, FX & Audio
    this.trackVisuals.update(frameDt);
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

    // Update HUD & non-visual QA data attributes
    const totalCheckpoints = this.track.checkpoints.length - 2;
    this.hud.updateVehicle(telemetry, this.lapTimeMs, Math.min(this.activeCpIndex, totalCheckpoints), totalCheckpoints);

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
      hudRoot.dataset.spectating = this.spectateTargetId ? '1' : '0';
      hudRoot.dataset.tuningSpeed = this.physics.getTuning().topSpeed.toFixed(2);
      hudRoot.dataset.carColor = this.localColor;
    }

    this.renderer.render(this.scene, this.camera);
  };
}

new GameApp();
