import * as THREE from 'three';
import { StadiumTrack } from './StadiumTrack';
import { TrackSample } from '../types';

export interface TrackVisuals {
  group: THREE.Group;
  update: (dt: number) => void;
  flashCheckpoint: (cpIndex: number) => void;
  resetCheckpoints: () => void;
}

function createRoadTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;

  // Clean light-charcoal Stadium asphalt/concrete
  ctx.fillStyle = '#333b48';
  ctx.fillRect(0, 0, 512, 512);

  // Subtle surface grain
  for (let i = 0; i < 4000; i++) {
    const x = Math.random() * 512;
    const y = Math.random() * 512;
    const v = 45 + Math.floor(Math.random() * 24);
    ctx.fillStyle = `rgb(${v},${v + 5},${v + 12})`;
    ctx.fillRect(x, y, 2, 2);
  }

  // Stadium concrete longitudinal tile seams
  ctx.strokeStyle = 'rgba(20, 26, 36, 0.35)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(0, 256);
  ctx.lineTo(512, 256);
  ctx.moveTo(128, 0);
  ctx.lineTo(128, 512);
  ctx.moveTo(384, 0);
  ctx.lineTo(384, 512);
  ctx.stroke();

  // Crisp bright outer shoulder lines
  ctx.fillStyle = '#f1f5f9';
  ctx.fillRect(10, 0, 12, 512);
  ctx.fillRect(490, 0, 12, 512);

  // Subtle inner cyan Stadium accent lines
  ctx.fillStyle = 'rgba(0, 229, 255, 0.35)';
  ctx.fillRect(28, 0, 4, 512);
  ctx.fillRect(480, 0, 4, 512);

  // Center dashed guide line
  ctx.fillStyle = 'rgba(226, 232, 240, 0.55)';
  ctx.fillRect(252, 24, 8, 176);
  ctx.fillRect(252, 280, 8, 176);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function createCurbTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#e11d48';
  ctx.fillRect(0, 0, 128, 128);
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(0, 128, 128, 128);

  // Inner edge shadow
  ctx.fillStyle = 'rgba(15, 23, 42, 0.2)';
  ctx.fillRect(0, 0, 14, 256);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function createBoostTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#062c3a';
  ctx.fillRect(0, 0, 256, 256);

  // Glowing cyan chevrons pointing forward (-V / up in canvas)
  ctx.fillStyle = '#00f5ff';
  for (let row = 0; row < 2; row++) {
    const yOff = row * 128;
    ctx.beginPath();
    ctx.moveTo(28, yOff + 104);
    ctx.lineTo(128, yOff + 24);
    ctx.lineTo(228, yOff + 104);
    ctx.lineTo(228, yOff + 70);
    ctx.lineTo(128, yOff - 10);
    ctx.lineTo(28, yOff + 70);
    ctx.closePath();
    ctx.fill();
  }

  // Side neon rails
  ctx.fillStyle = '#38bdf8';
  ctx.fillRect(0, 0, 14, 256);
  ctx.fillRect(242, 0, 14, 256);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function createCheckerTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 64;
  const ctx = canvas.getContext('2d')!;
  const size = 16;
  for (let y = 0; y < 64; y += size) {
    for (let x = 0; x < 256; x += size) {
      ctx.fillStyle = ((x / size + y / size) % 2 === 0) ? '#f8fafc' : '#0f172a';
      ctx.fillRect(x, y, size, size);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function buildRibbon(
  samples: TrackSample[],
  startIdx: number,
  endIdx: number,
  leftOffsetFn: (s: TrackSample) => number,
  rightOffsetFn: (s: TrackSample) => number,
  heightLeftFn: (s: TrackSample) => number,
  heightRightFn: (s: TrackSample) => number,
  uvScaleV: number,
  filterFn?: (a: TrackSample, b: TrackSample) => boolean
): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  let vIdx = 0;
  for (let i = startIdx; i < endIdx; i++) {
    const a = samples[i];
    const b = samples[i + 1];
    if (filterFn && !filterFn(a, b)) continue;

    const aL = a.pos
      .clone()
      .addScaledVector(a.right, leftOffsetFn(a))
      .addScaledVector(a.up, heightLeftFn(a));
    const aR = a.pos
      .clone()
      .addScaledVector(a.right, rightOffsetFn(a))
      .addScaledVector(a.up, heightRightFn(a));
    const bL = b.pos
      .clone()
      .addScaledVector(b.right, leftOffsetFn(b))
      .addScaledVector(b.up, heightLeftFn(b));
    const bR = b.pos
      .clone()
      .addScaledVector(b.right, rightOffsetFn(b))
      .addScaledVector(b.up, heightRightFn(b));

    positions.push(aL.x, aL.y, aL.z, aR.x, aR.y, aR.z, bL.x, bL.y, bL.z, bR.x, bR.y, bR.z);
    normals.push(
      a.up.x, a.up.y, a.up.z,
      a.up.x, a.up.y, a.up.z,
      b.up.x, b.up.y, b.up.z,
      b.up.x, b.up.y, b.up.z
    );
    uvs.push(0, a.s * uvScaleV, 1, a.s * uvScaleV, 0, b.s * uvScaleV, 1, b.s * uvScaleV);

    // CCW winding when looking from +up toward -up (since tangent = -Z, right = +X)
    indices.push(vIdx, vIdx + 1, vIdx + 2, vIdx + 1, vIdx + 3, vIdx + 2);
    vIdx += 4;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

export function buildTrackVisuals(track: StadiumTrack): TrackVisuals {
  const group = new THREE.Group();

  const roadTex = createRoadTexture();
  const curbTex = createCurbTexture();
  const boostTex = createBoostTexture();
  const checkerTex = createCheckerTexture();

  const roadMat = new THREE.MeshStandardMaterial({
    map: roadTex,
    roughness: 0.72,
    metalness: 0.08,
  });

  const boostMat = new THREE.MeshStandardMaterial({
    map: boostTex,
    emissive: new THREE.Color('#00d8ff'),
    emissiveMap: boostTex,
    emissiveIntensity: 1.45,
    roughness: 0.25,
    metalness: 0.2,
  });

  const curbMat = new THREE.MeshStandardMaterial({
    map: curbTex,
    roughness: 0.55,
    metalness: 0.05,
  });

  const wallMat = new THREE.MeshStandardMaterial({
    color: '#cbd5e1',
    roughness: 0.4,
    metalness: 0.35,
    side: THREE.DoubleSide,
  });

  const railAccentMat = new THREE.MeshStandardMaterial({
    color: '#0284c7',
    emissive: '#0284c7',
    emissiveIntensity: 0.35,
    roughness: 0.3,
    metalness: 0.5,
    side: THREE.DoubleSide,
  });

  const underbellyMat = new THREE.MeshStandardMaterial({
    color: '#1e293b',
    roughness: 0.65,
    metalness: 0.4,
    side: THREE.DoubleSide,
  });

  for (const [startIdx, endIdx] of track.sectionSampleRanges) {
    // 1. Main road deck
    const roadGeo = buildRibbon(
      track.samples,
      startIdx,
      endIdx,
      (s) => -s.halfWidth,
      (s) => s.halfWidth,
      () => 0,
      () => 0,
      0.06
    );
    const roadMesh = new THREE.Mesh(roadGeo, roadMat);
    roadMesh.receiveShadow = true;
    group.add(roadMesh);

    // 2. Boost Pad overlay (slightly raised +0.025m so no z-fighting)
    const boostGeo = buildRibbon(
      track.samples,
      startIdx,
      endIdx,
      (s) => -s.halfWidth * 0.52,
      (s) => s.halfWidth * 0.52,
      () => 0.025,
      () => 0.025,
      0.16,
      (a, b) => a.isBoost && b.isBoost
    );
    if (boostGeo.attributes.position.count > 0) {
      const boostMesh = new THREE.Mesh(boostGeo, boostMat);
      boostMesh.receiveShadow = true;
      group.add(boostMesh);
    }

    // 3. Red & White Curbs on both shoulders
    const curbFilter = (a: TrackSample, b: TrackSample) => a.hasCurb || b.hasCurb;
    const leftCurbGeo = buildRibbon(
      track.samples,
      startIdx,
      endIdx,
      (s) => -s.halfWidth - 0.9,
      (s) => -s.halfWidth,
      () => 0.08,
      () => 0.015,
      0.22,
      curbFilter
    );
    if (leftCurbGeo.attributes.position.count > 0) {
      const m = new THREE.Mesh(leftCurbGeo, curbMat);
      m.receiveShadow = true;
      group.add(m);
    }

    const rightCurbGeo = buildRibbon(
      track.samples,
      startIdx,
      endIdx,
      (s) => s.halfWidth,
      (s) => s.halfWidth + 0.9,
      () => 0.015,
      () => 0.08,
      0.22,
      curbFilter
    );
    if (rightCurbGeo.attributes.position.count > 0) {
      const m = new THREE.Mesh(rightCurbGeo, curbMat);
      m.receiveShadow = true;
      group.add(m);
    }

    // 4. Sleek angled Stadium guardrails (tall seamless containment along ramps & banked turns)
    const wallFilter = (a: TrackSample, b: TrackSample) => a.hasWall && b.hasWall;
    const leftWallGeo = buildRibbon(
      track.samples,
      startIdx,
      endIdx,
      (s) => -s.halfWidth - 1.12,
      (s) => -s.halfWidth - 0.85,
      () => 1.35,
      () => 0.04,
      0.08,
      wallFilter
    );
    if (leftWallGeo.attributes.position.count > 0) {
      const m = new THREE.Mesh(leftWallGeo, wallMat);
      m.castShadow = true;
      m.receiveShadow = true;
      group.add(m);
    }

    const rightWallGeo = buildRibbon(
      track.samples,
      startIdx,
      endIdx,
      (s) => s.halfWidth + 0.85,
      (s) => s.halfWidth + 1.12,
      () => 0.04,
      () => 1.35,
      0.08,
      wallFilter
    );
    if (rightWallGeo.attributes.position.count > 0) {
      const m = new THREE.Mesh(rightWallGeo, wallMat);
      m.castShadow = true;
      m.receiveShadow = true;
      group.add(m);
    }

    // Blue top rail trim strips
    const leftTrimGeo = buildRibbon(
      track.samples,
      startIdx,
      endIdx,
      (s) => -s.halfWidth - 1.32,
      (s) => -s.halfWidth - 1.06,
      () => 1.42,
      () => 1.35,
      0.1,
      wallFilter
    );
    if (leftTrimGeo.attributes.position.count > 0) {
      group.add(new THREE.Mesh(leftTrimGeo, railAccentMat));
    }
    const rightTrimGeo = buildRibbon(
      track.samples,
      startIdx,
      endIdx,
      (s) => s.halfWidth + 1.06,
      (s) => s.halfWidth + 1.32,
      () => 1.35,
      () => 1.42,
      0.1,
      wallFilter
    );
    if (rightTrimGeo.attributes.position.count > 0) {
      group.add(new THREE.Mesh(rightTrimGeo, railAccentMat));
    }

    // 5. Under-deck structural spine so floating track looks solid & architectural
    const bellyGeo = buildRibbon(
      track.samples,
      startIdx,
      endIdx,
      (s) => -s.halfWidth - 1.15,
      (s) => s.halfWidth + 1.15,
      () => -1.3,
      () => -1.3,
      0.05
    );
    group.add(new THREE.Mesh(bellyGeo, underbellyMat));

    const leftSkirtGeo = buildRibbon(
      track.samples,
      startIdx,
      endIdx,
      (s) => -s.halfWidth - 1.15,
      (s) => -s.halfWidth - 0.9,
      () => -1.3,
      () => 0.02,
      0.05
    );
    group.add(new THREE.Mesh(leftSkirtGeo, underbellyMat));

    const rightSkirtGeo = buildRibbon(
      track.samples,
      startIdx,
      endIdx,
      (s) => s.halfWidth + 0.9,
      (s) => s.halfWidth + 1.15,
      () => 0.02,
      () => -1.3,
      0.05
    );
    group.add(new THREE.Mesh(rightSkirtGeo, underbellyMat));
  }

  // 6. Start Gantry, Checkpoint Arches & Finish Arch
  const cpLightMaterials = new Map<number, THREE.MeshStandardMaterial>();

  const pillarMat = new THREE.MeshStandardMaterial({
    color: '#e2e8f0',
    roughness: 0.35,
    metalness: 0.45,
  });

  const finishBannerMat = new THREE.MeshStandardMaterial({
    map: checkerTex,
    roughness: 0.4,
    metalness: 0.1,
  });

  for (const cp of track.checkpoints) {
    const archGroup = new THREE.Group();
    // Place Start Gantry 5.5m ahead of the starting grid so the player sees and launches under it
    archGroup.position.copy(cp.pos);
    if (cp.isStart) {
      archGroup.position.addScaledVector(cp.tangent, 5.5);
    }

    // Align arch basis: X = right, Y = up, Z = -tangent
    const m = new THREE.Matrix4().makeBasis(
      cp.right.clone(),
      cp.up.clone(),
      cp.tangent.clone().negate()
    );
    archGroup.quaternion.setFromRotationMatrix(m);

    const span = cp.halfWidth * 2 + 2.2;
    const height = cp.isStart || cp.isFinish ? 7.2 : 6.2;

    const postGeo = new THREE.BoxGeometry(0.9, height, 1.1);
    const leftPost = new THREE.Mesh(postGeo, pillarMat);
    leftPost.position.set(-span / 2, height / 2, 0);
    leftPost.castShadow = true;
    archGroup.add(leftPost);

    const rightPost = new THREE.Mesh(postGeo, pillarMat);
    rightPost.position.set(span / 2, height / 2, 0);
    rightPost.castShadow = true;
    archGroup.add(rightPost);

    const crossGeo = new THREE.BoxGeometry(span + 1.2, 1.15, 1.35);
    const crossBar = new THREE.Mesh(
      crossGeo,
      cp.isFinish ? finishBannerMat : pillarMat
    );
    crossBar.position.set(0, height, 0);
    crossBar.castShadow = true;
    archGroup.add(crossBar);

    const accentColor = cp.isStart
      ? '#38bdf8'
      : cp.isFinish
      ? '#facc15'
      : '#00e5ff';

    const stripMat = new THREE.MeshStandardMaterial({
      color: accentColor,
      emissive: accentColor,
      emissiveIntensity: 1.5,
      roughness: 0.2,
    });
    if (!cp.isStart && !cp.isFinish) {
      cpLightMaterials.set(cp.index, stripMat);
    }

    const stripGeo = new THREE.BoxGeometry(span - 0.4, 0.28, 1.44);
    const stripMesh = new THREE.Mesh(stripGeo, stripMat);
    stripMesh.position.set(0, height - 0.55, 0);
    archGroup.add(stripMesh);

    const sideLightGeo = new THREE.BoxGeometry(0.24, height - 0.8, 1.2);
    const lStrip = new THREE.Mesh(sideLightGeo, stripMat);
    lStrip.position.set(-span / 2 + 0.46, height / 2, 0);
    archGroup.add(lStrip);
    const rStrip = new THREE.Mesh(sideLightGeo, stripMat);
    rStrip.position.set(span / 2 - 0.46, height / 2, 0);
    archGroup.add(rStrip);

    // Subtle ground line under Start / Finish
    if (cp.isStart || cp.isFinish) {
      const lineGeo = new THREE.PlaneGeometry(cp.halfWidth * 1.9, 1.8);
      const lineMat = new THREE.MeshBasicMaterial({
        map: checkerTex,
        side: THREE.DoubleSide,
      });
      const line = new THREE.Mesh(lineGeo, lineMat);
      line.rotation.x = -Math.PI / 2;
      line.position.set(0, 0.04, 0);
      archGroup.add(line);
    }

    group.add(archGroup);
  }

  // 7. Floating Stadium Sky Rings guiding the big Jump Gap
  const midJump = track.jumpGap.takeoffPos
    .clone()
    .lerp(track.jumpGap.landingPos, 0.5)
    .add(new THREE.Vector3(0, 9, 0));
  const ringGeo = new THREE.TorusGeometry(11.5, 0.35, 10, 40);
  const ringMat = new THREE.MeshStandardMaterial({
    color: '#00f5ff',
    emissive: '#00e5ff',
    emissiveIntensity: 1.2,
    roughness: 0.2,
  });
  const skyRing = new THREE.Mesh(ringGeo, ringMat);
  skyRing.position.copy(midJump);
  group.add(skyRing);

  return {
    group,
    update(dt: number) {
      // Scroll chevron boost texture forward
      boostTex.offset.y -= dt * 2.2;
      skyRing.rotation.z += dt * 0.4;
    },
    flashCheckpoint(cpIndex: number) {
      const mat = cpLightMaterials.get(cpIndex);
      if (mat) {
        mat.color.set('#22c55e');
        mat.emissive.set('#22c55e');
        mat.emissiveIntensity = 2.4;
      }
    },
    resetCheckpoints() {
      cpLightMaterials.forEach((mat) => {
        mat.color.set('#00e5ff');
        mat.emissive.set('#00e5ff');
        mat.emissiveIntensity = 1.5;
      });
    },
  };
}
