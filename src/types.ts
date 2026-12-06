import * as THREE from 'three';

export interface InputState {
  throttle: number;
  brake: number;
  steer: number;
}

export const INPUT_MASK_W = 1 << 0;
export const INPUT_MASK_S = 1 << 1;
export const INPUT_MASK_A = 1 << 2;
export const INPUT_MASK_D = 1 << 3;

export function packInputMask(input: InputState): number {
  return (
    (input.throttle > 0.1 ? INPUT_MASK_W : 0) |
    (input.brake > 0.1 ? INPUT_MASK_S : 0) |
    (input.steer < -0.1 ? INPUT_MASK_A : 0) |
    (input.steer > 0.1 ? INPUT_MASK_D : 0)
  );
}

export type SurfaceType = 'road' | 'curb' | 'boost' | 'wall';

export type TrackEnclosure = 'none' | 'tunnel' | 'dome';

export interface TrackSample {
  pos: THREE.Vector3;
  tangent: THREE.Vector3;
  right: THREE.Vector3;
  up: THREE.Vector3;
  halfWidth: number;
  bankAngle: number;
  s: number;
  sTotal: number;
  sectionIdx: number;
  isBoost: boolean;
  hasCurb: boolean;
  hasWall: boolean;
  enclosure: TrackEnclosure;
  isLoop: boolean;
}

export interface CheckpointDef {
  index: number;
  pos: THREE.Vector3;
  tangent: THREE.Vector3;
  up: THREE.Vector3;
  right: THREE.Vector3;
  halfWidth: number;
  sTotal: number;
  isStart?: boolean;
  isFinish?: boolean;
}

export interface VehicleTelemetry {
  speedKmh: number;
  forwardSpeed: number;
  rpm: number;
  gear: number | 'R';
  groundedCount: number;
  isDrifting: boolean;
  driftIntensity: number;
  isBoosting: boolean;
  isAirBraking: boolean;
  steerAngle: number;
  slipAngle: number;
  wheelCompressions: [number, number, number, number];
  wheelHitPositions: (THREE.Vector3 | null)[];
  wheelHitNormals: (THREE.Vector3 | null)[];
}

export interface VehicleTuning {
  steeringSensitivity: number; // 0.6 ~ 1.5
  driftGrip: number;           // 0.5 ~ 1.5
  topSpeed: number;            // 0.8 ~ 1.3
  gravityScale: number;        // 0.8 ~ 1.3
}

export const DEFAULT_TUNING: VehicleTuning = {
  steeringSensitivity: 1.0,
  driftGrip: 1.0,
  topSpeed: 1.0,
  gravityScale: 1.0,
};

export interface PbGhostData {
  totalTimeMs: number;
  sampleHz: number;
  dataB64: string;
  inputsB64?: string;
}

export interface NetPlayerState {
  id: string;
  px: number;
  py: number;
  pz: number;
  qx: number;
  qy: number;
  qz: number;
  qw: number;
  vx: number;
  vy: number;
  vz: number;
  steer: number;
  flags: number;
  cpIndex: number;
  progress: number;
  raceTimeMs: number;
  timestamp: number;
}

export const STATE_FLAG_DRIFTING = 1 << 0;
export const STATE_FLAG_BOOSTING = 1 << 1;
export const STATE_FLAG_BRAKING = 1 << 2;

// Fixed 4-slot high-contrast livery & trail colors:
// 1P (Host): Fluorescent Yellow | 2P: Cyber Cyan | 3P: Flame Orange | 4P: Neon Purple
export const SLOT_COLORS = ['#FFE600', '#00F5D4', '#FF5500', '#B537F2'] as const;

export interface RoomPlayerInfo {
  id: string;
  name: string;
  slot: number;
  color: string;
  isHost: boolean;
  finishTimeMs: number | null;
  cpIndex: number;
  progress: number;
  endlessDistance?: number;
  endlessEliminated?: boolean;
}

export type EndlessDifficultyId = 'easy' | 'normal' | 'hard';
export const DEFAULT_ENDLESS_DIFFICULTY: EndlessDifficultyId = 'normal';
export const ENDLESS_DIFFICULTY_IDS: readonly EndlessDifficultyId[] = ['easy', 'normal', 'hard'] as const;

export interface EndlessDifficultyPreset {
  id: EndlessDifficultyId;
  label: string;
  initialTimeMs: number;
  cpBonusMs: number;
  maxTimeMs: number;
  rampDistanceM: number;
  startHalfWidth: number;
  endHalfWidth: number;
  maxSpeedScale: number;
}

