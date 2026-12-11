// 验收服务：匹配定位 → 扫描点变换到设计坐标 → 四核并行原生距离 → 返修单。
// 浏览器用 module worker 池，无 Worker 环境（无头测试）回退主线程分块。

import { matchScanToTemplate } from './native-match.js';
import { wearByNativeGrid, transformScanToDesign } from './native-distance.js';
import { buildReworkOrder } from './rework-order.js';

const WORKER_COUNT = 4;

export class AcceptanceService {
  constructor(workerUrl = new URL('./wear-worker.js', import.meta.url)) {
    this.fallback = typeof Worker === 'undefined';
    this.workers = [];
    if (!this.fallback) {
      try {
        for (let i = 0; i < WORKER_COUNT; i++) {
          this.workers.push(new Worker(workerUrl, { type: 'module' }));
        }
      } catch {
        this.fallback = true;
      }
    }
  }

  get parallel() {
    return !this.fallback && this.workers.length === WORKER_COUNT;
  }

  // 纯主线程分块（结果与并行完全一致，仅耗时不同）
  runLocal(segments, designPoints, toleranceMm, cellSize) {
    const n = designPoints.length / 2;
    const chunk = Math.ceil(n / WORKER_COUNT);
    const perPointDistance = new Float32Array(n);
    const perPointSegment = new Int32Array(n);
    const perPointT = new Float32Array(n);
    const overToleranceFlags = new Uint8Array(n);
    let maxWear = 0, worstPoint = -1, overCount = 0, sumSq = 0;
    const segmentMax = new Map();
    const segmentWorst = new Map();

    for (let w = 0; w < WORKER_COUNT; w++) {
      const start = w * chunk;
      const end = Math.min(n, start + chunk);
      if (start >= end) break;
      const slice = designPoints.subarray(start * 2, end * 2);
      const r = wearByNativeGrid({ segments }, slice, toleranceMm, cellSize);
      perPointDistance.set(r.perPointDistance, start);
      perPointSegment.set(r.perPointSegment, start);
      perPointT.set(r.perPointT, start);
      overToleranceFlags.set(r.overToleranceFlags, start);
      sumSq += r.rmsMm * r.rmsMm * r.pointCount;
      overCount += r.overToleranceCount;
      for (const [seg, d] of r.segmentMax) {
        if (d > (segmentMax.get(seg) ?? -1)) {
          segmentMax.set(seg, d);
          segmentWorst.set(seg, r.segmentWorstPoint.get(seg) + start);
        }
      }
      if (r.maxWearDepthMm > maxWear) {
        maxWear = r.maxWearDepthMm;
        worstPoint = r.worstPointIndex + start;
      }
    }
    return {
      pointCount: n,
      maxWearDepthMm: maxWear,
      worstPointIndex: worstPoint,
      rmsMm: Math.sqrt(sumSq / n),
      overToleranceCount: overCount,
      perPointDistance,
      perPointSegment,
      perPointT,
      overToleranceFlags,
      segmentMax,
      segmentWorstPoint: segmentWorst,
    };
  }

  runParallel(segments, designPoints, toleranceMm, cellSize) {
    const n = designPoints.length / 2;
    const chunk = Math.ceil(n / WORKER_COUNT);
    const jobs = [];
    for (let w = 0; w < WORKER_COUNT; w++) {
      const start = w * chunk;
      const end = Math.min(n, start + chunk);
      if (start < end) jobs.push({ id: w, start, end });
    }
    const results = new Array(jobs.length);
    return new Promise((resolve, reject) => {
      let pending = jobs.length;
      jobs.forEach((job, slot) => {
        const worker = this.workers[slot % this.workers.length];
        const handler = (e) => {
          worker.removeEventListener('message', handler);
          worker.removeEventListener('error', errHandler);
          results[slot] = e.data;
          pending -= 1;
          if (pending === 0) resolve(mergeResults(results, n));
        };
        const errHandler = (err) => reject(err);
        worker.addEventListener('message', handler);
        worker.addEventListener('error', errHandler);
        worker.postMessage({
          ...job,
          segments,
          positions: designPoints,
          toleranceMm,
          cellSize,
        });
      });
    });
  }

  async evaluateWear(template, designPoints, toleranceMm, cellSize = null) {
    if (!this.parallel) {
      return this.runLocal(template.segments, designPoints, toleranceMm, cellSize);
    }
    try {
      return await this.runParallel(template.segments, designPoints, toleranceMm, cellSize);
    } catch (err) {
      // Worker 异常时回退主线程，结果与并行路径同精度
      console.warn('距离引擎 Worker 失败，回退主线程：', err);
      this.fallback = true;
      return this.runLocal(template.segments, designPoints, toleranceMm, cellSize);
    }
  }

  // 完整验收流程
  async accept(template, scan) {
    const t0 = performance.now();
    const match = matchScanToTemplate(template, scan);
    const designPoints = transformScanToDesign(scan.positions, match);
    const tWear0 = performance.now();
    const wear = await this.evaluateWear(template, designPoints, template.toleranceMm);
    const wearMs = performance.now() - tWear0;
    const order = buildReworkOrder(template, scan, match, wear);
    return {
      match,
      designPoints,
      wear,
      order,
      elapsedMs: performance.now() - t0,
      wearMs,
      parallel: this.parallel,
    };
  }
}

function mergeResults(results, n) {
  const perPointDistance = new Float32Array(n);
  const perPointSegment = new Int32Array(n);
  const perPointT = new Float32Array(n);
  const overToleranceFlags = new Uint8Array(n);
  let maxWear = 0, worstPoint = -1, overCount = 0, sumSq = 0;
  const segmentMax = new Map();
  const segmentWorst = new Map();
  for (const r of results) {
    perPointDistance.set(r.perPointDistance, r.start);
    perPointSegment.set(r.perPointSegment, r.start);
    perPointT.set(r.perPointT, r.start);
    overToleranceFlags.set(r.overToleranceFlags, r.start);
    sumSq += r.rmsSumSq;
    overCount += r.overToleranceCount;
    // 段级最大深度由主线程从逐点结果重算，避免 worker 内重复聚合
  }
  for (let i = 0; i < n; i++) {
    const d = perPointDistance[i];
    const s = perPointSegment[i];
    if (d > (segmentMax.get(s) ?? -1)) {
      segmentMax.set(s, d);
      segmentWorst.set(s, i);
    }
    if (d > maxWear) {
      maxWear = d;
      worstPoint = i;
    }
  }
  return {
    pointCount: n,
    maxWearDepthMm: maxWear,
    worstPointIndex: worstPoint,
    rmsMm: Math.sqrt(sumSq / n),
    overToleranceCount: overCount,
    perPointDistance,
    perPointSegment,
    perPointT,
    overToleranceFlags,
    segmentMax,
    segmentWorstPoint: segmentWorst,
  };
}
