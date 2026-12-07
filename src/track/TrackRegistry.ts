import * as THREE from 'three';

export type StandardTrackId =
  | 'classic_stadium'
  | 'tech_ribbon'
  | 'fullspeed_horizon'
  | 'skyway_spiral'
  | 'rollercoaster_rush';

export type TrackId = StandardTrackId | 'endless_survival';

export const DEFAULT_TRACK_ID: TrackId = 'classic_stadium';
export const ENDLESS_TRACK_ID: TrackId = 'endless_survival';

export interface TrackPresetMeta {
  id: TrackId;
  name: string;
}

export const STANDARD_TRACK_PRESETS: readonly TrackPresetMeta[] = [
  { id: 'classic_stadium', name: '经典' },
  { id: 'tech_ribbon', name: '立交' },
  { id: 'fullspeed_horizon', name: '天际线' },
  { id: 'skyway_spiral', name: '极地' },
  { id: 'rollercoaster_rush', name: '峡谷' },
] as const;

export const TRACK_PRESETS: readonly TrackPresetMeta[] = [
  ...STANDARD_TRACK_PRESETS,
  { id: ENDLESS_TRACK_ID, name: '无尽生存' },
] as const;

export function isStandardTrackId(value: unknown): value is StandardTrackId {
  return typeof value === 'string' && STANDARD_TRACK_PRESETS.some((p) => p.id === value);
}

export function isEndlessTrackId(id: TrackId): boolean {
  return id === ENDLESS_TRACK_ID;
}

export function isValidTrackId(value: unknown): value is TrackId {
  return typeof value === 'string' && TRACK_PRESETS.some((p) => p.id === value);
}

export function getTrackPreset(id: TrackId): TrackPresetMeta {
  return TRACK_PRESETS.find((p) => p.id === id) ?? TRACK_PRESETS[0];
}

export interface TrackControlNode {
  pos: [number, number, number];
  halfWidth: number;
  bankDeg: number;
  hasCurb?: boolean;
  hasWall?: boolean;
}

export interface HelixLoopSpec {
  radius: number;
  lateralShift: number;
  halfWidth: number;
  hasWall?: boolean;
}

export interface CheckpointMarkerSpec {
  t: number;
  index: number;
  isStart?: boolean;
  isFinish?: boolean;
}

/** Curve-parameter ranges [t0, t1] (same convention as boostRanges: node i sits at t = i / (nodes - 1)). */
export interface EnclosureRanges {
  tunnelRanges?: [number, number][];
  domeRanges?: [number, number][];
}

export type TrackSectionSegment =
  | ({
      kind: 'spline';
      nodes: TrackControlNode[];
      boostRanges?: [number, number][];
      checkpointTs?: CheckpointMarkerSpec[];
    } & EnclosureRanges)
  | {
      kind: 'helix_loop';
      loop: HelixLoopSpec;
    };

export interface TrackSectionConfig extends EnclosureRanges {
  nodes?: TrackControlNode[];
  boostRanges?: [number, number][];
  checkpointTs?: CheckpointMarkerSpec[];
  segments?: TrackSectionSegment[];
  /** Marks a parallel split branch so sampleChunkSections maps branches over a shared sTotal span. */
  isSplitBranch?: boolean;
  /** Suppresses jump-gap ring/connector creation after this section. */
  suppressJumpGapAfter?: boolean;
}

/** Visual skin per track (sky, lighting, ground, road/rail accents). Physics are never affected. */
export interface TrackTheme {
  skyHorizon: string;
  skyMid: string;
  skyZenith: string;
  sunDir: [number, number, number];
  sunColor: string;
  sunIntensity: number;
  hemiSky: string;
  hemiGround: string;
  hemiIntensity: number;
  fogColor: string;
  fogNear: number;
  fogFar: number;
  groundBase: string;
  groundAlt: string;
  groundLine: string;
  groundMajor: string;
  arenaGlow: string;
  roadBase: string;
  roadAccent: string;
  wallColor: string;
  railAccent: string;
  underbelly: string;
  pillarColor: string;
  enclosureShell: string;
  enclosureShellOpacity: number;
  enclosureRib: string;
  ringColor: string;
  boostBg: string;
  boostChevron: string;
  boostRail: string;
}

export interface TrackDefinition {
  id: TrackId;
  name: string;
  theme: TrackTheme;
  sections: TrackSectionConfig[];
}

// ---------------------------------------------------------------------------
// Theme skins
// ---------------------------------------------------------------------------

