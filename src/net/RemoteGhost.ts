import * as THREE from 'three';
import { CarMesh } from '../scene/CarMesh';
import {
  NetPlayerState,
  RoomPlayerInfo,
  STATE_FLAG_BOOSTING,
  STATE_FLAG_BRAKING,
  STATE_FLAG_DRIFTING,
} from '../types';

interface Snapshot {
  state: NetPlayerState;
  arrivalMs: number;
}

export class RemoteGhost {
  public readonly id: string;
  public readonly carMesh: CarMesh;
  private readonly nameplateEl: HTMLDivElement;
  private readonly nameEl: HTMLSpanElement;
  private readonly deltaEl: HTMLSpanElement;

  private readonly buffer: Snapshot[] = [];
  private readonly interpDelayMs = 45;
  private readonly pos = new THREE.Vector3();
  private readonly quat = new THREE.Quaternion();
  private readonly vel = new THREE.Vector3();
  private steer = 0;
  private flags = 0;
  public lastProgress = 0;
  public lastCpIndex = 0;
  public lastRaceTimeMs = 0;

  constructor(info: RoomPlayerInfo, scene: THREE.Scene, nameplateRoot: HTMLElement) {
    this.id = info.id;
    this.carMesh = new CarMesh({ color: info.color, isGhost: true });
    this.carMesh.group.visible = false;
    scene.add(this.carMesh.group);

    this.nameplateEl = document.createElement('div');
    this.nameplateEl.className = 'ghost-nameplate';
    this.nameplateEl.style.borderColor = info.color;

    this.nameEl = document.createElement('span');
    this.nameEl.className = 'ghost-name';
    this.nameEl.textContent = info.name;
    this.nameEl.style.color = info.color;

    this.deltaEl = document.createElement('span');
    this.deltaEl.className = 'ghost-delta';
    this.deltaEl.textContent = '';

    this.nameplateEl.appendChild(this.nameEl);
    this.nameplateEl.appendChild(this.deltaEl);
    nameplateRoot.appendChild(this.nameplateEl);
  }

  public updateInfo(info: RoomPlayerInfo): void {
    this.nameEl.textContent = info.name;
    this.nameEl.style.color = info.color;
    this.nameplateEl.style.borderColor = info.color;
    this.carMesh.setAccentColor(info.color);
  }

  public getSpectateState(): {
    pos: THREE.Vector3;
    quat: THREE.Quaternion;
    vel: THREE.Vector3;
    speedKmh: number;
    isBoosting: boolean;
    hasData: boolean;
  } {
    return {
      pos: this.pos,
      quat: this.quat,
      vel: this.vel,
      speedKmh: this.vel.length() * 3.6,
      isBoosting: Boolean(this.flags & STATE_FLAG_BOOSTING),
      hasData: this.buffer.length > 0,
    };
  }

  public pushState(state: NetPlayerState): void {
    const now = performance.now();
    this.buffer.push({ state, arrivalMs: now });
    if (this.buffer.length > 16) {
      this.buffer.shift();
    }
    this.lastProgress = state.progress;
    this.lastCpIndex = state.cpIndex;
    this.lastRaceTimeMs = state.raceTimeMs;
    this.carMesh.group.visible = true;
  }

