import * as THREE from 'three';
import { StadiumTrack } from '../track/StadiumTrack';
import { SurfaceType, TrackSample } from '../types';

export interface RaycastHit {
  hit: boolean;
  distance: number;
  point: THREE.Vector3;
  normal: THREE.Vector3;
  surfaceType: SurfaceType;
}

interface ColliderTri {
  ax: number;
  ay: number;
  az: number;
  bx: number;
  by: number;
  bz: number;
  cx: number;
  cy: number;
  cz: number;
  nax: number;
  nay: number;
  naz: number;
  nbx: number;
  nby: number;
  nbz: number;
  ncx: number;
  ncy: number;
  ncz: number;
  surfaceType: SurfaceType;
  smoothNormal: boolean;
}

export const MASK_GROUND = 1; // road | curb | boost
export const MASK_WALL = 2;   // wall

export class TrackCollider {
  private readonly cellSize = 12;
  private readonly tris: (ColliderTri | null)[] = [];
  private readonly grid = new Map<number, number[]>();
  private stamp = 1;
  private visited = new Int32Array(256);
  private triChunkId = new Int32Array(256);
  private readonly freeTriIds: number[] = [];
  private readonly chunkMeta = new Map<number, { triIds: number[]; cells: number[] }>();

  // Scratch vectors to keep queries allocation-free
  private readonly e1 = new THREE.Vector3();
  private readonly e2 = new THREE.Vector3();
  private readonly h = new THREE.Vector3();
  private readonly s = new THREE.Vector3();
  private readonly q = new THREE.Vector3();
  private readonly tmpA = new THREE.Vector3();
  private readonly tmpB = new THREE.Vector3();
  private readonly tmpC = new THREE.Vector3();
  private readonly tmpClosest = new THREE.Vector3();
  private readonly tmpDiff = new THREE.Vector3();
  private readonly tmpNorm = new THREE.Vector3();
  private readonly sweepStart = new THREE.Vector3();
  private readonly sweepDir = new THREE.Vector3();

  constructor(track?: StadiumTrack) {
    this.triChunkId.fill(-1);
    if (track) {
      this.addChunk(0, track.samples, track.sectionSampleRanges);
    }
  }

  private ensureCapacity(requiredLength: number): void {
    if (requiredLength <= this.visited.length) return;
    let nextCap = this.visited.length;
    while (nextCap < requiredLength) {
      nextCap *= 2;
    }
    const nextVisited = new Int32Array(nextCap);
    nextVisited.set(this.visited);
    this.visited = nextVisited;

    const nextChunkId = new Int32Array(nextCap);
    nextChunkId.fill(-1);
    nextChunkId.set(this.triChunkId);
    this.triChunkId = nextChunkId;
  }

