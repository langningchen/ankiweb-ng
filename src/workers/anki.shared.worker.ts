// SharedWorker hosting a single AnkiEngine shared by every same-origin window of the
// app (main window + popup windows for Add / Browse / Stats / Deck Options).
//
// - One wasm core, one in-memory VFS and one IndexedDB storage per origin; fetch,
//   IndexedDB and WASI all work inside a SharedWorker (no window/document access).
// - Requests from all connected ports go through one promise queue and each response
//   is posted only to the port that sent the request.
// - Engine events (rpc/profile/state/storage/lock) are broadcast to every port as
//   { requestId: 0, event } so other windows refresh when one window mutates data.
// - The cross-tab profile lock is disabled: the shared engine already owns the single
//   open collection. Instead the worker tracks which windows have the current profile
//   attached and refuses to switch/close/delete it while another live window uses it.
// - A window closing only triggers backup/flush (bootstrap pagehide); the collection
//   stays open until all windows are gone and the browser terminates the SharedWorker.
import { AnkiProfileLockedError, serializeError } from '../runtime/errors.ts';
import { WorkerCore } from './workerCore.ts';
import type { WorkerPing, WorkerRequest, WorkerResponse } from './protocol.ts';

interface PortLike {
  postMessage(message: unknown): void;
  onmessage: ((event: MessageEvent) => void) | null;
  onmessageerror?: ((event: MessageEvent) => void) | null;
  start?: () => void;
  close?: () => void;
}

interface SharedWorkerScopeLike {
  onconnect: ((event: MessageEvent) => void) | null;
}

interface PortState {
  port: PortLike;
  /** True while this window should be counted as using the currently open profile. */
  attached: boolean;
  lastSeen: number;
}

interface PendingPing {
  state: PortState;
  settle: (alive: boolean) => void;
}

/** Time a window has to answer a liveness probe before it is treated as closed. */
const PING_TIMEOUT_MS = 400;

const scope = globalThis as unknown as SharedWorkerScopeLike;
const ports = new Map<PortState, true>();
const pendingPings = new Map<number, PendingPing>();
let nextPing = 1;
let queue: Promise<void> = Promise.resolve();

const core = new WorkerCore({
  disableProfileLock: true,
  onEvent: (event) => broadcast({ requestId: 0, event }),
});

function postTo(state: PortState, message: unknown): boolean {
  try {
    state.port.postMessage(message);
    state.lastSeen = Date.now();
    return true;
  } catch {
    return false;
  }
}

function dropPort(state: PortState): void {
  ports.delete(state);
  state.attached = false;
  for (const [seq, pending] of [...pendingPings]) {
    if (pending.state === state) {
      pendingPings.delete(seq);
      pending.settle(false);
    }
  }
  try {
    state.port.onmessage = null;
    if (state.port.onmessageerror !== undefined) state.port.onmessageerror = null;
  } catch {
    // Port already unusable.
  }
}

function broadcast(message: WorkerResponse): void {
  for (const state of [...ports.keys()]) {
    if (!postTo(state, message)) dropPort(state);
  }
}

function attachPort(port: PortLike): void {
  const state: PortState = { port, attached: false, lastSeen: Date.now() };
  ports.set(state, true);
  port.onmessage = (event: MessageEvent) => onPortMessage(state, event.data);
  port.onmessageerror = () => {
    // Malformed message from a port; ignore it.
  };
  try {
    port.start?.();
  } catch {
    // Older engines start the port automatically when onmessage is assigned.
  }
}

function handlePong(seq: number | undefined): void {
  if (typeof seq !== 'number') return;
  const pending = pendingPings.get(seq);
  if (!pending) return;
  pendingPings.delete(seq);
  pending.settle(true);
}

/** Sends a liveness probe to each port and resolves to the ports that answered in time. */
function pingPorts(states: PortState[], timeoutMs = PING_TIMEOUT_MS): Promise<PortState[]> {
  return Promise.all(
    states.map(
      (state) =>
        new Promise<boolean>((resolve) => {
          const seq = nextPing++;
          let settled = false;
          let timer: ReturnType<typeof setTimeout> | null = null;
          const settle = (alive: boolean) => {
            if (settled) return;
            settled = true;
            if (timer !== null) clearTimeout(timer);
            resolve(alive);
          };
          timer = setTimeout(() => {
            pendingPings.delete(seq);
            settle(false);
          }, timeoutMs);
          pendingPings.set(seq, { state, settle });
          const ping: WorkerPing = { requestId: 0, ping: seq };
          if (!postTo(state, ping)) {
            pendingPings.delete(seq);
            settle(false);
          }
        }),
    ),
  ).then((results) => states.filter((_, index) => results[index]));
}

