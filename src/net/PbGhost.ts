import * as THREE from 'three';
import { CarMesh } from '../scene/CarMesh';
import { PbGhostData } from '../types';
import { DEFAULT_TRACK_ID, TrackId } from '../track/TrackRegistry';
import { formatTimeMs } from '../ui/HudManager';

const PB_GHOST_STORAGE_KEY = 'tm_stadium_pb_ghost_v1';
const SAMPLE_HZ = 30;
const FLOATS_PER_FRAME = 7; // px, py, pz, qx, qy, qz, qw
const MAX_FRAMES = SAMPLE_HZ * 300; // cap at 5 minutes

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x4000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const sub = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...sub);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function float32ToBase64(arr: Float32Array): string {
  return bytesToBase64(new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength));
}

function base64ToFloat32(b64: string): Float32Array {
  return new Float32Array(base64ToBytes(b64).buffer);
}

export class PbGhostRecorder {
  private readonly samples: number[] = [];
  private readonly inputSamples: number[] = [];
  private stepCounter = 0;

  public reset(): void {
    this.samples.length = 0;
    this.inputSamples.length = 0;
    this.stepCounter = 0;
  }

  /**
   * Call once per 120Hz physics step while timer is running.
   * Captures every 4th step -> exact 30Hz trajectory + WASD bitmask recording.
   */
  public tick120Hz(pos: THREE.Vector3, quat: THREE.Quaternion, inputMask = 0): void {
    if (this.stepCounter % 4 === 0 && this.samples.length < MAX_FRAMES * FLOATS_PER_FRAME) {
      this.samples.push(pos.x, pos.y, pos.z, quat.x, quat.y, quat.z, quat.w);
      this.inputSamples.push(inputMask & 0x0f);
    }
    this.stepCounter++;
  }

  public encode(totalTimeMs: number): PbGhostData | null {
    if (this.samples.length < FLOATS_PER_FRAME * 2) return null;
    const f32 = new Float32Array(this.samples);
    const u8 = new Uint8Array(this.inputSamples);
    return {
      totalTimeMs: Math.round(totalTimeMs),
      sampleHz: SAMPLE_HZ,
      dataB64: float32ToBase64(f32),
      inputsB64: bytesToBase64(u8),
    };
  }
}

export class PbGhostPlayer {
  public readonly carMesh: CarMesh;
  private readonly nameplateEl: HTMLDivElement;
  private readonly labelEl: HTMLSpanElement;

  private trackId: TrackId = DEFAULT_TRACK_ID;
  private frames: Float32Array | null = null;
  private inputs: Uint8Array | null = null;
  private currentInputMask: number | null = null;
  private frameCount = 0;
  private sampleHz = SAMPLE_HZ;
  private totalTimeMs: number | null = null;

  private readonly posA = new THREE.Vector3();
  private readonly posB = new THREE.Vector3();
  private readonly interpPos = new THREE.Vector3();
  private readonly quatA = new THREE.Quaternion();
  private readonly quatB = new THREE.Quaternion();
  private readonly interpQuat = new THREE.Quaternion();
  private readonly anchor = new THREE.Vector3();

  constructor(scene: THREE.Scene, nameplateRoot: HTMLElement, initialTrackId: TrackId = DEFAULT_TRACK_ID) {
    this.trackId = initialTrackId;
    this.carMesh = new CarMesh({ color: '#f5d061', isGhost: true, isPbGhost: true });
    this.carMesh.group.visible = false;
    scene.add(this.carMesh.group);

    this.nameplateEl = document.createElement('div');
    this.nameplateEl.className = 'ghost-nameplate pb-ghost';
    this.nameplateEl.style.display = 'none';

    this.labelEl = document.createElement('span');
    this.labelEl.className = 'ghost-name';
    this.labelEl.textContent = 'PB // --:--.---';
    this.nameplateEl.appendChild(this.labelEl);
    nameplateRoot.appendChild(this.nameplateEl);

    this.loadFromStorage();
  }

  private getStorageKey(): string {
    return this.trackId === DEFAULT_TRACK_ID
      ? PB_GHOST_STORAGE_KEY
      : `${PB_GHOST_STORAGE_KEY}_${this.trackId}`;
  }

  public setTrack(trackId: TrackId): void {
    this.trackId = trackId;
    this.frames = null;
    this.inputs = null;
    this.currentInputMask = null;
    this.frameCount = 0;
    this.totalTimeMs = null;
    this.carMesh.group.visible = false;
    this.nameplateEl.style.display = 'none';
    this.labelEl.textContent = 'PB // --:--.---';
    this.loadFromStorage();
  }

  public loadFromStorage(): boolean {
    try {
      const raw = localStorage.getItem(this.getStorageKey());
      if (!raw) return false;
      const parsed = JSON.parse(raw) as PbGhostData;
      if (!parsed || typeof parsed.dataB64 !== 'string' || !Number.isFinite(parsed.totalTimeMs)) {
        return false;
      }
      return this.loadData(parsed);
    } catch {
      return false;
    }
  }

  public saveAndLoad(data: PbGhostData): void {
    try {
      localStorage.setItem(this.getStorageKey(), JSON.stringify(data));
    } catch {
      // Ignore quota errors cleanly
    }
    this.loadData(data);
  }

