import * as THREE from 'three';
import { CarMesh } from '../scene/CarMesh';
import { PbGhostData } from '../types';
import { formatTimeMs } from '../ui/HudManager';

const PB_GHOST_STORAGE_KEY = 'tm_stadium_pb_ghost_v1';
const SAMPLE_HZ = 30;
const FLOATS_PER_FRAME = 7; // px, py, pz, qx, qy, qz, qw
const MAX_FRAMES = SAMPLE_HZ * 300; // cap at 5 minutes

function float32ToBase64(arr: Float32Array): string {
  const bytes = new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength);
  let binary = '';
  const chunkSize = 0x4000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const sub = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...sub);
  }
  return btoa(binary);
}

function base64ToFloat32(b64: string): Float32Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Float32Array(bytes.buffer);
}

export class PbGhostRecorder {
  private readonly samples: number[] = [];
  private stepCounter = 0;

  public reset(): void {
    this.samples.length = 0;
    this.stepCounter = 0;
  }

  /**
   * Call once per 120Hz physics step while timer is running.
   * Captures every 4th step -> exact 30Hz trajectory recording.
   */
  public tick120Hz(pos: THREE.Vector3, quat: THREE.Quaternion): void {
    if (this.stepCounter % 4 === 0 && this.samples.length < MAX_FRAMES * FLOATS_PER_FRAME) {
      this.samples.push(pos.x, pos.y, pos.z, quat.x, quat.y, quat.z, quat.w);
    }
    this.stepCounter++;
  }

  public encode(totalTimeMs: number): PbGhostData | null {
    if (this.samples.length < FLOATS_PER_FRAME * 2) return null;
    const f32 = new Float32Array(this.samples);
    return {
      totalTimeMs: Math.round(totalTimeMs),
      sampleHz: SAMPLE_HZ,
      dataB64: float32ToBase64(f32),
    };
  }
}

export class PbGhostPlayer {
  public readonly carMesh: CarMesh;
  private readonly nameplateEl: HTMLDivElement;
  private readonly labelEl: HTMLSpanElement;

  private frames: Float32Array | null = null;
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

  constructor(scene: THREE.Scene, nameplateRoot: HTMLElement) {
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

  public loadFromStorage(): boolean {
    try {
      const raw = localStorage.getItem(PB_GHOST_STORAGE_KEY);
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
      localStorage.setItem(PB_GHOST_STORAGE_KEY, JSON.stringify(data));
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

  public getTotalTimeMs(): number | null {
    return this.totalTimeMs;
  }

  public getRawRecording(): { frames: Float32Array; sampleHz: number; totalTimeMs: number } | null {
    if (!this.frames || this.frameCount < 2 || this.totalTimeMs === null) return null;
    return {
      frames: this.frames,
      sampleHz: this.sampleHz,
      totalTimeMs: this.totalTimeMs,
    };
  }

  public update(dt: number, lapTimeMs: number, camera: THREE.PerspectiveCamera, visible: boolean): void {
    if (!visible || !this.frames || this.frameCount < 2) {
      this.carMesh.group.visible = false;
      this.nameplateEl.style.display = 'none';
      return;
    }

    const f = this.frames;
    const frameFloat = Math.max(0, (lapTimeMs / 1000) * this.sampleHz);
    const idx0 = Math.min(this.frameCount - 1, Math.floor(frameFloat));
    const idx1 = Math.min(this.frameCount - 1, idx0 + 1);
    const frac = idx0 === idx1 ? 0 : frameFloat - idx0;

    const o0 = idx0 * FLOATS_PER_FRAME;
    const o1 = idx1 * FLOATS_PER_FRAME;

    this.posA.set(f[o0], f[o0 + 1], f[o0 + 2]);
    this.posB.set(f[o1], f[o1 + 1], f[o1 + 2]);
    this.interpPos.lerpVectors(this.posA, this.posB, frac);

    this.quatA.set(f[o0 + 3], f[o0 + 4], f[o0 + 5], f[o0 + 6]).normalize();
    this.quatB.set(f[o1 + 3], f[o1 + 4], f[o1 + 5], f[o1 + 6]).normalize();
    this.interpQuat.slerpQuaternions(this.quatA, this.quatB, frac);

    this.carMesh.group.visible = true;
    this.carMesh.group.position.copy(this.interpPos);
    this.carMesh.group.quaternion.copy(this.interpQuat);

    const estSpeed = idx0 === idx1 ? 0 : this.posB.distanceTo(this.posA) * this.sampleHz;
    this.carMesh.updateVisuals(dt, estSpeed, 0, [0.22, 0.22, 0.22, 0.22], false, estSpeed > 78);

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