  public addChunk(
    chunkId: number,
    samples: TrackSample[],
    sectionSampleRanges: [number, number][]
  ): void {
    if (this.chunkMeta.has(chunkId)) {
      this.removeChunk(chunkId);
    }

    const triIds: number[] = [];
    const touchedCells = new Set<number>();

    for (const [startIdx, endIdx] of sectionSampleRanges) {
      for (let i = startIdx; i < endIdx; i++) {
        const a = samples[i];
        const b = samples[i + 1];

        const surface: SurfaceType = a.isBoost && b.isBoost ? 'boost' : 'road';

        // Main road deck quad
        this.addRibbonQuad(
          a,
          b,
          -a.halfWidth,
          a.halfWidth,
          -b.halfWidth,
          b.halfWidth,
          0,
          0,
          0,
          0,
          surface,
          true,
          chunkId,
          triIds,
          touchedCells
        );

        // Curbs (driveable beveled shoulders)
        if (a.hasCurb || b.hasCurb) {
          this.addRibbonQuad(
            a,
            b,
            -a.halfWidth - 0.95,
            -a.halfWidth,
            -b.halfWidth - 0.95,
            -b.halfWidth,
            0.08,
            0.0,
            0.08,
            0.0,
            'curb',
            true,
            chunkId,
            triIds,
            touchedCells
          );
          this.addRibbonQuad(
            a,
            b,
            a.halfWidth,
            a.halfWidth + 0.95,
            b.halfWidth,
            b.halfWidth + 0.95,
            0.0,
            0.08,
            0.0,
            0.08,
            'curb',
            true,
            chunkId,
            triIds,
            touchedCells
          );
        }

        // Tall vertical guardrail walls extending below deck lip (-0.6m) to +3.4m
        // Store explicit inward normal (+right for left wall, -right for right wall)
        // so wall pushout stays parallel to banked road decks!
        if (a.hasWall && b.hasWall) {
          const leftInA = a.right.clone();
          const leftInB = b.right.clone();
          this.addWallQuad(
            a,
            b,
            -a.halfWidth - 0.92,
            -b.halfWidth - 0.92,
            -0.6,
            3.4,
            leftInA,
            leftInB,
            chunkId,
            triIds,
            touchedCells
          );

          const rightInA = a.right.clone().negate();
          const rightInB = b.right.clone().negate();
          this.addWallQuad(
            a,
            b,
            a.halfWidth + 0.92,
            b.halfWidth + 0.92,
            -0.6,
            3.4,
            rightInA,
            rightInB,
            chunkId,
            triIds,
            touchedCells
          );
        }
      }
    }

    this.chunkMeta.set(chunkId, { triIds, cells: Array.from(touchedCells) });
  }

  public removeChunk(chunkId: number): void {
    const meta = this.chunkMeta.get(chunkId);
    if (!meta) return;

    for (let c = 0; c < meta.cells.length; c++) {
      const cellKey = meta.cells[c];
      const bucket = this.grid.get(cellKey);
      if (!bucket) continue;

      let write = 0;
      for (let i = 0; i < bucket.length; i++) {
        const idx = bucket[i];
        if (this.triChunkId[idx] !== chunkId) {
          bucket[write++] = idx;
        }
      }
      if (write === 0) {
        this.grid.delete(cellKey);
      } else {
        bucket.length = write;
      }
    }

    for (let i = 0; i < meta.triIds.length; i++) {
      const triIdx = meta.triIds[i];
      this.tris[triIdx] = null;
      this.triChunkId[triIdx] = -1;
      this.freeTriIds.push(triIdx);
    }

    this.chunkMeta.delete(chunkId);
  }

  public clear(): void {
    this.tris.length = 0;
    this.grid.clear();
    this.freeTriIds.length = 0;
    this.chunkMeta.clear();
    this.triChunkId.fill(-1);
    this.visited.fill(0);
    this.stamp = 1;
  }

  private hashCell(cx: number, cz: number): number {
    return (cx + 33554432) * 67108864 + (cz + 33554432);
  }

  private addWallQuad(
    a: TrackSample,
    b: TrackSample,
    aOff: number,
    bOff: number,
    hLow: number,
    hHigh: number,
    inwardA: THREE.Vector3,
    inwardB: THREE.Vector3,
    chunkId: number,
    triIds: number[],
    touchedCells: Set<number>
  ): void {
    const aBot = a.pos.clone().addScaledVector(a.right, aOff).addScaledVector(a.up, hLow);
    const aTop = a.pos.clone().addScaledVector(a.right, aOff).addScaledVector(a.up, hHigh);
    const bBot = b.pos.clone().addScaledVector(b.right, bOff).addScaledVector(b.up, hLow);
    const bTop = b.pos.clone().addScaledVector(b.right, bOff).addScaledVector(b.up, hHigh);

    this.addTri(aBot, aTop, bBot, inwardA, inwardA, inwardB, 'wall', true, chunkId, triIds, touchedCells);
    this.addTri(aTop, bTop, bBot, inwardA, inwardB, inwardB, 'wall', true, chunkId, triIds, touchedCells);
  }

