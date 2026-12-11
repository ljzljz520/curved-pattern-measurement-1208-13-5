// 四核并行距离引擎 Worker（浏览器 module worker；Node 下由 node-wear-worker.mjs 等价承载）。
// 每个 worker 处理一段点索引区间，网格在 worker 内按整份设计段构建（段数少、构建便宜）。

import { wearByNativeGrid } from './native-distance.js';

self.onmessage = (e) => {
  const { id, segments, positions, start, end, toleranceMm, cellSize } = e.data;
  const slice = positions.subarray(start * 2, end * 2);
  const template = { segments };
  const r = wearByNativeGrid(template, slice, toleranceMm, cellSize);
  const out = {
    id,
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
  };
  self.postMessage(out, [
    out.perPointDistance.buffer,
    out.perPointSegment.buffer,
    out.perPointT.buffer,
    out.overToleranceFlags.buffer,
  ]);
};
