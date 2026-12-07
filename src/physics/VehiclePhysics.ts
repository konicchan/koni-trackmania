import * as THREE from 'three';
import { DEFAULT_TUNING, InputState, VehicleTelemetry, VehicleTuning } from '../types';
import { MASK_GROUND, RaycastHit, TrackCollider } from './TrackCollider';

export const FIXED_DT = 1 / 120;

export type VehicleLockMode = 'none' | 'countdown_freeze' | 'finish_park';

export interface VehiclePhysicsSnapshot {
  position: THREE.Vector3;
  quaternion: THREE.Quaternion;
  velocity: THREE.Vector3;
  angularVelocity: THREE.Vector3;
  prevCompressions: [number, number, number, number];
  wheelHitPositions: (THREE.Vector3 | null)[];
  wheelHitNormals: (THREE.Vector3 | null)[];
  steerAngle: number;
  driftBlend: number;
  boostTimer: number;
  currentGear: number | 'R';
  prevGear: number | 'R';
  shiftDipTimer: number;
  rpm: number;
  lastTelemetry: VehicleTelemetry;
}

interface WheelMount {
  localPos: THREE.Vector3;
  isFront: boolean;
  isLeft: boolean;
}

const WHEEL_MOUNTS: WheelMount[] = [
  { localPos: new THREE.Vector3(-0.92, 0.16, -1.35), isFront: true, isLeft: true },  // FL
  { localPos: new THREE.Vector3(0.92, 0.16, -1.35), isFront: true, isLeft: false },  // FR
  { localPos: new THREE.Vector3(-0.95, 0.16, 1.32), isFront: false, isLeft: true },  // RL
  { localPos: new THREE.Vector3(0.95, 0.16, 1.32), isFront: false, isLeft: false },  // RR
];

// 5 chassis bottom rigid-support probe points (4 bottom corners + center belly)
const CHASSIS_BOTTOM_PROBES: THREE.Vector3[] = [
  new THREE.Vector3(-0.90, -0.22, -1.48), // Front-Left bottom
  new THREE.Vector3(0.90, -0.22, -1.48),  // Front-Right bottom
  new THREE.Vector3(-0.92, -0.22, 1.48),  // Rear-Left bottom
  new THREE.Vector3(0.92, -0.22, 1.48),   // Rear-Right bottom
  new THREE.Vector3(0.0, -0.24, 0.0),     // Center belly
];

const RAY_ORIGIN_LIFT = 1.25; // Start suspension rays well above roof so deep compression never loses road
const CHASSIS_MIN_CLEARANCE = 0.14;

export class VehiclePhysics {
  public readonly position = new THREE.Vector3(0, 21, 0);
  public readonly quaternion = new THREE.Quaternion();
  public readonly velocity = new THREE.Vector3();
  public readonly angularVelocity = new THREE.Vector3();

  private readonly prevPosition = new THREE.Vector3(0, 21, 0);
  private readonly prevQuaternion = new THREE.Quaternion();

  // Vehicle physical parameters tuned for Trackmania Stadium feel
  private readonly mass = 950;
  private readonly invMass = 1 / 950;
  // Diagonal inertia tensor in local space (Ix pitch, Iy yaw, Iz roll)
  private readonly invInertiaLocal = new THREE.Vector3(1 / 1150, 1 / 1550, 1 / 520);

  private readonly wheelRadius = 0.36;
  private readonly restLength = 0.54;
  private readonly springK = 46000;
  private readonly bumpDamper = 6400;
  private readonly reboundDamper = 4900;
  private readonly antiRollK = 15500;
  private readonly gravity = 24.0;

  private readonly prevCompressions: [number, number, number, number] = [0, 0, 0, 0];
  private readonly wheelHitPositions: (THREE.Vector3 | null)[] = [null, null, null, null];
  private readonly wheelHitNormals: (THREE.Vector3 | null)[] = [null, null, null, null];

  private steerAngle = 0;
  private driftBlend = 0;
  private boostTimer = 0;
  private currentGear: number | 'R' = 1;
  private prevGear: number | 'R' = 1;
  private shiftDipTimer = 0;
  private rpm = 1200;
  private tuning: VehicleTuning = { ...DEFAULT_TUNING };
  private endlessSpeedScale = 1.0;
  private endlessWallGlide = false;
  private readonly wallGlideTangent = new THREE.Vector3();

  public setEndlessSpeedScale(scale: number): void {
    this.endlessSpeedScale = THREE.MathUtils.clamp(scale, 1.0, 1.25);
  }

  public setEndlessWallGlide(enabled: boolean): void {
    this.endlessWallGlide = Boolean(enabled);
  }

  public setTuning(partial: Partial<VehicleTuning>): void {
    this.tuning = {
      steeringSensitivity: THREE.MathUtils.clamp(
        partial.steeringSensitivity ?? this.tuning.steeringSensitivity,
        0.6,
        1.5
      ),
      driftGrip: THREE.MathUtils.clamp(partial.driftGrip ?? this.tuning.driftGrip, 0.5, 1.5),
      topSpeed: THREE.MathUtils.clamp(partial.topSpeed ?? this.tuning.topSpeed, 0.8, 1.3),
      gravityScale: THREE.MathUtils.clamp(partial.gravityScale ?? this.tuning.gravityScale, 0.8, 1.3),
    };
  }

