import { StadiumTrack } from '../track/StadiumTrack';

export interface MinimapRival {
  x: number;
  z: number;
  color: string;
}

export interface MinimapRenderParams {
  carX: number;
  carZ: number;
  carHeading: number; // atan2(fwd.x, -fwd.z), 0 = facing -Z (up)
  carColor: string;
  activeSampleIdx: number;
  rivals: MinimapRival[];
}

export interface EndlessRadarSnapshot {
  sections: Array<{ points: Array<{ x: number; z: number; sTotal: number }> }>;
  jumpConnectors: Array<{ ax: number; az: number; bx: number; bz: number }>;
  checkpoints?: Array<{ x: number; z: number; angle: number; passed: boolean }>;
}

interface MinimapPoint {
  x: number;
  z: number;
  sampleIdx: number;
}

interface MinimapSection {
  startSampleIdx: number;
  endSampleIdx: number;
  points: MinimapPoint[];
}

export class MinimapRenderer {
  private readonly wrapEl: HTMLElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;

  private accentColor = '#00e5ff';
  private sections: MinimapSection[] = [];
  private jumpConnectors: Array<{ ax: number; az: number; bx: number; bz: number }> = [];
  private finishMarker: { x: number; z: number; angle: number } | null = null;
  private minX = -100;
  private maxX = 100;
  private minZ = -100;
  private maxZ = 100;
  private visible = true;

  private endlessMode = false;
  private endlessSnapshot: EndlessRadarSnapshot | null = null;
  private endlessDistanceMeters = 0;

  constructor(wrapEl: HTMLElement, canvas: HTMLCanvasElement, track: StadiumTrack) {
    this.wrapEl = wrapEl;
    this.canvas = canvas;
    const context = canvas.getContext('2d');
    if (!context) {
      throw new Error('Failed to acquire 2D context for minimap canvas');
    }
    this.ctx = context;
    this.setTrack(track);
  }

  public setVisible(visible: boolean): void {
    this.visible = visible;
    this.wrapEl.classList.toggle('hidden', !visible);
  }

  public setEndlessMode(enabled: boolean): void {
    this.endlessMode = enabled;
    if (!enabled) {
      this.endlessSnapshot = null;
      this.endlessDistanceMeters = 0;
    }
  }

  public setEndlessData(
    snapshot: EndlessRadarSnapshot,
    accentColor: string,
    currentDistanceMeters: number
  ): void {
    this.endlessSnapshot = snapshot;
    this.accentColor = accentColor || '#00e5ff';
    this.endlessDistanceMeters = currentDistanceMeters;
  }

  public setTrack(track: StadiumTrack): void {
    this.accentColor = track.theme.arenaGlow || '#00e5ff';
    this.sections = [];
    this.jumpConnectors = [];
    this.finishMarker = null;

    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;

    const samples = track.samples;
    const stride = 2;

    for (const [startIdx, endIdx] of track.sectionSampleRanges) {
      const points: MinimapPoint[] = [];
      for (let i = startIdx; i <= endIdx; i += stride) {
        const p = samples[i].pos;
        if (p.x < minX) minX = p.x;
        if (p.x > maxX) maxX = p.x;
        if (p.z < minZ) minZ = p.z;
        if (p.z > maxZ) maxZ = p.z;
        points.push({ x: p.x, z: p.z, sampleIdx: i });
      }
      // Always include exact section endpoint so jump gaps & finish align precisely
      if (points.length === 0 || points[points.length - 1].sampleIdx !== endIdx) {
        const p = samples[endIdx].pos;
        if (p.x < minX) minX = p.x;
        if (p.x > maxX) maxX = p.x;
        if (p.z < minZ) minZ = p.z;
        if (p.z > maxZ) maxZ = p.z;
        points.push({ x: p.x, z: p.z, sampleIdx: endIdx });
      }
      this.sections.push({
        startSampleIdx: startIdx,
        endSampleIdx: endIdx,
        points,
      });
    }

    // Jump-gap dashed connectors between consecutive sections
    for (let s = 0; s < this.sections.length - 1; s++) {
      const currPts = this.sections[s].points;
      const nextPts = this.sections[s + 1].points;
      if (currPts.length > 0 && nextPts.length > 0) {
        const a = currPts[currPts.length - 1];
        const b = nextPts[0];
        this.jumpConnectors.push({ ax: a.x, az: a.z, bx: b.x, bz: b.z });
      }
    }

    // Finish line perpendicular tick
    const finishCp = track.checkpoints.find((c) => c.isFinish) ?? track.checkpoints[track.checkpoints.length - 1];
    if (finishCp) {
      this.finishMarker = {
        x: finishCp.pos.x,
        z: finishCp.pos.z,
        angle: Math.atan2(finishCp.tangent.x, -finishCp.tangent.z),
      };
    }

    this.minX = Number.isFinite(minX) ? minX : -100;
    this.maxX = Number.isFinite(maxX) ? maxX : 100;
    this.minZ = Number.isFinite(minZ) ? minZ : -100;
    this.maxZ = Number.isFinite(maxZ) ? maxZ : 100;
  }

