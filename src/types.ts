import * as THREE from 'three';

export interface InputState {
  throttle: number;
  brake: number;
  steer: number;
}

export type SurfaceType = 'road' | 'curb' | 'boost' | 'wall';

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
}