  public getTuning(): VehicleTuning {
    return { ...this.tuning };
  }

  // Reusable math scratch objects
  private readonly forward = new THREE.Vector3();
  private readonly right = new THREE.Vector3();
  private readonly up = new THREE.Vector3();
  private readonly forceAccum = new THREE.Vector3();
  private readonly torqueAccum = new THREE.Vector3();
  private readonly rayOrigin = new THREE.Vector3();
  private readonly rayDir = new THREE.Vector3();
  private readonly wheelVel = new THREE.Vector3();
  private readonly rVec = new THREE.Vector3();
  private readonly tmpForce = new THREE.Vector3();
  private readonly tmpTorque = new THREE.Vector3();
  private readonly latDir = new THREE.Vector3();
  private readonly longDir = new THREE.Vector3();
  private readonly rotMat = new THREE.Matrix4();
  private readonly rotMatInv = new THREE.Matrix4();
  private readonly rayHit: RaycastHit = {
    hit: false,
    distance: 0,
    point: new THREE.Vector3(),
    normal: new THREE.Vector3(),
    surfaceType: 'road',
  };

  private lastTelemetry: VehicleTelemetry = {
    speedKmh: 0,
    forwardSpeed: 0,
    rpm: 1200,
    gear: 1,
    groundedCount: 0,
    isDrifting: false,
    driftIntensity: 0,
    isBoosting: false,
    isAirBraking: false,
    steerAngle: 0,
    slipAngle: 0,
    wheelCompressions: [0, 0, 0, 0],
    wheelHitPositions: [null, null, null, null],
    wheelHitNormals: [null, null, null, null],
  };

  public resetToTransform(pos: THREE.Vector3, tangent: THREE.Vector3, upDir: THREE.Vector3): void {
    const f = tangent.clone().normalize();
    const u = upDir.clone().normalize();
    const r = new THREE.Vector3().crossVectors(f, u).normalize();
    u.crossVectors(r, f).normalize();

    // Local axes: +X = right, +Y = up, -Z = forward => +Z = -tangent
    this.rotMat.makeBasis(r, u, f.clone().negate());
    this.quaternion.setFromRotationMatrix(this.rotMat);

    // Spawn at exact static suspension equilibrium height so car settles motionless with zero drop bounce
    const effGravity = this.gravity * this.tuning.gravityScale;
    const eqComp = THREE.MathUtils.clamp((this.mass * effGravity) / (4 * this.springK), 0.04, this.restLength * 0.5);
    const eqCenterHeight = this.wheelRadius + this.restLength - eqComp - 0.16;
    this.position.copy(pos).addScaledVector(u, eqCenterHeight);

    this.prevPosition.copy(this.position);
    this.prevQuaternion.copy(this.quaternion);

    this.velocity.set(0, 0, 0);
    this.angularVelocity.set(0, 0, 0);
    this.forceAccum.set(0, 0, 0);
    this.torqueAccum.set(0, 0, 0);
    this.steerAngle = 0;
    this.driftBlend = 0;
    this.boostTimer = 0;
    this.currentGear = 1;
    this.prevGear = 1;
    this.shiftDipTimer = 0;
    this.rpm = 1200;
    this.prevCompressions.fill(eqComp);
    this.wheelHitPositions.fill(null);
    this.wheelHitNormals.fill(null);

    const normComp = eqComp / this.restLength;
    this.lastTelemetry = {
      speedKmh: 0,
      forwardSpeed: 0,
      rpm: 1200,
      gear: 1,
      groundedCount: 4,
      isDrifting: false,
      driftIntensity: 0,
      isBoosting: false,
      isAirBraking: false,
      steerAngle: 0,
      slipAngle: 0,
      wheelCompressions: [normComp, normComp, normComp, normComp],
      wheelHitPositions: [null, null, null, null],
      wheelHitNormals: [null, null, null, null],
    };
  }

  /**
   * Immediately clears all residual linear/angular velocity and drive forces so GO! launch starts from exact zero.
   */
  public freezeAtRest(): void {
    this.velocity.set(0, 0, 0);
    this.angularVelocity.set(0, 0, 0);
    this.forceAccum.set(0, 0, 0);
    this.torqueAccum.set(0, 0, 0);
    this.driftBlend = 0;
    this.boostTimer = 0;
    this.prevPosition.copy(this.position);
    this.prevQuaternion.copy(this.quaternion);
  }

