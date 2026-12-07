import * as THREE from 'three';
import { TrackCollider } from '../physics/TrackCollider';
import {
  CheckpointDef,
  DEFAULT_ENDLESS_DIFFICULTY,
  ENDLESS_DIFFICULTY_PRESETS,
  EndlessDifficultyId,
  TrackEnclosure,
  TrackSample,
} from '../types';
import { JumpGapDef } from './StadiumTrack';
import {
  buildEndlessChunkVisuals,
  ChunkVisuals,
  EndlessTrackResourcePool,
} from './TrackMeshBuilder';
import {
  buildInterpolatedTheme,
  CheckpointMarkerSpec,
  computeBiomeBlend,
  HelixLoopSpec,
  TrackControlNode,
  TrackSectionConfig,
  TrackSectionSegment,
} from './TrackRegistry';

export type EndlessTemplateKind =
  | 'straight_boost'
  | 's_chicane'
  | 'curb_hairpin'
  | 'banked_bowl'
  | 'big_jump'
  | 'neon_tunnel'
  | 'glass_dome'
  | 'helix_loop'
  | 'rollercoaster'
  | 'high_bank_sweeper'
  | 'corkscrew_dive'
  | 'sky_ridge'
  | 'split_route';

export type TemplateSpeedTier = 'low' | 'mid' | 'high';
export type TemplateRhythmCategory = 'fast_flow' | 'tech_turn' | 'spectacle';

export interface TemplateMeta {
  entrySpeed: TemplateSpeedTier;
  exitSpeed: TemplateSpeedTier;
  category: TemplateRhythmCategory;
  minChunk: number;
  cooldown: number;
  baseWeight: number;
  modifierCompatible: boolean;
}

export const TEMPLATE_META: Record<EndlessTemplateKind, TemplateMeta> = {
  straight_boost: {
    entrySpeed: 'low',
    exitSpeed: 'high',
    category: 'fast_flow',
    minChunk: 0,
    cooldown: 3,
    baseWeight: 1.0,
    modifierCompatible: true,
  },
  rollercoaster: {
    entrySpeed: 'mid',
    exitSpeed: 'high',
    category: 'fast_flow',
    minChunk: 1,
    cooldown: 3,
    baseWeight: 1.0,
    modifierCompatible: false,
  },
  high_bank_sweeper: {
    entrySpeed: 'high',
    exitSpeed: 'high',
    category: 'fast_flow',
    minChunk: 1,
    cooldown: 3,
    baseWeight: 1.0,
    modifierCompatible: true,
  },
  banked_bowl: {
    entrySpeed: 'high',
    exitSpeed: 'high',
    category: 'fast_flow',
    minChunk: 1,
    cooldown: 3,
    baseWeight: 1.0,
    modifierCompatible: true,
  },
  neon_tunnel: {
    entrySpeed: 'mid',
    exitSpeed: 'high',
    category: 'fast_flow',
    minChunk: 1,
    cooldown: 3,
    baseWeight: 1.0,
    modifierCompatible: false,
  },
  glass_dome: {
    entrySpeed: 'mid',
    exitSpeed: 'high',
    category: 'fast_flow',
    minChunk: 1,
    cooldown: 3,
    baseWeight: 1.0,
    modifierCompatible: false,
  },
  corkscrew_dive: {
    entrySpeed: 'mid',
    exitSpeed: 'high',
    category: 'fast_flow',
    minChunk: 1,
    cooldown: 3,
    baseWeight: 1.0,
    modifierCompatible: true,
  },
  s_chicane: {
    entrySpeed: 'mid',
    exitSpeed: 'mid',
    category: 'tech_turn',
    minChunk: 1,
    cooldown: 3,
    baseWeight: 1.0,
    modifierCompatible: true,
  },
  curb_hairpin: {
    entrySpeed: 'mid',
    exitSpeed: 'low',
    category: 'tech_turn',
    minChunk: 1,
    cooldown: 3,
    baseWeight: 1.0,
    modifierCompatible: false,
  },
  split_route: {
    entrySpeed: 'mid',
    exitSpeed: 'high',
    category: 'spectacle',
    minChunk: 3,
    cooldown: 6,
    baseWeight: 0.55,
    modifierCompatible: false,
  },
  big_jump: {
    entrySpeed: 'high',
    exitSpeed: 'mid',
    category: 'spectacle',
    minChunk: 2,
    cooldown: 3,
    baseWeight: 1.6,
    modifierCompatible: false,
  },
  helix_loop: {
    entrySpeed: 'high',
    exitSpeed: 'mid',
    category: 'spectacle',
    minChunk: 3,
    cooldown: 7,
    baseWeight: 0.45,
    modifierCompatible: false,
  },
  sky_ridge: {
    entrySpeed: 'mid',
    exitSpeed: 'mid',
    category: 'spectacle',
    minChunk: 4,
    cooldown: 4,
    baseWeight: 1.0,
    modifierCompatible: false,
  },
};

const ALL_TEMPLATES: readonly EndlessTemplateKind[] = Object.keys(
  TEMPLATE_META
) as EndlessTemplateKind[];

export interface EndlessDifficulty {
  speedScale: number;
  halfWidth: number;
}

export interface EndlessProgressResult {
  sTotal: number;
  chunkIdx: number;
  sampleIdx: number;
  distanceSq: number;
}

export interface EndlessMinimapSnapshot {
  sections: Array<{ points: Array<{ x: number; z: number; sTotal: number }> }>;
  jumpConnectors: Array<{ ax: number; az: number; bx: number; bz: number }>;
  checkpoints: Array<{ x: number; z: number; angle: number; passed: boolean }>;
}

interface ChunkBlueprint {
  chunkIdx: number;
  template: EndlessTemplateKind;
  startS: number;
  endS: number;
  length: number;
  startPos: THREE.Vector3;
  startYaw: number;
  startHalfWidth: number;
  endPos: THREE.Vector3;
  endYaw: number;
  endHalfWidth: number;
  sections: TrackSectionConfig[];
  checkpoints: CheckpointDef[];
}

interface MaterializedChunk {
  spec: ChunkBlueprint;
  samples: TrackSample[];
  sectionSampleRanges: [number, number][];
  checkpoints: CheckpointDef[];
  jumpGaps: JumpGapDef[];
  visuals: ChunkVisuals;
}

interface BuiltChunkGeometry {
  samples: TrackSample[];
  sectionSampleRanges: [number, number][];
  checkpoints: CheckpointDef[];
  jumpGaps: JumpGapDef[];
  length: number;
}

interface TemplateBuildResult {
  sections: TrackSectionConfig[];
  endPos: THREE.Vector3;
  endYaw: number;
  endHalfWidth: number;
}

const MAX_SECTOR_YAW = THREE.MathUtils.degToRad(70); // Leaves headroom for spline overshoot so all tangents stay strictly inside [-75°, +75°]
const MIN_ELEVATION_Y = 12;
const MAX_ELEVATION_Y = 72;
const TARGET_MIN_Y = 16;
const TARGET_MAX_Y = 56;
const SAFE_NODE_MIN_Y = MIN_ELEVATION_Y + 2.0; // Spline dip margin so interpolated samples stay strictly >= 12
const SAFE_NODE_MAX_Y = MAX_ELEVATION_Y - 2.5; // Spline crest margin so interpolated samples stay strictly <= 72
const CHUNKS_BEHIND = 2;
const CHUNKS_AHEAD = 3;

function createMulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clampYaw(yaw: number): number {
  return THREE.MathUtils.clamp(yaw, -MAX_SECTOR_YAW, MAX_SECTOR_YAW);
}

function clampElev(y: number): number {
  return THREE.MathUtils.clamp(y, SAFE_NODE_MIN_Y, SAFE_NODE_MAX_Y);
}

function yawToForward(yaw: number): THREE.Vector3 {
  return new THREE.Vector3(Math.sin(yaw), 0, -Math.cos(yaw));
}

function yawToRight(yaw: number): THREE.Vector3 {
  return new THREE.Vector3(Math.cos(yaw), 0, Math.sin(yaw));
}

export function computeEndlessDifficulty(
  distanceMeters: number,
  difficulty: EndlessDifficultyId = DEFAULT_ENDLESS_DIFFICULTY
): EndlessDifficulty {
  const preset =
    ENDLESS_DIFFICULTY_PRESETS[difficulty] ??
    ENDLESS_DIFFICULTY_PRESETS[DEFAULT_ENDLESS_DIFFICULTY];
  const d = Math.max(0, Number.isFinite(distanceMeters) ? distanceMeters : 0);
  const rampT = THREE.MathUtils.clamp(d / Math.max(1, preset.rampDistanceM), 0, 1);
  return {
    speedScale: THREE.MathUtils.lerp(1.0, preset.maxSpeedScale, rampT),
    halfWidth: THREE.MathUtils.lerp(preset.startHalfWidth, preset.endHalfWidth, rampT),
  };
}

/**
 * Helper to lay down smooth C1-continuous control nodes with automatic sector/elevation bounds.
 */
class PathCursor {
  public x: number;
  public y: number;
  public z: number;
  public yaw: number;
  public readonly nodes: TrackControlNode[] = [];
  private leadInDone = false;
  private stepsAfterLeadIn = 0;

  constructor(startPos: THREE.Vector3, startYaw: number, startHalfWidth: number) {
    this.x = startPos.x;
    this.y = startPos.y;
    this.z = startPos.z;
    this.yaw = clampYaw(startYaw);
    this.nodes.push({
      pos: [this.x, this.y, this.z],
      halfWidth: startHalfWidth,
      bankDeg: 0,
      hasCurb: false,
      hasWall: true,
    });
  }

  public addLeadIn(halfWidth: number): void {
    // 2 additional collinear nodes at +6m and +12m so P0, P1, P2 are strictly collinear along startYaw
    this.step(6, this.yaw, this.y, halfWidth, 0, false, true);
    this.step(6, this.yaw, this.y, halfWidth, 0, false, true);
    this.leadInDone = true;
    this.stepsAfterLeadIn = 0;
  }

  public addLeadOut(halfWidth: number, targetY?: number): void {
    const finalY = targetY !== undefined ? clampElev(targetY) : this.y;
    // 2 collinear +6m nodes (+12m total) at endYaw & finalY for strict horizontal C1 seam continuity
    this.step(6, this.yaw, finalY, halfWidth, 0, false, true, true);
    this.step(6, this.yaw, finalY, halfWidth, 0, false, true, true);
  }

  public step(
    dist: number,
    nextYaw: number,
    nextY: number,
    halfWidth: number,
    bankDeg = 0,
    hasCurb = false,
    hasWall = true,
    allowSteep = false
  ): void {
    const clampedYaw = clampYaw(nextYaw);
    const midYaw = 0.5 * (this.yaw + clampedYaw);
    this.x += Math.sin(midYaw) * dist;
    this.z += -Math.cos(midYaw) * dist;

    let targetY = clampElev(nextY);
    if (!allowSteep && dist > 1) {
      const maxSlope = this.leadInDone && this.stepsAfterLeadIn === 0 ? 0.14 : 0.22;
      const maxDy = dist * maxSlope;
      targetY = clampElev(THREE.MathUtils.clamp(targetY, this.y - maxDy, this.y + maxDy));
    }
    if (this.leadInDone) {
      this.stepsAfterLeadIn++;
    }

    this.y = targetY;
    this.yaw = clampedYaw;
    this.nodes.push({
      pos: [this.x, this.y, this.z],
      halfWidth,
      bankDeg,
      hasCurb,
      hasWall,
    });
  }

  public getPos(): THREE.Vector3 {
    return new THREE.Vector3(this.x, this.y, this.z);
  }
}