const THEME_CLASSIC: TrackTheme = {
  skyHorizon: '#c2e6fc',
  skyMid: '#52adf2',
  skyZenith: '#1c66c7',
  sunDir: [0.45, 0.65, -0.55],
  sunColor: '#fffbeb',
  sunIntensity: 2.2,
  hemiSky: '#e0f2fe',
  hemiGround: '#64748b',
  hemiIntensity: 1.15,
  fogColor: '#c8e8ff',
  fogNear: 650,
  fogFar: 2500,
  groundBase: '#cbe3f2',
  groundAlt: '#c1dced',
  groundLine: 'rgba(255, 255, 255, 0.45)',
  groundMajor: 'rgba(14, 116, 144, 0.25)',
  arenaGlow: '#00e5ff',
  roadBase: '#333b48',
  roadAccent: 'rgba(0, 229, 255, 0.35)',
  wallColor: '#cbd5e1',
  railAccent: '#0284c7',
  underbelly: '#1e293b',
  pillarColor: '#94a3b8',
  enclosureShell: '#1e293b',
  enclosureShellOpacity: 1,
  enclosureRib: '#00e5ff',
  ringColor: '#00f5ff',
  boostBg: '#062c3a',
  boostChevron: '#00f5ff',
  boostRail: '#38bdf8',
};

// A: deep blue-violet night, magenta / cyan neon accents
const THEME_NEON_NIGHT: TrackTheme = {
  skyHorizon: '#3a3470',
  skyMid: '#1c1b4a',
  skyZenith: '#0a0b24',
  sunDir: [-0.35, 0.55, -0.6],
  sunColor: '#c7d2fe',
  sunIntensity: 1.25,
  hemiSky: '#8b93ff',
  hemiGround: '#2a1b4a',
  hemiIntensity: 0.95,
  fogColor: '#1d1d45',
  fogNear: 420,
  fogFar: 2000,
  groundBase: '#1a1c3d',
  groundAlt: '#171936',
  groundLine: 'rgba(236, 72, 153, 0.22)',
  groundMajor: 'rgba(56, 189, 248, 0.3)',
  arenaGlow: '#ff2bd6',
  roadBase: '#2b3142',
  roadAccent: 'rgba(255, 43, 214, 0.55)',
  wallColor: '#4b5378',
  railAccent: '#ff2bd6',
  underbelly: '#14162e',
  pillarColor: '#3b4064',
  enclosureShell: '#141632',
  enclosureShellOpacity: 1,
  enclosureRib: '#ff2bd6',
  ringColor: '#ff4fe0',
  boostBg: '#30092d',
  boostChevron: '#ff4fe8',
  boostRail: '#f472b6',
};

// B: amber sunset, low warm sun
const THEME_SUNSET: TrackTheme = {
  skyHorizon: '#ffc58a',
  skyMid: '#f08a5d',
  skyZenith: '#3d4a8f',
  sunDir: [-0.7, 0.22, 0.68],
  sunColor: '#ffbf80',
  sunIntensity: 2.3,
  hemiSky: '#ffd9b0',
  hemiGround: '#6b4a3a',
  hemiIntensity: 1.0,
  fogColor: '#f2b88e',
  fogNear: 520,
  fogFar: 2300,
  groundBase: '#e8c7a3',
  groundAlt: '#dfbc97',
  groundLine: 'rgba(255, 245, 230, 0.4)',
  groundMajor: 'rgba(180, 83, 9, 0.22)',
  arenaGlow: '#fbbf24',
  roadBase: '#3a3640',
  roadAccent: 'rgba(251, 191, 36, 0.45)',
  wallColor: '#e7d6c4',
  railAccent: '#f59e0b',
  underbelly: '#2d2430',
  pillarColor: '#a8968a',
  enclosureShell: '#ffe7c4',
  enclosureShellOpacity: 0.16,
  enclosureRib: '#f59e0b',
  ringColor: '#ffc04d',
  boostBg: '#3a1c06',
  boostChevron: '#ffc13b',
  boostRail: '#f59e0b',
};

// C: high-altitude polar, cold white & ice blue
const THEME_POLAR: TrackTheme = {
  skyHorizon: '#eaf5ff',
  skyMid: '#a3cdf0',
  skyZenith: '#3f78bd',
  sunDir: [0.3, 0.8, 0.4],
  sunColor: '#ffffff',
  sunIntensity: 2.3,
  hemiSky: '#f0f9ff',
  hemiGround: '#8aa0b8',
  hemiIntensity: 1.3,
  fogColor: '#eef6ff',
  fogNear: 700,
  fogFar: 2700,
  groundBase: '#eef4fa',
  groundAlt: '#e2ecf5',
  groundLine: 'rgba(148, 178, 210, 0.35)',
  groundMajor: 'rgba(56, 120, 190, 0.22)',
  arenaGlow: '#7dd3fc',
  roadBase: '#3a4250',
  roadAccent: 'rgba(125, 211, 252, 0.5)',
  wallColor: '#f1f5f9',
  railAccent: '#38bdf8',
  underbelly: '#334155',
  pillarColor: '#cbd5e1',
  enclosureShell: '#e2e8f0',
  enclosureShellOpacity: 1,
  enclosureRib: '#38bdf8',
  ringColor: '#bae6fd',
  boostBg: '#0b2540',
  boostChevron: '#7dd3fc',
  boostRail: '#38bdf8',
};

