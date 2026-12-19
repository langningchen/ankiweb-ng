// Public entry point for the Anki core client.
// Usage: import { anki } from '@/core';
import { AnkiClient } from './client.ts';

export { AnkiClient, SHARED_WORKER_NAME } from './client.ts';
export type { AnkiClientOptions, AnkiTransport } from './client.ts';
export { AnkiEngine } from './engine.ts';
export type { AnkiEngineOptions } from './engine.ts';
export { RPC_SERVICES, protoRoot, resolveMethod, resolveService } from './proto.ts';
export type { RpcMethodInfo, RpcServiceInfo } from './proto.ts';
export { AnkiError, AnkiInitError, AnkiRpcError, deserializeError, serializeError } from '../runtime/errors.ts';
export type { SerializedAnkiError } from '../runtime/errors.ts';
export type * from './types.ts';

/** The singleton client used by the UI. */
export const anki = new AnkiClient();
export default anki;