function appendSplineSegmentToChunk(
  outSamples: TrackSample[],
  outCheckpoints: CheckpointDef[],
  nodes: TrackControlNode[],
  boostRanges: [number, number][],
  checkpointTs: CheckpointMarkerSpec[],
  tunnelRanges: [number, number][],
  domeRanges: [number, number][],
  sectionIdx: number,
  sStartBase: number,
  skipFirstSample: boolean
): number {
  const points = nodes.map((n) => new THREE.Vector3(n.pos[0], n.pos[1], n.pos[2]));
  const curve = new THREE.CatmullRomCurve3(points, false, 'centripetal', 0.5);
  const curveLen = curve.getLength();

  const preSamples = Math.max(220, Math.round(curveLen * 1.4));
  const arcTs = new Float64Array(preSamples + 1);
  const arcLs = new Float64Array(preSamples + 1);
  let prevP = curve.getPoint(0);
  arcTs[0] = 0;
  arcLs[0] = 0;
  for (let i = 1; i <= preSamples; i++) {
    const t = i / preSamples;
    const p = curve.getPoint(t);
    arcTs[i] = t;
    arcLs[i] = arcLs[i - 1] + p.distanceTo(prevP);
    prevP = p;
  }
  const totalSegLen = arcLs[preSamples];

  const mapDistanceToT = (dist: number): number => {
    if (dist <= 0) return 0;
    if (dist >= totalSegLen) return 1;
    let lo = 0;
    let hi = preSamples;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if (arcLs[mid] <= dist) lo = mid;
      else hi = mid;
    }
    const span = arcLs[hi] - arcLs[lo];
    const alpha = span > 1e-6 ? (dist - arcLs[lo]) / span : 0;
    return arcTs[lo] + alpha * (arcTs[hi] - arcTs[lo]);
  };

  // Estimate node t-positions using closest curve parameter
  const searchSteps = Math.max(180, nodes.length * 16);
  const nodeTs: number[] = nodes.map((node, idx) => {
    if (idx === 0) return 0;
    if (idx === nodes.length - 1) return 1;
    const target = new THREE.Vector3(...node.pos);
    let bestT = idx / (nodes.length - 1);
    let bestDist = Infinity;
    for (let k = 0; k <= searchSteps; k++) {
      const t = k / searchSteps;
      const d = curve.getPoint(t).distanceToSquared(target);
      if (d < bestDist) {
        bestDist = d;
        bestT = t;
      }
    }
    return bestT;
  });

  const interpolateAttr = (t: number) => {
    let seg = 0;
    for (let i = 0; i < nodeTs.length - 1; i++) {
      if (t >= nodeTs[i] && t <= nodeTs[i + 1]) {
        seg = i;
        break;
      }
      if (t > nodeTs[i + 1]) seg = i + 1;
    }
    const a = nodes[seg];
    const b = nodes[Math.min(seg + 1, nodes.length - 1)];
    const t0 = nodeTs[seg];
    const t1 = nodeTs[Math.min(seg + 1, nodes.length - 1)];
    const rawAlpha = t1 - t0 > 1e-5 ? THREE.MathUtils.clamp((t - t0) / (t1 - t0), 0, 1) : 0;
    const alpha = rawAlpha * rawAlpha * (3 - 2 * rawAlpha);

    const halfWidth = THREE.MathUtils.lerp(a.halfWidth, b.halfWidth, alpha);
    const bankAngle = THREE.MathUtils.degToRad(THREE.MathUtils.lerp(a.bankDeg, b.bankDeg, alpha));
    const hasCurb = Boolean(rawAlpha < 0.5 ? a.hasCurb : b.hasCurb);
    const hasWall = Boolean(rawAlpha < 0.5 ? (a.hasWall ?? true) : (b.hasWall ?? true));
    return { halfWidth, bankAngle, hasCurb, hasWall };
  };

  const step = 2.0;
  const count = Math.max(20, Math.round(curveLen / step));
  const segStartIdx = skipFirstSample ? Math.max(0, outSamples.length - 1) : outSamples.length;
  const iStart = skipFirstSample ? 1 : 0;
  const worldUp = new THREE.Vector3(0, 1, 0);

  for (let i = iStart; i <= count; i++) {
    const sSeg = (i / count) * totalSegLen;
    const t = mapDistanceToT(sSeg);
    const pos = curve.getPoint(t);
    const tangent = curve.getTangent(t).normalize();
    const { halfWidth, bankAngle, hasCurb, hasWall } = interpolateAttr(t);

    const flatRight = new THREE.Vector3().crossVectors(tangent, worldUp);
    if (flatRight.lengthSq() < 1e-6) {
      flatRight.set(1, 0, 0);
    } else {
      flatRight.normalize();
    }
    const flatUp = new THREE.Vector3().crossVectors(flatRight, tangent).normalize();

    const cosB = Math.cos(bankAngle);
    const sinB = Math.sin(bankAngle);
    const right = new THREE.Vector3()
      .addScaledVector(flatRight, cosB)
      .addScaledVector(flatUp, sinB)
      .normalize();
    const up = new THREE.Vector3()
      .addScaledVector(flatUp, cosB)
      .addScaledVector(flatRight, -sinB)
      .normalize();

    const isBoost = boostRanges.some(([b0, b1]) => t >= b0 && t <= b1);
    const isTunnel = tunnelRanges.some(([r0, r1]) => t >= r0 && t <= r1);
    const isDome = !isTunnel && domeRanges.some(([r0, r1]) => t >= r0 && t <= r1);
    const enclosure: TrackEnclosure = isTunnel ? 'tunnel' : isDome ? 'dome' : 'none';
    const sContinuous = sStartBase + sSeg;

    outSamples.push({
      pos,
      tangent,
      right,
      up,
      halfWidth,
      bankAngle,
      s: sContinuous,
      sTotal: sContinuous,
      sectionIdx,
      isBoost,
      hasCurb,
      hasWall,
      enclosure,
      isLoop: false,
    });
  }

  const segEndIdx = outSamples.length - 1;
  for (const cp of checkpointTs) {
    const targetIdx = Math.round(
      THREE.MathUtils.lerp(segStartIdx, segEndIdx, THREE.MathUtils.clamp(cp.t, 0, 1))
    );
    const smp = outSamples[targetIdx];
    outCheckpoints.push({
      index: cp.index,
      pos: smp.pos.clone(),
      tangent: smp.tangent.clone(),
      up: smp.up.clone(),
      right: smp.right.clone(),
      halfWidth: smp.halfWidth,
      sTotal: smp.sTotal,
      isStart: cp.isStart,
      isFinish: cp.isFinish,
    });
  }

  return totalSegLen;
}

function appendHelixLoopSegmentToChunk(
  outSamples: TrackSample[],
  loop: HelixLoopSpec,
  entrySample: TrackSample,
  sectionIdx: number,
  sStartBase: number
): number {
  const entryPos = entrySample.pos.clone();
  const fwd = entrySample.tangent.clone().setY(0).normalize();
  const worldUp = new THREE.Vector3(0, 1, 0);
  const rightBase = new THREE.Vector3().crossVectors(fwd, worldUp).normalize();

  const R = loop.radius;
  const shift = loop.lateralShift;
  const count = Math.max(80, Math.round((2 * Math.PI * R) / 1.6));

  let prevPos = entryPos.clone();
  let sSeg = 0;

  for (let i = 1; i <= count; i++) {
    const u = i / count;
    const theta = u * Math.PI * 2;
    const cosT = Math.cos(theta);
    const sinT = Math.sin(theta);

    // Quintic smoothstep: zero 1st & 2nd lateral derivatives at loop entry and exit
    const smooth = u * u * u * (10 + u * (-15 + 6 * u));
    const dSmoothDu = 30 * u * u * (1 - u) * (1 - u);

    const pos = entryPos
      .clone()
      .addScaledVector(fwd, R * sinT)
      .addScaledVector(worldUp, R * (1 - cosT))
      .addScaledVector(rightBase, shift * smooth);

    const dPos = new THREE.Vector3()
      .addScaledVector(fwd, R * cosT)
      .addScaledVector(worldUp, R * sinT)
      .addScaledVector(rightBase, (shift * dSmoothDu) / (2 * Math.PI));
    const tangent = dPos.normalize();

    const radialUp = new THREE.Vector3()
      .addScaledVector(worldUp, cosT)
      .addScaledVector(fwd, -sinT)
      .normalize();

    const right = new THREE.Vector3().crossVectors(tangent, radialUp).normalize();
    const up = new THREE.Vector3().crossVectors(right, tangent).normalize();

    sSeg += pos.distanceTo(prevPos);
    prevPos = pos;

    const sContinuous = sStartBase + sSeg;
    outSamples.push({
      pos,
      tangent,
      right,
      up,
      halfWidth: loop.halfWidth,
      bankAngle: 0,
      s: sContinuous,
      sTotal: sContinuous,
      sectionIdx,
      isBoost: false,
      hasCurb: false,
      hasWall: loop.hasWall ?? true,
      enclosure: 'none',
      isLoop: true,
    });
  }

  return sSeg;
}

function sampleChunkSections(
  sections: TrackSectionConfig[],
  startS: number
): BuiltChunkGeometry {
  const samples: TrackSample[] = [];
  const sectionSampleRanges: [number, number][] = [];
  const checkpoints: CheckpointDef[] = [];
  const jumpGaps: JumpGapDef[] = [];

  let sCursor = startS;

  const sampleSingleSection = (
    sec: TrackSectionConfig,
    sectionIdx: number,
    secStartS: number
  ): { startIdx: number; endIdx: number; len: number } => {
    const segments: TrackSectionSegment[] =
      sec.segments && sec.segments.length > 0
        ? sec.segments
        : [
            {
              kind: 'spline',
              nodes: sec.nodes ?? [],
              boostRanges: sec.boostRanges ?? [],
              checkpointTs: sec.checkpointTs ?? [],
              tunnelRanges: sec.tunnelRanges ?? [],
              domeRanges: sec.domeRanges ?? [],
            },
          ];

    const secStartIdx = samples.length;
    let localS = secStartS;
    segments.forEach((seg, segIdx) => {
      if (seg.kind === 'spline') {
        const addedLen = appendSplineSegmentToChunk(
          samples,
          checkpoints,
          seg.nodes,
          seg.boostRanges ?? [],
          seg.checkpointTs ?? [],
          seg.tunnelRanges ?? [],
          seg.domeRanges ?? [],
          sectionIdx,
          localS,
          segIdx > 0
        );
        localS += addedLen;
      } else if (seg.kind === 'helix_loop') {
        const entrySample = samples[samples.length - 1];
        if (entrySample) {
          const addedLen = appendHelixLoopSegmentToChunk(
            samples,
            seg.loop,
            entrySample,
            sectionIdx,
            localS
          );
          localS += addedLen;
        }
      }
    });
    const secEndIdx = samples.length - 1;
    sectionSampleRanges.push([secStartIdx, secEndIdx]);
    return { startIdx: secStartIdx, endIdx: secEndIdx, len: localS - secStartS };
  };

  let idx = 0;
  while (idx < sections.length) {
    if (sections[idx].isSplitBranch) {
      // Sample all consecutive parallel split branches from the same shared sTotal base
      const branchBaseS = sCursor;
      const branchMeta: Array<{ startIdx: number; endIdx: number; len: number }> = [];
      let sumLen = 0;
      while (idx < sections.length && sections[idx].isSplitBranch) {
        const info = sampleSingleSection(sections[idx], idx, branchBaseS);
        branchMeta.push(info);
        sumLen += info.len;
        idx++;
      }
      const refSpan = branchMeta.length > 0 ? sumLen / branchMeta.length : 0;
      // Remap each parallel branch's sTotal smoothly across [branchBaseS, branchBaseS + refSpan]
      // while keeping `s` as true arc-length so road UVs stay distortion-free.
      for (const info of branchMeta) {
        if (info.len > 1e-4 && info.endIdx >= info.startIdx) {
          const scale = refSpan / info.len;
          for (let k = info.startIdx; k <= info.endIdx; k++) {
            const rel = samples[k].sTotal - branchBaseS;
            samples[k].sTotal = branchBaseS + rel * scale;
          }
        }
      }
      sCursor = branchBaseS + refSpan;
    } else {
      const info = sampleSingleSection(sections[idx], idx, sCursor);
      sCursor += info.len;
      idx++;
    }
  }

  checkpoints.sort((a, b) => a.index - b.index);

  for (let i = 0; i < sectionSampleRanges.length - 1; i++) {
    const curSec = sections[i];
    const nextSec = sections[i + 1];
    if (curSec.suppressJumpGapAfter || curSec.isSplitBranch || nextSec?.isSplitBranch) {
      continue;
    }
    const secEnd = samples[sectionSampleRanges[i][1]];
    const nextStart = samples[sectionSampleRanges[i + 1][0]];
    if (secEnd && nextStart) {
      jumpGaps.push({
        takeoffPos: secEnd.pos.clone(),
        landingPos: nextStart.pos.clone(),
        tangent: secEnd.tangent.clone(),
      });
    }
  }

  return {
    samples,
    sectionSampleRanges,
    checkpoints,
    jumpGaps,
    length: sCursor - startS,
  };
}