  private addRibbonQuad(
    a: TrackSample,
    b: TrackSample,
    aOffL: number,
    aOffR: number,
    bOffL: number,
    bOffR: number,
    aHL: number,
    aHR: number,
    bHL: number,
    bHR: number,
    surfaceType: SurfaceType,
    smoothNormal: boolean,
    chunkId: number,
    triIds: number[],
    touchedCells: Set<number>
  ): void {
    const aL = a.pos.clone().addScaledVector(a.right, aOffL).addScaledVector(a.up, aHL);
    const aR = a.pos.clone().addScaledVector(a.right, aOffR).addScaledVector(a.up, aHR);
    const bL = b.pos.clone().addScaledVector(b.right, bOffL).addScaledVector(b.up, bHL);
    const bR = b.pos.clone().addScaledVector(b.right, bOffR).addScaledVector(b.up, bHR);

    this.addTri(aL, aR, bL, a.up, a.up, b.up, surfaceType, smoothNormal, chunkId, triIds, touchedCells);
    this.addTri(aR, bR, bL, a.up, b.up, b.up, surfaceType, smoothNormal, chunkId, triIds, touchedCells);
  }

  private addTri(
    a: THREE.Vector3,
    b: THREE.Vector3,
    c: THREE.Vector3,
    na: THREE.Vector3,
    nb: THREE.Vector3,
    nc: THREE.Vector3,
    surfaceType: SurfaceType,
    smoothNormal: boolean,
    chunkId: number,
    triIds: number[],
    touchedCells: Set<number>
  ): void {
    const ab = new THREE.Vector3().subVectors(b, a);
    const ac = new THREE.Vector3().subVectors(c, a);
    const faceN = new THREE.Vector3().crossVectors(ab, ac);

    let bx = b.x, by = b.y, bz = b.z;
    let cx = c.x, cy = c.y, cz = c.z;
    let nbx = nb.x, nby = nb.y, nbz = nb.z;
    let ncx = nc.x, ncy = nc.y, ncz = nc.z;

    if (smoothNormal && faceN.dot(na) < 0) {
      bx = c.x; by = c.y; bz = c.z;
      cx = b.x; cy = b.y; cz = b.z;
      nbx = nc.x; nby = nc.y; nbz = nc.z;
      ncx = nb.x; ncy = nb.y; ncz = nb.z;
    }

    const tri: ColliderTri = {
      ax: a.x, ay: a.y, az: a.z,
      bx, by, bz,
      cx, cy, cz,
      nax: na.x, nay: na.y, naz: na.z,
      nbx, nby, nbz,
      ncx, ncy, ncz,
      surfaceType,
      smoothNormal,
    };

    let triIdx: number;
    if (this.freeTriIds.length > 0) {
      triIdx = this.freeTriIds.pop()!;
      this.tris[triIdx] = tri;
    } else {
      triIdx = this.tris.length;
      this.tris.push(tri);
    }

    this.ensureCapacity(triIdx + 1);
    this.triChunkId[triIdx] = chunkId;
    this.visited[triIdx] = 0;
    triIds.push(triIdx);

    const minX = Math.floor(Math.min(a.x, bx, cx) / this.cellSize);
    const maxX = Math.floor(Math.max(a.x, bx, cx) / this.cellSize);
    const minZ = Math.floor(Math.min(a.z, bz, cz) / this.cellSize);
    const maxZ = Math.floor(Math.max(a.z, bz, cz) / this.cellSize);

    for (let gx = minX; gx <= maxX; gx++) {
      for (let gz = minZ; gz <= maxZ; gz++) {
        const key = this.hashCell(gx, gz);
        let bucket = this.grid.get(key);
        if (!bucket) {
          bucket = [];
          this.grid.set(key, bucket);
        }
        bucket.push(triIdx);
        touchedCells.add(key);
      }
    }
  }