// D: Canyon Mirage — crisp plateau blue sky + red sandstone ground + racing orange-gold accents
const THEME_CANYON: TrackTheme = {
  skyHorizon: '#fce4c4',
  skyMid: '#5fa4e6',
  skyZenith: '#1d4c8c',
  sunDir: [0.55, 0.62, -0.52],
  sunColor: '#fff5d6',
  sunIntensity: 2.25,
  hemiSky: '#e8f3ff',
  hemiGround: '#b56c47',
  hemiIntensity: 1.15,
  fogColor: '#e8d7c5',
  fogNear: 620,
  fogFar: 2500,
  groundBase: '#d48b62',
  groundAlt: '#c97e54',
  groundLine: 'rgba(255, 238, 220, 0.32)',
  groundMajor: 'rgba(124, 45, 18, 0.28)',
  arenaGlow: '#f97316',
  roadBase: '#333136',
  roadAccent: 'rgba(251, 146, 60, 0.55)',
  wallColor: '#efe1d1',
  railAccent: '#ea580c',
  underbelly: '#2b201b',
  pillarColor: '#b07b5c',
  enclosureShell: '#2e221d',
  enclosureShellOpacity: 1,
  enclosureRib: '#fb923c',
  ringColor: '#ffae2b',
  boostBg: '#381906',
  boostChevron: '#ffae2b',
  boostRail: '#f97316',
};

// Compact node helper for new tracks
function N(
  x: number,
  y: number,
  z: number,
  halfWidth: number,
  bankDeg = 0,
  hasCurb = false,
  hasWall = true
): TrackControlNode {
  return { pos: [x, y, z], halfWidth, bankDeg, hasCurb, hasWall };
}

// ---------------------------------------------------------------------------
// Classic Stadium (preserved 1:1)
// ---------------------------------------------------------------------------

function buildClassicStadiumDef(): TrackDefinition {
  const section0: TrackSectionConfig = {
    nodes: [
      { pos: [0, 20, 12], halfWidth: 8.5, bankDeg: 0, hasCurb: false, hasWall: true },
      { pos: [0, 20, -40], halfWidth: 8.5, bankDeg: 0, hasCurb: false, hasWall: true },
      { pos: [0, 20, -110], halfWidth: 8.5, bankDeg: 0, hasCurb: false, hasWall: true },
      { pos: [0, 20, -180], halfWidth: 8.5, bankDeg: 0, hasCurb: true, hasWall: true },
      { pos: [20, 21, -255], halfWidth: 9.0, bankDeg: -8, hasCurb: true, hasWall: true },
      { pos: [75, 22.5, -330], halfWidth: 9.2, bankDeg: -10, hasCurb: true, hasWall: true },
      { pos: [148, 24, -362], halfWidth: 9.2, bankDeg: -4, hasCurb: true, hasWall: true },
      // Red/White Curb Tech Hairpin Left
      { pos: [218, 24, -360], halfWidth: 9.5, bankDeg: 4, hasCurb: true, hasWall: true },
      { pos: [268, 24, -320], halfWidth: 9.5, bankDeg: 6, hasCurb: true, hasWall: true },
      { pos: [268, 24, -255], halfWidth: 9.5, bankDeg: 6, hasCurb: true, hasWall: true },
      { pos: [208, 24, -225], halfWidth: 9.0, bankDeg: 3, hasCurb: true, hasWall: true },
      { pos: [115, 24, -225], halfWidth: 8.8, bankDeg: 0, hasCurb: true, hasWall: true },
      // S-Chicane West
      { pos: [40, 24.5, -238], halfWidth: 8.8, bankDeg: 4, hasCurb: true, hasWall: true },
      { pos: [-50, 26, -295], halfWidth: 8.8, bankDeg: -5, hasCurb: true, hasWall: true },
      { pos: [-135, 28, -365], halfWidth: 8.8, bankDeg: 5, hasCurb: true, hasWall: true },
      { pos: [-180, 30, -445], halfWidth: 9.0, bankDeg: 0, hasCurb: false, hasWall: true },
      // Boost #2 + Jump Takeoff Ramp
      { pos: [-180, 30, -535], halfWidth: 9.5, bankDeg: 0, hasCurb: false, hasWall: true },
      { pos: [-180, 31.5, -585], halfWidth: 10.0, bankDeg: 0, hasCurb: false, hasWall: true },
      { pos: [-180, 36.5, -625], halfWidth: 10.5, bankDeg: 0, hasCurb: false, hasWall: true },
      { pos: [-180, 44.0, -660], halfWidth: 11.0, bankDeg: 0, hasCurb: false, hasWall: true },
    ],
    boostRanges: [
      [0.068, 0.115],
      [0.872, 0.925],
    ],
    checkpointTs: [
      { t: 0.015, index: 0, isStart: true },
      { t: 0.275, index: 1 },
      { t: 0.855, index: 2 },
    ],
  };

  const section1: TrackSectionConfig = {
    nodes: [
      { pos: [-180, 40.0, -715], halfWidth: 15.0, bankDeg: 0, hasCurb: false, hasWall: true },
      { pos: [-180, 31.0, -775], halfWidth: 15.0, bankDeg: 0, hasCurb: false, hasWall: true },
      { pos: [-180, 22.0, -835], halfWidth: 14.5, bankDeg: 0, hasCurb: false, hasWall: true },
      { pos: [-180, 15.0, -895], halfWidth: 13.0, bankDeg: 0, hasCurb: false, hasWall: true },
      { pos: [-180, 12.0, -965], halfWidth: 10.5, bankDeg: -8, hasCurb: true, hasWall: true },
      // Giant 180 deg Banked Right Bowl (-28 deg inward bank)
      { pos: [-150, 14.5, -1080], halfWidth: 11.0, bankDeg: -24, hasCurb: true, hasWall: true },
      { pos: [-75, 19.0, -1180], halfWidth: 11.5, bankDeg: -28, hasCurb: true, hasWall: true },
      { pos: [35, 19.0, -1190], halfWidth: 11.5, bankDeg: -28, hasCurb: true, hasWall: true },
      { pos: [125, 16.0, -1130], halfWidth: 11.0, bankDeg: -22, hasCurb: true, hasWall: true },
      { pos: [165, 15.0, -1025], halfWidth: 10.0, bankDeg: -8, hasCurb: true, hasWall: true },
      // Fast East Corridor + Boost #3
      { pos: [185, 16.0, -900], halfWidth: 9.2, bankDeg: 0, hasCurb: false, hasWall: true },
      { pos: [265, 17.5, -750], halfWidth: 9.2, bankDeg: -4, hasCurb: true, hasWall: true },
      { pos: [355, 19.0, -570], halfWidth: 9.2, bankDeg: -4, hasCurb: true, hasWall: true },
      { pos: [375, 20.0, -370], halfWidth: 9.2, bankDeg: 0, hasCurb: false, hasWall: true },
      { pos: [365, 20.5, -180], halfWidth: 9.4, bankDeg: -10, hasCurb: true, hasWall: true },
      // Final Sweeper + Boost #4 -> Finish Arch
      { pos: [305, 21, -72], halfWidth: 9.5, bankDeg: -12, hasCurb: true, hasWall: true },
      { pos: [215, 20, -35], halfWidth: 9.0, bankDeg: 0, hasCurb: false, hasWall: true },
      { pos: [125, 20, -35], halfWidth: 9.0, bankDeg: 0, hasCurb: false, hasWall: true },
      { pos: [55, 20, -35], halfWidth: 9.0, bankDeg: 0, hasCurb: false, hasWall: true },
    ],
    boostRanges: [
      [0.54, 0.595],
      [0.83, 0.88],
    ],
    checkpointTs: [
      { t: 0.19, index: 3 },
      { t: 0.65, index: 4 },
      { t: 0.93, index: 5, isFinish: true },
    ],
  };

  return {
    id: 'classic_stadium',
    name: '经典',
    theme: THEME_CLASSIC,
    sections: [section0, section1],
  };
}