export class EndlessTrackManager {
  public readonly group = new THREE.Group();
  public readonly seed: number;
  public readonly difficulty: EndlessDifficultyId;
  public readonly startSpawn: { pos: THREE.Vector3; tangent: THREE.Vector3; up: THREE.Vector3 };

  private readonly collider: TrackCollider;
  private readonly pool: EndlessTrackResourcePool;
  private readonly rng: () => number;
  private readonly chunkSpecs: ChunkBlueprint[] = [];
  private readonly activeChunks = new Map<number, MaterializedChunk>();
  private readonly flashedCheckpoints = new Set<number>();
  private readonly tmpVec = new THREE.Vector3();
  private disposed = false;

  constructor(
    collider: TrackCollider,
    seed?: number,
    difficulty: EndlessDifficultyId = DEFAULT_ENDLESS_DIFFICULTY
  ) {
    this.collider = collider;
    const rawSeed = seed !== undefined ? seed >>> 0 : ((Date.now() ^ 0x9e3779b9) >>> 0);
    this.seed = rawSeed === 0 ? 1 : rawSeed;
    this.difficulty = ENDLESS_DIFFICULTY_PRESETS[difficulty]
      ? difficulty
      : DEFAULT_ENDLESS_DIFFICULTY;
    this.rng = createMulberry32(this.seed);
    this.pool = new EndlessTrackResourcePool();

    // Immediately plan & materialize initial window around Chunk 0
    this.syncAroundChunk(0);

    const startCp = this.getCheckpoint(0);
    if (startCp) {
      this.startSpawn = {
        pos: startCp.pos.clone(),
        tangent: startCp.tangent.clone(),
        up: startCp.up.clone(),
      };
    } else {
      this.startSpawn = {
        pos: new THREE.Vector3(0, 26, 0),
        tangent: new THREE.Vector3(0, 0, -1),
        up: new THREE.Vector3(0, 1, 0),
      };
    }
  }

  public getDifficulty(distanceMeters: number): EndlessDifficulty {
    return computeEndlessDifficulty(distanceMeters, this.difficulty);
  }

  public update(dt: number): void {
    if (this.disposed) return;
    this.pool.update(dt);
    this.activeChunks.forEach((chunk) => {
      chunk.visuals.update(dt);
    });
  }

  public syncAroundChunk(centerChunkIdx: number): boolean {
    if (this.disposed) return false;
    const center = Math.max(0, Math.floor(centerChunkIdx));
    const minKeep = Math.max(0, center - CHUNKS_BEHIND);
    const maxKeep = center + CHUNKS_AHEAD;

    this.ensureChunkSpecsUpTo(maxKeep);

    let changed = false;

    // 1. Evict chunks outside [minKeep, maxKeep]
    for (const [id, chunk] of Array.from(this.activeChunks.entries())) {
      if (id < minKeep || id > maxKeep) {
        chunk.visuals.dispose();
        this.group.remove(chunk.visuals.group);
        this.collider.removeChunk(id);
        this.activeChunks.delete(id);
        changed = true;
      }
    }

    // 2. Materialize any missing chunks inside [minKeep, maxKeep]
    for (let id = minKeep; id <= maxKeep; id++) {
      if (this.activeChunks.has(id)) continue;
      const spec = this.chunkSpecs[id];
      const built = sampleChunkSections(spec.sections, spec.startS);

      const sMid = 0.5 * (spec.startS + spec.endS);
      const blend = computeBiomeBlend(sMid);
      const chunkTheme = buildInterpolatedTheme(blend.fromTheme, blend.toTheme, blend.alpha);

      const visuals = buildEndlessChunkVisuals(
        built.samples,
        built.sectionSampleRanges,
        built.checkpoints,
        built.jumpGaps,
        chunkTheme,
        this.pool
      );

      for (const cp of built.checkpoints) {
        if (this.flashedCheckpoints.has(cp.index)) {
          visuals.flashCheckpoint(cp.index);
        }
      }

      this.group.add(visuals.group);
      this.collider.addChunk(id, built.samples, built.sectionSampleRanges);

      this.activeChunks.set(id, {
        spec,
        samples: built.samples,
        sectionSampleRanges: built.sectionSampleRanges,
        checkpoints: built.checkpoints,
        jumpGaps: built.jumpGaps,
        visuals,
      });
      changed = true;
    }

    return changed;
  }

  public syncAroundDistance(sTotal: number): boolean {
    if (this.disposed) return false;
    const targetS = Math.max(0, Number.isFinite(sTotal) ? sTotal : 0);

    if (this.chunkSpecs.length === 0) {
      this.ensureChunkSpecsUpTo(0);
    }
    while (this.chunkSpecs[this.chunkSpecs.length - 1].endS <= targetS) {
      this.ensureChunkSpecsUpTo(this.chunkSpecs.length);
    }

    let chunkIdx = 0;
    for (let i = 0; i < this.chunkSpecs.length; i++) {
      const spec = this.chunkSpecs[i];
      if (targetS >= spec.startS && targetS < spec.endS) {
        chunkIdx = i;
        break;
      }
      if (targetS >= spec.endS) {
        chunkIdx = i;
      }
    }

    return this.syncAroundChunk(chunkIdx);
  }

  public getProgressAtPosition(
    pos: THREE.Vector3,
    hintChunkIdx?: number
  ): EndlessProgressResult {
    let bestChunk: MaterializedChunk | null = null;
    let bestSampleIdx = 0;
    let bestDistSq = Infinity;

    const scanChunk = (chunk: MaterializedChunk) => {
      const samples = chunk.samples;
      for (let i = 0; i < samples.length; i++) {
        const dSq = samples[i].pos.distanceToSquared(pos);
        if (dSq < bestDistSq) {
          bestDistSq = dSq;
          bestChunk = chunk;
          bestSampleIdx = i;
        }
      }
    };

    if (hintChunkIdx !== undefined) {
      for (let offset = -1; offset <= 1; offset++) {
        const c = this.activeChunks.get(hintChunkIdx + offset);
        if (c) scanChunk(c);
      }
    }

    if (!bestChunk || bestDistSq > 900) {
      this.activeChunks.forEach((chunk) => {
        if (
          hintChunkIdx !== undefined &&
          Math.abs(chunk.spec.chunkIdx - hintChunkIdx) <= 1
        ) {
          return;
        }
        scanChunk(chunk);
      });
    }

    if (!bestChunk) {
      return {
        sTotal: 0,
        chunkIdx: 0,
        sampleIdx: 0,
        distanceSq: Infinity,
      };
    }

    const chosen = bestChunk as MaterializedChunk;
    const smp = chosen.samples[bestSampleIdx];
    const deltaAlong = this.tmpVec.subVectors(pos, smp.pos).dot(smp.tangent);
    const sTotal = THREE.MathUtils.clamp(
      smp.sTotal + deltaAlong,
      chosen.spec.startS,
      chosen.spec.endS
    );

    return {
      sTotal,
      chunkIdx: chosen.spec.chunkIdx,
      sampleIdx: bestSampleIdx,
      distanceSq: bestDistSq,
    };
  }

  public getCheckpoint(cpIndex: number): CheckpointDef | null {
    if (cpIndex < 0 || !Number.isFinite(cpIndex)) return null;
    const idx = Math.floor(cpIndex);
    const chunkIdx = idx === 0 ? 0 : idx - 1;
    this.ensureChunkSpecsUpTo(chunkIdx);

    const spec = this.chunkSpecs[chunkIdx];
    if (!spec) return null;

    const found = spec.checkpoints.find((c) => c.index === idx);
    if (!found) return null;

    return {
      index: found.index,
      pos: found.pos.clone(),
      tangent: found.tangent.clone(),
      up: found.up.clone(),
      right: found.right.clone(),
      halfWidth: found.halfWidth,
      sTotal: found.sTotal,
      isStart: found.isStart,
      isFinish: found.isFinish,
    };
  }

  public flashCheckpoint(cpIndex: number): void {
    this.flashedCheckpoints.add(cpIndex);
    const chunkIdx = cpIndex === 0 ? 0 : cpIndex - 1;
    const chunk = this.activeChunks.get(chunkIdx);
    if (chunk) {
      chunk.visuals.flashCheckpoint(cpIndex);
    }
  }

  public getActiveChunkIds(): number[] {
    return Array.from(this.activeChunks.keys()).sort((a, b) => a - b);
  }

  public getMinimapSnapshot(passedCpIndex: number): EndlessMinimapSnapshot {
    const sections: Array<{ points: Array<{ x: number; z: number; sTotal: number }> }> = [];
    const jumpConnectors: Array<{ ax: number; az: number; bx: number; bz: number }> = [];
    const checkpoints: Array<{ x: number; z: number; angle: number; passed: boolean }> = [];

    const orderedIds = this.getActiveChunkIds();
    const stride = 2;

    for (const id of orderedIds) {
      const chunk = this.activeChunks.get(id);
      if (!chunk) continue;

      const samples = chunk.samples;
      for (const [startIdx, endIdx] of chunk.sectionSampleRanges) {
        if (endIdx <= startIdx) continue;
        const points: Array<{ x: number; z: number; sTotal: number }> = [];
        for (let i = startIdx; i <= endIdx; i += stride) {
          const s = samples[i];
          points.push({ x: s.pos.x, z: s.pos.z, sTotal: s.sTotal });
        }
        if (points.length === 0 || (endIdx - startIdx) % stride !== 0) {
          const last = samples[endIdx];
          points.push({ x: last.pos.x, z: last.pos.z, sTotal: last.sTotal });
        }
        sections.push({ points });
      }

      for (const gap of chunk.jumpGaps) {
        jumpConnectors.push({
          ax: gap.takeoffPos.x,
          az: gap.takeoffPos.z,
          bx: gap.landingPos.x,
          bz: gap.landingPos.z,
        });
      }

      for (const cp of chunk.checkpoints) {
        checkpoints.push({
          x: cp.pos.x,
          z: cp.pos.z,
          angle: Math.atan2(cp.tangent.x, -cp.tangent.z),
          passed: cp.index <= passedCpIndex,
        });
      }
    }

    return { sections, jumpConnectors, checkpoints };
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.activeChunks.forEach((chunk, id) => {
      chunk.visuals.dispose();
      this.group.remove(chunk.visuals.group);
      this.collider.removeChunk(id);
    });
    this.activeChunks.clear();
    this.flashedCheckpoints.clear();
    this.pool.dispose();
  }

