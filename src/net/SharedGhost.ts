import * as THREE from 'three';
import { CarMesh } from '../scene/CarMesh';
import { formatTimeMs } from '../ui/HudManager';
import { SharedGhostPayload } from './GhostShareCodec';

const FLOATS_PER_FRAME = 7;

export interface SharedGhostInfo {
  name: string;
  color: string;
  totalTimeMs: number;
  visible: boolean;
}

/**
 * Independent ghost rival loaded from a `#ghost=...` share link.
 * Never overwrites or touches the local player's PB or golden PB Ghost.
 */
export class SharedGhostPlayer {
  public readonly carMesh: CarMesh;
  private readonly nameplateEl: HTMLDivElement;
  private readonly labelEl: HTMLSpanElement;

  private payload: SharedGhostPayload | null = null;
  private frameCount = 0;
  private enabled = true;
  private currentInputMask: number | null = null;

  private readonly posA = new THREE.Vector3();
  private readonly posB = new THREE.Vector3();
  private readonly interpPos = new THREE.Vector3();
  private readonly quatA = new THREE.Quaternion();
  private readonly quatB = new THREE.Quaternion();
  private readonly interpQuat = new THREE.Quaternion();
  private readonly anchor = new THREE.Vector3();

  constructor(scene: THREE.Scene, nameplateRoot: HTMLElement) {
    this.carMesh = new CarMesh({ color: '#00F5D4', isGhost: true, isPbGhost: false });
    this.carMesh.group.visible = false;
    scene.add(this.carMesh.group);

    this.nameplateEl = document.createElement('div');
    this.nameplateEl.className = 'ghost-nameplate shared-ghost';
    this.nameplateEl.style.display = 'none';

    this.labelEl = document.createElement('span');
    this.labelEl.className = 'ghost-name';
    this.nameplateEl.appendChild(this.labelEl);
    nameplateRoot.appendChild(this.nameplateEl);
  }

  public load(payload: SharedGhostPayload): void {
    this.payload = payload;
    this.frameCount = Math.floor(payload.frames.length / FLOATS_PER_FRAME);
    this.enabled = true;
    this.carMesh.setAccentColor(payload.color);
    this.nameplateEl.style.borderColor = payload.color;
    this.labelEl.textContent = `👻 ${payload.name} // ${formatTimeMs(payload.totalTimeMs)}`;
  }

  public clear(): void {
    this.payload = null;
    this.frameCount = 0;
    this.currentInputMask = null;
    this.carMesh.group.visible = false;
    this.nameplateEl.style.display = 'none';
  }

  public hasGhost(): boolean {
    return this.payload !== null && this.frameCount >= 2;
  }

  public hasInputRecording(): boolean {
    return Boolean(this.payload?.inputs && this.payload.inputs.length >= 2);
  }

  public getCurrentInputMask(): number | null {
    return this.currentInputMask;
  }

