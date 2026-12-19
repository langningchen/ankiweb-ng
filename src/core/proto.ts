// Protobuf codec + RPC service/method registry backed by protobufjs.
// The generated bundle is produced by scripts/gen-core.mjs from core/proto/anki/*.proto.
import protobuf from 'protobufjs';
import PROTO_BUNDLE from './proto/bundle.generated.ts';
import { RPC_SERVICES, type RpcMethodInfo, type RpcServiceInfo } from './proto/services.generated.ts';
import { AnkiError } from '../runtime/errors.ts';

export { RPC_SERVICES };
export type { RpcMethodInfo, RpcServiceInfo };

export const protoRoot: protobuf.Root = (() => {
  const root = protobuf.Root.fromJSON(PROTO_BUNDLE as any);
  root.resolveAll();
  return root;
})();

const typeCache = new Map<string, protobuf.Type>();

export function lookupType(fullName: string): protobuf.Type {
  const key = fullName.replace(/^\./, '');
  let type = typeCache.get(key);
  if (!type) {
    type = protoRoot.lookupType(key);
    typeCache.set(key, type);
  }
  return type;
}

export const TO_OBJECT_OPTIONS: protobuf.IConversionOptions = {
  defaults: true,
  enums: String,
  longs: Number,
  arrays: true,
  objects: true,
};

function canonicalKey(name: string): string {
  return name.replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
}

const serviceByKey = new Map<string, RpcServiceInfo>();
for (const service of RPC_SERVICES) {
  const base = canonicalKey(service.name);
  serviceByKey.set(base, service);
  serviceByKey.set('backend' + base, service);
  if (base.endsWith('service')) {
    serviceByKey.set(base.slice(0, -'service'.length), service);
    serviceByKey.set('backend' + base.slice(0, -'service'.length), service);
  }
}

export interface ResolvedMethod {
  service: RpcServiceInfo;
  method: RpcMethodInfo;
  requestType: protobuf.Type | null;
  responseType: protobuf.Type | null;
}

export function resolveService(serviceName: string): RpcServiceInfo {
  const service = serviceByKey.get(canonicalKey(serviceName));
  if (!service) {
    throw new AnkiError(
      'protocol',
      'Unknown RPC service "' + serviceName + '". Known services: ' + RPC_SERVICES.map((s) => s.name).join(', '),
    );
  }
  return service;
}

export function resolveMethod(serviceName: string, methodName: string): ResolvedMethod {
  const service = resolveService(serviceName);
  const key = canonicalKey(methodName);
  const method = service.methods.find((m) => canonicalKey(m.name) === key);
  if (!method) {
    throw new AnkiError(
      'protocol',
      'Unknown RPC method "' + methodName + '" on ' + service.name + '. Known methods: ' + service.methods.map((m) => m.name).join(', '),
    );
  }
  return {
    service,
    method,
    requestType: method.input ? lookupType(method.input) : null,
    responseType: method.output ? lookupType(method.output) : null,
  };
}

export function encodeRequest(method: RpcMethodInfo, request?: unknown): Uint8Array {
  if (request instanceof Uint8Array) return request;
  if (!method.input) return new Uint8Array(0);
  const type = lookupType(method.input);
  const req = request === undefined || request === null ? {} : request;
  if (typeof req !== 'object' || Array.isArray(req)) {
    throw new AnkiError('protocol', 'Request for ' + method.name + ' must be a plain object or Uint8Array');
  }
  let message: protobuf.Message;
  try {
    message = type.fromObject(req as Record<string, unknown>);
  } catch (err) {
    throw new AnkiError('protocol', 'Failed to encode request for ' + method.name + ': ' + (err instanceof Error ? err.message : String(err)), { cause: err });
  }
  try {
    return type.encode(message).finish();
  } catch (err) {
    throw new AnkiError('protocol', 'Failed to encode request for ' + method.name + ': ' + (err instanceof Error ? err.message : String(err)), { cause: err });
  }
}

export function decodeResponse(method: RpcMethodInfo, bytes: Uint8Array): Record<string, unknown> {
  if (!method.output) return {};
  const type = lookupType(method.output);
  try {
    const message = type.decode(bytes);
    return type.toObject(message, TO_OBJECT_OPTIONS) as Record<string, unknown>;
  } catch (err) {
    throw new AnkiError('protocol', 'Failed to decode response for ' + method.name + ': ' + (err instanceof Error ? err.message : String(err)), { cause: err });
  }
}

export interface DecodedBackendError {
  message: string;
  kind: string;
  context?: string;
  backtrace?: string;
  helpPage?: unknown;
}

export function decodeBackendError(bytes: Uint8Array): DecodedBackendError {
  try {
    const type = lookupType('anki.backend.BackendError');
    const obj = type.toObject(type.decode(bytes), TO_OBJECT_OPTIONS) as Record<string, unknown>;
    const out: DecodedBackendError = {
      message: String(obj.message ?? 'Unknown backend error'),
      kind: String(obj.kind ?? 'UNKNOWN'),
    };
    if (obj.context) out.context = String(obj.context);
    if (obj.backtrace) out.backtrace = String(obj.backtrace);
    if (obj.helpPage !== undefined && obj.helpPage !== null) out.helpPage = obj.helpPage;
    return out;
  } catch (err) {
    return { message: 'Failed to decode BackendError: ' + (err instanceof Error ? err.message : String(err)), kind: 'UNKNOWN' };
  }
}