  // -------------------------------------------------------------------------
  // Deterministic Procedural Blueprint Generator
  // -------------------------------------------------------------------------

  private ensureChunkSpecsUpTo(targetIdx: number): void {
    while (this.chunkSpecs.length <= targetIdx) {
      const nextIdx = this.chunkSpecs.length;
      this.chunkSpecs.push(this.generateChunkBlueprint(nextIdx));
    }
  }

  private pickTemplate(chunkIdx: number): EndlessTemplateKind {
    if (chunkIdx === 0) return 'straight_boost';

    const prevTemplate = this.chunkSpecs[chunkIdx - 1]?.template ?? 'straight_boost';
    const prevExitSpeed = TEMPLATE_META[prevTemplate].exitSpeed;

    const unlocked = ALL_TEMPLATES.filter((tpl) => TEMPLATE_META[tpl].minChunk <= chunkIdx);

    // 1. Apply 3-chunk (normal) / 4-chunk (special) anti-repeat cooldown
    const cooledDown = unlocked.filter((tpl) => {
      const cooldown = TEMPLATE_META[tpl].cooldown;
      const startCheck = Math.max(0, chunkIdx - cooldown);
      for (let i = startCheck; i < chunkIdx; i++) {
        if (this.chunkSpecs[i]?.template === tpl) {
          return false;
        }
      }
      return true;
    });

    const candidates = cooledDown.length > 0 ? cooledDown : unlocked;

    // 2. Wave rhythm target: 2 fast_flow -> 1 tech_turn -> 1 spectacle
    const rhythmPhase = (chunkIdx - 1) % 4;
    const targetCategory: TemplateRhythmCategory =
      rhythmPhase < 2 ? 'fast_flow' : rhythmPhase === 2 ? 'tech_turn' : 'spectacle';

    const weights = candidates.map((tpl) => {
      const meta = TEMPLATE_META[tpl];
      let w = meta.baseWeight;

      // Rhythm wave preference
      if (meta.category === targetCategory) {
        w *= targetCategory === 'fast_flow' ? 2.6 : 2.8;
      } else if (targetCategory === 'spectacle' && meta.category === 'fast_flow') {
        // Fallback smoothly to fast_flow before spectacle templates unlock
        w *= 1.3;
      }

      // Momentum transition preference
      if (prevExitSpeed === 'low') {
        if (tpl === 'straight_boost' || tpl === 'rollercoaster') {
          w *= 2.6;
        } else if (meta.entrySpeed === 'mid') {
          w *= 1.6;
        } else if (meta.entrySpeed === 'high') {
          w *= 0.45;
        }
      } else if (prevExitSpeed === 'high') {
        if (
          tpl === 'high_bank_sweeper' ||
          tpl === 'banked_bowl' ||
          tpl === 'split_route' ||
          tpl === 'big_jump' ||
          tpl === 'helix_loop'
        ) {
          w *= 2.2;
        } else if (meta.entrySpeed === 'high') {
          w *= 1.5;
        }
      }

      return w;
    });

    let totalWeight = 0;
    for (const w of weights) totalWeight += w;

    let roll = this.rng() * totalWeight;
    for (let i = 0; i < candidates.length; i++) {
      roll -= weights[i];
      if (roll <= 0) {
        return candidates[i];
      }
    }
    return candidates[candidates.length - 1];
  }

  /**
   * Decoupled visual structure & road edge modifier pass.
   * Deterministically mixes Glass Domes, Neon Tunnels, and flat/low-bank curbs or open-edge segments
   * onto compatible templates while ensuring crest safety and identical multiplayer generation.
   */
  private applyStructureModifiers(
    template: EndlessTemplateKind,
    chunkIdx: number,
    sections: TrackSectionConfig[]
  ): void {
    if (chunkIdx === 0 || !TEMPLATE_META[template].modifierCompatible) return;
    if (sections.length !== 1) return;
    const sec = sections[0];
    if (!sec.nodes || sec.nodes.length < 8) return;
    if ((sec.tunnelRanges && sec.tunnelRanges.length > 0) || (sec.domeRanges && sec.domeRanges.length > 0)) {
      return;
    }

    const nodes = sec.nodes;
    const modRoll = this.rng();

    // ~42%: Keep open-air original
    if (modRoll < 0.42) return;

    // Check whether a node index range [i0, i1] has any sharp convex crest that could launch cars into a roof
    const isRangeCrestSafe = (i0: number, i1: number): boolean => {
      for (let i = Math.max(1, i0); i <= Math.min(nodes.length - 2, i1); i++) {
        const yPrev = nodes[i - 1].pos[1];
        const yCur = nodes[i].pos[1];
        const yNext = nodes[i + 1].pos[1];
        const convexBump = yCur - 0.5 * (yPrev + yNext);
        if (convexBump > 1.6) {
          return false;
        }
      }
      return true;
    };

    // ~42% (0.42..0.84): Overlay Glass Dome or Neon Tunnel on a crest-safe span
    if (modRoll < 0.84) {
      const wantDome = modRoll < 0.64;
      const fullSpan = this.rng() < 0.45;
      const t0 = fullSpan ? this.randRange(0.14, 0.2) : this.randRange(0.22, 0.34);
      const t1 = fullSpan ? this.randRange(0.7, 0.78) : this.randRange(0.56, 0.68);
      const i0 = Math.floor(t0 * (nodes.length - 1));
      const i1 = Math.ceil(t1 * (nodes.length - 1));

      if (isRangeCrestSafe(i0, i1)) {
        if (wantDome) {
          sec.domeRanges = [[t0, t1]];
        } else {
          sec.tunnelRanges = [[t0, t1]];
        }
        return;
      }
      // If crest-unsafe (e.g. steep rollercoaster peak), fall through to road edge modifier
    }

    // ~16% (or crest-unsafe fallback): Flat / low-bank (|bankDeg| <= 8°) curb or local wall-drop modifier
    const flatIndices: number[] = [];
    for (let i = 3; i < nodes.length - 3; i++) {
      if (Math.abs(nodes[i].bankDeg) <= 8) {
        flatIndices.push(i);
      }
    }
    if (flatIndices.length < 2) return;

    const dropWalls = chunkIdx >= 2 && this.rng() < 0.5;
    const spanLen = Math.min(flatIndices.length, dropWalls ? 2 : 3);
    const startPick = Math.floor(this.rng() * (flatIndices.length - spanLen + 1));

    for (let k = 0; k < spanLen; k++) {
      const node = nodes[flatIndices[startPick + k]];
      node.hasCurb = true;
      if (dropWalls) {
        node.hasWall = false;
      }
    }
  }

  private randRange(min: number, max: number): number {
    return min + this.rng() * (max - min);
  }

  private chooseTargetElevation(startY: number): number {
    const biasToMid = (34 - startY) * 0.3;
    const delta = biasToMid + this.randRange(-14, 14);
    return THREE.MathUtils.clamp(startY + delta, TARGET_MIN_Y, TARGET_MAX_Y);
  }

  private generateChunkBlueprint(chunkIdx: number): ChunkBlueprint {
    const prev = chunkIdx > 0 ? this.chunkSpecs[chunkIdx - 1] : null;
    const startS = prev ? prev.endS : 0;
    const startPos = prev ? prev.endPos.clone() : new THREE.Vector3(0, 26, 12);
    const startYaw = prev ? prev.endYaw : 0;
    const startHalfWidth = prev ? prev.endHalfWidth : this.getDifficulty(0).halfWidth;

    const targetDiff = this.getDifficulty(startS + 300);
    const targetHalfWidth = targetDiff.halfWidth;
    const template = this.pickTemplate(chunkIdx);

    let result: TemplateBuildResult;

    switch (template) {
      case 'straight_boost':
        result = this.buildStraightBoost(
          chunkIdx,
          startPos,
          startYaw,
          startHalfWidth,
          targetHalfWidth
        );
        break;
      case 's_chicane':
        result = this.buildSChicane(
          chunkIdx,
          startPos,
          startYaw,
          startHalfWidth,
          targetHalfWidth
        );
        break;
      case 'curb_hairpin':
        result = this.buildCurbHairpin(
          chunkIdx,
          startPos,
          startYaw,
          startHalfWidth,
          targetHalfWidth
        );
        break;
      case 'banked_bowl':
        result = this.buildBankedBowl(
          chunkIdx,
          startPos,
          startYaw,
          startHalfWidth,
          targetHalfWidth
        );
        break;
      case 'big_jump':
        result = this.buildBigJump(
          chunkIdx,
          startPos,
          startYaw,
          startHalfWidth,
          targetHalfWidth,
          targetDiff.speedScale
        );
        break;
      case 'neon_tunnel':
        result = this.buildNeonTunnel(
          chunkIdx,
          startPos,
          startYaw,
          startHalfWidth,
          targetHalfWidth
        );
        break;
      case 'glass_dome':
        result = this.buildGlassDome(
          chunkIdx,
          startPos,
          startYaw,
          startHalfWidth,
          targetHalfWidth
        );
        break;
      case 'helix_loop':
        result = this.buildHelixLoop(
          chunkIdx,
          startPos,
          startYaw,
          startHalfWidth,
          targetHalfWidth
        );
        break;
      case 'rollercoaster':
        result = this.buildRollercoaster(
          chunkIdx,
          startPos,
          startYaw,
          startHalfWidth,
          targetHalfWidth
        );
        break;
      case 'high_bank_sweeper':
        result = this.buildHighBankSweeper(
          chunkIdx,
          startPos,
          startYaw,
          startHalfWidth,
          targetHalfWidth
        );
        break;
      case 'corkscrew_dive':
        result = this.buildCorkscrewDive(
          chunkIdx,
          startPos,
          startYaw,
          startHalfWidth,
          targetHalfWidth
        );
        break;
      case 'sky_ridge':
        result = this.buildSkyRidge(
          chunkIdx,
          startPos,
          startYaw,
          startHalfWidth,
          targetHalfWidth
        );
        break;
      case 'split_route':
        result = this.buildSplitRoute(
          chunkIdx,
          startPos,
          startYaw,
          startHalfWidth,
          targetHalfWidth
        );
        break;
    }

    // Apply decoupled visual structure & road-edge modifiers deterministically
    this.applyStructureModifiers(template, chunkIdx, result.sections);

    // Sample once to compute exact arc-length and checkpoint poses (discard temporary samples)
    const built = sampleChunkSections(result.sections, startS);

    return {
      chunkIdx,
      template,
      startS,
      endS: startS + built.length,
      length: built.length,
      startPos,
      startYaw,
      startHalfWidth,
      endPos: result.endPos,
      endYaw: result.endYaw,
      endHalfWidth: result.endHalfWidth,
      sections: result.sections,
      checkpoints: built.checkpoints,
    };
  }

  // -------------------------------------------------------------------------
  // 12 Modular Chunk Templates (strict C1 seams, yaw ∈ [-75°, +75°], y ∈ [12, 72])
  // -------------------------------------------------------------------------