  /**
   * Captures a deep-cloned full physics snapshot for Practice Mode Quicksave (G).
   */
  public captureState(): VehiclePhysicsSnapshot {
    const cloneNullableVecs = (arr: (THREE.Vector3 | null)[]): (THREE.Vector3 | null)[] =>
      arr.map((v) => (v ? v.clone() : null));

    return {
      position: this.position.clone(),
      quaternion: this.quaternion.clone(),
      velocity: this.velocity.clone(),
      angularVelocity: this.angularVelocity.clone(),
      prevCompressions: [
        this.prevCompressions[0],
        this.prevCompressions[1],
        this.prevCompressions[2],
        this.prevCompressions[3],
      ],
      wheelHitPositions: cloneNullableVecs(this.wheelHitPositions),
      wheelHitNormals: cloneNullableVecs(this.wheelHitNormals),
      steerAngle: this.steerAngle,
      driftBlend: this.driftBlend,
      boostTimer: this.boostTimer,
      currentGear: this.currentGear,
      prevGear: this.prevGear,
      shiftDipTimer: this.shiftDipTimer,
      rpm: this.rpm,
      lastTelemetry: {
        ...this.lastTelemetry,
        wheelCompressions: [
          this.lastTelemetry.wheelCompressions[0],
          this.lastTelemetry.wheelCompressions[1],
          this.lastTelemetry.wheelCompressions[2],
          this.lastTelemetry.wheelCompressions[3],
        ],
        wheelHitPositions: cloneNullableVecs(this.lastTelemetry.wheelHitPositions),
        wheelHitNormals: cloneNullableVecs(this.lastTelemetry.wheelHitNormals),
      },
    };
  }

  /**
   * Restores an exact physics snapshot for Practice Mode Quickload (F) without altering tuning or other settings.
   */
  public restoreState(state: VehiclePhysicsSnapshot): void {
    const cloneNullableVecs = (arr: (THREE.Vector3 | null)[]): (THREE.Vector3 | null)[] =>
      arr.map((v) => (v ? v.clone() : null));

    this.position.copy(state.position);
    this.quaternion.copy(state.quaternion).normalize();
    this.velocity.copy(state.velocity);
    this.angularVelocity.copy(state.angularVelocity);

    // Sync previous transform so render interpolation snaps cleanly without ghost streaks
    this.prevPosition.copy(this.position);
    this.prevQuaternion.copy(this.quaternion);

    this.forceAccum.set(0, 0, 0);
    this.torqueAccum.set(0, 0, 0);

    for (let i = 0; i < 4; i++) {
      this.prevCompressions[i] = state.prevCompressions[i];
      this.wheelHitPositions[i] = state.wheelHitPositions[i] ? state.wheelHitPositions[i]!.clone() : null;
      this.wheelHitNormals[i] = state.wheelHitNormals[i] ? state.wheelHitNormals[i]!.clone() : null;
    }

    this.steerAngle = state.steerAngle;
    this.driftBlend = state.driftBlend;
    this.boostTimer = state.boostTimer;
    this.currentGear = state.currentGear;
    this.prevGear = state.prevGear;
    this.shiftDipTimer = state.shiftDipTimer;
    this.rpm = state.rpm;

    this.lastTelemetry = {
      ...state.lastTelemetry,
      wheelCompressions: [
        state.lastTelemetry.wheelCompressions[0],
        state.lastTelemetry.wheelCompressions[1],
        state.lastTelemetry.wheelCompressions[2],
        state.lastTelemetry.wheelCompressions[3],
      ],
      wheelHitPositions: cloneNullableVecs(state.lastTelemetry.wheelHitPositions),
      wheelHitNormals: cloneNullableVecs(state.lastTelemetry.wheelHitNormals),
    };
  }

  public snapshotPrevious(): void {
    this.prevPosition.copy(this.position);
    this.prevQuaternion.copy(this.quaternion);
  }

  public getInterpolatedTransform(alpha: number, outPos: THREE.Vector3, outQuat: THREE.Quaternion): void {
    outPos.lerpVectors(this.prevPosition, this.position, alpha);
    outQuat.slerpQuaternions(this.prevQuaternion, this.quaternion, alpha);
  }