  public isEnabled(): boolean {
    return this.enabled;
  }

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) {
      this.carMesh.group.visible = false;
      this.nameplateEl.style.display = 'none';
    }
  }

  public getInfo(): SharedGhostInfo | null {
    if (!this.payload || this.frameCount < 2) return null;
    return {
      name: this.payload.name,
      color: this.payload.color,
      totalTimeMs: this.payload.totalTimeMs,
      visible: this.enabled,
    };
  }

  public sampleAtTime(
    renderLapTimeMs: number,
    outPos: THREE.Vector3,
    outQuat: THREE.Quaternion
  ): { speedMs: number } | null {
    if (!this.payload || this.frameCount < 2) return null;
    const f = this.payload.frames;
    const sampleHz = this.payload.sampleHz;
    const frameFloat = Math.max(0, (renderLapTimeMs / 1000) * sampleHz);
    const idx0 = Math.min(this.frameCount - 1, Math.floor(frameFloat));
    const idx1 = Math.min(this.frameCount - 1, idx0 + 1);
    const frac = idx0 === idx1 ? 0 : frameFloat - idx0;

    this.posA.set(f[idx0 * FLOATS_PER_FRAME], f[idx0 * FLOATS_PER_FRAME + 1], f[idx0 * FLOATS_PER_FRAME + 2]);
    this.posB.set(f[idx1 * FLOATS_PER_FRAME], f[idx1 * FLOATS_PER_FRAME + 1], f[idx1 * FLOATS_PER_FRAME + 2]);
    outPos.lerpVectors(this.posA, this.posB, frac);

    this.quatA
      .set(
        f[idx0 * FLOATS_PER_FRAME + 3],
        f[idx0 * FLOATS_PER_FRAME + 4],
        f[idx0 * FLOATS_PER_FRAME + 5],
        f[idx0 * FLOATS_PER_FRAME + 6]
      )
      .normalize();
    this.quatB
      .set(
        f[idx1 * FLOATS_PER_FRAME + 3],
        f[idx1 * FLOATS_PER_FRAME + 4],
        f[idx1 * FLOATS_PER_FRAME + 5],
        f[idx1 * FLOATS_PER_FRAME + 6]
      )
      .normalize();
    outQuat.slerpQuaternions(this.quatA, this.quatB, frac);

    const speedMs = idx0 === idx1 ? 0 : this.posB.distanceTo(this.posA) * sampleHz;
    return { speedMs };
  }

  public update(
    dt: number,
    renderLapTimeMs: number,
    camera: THREE.PerspectiveCamera,
    active: boolean,
    forceVisible = false
  ): void {
    if (!active || (!this.enabled && !forceVisible) || !this.payload || this.frameCount < 2) {
      this.carMesh.group.visible = false;
      this.nameplateEl.style.display = 'none';
      this.currentInputMask = null;
      return;
    }

    const f = this.payload.frames;
    const sampleHz = this.payload.sampleHz;
    const frameFloat = Math.max(0, (renderLapTimeMs / 1000) * sampleHz);
    const idx0 = Math.min(this.frameCount - 1, Math.floor(frameFloat));
    const idx1 = Math.min(this.frameCount - 1, idx0 + 1);
    const frac = idx0 === idx1 ? 0 : frameFloat - idx0;

    this.posA.set(f[idx0 * FLOATS_PER_FRAME], f[idx0 * FLOATS_PER_FRAME + 1], f[idx0 * FLOATS_PER_FRAME + 2]);
    this.posB.set(f[idx1 * FLOATS_PER_FRAME], f[idx1 * FLOATS_PER_FRAME + 1], f[idx1 * FLOATS_PER_FRAME + 2]);
    this.interpPos.lerpVectors(this.posA, this.posB, frac);

    this.quatA
      .set(
        f[idx0 * FLOATS_PER_FRAME + 3],
        f[idx0 * FLOATS_PER_FRAME + 4],
        f[idx0 * FLOATS_PER_FRAME + 5],
        f[idx0 * FLOATS_PER_FRAME + 6]
      )
      .normalize();
    this.quatB
      .set(
        f[idx1 * FLOATS_PER_FRAME + 3],
        f[idx1 * FLOATS_PER_FRAME + 4],
        f[idx1 * FLOATS_PER_FRAME + 5],
        f[idx1 * FLOATS_PER_FRAME + 6]
      )
      .normalize();
    this.interpQuat.slerpQuaternions(this.quatA, this.quatB, frac);

    const estSpeed = idx0 === idx1 ? 0 : this.posB.distanceTo(this.posA) * sampleHz;

    // Strictly use recorded v2 WASD bitmasks only — never infer/fabricate brake (S) from deceleration
    this.currentInputMask =
      this.payload.inputs && idx0 < this.payload.inputs.length ? this.payload.inputs[idx0] : null;

    this.carMesh.group.visible = true;
    this.carMesh.group.position.copy(this.interpPos);
    this.carMesh.group.quaternion.copy(this.interpQuat);

    // Prevent ghost front wing/nose from clipping through first-person bumper camera when tied
    if (camera.position.distanceTo(this.interpPos) < 1.35) {
      this.carMesh.group.visible = false;
      this.nameplateEl.style.display = 'none';
      return;
    }

    this.carMesh.updateVisuals(dt, estSpeed, 0, [0.22, 0.22, 0.22, 0.22], false, estSpeed > 78);

    this.anchor.copy(this.interpPos).add(new THREE.Vector3(0, 1.95, 0));
    this.anchor.project(camera);
    if (this.anchor.z > 1 || this.anchor.z < -1) {
      this.nameplateEl.style.display = 'none';
      return;
    }
    const sx = (this.anchor.x * 0.5 + 0.5) * window.innerWidth;
    const sy = (-this.anchor.y * 0.5 + 0.5) * window.innerHeight;
    this.nameplateEl.style.display = 'flex';
    this.nameplateEl.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) translate(-50%, -100%)`;
  }
}
