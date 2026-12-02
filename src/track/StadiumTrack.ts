import * as THREE from 'three';
import { CheckpointDef, TrackEnclosure, TrackSample } from '../types';
import {
  CheckpointMarkerSpec,
  DEFAULT_TRACK_ID,
  getTrackDefinition,
  HelixLoopSpec,
  TrackControlNode,
  TrackId,
  TrackSectionSegment,
  TrackTheme,
} from './TrackRegistry';

export interface JumpGapDef {
  takeoffPos: THREE.Vector3;
  landingPos: THREE.Vector3;
  tangent: THREE.Vector3;
}

export class StadiumTrack {
  public readonly id: TrackId;
  public readonly name: string;
  public readonly theme: TrackTheme;
  public readonly samples: TrackSample[] = [];
  public readonly sectionSampleRanges: [number, number][] = [];
  public readonly checkpoints: CheckpointDef[] = [];
  public readonly totalLength: number;
  public readonly startSpawn: { pos: THREE.Vector3; tangent: THREE.Vector3; up: THREE.Vector3 };
  public readonly jumpGaps: JumpGapDef[] = [];
  public readonly jumpGap = {
    takeoffPos: new THREE.Vector3(),
    landingPos: new THREE.Vector3(),
  };

  constructor(trackId: TrackId = DEFAULT_TRACK_ID) {
    const def = getTrackDefinition(trackId);
    this.id = def.id;
    this.name = def.name;
    this.theme = def.theme;

    let sAccum = 0;

    def.sections.forEach((sec, sectionIdx) => {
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

      const sectionStartIdx = this.samples.length;
      let sLocalAccum = 0;

      segments.forEach((seg, segIdx) => {
        if (seg.kind === 'spline') {
          const addedLen = this.appendSplineSegment(
            seg.nodes,
            seg.boostRanges ?? [],
            seg.checkpointTs ?? [],
            seg.tunnelRanges ?? [],
            seg.domeRanges ?? [],
            sectionIdx,
            sLocalAccum,
            sAccum,
            segIdx > 0
          );
          sLocalAccum += addedLen;
        } else if (seg.kind === 'helix_loop') {
          const entrySample = this.samples[this.samples.length - 1];
          if (entrySample) {
            const addedLen = this.appendHelixLoopSegment(
              seg.loop,
              entrySample,
              sectionIdx,
              sLocalAccum,
              sAccum
            );
            sLocalAccum += addedLen;
          }
        }
      });

      const sectionEndIdx = this.samples.length - 1;
      this.sectionSampleRanges.push([sectionStartIdx, sectionEndIdx]);
      sAccum += sLocalAccum;
    });

    this.totalLength = sAccum;
    this.checkpoints.sort((a, b) => a.index - b.index);

    const startCp = this.checkpoints[0];
    this.startSpawn = {
      pos: startCp.pos.clone(),
      tangent: startCp.tangent.clone(),
      up: startCp.up.clone(),
    };

    for (let i = 0; i < this.sectionSampleRanges.length - 1; i++) {
      const secEnd = this.samples[this.sectionSampleRanges[i][1]];
      const nextStart = this.samples[this.sectionSampleRanges[i + 1][0]];
      this.jumpGaps.push({
        takeoffPos: secEnd.pos.clone(),
        landingPos: nextStart.pos.clone(),
        tangent: secEnd.tangent.clone(),
      });
    }

    if (this.jumpGaps.length > 0) {
      this.jumpGap.takeoffPos.copy(this.jumpGaps[0].takeoffPos);
      this.jumpGap.landingPos.copy(this.jumpGaps[0].landingPos);
    }
  }

