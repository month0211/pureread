import { parseBookBytes } from '../core/ingest';
import type { IngestResult, TextEncoding } from '../core/types';

export interface IngestWorkerRequest {
  fileName: string;
  buffer: ArrayBuffer;
  encodingOverride?: TextEncoding;
}

export type IngestWorkerMessage =
  | { type: 'stage'; stage: 'decoding' | 'splitting' }
  | { type: 'result'; result: IngestResult };

self.onmessage = (event: MessageEvent<IngestWorkerRequest>) => {
  const { fileName, buffer, encodingOverride } = event.data;
  self.postMessage({ type: 'stage', stage: 'decoding' } satisfies IngestWorkerMessage);

  const bytes = new Uint8Array(buffer);
  self.postMessage({ type: 'stage', stage: 'splitting' } satisfies IngestWorkerMessage);

  const result = parseBookBytes(fileName, bytes, { encodingOverride });
  self.postMessage({ type: 'result', result } satisfies IngestWorkerMessage);
};