export const ENDLESS_DIFFICULTY_PRESETS: Record<EndlessDifficultyId, EndlessDifficultyPreset> = {
  easy: {
    id: 'easy',
    label: '简单',
    initialTimeMs: 20000,
    cpBonusMs: 11000,
    maxTimeMs: 45000,
    rampDistanceM: 4000,
    startHalfWidth: 10.5,
    endHalfWidth: 8.0,
    maxSpeedScale: 1.18,
  },
  normal: {
    id: 'normal',
    label: '中等',
    initialTimeMs: 18000,
    cpBonusMs: 8000,
    maxTimeMs: 32000,
    rampDistanceM: 3000,
    startHalfWidth: 10.0,
    endHalfWidth: 7.2,
    maxSpeedScale: 1.18,
  },
  hard: {
    id: 'hard',
    label: '困难',
    initialTimeMs: 15000,
    cpBonusMs: 5000,
    maxTimeMs: 22000,
    rampDistanceM: 2200,
    startHalfWidth: 9.2,
    endHalfWidth: 6.6,
    maxSpeedScale: 1.18,
  },
};

export function isValidEndlessDifficulty(value: unknown): value is EndlessDifficultyId {
  return value === 'easy' || value === 'normal' || value === 'hard';
}

export type CupFinishRule = 'instant' | 'countdown' | 'wait_all';
export type CupMapRotation = 'single' | 'cycle' | 'random';

export interface CupConfig {
  totalRounds: number;       // 1 ~ 20 (default 5)
  lapsPerRound: number;      // 1 ~ 10 (default 1)
  pointsPerRank: number[];   // e.g. [1, 0]; DNF always 0
  finishRule: CupFinishRule; // 'instant' | 'countdown' | 'wait_all'
  countdownSeconds: number;  // 3 ~ 120 (default 15), used when finishRule === 'countdown'
  mapRotation: CupMapRotation; // 'single' | 'cycle' | 'random'
}

export const DEFAULT_CUP_CONFIG: CupConfig = {
  totalRounds: 5,
  lapsPerRound: 1,
  pointsPerRank: [1, 0],
  finishRule: 'countdown',
  countdownSeconds: 15,
  mapRotation: 'single',
};

export type CupPhase = 'idle' | 'racing' | 'round_summary' | 'podium';

export interface CupRoundPlayerResult {
  id: string;
  name: string;
  slot: number;
  color: string;
  finishTimeMs: number | null;
  isDnf: boolean;
  roundRank: number;
  roundPoints: number;
  totalPoints: number;
}

export interface CupState {
  active: boolean;
  phase: CupPhase;
  config: CupConfig;
  currentRound: number;
  totals: Record<string, number>;
  roundResults: CupRoundPlayerResult[];
  finishCountdownEndsAt: number | null;
  firstFinisherName: string | null;
  instantEndedByName: string | null;
  nextRoundAtEpoch: number | null;
  nextTrackName?: string | null;
}

export function parsePointsPerRank(raw: string): number[] {
  const parts = raw
    .replace(/，/g, ',')
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  const nums: number[] = [];
  for (const part of parts) {
    const n = Math.floor(Number(part));
    if (Number.isFinite(n) && n >= 0) {
      nums.push(Math.min(9999, n));
    }
  }
  return nums.length > 0 ? nums : [...DEFAULT_CUP_CONFIG.pointsPerRank];
}

export function sanitizeCupConfig(input: Partial<CupConfig> | null | undefined): CupConfig {
  const totalRounds = Math.max(1, Math.min(20, Math.round(Number(input?.totalRounds) || DEFAULT_CUP_CONFIG.totalRounds)));
  const lapsPerRound = Math.max(1, Math.min(10, Math.round(Number(input?.lapsPerRound) || DEFAULT_CUP_CONFIG.lapsPerRound)));
  const finishRule: CupFinishRule =
    input?.finishRule === 'instant' || input?.finishRule === 'countdown' || input?.finishRule === 'wait_all'
      ? input.finishRule
      : DEFAULT_CUP_CONFIG.finishRule;
  const countdownSeconds = Math.max(
    3,
    Math.min(120, Math.round(Number(input?.countdownSeconds) || DEFAULT_CUP_CONFIG.countdownSeconds))
  );
  const mapRotation: CupMapRotation =
    input?.mapRotation === 'single' || input?.mapRotation === 'cycle' || input?.mapRotation === 'random'
      ? input.mapRotation
      : DEFAULT_CUP_CONFIG.mapRotation;
  const rawPts = Array.isArray(input?.pointsPerRank) ? input.pointsPerRank : DEFAULT_CUP_CONFIG.pointsPerRank;
  const pointsPerRank = rawPts
    .map((v) => Math.floor(Number(v)))
    .filter((v) => Number.isFinite(v) && v >= 0)
    .map((v) => Math.min(9999, v));

  return {
    totalRounds,
    lapsPerRound,
    pointsPerRank: pointsPerRank.length > 0 ? pointsPerRank : [...DEFAULT_CUP_CONFIG.pointsPerRank],
    finishRule,
    countdownSeconds,
    mapRotation,
  };
}
