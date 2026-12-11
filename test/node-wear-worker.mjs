// Node worker_threads 版本的四核距离引擎 Worker，对应浏览器 wear-worker.js。
import { parentPort, workerData } from 'node:worker_threads';
import { wearByNativeGrid } from '../src/acceptance/native-distance.js';

const { segments, positions, start, end, toleranceMm, cellSize } = workerData;
const slice = positions.subarray(start * 2, end * 2);
const r = wearByNativeGrid({ segments }, slice, toleranceMm, cellSize);
parentPort.postMessage({
  start,
  end,
  pointCount: r.pointCount,
  maxWearDepthMm: r.maxWearDepthMm,
  rmsSumSq: r.rmsMm * r.rmsMm * r.pointCount,
  overToleranceCount: r.overToleranceCount,
  perPointDistance: r.perPointDistance,
  perPointSegment: r.perPointSegment,
  perPointT: r.perPointT,
  overToleranceFlags: r.overToleranceFlags,
});
