import {
  DEFAULT_TRACK_ID,
  isStandardTrackId,
  isValidTrackId,
  STANDARD_TRACK_PRESETS,
  TrackId,
} from '../track/TrackRegistry';
import {
  DEFAULT_ENDLESS_DIFFICULTY,
  DEFAULT_TUNING,
  ENDLESS_DIFFICULTY_IDS,
  EndlessDifficultyId,
  isValidEndlessDifficulty,
  PbGhostData,
  VehicleTuning,
} from '../types';

export const PB_TIME_KEY = 'tm_stadium_pb_ms';
export const PB_SPLITS_KEY = 'tm_stadium_pb_splits';
export const PB_GHOST_STORAGE_KEY = 'tm_stadium_pb_ghost_v1';
export const ENDLESS_BEST_DISTANCE_KEY = 'tm_stadium_endless_best_dist_v1';
export const ENDLESS_DIFFICULTY_STORAGE_KEY = 'tm_stadium_endless_difficulty_v1';
export const TRACK_STORAGE_KEY = 'tm_stadium_track_id_v1';
export const PB_GHOST_ENABLED_KEY = 'tm_stadium_pb_ghost_enabled_v1';
export const INPUT_OVERLAY_ENABLED_KEY = 'tm_stadium_input_overlay_v1';
export const MINIMAP_ENABLED_KEY = 'tm_stadium_minimap_enabled_v1';
export const TUNING_STORAGE_KEY = 'tm_stadium_tuning_v1';
export const COLOR_STORAGE_KEY = 'tm_stadium_car_color_v1';
export const PLAYER_NAME_STORAGE_KEY = 'tm_stadium_player_name_v1';

export const BACKUP_SCHEMA = 'tm-stadium-backup' as const;
export const BACKUP_VERSION = 1 as const;

export function getPbTimeStorageKey(trackId: TrackId): string {
  return trackId === DEFAULT_TRACK_ID ? PB_TIME_KEY : `${PB_TIME_KEY}_${trackId}`;
}

export function getPbSplitsStorageKey(trackId: TrackId): string {
  return trackId === DEFAULT_TRACK_ID ? PB_SPLITS_KEY : `${PB_SPLITS_KEY}_${trackId}`;
}

export function getPbGhostStorageKey(trackId: TrackId): string {
  return trackId === DEFAULT_TRACK_ID ? PB_GHOST_STORAGE_KEY : `${PB_GHOST_STORAGE_KEY}_${trackId}`;
}

export function getEndlessBestDistanceKey(difficulty: EndlessDifficultyId): string {
  return `tm_stadium_endless_best_dist_${difficulty}_v1`;
}

export function readEndlessBestDistance(difficulty: EndlessDifficultyId): number | null {
  try {
    const raw = localStorage.getItem(getEndlessBestDistanceKey(difficulty));
    if (raw !== null) {
      const n = Number(raw);
      if (Number.isFinite(n) && n > 0) return Math.floor(n);
    }
    if (difficulty === 'easy') {
      const legacy = localStorage.getItem(ENDLESS_BEST_DISTANCE_KEY);
      if (legacy !== null) {
        const n = Number(legacy);
        if (Number.isFinite(n) && n > 0) return Math.floor(n);
      }
    }
    return null;
  } catch {
    return null;
  }
}

export function writeEndlessBestDistance(difficulty: EndlessDifficultyId, meters: number): void {
  if (!Number.isFinite(meters) || meters <= 0) return;
  try {
    localStorage.setItem(getEndlessBestDistanceKey(difficulty), String(Math.floor(meters)));
  } catch {
    // ignore storage quota errors
  }
}

export interface TrackBackupEntry {
  pbTimeMs?: number;
  pbSplits?: number[];
  pbGhost?: PbGhostData;
}

export interface BackupPreferences {
  trackId?: TrackId;
  endlessDifficulty?: EndlessDifficultyId;
  pbGhostEnabled?: boolean;
  inputOverlayEnabled?: boolean;
  minimapEnabled?: boolean;
}

export interface SaveBackupProfile {
  playerName?: string;
  carColor?: string;
  tuning?: VehicleTuning;
  preferences?: BackupPreferences;
}

