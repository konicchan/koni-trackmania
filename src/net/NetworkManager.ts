import Peer, { DataConnection, PeerConnectOption, PeerJSOption } from 'peerjs';
import { NetPlayerState, RoomPlayerInfo, SLOT_COLORS } from '../types';

const ROOM_PREFIX = 'tm-stadium-room-';
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const MAX_PLAYERS = 4;
const HEARTBEAT_INTERVAL_MS = 1500;
const PEER_TIMEOUT_MS = 4000;
const JOIN_TIMEOUT_MS = 15000; // 15s cross-continent (e.g. Europe <-> China) signaling & ICE handshake window

// Metered TURN/TURNS relay servers for reliable cross-continent & symmetric NAT fallback
export const CUSTOM_TURN_SERVERS: RTCIceServer[] = [
  {
    urls: 'stun:stun.relay.metered.ca:80',
  },
  {
    urls: 'turn:global.relay.metered.ca:80',
    username: 'a4441cbcb7bd6a86fb31370d',
    credential: 'TFE9ShHCPaSspZM+',
  },
  {
    urls: 'turn:global.relay.metered.ca:80?transport=tcp',
    username: 'a4441cbcb7bd6a86fb31370d',
    credential: 'TFE9ShHCPaSspZM+',
  },
  {
    urls: 'turn:global.relay.metered.ca:443',
    username: 'a4441cbcb7bd6a86fb31370d',
    credential: 'TFE9ShHCPaSspZM+',
  },
  {
    urls: 'turns:global.relay.metered.ca:443?transport=tcp',
    username: 'a4441cbcb7bd6a86fb31370d',
    credential: 'TFE9ShHCPaSspZM+',
  },
];

// Globally & Mainland-China reachable STUN nodes + WSS signaling (no Google STUN)
const PEER_OPTIONS: PeerJSOption = {
  debug: 1,
  secure: true,
  config: {
    iceServers: [
      { urls: 'stun:stun.cloudflare.com:3478' },
      { urls: 'stun:global.stun.twilio.com:3478' },
      { urls: 'stun:stun.miwifi.com:3478' },
      { urls: 'stun:stun.chat.bilibili.com:3478' },
      ...CUSTOM_TURN_SERVERS,
    ],
  },
};

type CtrlMessage =
  | { type: 'hello'; name: string; slot?: number; color?: string }
  | { type: 'roster'; players: RoomPlayerInfo[]; hostId: string }
  | { type: 'countdown'; startAtEpoch: number }
  | { type: 'finish'; id: string; finishTimeMs: number }
  | { type: 'hb'; t: number }
  | { type: 'room_full' };

export interface NetworkCallbacks {
  onStatusChange: (status: string, connected: boolean) => void;
  onRosterChange: (players: RoomPlayerInfo[], localId: string, isHost: boolean, roomCode: string | null) => void;
  onRemoteState: (state: NetPlayerState) => void;
  onCountdownTrigger: (delayMs: number) => void;
  onFinishUpdate: (players: RoomPlayerInfo[]) => void;
  onError: (msg: string) => void;
}

export class NetworkManager {
  private peer: Peer | null = null;
  private isHost = false;
  private roomCode: string | null = null;
  private localId = 'local';
  private localName = 'Racer';
  private localCustomColor: string | null = null;

  // Full-Mesh direct connections per remote peer (max 3 other peers -> max 6 pairs across 4 players)
  private readonly ctrlConns = new Map<string, DataConnection>();
  private readonly stateConns = new Map<string, DataConnection>();
  private readonly lastHeardMs = new Map<string, number>();
  private readonly players = new Map<string, RoomPlayerInfo>();

  private heartbeatTimer: number | null = null;
  private joinTimer: number | null = null;
  private readonly callbacks: NetworkCallbacks;
  private lastSendMs = 0;

  // 60-byte binary state buffer (15 float32/uint32 values)
  // [0..2]=pos, [3..6]=quat, [7..9]=vel, [10]=steer, [11]=flags(u32), [12]=cpIndex(u32), [13]=progress, [14]=raceTimeMs
  private readonly sendBuf = new ArrayBuffer(60);
  private readonly sendF32 = new Float32Array(this.sendBuf);
  private readonly sendU32 = new Uint32Array(this.sendBuf);

