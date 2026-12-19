// Multi-tab mutual exclusion for profiles.
//
// Primary backend: the Web Locks API (navigator.locks), which gives true cross-tab
// mutual exclusion and is released automatically when a tab/worker dies. When Web
// Locks is unavailable (e.g. an insecure http origin), a best-effort BroadcastChannel
// lease protocol is used instead. BroadcastChannel is also used for takeover requests
// and release notifications so other tabs can react immediately.
//
// Node tests use createMemoryProfileLockHub() to simulate several tabs in-process.

export const PROFILE_LOCK_CHANNEL = 'ankiweb-ng:profile-lock';

export type LockMessage =
  | { type: 'takeover-request'; profileId: string; fromTabId: string }
  | { type: 'released'; profileId: string; tabId: string }
  | { type: 'acquired'; profileId: string; tabId: string }
  | { type: 'probe'; profileId: string; fromTabId: string }
  | { type: 'held'; profileId: string; tabId: string; toTabId?: string }
  | { type: 'heartbeat'; profileId: string; tabId: string; ts: number };

export interface ProfileLockCallbacks {
  /** Another tab asks us to release `profileId` so it can take over. */
  onTakeoverRequest?: (profileId: string, fromTabId: string) => void;
  /** Some tab released the lock for `profileId` (never fired for our own release). */
  onReleased?: (profileId: string, tabId: string) => void;
  /** Another tab acquired the lock for `profileId`. */
  onAcquired?: (profileId: string, tabId: string) => void;
}

export interface ProfileLock {
  readonly kind: string;
  readonly tabId: string;
  /** How long openProfile({takeover:true}) waits for the other tab to yield. */
  readonly takeoverTimeoutMs: number;
  /** Tries to acquire the lock; resolves true when this tab now holds it. */
  tryAcquire(profileId: string): Promise<boolean>;
  release(profileId: string): void;
  isHeldByMe(profileId: string): boolean;
  setCallbacks(callbacks: ProfileLockCallbacks): void;
  /** Ask whichever tab holds `profileId` to close it and release the lock. */
  requestTakeover(profileId: string): void;
  close(): void;
}

function makeTabId(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  return 'tab-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function isWebLocksAvailable(): boolean {
  const nav = (globalThis as { navigator?: { locks?: { request?: unknown } } }).navigator;
  return !!nav && !!nav.locks && typeof nav.locks.request === 'function';
}

// -------------------------------------------------------------- Web Locks

interface LockManagerLike {
  request(name: string, options: { ifAvailable: boolean }, callback: (lock: unknown) => Promise<void> | void): Promise<unknown>;
}

class WebLocksProfileLock implements ProfileLock {
  readonly kind = 'web-locks';
  readonly tabId = makeTabId();
  readonly takeoverTimeoutMs: number;
  private releases = new Map<string, () => void>();
  private channel: BroadcastChannel | null = null;
  private callbacks: ProfileLockCallbacks = {};

  constructor(takeoverTimeoutMs: number) {
    this.takeoverTimeoutMs = takeoverTimeoutMs;
    if (typeof BroadcastChannel !== 'undefined') {
      this.channel = new BroadcastChannel(PROFILE_LOCK_CHANNEL);
      this.channel.onmessage = (event: MessageEvent) => this.handleMessage(event.data as LockMessage);
    }
  }

  private lockName(profileId: string): string {
    return 'ankiweb-ng:profile:' + profileId;
  }

  private handleMessage(message: LockMessage): void {
    if (!message || typeof message !== 'object') return;
    if (message.type === 'takeover-request') {
      if (message.fromTabId !== this.tabId) this.callbacks.onTakeoverRequest?.(message.profileId, message.fromTabId);
    } else if (message.type === 'released') {
      if (message.tabId !== this.tabId) this.callbacks.onReleased?.(message.profileId, message.tabId);
    } else if (message.type === 'acquired') {
      if (message.tabId !== this.tabId) this.callbacks.onAcquired?.(message.profileId, message.tabId);
    }
  }

  private post(message: LockMessage): void {
    try {
      this.channel?.postMessage(message);
    } catch {
      // BroadcastChannel closed.
    }
  }