  private buildStraightBoost(
    chunkIdx: number,
    startPos: THREE.Vector3,
    startYaw: number,
    startHW: number,
    endHW: number
  ): TemplateBuildResult {
    const cur = new PathCursor(startPos, startYaw, startHW);
    cur.addLeadIn(startHW);

    const isOpening = chunkIdx === 0;
    const endY = isOpening
      ? startPos.y
      : clampElev(THREE.MathUtils.clamp(startPos.y + this.randRange(-4.5, 4.5), TARGET_MIN_Y, TARGET_MAX_Y));
    const driftYaw = isOpening
      ? 0
      : clampYaw(startYaw * 0.65 + THREE.MathUtils.degToRad(this.randRange(-20, 20)));
    const midYaw = isOpening ? 0 : 0.5 * (startYaw + driftYaw);
    const crestDelta = isOpening ? 2.2 : this.randRange(-3.2, 3.2);
    const dipDelta = isOpening ? -1.5 : this.randRange(-2.8, 2.8);
    const midHW = 0.5 * (startHW + endHW);
    const subtleBank = isOpening ? 0 : THREE.MathUtils.clamp((startYaw - driftYaw) * 18, -8, 8);

    cur.step(44, startYaw, clampElev(startPos.y + crestDelta * 0.55), midHW, 0, false, true);
    cur.step(50, midYaw, clampElev(startPos.y + crestDelta), midHW, subtleBank, false, true);
    cur.step(50, midYaw, clampElev(0.5 * (startPos.y + endY) + dipDelta), endHW, subtleBank * 0.5, false, true);
    cur.step(48, driftYaw, clampElev(endY + dipDelta * 0.3), endHW, 0, false, true);
    cur.step(46, driftYaw, endY, endHW, 0, false, true);
    cur.step(30, driftYaw, endY, endHW, 0, false, true);
    cur.addLeadOut(endHW, cur.y);

    const checkpointTs: CheckpointMarkerSpec[] = isOpening
      ? [
          { t: 0.04, index: 0, isStart: true },
          { t: 0.91, index: 1 },
        ]
      : [{ t: 0.9, index: chunkIdx + 1 }];

    const b0 = this.randRange(0.2, 0.34);
    const bLen = this.randRange(0.14, 0.22);
    const boostRanges: [number, number][] = isOpening
      ? [
          [0.26, 0.37],
          [0.56, 0.68],
        ]
      : this.rng() < 0.45
      ? [
          [b0, b0 + bLen],
          [0.64, 0.74],
        ]
      : [[b0, b0 + bLen]];

    return {
      sections: [{ nodes: cur.nodes, boostRanges, checkpointTs }],
      endPos: cur.getPos(),
      endYaw: cur.yaw,
      endHalfWidth: endHW,
    };
  }

  private buildSChicane(
    chunkIdx: number,
    startPos: THREE.Vector3,
    startYaw: number,
    startHW: number,
    endHW: number
  ): TemplateBuildResult {
    const cur = new PathCursor(startPos, startYaw, startHW);
    cur.addLeadIn(startHW);

    const endY = clampElev(
      THREE.MathUtils.clamp(startPos.y + this.randRange(-2.5, 2.5), TARGET_MIN_Y, TARGET_MAX_Y)
    );
    const midY = 0.5 * (startPos.y + endY);
    const midHW = 0.5 * (startHW + endHW);
    const waveAmp = this.randRange(0, 1.8) * (this.rng() < 0.5 ? 1 : -1);

    let sign = this.rng() < 0.5 ? 1 : -1;
    if (startYaw > THREE.MathUtils.degToRad(24)) sign = -1;
    else if (startYaw < -THREE.MathUtils.degToRad(24)) sign = 1;

    const swing1 = THREE.MathUtils.degToRad(this.randRange(30, 48));
    const swing2 = THREE.MathUtils.degToRad(this.randRange(54, 78));
    const yaw1 = clampYaw(startYaw + sign * swing1);
    const yaw2 = clampYaw(yaw1 - sign * swing2);
    const exitYaw = clampYaw(yaw2 + sign * THREE.MathUtils.degToRad(this.randRange(16, 34)));

    const segStep = this.randRange(35, 42);

    // Zero banking across S-chicane to completely eliminate sudden left-right roll snaps
    cur.step(32, 0.5 * (startYaw + yaw1), clampElev(startPos.y + waveAmp * 0.45), midHW, 0, true, true);
    cur.step(segStep, yaw1, clampElev(midY + waveAmp), midHW, 0, true, true);
    cur.step(segStep, 0.5 * (yaw1 + yaw2), clampElev(midY + waveAmp * 0.25), midHW, 0, true, true);
    cur.step(segStep, yaw2, clampElev(midY - waveAmp * 0.7), endHW, 0, true, true);
    cur.step(segStep - 2, 0.5 * (yaw2 + exitYaw), clampElev(endY - waveAmp * 0.25), endHW, 0, true, true);
    cur.step(34, exitYaw, endY, endHW, 0, false, true);
    cur.step(28, exitYaw, endY, endHW, 0, false, true);
    cur.addLeadOut(endHW, cur.y);

    const boostRanges: [number, number][] =
      this.rng() < 0.5 ? [[0.74, 0.84]] : [[0.1, 0.2]];

    return {
      sections: [
        {
          nodes: cur.nodes,
          boostRanges,
          checkpointTs: [{ t: 0.9, index: chunkIdx + 1 }],
        },
      ],
      endPos: cur.getPos(),
      endYaw: cur.yaw,
      endHalfWidth: endHW,
    };
  }

  private buildCurbHairpin(
    chunkIdx: number,
    startPos: THREE.Vector3,
    startYaw: number,
    startHW: number,
    endHW: number
  ): TemplateBuildResult {
    const cur = new PathCursor(startPos, startYaw, startHW);
    cur.addLeadIn(startHW);

    const endY = this.chooseTargetElevation(startPos.y);
    const apexElevShift = this.randRange(-6.0, 6.5);
    const apexY = clampElev(0.5 * (startPos.y + endY) + apexElevShift);
    const apexHW = Math.min(12.2, Math.max(startHW, endHW) * this.randRange(1.1, 1.2));

    let approachSide: number;
    if (startYaw > THREE.MathUtils.degToRad(10)) approachSide = 1;
    else if (startYaw < -THREE.MathUtils.degToRad(10)) approachSide = -1;
    else approachSide = this.rng() < 0.5 ? 1 : -1;

    const turnSign = -approachSide;
    const desiredEntryMag = THREE.MathUtils.degToRad(this.randRange(46, 64));
    const entryYaw = clampYaw(
      approachSide > 0
        ? Math.max(startYaw, desiredEntryMag)
        : Math.min(startYaw, -desiredEntryMag)
    );
    const sweepRad = THREE.MathUtils.degToRad(this.randRange(92, 122));
    const exitYaw = clampYaw(entryYaw + turnSign * sweepRad);
    const bankDeg = -turnSign * this.randRange(6, 12);
    const apexStep = this.randRange(23, 28);

    cur.step(34, 0.5 * (startYaw + entryYaw), clampElev(0.5 * (startPos.y + apexY)), startHW, 0, false, true);
    cur.step(30, entryYaw, apexY, apexHW, bankDeg * 0.45, true, true);

    const steps = 5;
    for (let i = 1; i <= steps; i++) {
      const f = i / steps;
      const yw = THREE.MathUtils.lerp(entryYaw, exitYaw, f);
      const bankWeight = Math.sin(f * Math.PI);
      cur.step(
        apexStep,
        yw,
        THREE.MathUtils.lerp(apexY, endY, f * 0.72),
        THREE.MathUtils.lerp(apexHW, endHW, f * 0.72),
        bankDeg * (0.35 + 0.65 * bankWeight),
        true,
        true
      );
    }

    cur.step(36, exitYaw, endY, endHW, 0, true, true);
    cur.step(32, exitYaw, endY, endHW, 0, false, true);
    cur.addLeadOut(endHW, endY);

    const bStart = this.randRange(0.7, 0.75);
    return {
      sections: [
        {
          nodes: cur.nodes,
          boostRanges: [[bStart, bStart + this.randRange(0.1, 0.14)]],
          checkpointTs: [{ t: 0.9, index: chunkIdx + 1 }],
        },
      ],
      endPos: cur.getPos(),
      endYaw: cur.yaw,
      endHalfWidth: endHW,
    };
  }

  private buildBankedBowl(
    chunkIdx: number,
    startPos: THREE.Vector3,
    startYaw: number,
    startHW: number,
    endHW: number
  ): TemplateBuildResult {
    const cur = new PathCursor(startPos, startYaw, startHW);
    cur.addLeadIn(startHW);

    const endY = clampElev(
      THREE.MathUtils.clamp(startPos.y + this.randRange(-4.0, 4.0), TARGET_MIN_Y, TARGET_MAX_Y)
    );
    const bowlShift = this.randRange(-2.5, 2.5);
    const bowlApexY = clampElev(0.5 * (startPos.y + endY) + bowlShift);
    const apexHW = Math.min(13.2, Math.max(startHW, endHW) * this.randRange(1.2, 1.3));

    let approachSide: number;
    if (startYaw > THREE.MathUtils.degToRad(10)) approachSide = 1;
    else if (startYaw < -THREE.MathUtils.degToRad(10)) approachSide = -1;
    else approachSide = this.rng() < 0.5 ? 1 : -1;

    const turnSign = -approachSide;
    const desiredEntryMag = THREE.MathUtils.degToRad(this.randRange(36, 52));
    const entryYaw = clampYaw(
      approachSide > 0
        ? Math.max(startYaw, desiredEntryMag)
        : Math.min(startYaw, -desiredEntryMag)
    );
    const sweepRad = THREE.MathUtils.degToRad(this.randRange(72, 96));
    const exitYaw = clampYaw(entryYaw + turnSign * sweepRad);
    const maxBank = -turnSign * this.randRange(26, 36);
    const bowlStep = this.randRange(40, 46);

    cur.step(36, 0.5 * (startYaw + entryYaw), startPos.y, startHW, maxBank * 0.2, false, true);
    cur.step(38, entryYaw, clampElev(THREE.MathUtils.lerp(startPos.y, bowlApexY, 0.4)), apexHW * 0.96, maxBank * 0.55, true, true);

    const bowlSteps = 6;
    for (let i = 1; i <= bowlSteps; i++) {
      const f = i / bowlSteps;
      const yw = THREE.MathUtils.lerp(entryYaw, exitYaw, f);
      const bankProfile = Math.sin(f * Math.PI);
      const yVal =
        f <= 0.5
          ? THREE.MathUtils.lerp(startPos.y, bowlApexY, f * 2)
          : THREE.MathUtils.lerp(bowlApexY, endY, (f - 0.5) * 2);
      const hwVal =
        f <= 0.5
          ? THREE.MathUtils.lerp(startHW, apexHW, bankProfile)
          : THREE.MathUtils.lerp(endHW, apexHW, bankProfile);
      cur.step(bowlStep, yw, clampElev(yVal), hwVal, maxBank * (0.25 + 0.75 * bankProfile), true, true);
    }

    cur.step(36, exitYaw, endY, endHW, maxBank * 0.15, false, true);
    cur.step(30, exitYaw, endY, endHW, 0, false, true);
    cur.addLeadOut(endHW, cur.y);

    const boostRanges: [number, number][] =
      this.rng() < 0.35
        ? [
            [0.09, 0.2],
            [0.75, 0.84],
          ]
        : [[0.1, 0.22]];

    return {
      sections: [
        {
          nodes: cur.nodes,
          boostRanges,
          checkpointTs: [{ t: 0.9, index: chunkIdx + 1 }],
        },
      ],
      endPos: cur.getPos(),
      endYaw: cur.yaw,
      endHalfWidth: endHW,
    };
  }

