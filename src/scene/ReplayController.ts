import * as THREE from 'three';

export type ReplayCameraMode = 'chase' | 'bumper' | 'heli';
export type CompareTarget = 'pb' | 'shared';

export class ReplayController {
  public active = false;
  public compareMode = false;
  public compareTarget: CompareTarget = 'pb';
  public playing = true;
  public timeMs = 0;
  public durationMs = 0;
  public speed: 0.5 | 1 = 1;
  public cameraMode: ReplayCameraMode = 'chase';

  private readonly smoothedPos = new THREE.Vector3();
  private readonly smoothedLook = new THREE.Vector3();
  private readonly smoothedUp = new THREE.Vector3(0, 1, 0);
  private currentFov = 65;
  private needSnap = true;

  public start(durationMs: number, compareMode = false): void {
    this.active = true;
    this.compareMode = compareMode;
    this.compareTarget = 'pb';
    this.playing = true;
    this.timeMs = 0;
    this.durationMs = Math.max(100, durationMs);
    this.speed = 1;
    this.cameraMode = 'chase';
    this.needSnap = true;
  }

  public stop(): void {
    this.active = false;
    this.compareMode = false;
    this.compareTarget = 'pb';
    this.playing = false;
  }

  public setCompareTarget(target: CompareTarget): void {
    this.compareTarget = target;
    this.needSnap = true;
  }

  public togglePlay(): boolean {
    if (!this.active) return false;
    if (!this.playing && this.timeMs >= this.durationMs - 20) {
      this.timeMs = 0;
    }
    this.playing = !this.playing;
    return this.playing;
  }

  public setSpeed(speed: 0.5 | 1): void {
    this.speed = speed;
  }

  public setCameraMode(mode: ReplayCameraMode): void {
    this.cameraMode = mode;
    this.needSnap = true;
  }

  public seekFraction(frac: number): void {
    const clamped = THREE.MathUtils.clamp(frac, 0, 1);
    this.timeMs = clamped * this.durationMs;
    this.needSnap = true;
  }

  public tick(dt: number): void {
    if (!this.active || !this.playing) return;
    this.timeMs += dt * 1000 * this.speed;
    if (this.timeMs >= this.durationMs) {
      this.timeMs = this.durationMs;
      this.playing = false;
    }
  }

  public updateCamera(
    dt: number,
    camera: THREE.PerspectiveCamera,
    carPos: THREE.Vector3,
    carQuat: THREE.Quaternion,
    speedMs = 0,
    trackTangent?: THREE.Vector3
  ): void {
    const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(carQuat).normalize();
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(carQuat).normalize();
    const worldUp = new THREE.Vector3(0, 1, 0);
    const upDot = up.dot(worldUp);
    const uprightFactor = THREE.MathUtils.smoothstep(upDot, 0.15, 0.55);
    const speedRatio = THREE.MathUtils.clamp((speedMs * 3.6) / 310, 0, 1);

    if (this.cameraMode === 'bumper') {
      const targetFov = 70 + speedRatio * 20;
      this.currentFov = THREE.MathUtils.lerp(this.currentFov, targetFov, Math.min(1, dt * 8));
      camera.fov = this.currentFov;
      camera.updateProjectionMatrix();

      const camPos = carPos.clone().addScaledVector(forward, 0.72).addScaledVector(up, 0.68);
      const lookPos = camPos.clone().addScaledVector(forward, 25);
      const bumperUp = up.clone().lerp(worldUp, 0.35 * uprightFactor);
      if (bumperUp.lengthSq() < 1e-4) bumperUp.copy(up);
      else bumperUp.normalize();

      camera.position.copy(camPos);
      camera.up.copy(bumperUp);
      camera.lookAt(lookPos);
      this.needSnap = false;
      return;
    }

    const desiredPos = new THREE.Vector3();
    const desiredLook = new THREE.Vector3();
    const blendedUp = new THREE.Vector3();
    let targetFov = 65;

    if (this.cameraMode === 'chase') {
      targetFov = 65 + speedRatio * 22;
      const dist = THREE.MathUtils.lerp(6.2, 7.8, speedRatio);
      const height = THREE.MathUtils.lerp(2.25, 2.75, speedRatio);
      blendedUp.copy(up).lerp(worldUp, 0.6 * uprightFactor);
      if (blendedUp.lengthSq() < 1e-4) blendedUp.copy(up);
      else blendedUp.normalize();

      desiredPos.copy(carPos).addScaledVector(forward, -dist).addScaledVector(blendedUp, height);
      desiredLook.copy(carPos).addScaledVector(forward, 8.5).addScaledVector(blendedUp, 0.75);
    } else {
      // Elevated overhead chase camera: centered on track axis behind the car (no lateral offset), showing the road ahead
      targetFov = 58;
      blendedUp.copy(worldUp);
      const flatTrackFwd = (trackTangent ? trackTangent.clone() : forward.clone()).setY(0);
      if (flatTrackFwd.lengthSq() < 1e-4) flatTrackFwd.set(0, 0, -1);
      else flatTrackFwd.normalize();
      desiredPos
        .copy(carPos)
        .addScaledVector(flatTrackFwd, -22)
        .addScaledVector(worldUp, 16);
      desiredLook.copy(carPos).addScaledVector(flatTrackFwd, 12);
    }

    if (this.needSnap) {
      this.smoothedPos.copy(desiredPos);
      this.smoothedLook.copy(desiredLook);
      this.smoothedUp.copy(blendedUp);
      this.currentFov = targetFov;
      this.needSnap = false;
    } else {
      const posAlpha = 1 - Math.exp(-dt * 12.0);
      const lookAlpha = 1 - Math.exp(-dt * 15.0);
      const upRate = THREE.MathUtils.lerp(18.0, 8.0, uprightFactor);
      const upAlpha = 1 - Math.exp(-dt * upRate);
      this.smoothedPos.lerp(desiredPos, posAlpha);
      this.smoothedLook.lerp(desiredLook, lookAlpha);
      this.smoothedUp.lerp(blendedUp, upAlpha);
      if (this.smoothedUp.lengthSq() < 1e-4) this.smoothedUp.copy(blendedUp);
      else this.smoothedUp.normalize();
      this.currentFov = THREE.MathUtils.lerp(this.currentFov, targetFov, Math.min(1, dt * 8));
    }

    camera.fov = this.currentFov;
    camera.updateProjectionMatrix();
    camera.position.copy(this.smoothedPos);
    camera.up.copy(this.smoothedUp);
    camera.lookAt(this.smoothedLook);
  }
}