// ---------------------------------------------------------------------------
// A · 霓虹立交 — night, neon rib tunnel underpass, finish on the exit of a
// decreasing-radius 145° drift sweeper (no final straight)
// ---------------------------------------------------------------------------

function buildTechRibbonDef(): TrackDefinition {
  const section0: TrackSectionConfig = {
    nodes: [
      N(0, 26, 15, 8.5),
      N(0, 26, -50, 8.5),
      N(0, 26, -135, 8.5),
      N(0, 26, -210, 8.8, 0, true),
      // Hairpin #1 (left)
      N(-45, 25, -275, 9.2, 8, true),
      N(-125, 23, -315, 9.5, 10, true),
      N(-195, 22, -290, 9.5, 8, true),
      N(-215, 22, -230, 9.5, 6, true),
      N(-170, 22, -175, 9.2, 4, true),
      // Dive into the neon tunnel beneath the start straight
      N(-90, 14, -135, 9.0),
      N(0, 10, -105, 9.0),
      N(95, 10, -105, 9.0),
      // Climbing east sweeper (left) + tech S-chicane
      N(185, 14, -140, 9.2, 14, true),
      N(235, 21, -215, 9.2, 14, true),
      N(215, 26, -295, 9.0, 10, true),
      N(145, 28, -350, 8.8, -6, true),
      N(65, 29, -395, 8.8, 6, true),
      N(-25, 30, -420, 9.0),
      // 38m technical hop takeoff (-X)
      N(-110, 31, -420, 9.5),
      N(-160, 34, -420, 10.0),
      N(-200, 40.5, -420, 10.8),
    ],
    boostRanges: [[0.04, 0.095]],
    tunnelRanges: [[0.44, 0.575]],
    checkpointTs: [
      { t: 0.015, index: 0, isStart: true },
      { t: 0.28, index: 1 },
      { t: 0.73, index: 2 },
    ],
  };

  const section1: TrackSectionConfig = {
    nodes: [
      // Catch ramp
      N(-238, 37.5, -420, 14.0),
      N(-295, 30, -420, 13.5),
      N(-355, 24, -420, 11.0, 0, true),
      // Hairpin #2 (left)
      N(-405, 23, -390, 9.5, 8, true),
      N(-418, 23, -330, 9.5, 8, true),
      N(-375, 23, -280, 9.5, 6, true),
      // Diagonal blast with boost
      N(-295, 24, -245, 9.0, -5, true),
      N(-210, 25, -180, 9.0),
      N(-135, 26, -95, 9.0),
      // Decreasing-radius left sweeper -> finish on the exit
      N(-75, 26, -10, 9.2, 6, true),
      N(-35, 26, 40, 9.5, 10, true),
      N(20, 26, 68, 9.5, 12, true),
      N(70, 26, 58, 9.5, 16, true),
      N(98, 26, 20, 9.5, 16, true),
      N(100, 26, -25, 9.2, 6, true),
      // Runoff (passes over the neon tunnel)
      N(98, 26, -85, 9.2),
      N(96, 26, -145, 9.2),
    ],
    boostRanges: [[0.44, 0.5]],
    checkpointTs: [
      { t: 0.12, index: 3 },
      { t: 0.45, index: 4 },
      { t: 0.86, index: 5, isFinish: true },
    ],
  };

  return {
    id: 'tech_ribbon',
    name: '立交',
    theme: THEME_NEON_NIGHT,
    sections: [section0, section1],
  };
}