  private buildBigJump(
    chunkIdx: number,
    startPos: THREE.Vector3,
    startYaw: number,
    startHW: number,
    endHW: number,
    speedScale: number
  ): TemplateBuildResult {
    const cur0 = new PathCursor(startPos, startYaw, startHW);
    cur0.addLeadIn(startHW);

    const jumpYaw = clampYaw(
      Math.abs(startYaw) > THREE.MathUtils.degToRad(54)
        ? Math.sign(startYaw) * THREE.MathUtils.degToRad(48)
        : startYaw
    );
    // Keep launch base below 50m so takeoff lip + ramp height always stays comfortably <= 65m
    const launchBaseY = THREE.MathUtils.clamp(Math.min(startPos.y, 48), 22, 48);
    const rampLift = this.randRange(9.5, 13.0);

    cur0.step(28, 0.5 * (startYaw + jumpYaw), 0.5 * (startPos.y + launchBaseY), startHW, 0, false, true);
    cur0.step(28, jumpYaw, launchBaseY, endHW, 0, false, true);
    cur0.step(26, jumpYaw, launchBaseY, endHW, 0, false, true);
    // Upward takeoff lip (~13°–15° pitch, explicitly allowed to exceed gentle slope cap)
    cur0.step(24, jumpYaw, launchBaseY + rampLift * 0.18, endHW * 1.05, 0, false, true, true);
    cur0.step(22, jumpYaw, launchBaseY + rampLift * 0.54, endHW * 1.1, 0, false, true, true);
    cur0.step(20, jumpYaw, launchBaseY + rampLift, endHW * 1.16, 0, false, true, true);

    const takeoffEndPos = cur0.getPos();
    const takeoffY = takeoffEndPos.y;

    const gapDist = THREE.MathUtils.clamp(
      this.randRange(49, 59) * (0.94 + 0.08 * speedScale),
      49,
      63
    );
    const fwd = yawToForward(jumpYaw);
    const landingDrop = this.randRange(4.0, 6.2);
    const landingStartPos = takeoffEndPos
      .clone()
      .addScaledVector(fwd, gapDist)
      .add(new THREE.Vector3(0, -landingDrop, 0));
    landingStartPos.y = clampElev(landingStartPos.y);

    // Wide descending catch ramp tapering back to endHW -> flat straight exit
    const catchHW = endHW * 1.45;
    const endY = THREE.MathUtils.clamp(takeoffY - this.randRange(14.5, 20.0), TARGET_MIN_Y, TARGET_MAX_Y);
    const cur1 = new PathCursor(landingStartPos, jumpYaw, catchHW);
    cur1.step(34, jumpYaw, Math.max(endY + 5.0, landingStartPos.y - 5.2), endHW * 1.42, 0, false, true);
    cur1.step(34, jumpYaw, Math.max(endY + 1.5, landingStartPos.y - 9.6), endHW * 1.25, 0, false, true);
    cur1.step(34, jumpYaw, endY, endHW * 1.05, 0, false, true);
    cur1.step(28, jumpYaw, endY, endHW, 0, false, true);
    cur1.addLeadOut(endHW, endY);

    return {
      sections: [
        {
          nodes: cur0.nodes,
          boostRanges: [[this.randRange(0.24, 0.32), this.randRange(0.76, 0.84)]],
          checkpointTs: [],
        },
        {
          nodes: cur1.nodes,
          boostRanges: [],
          checkpointTs: [{ t: 0.87, index: chunkIdx + 1 }],
        },
      ],
      endPos: cur1.getPos(),
      endYaw: cur1.yaw,
      endHalfWidth: endHW,
    };
  }

  private buildNeonTunnel(
    chunkIdx: number,
    startPos: THREE.Vector3,
    startYaw: number,
    startHW: number,
    endHW: number
  ): TemplateBuildResult {
    const cur = new PathCursor(startPos, startYaw, startHW);
    cur.addLeadIn(startHW);

    // Monotonic gentle elevation change (<= 4m total) inside tunnel to prevent airborne roof collisions
    const endY = clampElev(
      THREE.MathUtils.clamp(startPos.y + this.randRange(-3.8, 3.8), TARGET_MIN_Y, TARGET_MAX_Y)
    );
    const midHW = 0.5 * (startHW + endHW);

    let sign = this.rng() < 0.5 ? 1 : -1;
    if (startYaw > THREE.MathUtils.degToRad(22)) sign = -1;
    else if (startYaw < -THREE.MathUtils.degToRad(22)) sign = 1;

    const sweepYaw = clampYaw(startYaw + sign * THREE.MathUtils.degToRad(this.randRange(30, 56)));
    const exitYaw = clampYaw(sweepYaw - sign * THREE.MathUtils.degToRad(this.randRange(8, 24)));
    const bankDeg = -sign * this.randRange(10, 18);

    cur.step(36, 0.5 * (startYaw + sweepYaw), THREE.MathUtils.lerp(startPos.y, endY, 0.14), midHW, bankDeg * 0.4, false, true);
    cur.step(42, sweepYaw, THREE.MathUtils.lerp(startPos.y, endY, 0.34), midHW, bankDeg, false, true);
    cur.step(44, sweepYaw, THREE.MathUtils.lerp(startPos.y, endY, 0.56), midHW, bankDeg, false, true);
    cur.step(44, 0.5 * (sweepYaw + exitYaw), THREE.MathUtils.lerp(startPos.y, endY, 0.78), endHW, bankDeg * 0.6, false, true);
    cur.step(40, exitYaw, THREE.MathUtils.lerp(startPos.y, endY, 0.94), endHW, 0, false, true);
    cur.step(34, exitYaw, endY, endHW, 0, false, true);
    cur.addLeadOut(endHW, cur.y);

    const boostStart = this.randRange(0.32, 0.42);
    return {
      sections: [
        {
          nodes: cur.nodes,
          boostRanges: [[boostStart, boostStart + this.randRange(0.13, 0.19)]],
          tunnelRanges: [[this.randRange(0.18, 0.24), this.randRange(0.68, 0.76)]],
          checkpointTs: [{ t: 0.9, index: chunkIdx + 1 }],
        },
      ],
      endPos: cur.getPos(),
      endYaw: cur.yaw,
      endHalfWidth: endHW,
    };
  }

  private buildGlassDome(
    chunkIdx: number,
    startPos: THREE.Vector3,
    startYaw: number,
    startHW: number,
    endHW: number
  ): TemplateBuildResult {
    const cur = new PathCursor(startPos, startYaw, startHW);
    cur.addLeadIn(startHW);

    // Monotonic gentle elevation change (<= 4m total) inside dome to prevent airborne roof collisions
    const endY = clampElev(
      THREE.MathUtils.clamp(startPos.y + this.randRange(-3.8, 3.8), TARGET_MIN_Y, TARGET_MAX_Y)
    );
    const domeHW = Math.min(12.4, Math.max(startHW, endHW) * this.randRange(1.1, 1.18));

    let sign = this.rng() < 0.5 ? 1 : -1;
    if (startYaw > THREE.MathUtils.degToRad(14)) sign = -1;
    else if (startYaw < -THREE.MathUtils.degToRad(14)) sign = 1;

    const totalTurn = THREE.MathUtils.degToRad(this.randRange(54, 86));
    const exitYaw = clampYaw(startYaw + sign * totalTurn);
    const maxBank = -sign * this.randRange(19, 28);

    cur.step(36, THREE.MathUtils.lerp(startYaw, exitYaw, 0.14), THREE.MathUtils.lerp(startPos.y, endY, 0.15), domeHW, maxBank * 0.45, true, true);
    cur.step(40, THREE.MathUtils.lerp(startYaw, exitYaw, 0.36), THREE.MathUtils.lerp(startPos.y, endY, 0.38), domeHW, maxBank, true, true);
    cur.step(42, THREE.MathUtils.lerp(startYaw, exitYaw, 0.62), THREE.MathUtils.lerp(startPos.y, endY, 0.64), domeHW, maxBank, true, true);
    cur.step(42, THREE.MathUtils.lerp(startYaw, exitYaw, 0.86), THREE.MathUtils.lerp(startPos.y, endY, 0.88), domeHW * 0.95, maxBank * 0.65, true, true);
    cur.step(38, exitYaw, endY, endHW, 0, true, true);
    cur.step(32, exitYaw, endY, endHW, 0, false, true);
    cur.addLeadOut(endHW, cur.y);

    return {
      sections: [
        {
          nodes: cur.nodes,
          boostRanges: [[this.randRange(0.09, 0.14), this.randRange(0.2, 0.26)]],
          domeRanges: [[this.randRange(0.16, 0.22), this.randRange(0.7, 0.78)]],
          checkpointTs: [{ t: 0.9, index: chunkIdx + 1 }],
        },
      ],
      endPos: cur.getPos(),
      endYaw: cur.yaw,
      endHalfWidth: endHW,
    };
  }

  private buildHelixLoop(
    chunkIdx: number,
    startPos: THREE.Vector3,
    startYaw: number,
    startHW: number,
    endHW: number
  ): TemplateBuildResult {
    const loopY = clampElev(startPos.y);
    const loopYaw = clampYaw(startYaw);

    // Segment 0: Straight horizontal boost approach along loopYaw
    const entryCur = new PathCursor(startPos, loopYaw, startHW);
    entryCur.addLeadIn(startHW);
    entryCur.step(28, loopYaw, loopY, endHW, 0, false, true);
    entryCur.step(28, loopYaw, loopY, endHW, 0, false, true);
    entryCur.step(16, loopYaw, loopY, endHW, 0, false, true);
    entryCur.step(16, loopYaw, loopY, endHW, 0, false, true);

    const loopEntryPos = entryCur.getPos();

    // Segment 1: 360° vertical helix loop (perturbed radius 36..41m, lateralShift ±22..27m)
    const shiftSign = this.rng() < 0.5 ? 1 : -1;
    const radius = this.randRange(36, 41);
    const lateralShift = shiftSign * this.randRange(22, 27);
    const loopSpec: HelixLoopSpec = {
      radius,
      lateralShift,
      halfWidth: endHW,
      hasWall: true,
    };

    const rightBase = yawToRight(loopYaw);
    const loopExitPos = loopEntryPos.clone().addScaledVector(rightBase, lateralShift);

    // Segment 2: Straight horizontal exit along loopYaw with CP on the flat exit
    const exitCur = new PathCursor(loopExitPos, loopYaw, endHW);
    exitCur.addLeadIn(endHW);
    exitCur.step(30, loopYaw, loopY, endHW, 0, false, true);
    exitCur.step(26, loopYaw, loopY, endHW, 0, false, true);
    exitCur.addLeadOut(endHW, loopY);

    const section: TrackSectionConfig = {
      segments: [
        {
          kind: 'spline',
          nodes: entryCur.nodes,
          boostRanges: [[0.14, 0.94]],
          checkpointTs: [],
        },
        {
          kind: 'helix_loop',
          loop: loopSpec,
        },
        {
          kind: 'spline',
          nodes: exitCur.nodes,
          boostRanges: [],
          checkpointTs: [{ t: 0.74, index: chunkIdx + 1 }],
        },
      ],
    };

    return {
      sections: [section],
      endPos: exitCur.getPos(),
      endYaw: exitCur.yaw,
      endHalfWidth: endHW,
    };
  }

  // -------------------------------------------------------------------------
  // 4 New High-Excitement Templates
  // -------------------------------------------------------------------------

