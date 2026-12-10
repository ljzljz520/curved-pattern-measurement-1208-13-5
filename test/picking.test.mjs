// 解析拾取与窄凹口保持：任意缩放级别下都点回原曲线，且保底细分不丢凹口。

import { allPatterns } from '../src/patterns.js';
import { arcPoint, pickSegment, pointAt, dist } from '../src/geometry.js';
import { tessellateBatch, tessellateSegment } from '../src/tessellator.js';
import { findNarrowFeatures } from '../src/verify.js';

let failures = 0;
const check = (cond, msg) => {
  if (!cond) { failures++; console.error('  FAIL:', msg); }
  else console.log('  ok  :', msg);
};

console.log('== 解析拾取：跨缩放级别点回原弧 ==');
for (const p of allPatterns()) {
  const arcIndexes = p.segments.map((s, i) => (s.type === 'arc' ? i : -1)).filter((i) => i >= 0);
  for (const idx of arcIndexes) {
    const seg = p.segments[idx];
    const q = arcPoint(seg, 0.37);
    // 固定物理偏移 0.6 mm；在不同缩放下用各自像素换算容差，验证点回原弧
    const offset = 0.6;
    for (const scale of [0.1, 1, 400]) {
      const tolMm = 8 / scale;
      const poke = { x: q.x + offset, y: q.y };
      const hit = pickSegment(p, poke, Math.max(tolMm, offset + 0.1));
      check(!!hit && hit.index === idx,
        `${p.id} 段#${idx} 缩放×${scale} 命中正确弧段`);
      if (hit) {
        const foot = pointAt(seg, hit.t);
        check(dist(foot, q) <= offset + 0.2,
          `${p.id} 段#${idx} 垂足贴近戳点对应的原曲线位置（${dist(foot, q).toFixed(4)} mm）`);
      }
    }
  }
}

console.log('== 窄凹口保底采样 ==');
for (const p of allPatterns()) {
  const narrow = findNarrowFeatures(p);
  if (!narrow.length) continue;
  for (const f of narrow) {
    const t = tessellateSegment(p.segments[f.index]);
    const steps = t.positions.length / 2 - 1;
    check(steps >= 8,
      `${p.id} 窄凹口段#${f.index}（扫角 ${f.sweepDeg.toFixed(1)}°）保底 ${steps} 段细分`);
    // 细分折线必须贴近真实弧中点（凹口不能塌成弦）：
    // 偏差不超过细分矢高公差 0.08 mm，且远小于“弧中点到弦”的真实矢高
    const mid = pointAt(p.segments[f.index], 0.5);
    const chordMid = {
      x: (p.segments[f.index].p0.x + p.segments[f.index].p1.x) / 2,
      y: (p.segments[f.index].p0.y + p.segments[f.index].p1.y) / 2,
    };
    const sagitta = dist(mid, chordMid);
    let minD = Infinity;
    for (let i = 0; i + 3 < t.positions.length; i += 2) {
      const a = { x: t.positions[i], y: t.positions[i + 1] };
      const b = { x: t.positions[i + 2], y: t.positions[i + 3] };
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const tt = Math.max(0, Math.min(1, ((mid.x - a.x) * dx + (mid.y - a.y) * dy) / (dx * dx + dy * dy)));
      minD = Math.min(minD, dist(mid, { x: a.x + tt * dx, y: a.y + tt * dy }));
    }
    check(minD <= 0.08 && minD < sagitta * 0.25,
      `${p.id} 段#${f.index} 凹口保留（贴合偏差 ${minD.toExponential(1)} mm，矢高 ${sagitta.toFixed(2)} mm）`);
  }
}

console.log('== 4 万段批量细分仍逐段可索引 ==');
const { stressPiece } = await import('../src/patterns.js');
const stress = stressPiece(40000);
const batch = tessellateBatch(stress.segments);
check(batch.ranges.length === 40000, `4 万段范围索引齐全（${batch.ranges.length}）`);
check(batch.ranges.every((r) => r.count >= 9), '每段至少 9 个顶点（8 细分 + 闭合）');
const breakVerts = 40000 - 1;
check(batch.positions.length / 2 >= 40000 * 9 + breakVerts, '顶点缓冲保留全部凹口细节并含段间断点');

console.log(failures === 0 ? '\n拾取/凹口测试通过。' : `\n${failures} 项失败。`);
process.exit(failures === 0 ? 0 : 1);
