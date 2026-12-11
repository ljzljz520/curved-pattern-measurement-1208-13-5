// 四核性能验收：同一批 600 万扫描边点，原生网格引擎 vs 逐点逐弧硬查。
// 要求：四核并行总时间 < 1.8 s，且原生耗时压在逐弧参照的 1/4 以内。

import { Worker } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import {
  wearByNativeGrid, wearByBruteForce,
} from '../src/acceptance/native-distance.js';
import { arcFrom } from '../src/geometry.js';

const TOTAL_POINTS = 6_000_000;
const WORKERS = 4;
const TIME_LIMIT_MS = 1800;
const SPEED_RATIO = 4;

const workerFile = fileURLToPath(new URL('./node-wear-worker.mjs', import.meta.url));

// 合成多弧闭合轮廓（64 段），半径与中心错开，保证网格剪枝有代表性
function syntheticTemplate() {
  const segments = [];
  const N = 64;
  let prev = { x: 200, y: 0 };
  for (let k = 0; k < N; k++) {
    const a0 = (k / N) * Math.PI * 2;
    const a1 = ((k + 1) / N) * Math.PI * 2;
    const r = 180 + 18 * Math.sin(3 * a0) + 9 * Math.cos(7 * a0);
    const cx = 6 * Math.cos(2 * a0);
    const cy = 6 * Math.sin(2 * a0);
    const p0 = { x: cx + r * Math.cos(a0), y: cy + r * Math.sin(a0) };
    const p1 = { x: cx + r * Math.cos(a1), y: cy + r * Math.sin(a1) };
    if (k === 0) prev = p0;
    segments.push(arcFrom(prev, p1, cx, cy, true));
    prev = p1;
  }
  return { id: 'synth', name: '合成多弧件', segments, toleranceMm: 0.1 };
}

// 沿轮廓等弧长生成 600 万边点，叠加小幅噪声与局部磨损
function generatePoints(template, count) {
  const lens = template.segments.map((s) => Math.abs(s.sweep) * s.r);
  const total = lens.reduce((a, b) => a + b, 0);
  const positions = new Float32Array(count * 2);
  let seg = 0;
  let acc = lens[0];
  for (let i = 0; i < count; i++) {
    const d = (i / count) * total;
    while (seg < lens.length - 1 && d > acc) {
      seg++;
      acc += lens[seg];
    }
    const segStart = acc - lens[seg];
    const t = (d - segStart) / lens[seg];
    const s = template.segments[seg];
    const a = s.a0 + s.sweep * t;
    let x = s.cx + s.r * Math.cos(a);
    let y = s.cy + s.r * Math.sin(a);
    // 局部磨损（约 0.3 mm）落在固定弧段区间
    if (seg === 10 && t > 0.3 && t < 0.7) {
      const env = Math.sin(((t - 0.3) / 0.4) * Math.PI);
      const nx = s.cx - x, ny = s.cy - y;
      const nl = Math.hypot(nx, ny);
      x += (nx / nl) * 0.3 * env;
      y += (ny / nl) * 0.3 * env;
    }
    x += (Math.sin(i * 12.9898) * 43758.5453 % 1) * 0.01;
    y += (Math.sin(i * 78.233) * 12543.123 % 1) * 0.01;
    positions[i * 2] = x;
    positions[i * 2 + 1] = y;
  }
  return positions;
}

function runWorker(segments, positions, start, end) {
  return new Promise((resolve, reject) => {
    const w = new Worker(workerFile, {
      workerData: { segments, positions, start, end, toleranceMm: 0.1, cellSize: null },
    });
    w.on('message', resolve);
    w.on('error', reject);
  });
}

const template = syntheticTemplate();
const positions = generatePoints(template, TOTAL_POINTS);
const n = positions.length / 2;

// JIT 预热（小规模）
wearByNativeGrid(template, positions.subarray(0, 20000), 0.1);
wearByBruteForce(template, positions.subarray(0, 20000), 0.1);

// 参照：逐点逐弧硬查（单线程，全量 600 万）
let t0 = performance.now();
const brute = wearByBruteForce(template, positions, 0.1);
const bruteMs = performance.now() - t0;

// 原生网格：主线程单线程计时（同口径比算法复杂度）
t0 = performance.now();
const nativeSingle = wearByNativeGrid(template, positions, 0.1);
const nativeSingleMs = performance.now() - t0;

// 原生网格：四核 worker 并行计时（3 轮取最佳）
const chunk = Math.ceil(n / WORKERS);
const ranges = [];
for (let w = 0; w < WORKERS; w++) {
  const start = w * chunk;
  const end = Math.min(n, start + chunk);
  if (start < end) ranges.push([start, end]);
}
const parallelRounds = [];
for (let round = 0; round < 3; round++) {
  const ts = performance.now();
  const rs = await Promise.all(ranges.map(([start, end]) =>
    runWorker(template.segments, positions, start, end)));
  parallelRounds.push(performance.now() - ts);
  if (round === 0) {
    // 结果一致性：并行拼合后的最大磨损与单线程一致
    const parMax = Math.max(...rs.map((r) => r.maxWearDepthMm));
    if (Math.abs(parMax - nativeSingle.maxWearDepthMm) > 1e-6) {
      console.error('FAIL: 四核并行结果与单线程原生结果不一致');
      process.exit(1);
    }
  }
}
const parallelMs = Math.min(...parallelRounds);

// 精度：原生 vs 硬查最大磨损深度
const depthDiff = Math.abs(nativeSingle.maxWearDepthMm - brute.maxWearDepthMm);

console.log(`边点总数：${n.toLocaleString()} · 轮廓段数：${template.segments.length}`);
console.log(`逐弧硬查参照：${bruteMs.toFixed(1)} ms（单线程）`);
console.log(`原生网格单线程：${nativeSingleMs.toFixed(1)} ms · 加速比 ${(bruteMs / nativeSingleMs).toFixed(2)}×`);
console.log(`原生四核并行：${parallelMs.toFixed(1)} ms（最佳，限值 ${TIME_LIMIT_MS} ms）`);
console.log(`最大磨损深度：原生 ${nativeSingle.maxWearDepthMm.toFixed(4)} mm · 硬查 ${brute.maxWearDepthMm.toFixed(4)} mm · 差 ${depthDiff.toExponential(1)} mm`);
console.log(`超容差点：${nativeSingle.overToleranceCount}`);

let fail = false;
const check = (cond, msg) => {
  console.log(cond ? `  ok  : ${msg}` : `  FAIL: ${msg}`);
  if (!cond) fail = true;
};
check(parallelMs < TIME_LIMIT_MS, `四核并行 ${parallelMs.toFixed(1)} ms < ${TIME_LIMIT_MS} ms`);
check(bruteMs / nativeSingleMs >= SPEED_RATIO,
  `原生单线程用时 ≤ 逐弧参照 1/${SPEED_RATIO}（实测 1/${(bruteMs / nativeSingleMs).toFixed(2)}）`);
check(depthDiff <= 0.03, `原生与硬查磨损深度差 ${depthDiff.toExponential(1)} mm ≤ 0.03 mm`);
check(nativeSingle.worstPointIndex === brute.worstPointIndex, '最差边点定位一致');
check(nativeSingle.overToleranceCount > 0, '合成磨损被检出');

process.exit(fail ? 1 : 0);
