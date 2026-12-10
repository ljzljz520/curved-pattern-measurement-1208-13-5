// Node worker_threads 版本的细分 Worker，对应浏览器 tessellate-worker.js。
import { parentPort, workerData } from 'node:worker_threads';
import { tessellateBatch } from '../src/tessellator.js';

const { segments, startIndex, endIndex } = workerData;
const result = tessellateBatch(segments, startIndex, endIndex);
parentPort.postMessage({
  positions: result.positions,
  count: result.positions.length / 2,
  startIndex,
  endIndex,
});