export interface SaveBackupV1 {
  schema: typeof BACKUP_SCHEMA;
  version: typeof BACKUP_VERSION;
  exportedAt: string;
  app: 'TM Stadium P2P';
  tracks: Partial<Record<TrackId, TrackBackupEntry>>;
  endlessBestDistances?: Partial<Record<EndlessDifficultyId, number>>;
  profile?: SaveBackupProfile;
}

export interface LocalTrackSummary {
  trackId: TrackId;
  name: string;
  pbTimeMs: number | null;
  pbSplits: number[];
  hasGhost: boolean;
  hasInputs: boolean;
  ghostBytes: number;
}

export interface LocalSaveSummary {
  tracks: LocalTrackSummary[];
  endlessBestDistances: Record<EndlessDifficultyId, number | null>;
  profile: Required<Pick<SaveBackupProfile, 'playerName' | 'carColor' | 'tuning'>> & {
    preferences: Required<BackupPreferences>;
  };
}

export interface ExportBackupOptions {
  trackIds: TrackId[];
  includePbTime: boolean;
  includePbGhost: boolean;
  includeProfile: boolean;
  fallbackPlayerName?: string;
  fallbackCarColor?: string;
  fallbackTuning?: VehicleTuning;
}

export type ImportStrategy = 'merge_faster' | 'overwrite';

export interface ImportBackupOptions {
  trackIds: TrackId[];
  includeProfile: boolean;
  strategy: ImportStrategy;
}

export interface ImportBackupResult {
  updatedTracks: number;
  skippedTracks: number;
  failedTracks: TrackId[];
  appliedProfile: boolean;
}

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

export function isValidHexColor(val: unknown): val is string {
  return typeof val === 'string' && HEX_COLOR_RE.test(val.trim());
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

export function sanitizeTuning(input: Partial<VehicleTuning> | null | undefined): VehicleTuning {
  const num = (v: unknown, fb: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fb);
  return {
    steeringSensitivity: clamp(
      Math.round(num(input?.steeringSensitivity, DEFAULT_TUNING.steeringSensitivity) * 100) / 100,
      0.6,
      1.5
    ),
    driftGrip: clamp(Math.round(num(input?.driftGrip, DEFAULT_TUNING.driftGrip) * 100) / 100, 0.5, 1.5),
    topSpeed: clamp(Math.round(num(input?.topSpeed, DEFAULT_TUNING.topSpeed) * 100) / 100, 0.8, 1.3),
    gravityScale: clamp(Math.round(num(input?.gravityScale, DEFAULT_TUNING.gravityScale) * 100) / 100, 0.8, 1.3),
  };
}

function decodeBase64ByteLength(b64: string): number | null {
  try {
    const bin = atob(b64);
    return bin.length;
  } catch {
    return null;
  }
}

export function isValidPbGhostData(raw: unknown): raw is PbGhostData {
  if (!raw || typeof raw !== 'object') return false;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.totalTimeMs !== 'number' || !Number.isFinite(obj.totalTimeMs) || obj.totalTimeMs <= 0) {
    return false;
  }
  if (typeof obj.sampleHz !== 'number' || !Number.isFinite(obj.sampleHz) || obj.sampleHz < 1 || obj.sampleHz > 240) {
    return false;
  }
  if (typeof obj.dataB64 !== 'string' || obj.dataB64.length === 0) {
    return false;
  }
  const byteLen = decodeBase64ByteLength(obj.dataB64);
  // 7 Float32 values per frame = 28 bytes/frame, minimum 2 frames = 56 bytes
  if (byteLen === null || byteLen < 56 || byteLen % 28 !== 0) {
    return false;
  }
  if (obj.inputsB64 !== undefined) {
    if (typeof obj.inputsB64 !== 'string') return false;
    if (obj.inputsB64.length > 0) {
      const inpLen = decodeBase64ByteLength(obj.inputsB64);
      if (inpLen === null || inpLen < 2) return false;
    }
  }
  return true;
}

function readLocalPbTime(trackId: TrackId): number | null {
  try {
    const raw = localStorage.getItem(getPbTimeStorageKey(trackId));
    if (!raw) return null;
    const n = Number(raw);
    return Number.isFinite(n) && n > 0 ? n : null;
  } catch {
    return null;
  }
}

function readLocalPbSplits(trackId: TrackId): number[] {
  try {
    const raw = localStorage.getItem(getPbSplitsStorageKey(trackId));
    if (!raw) return [];
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return [];
    return arr.filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0);
  } catch {
    return [];
  }
}