  private appendSplineSegment(
    nodes: TrackControlNode[],
    boostRanges: [number, number][],
    checkpointTs: CheckpointMarkerSpec[],
    tunnelRanges: [number, number][],
    domeRanges: [number, number][],
    sectionIdx: number,
    sLocalOffset: number,
    sAccumSectionBase: number,
    skipFirstSample: boolean
  ): number {
    const points = nodes.map((n) => new THREE.Vector3(n.pos[0], n.pos[1], n.pos[2]));
    const curve = new THREE.CatmullRomCurve3(points, false, 'centripetal', 0.5);
    const curveLen = curve.getLength();

    // Precompute cumulative arc-length table for smooth parameter lookup
    const preSamples = 600;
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

    // Estimate node t-positions using closest distance along curve
    const nodeTs: number[] = nodes.map((node, idx) => {
      if (idx === 0) return 0;
      if (idx === nodes.length - 1) return 1;
      const target = new THREE.Vector3(...node.pos);
      let bestT = idx / (nodes.length - 1);
      let bestDist = Infinity;
      for (let k = 0; k <= 300; k++) {
        const t = k / 300;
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
      // Smoothstep for C1 transitions on width & bank
      const alpha = rawAlpha * rawAlpha * (3 - 2 * rawAlpha);

      const halfWidth = THREE.MathUtils.lerp(a.halfWidth, b.halfWidth, alpha);
      const bankAngle = THREE.MathUtils.degToRad(THREE.MathUtils.lerp(a.bankDeg, b.bankDeg, alpha));
      const hasCurb = Boolean(rawAlpha < 0.5 ? a.hasCurb : b.hasCurb);
      const hasWall = Boolean(rawAlpha < 0.5 ? (a.hasWall ?? true) : (b.hasWall ?? true));
      return { halfWidth, bankAngle, hasCurb, hasWall };
    };

    const step = 2.0;
    const count = Math.max(20, Math.round(curveLen / step));
    const segStartIdx = skipFirstSample ? Math.max(0, this.samples.length - 1) : this.samples.length;
    const iStart = skipFirstSample ? 1 : 0;

    for (let i = iStart; i <= count; i++) {
      const sSeg = (i / count) * totalSegLen;
      const t = mapDistanceToT(sSeg);
      const pos = curve.getPoint(t);
      const tangent = curve.getTangent(t).normalize();
      const { halfWidth, bankAngle, hasCurb, hasWall } = interpolateAttr(t);

      const worldUp = new THREE.Vector3(0, 1, 0);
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
      const sLocal = sLocalOffset + sSeg;

      this.samples.push({
        pos,
        tangent,
        right,
        up,
        halfWidth,
        bankAngle,
        s: sLocal,
        sTotal: sAccumSectionBase + sLocal,
        sectionIdx,
        isBoost,
        hasCurb,
        hasWall,
        enclosure,
        isLoop: false,
      });
    }

    const segEndIdx = this.samples.length - 1;

    for (const cp of checkpointTs) {
      const targetIdx = Math.round(
        THREE.MathUtils.lerp(segStartIdx, segEndIdx, THREE.MathUtils.clamp(cp.t, 0, 1))
      );
      const smp = this.samples[targetIdx];
      this.checkpoints.push({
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

  private appendHelixLoopSegment(
    loop: HelixLoopSpec,
    entrySample: TrackSample,
    sectionIdx: number,
    sLocalOffset: number,
    sAccumSectionBase: number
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

      const sLocal = sLocalOffset + sSeg;
      this.samples.push({
        pos,
        tangent,
        right,
        up,
        halfWidth: loop.halfWidth,
        bankAngle: 0,
        s: sLocal,
        sTotal: sAccumSectionBase + sLocal,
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

  /**
   * Computes continuous normalized track progress (0..1) and arc length sTotal for live ghost time delta.
   */
  public getProgressAtPosition(
    pos: THREE.Vector3,
    hintSampleIdx = 0
  ): { progress: number; sTotal: number; sampleIdx: number } {
    const n = this.samples.length;
    let bestIdx = 0;
    let bestDistSq = Infinity;

    // Local window search around hint first for speed, fallback to full scan if far
    const windowRadius = 40;
    const lo = Math.max(0, hintSampleIdx - windowRadius);
    const hi = Math.min(n - 1, hintSampleIdx + windowRadius);
    for (let i = lo; i <= hi; i++) {
      const dSq = this.samples[i].pos.distanceToSquared(pos);
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        bestIdx = i;
      }
    }

    if (bestDistSq > 900) {
      for (let i = 0; i < n; i++) {
        const dSq = this.samples[i].pos.distanceToSquared(pos);
        if (dSq < bestDistSq) {
          bestDistSq = dSq;
          bestIdx = i;
        }
      }
    }

    const smp = this.samples[bestIdx];
    const deltaAlong = pos.clone().sub(smp.pos).dot(smp.tangent);
    const sTotal = THREE.MathUtils.clamp(smp.sTotal + deltaAlong, 0, this.totalLength);
    return {
      progress: sTotal / this.totalLength,
      sTotal,
      sampleIdx: bestIdx,
    };
  }
}
