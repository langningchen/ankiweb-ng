// Message protocol between the main-thread AnkiClient and the Anki worker.
// NOTE: the request-correlation field is `requestId`, never `id`, so operation
// payloads (e.g. profileId) can never collide with it.
import type { AnkiEvent, DirEntryInfo, EngineDiagnostics, FileStatInfo, InitOptions, InitResult, ProfileRecord } from '../core/types.ts';
import type { SerializedAnkiError } from '../runtime/errors.ts';

export type WorkerOp =
  | { op: 'init'; options: InitOptions }
  | { op: 'listProfiles' }
  | { op: 'createProfile'; name: string; profileId?: string }
  | { op: 'deleteProfile'; profileId: string }
  | { op: 'openProfile'; profileId?: string; takeover?: boolean }
  | { op: 'closeProfile' }
  | { op: 'backup'; force?: boolean; folder?: string }
  | { op: 'rpc'; service: string; method: string; request?: unknown }
  | { op: 'rpcRaw'; service: string; method: string; requestBytes?: Uint8Array }
  | { op: 'writeFile'; path: string; data: Uint8Array }
  | { op: 'readFile'; path: string }
  | { op: 'removeFile'; path: string }
  | { op: 'removeDir'; path: string; recursive?: boolean }
  | { op: 'listDir'; path: string }
  | { op: 'makeDir'; path: string }
  | { op: 'fileExists'; path: string }
  | { op: 'statFile'; path: string }
  | { op: 'flush' }
  | { op: 'getState' }
  | { op: 'diagnostics' };

/**
 * Internal control ops used with the SharedWorker transport (never sent to the
 * dedicated worker): `pong` answers a liveness probe and `detach` marks the port
 * as no longer attached to the open profile (sent on pagehide / terminate).
 */
export type WorkerControlOp = { op: 'pong'; seq?: number } | { op: 'detach' };

export type WorkerRequest = (WorkerOp | WorkerControlOp) & { requestId: number };

export interface WorkerSuccess {
  requestId: number;
  ok: true;
  result: unknown;
}

export interface WorkerFailure {
  requestId: number;
  ok: false;
  error: SerializedAnkiError;
}

export interface WorkerEventNotification {
  requestId: 0;
  event: AnkiEvent;
}

export type WorkerResponse = WorkerSuccess | WorkerFailure | WorkerEventNotification;

/**
 * Liveness probe sent by the SharedWorker to a port. The client answers with a
 * `{ op: 'pong', seq }` control request so the worker can tell which windows are
 * still alive before deciding whether the open profile may be switched/closed.
 */
export interface WorkerPing {
  requestId: 0;
  ping: number;
}

/** Any message a worker may post to a client port. */
export type WorkerOutbound = WorkerResponse | WorkerPing;