// ---------------------------------------------------------------------------
// B · 全油门天际线 — sunset, glass dome over the west wallride, finish after
// a 58m cliff drop onto a long descending catch hill (Drop-to-Finish)
// ---------------------------------------------------------------------------

function buildFullspeedHorizonDef(): TrackDefinition {
  const section0: TrackSectionConfig = {
    nodes: [
      N(0, 34, 20, 9.0),
      N(0, 34, -60, 9.0),
      N(0, 34, -160, 9.2, -6),
      // Right descent -> East 46° left wallride
      N(45, 30, -280, 10.0, -16, true),
      N(145, 24, -390, 10.5, -22, true),
      N(285, 20, -470, 11.0, 0, true),
      N(435, 22, -520, 12.0, 32, true),
      N(545, 28, -625, 12.5, 44, true),
      N(575, 34, -775, 12.5, 46, true),
      N(500, 34, -920, 12.0, 38, true),
      N(365, 30, -1015, 11.0, 20, true),
      N(205, 28, -1050, 10.0),
      // Jump #1 takeoff (-X)
      N(60, 28, -1050, 10.0),
      N(-35, 31, -1050, 10.5),
      N(-100, 39, -1050, 11.0),
      N(-145, 48, -1050, 11.5),
    ],
    boostRanges: [
      [0.03, 0.08],
      [0.8, 0.87],
    ],
    checkpointTs: [
      { t: 0.015, index: 0, isStart: true },
      { t: 0.44, index: 1 },
      { t: 0.78, index: 2 },
    ],
  };

  const section1: TrackSectionConfig = {
    nodes: [
      N(-209, 44, -1050, 15.5),
      N(-290, 33, -1050, 15.0),
      N(-375, 24, -1050, 12.5),
      N(-465, 24, -1050, 11.0),
      N(-540, 28, -1050, 11.0),
      N(-595, 37, -1050, 11.5),
      N(-640, 47, -1050, 12.0),
    ],
    boostRanges: [[0.44, 0.68]],
    checkpointTs: [{ t: 0.68, index: 3 }],
  };

  const section2: TrackSectionConfig = {
    nodes: [
      // Catch #2 -> West 42° wallride under a glass dome
      N(-710, 43, -1050, 15.5),
      N(-790, 31, -1050, 15.0),
      N(-870, 20, -1045, 13.0, 14, true),
      N(-945, 16, -955, 12.5, 36, true),
      N(-960, 22, -810, 12.5, 42, true),
      N(-910, 28, -665, 12.0, 34, true),
      N(-805, 30, -540, 11.0, 20, true),
      N(-665, 28, -445, 10.0, 8, true),
      // Long climb to the 58m cliff, straight along (0.6, 0.8)
      N(-545, 32, -345, 9.8, -4),
      N(-440, 38, -225, 9.8, -4),
      N(-360, 45, -115, 10.0),
      N(-300, 51, -35, 10.5),
      N(-252, 55, 29, 11.0),
      N(-216, 58, 77, 11.5),
    ],
    boostRanges: [[0.8, 0.88]],
    domeRanges: [[0.17, 0.52]],
    checkpointTs: [{ t: 0.48, index: 4 }],
  };

  const section3: TrackSectionConfig = {
    nodes: [
      // Long descending catch hill (follows the flight arc), finish at the bottom transition
      N(-180, 50, 125, 15.0),
      N(-138, 42, 181, 15.0),
      N(-96, 28, 237, 14.0),
      N(-54, 16, 293, 12.0),
      N(-18, 13, 341, 11.0),
      N(24, 13, 397, 10.0),
      N(66, 13, 453, 10.0),
    ],
    boostRanges: [],
    checkpointTs: [{ t: 0.66, index: 5, isFinish: true }],
  };

  return {
    id: 'fullspeed_horizon',
    name: '天际线',
    theme: THEME_SUNSET,
    sections: [section0, section1, section2, section3],
  };
}

