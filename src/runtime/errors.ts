// Error types shared by the runtime, engine, worker and browser client.

export type AnkiErrorCode =
  | 'init'
  | 'wasm'
  | 'trap'
  | 'rpc'
  | 'fs'
  | 'storage'
  | 'protocol'
  | 'locked'
  | 'unknown';

export interface AnkiErrorInit {
  code?: AnkiErrorCode;
  kind?: string;
  service?: string;
  method?: string;
  context?: string;
  backtrace?: string;
  /** Profile involved in a 'locked' (multi-tab) error. */
  profileId?: string;
  /** Whether another tab may take over the profile lock. */
  canTakeOver?: boolean;
  cause?: unknown;
}

export class AnkiError extends Error {
  code: AnkiErrorCode;
  kind?: string;
  service?: string;
  method?: string;
  context?: string;
  backtrace?: string;
  profileId?: string;
  canTakeOver?: boolean;

  constructor(code: AnkiErrorCode, message: string, init: AnkiErrorInit = {}) {
    super(message);
    this.name = 'AnkiError';
    this.code = code;
    if (init.kind !== undefined) this.kind = init.kind;
    if (init.service !== undefined) this.service = init.service;
    if (init.method !== undefined) this.method = init.method;
    if (init.context !== undefined) this.context = init.context;
    if (init.backtrace !== undefined) this.backtrace = init.backtrace;
    if (init.profileId !== undefined) this.profileId = init.profileId;
    if (init.canTakeOver !== undefined) this.canTakeOver = init.canTakeOver;
    if (init.cause !== undefined) (this as { cause?: unknown }).cause = init.cause;
  }
}

/** Thrown when the Rust core returns a BackendError protobuf (status byte 1). */
export class AnkiRpcError extends AnkiError {
  declare kind: string;

  constructor(info: { message: string; kind: string; service: string; method: string; context?: string; backtrace?: string }) {
    super('rpc', info.message, info);
    this.name = 'AnkiRpcError';
    this.kind = info.kind || 'UNKNOWN';
  }
}

export class AnkiInitError extends AnkiError {
  constructor(message: string, init: AnkiErrorInit = {}) {
    super('init', message, init);
    this.name = 'AnkiInitError';
  }
}

/** Thrown when the profile is already open in another browser tab (multi-tab lock). */
export class AnkiProfileLockedError extends AnkiError {
  declare profileId: string;
  declare canTakeOver: boolean;

  constructor(profileId: string, message = '该账户已在其他标签页打开', init: AnkiErrorInit = {}) {
    super('locked', message, { ...init, profileId, canTakeOver: init.canTakeOver ?? true });
    this.name = 'AnkiProfileLockedError';
    this.profileId = profileId;
    this.canTakeOver = init.canTakeOver ?? true;
  }
}

export interface SerializedAnkiError {
  name: string;
  code: AnkiErrorCode;
  message: string;
  kind?: string;
  service?: string;
  method?: string;
  context?: string;
  backtrace?: string;
  profileId?: string;
  canTakeOver?: boolean;
  stack?: string;
}

export function serializeError(err: unknown): SerializedAnkiError {
  if (err instanceof AnkiRpcError) {
    return {
      name: err.name,
      code: err.code,
      message: err.message,
      kind: err.kind,
      service: err.service,
      method: err.method,
      ...(err.context !== undefined ? { context: err.context } : {}),
      ...(err.backtrace !== undefined ? { backtrace: err.backtrace } : {}),
      ...(err.stack ? { stack: err.stack } : {}),
    };
  }
  if (err instanceof AnkiError) {
    return {
      name: err.name,
      code: err.code,
      message: err.message,
      ...(err.kind !== undefined ? { kind: err.kind } : {}),
      ...(err.service !== undefined ? { service: err.service } : {}),
      ...(err.method !== undefined ? { method: err.method } : {}),
      ...(err.context !== undefined ? { context: err.context } : {}),
      ...(err.backtrace !== undefined ? { backtrace: err.backtrace } : {}),
      ...(err.profileId !== undefined ? { profileId: err.profileId } : {}),
      ...(err.canTakeOver !== undefined ? { canTakeOver: err.canTakeOver } : {}),
      ...(err.stack ? { stack: err.stack } : {}),
    };
  }
  if (err instanceof Error) {
    return { name: err.name || 'Error', code: 'unknown', message: err.message || String(err), ...(err.stack ? { stack: err.stack } : {}) };
  }
  return { name: 'Error', code: 'unknown', message: String(err) };
}

export function deserializeError(data: SerializedAnkiError): AnkiError {
  const init: AnkiErrorInit = {
    kind: data.kind,
    service: data.service,
    method: data.method,
    context: data.context,
    backtrace: data.backtrace,
    profileId: data.profileId,
    canTakeOver: data.canTakeOver,
  };
  let err: AnkiError;
  if (data.code === 'rpc') {
    err = new AnkiRpcError({ message: data.message, kind: data.kind ?? 'UNKNOWN', service: data.service ?? '', method: data.method ?? '', context: data.context, backtrace: data.backtrace });
  } else if (data.code === 'locked') {
    err = new AnkiProfileLockedError(data.profileId ?? '', data.message, init);
  } else if (data.code === 'init') {
    err = new AnkiInitError(data.message, init);
  } else {
    err = new AnkiError(data.code ?? 'unknown', data.message, init);
  }
  if (data.stack) err.stack = data.stack;
  return err;
}

export function errorToPlain(err: unknown): { code: string; message: string; kind?: string; service?: string; method?: string; profileId?: string; canTakeOver?: boolean } {
  if (err instanceof AnkiRpcError) return { code: 'rpc', message: err.message, kind: err.kind, service: err.service, method: err.method };
  if (err instanceof AnkiError) {
    return {
      code: err.code,
      message: err.message,
      ...(err.kind ? { kind: err.kind } : {}),
      ...(err.profileId !== undefined ? { profileId: err.profileId } : {}),
      ...(err.canTakeOver !== undefined ? { canTakeOver: err.canTakeOver } : {}),
    };
  }
  return { code: 'unknown', message: err instanceof Error ? err.message : String(err) };
}