  public step(
    dt: number,
    input: InputState,
    collider: TrackCollider,
    lockMode: VehicleLockMode = 'none'
  ): void {
    this.snapshotPrevious();

    // 3-2-1 Countdown Freeze: hard-lock velocity & angular velocity without applying brake/reverse thrust!
    if (lockMode === 'countdown_freeze') {
      this.velocity.set(0, 0, 0);
      this.angularVelocity.set(0, 0, 0);
      this.forceAccum.set(0, 0, 0);
      this.torqueAccum.set(0, 0, 0);
      this.steerAngle = 0;
      this.driftBlend = 0;
      this.boostTimer = 0;
      this.currentGear = 1;
      this.prevGear = 1;
      this.rpm = 1200;
      const eqComp = THREE.MathUtils.clamp(
        (this.mass * this.gravity * this.tuning.gravityScale) / (4 * this.springK),
        0.04,
        this.restLength * 0.5
      );
      this.prevCompressions.fill(eqComp);
      const normComp = eqComp / this.restLength;
      this.lastTelemetry = {
        speedKmh: 0,
        forwardSpeed: 0,
        rpm: 1200,
        gear: 1,
        groundedCount: 4,
        isDrifting: false,
        driftIntensity: 0,
        isBoosting: false,
        isAirBraking: false,
        steerAngle: 0,
        slipAngle: 0,
        wheelCompressions: [normComp, normComp, normComp, normComp],
        wheelHitPositions: [...this.wheelHitPositions],
        wheelHitNormals: [...this.wheelHitNormals],
      };
      return;
    }

    const activeInput: InputState =
      lockMode === 'finish_park' ? { throttle: 0, brake: 0, steer: 0 } : input;

    // Local basis vectors in world space
    this.forward.set(0, 0, -1).applyQuaternion(this.quaternion).normalize();
    this.right.set(1, 0, 0).applyQuaternion(this.quaternion).normalize();
    this.up.set(0, 1, 0).applyQuaternion(this.quaternion).normalize();

    const speed = this.velocity.length();
    const forwardSpeed = this.velocity.dot(this.forward);
    const lateralSpeed = this.velocity.dot(this.right);
    const speedKmh = speed * 3.6;

    // Speed-sensitive steering angle limit scaled by real-time Steering Sensitivity tuning
    const effTopSpeed = this.tuning.topSpeed * this.endlessSpeedScale;
    const speedFactor = THREE.MathUtils.clamp(Math.abs(forwardSpeed) / (85 * effTopSpeed), 0, 1);
    const maxSteer = Math.min(
      0.78,
      THREE.MathUtils.lerp(0.56, 0.22, Math.pow(speedFactor, 0.85)) * this.tuning.steeringSensitivity
    );
    const targetSteer = activeInput.steer * maxSteer;
    const steerRateScale = 0.7 + 0.3 * this.tuning.steeringSensitivity;
    const steerRate = (Math.abs(targetSteer) > Math.abs(this.steerAngle) ? 8.5 : 11.5) * steerRateScale;
    this.steerAngle = THREE.MathUtils.lerp(this.steerAngle, targetSteer, Math.min(1, steerRate * dt));

    const effGravity = this.gravity * this.tuning.gravityScale;
    this.forceAccum.set(0, -this.mass * effGravity, 0);
    this.torqueAccum.set(0, 0, 0);

    // 4-wheel Raycast Suspension (lifted roof-high origin + negative tolerance so deep slam landings never miss!)
    let groundedCount = 0;
    let boostTriggeredThisStep = false;
    const avgNormal = new THREE.Vector3();
    const compressions: [number, number, number, number] = [0, 0, 0, 0];
    const suspForces = [0, 0, 0, 0];

    this.rayDir.copy(this.up).negate();
    const maxRayDist = RAY_ORIGIN_LIFT + this.restLength + this.wheelRadius;

    for (let i = 0; i < 4; i++) {
      const mount = WHEEL_MOUNTS[i];
      this.rayOrigin
        .copy(mount.localPos)
        .applyQuaternion(this.quaternion)
        .add(this.position)
        .addScaledVector(this.up, RAY_ORIGIN_LIFT);

      if (collider.raycast(this.rayOrigin, this.rayDir, maxRayDist, MASK_GROUND, this.rayHit, -0.8)) {
        groundedCount++;
        avgNormal.add(this.rayHit.normal);

        const trueDist = this.rayHit.distance - RAY_ORIGIN_LIFT;
        const currentLen = trueDist - this.wheelRadius;
        const comp = THREE.MathUtils.clamp(this.restLength - currentLen, 0, this.restLength * 1.45);
        compressions[i] = Math.min(1.15, comp / this.restLength);

        const compVel = (comp - this.prevCompressions[i]) / dt;
        this.prevCompressions[i] = comp;

        const damper = compVel >= 0 ? this.bumpDamper : this.reboundDamper;
        // Progressive bump stop above 80% travel absorbs heavy jump slams smoothly
        const bumpStop = comp > this.restLength * 0.8 ? (comp - this.restLength * 0.8) * 115000 : 0;
        const springForce = THREE.MathUtils.clamp(comp * this.springK + compVel * damper + bumpStop, 0, 72000);
        suspForces[i] = springForce;

        this.wheelHitPositions[i] = this.rayHit.point.clone();
        this.wheelHitNormals[i] = this.rayHit.normal.clone();

        if (this.rayHit.surfaceType === 'boost') {
          boostTriggeredThisStep = true;
        }
      } else {
        this.prevCompressions[i] = 0;
        compressions[i] = 0;
        this.wheelHitPositions[i] = null;
        this.wheelHitNormals[i] = null;
      }
    }

    if (boostTriggeredThisStep) {
      this.boostTimer = Math.max(this.boostTimer, 0.95);
    } else if (this.boostTimer > 0) {
      this.boostTimer = Math.max(0, this.boostTimer - dt);
    }

    // Tech Drift state machine
    const canDrift =
      groundedCount >= 2 &&
      forwardSpeed > 24.0 &&
      activeInput.brake > 0.45 &&
      Math.abs(activeInput.steer) > 0.18;

    if (canDrift) {
      this.driftBlend = Math.min(1, this.driftBlend + dt * 5.2);
    } else {
      // Rapid crisp recovery when releasing brake
      this.driftBlend = Math.max(0, this.driftBlend - dt * 4.2);
    }

    const isDrifting = this.driftBlend > 0.3;

    // Apply Suspension + Anti-Roll + Tire Forces per grounded wheel
    if (groundedCount > 0) {
      avgNormal.normalize();

      // Front and Rear Anti-Roll Bars for crisp Trackmania cornering stability
      const antiRollFront = (compressions[0] - compressions[1]) * this.antiRollK;
      const antiRollRear = (compressions[2] - compressions[3]) * this.antiRollK;
      suspForces[0] = Math.max(0, suspForces[0] + antiRollFront);
      suspForces[1] = Math.max(0, suspForces[1] - antiRollFront);
      suspForces[2] = Math.max(0, suspForces[2] + antiRollRear);
      suspForces[3] = Math.max(0, suspForces[3] - antiRollRear);

      for (let i = 0; i < 4; i++) {
        if (!this.wheelHitPositions[i] || !this.wheelHitNormals[i]) continue;
        const mount = WHEEL_MOUNTS[i];
        const hitN = this.wheelHitNormals[i]!;

        // World attachment vector relative to COM
        this.rVec.copy(mount.localPos).applyQuaternion(this.quaternion);

        // Apply spring force along surface normal (prevents lateral slope creep on flat ground, supports banked bowls)
        const nDotUp = Math.max(0.25, hitN.dot(this.up));
        this.tmpForce.copy(hitN).multiplyScalar(suspForces[i] * nDotUp);
        this.forceAccum.add(this.tmpForce);
        this.tmpTorque.crossVectors(this.rVec, this.tmpForce);
        this.torqueAccum.add(this.tmpTorque);

        // Compute contact velocity: v + omega x r
        this.wheelVel.crossVectors(this.angularVelocity, this.rVec).add(this.velocity);

        // Tire forward direction projected onto road plane
        this.longDir.copy(this.forward);
        if (mount.isFront) {
          // Steer front wheels around car up axis (note: positive steer = right turn = negative yaw around +Y)
          this.longDir.applyAxisAngle(this.up, -this.steerAngle);
        }
        this.longDir.addScaledVector(hitN, -this.longDir.dot(hitN)).normalize();
        this.latDir.crossVectors(this.longDir, hitN).normalize();

        const vLong = this.wheelVel.dot(this.longDir);
        const vLat = this.wheelVel.dot(this.latDir);

        // Tire lateral grip force: high precision in normal grip, controlled slip in Tech Drift (scaled by Drift Grip tuning)
        const loadFactor = THREE.MathUtils.clamp(suspForces[i] / (this.mass * effGravity * 0.25), 0.55, 1.55);
        let latGrip = mount.isFront ? 10.8 : 11.4;
        if (isDrifting) {
          const frontDriftGrip = 7.6 * (0.75 + 0.25 * this.tuning.driftGrip);
          const rearDriftGrip = 3.8 * this.tuning.driftGrip;
          latGrip = mount.isFront
            ? THREE.MathUtils.lerp(10.8, frontDriftGrip, this.driftBlend)
            : THREE.MathUtils.lerp(11.4, rearDriftGrip, this.driftBlend);
        }

        // Prevent spin-out during drift by clamping extreme slip
        let latForce = -vLat * this.mass * 0.25 * latGrip * loadFactor;
        const maxLatForce = isDrifting
          ? (mount.isFront ? 6400 : 3900 * this.tuning.driftGrip) * loadFactor
          : 9800 * loadFactor;
        latForce = THREE.MathUtils.clamp(latForce, -maxLatForce, maxLatForce);

        this.tmpForce.copy(this.latDir).multiplyScalar(latForce);
        this.forceAccum.add(this.tmpForce);
        this.tmpTorque.crossVectors(this.rVec, this.tmpForce);
        this.torqueAccum.add(this.tmpTorque);

        // Longitudinal Drive / Brake / Reverse Force (AWD scaled by Top Speed tuning)
        let longForce = 0;
        if (lockMode === 'finish_park') {
          // Pure deceleration braking after crossing Finish — NEVER engages Reverse gear
          if (Math.abs(forwardSpeed) > 0.35) {
            longForce -= Math.sign(forwardSpeed) * 6200;
          }
        } else {
          if (activeInput.throttle > 0.05) {
            const topSpeedRef = 80.5 * effTopSpeed;
            const accelCurve = THREE.MathUtils.clamp(1 - Math.max(0, forwardSpeed) / topSpeedRef, 0.16, 1.0);
            const driveScale = 0.85 + 0.15 * effTopSpeed;
            longForce += activeInput.throttle * 4600 * driveScale * (0.45 + 0.85 * accelCurve);
          }

          if (activeInput.brake > 0.05) {
            if (forwardSpeed > 1.2) {
              // Braking; lighter longitudinal drag while holding tech drift so you carry exit speed!
              const brakeScale = isDrifting ? 0.35 : 1.0;
              longForce -= activeInput.brake * 6200 * brakeScale;
            } else {
              // Reverse gear (up to ~75 km/h)
              const revFade = THREE.MathUtils.clamp(1 - Math.max(0, -forwardSpeed) / 21, 0, 1);
              longForce -= activeInput.brake * 3400 * revFade;
            }
          }

          // Coasting rolling resistance
          if (activeInput.throttle < 0.05 && activeInput.brake < 0.05) {
            longForce -= vLong * 38;
          }
        }

        this.tmpForce.copy(this.longDir).multiplyScalar(longForce);
        this.forceAccum.add(this.tmpForce);
        // Apply drive force slightly closer to COM height to keep pitch crisp & controllable
        const driveR = this.rVec.clone().multiplyScalar(0.45);
        this.tmpTorque.crossVectors(driveR, this.tmpForce);
        this.torqueAccum.add(this.tmpTorque);
      }

      // Boost Pad surge (pushes past normal top speed up to ~350 km/h * topSpeed)
      if (this.boostTimer > 0) {
        const boostFade = THREE.MathUtils.clamp(1 - Math.max(0, forwardSpeed) / (98 * effTopSpeed), 0.15, 1.0);
        const roadFwd = this.forward.clone().addScaledVector(avgNormal, -this.forward.dot(avgNormal)).normalize();
        this.forceAccum.addScaledVector(roadFwd, 21500 * boostFade);
      }

      // Downforce increases stability through high-speed sweepers and banked bowls
      const downforce = 0.72 * speed * speed;
      this.forceAccum.addScaledVector(avgNormal, -downforce);

      // Yaw control enhancement: crisp turn-in & drift tail kick + anti-spin slip-angle cap
      const yawRate = this.angularVelocity.dot(this.up);
      if (isDrifting) {
        // Compute current drift slip angle and cap yaw kick so tail slides cleanly (~22°-30°) without spinning out
        const curSlip = Math.atan2(lateralSpeed, Math.max(8, forwardSpeed));
        const desiredSlipSign = -activeInput.steer; // steering right (+1) -> car drifts with +Yaw? wait: right turn = -Yaw, left lateral velocity
        const slipMagnitude = Math.abs(curSlip);
        const slipFactor = THREE.MathUtils.clamp(1 - (slipMagnitude - 0.25) / 0.35, -0.35, 1.0);
        const targetYaw = desiredSlipSign * 1.45 * slipFactor;
        const yawDiff = targetYaw - yawRate;
        this.torqueAccum.addScaledVector(this.up, yawDiff * 1950 * this.driftBlend);
      } else {
        // Strong yaw damping when steering straight at 300+ km/h
        const steerSign = Math.abs(activeInput.steer) < 0.05 ? 3600 : 1250;
        this.torqueAccum.addScaledVector(this.up, -yawRate * steerSign);
      }

      // Gentle chassis roll/pitch damping while grounded
      const pitchRate = this.angularVelocity.dot(this.right);
      const rollRate = this.angularVelocity.dot(this.forward);
      this.torqueAccum.addScaledVector(this.right, -pitchRate * 1450);
      this.torqueAccum.addScaledVector(this.forward, -rollRate * 1100);
    } else {
      // Airborne behavior + Air Brake!
      if (this.boostTimer > 0) {
        this.forceAccum.addScaledVector(this.forward, 8500);
      }

      const isAirBraking = activeInput.brake > 0.2;
      if (isAirBraking) {
        // Air Brake: heavy pitch & roll damping + gentle nose leveling for clean 4-wheel catch-ramp landings
        const pitchRate = this.angularVelocity.dot(this.right);
        const rollRate = this.angularVelocity.dot(this.forward);
        const yawRate = this.angularVelocity.dot(this.up);
        this.torqueAccum.addScaledVector(this.right, -pitchRate * 5600);
        this.torqueAccum.addScaledVector(this.forward, -rollRate * 3800);
        this.torqueAccum.addScaledVector(this.up, -yawRate * 2400);

        // Nudge nose slightly down (~ -7 deg) to match catch landing slope
        const targetPitchY = -0.12;
        const noseError = targetPitchY - this.forward.y;
        this.torqueAccum.addScaledVector(this.right, noseError * 3600);
      } else {
        // Light natural aero stabilization in flight
        this.torqueAccum.addScaledVector(this.angularVelocity, -420);
      }
    }

    // Quadratic Aerodynamic Drag (inversely scaled with topSpeed^2 so top speed tuning scales true ceiling)
    const dragCoeff = 0.24 / (effTopSpeed * effTopSpeed);
    const aeroDrag = dragCoeff * speed * speed + 1.8 * speed;
    if (speed > 0.01) {
      this.forceAccum.addScaledVector(this.velocity, -aeroDrag / speed);
    }

    // Semi-implicit Euler integration for linear motion + Continuous Swept Anti-Tunneling
    const stepStartPos = this.position.clone();
    const stepStartBottom = stepStartPos.clone().addScaledVector(this.up, -0.3);

    // Idle Anti-Rollback & Finish Standstill Hold:
    // When grounded with no throttle/brake input and speed < 1.2 km/h, hold motionless (0 KM/H)
    // so micro-slopes or suspension settle NEVER cause rollback on the starting line!
    const isIdleHold =
      groundedCount >= 2 &&
      activeInput.throttle < 0.05 &&
      activeInput.brake < 0.05 &&
      this.boostTimer <= 0 &&
      (speedKmh < 1.2 || (lockMode === 'finish_park' && speedKmh < 1.6));

    if (isIdleHold) {
      this.velocity.set(0, 0, 0);
      this.angularVelocity.multiplyScalar(0.5);
    } else {
      this.velocity.addScaledVector(this.forceAccum, this.invMass * dt);
      this.position.addScaledVector(this.velocity, dt);
    }

    // Swept segment check (prevPos -> nextPos) prevents high-speed slam landings from ever tunneling through the track
    const stepEndBottom = this.position.clone().addScaledVector(this.up, -0.3);
    const sweptHit: RaycastHit = {
      hit: false,
      distance: 0,
      point: new THREE.Vector3(),
      normal: new THREE.Vector3(),
      surfaceType: 'road',
    };
    const piercedCenter = collider.sweepSegment(stepStartPos, this.position, MASK_GROUND, sweptHit);
    const piercedBottom = !piercedCenter && collider.sweepSegment(stepStartBottom, stepEndBottom, MASK_GROUND, sweptHit);

    if (piercedCenter || piercedBottom) {
      // Pull car back strictly above road surface with minimum chassis clearance
      this.position.copy(sweptHit.point).addScaledVector(sweptHit.normal, 0.52);
      const vn = this.velocity.dot(sweptHit.normal);
      if (vn < 0) {
        // Clear downward penetration velocity with tiny controlled cushion
        this.velocity.addScaledVector(sweptHit.normal, -vn * 1.05);
      }
      // Damp landing impact pitch/roll & preload suspension compression smoothly
      this.angularVelocity.multiplyScalar(0.55);
      this.prevCompressions.fill(this.restLength * 0.85);
      if (sweptHit.surfaceType === 'boost') {
        this.boostTimer = Math.max(this.boostTimer, 0.95);
      }
    }

    // Semi-implicit Euler integration for angular motion using body-frame inertia tensor
    this.rotMat.makeRotationFromQuaternion(this.quaternion);
    this.rotMatInv.copy(this.rotMat).transpose();
    const torqueLocal = this.torqueAccum.clone().applyMatrix4(this.rotMatInv);
    const alphaLocal = new THREE.Vector3(
      torqueLocal.x * this.invInertiaLocal.x,
      torqueLocal.y * this.invInertiaLocal.y,
      torqueLocal.z * this.invInertiaLocal.z
    );
    const alphaWorld = alphaLocal.applyMatrix4(this.rotMat);
    this.angularVelocity.addScaledVector(alphaWorld, dt);

    const angSpeed = this.angularVelocity.length();
    if (angSpeed > 1e-6) {
      const axis = this.angularVelocity.clone().divideScalar(angSpeed);
      const dq = new THREE.Quaternion().setFromAxisAngle(axis, angSpeed * dt);
      this.quaternion.premultiply(dq).normalize();
    }

    // Recompute basis after angular step for accurate wall & chassis-floor containment
    this.forward.set(0, 0, -1).applyQuaternion(this.quaternion).normalize();
    this.right.set(1, 0, 0).applyQuaternion(this.quaternion).normalize();
    this.up.set(0, 1, 0).applyQuaternion(this.quaternion).normalize();

    // Wall collision resolution against Stadium guardrails (banked true inward normal)
    this.wallGlideTangent.set(0, 0, 0);
    const hitWall = collider.resolveWallCollision(
      this.position,
      this.velocity,
      this.angularVelocity,
      this.right,
      this.forward,
      this.up,
      this.endlessWallGlide,
      this.endlessWallGlide ? this.wallGlideTangent : undefined
    );
    if (hitWall) {
      // Gently align chassis upright toward road normal (or world up) during guardrail rubs
      const targetUp = groundedCount > 0 ? avgNormal : new THREE.Vector3(0, 1, 0);
      const uprightAxis = new THREE.Vector3().crossVectors(this.up, targetUp);
      const tiltSin = uprightAxis.length();
      if (tiltSin > 0.08) {
        const alignQuat = new THREE.Quaternion().setFromAxisAngle(
          uprightAxis.divideScalar(tiltSin),
          Math.min(0.14, tiltSin * 0.25)
        );
        this.quaternion.premultiply(alignQuat).normalize();
        this.forward.set(0, 0, -1).applyQuaternion(this.quaternion).normalize();
        this.right.set(1, 0, 0).applyQuaternion(this.quaternion).normalize();
        this.up.set(0, 1, 0).applyQuaternion(this.quaternion).normalize();
      }

      // Endless-only wall glide: gently align vehicle nose yaw toward guardrail tangent
      if (this.endlessWallGlide && this.wallGlideTangent.lengthSq() > 0.5) {
        const fwdHoriz = new THREE.Vector3(this.forward.x, 0, this.forward.z);
        if (fwdHoriz.lengthSq() > 1e-4) {
          fwdHoriz.normalize();
          const crossY = fwdHoriz.x * this.wallGlideTangent.z - fwdHoriz.z * this.wallGlideTangent.x;
          const dotH = THREE.MathUtils.clamp(fwdHoriz.dot(this.wallGlideTangent), -1, 1);
          if (dotH > 0.35) {
            const yawErr = Math.atan2(-crossY, dotH);
            const yawStep = THREE.MathUtils.clamp(yawErr * 0.18, -0.06, 0.06);
            if (Math.abs(yawStep) > 1e-4) {
              const yawQuat = new THREE.Quaternion().setFromAxisAngle(this.up, yawStep);
              this.quaternion.premultiply(yawQuat).normalize();
              this.forward.set(0, 0, -1).applyQuaternion(this.quaternion).normalize();
              this.right.set(1, 0, 0).applyQuaternion(this.quaternion).normalize();
              this.up.set(0, 1, 0).applyQuaternion(this.quaternion).normalize();
            }
          }
        }
      }
    }

    // 5-Point Rigid Chassis Bottom Support (tilt-independent signed-distance penetration resolution)
    // Guarantees tilted cars on banked turns or curbs can NEVER slip underneath the track deck!
    const probeWorld = new THREE.Vector3();
    const probeNormal = new THREE.Vector3();
    const bestNormal = new THREE.Vector3();

    for (let iter = 0; iter < 2; iter++) {
      let maxDepth = 0;
      for (let i = 0; i < CHASSIS_BOTTOM_PROBES.length; i++) {
        probeWorld.copy(CHASSIS_BOTTOM_PROBES[i]).applyQuaternion(this.quaternion).add(this.position);
        const depth = collider.resolveChassisGroundPenetration(probeWorld, CHASSIS_MIN_CLEARANCE, probeNormal);
        if (depth > maxDepth) {
          maxDepth = depth;
          bestNormal.copy(probeNormal);
        }
      }

      if (maxDepth <= 0) break;

      // Rigidly push car out along track surface normal
      this.position.addScaledVector(bestNormal, maxDepth);

      // Remove inward velocity component into track while preserving tangential slide
      const vn = this.velocity.dot(bestNormal);
      if (vn < 0) {
        this.velocity.addScaledVector(bestNormal, -vn * 1.06);
        this.velocity.multiplyScalar(0.996);
      }

      // Gently self-right tilted chassis back onto its 4 wheels relative to road normal
      const rightingAxis = new THREE.Vector3().crossVectors(this.up, bestNormal);
      const sinTilt = rightingAxis.length();
      if (sinTilt > 0.06) {
        const corrQuat = new THREE.Quaternion().setFromAxisAngle(
          rightingAxis.divideScalar(sinTilt),
          Math.min(0.14, sinTilt * 0.3)
        );
        this.quaternion.premultiply(corrQuat).normalize();
        this.up.set(0, 1, 0).applyQuaternion(this.quaternion).normalize();
      }
      this.angularVelocity.multiplyScalar(0.86);
    }

    const finalSpeed = this.velocity.length();
    const finalForwardSpeed = this.velocity.dot(this.forward);
    const finalLateralSpeed = this.velocity.dot(this.right);
    const finalSpeedKmh = isIdleHold ? 0 : finalSpeed * 3.6;

    // Update 5-speed automatic gear & RPM model for HUD & procedural engine audio
    this.updateGearAndRpm(dt, isIdleHold ? 0 : finalForwardSpeed, activeInput.throttle);

    const slipAngle = finalSpeed > 2 ? Math.atan2(finalLateralSpeed, Math.abs(finalForwardSpeed) + 0.5) : 0;

    this.lastTelemetry = {
      speedKmh: finalSpeedKmh,
      forwardSpeed: isIdleHold ? 0 : finalForwardSpeed,
      rpm: this.rpm,
      gear: this.currentGear,
      groundedCount,
      isDrifting,
      driftIntensity: isDrifting ? this.driftBlend : 0,
      isBoosting: this.boostTimer > 0,
      isAirBraking: groundedCount === 0 && activeInput.brake > 0.2,
      steerAngle: this.steerAngle,
      slipAngle,
      wheelCompressions: compressions,
      wheelHitPositions: [...this.wheelHitPositions],
      wheelHitNormals: [...this.wheelHitNormals],
    };
  }

