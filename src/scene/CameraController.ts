import * as THREE from 'three';

export type CameraMode = 'chase' | 'bumper';

export class CameraController {
  public mode: CameraMode = 'chase';
  private readonly smoothedPos = new THREE.Vector3();
  private readonly smoothedLook = new THREE.Vector3();
  private readonly smoothedUp = new THREE.Vector3(0, 1, 0);
  private currentFov = 65;
  private needSnap = true;

  public toggleMode(): CameraMode {
    this.mode = this.mode === 'chase' ? 'bumper' : 'chase';
    this.needSnap = true;
    return this.mode;
  }

  public snap(): void {
    this.needSnap = true;
  }

  public update(
    dt: number,
    camera: THREE.PerspectiveCamera,
    carPos: THREE.Vector3,
    carQuat: THREE.Quaternion,
    carVel: THREE.Vector3,
    speedKmh: number,
    isBoosting: boolean,
    forceChase = false
  ): void {
    const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(carQuat).normalize();
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(carQuat).normalize();
    const speedRatio = THREE.MathUtils.clamp(speedKmh / 310, 0, 1);

    if (this.mode === 'bumper' && !forceChase) {
      const targetFov = 70 + speedRatio * 20 + (isBoosting ? 5 : 0);
      this.currentFov = THREE.MathUtils.lerp(this.currentFov, targetFov, Math.min(1, dt * 8));
      camera.fov = this.currentFov;
      camera.updateProjectionMatrix();

      const camPos = carPos
        .clone()
        .addScaledVector(forward, 0.72)
        .addScaledVector(up, 0.68);
      const lookPos = camPos.clone().addScaledVector(forward, 25);

      camera.position.copy(camPos);
      camera.up.copy(up).lerp(new THREE.Vector3(0, 1, 0), 0.35).normalize();
      camera.lookAt(lookPos);
      this.needSnap = false;
      return;
    }

    // Chase Camera: dynamic pull-back & FOV widening (65° -> 88° + boost surge)
    const targetFov = 65 + speedRatio * 23 + (isBoosting ? 5.5 : 0);
    this.currentFov = THREE.MathUtils.lerp(this.currentFov, targetFov, Math.min(1, dt * 7.5));
    camera.fov = this.currentFov;
    camera.updateProjectionMatrix();

    // Blend heading toward horizontal velocity direction when moving fast so drifts feel cinematic
    let followDir = forward.clone();
    if (carVel.lengthSq() > 64) {
      const velDir = carVel.clone().normalize();
      followDir.lerp(velDir, 0.48).normalize();
    }

    const dist = THREE.MathUtils.lerp(6.1, 7.8, speedRatio) + (isBoosting ? 0.55 : 0);
    const height = THREE.MathUtils.lerp(2.25, 2.75, speedRatio);

    const worldUp = new THREE.Vector3(0, 1, 0);
    const blendedUp = up.clone().lerp(worldUp, 0.6).normalize();

    const desiredPos = carPos
      .clone()
      .addScaledVector(followDir, -dist)
      .addScaledVector(blendedUp, height);
    const desiredLook = carPos
      .clone()
      .addScaledVector(forward, 8.5)
      .addScaledVector(blendedUp, 0.75);

    if (this.needSnap) {
      this.smoothedPos.copy(desiredPos);
      this.smoothedLook.copy(desiredLook);
      this.smoothedUp.copy(blendedUp);
      this.needSnap = false;
    } else {
      const posAlpha = 1 - Math.exp(-dt * 12.5);
      const lookAlpha = 1 - Math.exp(-dt * 16.0);
      const upAlpha = 1 - Math.exp(-dt * 8.0);
      this.smoothedPos.lerp(desiredPos, posAlpha);
      this.smoothedLook.lerp(desiredLook, lookAlpha);
      this.smoothedUp.lerp(blendedUp, upAlpha).normalize();
    }

    camera.position.copy(this.smoothedPos);
    camera.up.copy(this.smoothedUp);
    camera.lookAt(this.smoothedLook);
  }
}