  public render(params: MinimapRenderParams): void {
    if (!this.visible) return;

    const w = this.wrapEl.clientWidth || 176;
    const h = this.wrapEl.clientHeight || 176;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const targetW = Math.round(w * dpr);
    const targetH = Math.round(h * dpr);
    if (this.canvas.width !== targetW || this.canvas.height !== targetH) {
      this.canvas.width = targetW;
      this.canvas.height = targetH;
    }

    const ctx = this.ctx;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    if (this.endlessMode) {
      this.renderEndlessRadar(ctx, w, h, params);
      return;
    }

    const pad = 16;
    const spanX = Math.max(1, this.maxX - this.minX);
    const spanZ = Math.max(1, this.maxZ - this.minZ);
    const scale = Math.min((w - pad * 2) / spanX, (h - pad * 2) / spanZ);
    const offX = (w - spanX * scale) * 0.5 - this.minX * scale;
    const offY = (h - spanZ * scale) * 0.5 - this.minZ * scale;

    const sx = (wx: number) => wx * scale + offX;
    const sy = (wz: number) => wz * scale + offY;

    // 1. Subtle dashed jump-gap connectors
    if (this.jumpConnectors.length > 0) {
      ctx.save();
      ctx.setLineDash([3, 3.5]);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.36)';
      ctx.lineWidth = 1.6;
      for (const gap of this.jumpConnectors) {
        ctx.beginPath();
        ctx.moveTo(sx(gap.ax), sy(gap.az));
        ctx.lineTo(sx(gap.bx), sy(gap.bz));
        ctx.stroke();
      }
      ctx.restore();
    }