  private updateGearAndRpm(dt: number, forwardSpeed: number, throttle: number): void {
    const absKmh = Math.abs(forwardSpeed) * 3.6;
    const totalKmh = this.velocity.length() * 3.6;

    if (forwardSpeed < -1.5 && totalKmh < 85) {
      this.currentGear = 'R';
      this.rpm = THREE.MathUtils.clamp(1600 + (absKmh / 75) * 6200, 1400, 8200);
    } else {
      // Gear thresholds in km/h
      const thresholds = [0, 58, 112, 172, 232, 360];
      let g = 1;
      for (let i = 1; i <= 5; i++) {
        if (absKmh >= thresholds[i - 1]) g = i;
      }
      this.currentGear = g;

      if (this.currentGear !== this.prevGear) {
        this.shiftDipTimer = 0.085;
        this.prevGear = this.currentGear;
      }
      if (this.shiftDipTimer > 0) {
        this.shiftDipTimer = Math.max(0, this.shiftDipTimer - dt);
      }

      const low = thresholds[g - 1] * 0.72;
      const high = thresholds[g];
      const frac = THREE.MathUtils.clamp((absKmh - low) / Math.max(15, high - low), 0, 1);
      const targetRpm = 1400 + frac * 6800 + (this.boostTimer > 0 ? 700 : 0) + throttle * 450;
      const dippedTarget = this.shiftDipTimer > 0 ? targetRpm * 0.72 : targetRpm;
      this.rpm = THREE.MathUtils.lerp(this.rpm, THREE.MathUtils.clamp(dippedTarget, 1200, 8900), Math.min(1, dt * 18));
    }
  }

  public getTelemetry(): VehicleTelemetry {
    return this.lastTelemetry;
  }
}
