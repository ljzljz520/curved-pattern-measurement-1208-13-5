// 自适应细分：仅服务于屏幕显示与“显示拟合量值”，不是量测依据。
// 窄凹口保护：任何圆弧至少 minArcSteps 段，缩放再小也不会塌成一条直线。

import { arcPoint, linePoint, segmentLength, dist } from './geometry.js';

const SAGITTA_TOL_MM = 0.08;      // 基础细分的矢高目标
const MAX_ANGLE_STEP = 12 * Math.PI / 180;
const MIN_ARC_STEPS = 8;          // 窄凹口保底采样，防止缩放后消失
const MAX_ARC_STEPS = 256;

function arcSteps(seg) {
  const r = Math.max(seg.r, 1e-9);
  // 矢高 h = r(1-cos(Δ/2)) ≤ tol  =>  Δ ≤ 2 acos(1 - tol/r)
  const tol = Math.min(SAGITTA_TOL_MM, r * 0.5);
  const bySagitta = 2 * Math.acos(1 - tol / r);
  const step = Math.min(MAX_ANGLE_STEP, bySagitta);
  const n = Math.ceil(Math.abs(seg.sweep) / step);
  return Math.max(MIN_ARC_STEPS, Math.min(MAX_ARC_STEPS, n));
}

// 细分单段，返回 {positions: [x,y,...], polyLength}
export function tessellateSegment(seg) {
  const positions = [];
  if (seg.type === 'line') {
    positions.push(seg.p0.x, seg.p0.y, seg.p1.x, seg.p1.y);
    return { positions, polyLength: segmentLength(seg) };
  }
  const n = arcSteps(seg);
  let prev = arcPoint(seg, 0);
  let polyLength = 0;
  positions.push(prev.x, prev.y);
  for (let i = 1; i <= n; i++) {
    const q = arcPoint(seg, i / n);
    polyLength += dist(prev, q);
    positions.push(q.x, q.y);
    prev = q;
  }
  return { positions, polyLength };
}

// 高亮用更细的单段细分
export function tessellateSegmentFine(seg) {
  if (seg.type === 'line') {
    return [seg.p0.x, seg.p0.y, seg.p1.x, seg.p1.y];
  }
  const r = Math.max(seg.r, 1e-9);
  const tol = Math.min(0.02, r * 0.5);
  const step = Math.min(6 * Math.PI / 180, 2 * Math.acos(1 - tol / r));
  const n = Math.max(24, Math.min(1024, Math.ceil(Math.abs(seg.sweep) / step)));
  const out = [];
  for (let i = 0; i <= n; i++) {
    const q = arcPoint(seg, i / n);
    out.push(q.x, q.y);
  }
  return out;
}

// 细分整批段（Worker 入口），输出连续顶点缓冲与逐段索引区间。
// 段间插入重复顶点作为 LINE_STRIP 断点，整裁片可一次 draw call 绘制且无接缝连线。
export function tessellateBatch(segments, startIndex = 0, endIndex = segments.length) {
  const positions = [];
  const ranges = [];
  const polyLengths = [];
  for (let i = startIndex; i < endIndex; i++) {
    const seg = segments[i];
    const t = tessellateSegment(seg);
    const vertexCount = t.positions.length / 2;
    ranges.push({
      index: i,
      start: positions.length / 2,
      count: vertexCount,
    });
    for (let k = 0; k < t.positions.length; k++) positions.push(t.positions[k]);
    // 断点：重复末顶点，下一段从新首顶点重新起笔
    if (i + 1 < endIndex) {
      positions.push(t.positions[t.positions.length - 2], t.positions[t.positions.length - 1]);
    }
    polyLengths.push(t.polyLength);
  }
  return {
    positions: new Float32Array(positions),
    ranges,
    polyLengths,
    startIndex,
    endIndex,
  };
}