// ---------------------------------------------------------------------------
// C · 螺旋天穹 — polar, 360° loop with steel frame, finish at the end of a
// narrow unguarded sky bridge
// ---------------------------------------------------------------------------

function buildSkywaySpiralDef(): TrackDefinition {
  const section0: TrackSectionConfig = {
    segments: [
      {
        kind: 'spline',
        nodes: [
          N(0, 18, 20, 9.0),
          N(0, 18, -80, 9.0),
          N(0, 18, -195, 9.0),
          N(0, 18, -320, 9.2),
          N(0, 20, -430, 9.5),
          N(0, 22, -520, 9.5),
        ],
        boostRanges: [
          [0.12, 0.3],
          [0.65, 0.96],
        ],
        checkpointTs: [{ t: 0.03, index: 0, isStart: true }],
      },
      {
        kind: 'helix_loop',
        loop: { radius: 40, lateralShift: 26, halfWidth: 9.5, hasWall: true },
      },
      {
        kind: 'spline',
        nodes: [
          N(26, 22, -520, 9.5),
          N(26, 22, -640, 9.5),
          // Climbing right sweep to the 68m skyway peak + corkscrew descent
          N(38, 26, -770, 9.5, -10, true),
          N(108, 36, -910, 10.0, -18, true),
          N(235, 50, -1025, 10.5, -22, true),
          N(400, 62, -1060, 10.5, -20, true),
          N(560, 68, -990, 10.5, -18, true),
          N(665, 64, -850, 11.0, -26, true),
          N(665, 54, -685, 11.0, -26, true),
          N(575, 42, -555, 10.5, -20, true),
          N(435, 32, -515, 10.0, -8, true),
          // Left inflection onto the +Z jump ramp at x=310
          N(330, 26, -425, 9.5, 10, true),
          N(310, 24, -310, 9.5),
          N(310, 27, -240, 10.0),
          N(310, 34, -190, 10.5),
          N(310, 43, -150, 11.0),
        ],
        boostRanges: [
          [0.46, 0.52],
          [0.85, 0.92],
        ],
        checkpointTs: [
          { t: 0.05, index: 1 },
          { t: 0.5, index: 2 },
          { t: 0.86, index: 3 },
        ],
      },
    ],
  };

  const section1: TrackSectionConfig = {
    nodes: [
      // Catch ramp
      N(310, 39, -90, 15.0),
      N(310, 30, -25, 14.5),
      N(310, 27, 40, 12.0),
      N(310, 29, 100, 8.0),
      // Narrow unguarded sky bridge (10m wide) with a gentle S
      N(307, 31, 160, 5.0, 0, false, false),
      N(301, 33, 220, 5.0, 0, false, false),
      N(304, 34, 280, 5.0, 0, false, false),
      N(312, 34, 340, 5.0, 0, false, false),
      N(316, 34, 395, 5.0, 0, false, false),
      // Runoff platform
      N(318, 34, 440, 11.0),
      N(318, 34, 500, 11.0),
      N(318, 34, 560, 11.0),
    ],
    boostRanges: [],
    checkpointTs: [
      { t: 0.25, index: 4 },
      { t: 0.72, index: 5, isFinish: true },
    ],
  };

  return {
    id: 'skyway_spiral',
    name: '极地',
    theme: THEME_POLAR,
    sections: [section0, section1],
  };
}

// ---------------------------------------------------------------------------
// D · 过山车波浪 — industrial, blind crest inside a steel tunnel, finish
// mounted on the back half of a 32° banked bowl
// ---------------------------------------------------------------------------

