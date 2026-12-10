// 双核并发细分调度：两个 Worker 各处理一半段区间，
// 返回可转移缓冲，主线程零拷贝拼合。也提供主线程回退路径。

import { tessellateBatch } from './tessellator.js';

export class TessellationService {
  constructor(workerUrl = new URL('./tessellate-worker.js', import.meta.url)) {
    this.workers = [];
    this.fallback = typeof Worker === 'undefined';
    if (!this.fallback) {
      try {
        for (let i = 0; i < 2; i++) this.workers.push(new Worker(workerUrl, { type: 'module' }));
      } catch {
        this.fallback = true;
      }
    }
  }

  get parallel() {
    return !this.fallback && this.workers.length === 2;
  }

  refresh(segments) {
    const t0 = performance.now();
    if (!this.parallel) {
      const half = Math.ceil(segments.length / 2);
      const a = tessellateBatch(segments, 0, half);
      const b = tessellateBatch(segments, half, segments.length);
      const merged = mergeResults([a, b], segments.length);
      return Promise.resolve({ ...merged, elapsedMs: performance.now() - t0, parallel: false });
    }
    const half = Math.ceil(segments.length / 2);
    const jobs = [
      { id: 0, segments, startIndex: 0, endIndex: half },
      { id: 1, segments, startIndex: half, endIndex: segments.length },
    ];
    const results = new Array(2);
    let pending = 2;
    return new Promise((resolve) => {
      this.workers.forEach((worker, i) => {
        const handler = (e) => {
          worker.removeEventListener('message', handler);
          results[e.data.id] = e.data;
          pending -= 1;
          if (pending === 0) {
            const merged = mergeResults(results, segments.length);
            resolve({ ...merged, elapsedMs: performance.now() - t0, parallel: true });
          }
        };
        worker.addEventListener('message', handler);
        worker.postMessage(jobs[i]);
      });
    });
  }
}

function mergeResults(results, totalSegments) {
  const totalVerts = results.reduce((s, r) => s + r.positions.length, 0);
  const positions = new Float32Array(totalVerts);
  const ranges = new Array(totalSegments);
  const polyLengths = new Array(totalSegments);
  let offset = 0;
  for (const r of results) {
    positions.set(r.positions, offset);
    for (const rg of r.ranges) {
      ranges[rg.index] = { ...rg, start: rg.start + offset / 2 };
    }
    for (let i = r.startIndex; i < r.endIndex; i++) {
      polyLengths[i] = r.polyLengths[i - r.startIndex];
    }
    offset += r.positions.length;
  }
  return { positions, ranges, polyLengths };
}