    // 2. Track silhouette (dark casing + translucent white core for crisp overpass hierarchy)
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const sec of this.sections) {
      if (sec.points.length < 2) continue;
      ctx.beginPath();
      for (let i = 0; i < sec.points.length; i++) {
        const pt = sec.points[i];
        if (i === 0) ctx.moveTo(sx(pt.x), sy(pt.z));
        else ctx.lineTo(sx(pt.x), sy(pt.z));
      }
      ctx.lineWidth = 6.5;
      ctx.strokeStyle = 'rgba(6, 12, 24, 0.62)';
      ctx.stroke();
      ctx.lineWidth = 3.0;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.76)';
      ctx.stroke();
    }

    // 3. Scheme B lit progress trail up to local car sample index (never bridging across jump gaps)
    const activeIdx = params.activeSampleIdx;
    if (activeIdx > 0) {
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.lineWidth = 3.2;
      ctx.strokeStyle = this.accentColor;
      ctx.shadowColor = this.accentColor;
      ctx.shadowBlur = 8;

      for (const sec of this.sections) {
        if (activeIdx < sec.startSampleIdx) break;
        const pts = sec.points;
        if (pts.length < 2) continue;
        let started = false;
        ctx.beginPath();
        for (let i = 0; i < pts.length; i++) {
          const pt = pts[i];
          if (pt.sampleIdx > activeIdx) {
            if (started) {
              ctx.lineTo(sx(params.carX), sy(params.carZ));
            }
            break;
          }
          if (!started) {
            ctx.moveTo(sx(pt.x), sy(pt.z));
            started = true;
          } else {
            ctx.lineTo(sx(pt.x), sy(pt.z));
          }
        }
        if (started) {
          ctx.stroke();
        }
      }
      ctx.restore();
    }

    // 4. Finish line perpendicular tick
    if (this.finishMarker) {
      ctx.save();
      ctx.translate(sx(this.finishMarker.x), sy(this.finishMarker.z));
      ctx.rotate(this.finishMarker.angle);
      ctx.lineCap = 'round';
      ctx.lineWidth = 3.2;
      ctx.strokeStyle = '#0f172a';
      ctx.beginPath();
      ctx.moveTo(-5.8, 0);
      ctx.lineTo(5.8, 0);
      ctx.stroke();
      ctx.lineWidth = 1.8;
      ctx.strokeStyle = '#ffffff';
      ctx.beginPath();
      ctx.moveTo(-5.3, 0);
      ctx.lineTo(5.3, 0);
      ctx.stroke();
      ctx.restore();
    }

    // 5. Multiplayer rival dots
    for (const rival of params.rivals) {
      const rx = sx(rival.x);
      const ry = sy(rival.z);
      ctx.save();
      ctx.shadowColor = rival.color;
      ctx.shadowBlur = 6;
      ctx.beginPath();
      ctx.arc(rx, ry, 4.2, 0, Math.PI * 2);
      ctx.fillStyle = rival.color;
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.lineWidth = 1.3;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
      ctx.stroke();
      ctx.restore();
    }

    // 6. Local car directional chevron arrow (always on top)
    const cx = sx(params.carX);
    const cy = sy(params.carZ);
    const size = 7.2;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(params.carHeading);
    ctx.shadowColor = params.carColor;
    ctx.shadowBlur = 10;
    ctx.beginPath();
    ctx.moveTo(0, -size * 1.15);
    ctx.lineTo(size * 0.85, size * 0.85);
    ctx.lineTo(0, size * 0.42);
    ctx.lineTo(-size * 0.85, size * 0.85);
    ctx.closePath();
    ctx.fillStyle = params.carColor;
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();
    ctx.restore();
  }

  private renderEndlessRadar(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    params: MinimapRenderParams
  ): void {
    const maskCx = w * 0.5;
    const maskCy = h * 0.5;
    const radius = Math.min(w, h) * 0.46;
    const carScreenX = w * 0.5;
    const carScreenY = h * 0.62;
    const radarRangeMeters = 350;
    const scale = radius / radarRangeMeters;

    const sx = (wx: number) => carScreenX + (wx - params.carX) * scale;
    const sy = (wz: number) => carScreenY + (wz - params.carZ) * scale;

    ctx.save();
    ctx.beginPath();
    ctx.arc(maskCx, maskCy, radius, 0, Math.PI * 2);
    ctx.clip();

    // 1. Subtle dark glass radial backdrop
    const grad = ctx.createRadialGradient(carScreenX, carScreenY, 6, maskCx, maskCy, radius);
    grad.addColorStop(0, 'rgba(12, 22, 42, 0.56)');
    grad.addColorStop(1, 'rgba(6, 12, 24, 0.82)');
    ctx.fillStyle = grad;
    ctx.fillRect(maskCx - radius, maskCy - radius, radius * 2, radius * 2);

    // 2. Faint concentric range rings (150m & 300m) centered on the car
    ctx.save();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
    ctx.lineWidth = 1;
    for (const rangeM of [150, 300]) {
      ctx.beginPath();
      ctx.arc(carScreenX, carScreenY, rangeM * scale, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();

    const snap = this.endlessSnapshot;
    if (snap) {
      // 3. Jump-gap dashed connectors
      if (snap.jumpConnectors.length > 0) {
        ctx.save();
        ctx.setLineDash([3, 3.5]);
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.36)';
        ctx.lineWidth = 1.6;
        for (const gap of snap.jumpConnectors) {
          ctx.beginPath();
          ctx.moveTo(sx(gap.ax), sy(gap.az));
          ctx.lineTo(sx(gap.bx), sy(gap.bz));
          ctx.stroke();
        }
        ctx.restore();
      }

      // 4. Road casings + translucent white cores
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      for (const sec of snap.sections) {
        if (sec.points.length < 2) continue;
        ctx.beginPath();
        for (let i = 0; i < sec.points.length; i++) {
          const pt = sec.points[i];
          if (i === 0) ctx.moveTo(sx(pt.x), sy(pt.z));
          else ctx.lineTo(sx(pt.x), sy(pt.z));
        }
        ctx.lineWidth = 6.5;
        ctx.strokeStyle = 'rgba(6, 12, 24, 0.62)';
        ctx.stroke();
        ctx.lineWidth = 3.0;
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.76)';
        ctx.stroke();
      }

      // 5. Lit accent progress trail for sTotal <= endlessDistanceMeters
      const curDist = this.endlessDistanceMeters;
      if (curDist > 0) {
        ctx.save();
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.lineWidth = 3.2;
        ctx.strokeStyle = this.accentColor;
        ctx.shadowColor = this.accentColor;
        ctx.shadowBlur = 8;

        for (const sec of snap.sections) {
          const pts = sec.points;
          if (pts.length < 2) continue;
          if (pts[0].sTotal > curDist) continue;
          let started = false;
          ctx.beginPath();
          for (let i = 0; i < pts.length; i++) {
            const pt = pts[i];
            if (pt.sTotal > curDist) {
              if (started && i > 0) {
                const prev = pts[i - 1];
                const span = Math.max(1e-4, pt.sTotal - prev.sTotal);
                const t = Math.max(0, Math.min(1, (curDist - prev.sTotal) / span));
                const ix = prev.x + (pt.x - prev.x) * t;
                const iz = prev.z + (pt.z - prev.z) * t;
                ctx.lineTo(sx(ix), sy(iz));
              }
              break;
            }
            if (!started) {
              ctx.moveTo(sx(pt.x), sy(pt.z));
              started = true;
            } else {
              ctx.lineTo(sx(pt.x), sy(pt.z));
            }
          }
          if (started) {
            ctx.stroke();
          }
        }
        ctx.restore();
      }

      // 6. Checkpoint perpendicular ticks (green if passed, white/accent if upcoming)
      if (snap.checkpoints && snap.checkpoints.length > 0) {
        for (const cp of snap.checkpoints) {
          ctx.save();
          ctx.translate(sx(cp.x), sy(cp.z));
          ctx.rotate(cp.angle);
          ctx.lineCap = 'round';
          ctx.lineWidth = 3.2;
          ctx.strokeStyle = '#0f172a';
          ctx.beginPath();
          ctx.moveTo(-5.5, 0);
          ctx.lineTo(5.5, 0);
          ctx.stroke();
          ctx.lineWidth = 1.8;
          ctx.strokeStyle = cp.passed ? '#4ade80' : '#ffffff';
          ctx.beginPath();
          ctx.moveTo(-5.0, 0);
          ctx.lineTo(5.0, 0);
          ctx.stroke();
          ctx.restore();
        }
      }
    }

    // 7. Multiplayer rival dots (clipped cleanly inside radar)
    for (const rival of params.rivals) {
      const rx = sx(rival.x);
      const ry = sy(rival.z);
      ctx.save();
      ctx.shadowColor = rival.color;
      ctx.shadowBlur = 6;
      ctx.beginPath();
      ctx.arc(rx, ry, 4.2, 0, Math.PI * 2);
      ctx.fillStyle = rival.color;
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.lineWidth = 1.3;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
      ctx.stroke();
      ctx.restore();
    }

    // 8. Local car directional chevron arrow (always on top)
    const size = 7.2;
    ctx.save();
    ctx.translate(carScreenX, carScreenY);
    ctx.rotate(params.carHeading);
    ctx.shadowColor = params.carColor;
    ctx.shadowBlur = 10;
    ctx.beginPath();
    ctx.moveTo(0, -size * 1.15);
    ctx.lineTo(size * 0.85, size * 0.85);
    ctx.lineTo(0, size * 0.42);
    ctx.lineTo(-size * 0.85, size * 0.85);
    ctx.closePath();
    ctx.fillStyle = params.carColor;
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();
    ctx.restore();

    ctx.restore(); // end circular radar clip

    // Crisp outer radar rim
    ctx.save();
    ctx.beginPath();
    ctx.arc(maskCx, maskCy, radius, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
    ctx.lineWidth = 1.25;
    ctx.stroke();
    ctx.restore();
  }
}