function buildRollercoasterRushDef(): TrackDefinition {
  const section0: TrackSectionConfig = {
    nodes: [
      N(0, 16, 20, 8.8),
      N(0, 16, -60, 8.8),
      N(0, 16, -150, 9.0),
      // Camelback rollers (3rd crest inside a steel tunnel)
      N(0, 23, -210, 9.2),
      N(0, 15, -270, 9.2),
      N(0, 23, -330, 9.2),
      N(0, 15, -390, 9.2),
      N(0, 24, -455, 9.2),
      N(0, 16, -520, 9.5),
      // Flowing banked S-curves
      N(-55, 17, -620, 9.8, 18, true),
      N(-155, 20, -715, 10.0, 18, true),
      N(-175, 22, -835, 10.2, -14, true),
      N(-90, 21, -945, 10.5, -24, true),
      N(55, 23, -1010, 10.5, -22, true),
      N(200, 25, -985, 10.2, -18, true),
      N(305, 23, -890, 10.0, -14, true),
      N(315, 20, -755, 9.8, -8, true),
      N(260, 22, -625, 9.5, -10, true),
      // Diagonal cross-over jump takeoff along (-0.6, +0.8)
      N(174, 28, -532, 9.5),
      N(126, 31, -468, 10.0),
      N(84, 36, -412, 10.5),
      N(54, 44.5, -372, 11.0),
    ],
    boostRanges: [
      [0.03, 0.08],
      [0.85, 0.92],
    ],
    tunnelRanges: [[0.3, 0.375]],
    checkpointTs: [
      { t: 0.015, index: 0, isStart: true },
      { t: 0.27, index: 1 },
      { t: 0.65, index: 2 },
      { t: 0.8964, index: 3 },
    ],
  };

  const section1: TrackSectionConfig = {
    nodes: [
      // Catch ramp passing over the rollers
      N(19.2, 41.5, -325.6, 15.0),
      N(-22.8, 32.5, -269.6, 14.5),
      N(-64.8, 24.0, -213.6, 12.5),
      // 32° banked bowl (left), finish on its back half
      N(-110, 20, -150, 11.0, 12, true),
      N(-165, 19, -75, 12.0, 24, true),
      N(-195, 20, 10, 12.5, 32, true),
      N(-180, 22, 95, 12.5, 32, true),
      N(-120, 23, 160, 12.5, 32, true),
      N(-35, 22, 195, 12.0, 22, true),
      N(60, 20, 205, 11.0, 8, true),
      N(150, 20, 205, 10.0),
    ],
    boostRanges: [[0.2, 0.28]],
    checkpointTs: [
      { t: 0.38, index: 4 },
      { t: 0.68, index: 5, isFinish: true },
    ],
  };

  return {
    id: 'rollercoaster_rush',
    name: '峡谷',
    theme: THEME_CANYON,
    sections: [section0, section1],
  };
}

export function getTrackDefinition(id: TrackId): TrackDefinition {
  switch (id) {
    case 'tech_ribbon':
      return buildTechRibbonDef();
    case 'fullspeed_horizon':
      return buildFullspeedHorizonDef();
    case 'skyway_spiral':
      return buildSkywaySpiralDef();
    case 'rollercoaster_rush':
      return buildRollercoasterRushDef();
    case 'classic_stadium':
    case 'endless_survival':
    default:
      return buildClassicStadiumDef();
  }
}

// ---------------------------------------------------------------------------
// Endless Mode 5-Biome Cycle & Smooth Theme Interpolation
// ---------------------------------------------------------------------------

export const ENDLESS_THEME_CYCLE: readonly TrackTheme[] = [
  THEME_CLASSIC,
  THEME_SUNSET,
  THEME_NEON_NIGHT,
  THEME_POLAR,
  THEME_CANYON,
];

export const ENDLESS_THEME_NAMES: readonly string[] = [
  '经典白昼',
  '日落余晖',
  '霓虹紫夜',
  '极地冰雪',
  '红岩峡谷',
];

export const ENDLESS_BIOME_SPAN = 900;
export const ENDLESS_TRANSITION_SPAN = 200;

export interface BiomeBlendResult {
  fromIdx: number;
  toIdx: number;
  alpha: number;
  fromTheme: TrackTheme;
  toTheme: TrackTheme;
  biomeName: string;
}

export function computeBiomeBlend(distanceMeters: number): BiomeBlendResult {
  const d = Math.max(0, Number.isFinite(distanceMeters) ? distanceMeters : 0);
  const count = ENDLESS_THEME_CYCLE.length;
  const spanIdx = Math.floor(d / ENDLESS_BIOME_SPAN);
  const fromIdx = ((spanIdx % count) + count) % count;
  const toIdx = (fromIdx + 1) % count;
  const localDist = d - spanIdx * ENDLESS_BIOME_SPAN;
  const transitionStart = ENDLESS_BIOME_SPAN - ENDLESS_TRANSITION_SPAN;

  let alpha = 0;
  if (localDist > transitionStart && ENDLESS_TRANSITION_SPAN > 0) {
    const raw = THREE.MathUtils.clamp((localDist - transitionStart) / ENDLESS_TRANSITION_SPAN, 0, 1);
    alpha = raw * raw * (3 - 2 * raw);
  }

  return {
    fromIdx,
    toIdx,
    alpha,
    fromTheme: ENDLESS_THEME_CYCLE[fromIdx],
    toTheme: ENDLESS_THEME_CYCLE[toIdx],
    biomeName: alpha >= 0.5 ? ENDLESS_THEME_NAMES[toIdx] : ENDLESS_THEME_NAMES[fromIdx],
  };
}

const _tmpColA = new THREE.Color();
const _tmpColB = new THREE.Color();
const _tmpDirA = new THREE.Vector3();
const _tmpDirB = new THREE.Vector3();
const RGBA_RE = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/i;

