import * as THREE from 'three';

/**
 * Semi-transparent 3D holographic car bounding box + forward directional arrow
 * rendered at the Practice Mode Quicksave (G) position & orientation.
 */
export class PracticeMarker {
  public readonly group = new THREE.Group();
  private readonly fillMat: THREE.MeshBasicMaterial;
  private readonly edgeMat: THREE.LineBasicMaterial;
  private readonly arrowMat: THREE.MeshBasicMaterial;
  private readonly beaconGroup = new THREE.Group();
  private pulseTime = 0;

  constructor(scene: THREE.Scene) {
    // Car-sized translucent holographic volume (+X right, +Y up, -Z forward)
    const boxGeo = new THREE.BoxGeometry(2.15, 0.96, 4.45);
    this.fillMat = new THREE.MeshBasicMaterial({
      color: '#facc15',
      transparent: true,
      opacity: 0.12,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const fillMesh = new THREE.Mesh(boxGeo, this.fillMat);
    fillMesh.position.set(0, 0.22, 0);
    this.group.add(fillMesh);

    const edgesGeo = new THREE.EdgesGeometry(boxGeo);
    this.edgeMat = new THREE.LineBasicMaterial({
      color: '#fde047',
      transparent: true,
      opacity: 0.88,
      depthWrite: false,
    });
    const wireframe = new THREE.LineSegments(edgesGeo, this.edgeMat);
    wireframe.position.set(0, 0.22, 0);
    this.group.add(wireframe);

    // Floating directional arrow above the saved car pointing strictly along local -Z (forward)
    this.arrowMat = new THREE.MeshBasicMaterial({
      color: '#00f5ff',
      transparent: true,
      opacity: 0.82,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    const shaftGeo = new THREE.BoxGeometry(0.32, 0.1, 1.65);
    const shaftMesh = new THREE.Mesh(shaftGeo, this.arrowMat);
    shaftMesh.position.set(0, 1.05, 0.35);
    this.beaconGroup.add(shaftMesh);

    // Cone tip defaults to +Y; rotating -PI/2 around X points it along -Z (vehicle forward)
    const headGeo = new THREE.ConeGeometry(0.62, 1.25, 4);
    headGeo.rotateY(Math.PI / 4);
    headGeo.rotateX(-Math.PI / 2);
    const headMesh = new THREE.Mesh(headGeo, this.arrowMat);
    headMesh.position.set(0, 1.05, -1.08);
    this.beaconGroup.add(headMesh);

    // Ground/chassis perimeter frame ring for crisp spatial visibility from a distance
    const ringGeo = new THREE.RingGeometry(1.55, 1.72, 24);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMesh = new THREE.Mesh(ringGeo, this.arrowMat);
    ringMesh.position.set(0, -0.22, 0);
    this.beaconGroup.add(ringMesh);

    this.group.add(this.beaconGroup);
    this.group.visible = false;
    scene.add(this.group);
  }

  public setPose(position: THREE.Vector3, quaternion: THREE.Quaternion): void {
    this.group.position.copy(position);
    this.group.quaternion.copy(quaternion);
    this.pulseTime = 0;
    this.group.visible = true;
  }

  public setVisible(visible: boolean): void {
    this.group.visible = visible;
  }

  public isVisible(): boolean {
    return this.group.visible;
  }

  public update(dt: number): void {
    if (!this.group.visible) return;
    this.pulseTime += dt * 3.4;
    const wave = 0.5 + 0.5 * Math.sin(this.pulseTime);
    this.fillMat.opacity = 0.08 + wave * 0.08;
    this.edgeMat.opacity = 0.72 + wave * 0.25;
    this.arrowMat.opacity = 0.65 + wave * 0.3;
    this.beaconGroup.position.y = Math.sin(this.pulseTime) * 0.08;
  }
}