  constructor(callbacks: NetworkCallbacks) {
    this.callbacks = callbacks;
    this.players.set(this.localId, {
      id: this.localId,
      name: this.localName,
      slot: 0,
      color: this.localCustomColor ?? SLOT_COLORS[0],
      isHost: true,
      finishTimeMs: null,
      cpIndex: 0,
      progress: 0,
    });
  }

  public getLocalId(): string {
    return this.localId;
  }

  public getLocalColor(): string {
    return this.players.get(this.localId)?.color ?? SLOT_COLORS[0];
  }

  public setLocalColor(hexColor: string): void {
    const clean = /^#[0-9a-fA-F]{6}$/.test(hexColor.trim()) ? hexColor.trim().toUpperCase() : SLOT_COLORS[0];
    this.localCustomColor = clean;
    const me = this.players.get(this.localId);
    if (me) {
      me.color = clean;
      if (this.roomCode) {
        this.broadcastCtrl({ type: 'hello', name: this.localName, slot: me.slot, color: clean });
        if (this.isHost) {
          this.broadcastRoster();
        }
      }
      this.emitRoster();
    }
  }

  public setLocalName(name: string): void {
    const clean = name.trim().slice(0, 12) || 'Racer';
    this.localName = clean;
    const me = this.players.get(this.localId);
    if (me) {
      me.name = clean;
      if (this.roomCode) {
        this.broadcastCtrl({ type: 'hello', name: clean, slot: me.slot, color: me.color });
        if (this.isHost) {
          this.broadcastRoster();
        }
      }
      this.emitRoster();
    }
  }

  public getPlayers(): RoomPlayerInfo[] {
    return Array.from(this.players.values()).sort((a, b) => a.slot - b.slot);
  }

  public getRoomCode(): string | null {
    return this.roomCode;
  }

  public getPeerCount(): number {
    return Math.max(0, this.players.size - 1);
  }

  public getIsHost(): boolean {
    return this.isHost;
  }

  private generateRoomCode(): string {
    let code = '';
    for (let i = 0; i < 4; i++) {
      code += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
    }
    return code;
  }

  private allocateFreeSlot(): number {
    const used = new Set(Array.from(this.players.values()).map((p) => p.slot));
    for (let s = 0; s < MAX_PLAYERS; s++) {
      if (!used.has(s)) return s;
    }
    return MAX_PLAYERS - 1;
  }

  private startHeartbeatLoop(): void {
    this.stopHeartbeatLoop();
    this.heartbeatTimer = window.setInterval(() => {
      if (!this.roomCode) return;
      const now = Date.now();
      const hb: CtrlMessage = { type: 'hb', t: now };
      this.ctrlConns.forEach((conn) => {
        if (conn.open) {
          try {
            conn.send(hb);
          } catch {
            // ignore transient send failure
          }
        }
      });

      // Evict active peers silent for >4s, while granting pending cross-continent handshakes up to 15s
      const timedOutIds: string[] = [];
      this.lastHeardMs.forEach((ts, peerId) => {
        if (peerId === this.localId) return;
        const ctrl = this.ctrlConns.get(peerId);
        const limit = ctrl && ctrl.open ? PEER_TIMEOUT_MS : JOIN_TIMEOUT_MS;
        if (now - ts > limit) {
          timedOutIds.push(peerId);
        }
      });
      for (const id of timedOutIds) {
        console.warn(`[WebRTC] Peer ${id} timed out; cleaning up.`);
        this.removePeer(id);
      }
    }, HEARTBEAT_INTERVAL_MS);
  }

  private clearJoinTimer(): void {
    if (this.joinTimer !== null) {
      window.clearTimeout(this.joinTimer);
      this.joinTimer = null;
    }
  }

