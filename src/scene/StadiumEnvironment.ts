import * as THREE from 'three';
import { TrackTheme } from '../track/TrackRegistry';

function createGroundGridTexture(
  baseColor: string,
  altColor: string,
  lineColor: string,
  majorColor: string
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = baseColor;
  ctx.fillRect(0, 0, 512, 512);

  // Subtle turf/concrete checkerboard micro-variation
  ctx.fillStyle = altColor;
  ctx.fillRect(0, 0, 256, 256);
  ctx.fillRect(256, 256, 256, 256);

  // Minor grid
  ctx.strokeStyle = lineColor;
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
  ctx.strokeStyle = majorColor;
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
  private readonly scene: THREE.Scene;
  private readonly hemiLight: THREE.HemisphereLight;
  private readonly skyMat: THREE.ShaderMaterial;
  private readonly groundMat: THREE.MeshStandardMaterial;
  private groundTex: THREE.CanvasTexture;
  private readonly arenaGlowMat: THREE.MeshBasicMaterial;
  private readonly sunOffsetDir = new THREE.Vector3(0.45, 0.65, -0.55).normalize();

  constructor(scene: THREE.Scene, initialTheme?: TrackTheme) {
    this.scene = scene;

    // Bright crisp daylight Stadium fog (updated dynamically by applyTheme)
    scene.fog = new THREE.Fog('#c8e8ff', 650, 2500);

    // Custom GLSL Sky Dome with Sun Disc & theme-driven palette
    const skyGeo = new THREE.SphereGeometry(2400, 32, 20);
    this.skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: {
        sunDir: { value: new THREE.Vector3(0.45, 0.65, -0.55).normalize() },
        skyHorizon: { value: new THREE.Color('#c2e6fc') },
        skyMid: { value: new THREE.Color('#52adf2') },
        skyZenith: { value: new THREE.Color('#1c66c7') },
        sunCol: { value: new THREE.Color('#fffbeb') },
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
        uniform vec3 skyHorizon;
        uniform vec3 skyMid;
        uniform vec3 skyZenith;
        uniform vec3 sunCol;
        varying vec3 vWorldDir;
        void main() {
          vec3 dir = normalize(vWorldDir);
          float h = clamp(dir.y, 0.0, 1.0);
          vec3 col = mix(skyHorizon, skyMid, pow(h, 0.45));
          col = mix(col, skyZenith, pow(h, 1.2));

          float sunDot = max(dot(dir, sunDir), 0.0);
          col += sunCol * pow(sunDot, 16.0) * 0.28;
          col += mix(sunCol, vec3(1.0), 0.35) * smoothstep(0.997, 0.9994, sunDot) * 1.4;
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    const skyDome = new THREE.Mesh(skyGeo, this.skyMat);
    this.group.add(skyDome);

    // Lighting
    this.hemiLight = new THREE.HemisphereLight('#e0f2fe', '#64748b', 1.15);
    this.group.add(this.hemiLight);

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
    this.groundTex = createGroundGridTexture(
      '#cbe3f2',
      '#c1dced',
      'rgba(255, 255, 255, 0.45)',
      'rgba(14, 116, 144, 0.25)'
    );
    this.groundMat = new THREE.MeshStandardMaterial({
      map: this.groundTex,
      roughness: 0.92,
      metalness: 0.02,
    });
    const ground = new THREE.Mesh(groundGeo, this.groundMat);
    ground.rotation.x = -Math.PI / 2;
    ground.position.set(80, 0, -560);
    ground.receiveShadow = true;
    this.group.add(ground);

    this.arenaGlowMat = new THREE.MeshBasicMaterial({ color: '#00e5ff' });

    // Giant Futuristic Stadium Arena Frame circling the entire track
    this.buildArenaArchitecture();
    scene.add(this.group);

    if (initialTheme) {
      this.applyTheme(initialTheme);
    }
  }

  public applyTheme(theme: TrackTheme): void {
    this.scene.fog = new THREE.Fog(theme.fogColor, theme.fogNear, theme.fogFar);

    this.sunOffsetDir.set(theme.sunDir[0], theme.sunDir[1], theme.sunDir[2]).normalize();
    this.skyMat.uniforms.sunDir.value.copy(this.sunOffsetDir);
    this.skyMat.uniforms.skyHorizon.value.set(theme.skyHorizon);
    this.skyMat.uniforms.skyMid.value.set(theme.skyMid);
    this.skyMat.uniforms.skyZenith.value.set(theme.skyZenith);
    this.skyMat.uniforms.sunCol.value.set(theme.sunColor);

    this.hemiLight.color.set(theme.hemiSky);
    this.hemiLight.groundColor.set(theme.hemiGround);
    this.hemiLight.intensity = theme.hemiIntensity;

    this.sunLight.color.set(theme.sunColor);
    this.sunLight.intensity = theme.sunIntensity;

    this.arenaGlowMat.color.set(theme.arenaGlow);

    const nextTex = createGroundGridTexture(
      theme.groundBase,
      theme.groundAlt,
      theme.groundLine,
      theme.groundMajor
    );
    this.groundMat.map = nextTex;
    this.groundMat.needsUpdate = true;
    this.groundTex.dispose();
    this.groundTex = nextTex;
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

    // Outer stadium canopy ring
    const canopyGeo = new THREE.TorusGeometry(radius, 18, 8, 64);
    const canopy = new THREE.Mesh(canopyGeo, steelMat);
    canopy.rotation.x = Math.PI / 2;
    canopy.position.set(center.x, 190, center.z);
    this.group.add(canopy);

    // Inner glowing rim
    const glowRingGeo = new THREE.TorusGeometry(radius - 22, 2.8, 6, 64);
    const glowRing = new THREE.Mesh(glowRingGeo, this.arenaGlowMat);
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

        const head = new THREE.Mesh(lightHeadGeo, this.arenaGlowMat);
        head.position.set(x * 0.96 + center.x * 0.04, 265, z * 0.96 + center.z * 0.04);
        head.lookAt(center.x, 40, center.z);
        this.group.add(head);
      }
    }
  }

  public update(carPos: THREE.Vector3): void {
    // Keep directional shadow frustum centered near the player car along active sun direction
    this.sunLight.position.set(
      carPos.x + this.sunOffsetDir.x * 240,
      carPos.y + Math.max(120, this.sunOffsetDir.y * 260),
      carPos.z + this.sunOffsetDir.z * 240
    );
    this.sunLight.target.position.copy(carPos);
  }
}
