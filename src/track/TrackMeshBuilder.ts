import * as THREE from 'three';
import { StadiumTrack } from './StadiumTrack';
import { TrackSample } from '../types';

export interface TrackVisuals {
  group: THREE.Group;
  update: (dt: number) => void;
  flashCheckpoint: (cpIndex: number) => void;
  resetCheckpoints: () => void;
  dispose: () => void;
}

function createRoadTexture(roadBase: string, roadAccent: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;

  // Clean light-charcoal Stadium asphalt/concrete
  ctx.fillStyle = roadBase;
  ctx.fillRect(0, 0, 512, 512);

  // Subtle surface grain
  for (let i = 0; i < 4000; i++) {
    const x = Math.random() * 512;
    const y = Math.random() * 512;
    const v = 45 + Math.floor(Math.random() * 24);
    ctx.fillStyle = `rgba(${v},${v + 5},${v + 12},0.35)`;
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

  // Subtle inner themed Stadium accent lines
  ctx.fillStyle = roadAccent;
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

function createBoostTexture(boostBg: string, boostChevron: string, boostRail: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = boostBg;
  ctx.fillRect(0, 0, 256, 256);

  // Glowing themed chevrons pointing forward (-V / up in canvas)
  ctx.fillStyle = boostChevron;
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
  ctx.fillStyle = boostRail;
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

function buildArchEnclosure(
  samples: TrackSample[],
  startIdx: number,
  endIdx: number,
  targetKind: 'tunnel' | 'dome',
  archSteps = 10
): THREE.BufferGeometry {
  const positions: number[] = [];
  const indices: number[] = [];
  let vIdx = 0;

  const archPt = (s: TrackSample, k: number): THREE.Vector3 => {
    const theta = (k / archSteps) * Math.PI; // 0 (right edge) -> PI (left edge)
    const rx = (s.halfWidth + 1.08) * Math.cos(theta);
    const crownH = Math.max(7.8, s.halfWidth * 0.72);
    const ry = 0.25 + crownH * Math.sin(theta);
    return s.pos.clone().addScaledVector(s.right, rx).addScaledVector(s.up, ry);
  };

  for (let i = startIdx; i < endIdx; i++) {
    const a = samples[i];
    const b = samples[i + 1];
    if (a.enclosure !== targetKind || b.enclosure !== targetKind) continue;

    for (let k = 0; k < archSteps; k++) {
      const a0 = archPt(a, k);
      const a1 = archPt(a, k + 1);
      const b0 = archPt(b, k);
      const b1 = archPt(b, k + 1);

      positions.push(a0.x, a0.y, a0.z, a1.x, a1.y, a1.z, b0.x, b0.y, b0.z, b1.x, b1.y, b1.z);
      indices.push(vIdx, vIdx + 1, vIdx + 2, vIdx + 1, vIdx + 3, vIdx + 2);
      vIdx += 4;
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  if (positions.length > 0) geo.computeVertexNormals();
  return geo;
}

function buildArchRibs(
  samples: TrackSample[],
  startIdx: number,
  endIdx: number,
  targetKind: 'tunnel' | 'dome',
  ribStrideSamples = 7,
  archSteps = 12
): THREE.BufferGeometry {
  const positions: number[] = [];
  const indices: number[] = [];
  let vIdx = 0;

  const ribHalfLen = 0.34;
  const inset = targetKind === 'tunnel' ? -0.14 : 0.1;

  for (let i = startIdx; i <= endIdx; i++) {
    const s = samples[i];
    if (s.enclosure !== targetKind) continue;
    const isStartEdge = i === startIdx || samples[i - 1].enclosure !== targetKind;
    const isEndEdge = i === endIdx || samples[i + 1].enclosure !== targetKind;
    if (!isStartEdge && !isEndEdge && i % ribStrideSamples !== 0) continue;

    const rSpan = s.halfWidth + 1.08 + inset;
    const crownH = Math.max(7.8, s.halfWidth * 0.72) + inset;

    for (let k = 0; k < archSteps; k++) {
      const th0 = (k / archSteps) * Math.PI;
      const th1 = ((k + 1) / archSteps) * Math.PI;

      const p0 = s.pos
        .clone()
        .addScaledVector(s.right, rSpan * Math.cos(th0))
        .addScaledVector(s.up, 0.25 + crownH * Math.sin(th0));
      const p1 = s.pos
        .clone()
        .addScaledVector(s.right, rSpan * Math.cos(th1))
        .addScaledVector(s.up, 0.25 + crownH * Math.sin(th1));

      const a0 = p0.clone().addScaledVector(s.tangent, -ribHalfLen);
      const a1 = p1.clone().addScaledVector(s.tangent, -ribHalfLen);
      const b0 = p0.clone().addScaledVector(s.tangent, ribHalfLen);
      const b1 = p1.clone().addScaledVector(s.tangent, ribHalfLen);

      positions.push(a0.x, a0.y, a0.z, a1.x, a1.y, a1.z, b0.x, b0.y, b0.z, b1.x, b1.y, b1.z);
      indices.push(vIdx, vIdx + 1, vIdx + 2, vIdx + 1, vIdx + 3, vIdx + 2);
      vIdx += 4;
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  if (positions.length > 0) geo.computeVertexNormals();
  return geo;
}

export function buildTrackVisuals(track: StadiumTrack): TrackVisuals {
  const group = new THREE.Group();
  const theme = track.theme;

  const roadTex = createRoadTexture(theme.roadBase, theme.roadAccent);
  const curbTex = createCurbTexture();
  const boostTex = createBoostTexture(theme.boostBg, theme.boostChevron, theme.boostRail);
  const checkerTex = createCheckerTexture();

  const roadMat = new THREE.MeshStandardMaterial({
    map: roadTex,
    roughness: 0.72,
    metalness: 0.08,
  });

  const boostMat = new THREE.MeshStandardMaterial({
    map: boostTex,
    emissive: new THREE.Color(theme.boostChevron),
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
    color: theme.wallColor,
    roughness: 0.4,
    metalness: 0.35,
    side: THREE.DoubleSide,
  });

  const railAccentMat = new THREE.MeshStandardMaterial({
    color: theme.railAccent,
    emissive: theme.railAccent,
    emissiveIntensity: 0.42,
    roughness: 0.3,
    metalness: 0.5,
    side: THREE.DoubleSide,
  });

  const underbellyMat = new THREE.MeshStandardMaterial({
    color: theme.underbelly,
    roughness: 0.65,
    metalness: 0.4,
    side: THREE.DoubleSide,
  });

  const tunnelShellMat = new THREE.MeshStandardMaterial({
    color: theme.enclosureShell,
    roughness: 0.55,
    metalness: 0.38,
    side: THREE.DoubleSide,
  });

  const domeShellMat = new THREE.MeshStandardMaterial({
    color: theme.enclosureShell,
    transparent: true,
    opacity: Math.min(0.24, Math.max(0.12, theme.enclosureShellOpacity)),
    roughness: 0.16,
    metalness: 0.45,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  const enclosureRibMat = new THREE.MeshStandardMaterial({
    color: theme.enclosureRib,
    emissive: theme.enclosureRib,
    emissiveIntensity: 1.25,
    roughness: 0.25,
    metalness: 0.4,
    side: THREE.DoubleSide,
  });

  const supportPillarMat = new THREE.MeshStandardMaterial({
    color: theme.pillarColor,
    roughness: 0.5,
    metalness: 0.42,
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
      m.castShadow = false;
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
      m.castShadow = false;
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

    // 5b. Arched Tunnels & Semi-Transparent Glass Domes (pure visual enclosures)
    const tunnelGeo = buildArchEnclosure(track.samples, startIdx, endIdx, 'tunnel', 10);
    if (tunnelGeo.attributes.position.count > 0) {
      group.add(new THREE.Mesh(tunnelGeo, tunnelShellMat));
      const tunnelRibsGeo = buildArchRibs(track.samples, startIdx, endIdx, 'tunnel', 7, 12);
      if (tunnelRibsGeo.attributes.position.count > 0) {
        group.add(new THREE.Mesh(tunnelRibsGeo, enclosureRibMat));
      } else {
        tunnelRibsGeo.dispose();
      }
    } else {
      tunnelGeo.dispose();
    }

    const domeGeo = buildArchEnclosure(track.samples, startIdx, endIdx, 'dome', 10);
    if (domeGeo.attributes.position.count > 0) {
      group.add(new THREE.Mesh(domeGeo, domeShellMat));
      const domeRibsGeo = buildArchRibs(track.samples, startIdx, endIdx, 'dome', 8, 12);
      if (domeRibsGeo.attributes.position.count > 0) {
        group.add(new THREE.Mesh(domeRibsGeo, enclosureRibMat));
      } else {
        domeRibsGeo.dispose();
      }
    } else {
      domeGeo.dispose();
    }
  }

  // 5c. Architectural Ground Support Pillars for Elevated Segments (skip underpasses/crossings/loops)
  // Top face of each pillar is sloped to match the track's underbelly plane (s.pos - 1.15 * s.up)
  // so steeply banked turns & ramps never suffer from flat-box corner poke-through or floating gaps.
  const loopFrameGeo = new THREE.BoxGeometry(1, 1, 1);
  const allSamples = track.samples;
  const totalSamples = allSamples.length;

  const pillarPositions: number[] = [];
  const pillarIndices: number[] = [];
  let pillarVIdx = 0;
  const worldUp = new THREE.Vector3(0, 1, 0);
  const hFwd = new THREE.Vector3();
  const hRight = new THREE.Vector3();
  const planeAnchor = new THREE.Vector3();

  const pushPillarQuad = (
    p0: [number, number, number],
    p1: [number, number, number],
    p2: [number, number, number],
    p3: [number, number, number]
  ) => {
    pillarPositions.push(
      p0[0], p0[1], p0[2],
      p1[0], p1[1], p1[2],
      p2[0], p2[1], p2[2],
      p3[0], p3[1], p3[2]
    );
    pillarIndices.push(
      pillarVIdx, pillarVIdx + 1, pillarVIdx + 2,
      pillarVIdx, pillarVIdx + 2, pillarVIdx + 3
    );
    pillarVIdx += 4;
  };

  for (let i = 18; i < totalSamples - 12; i += 44) {
    const s = allSamples[i];
    if (s.isLoop || s.pos.y < 20 || s.up.y < 0.72 || s.enclosure !== 'none') continue;

    // Skip near checkpoint arches
    let nearCp = false;
    for (const cp of track.checkpoints) {
      if (cp.pos.distanceToSquared(s.pos) < 324) {
        nearCp = true;
        break;
      }
    }
    if (nearCp) continue;

    // Skip if another distant track segment runs directly underneath
    let blockedBelow = false;
    for (let j = 0; j < totalSamples; j += 3) {
      if (Math.abs(j - i) < 30) continue;
      const other = allSamples[j];
      if (other.pos.y >= s.pos.y - 1.5) continue;
      const dx = other.pos.x - s.pos.x;
      const dz = other.pos.z - s.pos.z;
      if (dx * dx + dz * dz < 529) {
        blockedBelow = true;
        break;
      }
    }
    if (blockedBelow) continue;

    hFwd.set(s.tangent.x, 0, s.tangent.z);
    if (hFwd.lengthSq() < 1e-6) hFwd.set(0, 0, -1);
    else hFwd.normalize();
    hRight.crossVectors(hFwd, worldUp).normalize();

    const colWidth = Math.min(3.4, Math.max(2.0, s.halfWidth * 0.28));
    const hx = colWidth * 0.5;
    const hz = colWidth * 1.15 * 0.5;

    // Anchor top plane 1.15m perpendicularly below road deck (0.15m tucked inside the -1.3m underbelly)
    planeAnchor.copy(s.pos).addScaledVector(s.up, -1.15);

    const offsets: [number, number][] = [
      [-hx, -hz],
      [hx, -hz],
      [hx, hz],
      [-hx, hz],
    ];
    const bot: [number, number, number][] = [];
    const top: [number, number, number][] = [];
    let minTopY = Infinity;

    for (const [ox, oz] of offsets) {
      const cx = s.pos.x + hRight.x * ox + hFwd.x * oz;
      const cz = s.pos.z + hRight.z * ox + hFwd.z * oz;
      const topY =
        planeAnchor.y -
        ((cx - planeAnchor.x) * s.up.x + (cz - planeAnchor.z) * s.up.z) / s.up.y;
      if (topY < minTopY) minTopY = topY;
      bot.push([cx, 0, cz]);
      top.push([cx, topY, cz]);
    }
    if (minTopY < 2.0) continue;

    for (let k = 0; k < 4; k++) {
      const next = (k + 1) & 3;
      pushPillarQuad(bot[k], bot[next], top[next], top[k]);
    }
    pushPillarQuad(top[0], top[1], top[2], top[3]);
  }

  if (pillarPositions.length > 0) {
    const pillarsGeo = new THREE.BufferGeometry();
    pillarsGeo.setAttribute('position', new THREE.Float32BufferAttribute(pillarPositions, 3));
    pillarsGeo.setIndex(pillarIndices);
    pillarsGeo.computeVertexNormals();
    const pillarsMesh = new THREE.Mesh(pillarsGeo, supportPillarMat);
    pillarsMesh.castShadow = false;
    pillarsMesh.receiveShadow = true;
    group.add(pillarsMesh);
  }

  // 5d. Outer Steel Frame Ribs on 360° Helix Loop segments
  const loopRibBasis = new THREE.Matrix4();
  for (let i = 0; i < totalSamples; i += 10) {
    const s = allSamples[i];
    if (!s.isLoop) continue;
    loopRibBasis.makeBasis(s.right.clone(), s.up.clone(), s.tangent.clone().negate());

    const outerBeam = new THREE.Mesh(loopFrameGeo, supportPillarMat);
    outerBeam.position.copy(s.pos).addScaledVector(s.up, -1.85);
    outerBeam.quaternion.setFromRotationMatrix(loopRibBasis);
    outerBeam.scale.set(s.halfWidth * 2 + 3.2, 0.9, 1.0);
    group.add(outerBeam);

    const accentBar = new THREE.Mesh(loopFrameGeo, enclosureRibMat);
    accentBar.position.copy(s.pos).addScaledVector(s.up, -2.35);
    accentBar.quaternion.setFromRotationMatrix(loopRibBasis);
    accentBar.scale.set(s.halfWidth * 2 + 2.4, 0.24, 0.5);
    group.add(accentBar);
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
      ? theme.ringColor
      : cp.isFinish
      ? '#facc15'
      : theme.ringColor;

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

  // 7. Floating Stadium Sky Rings guiding every Jump Gap (aligned perpendicular to launch axis)
  const skyRings: THREE.Mesh[] = [];
  const ringGeo = new THREE.TorusGeometry(11.5, 0.35, 10, 40);
  const ringMat = new THREE.MeshStandardMaterial({
    color: theme.ringColor,
    emissive: theme.ringColor,
    emissiveIntensity: 1.2,
    roughness: 0.2,
  });
  const zAxis = new THREE.Vector3(0, 0, 1);

  for (const gap of track.jumpGaps) {
    const midJump = gap.takeoffPos
      .clone()
      .lerp(gap.landingPos, 0.5)
      .add(new THREE.Vector3(0, 9, 0));
    const skyRing = new THREE.Mesh(ringGeo, ringMat);
    skyRing.position.copy(midJump);
    const horizTan = new THREE.Vector3(gap.tangent.x, 0, gap.tangent.z);
    if (horizTan.lengthSq() > 1e-6) {
      horizTan.normalize();
      skyRing.quaternion.setFromUnitVectors(zAxis, horizTan);
    }
    group.add(skyRing);
    skyRings.push(skyRing);
  }

  return {
    group,
    update(dt: number) {
      // Scroll chevron boost texture forward
      boostTex.offset.y -= dt * 2.2;
      for (const ring of skyRings) {
        ring.rotateZ(dt * 0.4);
      }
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
        mat.color.set(theme.ringColor);
        mat.emissive.set(theme.ringColor);
        mat.emissiveIntensity = 1.5;
      });
    },
    dispose() {
      const disposedGeos = new Set<THREE.BufferGeometry>();
      const disposedMats = new Set<THREE.Material>();
      group.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          if (obj.geometry && !disposedGeos.has(obj.geometry)) {
            disposedGeos.add(obj.geometry);
            obj.geometry.dispose();
          }
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          for (const mat of mats) {
            if (mat && !disposedMats.has(mat)) {
              disposedMats.add(mat);
              mat.dispose();
            }
          }
        }
      });
      if (!disposedGeos.has(ringGeo)) ringGeo.dispose();
      if (!disposedMats.has(ringMat)) ringMat.dispose();
      if (!disposedGeos.has(loopFrameGeo)) loopFrameGeo.dispose();
      for (const m of [tunnelShellMat, domeShellMat, enclosureRibMat, supportPillarMat]) {
        if (!disposedMats.has(m)) m.dispose();
      }
      roadTex.dispose();
      curbTex.dispose();
      boostTex.dispose();
      checkerTex.dispose();
    },
  };
}
