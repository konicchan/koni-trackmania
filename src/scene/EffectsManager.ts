import * as THREE from 'three';

interface SmokeParticle {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  age: number;
  life: number;
  active: boolean;
}

class SkidRibbon {
  private readonly maxSegments = 480;
  private readonly positions: Float32Array;
  private readonly geometry: THREE.BufferGeometry;
  public readonly mesh: THREE.Mesh;
  private head = 0;
  private hasPrev = false;
  private readonly prevLeft = new THREE.Vector3();
  private readonly prevRight = new THREE.Vector3();
  private readonly lastAnchor = new THREE.Vector3();

  constructor(scene: THREE.Scene) {
    this.positions = new Float32Array(this.maxSegments * 6 * 3);
    this.geometry = new THREE.BufferGeometry();
    this.geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));

    const mat = new THREE.MeshBasicMaterial({
      color: '#0b0f17',
      transparent: true,
      opacity: 0.62,
      side: THREE.DoubleSide,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });

    this.mesh = new THREE.Mesh(this.geometry, mat);
    this.mesh.frustumCulled = false;
    scene.add(this.mesh);
  }

  public breakStrip(): void {
    this.hasPrev = false;
  }

  public clear(): void {
    this.positions.fill(0);
    this.geometry.attributes.position.needsUpdate = true;
    this.hasPrev = false;
    this.head = 0;
  }

  public addPoint(point: THREE.Vector3, normal: THREE.Vector3, right: THREE.Vector3): void {
    const lifted = point.clone().addScaledVector(normal, 0.035);
    if (this.hasPrev && lifted.distanceToSquared(this.lastAnchor) < 0.22) {
      return;
    }

    const halfW = 0.16;
    const curL = lifted.clone().addScaledVector(right, -halfW);
    const curR = lifted.clone().addScaledVector(right, halfW);

    if (this.hasPrev) {
      const base = this.head * 18;
      // Tri 1
      this.positions[base + 0] = this.prevLeft.x;
      this.positions[base + 1] = this.prevLeft.y;
      this.positions[base + 2] = this.prevLeft.z;
      this.positions[base + 3] = this.prevRight.x;
      this.positions[base + 4] = this.prevRight.y;
      this.positions[base + 5] = this.prevRight.z;
      this.positions[base + 6] = curL.x;
      this.positions[base + 7] = curL.y;
      this.positions[base + 8] = curL.z;
      // Tri 2
      this.positions[base + 9] = this.prevRight.x;
      this.positions[base + 10] = this.prevRight.y;
      this.positions[base + 11] = this.prevRight.z;
      this.positions[base + 12] = curR.x;
      this.positions[base + 13] = curR.y;
      this.positions[base + 14] = curR.z;
      this.positions[base + 15] = curL.x;
      this.positions[base + 16] = curL.y;
      this.positions[base + 17] = curL.z;

      this.head = (this.head + 1) % this.maxSegments;
      this.geometry.attributes.position.needsUpdate = true;
    }

    this.prevLeft.copy(curL);
    this.prevRight.copy(curR);
    this.lastAnchor.copy(lifted);
    this.hasPrev = true;
  }
}

export class EffectsManager {
  private readonly leftSkid: SkidRibbon;
  private readonly rightSkid: SkidRibbon;
  private readonly smokePool: SmokeParticle[] = [];
  private smokeCursor = 0;
  private smokeAccum = 0;

  private readonly boostFlameLeft: THREE.Mesh;
  private readonly boostFlameRight: THREE.Mesh;
  private readonly speedCanvas: HTMLCanvasElement;
  private readonly speedCtx: CanvasRenderingContext2D;
  private readonly speedRays: { angle: number; phase: number; len: number; width: number }[] = [];