  public raycast(
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    maxDist: number,
    mask: number,
    out: RaycastHit,
    minDist = 0
  ): boolean {
    out.hit = false;
    out.distance = maxDist;

    const startX = origin.x + dir.x * Math.min(0, minDist);
    const startZ = origin.z + dir.z * Math.min(0, minDist);
    const endX = origin.x + dir.x * maxDist;
    const endZ = origin.z + dir.z * maxDist;
    const minX = Math.floor((Math.min(startX, endX) - 1.5) / this.cellSize);
    const maxX = Math.floor((Math.max(startX, endX) + 1.5) / this.cellSize);
    const minZ = Math.floor((Math.min(startZ, endZ) - 1.5) / this.cellSize);
    const maxZ = Math.floor((Math.max(startZ, endZ) + 1.5) / this.cellSize);

    if (this.stamp >= 0x7fffffff) {
      this.visited.fill(0);
      this.stamp = 0;
    }
    const curStamp = ++this.stamp;
    let bestT = maxDist;
    let bestTri: ColliderTri | null = null;
    let bestU = 0;
    let bestV = 0;

    for (let gx = minX; gx <= maxX; gx++) {
      for (let gz = minZ; gz <= maxZ; gz++) {
        const bucket = this.grid.get(this.hashCell(gx, gz));
        if (!bucket) continue;

        for (let k = 0; k < bucket.length; k++) {
          const triIdx = bucket[k];
          if (this.visited[triIdx] === curStamp) continue;
          this.visited[triIdx] = curStamp;

          const tri = this.tris[triIdx];
          if (!tri) continue;
          const isWall = tri.surfaceType === 'wall';
          if (isWall && !(mask & MASK_WALL)) continue;
          if (!isWall && !(mask & MASK_GROUND)) continue;

          this.e1.set(tri.bx - tri.ax, tri.by - tri.ay, tri.bz - tri.az);
          this.e2.set(tri.cx - tri.ax, tri.cy - tri.ay, tri.cz - tri.az);
          this.h.crossVectors(dir, this.e2);
          const a = this.e1.dot(this.h);
          if (Math.abs(a) < 1e-7) continue;

          const f = 1 / a;
          this.s.set(origin.x - tri.ax, origin.y - tri.ay, origin.z - tri.az);
          const u = f * this.s.dot(this.h);
          if (u < -1e-4 || u > 1.0001) continue;

          this.q.crossVectors(this.s, this.e1);
          const v = f * dir.dot(this.q);
          if (v < -1e-4 || u + v > 1.0001) continue;

          const t = f * this.e2.dot(this.q);
          if (t >= minDist && t < bestT) {
            // For ground rays, ensure we are casting roughly against the top surface
            if (!isWall) {
              const w = 1 - u - v;
              const nx = w * tri.nax + u * tri.nbx + v * tri.ncx;
              const ny = w * tri.nay + u * tri.nby + v * tri.ncy;
              const nz = w * tri.naz + u * tri.nbz + v * tri.ncz;
              if (dir.x * nx + dir.y * ny + dir.z * nz > 0.25) {
                continue;
              }
            }
            bestT = t;
            bestTri = tri;
            bestU = u;
            bestV = v;
          }
        }
      }
    }

    if (!bestTri) return false;

    out.hit = true;
    out.distance = bestT;
    out.point.set(
      origin.x + dir.x * bestT,
      origin.y + dir.y * bestT,
      origin.z + dir.z * bestT
    );
    out.surfaceType = bestTri.surfaceType;

    if (bestTri.smoothNormal) {
      const w = 1 - bestU - bestV;
      out.normal
        .set(
          w * bestTri.nax + bestU * bestTri.nbx + bestV * bestTri.ncx,
          w * bestTri.nay + bestU * bestTri.nby + bestV * bestTri.ncy,
          w * bestTri.naz + bestU * bestTri.nbz + bestV * bestTri.ncz
        )
        .normalize();
    } else {
      this.e1.set(bestTri.bx - bestTri.ax, bestTri.by - bestTri.ay, bestTri.bz - bestTri.az);
      this.e2.set(bestTri.cx - bestTri.ax, bestTri.cy - bestTri.ay, bestTri.cz - bestTri.az);
      out.normal.crossVectors(this.e1, this.e2).normalize();
      if (out.normal.dot(dir) > 0) out.normal.negate();
    }

    return true;
  }