  private buildRollercoaster(
    chunkIdx: number,
    startPos: THREE.Vector3,
    startYaw: number,
    startHW: number,
    endHW: number
  ): TemplateBuildResult {
    const cur = new PathCursor(startPos, startYaw, startHW);
    cur.addLeadIn(startHW);

    const numWaves = this.rng() < 0.5 ? 2 : 3;
    const dropAmp = this.randRange(7.0, 10.5); // Smooth flowing 7~10.5m undulations
    const waveStep = this.randRange(54, 62);
    const midHW = 0.5 * (startHW + endHW);

    // Keep baseline high enough so troughs stay cleanly above MIN_ELEVATION_Y (12m)
    const highBase = THREE.MathUtils.clamp(startPos.y, 24, 48);
    const weaveSign = this.rng() < 0.5 ? 1 : -1;
    const weaveAmp = THREE.MathUtils.degToRad(this.randRange(9, 16));
    const exitYaw = clampYaw(startYaw * 0.8 + weaveSign * THREE.MathUtils.degToRad(this.randRange(-8, 8)));
    const endY = THREE.MathUtils.clamp(
      highBase + this.randRange(-4, 4),
      TARGET_MIN_Y + 4,
      TARGET_MAX_Y - 4
    );

    // Gentle ease-in transition step so flat-to-hill pitch change never scrapes chassis
    const entryMidY = clampElev(startPos.y + (highBase + dropAmp * 0.45 - startPos.y) * 0.45);
    cur.step(40, startYaw, entryMidY, midHW, 0, false, true);

    if (numWaves === 2) {
      const peak1 = clampElev(highBase + dropAmp * 0.5);
      const trough1 = clampElev(peak1 - dropAmp);
      const peak2 = clampElev(trough1 + dropAmp * this.randRange(0.92, 1.05));
      const trough2 = clampElev(peak2 - dropAmp * this.randRange(0.85, 1.0));

      const y1 = clampYaw(startYaw + weaveSign * weaveAmp);
      const y2 = clampYaw(startYaw - weaveSign * weaveAmp);

      cur.step(waveStep, y1, peak1, midHW, 0, true, true);
      cur.step(waveStep, startYaw, trough1, midHW, 0, true, true);
      cur.step(waveStep, y2, peak2, endHW, 0, true, true);
      cur.step(waveStep, exitYaw, trough2, endHW, 0, true, true);
      cur.step(48, exitYaw, clampElev(0.5 * (cur.y + endY)), endHW, 0, false, true);
      cur.step(38, exitYaw, endY, endHW, 0, false, true);
    } else {
      const peak1 = clampElev(highBase + dropAmp * 0.48);
      const trough1 = clampElev(peak1 - dropAmp);
      const peak2 = clampElev(trough1 + dropAmp * this.randRange(0.9, 1.04));
      const trough2 = clampElev(peak2 - dropAmp * this.randRange(0.88, 1.02));
      const peak3 = clampElev(trough2 + dropAmp * this.randRange(0.72, 0.9));

      const y1 = clampYaw(startYaw + weaveSign * weaveAmp * 0.85);
      const y2 = clampYaw(startYaw - weaveSign * weaveAmp * 0.9);
      const y3 = clampYaw(startYaw + weaveSign * weaveAmp * 0.65);

      cur.step(waveStep, y1, peak1, midHW, 0, true, true);
      cur.step(waveStep, startYaw, trough1, midHW, 0, true, true);
      cur.step(waveStep, y2, peak2, midHW, 0, true, true);
      cur.step(waveStep, startYaw, trough2, endHW, 0, true, true);
      cur.step(waveStep, y3, peak3, endHW, 0, true, true);
      cur.step(48, exitYaw, clampElev(0.5 * (cur.y + endY)), endHW, 0, false, true);
      cur.step(38, exitYaw, endY, endHW, 0, false, true);
    }

    cur.addLeadOut(endHW, cur.y);

    return {
      sections: [
        {
          nodes: cur.nodes,
          boostRanges: [], // No boosts on rollercoaster hills/valleys
          checkpointTs: [{ t: 0.9, index: chunkIdx + 1 }],
        },
      ],
      endPos: cur.getPos(),
      endYaw: cur.yaw,
      endHalfWidth: endHW,
    };
  }

  private buildHighBankSweeper(
    chunkIdx: number,
    startPos: THREE.Vector3,
    startYaw: number,
    startHW: number,
    endHW: number
  ): TemplateBuildResult {
    const cur = new PathCursor(startPos, startYaw, startHW);
    cur.addLeadIn(startHW);

    const endY = clampElev(
      THREE.MathUtils.clamp(startPos.y + this.randRange(-3.5, 3.5), TARGET_MIN_Y, TARGET_MAX_Y)
    );
    const apexLift = this.randRange(0, 4.0);
    const apexY = clampElev(Math.max(startPos.y, endY) + apexLift);
    const apexHW = Math.min(13.4, Math.max(startHW, endHW) * 1.26);

    let approachSide: number;
    if (startYaw > THREE.MathUtils.degToRad(8)) approachSide = 1;
    else if (startYaw < -THREE.MathUtils.degToRad(8)) approachSide = -1;
    else approachSide = this.rng() < 0.5 ? 1 : -1;

    const turnSign = -approachSide;
    const desiredEntryMag = THREE.MathUtils.degToRad(this.randRange(34, 48));
    const entryYaw = clampYaw(
      approachSide > 0
        ? Math.max(startYaw, desiredEntryMag)
        : Math.min(startYaw, -desiredEntryMag)
    );
    const sweepRad = THREE.MathUtils.degToRad(this.randRange(65, 88));
    const exitYaw = clampYaw(entryYaw + turnSign * sweepRad);
    const peakBankMag = this.randRange(36, 46); // High-speed wide-radius 36°~46° sweeper
    const maxBank = -turnSign * peakBankMag;

    // 2-step smooth banking ease-in with straight boosted entry
    cur.step(38, 0.5 * (startYaw + entryYaw), startPos.y, startHW, maxBank * 0.22, false, true);
    cur.step(40, entryYaw, clampElev(THREE.MathUtils.lerp(startPos.y, apexY, 0.35)), apexHW * 0.96, maxBank * 0.62, true, true);

    // Wide-radius 7-step arc (~220m~275m radius)
    const steps = 7;
    const arcStep = this.randRange(44, 48);
    for (let i = 1; i <= steps; i++) {
      const f = i / steps;
      const yw = THREE.MathUtils.lerp(entryYaw, exitYaw, f);
      const sinP = Math.sin(f * Math.PI);
      const bankFactor = Math.min(1, 0.35 + sinP * 0.85);
      const yVal =
        f <= 0.5
          ? THREE.MathUtils.lerp(startPos.y, apexY, sinP)
          : THREE.MathUtils.lerp(endY, apexY, sinP);
      const hwVal = THREE.MathUtils.lerp(
        f <= 0.5 ? startHW : endHW,
        apexHW,
        sinP
      );
      cur.step(arcStep, yw, clampElev(yVal), hwVal, maxBank * bankFactor, true, true);
    }

    // 2-step smooth banking ease-out onto straight exit
    cur.step(40, exitYaw, clampElev(THREE.MathUtils.lerp(cur.y, endY, 0.65)), endHW * 1.04, maxBank * 0.35, true, true);
    cur.step(36, exitYaw, endY, endHW, 0, false, true);
    cur.addLeadOut(endHW, cur.y);

    return {
      sections: [
        {
          nodes: cur.nodes,
          boostRanges: [[0.07, 0.22]],
          checkpointTs: [{ t: 0.9, index: chunkIdx + 1 }],
        },
      ],
      endPos: cur.getPos(),
      endYaw: cur.yaw,
      endHalfWidth: endHW,
    };
  }

  private buildCorkscrewDive(
    chunkIdx: number,
    startPos: THREE.Vector3,
    startYaw: number,
    startHW: number,
    endHW: number
  ): TemplateBuildResult {
    const cur = new PathCursor(startPos, startYaw, startHW);
    cur.addLeadIn(startHW);

    const dropMag = this.randRange(12, 18); // Smooth 12–18m continuous turning descent
    const needsClimb = startPos.y < dropMag + TARGET_MIN_Y + 2;
    const climbDelta = this.randRange(10, 14);
    const diveStartY = needsClimb
      ? clampElev(startPos.y + climbDelta)
      : clampElev(startPos.y + this.randRange(0, 3));
    const endY = clampElev(Math.max(TARGET_MIN_Y, diveStartY - dropMag));
    const midHW = 0.5 * (startHW + endHW);

    let approachSide: number;
    if (startYaw > THREE.MathUtils.degToRad(6)) approachSide = 1;
    else if (startYaw < -THREE.MathUtils.degToRad(6)) approachSide = -1;
    else approachSide = this.rng() < 0.5 ? 1 : -1;

    const turnSign = -approachSide;
    const desiredEntryMag = THREE.MathUtils.degToRad(this.randRange(38, 54));
    const entryYaw = clampYaw(
      approachSide > 0
        ? Math.max(startYaw, desiredEntryMag)
        : Math.min(startYaw, -desiredEntryMag)
    );
    const sweepRad = THREE.MathUtils.degToRad(this.randRange(76, 108));
    const exitYaw = clampYaw(entryYaw + turnSign * sweepRad);
    const bankMag = this.randRange(24, 34);
    const maxBank = -turnSign * bankMag;

    // If starting low, smoothly climb +10m~+14m over 3 steps (no sharp uphill kink)
    if (needsClimb) {
      cur.step(34, THREE.MathUtils.lerp(startYaw, entryYaw, 0.3), clampElev(THREE.MathUtils.lerp(startPos.y, diveStartY, 0.28)), midHW, 0, false, true);
      cur.step(36, THREE.MathUtils.lerp(startYaw, entryYaw, 0.68), clampElev(THREE.MathUtils.lerp(startPos.y, diveStartY, 0.68)), midHW, maxBank * 0.2, true, true);
      cur.step(36, entryYaw, diveStartY, midHW, maxBank * 0.45, true, true);
    } else {
      cur.step(34, 0.5 * (startYaw + entryYaw), clampElev(0.5 * (startPos.y + diveStartY)), midHW, maxBank * 0.25, true, true);
      cur.step(32, entryYaw, diveStartY, midHW, maxBank * 0.5, true, true);
    }

    // Continuous corkscrew descending spiral
    const diveSteps = 5;
    const stepLen = this.randRange(36, 42);
    for (let i = 1; i <= diveSteps; i++) {
      const f = i / diveSteps;
      const yw = THREE.MathUtils.lerp(entryYaw, exitYaw, f);
      const yVal = THREE.MathUtils.lerp(diveStartY, endY, f * f * (3 - 2 * f));
      const bankWeight = Math.sin(f * Math.PI);
      const hwVal = THREE.MathUtils.lerp(midHW * 1.08, endHW, f);
      cur.step(stepLen, yw, clampElev(yVal), hwVal, maxBank * (0.3 + 0.7 * bankWeight), true, true);
    }

    cur.step(36, exitYaw, endY, endHW, 0, false, true);
    cur.step(28, exitYaw, endY, endHW, 0, false, true);
    cur.addLeadOut(endHW, cur.y);

    const boostRanges: [number, number][] = needsClimb
      ? [[0.08, 0.22]]
      : [[0.72, 0.83]];

    return {
      sections: [
        {
          nodes: cur.nodes,
          boostRanges,
          checkpointTs: [{ t: 0.9, index: chunkIdx + 1 }],
        },
      ],
      endPos: cur.getPos(),
      endYaw: cur.yaw,
      endHalfWidth: endHW,
    };
  }