  setCallbacks(callbacks: ProfileLockCallbacks): void {
    this.callbacks = callbacks;
  }

  tryAcquire(profileId: string): Promise<boolean> {
    if (this.releases.has(profileId)) return Promise.resolve(true);
    const locks = (globalThis as { navigator?: { locks?: LockManagerLike } }).navigator?.locks;
    if (!locks) return Promise.resolve(false);
    return new Promise<boolean>((resolve) => {
      let settled = false;
      const finish = (value: boolean): void => {
        if (!settled) {
          settled = true;
          resolve(value);
        }
      };
      const request = locks.request(this.lockName(profileId), { ifAvailable: true }, (lock) => {
        if (!lock) {
          finish(false);
          return undefined;
        }
        const hold = new Promise<void>((releaseHolder) => {
          this.releases.set(profileId, releaseHolder);
        });
        finish(true);
        this.post({ type: 'acquired', profileId, tabId: this.tabId });
        return hold;
      });
      Promise.resolve(request).catch(() => finish(false));
    });
  }

  release(profileId: string): void {
    const releaseHolder = this.releases.get(profileId);
    if (!releaseHolder) return;
    this.releases.delete(profileId);
    releaseHolder();
    this.post({ type: 'released', profileId, tabId: this.tabId });
  }

  isHeldByMe(profileId: string): boolean {
    return this.releases.has(profileId);
  }

  requestTakeover(profileId: string): void {
    this.post({ type: 'takeover-request', profileId, fromTabId: this.tabId });
  }

  close(): void {
    for (const profileId of [...this.releases.keys()]) this.release(profileId);
    try {
      this.channel?.close();
    } catch {
      // Already closed.
    }
    this.channel = null;
    this.callbacks = {};
  }
}

// ------------------------------------------- BroadcastChannel lease fallback

interface Lease {
  tabId: string;
  ts: number;
}

class BroadcastProfileLock implements ProfileLock {
  readonly kind = 'broadcast-lease';
  readonly tabId = makeTabId();
  readonly takeoverTimeoutMs: number;
  private held = new Map<string, number>();
  private known = new Map<string, Lease>();
  private probes = new Map<string, Array<(held: boolean) => void>>();
  private channel: BroadcastChannel;
  private callbacks: ProfileLockCallbacks = {};
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private readonly leaseMs = 3500;
  private readonly heartbeatMs = 1000;

  constructor(channel: BroadcastChannel, takeoverTimeoutMs: number) {
    this.channel = channel;
    this.takeoverTimeoutMs = takeoverTimeoutMs;
    this.channel.onmessage = (event: MessageEvent) => this.handleMessage(event.data as LockMessage);
  }

  private post(message: LockMessage): void {
    try {
      this.channel.postMessage(message);
    } catch {
      // Channel closed.
    }
  }

  private prune(): void {
    const now = Date.now();
    for (const [profileId, lease] of [...this.known]) {
      if (now - lease.ts > this.leaseMs) this.known.delete(profileId);
    }
  }

  private handleMessage(message: LockMessage): void {
    if (!message || typeof message !== 'object') return;
    if (message.type === 'heartbeat' || message.type === 'acquired') {
      if (message.tabId === this.tabId) return;
      if (message.type === 'heartbeat' && message.ts <= Date.now() - this.leaseMs) return;
      this.known.set(message.profileId, { tabId: message.tabId, ts: message.type === 'heartbeat' ? message.ts : Date.now() });
      if (message.type === 'acquired') this.callbacks.onAcquired?.(message.profileId, message.tabId);
    } else if (message.type === 'released') {
      const lease = this.known.get(message.profileId);
      if (lease && lease.tabId === message.tabId) this.known.delete(message.profileId);
      if (message.tabId !== this.tabId) this.callbacks.onReleased?.(message.profileId, message.tabId);
    } else if (message.type === 'probe') {
      if (message.fromTabId === this.tabId) return;
      if (this.held.has(message.profileId)) {
        this.post({ type: 'held', profileId: message.profileId, tabId: this.tabId, toTabId: message.fromTabId });
      }
    } else if (message.type === 'held') {
      if (message.toTabId && message.toTabId !== this.tabId) return;
      this.known.set(message.profileId, { tabId: message.tabId, ts: Date.now() });
      const waiters = this.probes.get(message.profileId);
      if (waiters) {
        this.probes.delete(message.profileId);
        for (const waiter of waiters) waiter(true);
      }
    } else if (message.type === 'takeover-request') {
      if (message.fromTabId !== this.tabId) this.callbacks.onTakeoverRequest?.(message.profileId, message.fromTabId);
    }
  }

