// Dedicated Web Worker hosting the Anki wasm core, the WASI runtime and IndexedDB
// persistence. This is the fallback transport (browsers without SharedWorker, or
// AnkiClient created with { useSharedWorker: false }); the default browser transport
// is the SharedWorker in anki.shared.worker.ts. All heavy work happens here; the main
// thread only exchanges messages with AnkiClient.
import { serializeError } from '../runtime/errors.ts';
import { WorkerCore } from './workerCore.ts';
import type { WorkerRequest, WorkerResponse } from './protocol.ts';

interface WorkerScope {
  postMessage(message: unknown): void;
  onmessage: ((event: MessageEvent<WorkerRequest>) => void) | null;
}

const scope = globalThis as unknown as WorkerScope;
const core = new WorkerCore({
  // Dedicated mode keeps the cross-tab profile lock (Web Locks / BroadcastChannel).
  onEvent: (event) => post({ requestId: 0, event }),
});
let queue: Promise<void> = Promise.resolve();

function post(message: WorkerResponse): void {
  scope.postMessage(message);
}

scope.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const request = event.data;
  if (!request || typeof request !== 'object') return;
  // Control messages are only meaningful to the SharedWorker transport.
  if (request.op === 'pong' || request.op === 'detach') return;
  queue = queue.then(async () => {
    try {
      const result = await core.handle(request);
      post({ requestId: request.requestId, ok: true, result });
    } catch (err) {
      post({ requestId: request.requestId, ok: false, error: serializeError(err) });
    }
  });
};
