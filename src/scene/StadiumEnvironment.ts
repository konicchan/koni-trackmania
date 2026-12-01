import * as THREE from 'three';

function createGroundGridTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#cbe3f2';
  ctx.fillRect(0, 0, 512, 512);

  // Subtle turf/concrete checkerboard micro-variation
  ctx.fillStyle = '#c1dced';
  ctx.fillRect(0, 0, 256, 256);
  ctx.fillRect(256, 256, 256, 256);

  // Minor grid
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
  ctx.lineWidth = 2;
  for (let i = 0; i <= 512; i += 64) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i, 512);
    ctx.moveTo(0, i);
    ctx.lineTo(512, i);
    ctx.stroke();
  }

  // Major Stadium metric line
  ctx.strokeStyle = 'rgba(14, 116, 144, 0.25)';
  ctx.lineWidth = 4;
  ctx.strokeRect(0, 0, 512, 512);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(160, 160);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

export class StadiumEnvironment {
  public readonly group = new THREE.Group();
  public readonly sunLight: THREE.DirectionalLight;

  constructor(scene: THREE.Scene) {
    // Bright crisp daylight Stadium fog
    scene.fog = new THREE.Fog('#c8e8ff', 650, 2500);

    // Custom GLSL Bright Daylight Sky Dome with Sun Disc
    const skyGeo = new THREE.SphereGeometry(2400, 32, 20);
    const skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: {
        sunDir: { value: new THREE.Vector3(0.45, 0.65, -0.55).normalize() },
      },
      vertexShader: `
        varying vec3 vWorldDir;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldDir = normalize(position);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform vec3 sunDir;
        varying vec3 vWorldDir;
        void main() {
          vec3 dir = normalize(vWorldDir);
          float h = clamp(dir.y, 0.0, 1.0);
          vec3 horizon = vec3(0.76, 0.90, 0.99);
          vec3 mid = vec3(0.32, 0.68, 0.95);
          vec3 zenith = vec3(0.11, 0.40, 0.78);
          vec3 col = mix(horizon, mid, pow(h, 0.45));
          col = mix(col, zenith, pow(h, 1.2));

          float sunDot = max(dot(dir, sunDir), 0.0);
          col += vec3(1.0, 0.96, 0.85) * pow(sunDot, 16.0) * 0.28;
          col += vec3(1.0, 0.98, 0.92) * smoothstep(0.997, 0.9994, sunDot) * 1.4;
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    const skyDome = new THREE.Mesh(skyGeo, skyMat);
    this.group.add(skyDome);

    // Lighting
    const hemi = new THREE.HemisphereLight('#e0f2fe', '#64748b', 1.15);
    this.group.add(hemi);

    this.sunLight = new THREE.DirectionalLight('#fffbeb', 2.2);
    this.sunLight.position.set(140, 220, -160);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(2048, 2048);
    this.sunLight.shadow.camera.near = 20;
    this.sunLight.shadow.camera.far = 520;
    const d = 120;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.bias = -0.0005;
    this.group.add(this.sunLight);
    this.group.add(this.sunLight.target);

    // High-contrast ground reference grid plane at y = 0
    const groundGeo = new THREE.PlaneGeometry(4600, 4600);
    const groundMat = new THREE.MeshStandardMaterial({
      map: createGroundGridTexture(),
      roughness: 0.92,
      metalness: 0.02,
    });
    const ground = new THREE.Mesh(groundGeo, groundMat);
    ground.rotation.x = -Math.PI / 2;
    ground.position.set(80, 0, -560);
    ground.receiveShadow = true;
    this.group.add(ground);

    // Giant Futuristic Stadium Arena Frame circling the entire track
    this.buildArenaArchitecture();
    scene.add(this.group);
  }

  private buildArenaArchitecture(): void {
    const center = new THREE.Vector3(80, 0, -580);
    const radius = 1250;

    const steelMat = new THREE.MeshStandardMaterial({
      color: '#e2e8f0',
      roughness: 0.4,
      metalness: 0.55,
    });
    const darkSteelMat = new THREE.MeshStandardMaterial({
      color: '#334155',
      roughness: 0.5,
      metalness: 0.6,
    });
    const cyanGlowMat = new THREE.MeshBasicMaterial({ color: '#00e5ff' });

    // Outer stadium canopy ring
    const canopyGeo = new THREE.TorusGeometry(radius, 18, 8, 64);
    const canopy = new THREE.Mesh(canopyGeo, steelMat);
    canopy.rotation.x = Math.PI / 2;
    canopy.position.set(center.x, 190, center.z);
    this.group.add(canopy);

    // Inner glowing rim
    const glowRingGeo = new THREE.TorusGeometry(radius - 22, 2.8, 6, 64);
    const glowRing = new THREE.Mesh(glowRingGeo, cyanGlowMat);
    glowRing.rotation.x = Math.PI / 2;
    glowRing.position.set(center.x, 185, center.z);
    this.group.add(glowRing);

    // 16 Giant Stadium Rib Arches & Floodlight Masts
    const pillarGeo = new THREE.BoxGeometry(22, 210, 28);
    const mastGeo = new THREE.BoxGeometry(10, 270, 10);
    const lightHeadGeo = new THREE.BoxGeometry(36, 14, 10);

    for (let i = 0; i < 16; i++) {
      const angle = (i / 16) * Math.PI * 2;
      const x = center.x + Math.cos(angle) * radius;
      const z = center.z + Math.sin(angle) * radius;

      const pillar = new THREE.Mesh(pillarGeo, darkSteelMat);
      pillar.position.set(x, 105, z);
      pillar.lookAt(center.x, 105, center.z);
      this.group.add(pillar);

      if (i % 2 === 0) {
        const mast = new THREE.Mesh(mastGeo, steelMat);
        mast.position.set(x * 0.98 + center.x * 0.02, 135, z * 0.98 + center.z * 0.02);
        mast.lookAt(center.x, 135, center.z);
        this.group.add(mast);

        const head = new THREE.Mesh(lightHeadGeo, cyanGlowMat);
        head.position.set(x * 0.96 + center.x * 0.04, 265, z * 0.96 + center.z * 0.04);
        head.lookAt(center.x, 40, center.z);
        this.group.add(head);
      }
    }
  }

  public update(carPos: THREE.Vector3): void {
    // Keep directional shadow frustum centered near the player car for razor-sharp shadows everywhere
    this.sunLight.position.set(carPos.x + 110, carPos.y + 180, carPos.z - 120);
    this.sunLight.target.position.copy(carPos);
  }
}