function readLocalPbGhost(trackId: TrackId): PbGhostData | null {
  try {
    const raw = localStorage.getItem(getPbGhostStorageKey(trackId));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return isValidPbGhostData(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function inspectLocalSaveSummary(fallback?: {
  playerName?: string;
  carColor?: string;
  tuning?: VehicleTuning;
}): LocalSaveSummary {
  const tracks: LocalTrackSummary[] = STANDARD_TRACK_PRESETS.map((preset) => {
    const pbTimeMs = readLocalPbTime(preset.id);
    const pbSplits = readLocalPbSplits(preset.id);
    const ghost = readLocalPbGhost(preset.id);
    return {
      trackId: preset.id,
      name: preset.name,
      pbTimeMs,
      pbSplits,
      hasGhost: ghost !== null,
      hasInputs: Boolean(ghost?.inputsB64 && ghost.inputsB64.length > 0),
      ghostBytes: ghost ? JSON.stringify(ghost).length : 0,
    };
  });

  const endlessBestDistances: Record<EndlessDifficultyId, number | null> = {
    easy: readEndlessBestDistance('easy'),
    normal: readEndlessBestDistance('normal'),
    hard: readEndlessBestDistance('hard'),
  };

  let playerName = (fallback?.playerName ?? 'Racer').trim().slice(0, 12) || 'Racer';
  let carColor = isValidHexColor(fallback?.carColor) ? fallback!.carColor.toUpperCase() : '#FFE600';
  let tuning = sanitizeTuning(fallback?.tuning);
  let trackId: TrackId = DEFAULT_TRACK_ID;
  let endlessDifficulty: EndlessDifficultyId = DEFAULT_ENDLESS_DIFFICULTY;
  let pbGhostEnabled = true;
  let inputOverlayEnabled = false;
  let minimapEnabled = true;

  try {
    const savedName = localStorage.getItem(PLAYER_NAME_STORAGE_KEY);
    if (savedName && savedName.trim().length > 0) {
      playerName = savedName.trim().slice(0, 12);
    }
    const savedColor = localStorage.getItem(COLOR_STORAGE_KEY);
    if (isValidHexColor(savedColor)) {
      carColor = savedColor.trim().toUpperCase();
    }
    const savedTuning = localStorage.getItem(TUNING_STORAGE_KEY);
    if (savedTuning) {
      tuning = sanitizeTuning(JSON.parse(savedTuning) as Partial<VehicleTuning>);
    }
    const savedTrack = localStorage.getItem(TRACK_STORAGE_KEY);
    if (isValidTrackId(savedTrack)) {
      trackId = savedTrack;
    }
    const savedEndlessDiff = localStorage.getItem(ENDLESS_DIFFICULTY_STORAGE_KEY);
    if (isValidEndlessDifficulty(savedEndlessDiff)) {
      endlessDifficulty = savedEndlessDiff;
    }
    const savedGhostPref = localStorage.getItem(PB_GHOST_ENABLED_KEY);
    if (savedGhostPref === '0') pbGhostEnabled = false;
    const savedInputPref = localStorage.getItem(INPUT_OVERLAY_ENABLED_KEY);
    if (savedInputPref === '1') inputOverlayEnabled = true;
    const savedMinimapPref = localStorage.getItem(MINIMAP_ENABLED_KEY);
    if (savedMinimapPref === '0') minimapEnabled = false;
  } catch {
    // ignore storage read errors
  }

  return {
    tracks,
    endlessBestDistances,
    profile: {
      playerName,
      carColor,
      tuning,
      preferences: {
        trackId,
        endlessDifficulty,
        pbGhostEnabled,
        inputOverlayEnabled,
        minimapEnabled,
      },
    },
  };
}

export function buildSaveBackup(options: ExportBackupOptions): SaveBackupV1 {
  const summary = inspectLocalSaveSummary({
    playerName: options.fallbackPlayerName,
    carColor: options.fallbackCarColor,
    tuning: options.fallbackTuning,
  });

  const tracks: Partial<Record<TrackId, TrackBackupEntry>> = {};
  const selectedSet = new Set(options.trackIds);

  for (const preset of STANDARD_TRACK_PRESETS) {
    if (!selectedSet.has(preset.id)) continue;
    const entry: TrackBackupEntry = {};

    if (options.includePbTime) {
      const pbTimeMs = readLocalPbTime(preset.id);
      if (pbTimeMs !== null) {
        entry.pbTimeMs = Math.round(pbTimeMs);
        const splits = readLocalPbSplits(preset.id);
        if (splits.length > 0) {
          entry.pbSplits = splits.map((s) => Math.round(s));
        }
      }
    }

    if (options.includePbGhost) {
      const ghost = readLocalPbGhost(preset.id);
      if (ghost) {
        entry.pbGhost = ghost;
      }
    }

    if (entry.pbTimeMs !== undefined || entry.pbGhost !== undefined) {
      tracks[preset.id] = entry;
    }
  }

  const backup: SaveBackupV1 = {
    schema: BACKUP_SCHEMA,
    version: BACKUP_VERSION,
    exportedAt: new Date().toISOString(),
    app: 'TM Stadium P2P',
    tracks,
  };

  if (options.includePbTime) {
    const endlessBest: Partial<Record<EndlessDifficultyId, number>> = {};
    for (const diff of ENDLESS_DIFFICULTY_IDS) {
      const dist = readEndlessBestDistance(diff);
      if (dist !== null && dist > 0) {
        endlessBest[diff] = Math.floor(dist);
      }
    }
    if (Object.keys(endlessBest).length > 0) {
      backup.endlessBestDistances = endlessBest;
    }
  }

  if (options.includeProfile) {
    backup.profile = {
      playerName: summary.profile.playerName,
      carColor: summary.profile.carColor,
      tuning: summary.profile.tuning,
      preferences: summary.profile.preferences,
    };
  }

  return backup;
}

export type ParseBackupResult =
  | { ok: true; backup: SaveBackupV1 }
  | { ok: false; error: string };

export function parseAndValidateBackup(rawText: string): ParseBackupResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return { ok: false, error: '文件不是有效的 JSON 格式' };
  }

  if (!parsed || typeof parsed !== 'object') {
    return { ok: false, error: 'JSON 根节点格式无效' };
  }
  const root = parsed as Record<string, unknown>;

  if (root.schema !== BACKUP_SCHEMA) {
    return { ok: false, error: '不是有效的 TM Stadium 备份文件（schema 不匹配）' };
  }
  if (root.version !== BACKUP_VERSION) {
    return { ok: false, error: `不支持的备份版本（version=${String(root.version)}）` };
  }
  if (!root.tracks || typeof root.tracks !== 'object' || Array.isArray(root.tracks)) {
    return { ok: false, error: '备份文件缺少有效的赛道记录对象 (tracks)' };
  }

  const cleanTracks: Partial<Record<TrackId, TrackBackupEntry>> = {};
  const rawTracks = root.tracks as Record<string, unknown>;

  for (const [key, val] of Object.entries(rawTracks)) {
    if (!isStandardTrackId(key) || !val || typeof val !== 'object') continue;
    const rawEntry = val as Record<string, unknown>;
    const cleanEntry: TrackBackupEntry = {};

    if (typeof rawEntry.pbTimeMs === 'number' && Number.isFinite(rawEntry.pbTimeMs) && rawEntry.pbTimeMs > 0) {
      cleanEntry.pbTimeMs = Math.round(rawEntry.pbTimeMs);
    }
    if (Array.isArray(rawEntry.pbSplits)) {
      const splits = rawEntry.pbSplits.filter(
        (v): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0
      );
      if (splits.length > 0) {
        cleanEntry.pbSplits = splits.map((s) => Math.round(s));
      }
    }
    if (isValidPbGhostData(rawEntry.pbGhost)) {
      cleanEntry.pbGhost = {
        totalTimeMs: Math.round(rawEntry.pbGhost.totalTimeMs),
        sampleHz: rawEntry.pbGhost.sampleHz,
        dataB64: rawEntry.pbGhost.dataB64,
        ...(rawEntry.pbGhost.inputsB64 ? { inputsB64: rawEntry.pbGhost.inputsB64 } : {}),
      };
    }

    if (cleanEntry.pbTimeMs !== undefined || cleanEntry.pbGhost !== undefined) {
      cleanTracks[key] = cleanEntry;
    }
  }

  let cleanEndlessBest: Partial<Record<EndlessDifficultyId, number>> | undefined;
  if (root.endlessBestDistances && typeof root.endlessBestDistances === 'object' && !Array.isArray(root.endlessBestDistances)) {
    const rawEndless = root.endlessBestDistances as Record<string, unknown>;
    const collected: Partial<Record<EndlessDifficultyId, number>> = {};
    for (const diff of ENDLESS_DIFFICULTY_IDS) {
      const v = rawEndless[diff];
      if (typeof v === 'number' && Number.isFinite(v) && v > 0) {
        collected[diff] = Math.floor(v);
      }
    }
    if (Object.keys(collected).length > 0) {
      cleanEndlessBest = collected;
    }
  }

  let cleanProfile: SaveBackupProfile | undefined;
  if (root.profile !== undefined) {
    if (!root.profile || typeof root.profile !== 'object' || Array.isArray(root.profile)) {
      return { ok: false, error: '备份文件中的涂装调参格式 (profile) 无效' };
    }
    const rp = root.profile as Record<string, unknown>;
    cleanProfile = {};

    if (typeof rp.playerName === 'string' && rp.playerName.trim().length > 0) {
      cleanProfile.playerName = rp.playerName.trim().slice(0, 12);
    }
    if (isValidHexColor(rp.carColor)) {
      cleanProfile.carColor = rp.carColor.trim().toUpperCase();
    }
    if (rp.tuning && typeof rp.tuning === 'object') {
      cleanProfile.tuning = sanitizeTuning(rp.tuning as Partial<VehicleTuning>);
    }
    if (rp.preferences && typeof rp.preferences === 'object') {
      const rpref = rp.preferences as Record<string, unknown>;
      const prefs: BackupPreferences = {};
      if (isValidTrackId(rpref.trackId)) prefs.trackId = rpref.trackId;
      if (isValidEndlessDifficulty(rpref.endlessDifficulty)) prefs.endlessDifficulty = rpref.endlessDifficulty;
      if (typeof rpref.pbGhostEnabled === 'boolean') prefs.pbGhostEnabled = rpref.pbGhostEnabled;
      if (typeof rpref.inputOverlayEnabled === 'boolean') prefs.inputOverlayEnabled = rpref.inputOverlayEnabled;
      if (typeof rpref.minimapEnabled === 'boolean') prefs.minimapEnabled = rpref.minimapEnabled;
      if (Object.keys(prefs).length > 0) {
        cleanProfile.preferences = prefs;
      }
    }

    if (Object.keys(cleanProfile).length === 0) {
      cleanProfile = undefined;
    }
  }

  if (Object.keys(cleanTracks).length === 0 && !cleanEndlessBest && !cleanProfile) {
    return { ok: false, error: '备份文件中未包含任何可恢复的赛道记录或涂装调参' };
  }

  return {
    ok: true,
    backup: {
      schema: BACKUP_SCHEMA,
      version: BACKUP_VERSION,
      exportedAt: typeof root.exportedAt === 'string' ? root.exportedAt : new Date().toISOString(),
      app: 'TM Stadium P2P',
      tracks: cleanTracks,
      ...(cleanEndlessBest ? { endlessBestDistances: cleanEndlessBest } : {}),
      ...(cleanProfile ? { profile: cleanProfile } : {}),
    },
  };
}

export function applySaveBackup(backup: SaveBackupV1, options: ImportBackupOptions): ImportBackupResult {
  let updatedTracks = 0;
  let skippedTracks = 0;
  const failedTracks: TrackId[] = [];
  let appliedProfile = false;

  const selectedSet = new Set(options.trackIds);

  for (const preset of STANDARD_TRACK_PRESETS) {
    if (!selectedSet.has(preset.id)) continue;
    const entry = backup.tracks[preset.id];
    if (!entry) continue;

    const localPbMs = readLocalPbTime(preset.id);
    const localGhost = readLocalPbGhost(preset.id);
    const incomingTimeMs = entry.pbTimeMs ?? entry.pbGhost?.totalTimeMs ?? null;

    let writePb = false;
    let writeGhost = false;

    if (options.strategy === 'overwrite') {
      writePb = entry.pbTimeMs !== undefined;
      writeGhost = entry.pbGhost !== undefined;
    } else {
      // merge_faster: preserve faster local PB; import if local has none, backup is faster, or backup supplies missing ghost at matching PB
      if (localPbMs === null) {
        writePb = entry.pbTimeMs !== undefined;
        writeGhost = entry.pbGhost !== undefined;
      } else if (incomingTimeMs !== null && incomingTimeMs < localPbMs) {
        writePb = entry.pbTimeMs !== undefined;
        writeGhost = entry.pbGhost !== undefined;
      } else if (
        incomingTimeMs !== null &&
        Math.abs(incomingTimeMs - localPbMs) < 1 &&
        !localGhost &&
        entry.pbGhost !== undefined
      ) {
        writeGhost = true;
      }
    }

    if (!writePb && !writeGhost) {
      skippedTracks++;
      continue;
    }

    try {
      if (writePb && entry.pbTimeMs !== undefined) {
        localStorage.setItem(getPbTimeStorageKey(preset.id), String(Math.round(entry.pbTimeMs)));
        if (entry.pbSplits && entry.pbSplits.length > 0) {
          localStorage.setItem(getPbSplitsStorageKey(preset.id), JSON.stringify(entry.pbSplits));
        } else {
          localStorage.removeItem(getPbSplitsStorageKey(preset.id));
        }
      }
      if (writeGhost && entry.pbGhost !== undefined) {
        localStorage.setItem(getPbGhostStorageKey(preset.id), JSON.stringify(entry.pbGhost));
      } else if (writePb && options.strategy === 'overwrite' && entry.pbGhost === undefined) {
        localStorage.removeItem(getPbGhostStorageKey(preset.id));
      }
      updatedTracks++;
    } catch {
      failedTracks.push(preset.id);
    }
  }

  if (backup.endlessBestDistances) {
    let anyEndlessInBackup = false;
    let updatedAnyEndless = false;
    for (const diff of ENDLESS_DIFFICULTY_IDS) {
      const incoming = backup.endlessBestDistances[diff];
      if (typeof incoming !== 'number' || !Number.isFinite(incoming) || incoming <= 0) continue;
      anyEndlessInBackup = true;
      const local = readEndlessBestDistance(diff);
      const shouldWrite =
        options.strategy === 'overwrite' || local === null || Math.floor(incoming) > local;
      if (shouldWrite) {
        writeEndlessBestDistance(diff, incoming);
        updatedAnyEndless = true;
      }
    }
    if (anyEndlessInBackup) {
      if (updatedAnyEndless) updatedTracks++;
      else skippedTracks++;
    }
  }

  if (options.includeProfile && backup.profile) {
    try {
      const p = backup.profile;
      if (p.playerName) {
        localStorage.setItem(PLAYER_NAME_STORAGE_KEY, p.playerName);
      }
      if (p.carColor && isValidHexColor(p.carColor)) {
        localStorage.setItem(COLOR_STORAGE_KEY, p.carColor.toUpperCase());
      }
      if (p.tuning) {
        localStorage.setItem(TUNING_STORAGE_KEY, JSON.stringify(sanitizeTuning(p.tuning)));
      }
      if (p.preferences) {
        if (p.preferences.trackId && isValidTrackId(p.preferences.trackId)) {
          localStorage.setItem(TRACK_STORAGE_KEY, p.preferences.trackId);
        }
        if (p.preferences.endlessDifficulty && isValidEndlessDifficulty(p.preferences.endlessDifficulty)) {
          localStorage.setItem(ENDLESS_DIFFICULTY_STORAGE_KEY, p.preferences.endlessDifficulty);
        }
        if (typeof p.preferences.pbGhostEnabled === 'boolean') {
          localStorage.setItem(PB_GHOST_ENABLED_KEY, p.preferences.pbGhostEnabled ? '1' : '0');
        }
        if (typeof p.preferences.inputOverlayEnabled === 'boolean') {
          localStorage.setItem(INPUT_OVERLAY_ENABLED_KEY, p.preferences.inputOverlayEnabled ? '1' : '0');
        }
        if (typeof p.preferences.minimapEnabled === 'boolean') {
          localStorage.setItem(MINIMAP_ENABLED_KEY, p.preferences.minimapEnabled ? '1' : '0');
        }
      }
      appliedProfile = true;
    } catch {
      // ignore storage quota errors on profile preferences
    }
  }

  return {
    updatedTracks,
    skippedTracks,
    failedTracks,
    appliedProfile,
  };
}

export function buildBackupFilename(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const y = date.getFullYear();
  const m = pad(date.getMonth() + 1);
  const d = pad(date.getDate());
  const hh = pad(date.getHours());
  const mm = pad(date.getMinutes());
  const ss = pad(date.getSeconds());
  return `tm-stadium-backup-${y}${m}${d}-${hh}${mm}${ss}.json`;
}