  /**
   * Sweeps a continuous displacement segment (prevPos -> nextPos) against road surfaces
   * to guarantee zero tunneling at arbitrarily high falling or horizontal impact speeds.
   */
  public sweepSegment(
    from: THREE.Vector3,
    to: THREE.Vector3,
    mask: number,
    out: RaycastHit
  ): boolean {
    this.sweepDir.subVectors(to, from);
    const len = this.sweepDir.length();
    if (len < 1e-6) {
      out.hit = false;
      return false;
    }
    this.sweepDir.divideScalar(len);

    // Back-off slightly behind `from` so grazing contacts at step start are also caught
    const backoff = 0.22;
    this.sweepStart.copy(from).addScaledVector(this.sweepDir, -backoff);
    const hit = this.raycast(this.sweepStart, this.sweepDir, len + backoff + 0.12, mask, out, 0);
    if (!hit) return false;

    // Only accept hits moving INTO the top surface of the road
    if (this.sweepDir.dot(out.normal) >= -0.02) {
      out.hit = false;
      return false;
    }
    return true;
  }

  /**
   * Computes closest point on triangle (a, b, c) and its barycentric weights (w, u, v).
   * Based on Christer Ericson's Real-Time Collision Detection Voronoi-region test.
   */
  private closestPointOnTri(
    p: THREE.Vector3,
    a: THREE.Vector3,
    b: THREE.Vector3,
    c: THREE.Vector3,
    outPt: THREE.Vector3
  ): [number, number, number] {
    const abx = b.x - a.x, aby = b.y - a.y, abz = b.z - a.z;
    const acx = c.x - a.x, acy = c.y - a.y, acz = c.z - a.z;
    const apx = p.x - a.x, apy = p.y - a.y, apz = p.z - a.z;

    const d1 = abx * apx + aby * apy + abz * apz;
    const d2 = acx * apx + acy * apy + acz * apz;
    if (d1 <= 0 && d2 <= 0) {
      outPt.copy(a);
      return [1, 0, 0];
    }

    const bpx = p.x - b.x, bpy = p.y - b.y, bpz = p.z - b.z;
    const d3 = abx * bpx + aby * bpy + abz * bpz;
    const d4 = acx * bpx + acy * bpy + acz * bpz;
    if (d3 >= 0 && d4 <= d3) {
      outPt.copy(b);
      return [0, 1, 0];
    }

    const vc = d1 * d4 - d3 * d2;
    if (vc <= 0 && d1 >= 0 && d3 <= 0) {
      const v = d1 / (d1 - d3);
      outPt.set(a.x + v * abx, a.y + v * aby, a.z + v * abz);
      return [1 - v, v, 0];
    }

    const cpx = p.x - c.x, cpy = p.y - c.y, cpz = p.z - c.z;
    const d5 = abx * cpx + aby * cpy + abz * cpz;
    const d6 = acx * cpx + acy * cpy + acz * cpz;
    if (d6 >= 0 && d5 <= d6) {
      outPt.copy(c);
      return [0, 0, 1];
    }

    const vb = d5 * d2 - d1 * d6;
    if (vb <= 0 && d2 >= 0 && d6 <= 0) {
      const w = d2 / (d2 - d6);
      outPt.set(a.x + w * acx, a.y + w * acy, a.z + w * acz);
      return [1 - w, 0, w];
    }

    const va = d3 * d6 - d5 * d4;
    if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
      const w = (d4 - d3) / (d4 - d3 + (d5 - d6));
      outPt.set(b.x + w * (c.x - b.x), b.y + w * (c.y - b.y), b.z + w * (c.z - b.z));
      return [0, 1 - w, w];
    }

