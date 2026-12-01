import * as THREE from 'three';
import { CheckpointDef, TrackSample } from '../types';

interface ControlNode {
  pos: [number, number, number];
  halfWidth: number;
  bankDeg: number;
  hasCurb?: boolean;
  hasWall?: boolean;
}

interface SectionConfig {
  nodes: ControlNode[];
  boostRanges: [number, number][]; // normalized [tStart, tEnd]
  checkpointTs: { t: number; index: number; isStart?: boolean; isFinish?: boolean }[];
}

export class StadiumTrack {
  public readonly samples: TrackSample[] = [];
  public readonly sectionSampleRanges: [number, number][] = [];
  public readonly checkpoints: CheckpointDef[] = [];
  public readonly totalLength: number;
  public readonly startSpawn: { pos: THREE.Vector3; tangent: THREE.Vector3; up: THREE.Vector3 };
  public readonly jumpGap = {
    takeoffPos: new THREE.Vector3(),
    landingPos: new THREE.Vector3(),
  };

  constructor() {
    const sections = this.buildSectionConfigs();
    let sAccum = 0;

    sections.forEach((sec, sectionIdx) => {
      const points = sec.nodes.map((n) => new THREE.Vector3(n.pos[0], n.pos[1], n.pos[2]));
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
      const totalSecLen = arcLs[preSamples];

      const mapDistanceToT = (dist: number): number => {
        if (dist <= 0) return 0;
        if (dist >= totalSecLen) return 1;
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
      const nodeTs: number[] = sec.nodes.map((node, idx) => {
        if (idx === 0) return 0;
        if (idx === sec.nodes.length - 1) return 1;
        const target = new THREE.Vector3(...node.pos);
        let bestT = idx / (sec.nodes.length - 1);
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
        const a = sec.nodes[seg];
        const b = sec.nodes[Math.min(seg + 1, sec.nodes.length - 1)];
        const t0 = nodeTs[seg];
        const t1 = nodeTs[Math.min(seg + 1, sec.nodes.length - 1)];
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
      const startSampleIdx = this.samples.length;

      for (let i = 0; i <= count; i++) {
        const sLocal = (i / count) * totalSecLen;
        const t = mapDistanceToT(sLocal);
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

        const isBoost = sec.boostRanges.some(([b0, b1]) => t >= b0 && t <= b1);

        this.samples.push({
          pos,
          tangent,
          right,
          up,
          halfWidth,
          bankAngle,
          s: sLocal,
          sTotal: sAccum + sLocal,
          sectionIdx,
          isBoost,
          hasCurb,
          hasWall,
        });
      }

      const endSampleIdx = this.samples.length - 1;
      this.sectionSampleRanges.push([startSampleIdx, endSampleIdx]);

      // Register checkpoints defined in this section
      for (const cp of sec.checkpointTs) {
        const targetIdx = Math.round(
          THREE.MathUtils.lerp(startSampleIdx, endSampleIdx, THREE.MathUtils.clamp(cp.t, 0, 1))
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

      sAccum += totalSecLen;
    });

    this.totalLength = sAccum;
    this.checkpoints.sort((a, b) => a.index - b.index);

    const startCp = this.checkpoints[0];
    this.startSpawn = {
      pos: startCp.pos.clone(),
      tangent: startCp.tangent.clone(),
      up: startCp.up.clone(),
    };

    const sec0End = this.samples[this.sectionSampleRanges[0][1]];
    const sec1Start = this.samples[this.sectionSampleRanges[1][0]];
    this.jumpGap.takeoffPos.copy(sec0End.pos);
    this.jumpGap.landingPos.copy(sec1Start.pos);
  }

  private buildSectionConfigs(): SectionConfig[] {
    // Section 0: Start Gantry -> Sweeping Right (CP1) -> Red/White Curb Tech Hairpin -> Chicane (CP2) -> Boost #2 + Jump Takeoff
    const section0: SectionConfig = {
      nodes: [
        { pos: [0, 20, 12], halfWidth: 8.5, bankDeg: 0, hasCurb: false, hasWall: true },
        { pos: [0, 20, -40], halfWidth: 8.5, bankDeg: 0, hasCurb: false, hasWall: true },
        { pos: [0, 20, -110], halfWidth: 8.5, bankDeg: 0, hasCurb: false, hasWall: true },
        { pos: [0, 20, -180], halfWidth: 8.5, bankDeg: 0, hasCurb: true, hasWall: true },
        { pos: [20, 21, -255], halfWidth: 9.0, bankDeg: -8, hasCurb: true, hasWall: true },
        { pos: [75, 22.5, -330], halfWidth: 9.2, bankDeg: -10, hasCurb: true, hasWall: true },
        { pos: [148, 24, -362], halfWidth: 9.2, bankDeg: -4, hasCurb: true, hasWall: true },
        // Red/White Curb Tech Hairpin Left
        { pos: [218, 24, -360], halfWidth: 9.5, bankDeg: 4, hasCurb: true, hasWall: true },
        { pos: [268, 24, -320], halfWidth: 9.5, bankDeg: 6, hasCurb: true, hasWall: true },
        { pos: [268, 24, -255], halfWidth: 9.5, bankDeg: 6, hasCurb: true, hasWall: true },
        { pos: [208, 24, -225], halfWidth: 9.0, bankDeg: 3, hasCurb: true, hasWall: true },
        { pos: [115, 24, -225], halfWidth: 8.8, bankDeg: 0, hasCurb: true, hasWall: true },
        // S-Chicane West
        { pos: [40, 24.5, -238], halfWidth: 8.8, bankDeg: 4, hasCurb: true, hasWall: true },
        { pos: [-50, 26, -295], halfWidth: 8.8, bankDeg: -5, hasCurb: true, hasWall: true },
        { pos: [-135, 28, -365], halfWidth: 8.8, bankDeg: 5, hasCurb: true, hasWall: true },
        { pos: [-180, 30, -445], halfWidth: 9.0, bankDeg: 0, hasCurb: false, hasWall: true },
        // Boost #2 + Jump Takeoff Ramp (continuous guardrails all the way to lip)
        { pos: [-180, 30, -535], halfWidth: 9.5, bankDeg: 0, hasCurb: false, hasWall: true },
        { pos: [-180, 31.5, -585], halfWidth: 10.0, bankDeg: 0, hasCurb: false, hasWall: true },
        { pos: [-180, 36.5, -625], halfWidth: 10.5, bankDeg: 0, hasCurb: false, hasWall: true },
        { pos: [-180, 44.0, -660], halfWidth: 11.0, bankDeg: 0, hasCurb: false, hasWall: true },
      ],
      boostRanges: [
        [0.068, 0.115], // Start straight Boost Pad #1
        [0.872, 0.925], // Jump approach Boost Pad #2 (dead-straight on x=-180)
      ],
      checkpointTs: [
        { t: 0.015, index: 0, isStart: true },
        { t: 0.275, index: 1 }, // Exiting sweeping right before hairpin
        { t: 0.855, index: 2 }, // Dead-straight on x=-180 boost approach before jump
      ],
    };

    // Section 1: Wide Catch Landing Ramp (CP3) -> 180° Banked Bowl -> Fast Descent (CP4) -> Final Sweeper + Boost #4 -> Finish
    const section1: SectionConfig = {
      nodes: [
        { pos: [-180, 40.0, -715], halfWidth: 15.0, bankDeg: 0, hasCurb: false, hasWall: true },
        { pos: [-180, 31.0, -775], halfWidth: 15.0, bankDeg: 0, hasCurb: false, hasWall: true },
        { pos: [-180, 22.0, -835], halfWidth: 14.5, bankDeg: 0, hasCurb: false, hasWall: true },
        { pos: [-180, 15.0, -895], halfWidth: 13.0, bankDeg: 0, hasCurb: false, hasWall: true },
        { pos: [-180, 12.0, -965], halfWidth: 10.5, bankDeg: -8, hasCurb: true, hasWall: true },
        // Giant 180° Banked Right Bowl (-28 deg inward bank)
        { pos: [-150, 14.5, -1080], halfWidth: 11.0, bankDeg: -24, hasCurb: true, hasWall: true },
        { pos: [-75, 19.0, -1180], halfWidth: 11.5, bankDeg: -28, hasCurb: true, hasWall: true },
        { pos: [35, 19.0, -1190], halfWidth: 11.5, bankDeg: -28, hasCurb: true, hasWall: true },
        { pos: [125, 16.0, -1130], halfWidth: 11.0, bankDeg: -22, hasCurb: true, hasWall: true },
        { pos: [165, 15.0, -1025], halfWidth: 10.0, bankDeg: -8, hasCurb: true, hasWall: true },
        // Fast East Corridor + Boost #3
        { pos: [185, 16.0, -900], halfWidth: 9.2, bankDeg: 0, hasCurb: false, hasWall: true },
        { pos: [265, 17.5, -750], halfWidth: 9.2, bankDeg: -4, hasCurb: true, hasWall: true },
        { pos: [355, 19.0, -570], halfWidth: 9.2, bankDeg: -4, hasCurb: true, hasWall: true },
        { pos: [375, 20.0, -370], halfWidth: 9.2, bankDeg: 0, hasCurb: false, hasWall: true },
        { pos: [365, 20.5, -180], halfWidth: 9.4, bankDeg: -10, hasCurb: true, hasWall: true },
        // Final Sweeper + Boost #4 -> Finish Arch
        { pos: [305, 21, -72], halfWidth: 9.5, bankDeg: -12, hasCurb: true, hasWall: true },
        { pos: [215, 20, -35], halfWidth: 9.0, bankDeg: 0, hasCurb: false, hasWall: true },
        { pos: [125, 20, -35], halfWidth: 9.0, bankDeg: 0, hasCurb: false, hasWall: true },
        { pos: [55, 20, -35], halfWidth: 9.0, bankDeg: 0, hasCurb: false, hasWall: true },
      ],
      boostRanges: [
        [0.54, 0.595], // East corridor Boost Pad #3
        [0.83, 0.88],  // Final sprint Boost Pad #4
      ],
      checkpointTs: [
        { t: 0.19, index: 3 },               // Bottom of catch landing ramp entering banked bowl
        { t: 0.65, index: 4 },               // Fast east corridor after Boost #3
        { t: 0.93, index: 5, isFinish: true }, // Finish Arch
      ],
    };

    return [section0, section1];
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