  private buildSkyRidge(
    chunkIdx: number,
    startPos: THREE.Vector3,
    startYaw: number,
    startHW: number,
    endHW: number
  ): TemplateBuildResult {
    const cur = new PathCursor(startPos, startYaw, startHW);
    cur.addLeadIn(startHW);

    // Smooth 3-step relative climb onto elevated ridge (no harsh jump from low altitude)
    const climbMag = this.randRange(10, 14);
    const ridgeY = clampElev(startPos.y + climbMag);
    const endY = clampElev(
      THREE.MathUtils.clamp(ridgeY - this.randRange(6, 11), TARGET_MIN_Y + 4, TARGET_MAX_Y)
    );

    let sign = this.rng() < 0.5 ? 1 : -1;
    if (startYaw > THREE.MathUtils.degToRad(24)) sign = -1;
    else if (startYaw < -THREE.MathUtils.degToRad(24)) sign = 1;

    const ridgeYaw1 = clampYaw(startYaw + sign * THREE.MathUtils.degToRad(this.randRange(10, 18)));
    const ridgeYaw2 = clampYaw(ridgeYaw1 - sign * THREE.MathUtils.degToRad(this.randRange(14, 24)));
    const exitYaw = clampYaw(ridgeYaw2 + sign * THREE.MathUtils.degToRad(this.randRange(6, 12)));
    const ridgeHW = Math.max(6.2, endHW * 0.96);

    // 3-step walled smooth climb onto the sky ridge
    cur.step(36, startYaw, clampElev(THREE.MathUtils.lerp(startPos.y, ridgeY, 0.28)), startHW, 0, false, true);
    cur.step(36, THREE.MathUtils.lerp(startYaw, ridgeYaw1, 0.5), clampElev(THREE.MathUtils.lerp(startPos.y, ridgeY, 0.68)), Math.max(ridgeHW, endHW), 0, true, true);
    cur.step(36, ridgeYaw1, ridgeY, Math.max(ridgeHW, endHW), 0, true, true);

    // Exposed high-altitude ridge mid-section: hasWall = false, hasCurb = true, bankDeg = 0!
    cur.step(42, ridgeYaw1, clampElev(ridgeY + 1.0), ridgeHW, 0, true, false);
    cur.step(44, 0.5 * (ridgeYaw1 + ridgeYaw2), clampElev(ridgeY + 1.2), ridgeHW, 0, true, false);
    cur.step(44, ridgeYaw2, ridgeY, ridgeHW, 0, true, false);

    // Re-engage guardrails smoothly and descend over 2 steps to exit straight
    cur.step(38, exitYaw, clampElev(THREE.MathUtils.lerp(ridgeY, endY, 0.52)), endHW, 0, true, true);
    cur.step(36, exitYaw, endY, endHW, 0, false, true);
    cur.step(26, exitYaw, endY, endHW, 0, false, true);
    cur.addLeadOut(endHW, cur.y);

    return {
      sections: [
        {
          nodes: cur.nodes,
          boostRanges: [[this.randRange(0.28, 0.36), this.randRange(0.44, 0.52)]], // Preserved sky_ridge boost pad
          checkpointTs: [{ t: 0.9, index: chunkIdx + 1 }],
        },
      ],
      endPos: cur.getPos(),
      endYaw: cur.yaw,
      endHalfWidth: endHW,
    };
  }

  private buildSplitRoute(
    chunkIdx: number,
    startPos: THREE.Vector3,
    startYaw: number,
    startHW: number,
    endHW: number
  ): TemplateBuildResult {
    const splitYaw = clampYaw(startYaw);
    const fwd = yawToForward(splitYaw);
    const right = yawToRight(splitYaw);
    const startY = clampElev(startPos.y);
    // Gentle elevation transition within ±4m across the split chunk
    const endY = clampElev(
      THREE.MathUtils.clamp(startY + this.randRange(-3.5, 3.5), TARGET_MIN_Y, TARGET_MAX_Y)
    );

    // Deterministic left/right mirror: +1 = aggressive shortcut on right, -1 = on left
    const aggSide = this.rng() < 0.5 ? 1 : -1;
    const safeSide = -aggSide;

    const safeHW = Math.max(7.6, endHW * 1.05);
    const aggHW = Math.max(5.4, endHW * 0.72);
    // Strict width alignment: entry/exit platform halfWidth === safeHW + aggHW (zero overlap!)
    const wideHW = safeHW + aggHW;
    const branchSpan = this.randRange(168, 182);

    // Section 0: Wide straight split-approach deck so fork is clearly visible ahead
    const entryCur = new PathCursor(startPos, splitYaw, startHW);
    entryCur.addLeadIn(startHW);
    entryCur.step(20, splitYaw, startY, THREE.MathUtils.lerp(startHW, wideHW, 0.48), 0, false, true);
    entryCur.step(22, splitYaw, startY, wideHW, 0, true, true);
    const splitOrigin = entryCur.getPos();

    const mergeOrigin = splitOrigin
      .clone()
      .addScaledVector(fwd, branchSpan)
      .setY(endY);

    const makeBranchPoint = (along: number, lat: number, y: number): [number, number, number] => [
      splitOrigin.x + fwd.x * along + right.x * lat,
      clampElev(y),
      splitOrigin.z + fwd.z * along + right.z * lat,
    ];

    // Strict zero-overlap lateral starts:
    // Safe outer edge = safeSide * (aggHW + safeHW) = safeSide * wideHW; inner edge = safeSide * (aggHW - safeHW)
    // Agg outer edge  = aggSide  * (safeHW + aggHW) = aggSide  * wideHW; inner edge = aggSide  * (safeHW - aggHW)
    const safeStartLat = safeSide * aggHW;
    const aggStartLat = aggSide * safeHW;

    // By along = 28m (and branchSpan - 28m), branches separate cleanly so inner edges have >= 5m air gap
    const safeLat28 = safeStartLat + safeSide * 3.2;
    const aggLat28 = aggStartLat + aggSide * 2.4;

    // Section 1 (Parallel Safe Branch): wider, outer sweeping arc, walls ONLY once >= 28m clear of fork/merge
    const safeOuterLat = safeStartLat + safeSide * this.randRange(19, 25);
    const safeBank = -safeSide * this.randRange(9, 13);
    const safeMidY = clampElev(0.5 * (startY + endY) + this.randRange(-1.2, 1.2));

    const safeNodes: TrackControlNode[] = [
      { pos: makeBranchPoint(0, safeStartLat, startY), halfWidth: safeHW, bankDeg: 0, hasCurb: false, hasWall: false },
      { pos: makeBranchPoint(14, THREE.MathUtils.lerp(safeStartLat, safeLat28, 0.45), THREE.MathUtils.lerp(startY, safeMidY, 0.12)), halfWidth: safeHW, bankDeg: 0, hasCurb: true, hasWall: false },
      { pos: makeBranchPoint(28, safeLat28, THREE.MathUtils.lerp(startY, safeMidY, 0.28)), halfWidth: safeHW, bankDeg: safeBank * 0.3, hasCurb: true, hasWall: true },
      {
        pos: makeBranchPoint(branchSpan * 0.32, THREE.MathUtils.lerp(safeLat28, safeOuterLat, 0.72), THREE.MathUtils.lerp(startY, safeMidY, 0.72)),
        halfWidth: safeHW * 1.04,
        bankDeg: safeBank * 0.75,
        hasCurb: true,
        hasWall: true,
      },
      {
        pos: makeBranchPoint(branchSpan * 0.5, safeOuterLat, safeMidY),
        halfWidth: safeHW * 1.06,
        bankDeg: safeBank,
        hasCurb: true,
        hasWall: true,
      },
      {
        pos: makeBranchPoint(branchSpan * 0.68, THREE.MathUtils.lerp(safeLat28, safeOuterLat, 0.72), THREE.MathUtils.lerp(safeMidY, endY, 0.28)),
        halfWidth: safeHW * 1.04,
        bankDeg: safeBank * 0.75,
        hasCurb: true,
        hasWall: true,
      },
      { pos: makeBranchPoint(branchSpan - 28, safeLat28, THREE.MathUtils.lerp(safeMidY, endY, 0.72)), halfWidth: safeHW, bankDeg: safeBank * 0.3, hasCurb: true, hasWall: true },
      { pos: makeBranchPoint(branchSpan - 14, THREE.MathUtils.lerp(safeStartLat, safeLat28, 0.45), THREE.MathUtils.lerp(safeMidY, endY, 0.88)), halfWidth: safeHW, bankDeg: 0, hasCurb: true, hasWall: false },
      { pos: makeBranchPoint(branchSpan, safeStartLat, endY), halfWidth: safeHW, bankDeg: 0, hasCurb: false, hasWall: false },
    ];

    // Section 2 (Parallel Aggressive Shortcut): straighter, narrower, unguarded + curbs + exit boost (zero crossing walls)
    const aggMidLat = aggLat28 + aggSide * this.randRange(2.5, 4.5);
    const aggMidY = clampElev(0.5 * (startY + endY) + this.randRange(-1.0, 1.5));

    const aggNodes: TrackControlNode[] = [
      { pos: makeBranchPoint(0, aggStartLat, startY), halfWidth: aggHW, bankDeg: 0, hasCurb: false, hasWall: false },
      { pos: makeBranchPoint(14, THREE.MathUtils.lerp(aggStartLat, aggLat28, 0.45), THREE.MathUtils.lerp(startY, aggMidY, 0.15)), halfWidth: aggHW, bankDeg: 0, hasCurb: true, hasWall: false },
      { pos: makeBranchPoint(28, aggLat28, THREE.MathUtils.lerp(startY, aggMidY, 0.32)), halfWidth: aggHW, bankDeg: 0, hasCurb: true, hasWall: false },
      {
        pos: makeBranchPoint(branchSpan * 0.5, aggMidLat, aggMidY),
        halfWidth: aggHW,
        bankDeg: 0,
        hasCurb: true,
        hasWall: false,
      },
      { pos: makeBranchPoint(branchSpan - 28, aggLat28, THREE.MathUtils.lerp(aggMidY, endY, 0.68)), halfWidth: aggHW, bankDeg: 0, hasCurb: true, hasWall: false },
      { pos: makeBranchPoint(branchSpan - 14, THREE.MathUtils.lerp(aggStartLat, aggLat28, 0.45), THREE.MathUtils.lerp(aggMidY, endY, 0.85)), halfWidth: aggHW, bankDeg: 0, hasCurb: true, hasWall: false },
      { pos: makeBranchPoint(branchSpan, aggStartLat, endY), halfWidth: aggHW, bankDeg: 0, hasCurb: false, hasWall: false },
    ];

    // Section 3: Wide merge deck tapering smoothly to single exit straight + unified Checkpoint
    const exitCur = new PathCursor(mergeOrigin, splitYaw, wideHW);
    exitCur.step(20, splitYaw, endY, THREE.MathUtils.lerp(wideHW, endHW, 0.52), 0, true, true);
    exitCur.step(24, splitYaw, endY, endHW, 0, false, true);
    exitCur.step(24, splitYaw, endY, endHW, 0, false, true);
    exitCur.addLeadOut(endHW, endY);

    // Deterministic 50/50 single-branch CP placement (visible from the fork mouth via gantry & radar)
    const cpOnSafeBranch = this.rng() < 0.5;
    const branchCp: CheckpointMarkerSpec[] = [{ t: 0.42, index: chunkIdx + 1 }];

    return {
      sections: [
        {
          nodes: entryCur.nodes,
          boostRanges: [],
          checkpointTs: [],
          suppressJumpGapAfter: true,
        },
        {
          nodes: safeNodes,
          boostRanges: [],
          checkpointTs: cpOnSafeBranch ? branchCp : [],
          isSplitBranch: true,
          suppressJumpGapAfter: true,
        },
        {
          nodes: aggNodes,
          boostRanges: [[0.66, 0.84]],
          checkpointTs: cpOnSafeBranch ? [] : branchCp,
          isSplitBranch: true,
          suppressJumpGapAfter: true,
        },
        {
          nodes: exitCur.nodes,
          boostRanges: [],
          checkpointTs: [],
        },
      ],
      endPos: exitCur.getPos(),
      endYaw: exitCur.yaw,
      endHalfWidth: endHW,
    };
  }
}