  private loadData(data: PbGhostData): boolean {
    try {
      const decoded = base64ToFloat32(data.dataB64);
      const count = Math.floor(decoded.length / FLOATS_PER_FRAME);
      if (count < 2) return false;
      this.frames = decoded;
      this.inputs = typeof data.inputsB64 === 'string' && data.inputsB64.length > 0
        ? base64ToBytes(data.inputsB64)
        : null;
      this.currentInputMask = null;
      this.frameCount = count;
      this.sampleHz = data.sampleHz || SAMPLE_HZ;
      this.totalTimeMs = data.totalTimeMs;
      this.labelEl.textContent = `PB // ${formatTimeMs(data.totalTimeMs)}`;
      return true;
    } catch {
      return false;
    }
  }

  public hasRecording(): boolean {
    return this.frames !== null && this.frameCount >= 2;
  }

  public hasInputRecording(): boolean {
    return this.inputs !== null && this.inputs.length >= 2;
  }

  public getCurrentInputMask(): number | null {
    return this.currentInputMask;
  }

  public getTotalTimeMs(): number | null {
    return this.totalTimeMs;
  }

  public getRawRecording(): {
    frames: Float32Array;
    inputs: Uint8Array | null;
    sampleHz: number;
    totalTimeMs: number;
  } | null {
    if (!this.frames || this.frameCount < 2 || this.totalTimeMs === null) return null;
    return {
      frames: this.frames,
      inputs: this.inputs,
      sampleHz: this.sampleHz,
      totalTimeMs: this.totalTimeMs,
    };
  }

  public sampleAtTime(
    timeMs: number,
    outPos: THREE.Vector3,
    outQuat: THREE.Quaternion
  ): { speedMs: number; inputMask: number | null; finished: boolean } | null {
    if (!this.frames || this.frameCount < 2) return null;
    const f = this.frames;
    const frameFloat = Math.max(0, (timeMs / 1000) * this.sampleHz);
    const idx0 = Math.min(this.frameCount - 1, Math.floor(frameFloat));
    const idx1 = Math.min(this.frameCount - 1, idx0 + 1);
    const frac = idx0 === idx1 ? 0 : frameFloat - idx0;

    const o0 = idx0 * FLOATS_PER_FRAME;
    const o1 = idx1 * FLOATS_PER_FRAME;

    this.posA.set(f[o0], f[o0 + 1], f[o0 + 2]);
    this.posB.set(f[o1], f[o1 + 1], f[o1 + 2]);
    outPos.lerpVectors(this.posA, this.posB, frac);

    this.quatA.set(f[o0 + 3], f[o0 + 4], f[o0 + 5], f[o0 + 6]).normalize();
    this.quatB.set(f[o1 + 3], f[o1 + 4], f[o1 + 5], f[o1 + 6]).normalize();
    outQuat.slerpQuaternions(this.quatA, this.quatB, frac);

    const speedMs = idx0 === idx1 ? 0 : this.posB.distanceTo(this.posA) * this.sampleHz;
    let inputMask: number | null = this.inputs && idx0 < this.inputs.length ? this.inputs[idx0] : null;

    // Fallback inference for legacy PB Ghosts recorded before v2 input bitmasks
    if (inputMask === null && idx1 > idx0) {
      let inferred = 0;
      const prevIdx = Math.max(0, idx0 - 1);
      const pPrev = new THREE.Vector3(
        f[prevIdx * FLOATS_PER_FRAME],
        f[prevIdx * FLOATS_PER_FRAME + 1],
        f[prevIdx * FLOATS_PER_FRAME + 2]
      );
      const prevSpeed = idx0 > prevIdx ? this.posA.distanceTo(pPrev) * this.sampleHz : speedMs;
      const accel = (speedMs - prevSpeed) * this.sampleHz;
      if (speedMs > 2 && accel > -6) inferred |= 1; // W
      if (accel < -10) inferred |= 2; // S

      const fwdA = new THREE.Vector3(0, 0, -1).applyQuaternion(this.quatA);
      const fwdB = new THREE.Vector3(0, 0, -1).applyQuaternion(this.quatB);
      const upA = new THREE.Vector3(0, 1, 0).applyQuaternion(this.quatA);
      const crossY = new THREE.Vector3().crossVectors(fwdA, fwdB).dot(upA);
      if (crossY > 0.008) inferred |= 4; // A (left)
      else if (crossY < -0.008) inferred |= 8; // D (right)
      inputMask = inferred;
    }

    return {
      speedMs,
      inputMask,
      finished: idx0 >= this.frameCount - 1,
    };
  }

  public update(dt: number, lapTimeMs: number, camera: THREE.PerspectiveCamera, visible: boolean): void {
    if (!visible || !this.frames || this.frameCount < 2) {
      this.carMesh.group.visible = false;
      this.nameplateEl.style.display = 'none';
      this.currentInputMask = null;
      return;
    }

    const sampled = this.sampleAtTime(lapTimeMs, this.interpPos, this.interpQuat);
    if (!sampled) return;
    this.currentInputMask = sampled.inputMask;

    this.carMesh.group.visible = true;
    this.carMesh.group.position.copy(this.interpPos);
    this.carMesh.group.quaternion.copy(this.interpQuat);

    // Prevent ghost front wing/nose from clipping through first-person bumper camera when tied at same speed
    const camDist = camera.position.distanceTo(this.interpPos);
    if (camDist < 1.35) {
      this.carMesh.group.visible = false;
      this.nameplateEl.style.display = 'none';
      return;
    }

    this.carMesh.updateVisuals(dt, sampled.speedMs, 0, [0.22, 0.22, 0.22, 0.22], false, sampled.speedMs > 78);

    // Project nameplate to screen space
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