  public update(
    dt: number,
    camera: THREE.PerspectiveCamera,
    localProgress: number,
    localSpeedMs: number,
    localTimeMs: number,
    trackTotalLength: number,
    hideNameplate = false,
    isEndless = false
  ): void {
    if (this.buffer.length === 0) {
      this.nameplateEl.style.display = 'none';
      return;
    }

    const renderTime = performance.now() - this.interpDelayMs;
    const buf = this.buffer;

    // Drop old snapshots prior to the bracket before renderTime
    while (buf.length >= 2 && buf[1].arrivalMs <= renderTime) {
      buf.shift();
    }

    if (buf.length >= 2 && buf[0].arrivalMs <= renderTime && renderTime <= buf[1].arrivalMs) {
      // Velocity-assisted Cubic Hermite interpolation between buf[0] and buf[1]
      const a = buf[0];
      const b = buf[1];
      const spanMs = Math.max(1, b.arrivalMs - a.arrivalMs);
      const spanSec = spanMs / 1000;
      const u = THREE.MathUtils.clamp((renderTime - a.arrivalMs) / spanMs, 0, 1);

      const u2 = u * u;
      const u3 = u2 * u;
      const h00 = 2 * u3 - 3 * u2 + 1;
      const h10 = u3 - 2 * u2 + u;
      const h01 = -2 * u3 + 3 * u2;
      const h11 = u3 - u2;

      const s0 = a.state;
      const s1 = b.state;

      this.pos.set(
        h00 * s0.px + h10 * spanSec * s0.vx + h01 * s1.px + h11 * spanSec * s1.vx,
        h00 * s0.py + h10 * spanSec * s0.vy + h01 * s1.py + h11 * spanSec * s1.vy,
        h00 * s0.pz + h10 * spanSec * s0.vz + h01 * s1.pz + h11 * spanSec * s1.vz
      );

      const q0 = new THREE.Quaternion(s0.qx, s0.qy, s0.qz, s0.qw);
      const q1 = new THREE.Quaternion(s1.qx, s1.qy, s1.qz, s1.qw);
      this.quat.slerpQuaternions(q0, q1, u);

      this.vel.set(
        THREE.MathUtils.lerp(s0.vx, s1.vx, u),
        THREE.MathUtils.lerp(s0.vy, s1.vy, u),
        THREE.MathUtils.lerp(s0.vz, s1.vz, u)
      );
      this.steer = THREE.MathUtils.lerp(s0.steer, s1.steer, u);
      this.flags = u < 0.5 ? s0.flags : s1.flags;
    } else {
      // Bounded extrapolation up to 120ms using latest velocity vector
      const latest = buf[buf.length - 1];
      const s = latest.state;
      const extraSec = THREE.MathUtils.clamp((renderTime - latest.arrivalMs) / 1000, 0, 0.12);
      this.pos.set(
        s.px + s.vx * extraSec,
        s.py + s.vy * extraSec,
        s.pz + s.vz * extraSec
      );
      this.quat.set(s.qx, s.qy, s.qz, s.qw);
      this.vel.set(s.vx, s.vy, s.vz);
      this.steer = s.steer;
      this.flags = s.flags;
    }

    this.carMesh.group.position.copy(this.pos);
    this.carMesh.group.quaternion.copy(this.quat);

    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(this.quat);
    const fwdSpeed = this.vel.dot(fwd);
    this.carMesh.updateVisuals(
      dt,
      fwdSpeed,
      this.steer,
      [0.25, 0.25, 0.25, 0.25],
      Boolean(this.flags & STATE_FLAG_BRAKING),
      Boolean(this.flags & STATE_FLAG_BOOSTING)
    );

    // Project nameplate to screen space (hidden if currently spectating this ghost)
    if (hideNameplate) {
      this.nameplateEl.style.display = 'none';
      return;
    }
    const anchor = this.pos.clone().add(new THREE.Vector3(0, 1.85, 0));
    anchor.project(camera);
    if (anchor.z > 1 || anchor.z < -1) {
      this.nameplateEl.style.display = 'none';
      return;
    }
    const sx = (anchor.x * 0.5 + 0.5) * window.innerWidth;
    const sy = (-anchor.y * 0.5 + 0.5) * window.innerHeight;
    this.nameplateEl.style.display = 'flex';
    this.nameplateEl.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) translate(-50%, -100%)`;

    if (isEndless) {
      // Endless mode: localProgress and lastProgress are distances in meters.
      // Match standard semantics: green 'ahead' = local player is ahead, red 'behind' = rival is ahead.
      const diffM = Math.round(this.lastProgress - localProgress);
      if (diffM > 0) {
        this.deltaEl.textContent = `+${diffM}m`;
        this.deltaEl.className = 'ghost-delta behind';
      } else if (diffM < 0) {
        this.deltaEl.textContent = `-${Math.abs(diffM)}m`;
        this.deltaEl.className = 'ghost-delta ahead';
      } else {
        this.deltaEl.textContent = '0m';
        this.deltaEl.className = 'ghost-delta ahead';
      }
    } else {
      // Real-time time delta calculation based on track arc-length gap
      const distDiff = (localProgress - this.lastProgress) * trackTotalLength;
      const refSpeed = Math.max(22, (localSpeedMs + this.vel.length()) * 0.5);
      const timeDelta = -distDiff / refSpeed; // negative = local player is ahead, positive = ghost is ahead
      const clamped = THREE.MathUtils.clamp(timeDelta, -99.99, 99.99);
      const sign = clamped >= 0 ? '+' : '';
      this.deltaEl.textContent = `${sign}${clamped.toFixed(2)}s`;
      this.deltaEl.className = `ghost-delta ${clamped <= 0 ? 'ahead' : 'behind'}`;
    }
  }

  public isDrifting(): boolean {
    return Boolean(this.flags & STATE_FLAG_DRIFTING);
  }

  public dispose(scene: THREE.Scene): void {
    scene.remove(this.carMesh.group);
    this.nameplateEl.remove();
  }
}
