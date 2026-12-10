// 双核并发性能：worker_threads 双线程细分 4 万段，统计就绪时间（限值 550 ms）。

import { Worker } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import { stressPiece } from '../src/patterns.js';
import { tessellateBatch } from '../src/tessellator.js';

const workerFile = fileURLToPath(new URL('./perf-worker.mjs', import.meta.url));
const piece = stressPiece(40000);
const N = piece.segments.length;
const half = Math.ceil(N / 2);

function runWorker(startIndex, endIndex) {
  return new Promise((resolve, reject) => {
    const w = new Worker(workerFile, {
      workerData: { segments: piece.segments, startIndex, endIndex },
    });
    w.on('message', resolve);
    w.on('error', reject);
  });
}

// 先做一次 JIT 预热
tessellateBatch(piece.segments, 0, 100);

const rounds = [];
for (let run = 0; run < 5; run++) {
  const t0 = performance.now();
  const [a, b] = await Promise.all([
    runWorker(0, half),
    runWorker(half, N),
  ]);
  const elapsed = performance.now() - t0;
  const totalVerts = a.positions.length / 2 + b.positions.length / 2;
  rounds.push({ elapsed, totalVerts });
}

const best = Math.min(...rounds.map((r) => r.elapsed));
const avg = rounds.reduce((s, r) => s + r.elapsed, 0) / rounds.length;
console.log('双核并发细分 40,000 段圆弧：');
rounds.forEach((r, i) => console.log(`  第 ${i + 1} 轮：${r.elapsed.toFixed(1)} ms · ${r.totalVerts.toLocaleString()} 顶点`));
console.log(`最佳 ${best.toFixed(1)} ms · 平均 ${avg.toFixed(1)} ms · 限值 550 ms`);

if (best >= 550) {
  console.error('FAIL: 就绪时间超过 550 ms');
  process.exit(1);
}
console.log('PASS: 550 ms 性能指标达成。');