function parseRgba(str: string): [number, number, number, number] {
  const m = RGBA_RE.exec(str.trim());
  if (m) {
    return [
      Number(m[1]),
      Number(m[2]),
      Number(m[3]),
      m[4] !== undefined ? Number(m[4]) : 1,
    ];
  }
  _tmpColA.set(str);
  return [
    Math.round(_tmpColA.r * 255),
    Math.round(_tmpColA.g * 255),
    Math.round(_tmpColA.b * 255),
    1,
  ];
}

function lerpThemeColor(from: string, to: string, alpha: number): string {
  if (from.trim().toLowerCase().startsWith('rgb') || to.trim().toLowerCase().startsWith('rgb')) {
    const a = parseRgba(from);
    const b = parseRgba(to);
    const r = Math.round(THREE.MathUtils.lerp(a[0], b[0], alpha));
    const g = Math.round(THREE.MathUtils.lerp(a[1], b[1], alpha));
    const bl = Math.round(THREE.MathUtils.lerp(a[2], b[2], alpha));
    const op = THREE.MathUtils.lerp(a[3], b[3], alpha);
    return `rgba(${r}, ${g}, ${bl}, ${Number(op.toFixed(3))})`;
  }
  _tmpColA.set(from);
  _tmpColB.set(to);
  _tmpColA.lerp(_tmpColB, alpha);
  return `#${_tmpColA.getHexString()}`;
}

export function buildInterpolatedTheme(from: TrackTheme, to: TrackTheme, alpha: number): TrackTheme {
  const a = THREE.MathUtils.clamp(alpha, 0, 1);
  if (a <= 1e-4) {
    return { ...from, sunDir: [from.sunDir[0], from.sunDir[1], from.sunDir[2]] };
  }
  if (a >= 1 - 1e-4) {
    return { ...to, sunDir: [to.sunDir[0], to.sunDir[1], to.sunDir[2]] };
  }

  _tmpDirA.set(from.sunDir[0], from.sunDir[1], from.sunDir[2]).normalize();
  _tmpDirB.set(to.sunDir[0], to.sunDir[1], to.sunDir[2]).normalize();
  _tmpDirA.lerp(_tmpDirB, a);
  if (_tmpDirA.lengthSq() < 1e-6) {
    _tmpDirA.set(0.3, 0.7, -0.5);
  }
  _tmpDirA.normalize();
  if (_tmpDirA.y < 0.18) {
    _tmpDirA.y = 0.18;
    _tmpDirA.normalize();
  }

  return {
    skyHorizon: lerpThemeColor(from.skyHorizon, to.skyHorizon, a),
    skyMid: lerpThemeColor(from.skyMid, to.skyMid, a),
    skyZenith: lerpThemeColor(from.skyZenith, to.skyZenith, a),
    sunDir: [_tmpDirA.x, _tmpDirA.y, _tmpDirA.z],
    sunColor: lerpThemeColor(from.sunColor, to.sunColor, a),
    sunIntensity: THREE.MathUtils.lerp(from.sunIntensity, to.sunIntensity, a),
    hemiSky: lerpThemeColor(from.hemiSky, to.hemiSky, a),
    hemiGround: lerpThemeColor(from.hemiGround, to.hemiGround, a),
    hemiIntensity: THREE.MathUtils.lerp(from.hemiIntensity, to.hemiIntensity, a),
    fogColor: lerpThemeColor(from.fogColor, to.fogColor, a),
    fogNear: THREE.MathUtils.lerp(from.fogNear, to.fogNear, a),
    fogFar: THREE.MathUtils.lerp(from.fogFar, to.fogFar, a),
    groundBase: lerpThemeColor(from.groundBase, to.groundBase, a),
    groundAlt: lerpThemeColor(from.groundAlt, to.groundAlt, a),
    groundLine: lerpThemeColor(from.groundLine, to.groundLine, a),
    groundMajor: lerpThemeColor(from.groundMajor, to.groundMajor, a),
    arenaGlow: lerpThemeColor(from.arenaGlow, to.arenaGlow, a),
    roadBase: lerpThemeColor(from.roadBase, to.roadBase, a),
    roadAccent: lerpThemeColor(from.roadAccent, to.roadAccent, a),
    wallColor: lerpThemeColor(from.wallColor, to.wallColor, a),
    railAccent: lerpThemeColor(from.railAccent, to.railAccent, a),
    underbelly: lerpThemeColor(from.underbelly, to.underbelly, a),
    pillarColor: lerpThemeColor(from.pillarColor, to.pillarColor, a),
    enclosureShell: lerpThemeColor(from.enclosureShell, to.enclosureShell, a),
    enclosureShellOpacity: THREE.MathUtils.lerp(from.enclosureShellOpacity, to.enclosureShellOpacity, a),
    enclosureRib: lerpThemeColor(from.enclosureRib, to.enclosureRib, a),
    ringColor: lerpThemeColor(from.ringColor, to.ringColor, a),
    boostBg: lerpThemeColor(from.boostBg, to.boostBg, a),
    boostChevron: lerpThemeColor(from.boostChevron, to.boostChevron, a),
    boostRail: lerpThemeColor(from.boostRail, to.boostRail, a),
  };
}