  private probeHolder(profileId: string, waitMs: number): Promise<boolean> {
    return new Promise<boolean>((resolve) => {
      const waiter = (held: boolean): void => resolve(held);
      const list = this.probes.get(profileId) ?? [];
      list.push(waiter);
      this.probes.set(profileId, list);
      this.post({ type: 'probe', profileId, fromTabId: this.tabId });
      setTimeout(() => {
        const current = this.probes.get(profileId);
        if (!current) return;
        const idx = current.indexOf(waiter);
        if (idx >= 0) current.splice(idx, 1);
        if (current.length === 0) this.probes.delete(profileId);
        resolve(false);
      }, waitMs);
    });
  }

  async tryAcquire(profileId: string): Promise<boolean> {
    if (this.held.has(profileId)) return true;
    this.prune();
    const knownLease = this.known.get(profileId);
    if (knownLease && knownLease.tabId !== this.tabId) return false;
    if (await this.probeHolder(profileId, 120)) return false;
    // Claim, then give a lower-id tab a chance to win a simultaneous race.
    this.held.set(profileId, Date.now());
    this.known.set(profileId, { tabId: this.tabId, ts: Date.now() });
    this.post({ type: 'acquired', profileId, tabId: this.tabId });
    this.ensureHeartbeat();
    await delay(60);
    const other = this.known.get(profileId);
    if (other && other.tabId !== this.tabId && other.tabId < this.tabId) {
      this.held.delete(profileId);
      if (this.known.get(profileId)?.tabId === other.tabId) this.known.delete(profileId);
      return false;
    }
    return true;
  }

  private ensureHeartbeat(): void {
    if (this.heartbeatTimer !== null) return;
    this.heartbeatTimer = setInterval(() => {
      const now = Date.now();
      for (const profileId of this.held.keys()) {
        this.post({ type: 'heartbeat', profileId, tabId: this.tabId, ts: now });
      }
    }, this.heartbeatMs);
  }

  release(profileId: string): void {
    if (!this.held.has(profileId)) return;
    this.held.delete(profileId);
    if (this.known.get(profileId)?.tabId === this.tabId) this.known.delete(profileId);
    this.post({ type: 'released', profileId, tabId: this.tabId });
  }

  isHeldByMe(profileId: string): boolean {
    return this.held.has(profileId);
  }

  requestTakeover(profileId: string): void {
    this.post({ type: 'takeover-request', profileId, fromTabId: this.tabId });
  }

  setCallbacks(callbacks: ProfileLockCallbacks): void {
    this.callbacks = callbacks;
  }

  close(): void {
    for (const profileId of [...this.held.keys()]) this.release(profileId);
    if (this.heartbeatTimer !== null) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    try {
      this.channel.close();
    } catch {
      // Already closed.
    }
    this.callbacks = {};
  }
}

export interface ProfileLockOptions {
  /** How long takeover waits for the other tab to release (ms). Default 2500. */
  takeoverTimeoutMs?: number;
  /** Force a specific backend (mainly for tests). */
  backend?: 'web-locks' | 'broadcast-lease';
}

/**
 * Creates the best available cross-tab lock for this environment.
 * Returns null when neither Web Locks nor BroadcastChannel is available (Node).
 */
export function createDefaultProfileLock(options: ProfileLockOptions = {}): ProfileLock | null {
  const timeout = options.takeoverTimeoutMs ?? 2500;
  const wantBroadcast = options.backend === 'broadcast-lease';
  if (!wantBroadcast && isWebLocksAvailable() && options.backend !== 'broadcast-lease') {
    return new WebLocksProfileLock(timeout);
  }
  if (typeof BroadcastChannel !== 'undefined') {
    return new BroadcastProfileLock(new BroadcastChannel(PROFILE_LOCK_CHANNEL), timeout);
  }
  return null;
}