/**
 * Other windows that still have the currently open profile attached. Ports that no
 * longer answer (closed/crashed/frozen window) are dropped first so a closed window
 * never blocks switching; the `detach` message sent on pagehide makes the common
 * case immediate without waiting for the probe timeout.
 */
async function otherAttachedWindows(requester: PortState): Promise<PortState[]> {
  const others = [...ports.keys()].filter((state) => state !== requester && state.attached);
  if (others.length === 0) return [];
  const alive = await pingPorts(others);
  const aliveSet = new Set(alive);
  for (const state of others) {
    if (!aliveSet.has(state)) dropPort(state);
  }
  return alive;
}

function clearAttached(): void {
  for (const state of ports.keys()) state.attached = false;
}

function otherWindowError(profileId: string, action: string): AnkiProfileLockedError {
  return new AnkiProfileLockedError(
    profileId,
    '当前集合正在其它 Anki 窗口中使用，请先关闭其它 Anki 窗口后再' + action + '。',
    { canTakeOver: false },
  );
}

async function execute(state: PortState, request: WorkerRequest): Promise<unknown> {
  switch (request.op) {
    case 'openProfile': {
      const engine = core.getEngine();
      const target = await engine.resolveOpenTarget(request.profileId);
      const currentId = engine.getState().profileId;
      if (currentId && currentId !== target.id) {
        const others = await otherAttachedWindows(state);
        if (others.length > 0) throw otherWindowError(currentId, '切换账户');
      }
      try {
        const opened = await engine.openProfile(request.profileId, request.takeover ? { takeover: true } : undefined);
        // Switching with no other window attached resets all attachments; an idempotent
        // open just attaches the calling window to the already open profile.
        if (currentId !== opened.id) clearAttached();
        state.attached = true;
        return opened;
      } catch (err) {
        if (!engine.getState().profileId) clearAttached();
        throw err;
      }
    }
    case 'closeProfile': {
      const engine = core.getEngine();
      const currentId = engine.getState().profileId;
      if (currentId) {
        const others = await otherAttachedWindows(state);
        if (others.length > 0) throw otherWindowError(currentId, '关闭账户');
      }
      await engine.closeProfile();
      clearAttached();
      return undefined;
    }
    case 'deleteProfile': {
      const engine = core.getEngine();
      const currentId = engine.getState().profileId;
      if (currentId && currentId === request.profileId) {
        const others = await otherAttachedWindows(state);
        if (others.length > 0) throw otherWindowError(currentId, '删除账户');
      }
      await engine.deleteProfile(request.profileId);
      if (currentId && currentId === request.profileId) clearAttached();
      return undefined;
    }
    case 'pong':
    case 'detach':
      return null;
    default:
      return await core.handle(request);
  }
}

function enqueue(state: PortState, request: WorkerRequest): void {
  queue = queue.then(async () => {
    try {
      const result = await execute(state, request);
      postTo(state, { requestId: request.requestId, ok: true, result });
    } catch (err) {
      postTo(state, { requestId: request.requestId, ok: false, error: serializeError(err) });
    }
  });
}

function onPortMessage(state: PortState, data: unknown): void {
  if (!data || typeof data !== 'object') return;
  const request = data as WorkerRequest;
  state.lastSeen = Date.now();
  const op = (request as { op?: unknown }).op;
  // Control messages are handled immediately (outside the request queue) so a
  // liveness probe waiting inside the queue can be answered by other windows.
  if (op === 'pong') {
    handlePong((request as { seq?: number }).seq);
    return;
  }
  if (op === 'detach') {
    state.attached = false;
    return;
  }
  enqueue(state, request);
}

scope.onconnect = (event: MessageEvent) => {
  const list = event.ports && event.ports.length > 0 ? event.ports : [];
  for (const port of list) attachPort(port as unknown as PortLike);
};
