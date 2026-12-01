import * as THREE from 'three';

export interface CarMeshOptions {
  color: string;
  isGhost?: boolean;
  isPbGhost?: boolean;
}

export class CarMesh {
  public readonly group = new THREE.Group();
  private readonly wheels: THREE.Group[] = [];
  private readonly frontKnuckles: THREE.Group[] = [];
  private readonly bodyMat: THREE.MeshStandardMaterial;
  private readonly carbonMat: THREE.MeshStandardMaterial;
  private readonly rimMat: THREE.MeshStandardMaterial;
  private readonly brakeGlowMat: THREE.MeshBasicMaterial;
  private readonly boostGlowMat: THREE.MeshBasicMaterial;
  private readonly ghostTrailLeft: THREE.Mesh | null = null;
  private readonly ghostTrailRight: THREE.Mesh | null = null;
  private readonly ghostTrailMat: THREE.MeshBasicMaterial | null = null;
  private readonly isGhost: boolean;
  private readonly restWheelY = [-0.2, -0.2, -0.2, -0.2];
  private wheelSpin = 0;

  constructor(options: CarMeshOptions) {
    this.isGhost = Boolean(options.isGhost);
    const isPb = Boolean(options.isPbGhost);
    const accent = new THREE.Color(isPb ? '#fff5cc' : options.color);
    const emissiveAccent = new THREE.Color(isPb ? '#f5d061' : options.color);

    this.bodyMat = this.isGhost
      ? new THREE.MeshStandardMaterial({
          color: accent,
          emissive: emissiveAccent,
          emissiveIntensity: isPb ? 0.85 : 0.95,
          transparent: true,
          opacity: isPb ? 0.42 : 0.46,
          roughness: 0.18,
          metalness: isPb ? 0.65 : 0.2,
          depthWrite: false,
        })
      : new THREE.MeshStandardMaterial({
          color: accent,
          roughness: 0.24,
          metalness: 0.55,
        });

    this.carbonMat = this.isGhost
      ? new THREE.MeshStandardMaterial({
          color: accent,
          emissive: emissiveAccent,
          emissiveIntensity: 0.55,
          transparent: true,
          opacity: 0.3,
          depthWrite: false,
        })
      : new THREE.MeshStandardMaterial({
          color: '#0f172a',
          roughness: 0.55,
          metalness: 0.3,
        });

    const cockpitMat = this.isGhost
      ? this.bodyMat
      : new THREE.MeshStandardMaterial({
          color: '#1e293b',
          roughness: 0.15,
          metalness: 0.85,
        });

    // Main monocoque chassis
    const chassis = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.38, 3.3), this.bodyMat);
    chassis.position.set(0, 0.08, 0.05);
    chassis.castShadow = !this.isGhost;
    this.group.add(chassis);

    // Tapered F1/Stadium nose cone
    const nose = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.24, 1.15), this.bodyMat);
    nose.position.set(0, 0.04, -1.75);
    nose.rotation.x = 0.08;
    nose.castShadow = !this.isGhost;
    this.group.add(nose);

    // Front aero wing
    const frontWing = new THREE.Mesh(new THREE.BoxGeometry(1.95, 0.08, 0.48), this.carbonMat);
    frontWing.position.set(0, -0.08, -2.05);
    frontWing.castShadow = !this.isGhost;
    this.group.add(frontWing);

    // Sidepods
    const sidepodGeo = new THREE.BoxGeometry(0.42, 0.3, 1.75);
    const leftPod = new THREE.Mesh(sidepodGeo, this.bodyMat);
    leftPod.position.set(-0.68, 0.05, 0.22);
    leftPod.castShadow = !this.isGhost;
    this.group.add(leftPod);

    const rightPod = new THREE.Mesh(sidepodGeo, this.bodyMat);
    rightPod.position.set(0.68, 0.05, 0.22);
    rightPod.castShadow = !this.isGhost;
    this.group.add(rightPod);

    // Cockpit halo / canopy
    const canopy = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.32, 1.15), cockpitMat);
    canopy.position.set(0, 0.34, 0.12);
    canopy.castShadow = !this.isGhost;
    this.group.add(canopy);

    // Airbox / engine spine
    const spine = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.36, 1.25), this.bodyMat);
    spine.position.set(0, 0.36, 0.92);
    spine.castShadow = !this.isGhost;
    this.group.add(spine);

    // Rear wing supports & main plane
    const strutGeo = new THREE.BoxGeometry(0.08, 0.48, 0.34);
    const lStrut = new THREE.Mesh(strutGeo, this.carbonMat);
    lStrut.position.set(-0.46, 0.42, 1.75);
    this.group.add(lStrut);
    const rStrut = new THREE.Mesh(strutGeo, this.carbonMat);
    rStrut.position.set(0.46, 0.42, 1.75);
    this.group.add(rStrut);

    const rearWing = new THREE.Mesh(new THREE.BoxGeometry(1.88, 0.1, 0.46), this.carbonMat);
    rearWing.position.set(0, 0.68, 1.82);
    rearWing.rotation.x = -0.14;
    rearWing.castShadow = !this.isGhost;
    this.group.add(rearWing);

    // Endplates
    const endplateGeo = new THREE.BoxGeometry(0.08, 0.38, 0.56);
    const lEnd = new THREE.Mesh(endplateGeo, this.bodyMat);
    lEnd.position.set(-0.94, 0.62, 1.82);
    this.group.add(lEnd);
    const rEnd = new THREE.Mesh(endplateGeo, this.bodyMat);
    rEnd.position.set(0.94, 0.62, 1.82);
    this.group.add(rEnd);

    // Rear LED brake bar & central boost core
    this.brakeGlowMat = new THREE.MeshBasicMaterial({
      color: '#ef4444',
      transparent: this.isGhost,
      opacity: this.isGhost ? 0.65 : 1,
    });
    const brakeBar = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.1, 0.08), this.brakeGlowMat);
    brakeBar.position.set(0, 0.15, 1.72);
    this.group.add(brakeBar);

    this.boostGlowMat = new THREE.MeshBasicMaterial({
      color: accent,
      transparent: true,
      opacity: this.isGhost ? 0.6 : 0.85,
    });
    const boostCore = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.2, 0.22, 12), this.boostGlowMat);
    boostCore.rotation.x = Math.PI / 2;
    boostCore.position.set(0, 0.08, 1.74);
    this.group.add(boostCore);

    // Slot-colored glowing rear light-trails for ghost cars
    if (this.isGhost) {
      const trailGeo = new THREE.ConeGeometry(0.15, 1.9, 8);
      trailGeo.rotateX(Math.PI / 2);
      this.ghostTrailMat = new THREE.MeshBasicMaterial({
        color: emissiveAccent,
        transparent: true,
        opacity: 0.45,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      this.ghostTrailLeft = new THREE.Mesh(trailGeo, this.ghostTrailMat);
      this.ghostTrailLeft.position.set(-0.28, 0.1, 2.65);
      this.group.add(this.ghostTrailLeft);

      this.ghostTrailRight = new THREE.Mesh(trailGeo, this.ghostTrailMat);
      this.ghostTrailRight.position.set(0.28, 0.1, 2.65);
      this.group.add(this.ghostTrailRight);
    }

    // 4 Independent Wheels
    const wheelCoords: [number, number, number, boolean][] = [
      [-0.92, -0.2, -1.35, true],
      [0.92, -0.2, -1.35, true],
      [-0.95, -0.2, 1.32, false],
      [0.95, -0.2, 1.32, false],
    ];

    const tireGeo = new THREE.CylinderGeometry(0.36, 0.36, 0.34, 18);
    tireGeo.rotateZ(Math.PI / 2);
    const rimGeo = new THREE.CylinderGeometry(0.21, 0.21, 0.36, 10);
    rimGeo.rotateZ(Math.PI / 2);

    const tireMat = this.isGhost
      ? this.carbonMat
      : new THREE.MeshStandardMaterial({ color: '#111827', roughness: 0.78, metalness: 0.1 });
    this.rimMat = this.isGhost
      ? this.bodyMat
      : new THREE.MeshStandardMaterial({ color: accent, roughness: 0.3, metalness: 0.7 });

    wheelCoords.forEach(([x, y, z, isFront], idx) => {
      const knuckle = new THREE.Group();
      knuckle.position.set(x, y, z);

      const wheel = new THREE.Group();
      const tire = new THREE.Mesh(tireGeo, tireMat);
      tire.castShadow = !this.isGhost;
      const rim = new THREE.Mesh(rimGeo, this.rimMat);
      wheel.add(tire, rim);

      knuckle.add(wheel);
      this.group.add(knuckle);

      this.wheels.push(wheel);
      this.restWheelY[idx] = y;
      if (isFront) {
        this.frontKnuckles.push(knuckle);
      }
    });
  }

  public setAccentColor(hexColor: string): void {
    const col = new THREE.Color(hexColor);
    this.bodyMat.color.copy(col);
    this.rimMat.color.copy(col);
    if (this.isGhost) {
      this.bodyMat.emissive.copy(col);
      this.carbonMat.color.copy(col);
      this.carbonMat.emissive.copy(col);
    }
    if (this.ghostTrailMat) {
      this.ghostTrailMat.color.copy(col);
    }
  }

  public updateVisuals(
    dt: number,
    forwardSpeed: number,
    steerAngle: number,
    compressions: [number, number, number, number],
    isBraking: boolean,
    isBoosting: boolean
  ): void {
    this.wheelSpin -= (forwardSpeed / 0.36) * dt;
    for (let i = 0; i < 4; i++) {
      this.wheels[i].rotation.x = this.wheelSpin;
      const parent = this.wheels[i].parent!;
      parent.position.y = this.restWheelY[i] + compressions[i] * 0.24;
    }

    for (const k of this.frontKnuckles) {
      k.rotation.y = -steerAngle;
    }

    this.brakeGlowMat.color.set(isBraking ? '#ff2a2a' : '#7f1d1d');
    this.boostGlowMat.color.set(isBoosting ? '#00ffff' : this.bodyMat.color);

    if (this.ghostTrailLeft && this.ghostTrailRight) {
      const speedScale = THREE.MathUtils.clamp(Math.abs(forwardSpeed) / 55, 0.2, 1.35) * (isBoosting ? 1.5 : 1.0);
      this.ghostTrailLeft.visible = Math.abs(forwardSpeed) > 6;
      this.ghostTrailRight.visible = Math.abs(forwardSpeed) > 6;
      this.ghostTrailLeft.scale.set(1, 1, speedScale);
      this.ghostTrailRight.scale.set(1, 1, speedScale);
    }
  }
}