    const denom = 1 / (va + vb + vc);
    const v = vb * denom;
    const w = vc * denom;
    outPt.set(
      a.x + abx * v + acx * w,
      a.y + aby * v + acy * w,
      a.z + abz * v + acz * w
    );
    return [1 - v - w, v, w];
  }

  /**
   * Computes signed distance from a chassis bottom probe point to nearby road/curb/boost triangles.
   * Tilt-independent: catches any chassis corner penetrating below a banked or flat road surface
   * and returns the required pushout depth (> 0) along `outNormal`.
   */
  public resolveChassisGroundPenetration(
    point: THREE.Vector3,
    minClearance: number,
    outNormal: THREE.Vector3
  ): number {
    const cx = Math.floor(point.x / this.cellSize);
    const cz = Math.floor(point.z / this.cellSize);
    if (this.stamp >= 0x7fffffff) {
      this.visited.fill(0);
      this.stamp = 0;
    }
    const curStamp = ++this.stamp;

    let bestDepth = 0;
    let bestSignedDist = -Infinity;

    for (let gx = cx - 1; gx <= cx + 1; gx++) {
      for (let gz = cz - 1; gz <= cz + 1; gz++) {
        const bucket = this.grid.get(this.hashCell(gx, gz));
        if (!bucket) continue;

        for (let k = 0; k < bucket.length; k++) {
          const triIdx = bucket[k];
          if (this.visited[triIdx] === curStamp) continue;
          this.visited[triIdx] = curStamp;

          const tri = this.tris[triIdx];
          if (!tri) continue;
          if (tri.surfaceType === 'wall') continue;

          this.tmpA.set(tri.ax, tri.ay, tri.az);
          this.tmpB.set(tri.bx, tri.by, tri.bz);
          this.tmpC.set(tri.cx, tri.cy, tri.cz);

          const [bw, bu, bv] = this.closestPointOnTri(point, this.tmpA, this.tmpB, this.tmpC, this.tmpClosest);
          this.tmpDiff.subVectors(point, this.tmpClosest);

          // Quick 3D proximity reject (prevents pulling toward distant decks)
          const distSq = this.tmpDiff.lengthSq();
          if (distSq > 6.25) continue;

          this.tmpNorm
            .set(
              bw * tri.nax + bu * tri.nbx + bv * tri.ncx,
              bw * tri.nay + bu * tri.nby + bv * tri.ncy,
              bw * tri.naz + bu * tri.nbz + bv * tri.ncz
            )
            .normalize();

          const signedDist = this.tmpDiff.dot(this.tmpNorm);
          // Only resolve points actually near/under the deck (within -2.2m to +minClearance)
          if (signedDist >= minClearance || signedDist < -2.2) continue;

          // Ensure point lies directly over/under the triangle footprint (not off to the side in mid-air)
          const tangSq = Math.max(0, distSq - signedDist * signedDist);
          if (tangSq > 0.28) continue;

          const depth = minClearance - signedDist;
          // Prefer the closest surface beneath/above the probe
          if (depth > bestDepth && signedDist > bestSignedDist - 0.5) {
            bestDepth = depth;
            bestSignedDist = signedDist;
            outNormal.copy(this.tmpNorm);
          }
        }
      }
    }

    return bestDepth;
  }

  /**
   * Resolves horizontal/banked chassis contacts against stadium guardrails with smooth wall-sliding.
   * Uses the true inward wall normal (parallel to banked decks) so banked turns never push cars downward.
   * When `wallGlide` is true (Endless Survival mode ONLY), shallow scrapes (< 38°) project velocity
   * smoothly along the rail tangent retaining 88%~93% speed and output the glide tangent for gentle yaw alignment.
   */
  public resolveWallCollision(
    pos: THREE.Vector3,
    vel: THREE.Vector3,
    angVel: THREE.Vector3,
    right: THREE.Vector3,
    forward: THREE.Vector3,
    up: THREE.Vector3,
    wallGlide = false,
    outGlideTangent?: THREE.Vector3
  ): boolean {
    const hit: RaycastHit = {
      hit: false,
      distance: 0,
      point: new THREE.Vector3(),
      normal: new THREE.Vector3(),
      surfaceType: 'wall',
    };

    const probeOrigin = new THREE.Vector3();
    const probeDir = new THREE.Vector3();
    let collided = false;
    let glided = false;

    // 6 lateral probes + 2 forward-diagonal nose probes originating inside chassis
    const probes: [number, number, number, number][] = [
      [1, 0, 0, 1.14],          // mid right
      [-1, 0, 0, 1.14],         // mid left
      [1, 0, 1.25, 1.12],       // front right lateral
      [-1, 0, 1.25, 1.12],      // front left lateral
      [1, 0, -1.25, 1.12],      // rear right lateral
      [-1, 0, -1.25, 1.12],     // rear left lateral
      [0.52, 0.85, 0.0, 2.05],  // nose right diagonal from COM
      [-0.52, 0.85, 0.0, 2.05], // nose left diagonal from COM
    ];

    for (const [rx, fDir, fOffset, maxLen] of probes) {
      probeOrigin.copy(pos).addScaledVector(up, 0.35).addScaledVector(forward, fOffset);
      probeDir
        .set(0, 0, 0)
        .addScaledVector(right, rx)
        .addScaledVector(forward, fDir)
        .normalize();

      if (this.raycast(probeOrigin, probeDir, maxLen, MASK_WALL, hit, -0.35)) {
        const penetration = maxLen - hit.distance;
        if (penetration > 0) {
          collided = true;
          // Use true inward normal stored on the banked guardrail (never flatten y = 0!)
          const push = hit.normal;
          if (push.lengthSq() > 1e-6) {
            pos.addScaledVector(push, penetration);
            const vIntoWall = vel.dot(push);

            if (wallGlide) {
              const vHorizLen = Math.hypot(vel.x, vel.z);
              const nHorizLen = Math.hypot(push.x, push.z);
              let impactAngleDeg = 90;
              if (vHorizLen > 4.0 && nHorizLen > 1e-4) {
                const nHx = push.x / nHorizLen;
                const nHz = push.z / nHorizLen;
                const dotH = vel.x * nHx + vel.z * nHz;
                if (dotH < 0) {
                  const sinAngle = Math.min(1, Math.abs(dotH) / vHorizLen);
                  impactAngleDeg = THREE.MathUtils.radToDeg(Math.asin(sinAngle));
                } else {
                  impactAngleDeg = 0;
                }
              }

              if (vHorizLen > 4.0 && impactAngleDeg < 38) {
                // Shallow wall scrape (< 38°): smooth tangent projection preserving 88%~93% speed
                const origY = vel.y;
                if (vIntoWall < 0) {
                  vel.addScaledVector(push, -vIntoWall);
                }
                const tangHorizLen = Math.hypot(vel.x, vel.z);
                if (tangHorizLen > 1e-3) {
                  if (vIntoWall < -0.25) {
                    const retention = THREE.MathUtils.lerp(0.93, 0.88, impactAngleDeg / 38);
                    const targetHorizSpeed = vHorizLen * retention;
                    const scale = targetHorizSpeed / tangHorizLen;
                    vel.x *= scale;
                    vel.z *= scale;
                    vel.y = origY * 0.96;
                    // Gentle anti-clip push-off without harsh bounce
                    vel.addScaledVector(push, 0.35);
                  } else {
                    vel.multiplyScalar(0.999);
                  }
                  if (outGlideTangent) {
                    const invL = 1 / Math.hypot(vel.x, vel.z);
                    outGlideTangent.set(vel.x * invL, 0, vel.z * invL);
                    glided = true;
                  }
                }
                angVel.multiplyScalar(0.78);
                continue;
              }
            }

            // Standard wall collision response (all 5 regular tracks, and >= 38° impacts in Endless)
            if (vIntoWall < 0) {
              vel.addScaledVector(push, -vIntoWall * 1.04);
              vel.multiplyScalar(0.996);
            }
            angVel.multiplyScalar(0.84);
          }
        }
      }
    }

    if (outGlideTangent && !glided) {
      outGlideTangent.set(0, 0, 0);
    }

    return collided;
  }
}
