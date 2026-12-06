import * as THREE from 'three';
import { TrackCollider } from '../physics/TrackCollider';
import { CheckpointDef, TrackEnclosure, TrackSample } from '../types';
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
  | 'helix_loop';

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
const MIN_ELEVATION_Y = 16;
const MAX_ELEVATION_Y = 42;
const TARGET_MIN_Y = 18;
const TARGET_MAX_Y = 36;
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
  return THREE.MathUtils.clamp(y, MIN_ELEVATION_Y, MAX_ELEVATION_Y);
}

function yawToForward(yaw: number): THREE.Vector3 {
  return new THREE.Vector3(Math.sin(yaw), 0, -Math.cos(yaw));
}

function yawToRight(yaw: number): THREE.Vector3 {
  return new THREE.Vector3(Math.cos(yaw), 0, Math.sin(yaw));
}

export function computeEndlessDifficulty(distanceMeters: number): EndlessDifficulty {
  const d = Math.max(0, Number.isFinite(distanceMeters) ? distanceMeters : 0);
  const speedT = THREE.MathUtils.clamp(d / 4000, 0, 1);
  const widthT = THREE.MathUtils.clamp(d / 4500, 0, 1);
  return {
    speedScale: THREE.MathUtils.lerp(1.0, 1.18, speedT),
    halfWidth: THREE.MathUtils.lerp(10.5, 7.5, widthT),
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
    // 2 additional collinear nodes at +12m and +24m so P0, P1, P2 are strictly collinear along startYaw
    this.step(12, this.yaw, this.y, halfWidth, 0, false, true);
    this.step(12, this.yaw, this.y, halfWidth, 0, false, true);
  }

  public addLeadOut(halfWidth: number, targetY?: number): void {
    const finalY = targetY !== undefined ? targetY : this.y;
    // Ensure the anchor node is level at endYaw, then add 2 collinear +12m nodes (+24m total)
    this.step(12, this.yaw, finalY, halfWidth, 0, false, true);
    this.step(12, this.yaw, finalY, halfWidth, 0, false, true);
  }

  public step(
    dist: number,
    nextYaw: number,
    nextY: number,
    halfWidth: number,
    bankDeg = 0,
    hasCurb = false,
    hasWall = true,
    allowHighY = false
  ): void {
    const clampedYaw = clampYaw(nextYaw);
    const midYaw = 0.5 * (this.yaw + clampedYaw);
    this.x += Math.sin(midYaw) * dist;
    this.z += -Math.cos(midYaw) * dist;
    this.y = allowHighY ? Math.max(MIN_ELEVATION_Y, nextY) : clampElev(nextY);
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

  sections.forEach((sec, sectionIdx) => {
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
          sCursor,
          segIdx > 0
        );
        sCursor += addedLen;
      } else if (seg.kind === 'helix_loop') {
        const entrySample = samples[samples.length - 1];
        if (entrySample) {
          const addedLen = appendHelixLoopSegmentToChunk(
            samples,
            seg.loop,
            entrySample,
            sectionIdx,
            sCursor
          );
          sCursor += addedLen;
        }
      }
    });
    const secEndIdx = samples.length - 1;
    sectionSampleRanges.push([secStartIdx, secEndIdx]);
  });

  checkpoints.sort((a, b) => a.index - b.index);

  for (let i = 0; i < sectionSampleRanges.length - 1; i++) {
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
  public readonly startSpawn: { pos: THREE.Vector3; tangent: THREE.Vector3; up: THREE.Vector3 };

  private readonly collider: TrackCollider;
  private readonly pool: EndlessTrackResourcePool;
  private readonly rng: () => number;
  private readonly chunkSpecs: ChunkBlueprint[] = [];
  private readonly activeChunks = new Map<number, MaterializedChunk>();
  private readonly flashedCheckpoints = new Set<number>();
  private readonly tmpVec = new THREE.Vector3();
  private disposed = false;

  constructor(collider: TrackCollider, seed?: number) {
    this.collider = collider;
    const rawSeed = seed !== undefined ? seed >>> 0 : ((Date.now() ^ 0x9e3779b9) >>> 0);
    this.seed = rawSeed === 0 ? 1 : rawSeed;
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
        pos: new THREE.Vector3(0, 22, 0),
        tangent: new THREE.Vector3(0, 0, -1),
        up: new THREE.Vector3(0, 1, 0),
      };
    }
  }

  public getDifficulty(distanceMeters: number): EndlessDifficulty {
    return computeEndlessDifficulty(distanceMeters);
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

    // Ensure blueprints cover up to targetS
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

    // Prefer chunks around hint first for speed
    if (hintChunkIdx !== undefined) {
      for (let offset = -1; offset <= 1; offset++) {
        const c = this.activeChunks.get(hintChunkIdx + offset);
        if (c) scanChunk(c);
      }
    }

    // Fallback to scanning all active chunks if far or no hint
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

    let pool: EndlessTemplateKind[];
    if (chunkIdx <= 2) {
      pool = ['straight_boost', 's_chicane', 'neon_tunnel'];
    } else if (chunkIdx <= 5) {
      pool = [
        'straight_boost',
        's_chicane',
        'neon_tunnel',
        'banked_bowl',
        'curb_hairpin',
        'glass_dome',
      ];
    } else {
      pool = [
        'straight_boost',
        's_chicane',
        'neon_tunnel',
        'banked_bowl',
        'curb_hairpin',
        'glass_dome',
        'big_jump',
        'helix_loop',
      ];
    }

    const prevTemplate = this.chunkSpecs[chunkIdx - 1]?.template;
    const prev2Template = this.chunkSpecs[chunkIdx - 2]?.template;

    const filtered = pool.filter((tpl) => {
      if (prevTemplate === 'helix_loop' && tpl === 'helix_loop') return false;
      if (prevTemplate === 'big_jump' && tpl === 'big_jump') return false;
      if (pool.length > 2 && tpl === prevTemplate) return false;
      if ((tpl === 'helix_loop' || tpl === 'big_jump') && prev2Template === tpl) return false;
      return true;
    });

    const candidates = filtered.length > 0 ? filtered : pool;
    const chosenIdx = Math.floor(this.rng() * candidates.length);
    return candidates[chosenIdx];
  }

  private randRange(min: number, max: number): number {
    return min + this.rng() * (max - min);
  }

  private chooseTargetElevation(startY: number): number {
    const biasToMid = (26 - startY) * 0.35;
    const delta = biasToMid + this.randRange(-6, 6);
    return THREE.MathUtils.clamp(startY + delta, TARGET_MIN_Y, TARGET_MAX_Y);
  }

  private generateChunkBlueprint(chunkIdx: number): ChunkBlueprint {
    const prev = chunkIdx > 0 ? this.chunkSpecs[chunkIdx - 1] : null;
    const startS = prev ? prev.endS : 0;
    const startPos = prev ? prev.endPos.clone() : new THREE.Vector3(0, 22, 12);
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
    }

    // Sample once to get exact arc-length and checkpoint poses (discard temporary samples)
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
  // 8 Modular Chunk Templates (all C1-continuous, yaw ∈ [-74°, +74°])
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
    const endY = isOpening ? startPos.y : this.chooseTargetElevation(startPos.y);
    const driftYaw = isOpening
      ? 0
      : clampYaw(startYaw * 0.7 + THREE.MathUtils.degToRad(this.randRange(-14, 14)));
    const midYaw = isOpening ? 0 : 0.5 * (startYaw + driftYaw);
    const crestDelta = isOpening ? 2.5 : this.randRange(-4.5, 5.0);
    const dipDelta = isOpening ? -1.5 : this.randRange(-4.0, 4.0);
    const midHW = 0.5 * (startHW + endHW);

    cur.step(42, startYaw, clampElev(startPos.y + crestDelta * 0.6), midHW, 0, false, true);
    cur.step(48, midYaw, clampElev(startPos.y + crestDelta), midHW, 0, false, true);
    cur.step(48, midYaw, clampElev(0.5 * (startPos.y + endY) + dipDelta), endHW, 0, false, true);
    cur.step(46, driftYaw, clampElev(endY + dipDelta * 0.4), endHW, 0, false, true);
    cur.step(44, driftYaw, endY, endHW, 0, false, true);
    cur.step(30, driftYaw, endY, endHW, 0, false, true);
    cur.addLeadOut(endHW, endY);

    const checkpointTs: CheckpointMarkerSpec[] = isOpening
      ? [
          { t: 0.04, index: 0, isStart: true },
          { t: 0.9, index: 1 },
        ]
      : [{ t: 0.88, index: chunkIdx + 1 }];

    const boostRanges: [number, number][] = isOpening
      ? [
          [0.14, 0.25],
          [0.54, 0.66],
        ]
      : [[0.26, 0.44]];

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

    const endY = this.chooseTargetElevation(startPos.y);
    const midY = 0.5 * (startPos.y + endY);
    const midHW = 0.5 * (startHW + endHW);

    // Choose initial turn direction that stays comfortably inside the -Z ±74° sector
    let sign = this.rng() < 0.5 ? 1 : -1;
    if (startYaw > THREE.MathUtils.degToRad(26)) sign = -1;
    else if (startYaw < -THREE.MathUtils.degToRad(26)) sign = 1;

    const swing1 = THREE.MathUtils.degToRad(this.randRange(32, 42));
    const swing2 = THREE.MathUtils.degToRad(this.randRange(54, 68));
    const yaw1 = clampYaw(startYaw + sign * swing1);
    const yaw2 = clampYaw(yaw1 - sign * swing2);
    const exitYaw = clampYaw(yaw2 + sign * THREE.MathUtils.degToRad(this.randRange(18, 28)));

    const bank1 = -sign * 10;
    const bank2 = sign * 10;

    cur.step(30, 0.5 * (startYaw + yaw1), clampElev(startPos.y + 1.0), midHW, bank1 * 0.5, true, true);
    cur.step(38, yaw1, clampElev(midY + 2.0), midHW, bank1, true, true);
    cur.step(38, 0.5 * (yaw1 + yaw2), clampElev(midY + 1.0), midHW, 0, true, true);
    cur.step(38, yaw2, clampElev(midY - 1.5), endHW, bank2, true, true);
    cur.step(36, 0.5 * (yaw2 + exitYaw), clampElev(endY - 0.5), endHW, bank2 * 0.5, true, true);
    cur.step(34, exitYaw, endY, endHW, 0, false, true);
    cur.step(30, exitYaw, endY, endHW, 0, false, true);
    cur.addLeadOut(endHW, endY);

    return {
      sections: [
        {
          nodes: cur.nodes,
          boostRanges: [[0.76, 0.84]],
          checkpointTs: [{ t: 0.88, index: chunkIdx + 1 }],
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
    const apexY = clampElev(0.5 * (startPos.y + endY));
    const apexHW = Math.min(11.8, Math.max(startHW, endHW) * 1.12);

    // Pick approach side (+1 right or -1 left) and sweep 95°~118° across -Z toward opposite side
    let approachSide: number;
    if (startYaw > THREE.MathUtils.degToRad(12)) approachSide = 1;
    else if (startYaw < -THREE.MathUtils.degToRad(12)) approachSide = -1;
    else approachSide = this.rng() < 0.5 ? 1 : -1;

    const turnSign = -approachSide; // From right (+yaw), turn LEFT (-yaw), and vice versa
    const desiredEntryMag = THREE.MathUtils.degToRad(this.randRange(50, 62));
    const entryYaw = clampYaw(
      approachSide > 0
        ? Math.max(startYaw, desiredEntryMag)
        : Math.min(startYaw, -desiredEntryMag)
    );
    const sweepRad = THREE.MathUtils.degToRad(this.randRange(96, 118));
    const exitYaw = clampYaw(entryYaw + turnSign * sweepRad);
    const bankDeg = -turnSign * 7;

    // Pre-align gently onto approach yaw so the hairpin turn itself is a clean 96°~118° arc
    cur.step(34, 0.5 * (startYaw + entryYaw), clampElev(startPos.y + 0.5), startHW, 0, false, true);
    cur.step(30, entryYaw, apexY, apexHW, bankDeg * 0.4, true, true);

    // 5 tightly spaced curb hairpin nodes
    const steps = 5;
    for (let i = 1; i <= steps; i++) {
      const f = i / steps;
      const yw = THREE.MathUtils.lerp(entryYaw, exitYaw, f);
      const bankWeight = Math.sin(f * Math.PI);
      cur.step(
        24,
        yw,
        THREE.MathUtils.lerp(apexY, endY, f * 0.6),
        THREE.MathUtils.lerp(apexHW, endHW, f * 0.7),
        bankDeg * (0.35 + 0.65 * bankWeight),
        true,
        true
      );
    }

    // Straighten & accelerate out with exit boost
    cur.step(34, exitYaw, endY, endHW, 0, true, true);
    cur.step(34, exitYaw, endY, endHW, 0, false, true);
    cur.addLeadOut(endHW, endY);

    return {
      sections: [
        {
          nodes: cur.nodes,
          boostRanges: [[0.72, 0.83]],
          checkpointTs: [{ t: 0.88, index: chunkIdx + 1 }],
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

    const endY = this.chooseTargetElevation(startPos.y);
    const bowlLowY = clampElev(Math.min(startPos.y, endY) - 2.5);
    const apexHW = Math.min(13.0, Math.max(startHW, endHW) * 1.24);

    let approachSide: number;
    if (startYaw > THREE.MathUtils.degToRad(10)) approachSide = 1;
    else if (startYaw < -THREE.MathUtils.degToRad(10)) approachSide = -1;
    else approachSide = this.rng() < 0.5 ? 1 : -1;

    const turnSign = -approachSide;
    const desiredEntryMag = THREE.MathUtils.degToRad(this.randRange(44, 58));
    const entryYaw = clampYaw(
      approachSide > 0
        ? Math.max(startYaw, desiredEntryMag)
        : Math.min(startYaw, -desiredEntryMag)
    );
    const sweepRad = THREE.MathUtils.degToRad(this.randRange(86, 114));
    const exitYaw = clampYaw(entryYaw + turnSign * sweepRad);
    const maxBank = -turnSign * 32;

    // High-speed entry boost straight into bowl
    cur.step(34, 0.5 * (startYaw + entryYaw), startPos.y, startHW, maxBank * 0.2, false, true);
    cur.step(34, entryYaw, clampElev(0.5 * (startPos.y + bowlLowY)), apexHW * 0.96, maxBank * 0.55, true, true);

    const bowlSteps = 5;
    for (let i = 1; i <= bowlSteps; i++) {
      const f = i / bowlSteps;
      const yw = THREE.MathUtils.lerp(entryYaw, exitYaw, f);
      const bankProfile = Math.sin(f * Math.PI);
      const yVal =
        f <= 0.5
          ? THREE.MathUtils.lerp(startPos.y, bowlLowY, f * 2)
          : THREE.MathUtils.lerp(bowlLowY, endY, (f - 0.5) * 2);
      const hwVal =
        f <= 0.5
          ? THREE.MathUtils.lerp(startHW, apexHW, Math.sin(f * Math.PI))
          : THREE.MathUtils.lerp(endHW, apexHW, Math.sin(f * Math.PI));
      cur.step(36, yw, clampElev(yVal), hwVal, maxBank * (0.25 + 0.75 * bankProfile), true, true);
    }

    cur.step(32, exitYaw, endY, endHW, 0, false, true);
    cur.addLeadOut(endHW, endY);

    return {
      sections: [
        {
          nodes: cur.nodes,
          boostRanges: [[0.11, 0.22]],
          checkpointTs: [{ t: 0.88, index: chunkIdx + 1 }],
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
    // Section 0: Takeoff approach + boost + upward launch ramp
    const cur0 = new PathCursor(startPos, startYaw, startHW);
    cur0.addLeadIn(startHW);

    const jumpYaw = clampYaw(
      Math.abs(startYaw) > THREE.MathUtils.degToRad(56)
        ? Math.sign(startYaw) * THREE.MathUtils.degToRad(50)
        : startYaw
    );
    const launchBaseY = THREE.MathUtils.clamp(Math.min(startPos.y, 30), 19, 30);

    // Smoothly align to jumpYaw & launchBaseY before the straight launch ramp
    cur0.step(26, 0.5 * (startYaw + jumpYaw), 0.5 * (startPos.y + launchBaseY), startHW, 0, false, true);
    cur0.step(28, jumpYaw, launchBaseY, endHW, 0, false, true);
    cur0.step(26, jumpYaw, launchBaseY, endHW, 0, false, true);
    // Upward takeoff lip (~13.5° slope matching Classic Stadium's feel)
    cur0.step(24, jumpYaw, launchBaseY + 1.8, endHW * 1.05, 0, false, true, true);
    cur0.step(22, jumpYaw, launchBaseY + 5.6, endHW * 1.1, 0, false, true, true);
    cur0.step(20, jumpYaw, launchBaseY + 10.6, endHW * 1.15, 0, false, true, true);

    const takeoffEndPos = cur0.getPos();
    const takeoffY = takeoffEndPos.y;

    // 50~62m gap scaled slightly with speedScale
    const gapDist = THREE.MathUtils.clamp(
      this.randRange(50, 58) * (0.94 + 0.08 * speedScale),
      50,
      62
    );
    const fwd = yawToForward(jumpYaw);
    const landingStartPos = takeoffEndPos
      .clone()
      .addScaledVector(fwd, gapDist)
      .add(new THREE.Vector3(0, -4.5, 0));

    // Section 1: Wide descending catch ramp (halfWidth * 1.45 tapering back to endHW) -> flat straight exit
    const catchHW = endHW * 1.45;
    const endY = THREE.MathUtils.clamp(takeoffY - 15.5, TARGET_MIN_Y, TARGET_MAX_Y);
    const cur1 = new PathCursor(landingStartPos, jumpYaw, catchHW);
    cur1.step(34, jumpYaw, Math.max(endY + 5.0, takeoffY - 9.8), endHW * 1.42, 0, false, true, true);
    cur1.step(34, jumpYaw, Math.max(endY + 1.5, takeoffY - 13.8), endHW * 1.25, 0, false, true, true);
    cur1.step(34, jumpYaw, endY, endHW * 1.05, 0, false, true);
    cur1.step(28, jumpYaw, endY, endHW, 0, false, true);
    cur1.addLeadOut(endHW, endY);

    return {
      sections: [
        {
          nodes: cur0.nodes,
          boostRanges: [[0.28, 0.78]],
          checkpointTs: [],
        },
        {
          nodes: cur1.nodes,
          boostRanges: [],
          checkpointTs: [{ t: 0.85, index: chunkIdx + 1 }],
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

    const endY = this.chooseTargetElevation(startPos.y);
    const midHW = 0.5 * (startHW + endHW);
    const dipY = clampElev(Math.min(startPos.y, endY) - this.randRange(2.5, 4.5));
    const crestY = clampElev(Math.max(startPos.y, endY) + this.randRange(2.0, 4.0));

    let sign = this.rng() < 0.5 ? 1 : -1;
    if (startYaw > THREE.MathUtils.degToRad(24)) sign = -1;
    else if (startYaw < -THREE.MathUtils.degToRad(24)) sign = 1;

    const sweepYaw = clampYaw(startYaw + sign * THREE.MathUtils.degToRad(this.randRange(34, 52)));
    const exitYaw = clampYaw(sweepYaw - sign * THREE.MathUtils.degToRad(this.randRange(10, 20)));
    const bankDeg = -sign * 12;

    cur.step(36, 0.5 * (startYaw + sweepYaw), clampElev(0.5 * (startPos.y + dipY)), midHW, bankDeg * 0.4, false, true);
    cur.step(42, sweepYaw, dipY, midHW, bankDeg, false, true);
    cur.step(44, sweepYaw, clampElev(0.5 * (dipY + crestY)), midHW, bankDeg, false, true);
    cur.step(44, 0.5 * (sweepYaw + exitYaw), crestY, endHW, bankDeg * 0.6, false, true);
    cur.step(40, exitYaw, clampElev(0.5 * (crestY + endY)), endHW, 0, false, true);
    cur.step(34, exitYaw, endY, endHW, 0, false, true);
    cur.addLeadOut(endHW, endY);

    return {
      sections: [
        {
          nodes: cur.nodes,
          boostRanges: [[0.36, 0.5]],
          tunnelRanges: [[0.2, 0.72]],
          checkpointTs: [{ t: 0.88, index: chunkIdx + 1 }],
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

    const endY = this.chooseTargetElevation(startPos.y);
    const domeHW = Math.min(12.2, Math.max(startHW, endHW) * 1.12);

    let sign = this.rng() < 0.5 ? 1 : -1;
    if (startYaw > THREE.MathUtils.degToRad(15)) sign = -1;
    else if (startYaw < -THREE.MathUtils.degToRad(15)) sign = 1;

    const totalTurn = THREE.MathUtils.degToRad(this.randRange(58, 84));
    const exitYaw = clampYaw(startYaw + sign * totalTurn);
    const maxBank = -sign * 22;

    cur.step(32, THREE.MathUtils.lerp(startYaw, exitYaw, 0.14), clampElev(startPos.y + 1.0), domeHW, maxBank * 0.45, true, true);
    cur.step(40, THREE.MathUtils.lerp(startYaw, exitYaw, 0.36), clampElev(startPos.y + 2.5), domeHW, maxBank, true, true);
    cur.step(42, THREE.MathUtils.lerp(startYaw, exitYaw, 0.62), clampElev(0.5 * (startPos.y + endY) + 2.5), domeHW, maxBank, true, true);
    cur.step(42, THREE.MathUtils.lerp(startYaw, exitYaw, 0.86), clampElev(endY + 1.2), domeHW * 0.95, maxBank * 0.65, true, true);
    cur.step(38, exitYaw, endY, endHW, 0, true, true);
    cur.step(34, exitYaw, endY, endHW, 0, false, true);
    cur.addLeadOut(endHW, endY);

    return {
      sections: [
        {
          nodes: cur.nodes,
          boostRanges: [[0.11, 0.21]],
          domeRanges: [[0.18, 0.74]],
          checkpointTs: [{ t: 0.88, index: chunkIdx + 1 }],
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
    const loopY = startPos.y;
    const loopYaw = clampYaw(startYaw);

    // Segment 0: Straight horizontal boost approach along loopYaw
    const entryCur = new PathCursor(startPos, loopYaw, startHW);
    entryCur.addLeadIn(startHW);
    entryCur.step(26, loopYaw, loopY, endHW, 0, false, true);
    entryCur.step(26, loopYaw, loopY, endHW, 0, false, true);
    entryCur.step(14, loopYaw, loopY, endHW, 0, false, true);
    entryCur.step(14, loopYaw, loopY, endHW, 0, false, true);

    const loopEntryPos = entryCur.getPos();

    // Segment 1: 360° vertical helix loop (radius 38, lateralShift ±24, hasWall: true)
    const shiftSign = this.rng() < 0.5 ? 1 : -1;
    const lateralShift = shiftSign * 24;
    const loopSpec: HelixLoopSpec = {
      radius: 38,
      lateralShift,
      halfWidth: endHW,
      hasWall: true,
    };

    // Exact mathematical exit position of appendHelixLoopSegmentToChunk at u = 1
    const rightBase = yawToRight(loopYaw);
    const loopExitPos = loopEntryPos.clone().addScaledVector(rightBase, lateralShift);

    // Segment 2: Straight horizontal exit along loopYaw with CP on the flat exit
    const exitCur = new PathCursor(loopExitPos, loopYaw, endHW);
    exitCur.addLeadIn(endHW);
    exitCur.step(30, loopYaw, loopY, endHW, 0, false, true);
    exitCur.step(24, loopYaw, loopY, endHW, 0, false, true);
    exitCur.addLeadOut(endHW, loopY);

    const section: TrackSectionConfig = {
      segments: [
        {
          kind: 'spline',
          nodes: entryCur.nodes,
          boostRanges: [[0.18, 0.94]],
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
}