  private stopHeartbeatLoop(): void {
    if (this.heartbeatTimer !== null) {
      window.clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  public createRoom(): void {
    this.leaveRoom();
    const code = this.generateRoomCode();
    const hostPeerId = `${ROOM_PREFIX}${code}`;
    this.isHost = true;
    this.roomCode = code;
    this.callbacks.onStatusChange('创建房间中...', false);

    const peer = new Peer(hostPeerId, PEER_OPTIONS);
    this.peer = peer;

    peer.on('open', (id) => {
      console.info(`[PeerJS] Host peer open: ${id}`);
      this.localId = id;
      this.players.clear();
      this.players.set(id, {
        id,
        name: this.localName,
        slot: 0,
        color: this.localCustomColor ?? SLOT_COLORS[0],
        isHost: true,
        finishTimeMs: null,
        cpIndex: 0,
        progress: 0,
      });
      this.startHeartbeatLoop();
      this.callbacks.onStatusChange(`房主 (${code})`, true);
      this.emitRoster();
    });

    peer.on('connection', (conn) => {
      this.handleIncomingConnection(conn);
    });

    peer.on('error', (err) => {
      console.warn(`[PeerJS] Host error (${err.type}):`, err);
      if (err.type === 'unavailable-id') {
        this.createRoom();
        return;
      }
      this.callbacks.onStatusChange('信令离线 (可单人练图)', false);
      this.callbacks.onError(`信令连接失败 (${err.type})：请检查网络或刷新重试`);
    });
  }

  public joinRoom(rawCode: string): void {
    const code = rawCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (code.length !== 4) {
      this.callbacks.onError('请输入 4 位房间码');
      return;
    }

    this.leaveRoom();
    this.isHost = false;
    this.roomCode = code;
    this.callbacks.onStatusChange(`加入 ${code} 中...`, false);

    // 15s cross-continent join timeout (Europe <-> China handshake friendly)
    this.joinTimer = window.setTimeout(() => {
      this.joinTimer = null;
      const hostIdCheck = `${ROOM_PREFIX}${code}`;
      const ctrl = this.ctrlConns.get(hostIdCheck);
      if (!ctrl || !ctrl.open) {
        console.warn(`[WebRTC] Join room ${code} timed out after ${JOIN_TIMEOUT_MS}ms`);
        this.callbacks.onStatusChange('跨国连接超时', false);
        this.callbacks.onError(
          '连接超时(15s)：请核对房间码；跨国对称 NAT 可能拦截 P2P，建议切换手机热点/代理或配置 TURN 中继'
        );
      }
    }, JOIN_TIMEOUT_MS);

    const peer = new Peer(PEER_OPTIONS);
    this.peer = peer;
    const hostId = `${ROOM_PREFIX}${code}`;

    peer.on('open', (id) => {
      console.info(`[PeerJS] Guest peer open: ${id}, dialing host ${hostId}`);
      this.localId = id;
      this.players.clear();
      this.players.set(id, {
        id,
        name: this.localName,
        slot: 1,
        color: this.localCustomColor ?? SLOT_COLORS[1],
        isHost: false,
        finishTimeMs: null,
        cpIndex: 0,
        progress: 0,
      });
      this.startHeartbeatLoop();
      this.dialPeer(hostId);
    });

    // Full-Mesh: Guests also accept direct incoming WebRTC connections from other guests!
    peer.on('connection', (conn) => {
      this.handleIncomingConnection(conn);
    });

    peer.on('error', (err) => {
      console.warn(`[PeerJS] Guest error (${err.type}):`, err);
      this.clearJoinTimer();
      this.callbacks.onStatusChange('连接失败', false);
      const hint =
        err.type === 'peer-unavailable'
          ? `未找到房间 ${code}：请确认房主在线且房间码无误`
          : `加入房间失败 (${err.type})：跨国网络不稳定时建议切换热点或配置 TURN 中继`;
      this.callbacks.onError(hint);
    });
  }

  public leaveRoom(): void {
    this.clearJoinTimer();
    this.stopHeartbeatLoop();
    this.ctrlConns.forEach((c) => c.close());
    this.stateConns.forEach((c) => c.close());
    this.ctrlConns.clear();
    this.stateConns.clear();
    this.lastHeardMs.clear();

    if (this.peer) {
      this.peer.destroy();
      this.peer = null;
    }

    this.isHost = false;
    this.roomCode = null;
    this.localId = 'local';
    this.players.clear();
    this.players.set(this.localId, {
      id: this.localId,
      name: this.localName,
      slot: 0,
      color: this.localCustomColor ?? SLOT_COLORS[0],
      isHost: true,
      finishTimeMs: null,
      cpIndex: 0,
      progress: 0,
    });
    this.callbacks.onStatusChange('单人练图', false);
    this.emitRoster();
  }

  private dialPeer(targetId: string): void {
    if (!this.peer || targetId === this.localId || this.ctrlConns.has(targetId)) return;

    this.lastHeardMs.set(targetId, Date.now());

    const ctrlConn = this.peer.connect(targetId, {
      label: 'ctrl',
      reliable: true,
      serialization: 'json',
      metadata: { name: this.localName, color: this.localCustomColor },
    });
    this.attachCtrlConn(ctrlConn);

    // Unordered, zero-retransmit UDP-like direct state channel for 30Hz telemetry
    const stateOpt: PeerConnectOption & { ordered?: boolean; maxRetransmits?: number } = {
      label: 'state',
      reliable: false,
      ordered: false,
      maxRetransmits: 0,
      serialization: 'raw',
    };
    const stateConn = this.peer.connect(targetId, stateOpt);
    this.attachStateConn(stateConn);
  }

  private handleIncomingConnection(conn: DataConnection): void {
    const remoteId = conn.peer;

    if (conn.label === 'state') {
      this.attachStateConn(conn);
      return;
    }

    // Host enforces 4-player room capacity
    if (this.isHost && !this.players.has(remoteId) && this.players.size >= MAX_PLAYERS) {
      conn.on('open', () => {
        conn.send({ type: 'room_full' } satisfies CtrlMessage);
        setTimeout(() => conn.close(), 150);
      });
      return;
    }

    if (this.isHost && !this.players.has(remoteId)) {
      const metaName = typeof conn.metadata?.name === 'string' ? conn.metadata.name : 'Racer';
      const metaColor =
        typeof conn.metadata?.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(conn.metadata.color)
          ? conn.metadata.color.toUpperCase()
          : null;
      const slot = this.allocateFreeSlot();
      this.players.set(remoteId, {
        id: remoteId,
        name: metaName.slice(0, 12) || 'Racer',
        slot,
        color: metaColor ?? SLOT_COLORS[slot],
        isHost: false,
        finishTimeMs: null,
        cpIndex: 0,
        progress: 0,
      });
    }

    this.attachCtrlConn(conn);
  }

  private bindIceDiagnostics(conn: DataConnection): void {
    const remoteId = conn.peer;
    conn.on('iceStateChanged', (state) => {
      const tag = `[WebRTC ICE] [${conn.label}] peer=${remoteId} state=${state}`;
      if (state === 'failed' || state === 'disconnected') {
        console.warn(tag);
      } else {
        console.info(tag);
      }

      if (conn.label === 'ctrl' && !this.isHost && this.roomCode) {
        if (state === 'checking') {
          this.callbacks.onStatusChange(`穿透握手中 (${this.roomCode})...`, false);
        } else if (state === 'failed') {
          this.clearJoinTimer();
          this.callbacks.onStatusChange('NAT 穿透失败', false);
          this.callbacks.onError(
            'ICE 穿透失败：跨洲网络可能为对称 NAT，请尝试切换手机热点/代理或在 NetworkManager.ts 配置 TURN 中继'
          );
        }
      }
    });
  }

  private attachCtrlConn(conn: DataConnection): void {
    const remoteId = conn.peer;
    this.ctrlConns.set(remoteId, conn);
    this.lastHeardMs.set(remoteId, Date.now());
    this.bindIceDiagnostics(conn);

    conn.on('open', () => {
      this.clearJoinTimer();
      this.lastHeardMs.set(remoteId, Date.now());
      console.info(`[WebRTC] [ctrl] DataChannel open with ${remoteId}`);
      if (this.roomCode) {
        this.callbacks.onStatusChange(
          this.isHost ? `房主 (${this.roomCode})` : `已连接 (${this.roomCode})`,
          true
        );
      }
      const me = this.players.get(this.localId);
      conn.send({
        type: 'hello',
        name: this.localName,
        slot: me?.slot,
        color: this.localCustomColor ?? me?.color,
      } satisfies CtrlMessage);
      if (this.isHost) {
        this.broadcastRoster();
      }
    });

    conn.on('data', (raw) => {
      this.lastHeardMs.set(remoteId, Date.now());
      const msg = raw as CtrlMessage;
      if (!msg || typeof msg !== 'object') return;

      if (msg.type === 'hb') {
        return;
      }

      if (msg.type === 'room_full') {
        this.callbacks.onError('房间已满（最多 4 人）');
        this.leaveRoom();
        return;
      }

      if (msg.type === 'hello') {
        const p = this.players.get(remoteId);
        if (p) {
          p.name = msg.name.slice(0, 12) || 'Racer';
          if (typeof msg.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(msg.color)) {
            p.color = msg.color.toUpperCase();
          }
          if (this.isHost) {
            this.broadcastRoster();
          } else {
            this.emitRoster();
          }
        }
        return;
      }

      if (msg.type === 'roster') {
        // Sync authoritative roster from Host & complete Full-Mesh peer-to-peer links
        const incomingIds = new Set(msg.players.map((p) => p.id));
        this.players.clear();
        for (const p of msg.players) {
          const validColor =
            typeof p.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(p.color)
              ? p.color.toUpperCase()
              : SLOT_COLORS[p.slot % SLOT_COLORS.length];
          this.players.set(p.id, { ...p, color: validColor });
          if (p.id !== this.localId && !this.lastHeardMs.has(p.id)) {
            this.lastHeardMs.set(p.id, Date.now());
          }
        }
        // Clean up any stale connections not in roster
        this.ctrlConns.forEach((c, pid) => {
          if (!incomingIds.has(pid)) {
            c.close();
            this.ctrlConns.delete(pid);
          }
        });
        this.stateConns.forEach((c, pid) => {
          if (!incomingIds.has(pid)) {
            c.close();
            this.stateConns.delete(pid);
          }
        });

        // Deterministic Mesh Completion: peer with higher peerId dials missing peers directly
        for (const p of msg.players) {
          if (p.id === this.localId) continue;
          if (!this.ctrlConns.has(p.id) && this.localId > p.id) {
            this.dialPeer(p.id);
          }
        }

        const me = this.players.get(this.localId);
        if (me) {
          this.isHost = me.isHost;
        }
        this.emitRoster();
        this.callbacks.onFinishUpdate(this.getPlayers());
        return;
      }

      if (msg.type === 'countdown') {
        // Reset finish times locally for new synchronized race
        this.players.forEach((p) => {
          p.finishTimeMs = null;
          p.cpIndex = 0;
          p.progress = 0;
        });
        this.emitRoster();
        const delay = Math.max(0, msg.startAtEpoch - Date.now());
        this.callbacks.onCountdownTrigger(delay);
        return;
      }

      if (msg.type === 'finish') {
        const p = this.players.get(msg.id);
        if (p) {
          p.finishTimeMs = msg.finishTimeMs;
          p.progress = 1;
          this.emitRoster();
          this.callbacks.onFinishUpdate(this.getPlayers());
        }
      }
    });

    conn.on('close', () => {
      this.removePeer(remoteId);
    });

    conn.on('error', () => {
      this.removePeer(remoteId);
    });
  }

  private attachStateConn(conn: DataConnection): void {
    const remoteId = conn.peer;
    this.stateConns.set(remoteId, conn);
    this.lastHeardMs.set(remoteId, Date.now());
    this.bindIceDiagnostics(conn);

    conn.on('open', () => {
      console.info(`[WebRTC] [state] DataChannel open with ${remoteId}`);
    });

    conn.on('data', (data) => {
      this.lastHeardMs.set(remoteId, Date.now());
      const parsed = this.decodeStatePacket(remoteId, data);
      if (!parsed) return;
      const p = this.players.get(remoteId);
      if (p) {
        p.cpIndex = parsed.cpIndex;
        p.progress = parsed.progress;
      }
      this.callbacks.onRemoteState(parsed);
    });

    conn.on('close', () => {
      this.stateConns.delete(remoteId);
    });
  }

  /**
   * Removes a single disconnected or timed-out peer WITHOUT disrupting remaining Full-Mesh players.
   * If the departed peer was Host, promotes the lowest-slot remaining player to Host seamlessly.
   */
  private removePeer(remoteId: string): void {
    const ctrl = this.ctrlConns.get(remoteId);
    if (ctrl) {
      this.ctrlConns.delete(remoteId);
      try {
        ctrl.close();
      } catch {
        // ignore
      }
    }
    const st = this.stateConns.get(remoteId);
    if (st) {
      this.stateConns.delete(remoteId);
      try {
        st.close();
      } catch {
        // ignore
      }
    }
    this.lastHeardMs.delete(remoteId);

    const departed = this.players.get(remoteId);
    if (!departed) return;
    this.players.delete(remoteId);

    // Host migration: if Host dropped, lowest-slot remaining member becomes Host so race continues
    if (departed.isHost && this.players.size > 0) {
      const remaining = this.getPlayers();
      const newHost = remaining[0];
      if (newHost) {
        newHost.isHost = true;
        if (newHost.id === this.localId) {
          this.isHost = true;
          if (this.roomCode) {
            this.callbacks.onStatusChange(`房主 (${this.roomCode})`, true);
          }
        }
      }
    }

    if (this.isHost) {
      this.broadcastRoster();
    } else {
      this.emitRoster();
    }
    this.callbacks.onFinishUpdate(this.getPlayers());
  }

  private toArrayBuffer(data: unknown): ArrayBuffer | null {
    if (data instanceof ArrayBuffer) {
      return data;
    }
    if (ArrayBuffer.isView(data)) {
      const out = new Uint8Array(data.byteLength);
      out.set(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
      return out.buffer;
    }
    return null;
  }

  private broadcastCtrl(msg: CtrlMessage): void {
    this.ctrlConns.forEach((conn) => {
      if (conn.open) {
        try {
          conn.send(msg);
        } catch {
          // ignore
        }
      }
    });
  }

  private broadcastRoster(): void {
    const list = this.getPlayers();
    this.broadcastCtrl({ type: 'roster', players: list, hostId: this.localId });
    this.emitRoster();
  }

  private emitRoster(): void {
    this.callbacks.onRosterChange(this.getPlayers(), this.localId, this.isHost, this.roomCode);
  }

  public triggerSyncCountdown(): void {
    if (!this.roomCode || !this.isHost) return;
    this.players.forEach((p) => {
      p.finishTimeMs = null;
      p.cpIndex = 0;
      p.progress = 0;
    });
    this.broadcastRoster();

    const startAtEpoch = Date.now() + 260;
    this.broadcastCtrl({ type: 'countdown', startAtEpoch });
    this.callbacks.onCountdownTrigger(260);
  }

  public reportLocalFinish(finishTimeMs: number): void {
    const me = this.players.get(this.localId);
    if (me) {
      me.finishTimeMs = finishTimeMs;
      me.progress = 1;
    }
    if (this.roomCode) {
      // Full-Mesh: notify all peers directly so everyone updates leaderboard & spectator state immediately
      this.broadcastCtrl({ type: 'finish', id: this.localId, finishTimeMs });
      if (this.isHost) {
        this.broadcastRoster();
      } else {
        this.emitRoster();
      }
    }
    this.callbacks.onFinishUpdate(this.getPlayers());
  }

  public resetLocalProgress(): void {
    const me = this.players.get(this.localId);
    if (me) {
      me.finishTimeMs = null;
      me.cpIndex = 0;
      me.progress = 0;
    }
  }

  /**
   * Sends local vehicle telemetry directly to all connected Mesh peers at 30Hz.
   */
  public sendState(
    px: number,
    py: number,
    pz: number,
    qx: number,
    qy: number,
    qz: number,
    qw: number,
    vx: number,
    vy: number,
    vz: number,
    steer: number,
    flags: number,
    cpIndex: number,
    progress: number,
    raceTimeMs: number
  ): void {
    const me = this.players.get(this.localId);
    if (me) {
      me.cpIndex = cpIndex;
      me.progress = progress;
    }

    if (!this.roomCode || this.stateConns.size === 0) return;

    const now = performance.now();
    if (now - this.lastSendMs < 33) return; // 30 Hz cap
    this.lastSendMs = now;

    this.sendF32[0] = px;
    this.sendF32[1] = py;
    this.sendF32[2] = pz;
    this.sendF32[3] = qx;
    this.sendF32[4] = qy;
    this.sendF32[5] = qz;
    this.sendF32[6] = qw;
    this.sendF32[7] = vx;
    this.sendF32[8] = vy;
    this.sendF32[9] = vz;
    this.sendF32[10] = steer;
    this.sendU32[11] = flags >>> 0;
    this.sendU32[12] = cpIndex >>> 0;
    this.sendF32[13] = progress;
    this.sendF32[14] = raceTimeMs;

    const packet = this.sendBuf.slice(0);
    this.stateConns.forEach((conn) => {
      if (conn.open) {
        try {
          conn.send(packet);
        } catch {
          // ignore
        }
      }
    });
  }

  private decodeStatePacket(senderId: string, data: unknown): NetPlayerState | null {
    const buf = this.toArrayBuffer(data);
    if (!buf || buf.byteLength < 60) return null;

    const f32 = new Float32Array(buf, 0, 15);
    const u32 = new Uint32Array(buf, 0, 15);
    return {
      id: senderId,
      px: f32[0],
      py: f32[1],
      pz: f32[2],
      qx: f32[3],
      qy: f32[4],
      qz: f32[5],
      qw: f32[6],
      vx: f32[7],
      vy: f32[8],
      vz: f32[9],
      steer: f32[10],
      flags: u32[11],
      cpIndex: u32[12],
      progress: f32[13],
      raceTimeMs: f32[14],
      timestamp: performance.now(),
    };
  }
}