// --------------------------------------------------------- in-memory lock hub

export interface MemoryProfileLockHub {
  createLock(tabId?: string, options?: { takeoverTimeoutMs?: number }): ProfileLock;
  /** Tab id currently holding the profile, if any. */
  heldBy(profileId: string): string | null;
  closeAll(): void;
}

class MemoryHubLock implements ProfileLock {
  readonly kind = 'memory';
  readonly tabId: string;
  readonly takeoverTimeoutMs: number;
  private hub: MemoryProfileLockHubImpl;
  callbacks: ProfileLockCallbacks = {};
  private held = new Set<string>();
  closed = false;

  constructor(hub: MemoryProfileLockHubImpl, tabId: string, takeoverTimeoutMs: number) {
    this.hub = hub;
    this.tabId = tabId;
    this.takeoverTimeoutMs = takeoverTimeoutMs;
  }

  setCallbacks(callbacks: ProfileLockCallbacks): void {
    this.callbacks = callbacks;
  }

  async tryAcquire(profileId: string): Promise<boolean> {
    if (this.closed) return false;
    if (this.held.has(profileId)) return true;
    const holder = this.hub.holders.get(profileId);
    if (holder && holder !== this && !holder.closed) return false;
    this.hub.holders.set(profileId, this);
    this.held.add(profileId);
    this.hub.notifyAcquired(profileId, this);
    return true;
  }

  release(profileId: string): void {
    if (!this.held.has(profileId)) return;
    this.held.delete(profileId);
    if (this.hub.holders.get(profileId) === this) this.hub.holders.delete(profileId);
    this.hub.notifyReleased(profileId, this);
  }

  isHeldByMe(profileId: string): boolean {
    return this.held.has(profileId);
  }

  requestTakeover(profileId: string): void {
    const holder = this.hub.holders.get(profileId);
    if (holder && holder !== this && !holder.closed) {
      const callbacks = holder.callbacks;
      setTimeout(() => callbacks.onTakeoverRequest?.(profileId, this.tabId), 0);
    }
  }

  close(): void {
    if (this.closed) return;
    for (const profileId of [...this.held]) this.release(profileId);
    this.closed = true;
    this.callbacks = {};
  }
}

class MemoryProfileLockHubImpl implements MemoryProfileLockHub {
  holders = new Map<string, MemoryHubLock>();
  locks: MemoryHubLock[] = [];
  createLock(tabId?: string, options: { takeoverTimeoutMs?: number } = {}): ProfileLock {
    const lock = new MemoryHubLock(this, tabId ?? 'tab-' + (this.locks.length + 1), options.takeoverTimeoutMs ?? 2000);
    this.locks.push(lock);
    return lock;
  }
  heldBy(profileId: string): string | null {
    const holder = this.holders.get(profileId);
    return holder && !holder.closed ? holder.tabId : null;
  }
  notifyAcquired(profileId: string, by: MemoryHubLock): void {
    for (const lock of this.locks) {
      if (lock !== by && !lock.closed) setTimeout(() => (lock as unknown as { callbacks: ProfileLockCallbacks }).callbacks.onAcquired?.(profileId, by.tabId), 0);
    }
  }
  notifyReleased(profileId: string, by: MemoryHubLock): void {
    for (const lock of this.locks) {
      if (lock !== by && !lock.closed) setTimeout(() => (lock as unknown as { callbacks: ProfileLockCallbacks }).callbacks.onReleased?.(profileId, by.tabId), 0);
    }
  }
  closeAll(): void {
    for (const lock of [...this.locks]) lock.close();
    this.locks = [];
    this.holders.clear();
  }
}

/** In-memory multi-tab lock hub for Node tests (simulates several browser tabs). */
export function createMemoryProfileLockHub(): MemoryProfileLockHub {
  return new MemoryProfileLockHubImpl();
}

/** True inside a browser window or dedicated worker (not Node). */
export function isBrowserEnvironment(): boolean {
  const g = globalThis as { window?: unknown; WorkerGlobalScope?: unknown };
  return typeof g.window !== 'undefined' || typeof g.WorkerGlobalScope !== 'undefined';
}