  constructor(scene: THREE.Scene, carGroup: THREE.Group, speedCanvas: HTMLCanvasElement) {
    this.leftSkid = new SkidRibbon(scene);
    this.rightSkid = new SkidRibbon(scene);

    // Pooled tire smoke particles
    const smokeGeo = new THREE.SphereGeometry(0.28, 7, 7);
    for (let i = 0; i < 64; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: '#f1f5f9',
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(smokeGeo, mat);
      mesh.visible = false;
      scene.add(mesh);
      this.smokePool.push({
        mesh,
        vel: new THREE.Vector3(),
        age: 0,
        life: 0.55,
        active: false,
      });
    }

    // Twin cyan boost exhaust cones attached to car rear
    const flameGeo = new THREE.ConeGeometry(0.18, 1.35, 10);
    flameGeo.rotateX(Math.PI / 2);
    const flameMat = new THREE.MeshBasicMaterial({
      color: '#00f5ff',
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.boostFlameLeft = new THREE.Mesh(flameGeo, flameMat);
    this.boostFlameLeft.position.set(-0.24, 0.08, 2.38);
    this.boostFlameLeft.visible = false;
    carGroup.add(this.boostFlameLeft);

    this.boostFlameRight = new THREE.Mesh(flameGeo, flameMat);
    this.boostFlameRight.position.set(0.24, 0.08, 2.38);
    this.boostFlameRight.visible = false;
    carGroup.add(this.boostFlameRight);

    // 2D Screen-edge speedlines overlay
    this.speedCanvas = speedCanvas;
    this.speedCtx = speedCanvas.getContext('2d')!;
    for (let i = 0; i < 42; i++) {
      this.speedRays.push({
        angle: (i / 42) * Math.PI * 2 + (Math.random() - 0.5) * 0.08,
        phase: Math.random(),
        len: 0.14 + Math.random() * 0.2,
        width: 1.2 + Math.random() * 1.8,
      });
    }
    this.resize();
  }

  public setTrailColor(hexColor: string): void {
    (this.boostFlameLeft.material as THREE.MeshBasicMaterial).color.set(hexColor);
  }

  public resize(): void {
    this.speedCanvas.width = window.innerWidth;
    this.speedCanvas.height = window.innerHeight;
  }

  public clearSkids(): void {
    this.leftSkid.clear();
    this.rightSkid.clear();
  }

  public breakSkids(): void {
    this.leftSkid.breakStrip();
    this.rightSkid.breakStrip();
  }

  public update(
    dt: number,
    carQuat: THREE.Quaternion,
    speedKmh: number,
    isDrifting: boolean,
    driftIntensity: number,
    isBoosting: boolean,
    hitPositions: (THREE.Vector3 | null)[],
    hitNormals: (THREE.Vector3 | null)[]
  ): void {
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(carQuat).normalize();

    // Rear wheels are index 2 (RL) and 3 (RR)
    if (isDrifting && hitPositions[2] && hitNormals[2]) {
      this.leftSkid.addPoint(hitPositions[2]!, hitNormals[2]!, right);
    } else {
      this.leftSkid.breakStrip();
    }

    if (isDrifting && hitPositions[3] && hitNormals[3]) {
      this.rightSkid.addPoint(hitPositions[3]!, hitNormals[3]!, right);
    } else {
      this.rightSkid.breakStrip();
    }

    // Tire smoke emission
    if (isDrifting) {
      this.smokeAccum += dt * (28 + driftIntensity * 34);
      while (this.smokeAccum >= 1) {
        this.smokeAccum -= 1;
        if (hitPositions[2]) this.spawnSmoke(hitPositions[2]!);
        if (hitPositions[3]) this.spawnSmoke(hitPositions[3]!);
      }
    } else {
      this.smokeAccum = 0;
    }

    for (const p of this.smokePool) {
      if (!p.active) continue;
      p.age += dt;
      if (p.age >= p.life) {
        p.active = false;
        p.mesh.visible = false;
        continue;
      }
      const t = p.age / p.life;
      p.mesh.position.addScaledVector(p.vel, dt);
      const scale = 0.7 + t * 2.4;
      p.mesh.scale.setScalar(scale);
      (p.mesh.material as THREE.MeshBasicMaterial).opacity = (1 - t) * 0.38;
    }

    // Boost exhaust flames
    if (isBoosting) {
      const flicker = 0.85 + Math.random() * 0.45;
      this.boostFlameLeft.visible = true;
      this.boostFlameRight.visible = true;
      this.boostFlameLeft.scale.set(1, 1, flicker);
      this.boostFlameRight.scale.set(1, 1, flicker);
    } else {
      this.boostFlameLeft.visible = false;
      this.boostFlameRight.visible = false;
    }

    // Edge speedlines above 205 km/h or while boosting
    this.drawSpeedLines(dt, speedKmh, isBoosting);
  }

  private spawnSmoke(pos: THREE.Vector3): void {
    const p = this.smokePool[this.smokeCursor];
    this.smokeCursor = (this.smokeCursor + 1) % this.smokePool.length;
    p.active = true;
    p.age = 0;
    p.life = 0.42 + Math.random() * 0.24;
    p.mesh.visible = true;
    p.mesh.position.set(
      pos.x + (Math.random() - 0.5) * 0.35,
      pos.y + 0.18,
      pos.z + (Math.random() - 0.5) * 0.35
    );
    p.vel.set((Math.random() - 0.5) * 1.8, 1.3 + Math.random() * 1.1, (Math.random() - 0.5) * 1.8);
  }

  private drawSpeedLines(dt: number, speedKmh: number, isBoosting: boolean): void {
    const w = this.speedCanvas.width;
    const h = this.speedCanvas.height;
    this.speedCtx.clearRect(0, 0, w, h);

    const intensity = Math.max(
      THREE.MathUtils.clamp((speedKmh - 205) / 130, 0, 1),
      isBoosting ? 0.78 : 0
    );
    if (intensity <= 0.02) return;

    const cx = w * 0.5;
    const cy = h * 0.5;
    const maxR = Math.hypot(cx, cy);

    this.speedCtx.save();
    for (const r of this.speedRays) {
      r.phase = (r.phase + dt * (2.6 + intensity * 3.8)) % 1;
      const outer = maxR * (0.64 + r.phase * 0.42);
      const inner = outer - maxR * r.len * (0.45 + intensity * 0.65);

      const cosA = Math.cos(r.angle);
      const sinA = Math.sin(r.angle);
      this.speedCtx.strokeStyle = isBoosting
        ? `rgba(0, 245, 255, ${0.32 * intensity})`
        : `rgba(255, 255, 255, ${0.26 * intensity})`;
      this.speedCtx.lineWidth = r.width;
      this.speedCtx.beginPath();
      this.speedCtx.moveTo(cx + cosA * inner, cy + sinA * inner);
      this.speedCtx.lineTo(cx + cosA * outer, cy + sinA * outer);
      this.speedCtx.stroke();
    }
    this.speedCtx.restore();
  }
}
