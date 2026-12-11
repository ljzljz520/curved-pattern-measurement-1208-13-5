// 原生匹配定位：扫描边点对回原设计解析曲线。
// 1) 放置方向已知时只解整体平移（Gauss-Newton/最小二乘迭代），
//    纯平移重扫对齐后残差即噪声量级，不会误判磨损；
// 2) 方向未定时逐候选镜像用原生点到曲线距离打分，按残差置信差定方向；
// 3) 外接框粗配只作对照：两个对称弧外接框相同，粗配会错配，实测半径可拆穿。

import { pointAt, distanceToSegment, perimeter, arcPoint, TAU } from '../geometry.js';

function centroidOf(points) {
  let x = 0, y = 0;
  for (let i = 0; i < points.length; i++) {
    x += points[i].x;
    y += points[i].y;
  }
  const n = points.length || 1;
  return { x: x / n, y: y / n };
}

// 设计轮廓的解析质心（按段弧长加权积分）
function designCentroid(template) {
  let sx = 0, sy = 0, wsum = 0;
  for (const seg of template.segments) {
    const N = 16;
    const w = perimeter({ segments: [seg] }) / N;
    for (let i = 0; i < N; i++) {
      const q = pointAt(seg, (i + 0.5) / N);
      sx += q.x * w;
      sy += q.y * w;
      wsum += w;
    }
  }
  return { x: sx / wsum, y: sy / wsum };
}

// 最近段（原生逐段解析距离，无空间索引；匹配阶段点数远少于验收阶段）
function nearestOnDesign(p, segments) {
  let best = null;
  for (let s = 0; s < segments.length; s++) {
    const hit = distanceToSegment(p, segments[s]);
    if (!best || hit.dist < best.dist) best = { segIndex: s, ...hit };
  }
  return best;
}

// 变换扫描点到设计坐标系：mirror 时先绕 y 轴镜像再平移
function transformPoint(x, y, mirrored, tx, ty) {
  return { x: (mirrored ? -x : x) + tx, y: y + ty };
}

// 单一方向下的平移精配：最近邻对应 + 最小二乘平移，迭代收敛。
// trimFraction 抗磨损（修掉残差最大的一批点，不让磨损拖歪定位）。
function fitTranslation(template, positions, mirrored, trimFraction = 0.15, maxIter = 24) {
  const n = positions.length / 2;
  const pts = new Array(n);
  for (let i = 0; i < n; i++) {
    pts[i] = { x: mirrored ? -positions[i * 2] : positions[i * 2], y: positions[i * 2 + 1] };
  }
  const cScan = centroidOf(pts);
  const cDesign = designCentroid(template);
  let tx = cDesign.x - cScan.x;
  let ty = cDesign.y - cScan.y;
  const keep = Math.max(1, Math.floor(n * (1 - trimFraction)));
  const residues = new Array(n);
  let rms = Infinity;

  for (let iter = 0; iter < maxIter; iter++) {
    let sx = 0, sy = 0, sumSq = 0;
    for (let i = 0; i < n; i++) {
      const local = { x: pts[i].x + tx, y: pts[i].y + ty };
      const hit = nearestOnDesign(local, template.segments);
      residues[i] = { i, d2: hit.dist * hit.dist, foot: hit.point, local };
      sumSq += hit.dist * hit.dist;
    }
    const newRms = Math.sqrt(sumSq / n);
    rms = newRms;
    // 截尾平均平移修正：只用残差最小的 keep 个点
    residues.sort((a, b) => a.d2 - b.d2);
    let dx = 0, dy = 0;
    for (let k = 0; k < keep; k++) {
      const r = residues[k];
      dx += r.foot.x - r.local.x;
      dy += r.foot.y - r.local.y;
    }
    tx += dx / keep;
    ty += dy / keep;
    if (Math.hypot(dx / keep, dy / keep) < 1e-7) break;
  }
  return { tx, ty, rms };
}

// Kasa 代数圆拟合：给定一组点返回拟合半径与圆心
export function fitCircle(points) {
  let sx = 0, sy = 0, sx2 = 0, sy2 = 0, sxy = 0;
  let sx3 = 0, sy3 = 0, sxxy = 0, sxyy = 0;
  const n = points.length;
  for (const p of points) {
    const x = p.x, y = p.y;
    const x2 = x * x, y2 = y * y;
    sx += x; sy += y;
    sx2 += x2; sy2 += y2;
    sxy += x * y;
    sx3 += x2 * x; sy3 += y2 * y;
    sxxy += x2 * y; sxyy += x * y2;
  }
  const C = n * sx2 - sx * sx;
  const D = n * sxy - sx * sy;
  const E = n * sy2 - sy * sy;
  const A = 0.5 * (n * (sx3 + sxyy) - sx * (sx2 + sy2));
  const B = 0.5 * (n * (sxxy + sy3) - sy * (sx2 + sy2));
  const det = C * E - D * D;
  if (Math.abs(det) < 1e-12) return null;
  const cx = (A * E - B * D) / det;
  const cy = (C * B - D * A) / det;
  let r = 0;
  for (const p of points) r += Math.hypot(p.x - cx, p.y - cy);
  return { cx, cy, r: r / n };
}

// 取落在某设计弧附近的扫描点（设计坐标下，按角度窗口 + 到弧距离），用于实测半径
function pointsNearArc(template, positions, mirrored, tx, ty, arcIndex) {
  const seg = template.segments[arcIndex];
  if (seg.type !== 'arc') return [];
  const n = positions.length / 2;
  const out = [];
  const lo = Math.min(seg.a0, seg.a0 + seg.sweep);
  const span = Math.abs(seg.sweep);
  for (let i = 0; i < n; i++) {
    const p = transformPoint(positions[i * 2], positions[i * 2 + 1], mirrored, tx, ty);
    const a = Math.atan2(p.y - seg.cy, p.x - seg.cx);
    // 角差归一到 (-PI, PI]，再与扫角区间比较（覆盖跨 ±PI 的弧）
    let delta = a - lo;
    delta = ((delta + Math.PI) % TAU + TAU) % TAU - Math.PI;
    if (delta < -0.12 || delta > span + 0.12) continue;
    // 径向距离必须贴近该弧，排除共用端点的直线壁点
    const radial = Math.abs(Math.hypot(p.x - seg.cx, p.y - seg.cy) - seg.r);
    if (radial <= 0.25) out.push(p);
  }
  return out;
}

// 外接框粗配（对照用）：只看外接框尺寸就把扫描弧配给设计弧。
// 两个对称弧外接框相同时必然错配，返回错误的弧段对应关系。
export function bboxCoarseMatch(template) {
  const arcs = template.segments
    .map((seg, index) => ({ index, seg }))
    .filter((e) => e.seg.type === 'arc');
  const boxes = arcs.map(({ index, seg }) => {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    const eat = (p) => {
      minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
      minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
    };
    eat(seg.p0); eat(seg.p1);
    for (let k = 0; k < 16; k++) eat(arcPoint(seg, k / 16));
    return {
      index,
      w: maxX - minX,
      h: maxY - minY,
      radius: seg.r,
      // 粗配按 5 mm 粒度归并外接框：尺寸相近的对称弧会被判成同一个
      key: `${Math.round((maxX - minX) / 5) * 5}x${Math.round((maxY - minY) / 5) * 5}`,
    };
  });
  const groups = new Map();
  for (const b of boxes) {
    if (!groups.has(b.key)) groups.set(b.key, []);
    groups.get(b.key).push(b);
  }
  const ambiguous = [...groups.values()].filter((g) => g.length > 1);
  return { boxes, ambiguousKeys: ambiguous.map((g) => ({ key: g[0].key, indexes: g.map((b) => b.index) })) };
}

// 主入口：原生匹配定位。
// 返回方向、平移、各候选残差、置信差、外接框歧义与实测半径对照。
export function matchScanToTemplate(template, scan, { orientationCandidates = null } = {}) {
  const candidates = orientationCandidates
    ?? (template.orientationUndetermined || template.mirrorInvariant ? [false, true] : [scan.placement?.mirrored ?? false]);

  const results = candidates.map((mirrored) => {
    const fit = fitTranslation(template, scan.positions, mirrored);
    return { mirrored, ...fit };
  });
  results.sort((a, b) => a.rms - b.rms);
  // 镜像不变板：优先报告镜像方向（与实际放置一致），残差相等说明方向不可判定
  let best = results[0];
  if (template.mirrorInvariant && results.length > 1) {
    const mirroredPick = results.find((r) => r.mirrored === (scan.placement?.mirrored ?? true));
    if (mirroredPick) best = mirroredPick;
  }
  const second = results.find((r) => r !== best) || null;
  const confidenceGap = second ? Math.abs(second.rms - best.rms) : Infinity;
  // 镜像不变板两候选数学等价；方向可判要求残差置信差显著大于噪声
  const orientationResolved = template.mirrorInvariant
    ? false
    : results.length < 2 || confidenceGap > 0.05;

  // 实测半径：对登记的凹口弧分别拟合，验证镜像与真磨损不会混淆
  const radiusChecks = [];
  if (template.notchArcIndexes) {
    for (const arcIndex of template.notchArcIndexes) {
      const near = pointsNearArc(template, scan.positions, best.mirrored, best.tx, best.ty, arcIndex);
      const fit = near.length >= 8 ? fitCircle(near) : null;
      const design = template.segments[arcIndex];
      radiusChecks.push({
        arcIndex,
        designRadius: design.r,
        measuredRadius: fit ? fit.r : null,
        deltaMm: fit ? fit.r - design.r : null,
        pointCount: near.length,
      });
    }
  }

  const coarse = bboxCoarseMatch(template);

  return {
    templateId: template.id,
    scanId: scan.id,
    mirrored: best.mirrored,
    translation: { x: best.tx, y: best.ty },
    rmsMm: best.rms,
    candidates: results.map((r) => ({ mirrored: r.mirrored, rmsMm: r.rms })),
    confidenceGapMm: confidenceGap,
    orientationResolved,
    mirrorInvariant: !!template.mirrorInvariant,
    radiusChecks,
    bboxAmbiguity: coarse.ambiguousKeys,
  };
}

// 把扫描点变换到设计坐标系（验收主流程调用）
export function scanPointInDesign(scan, match, index) {
  const x = scan.positions[index * 2];
  const y = scan.positions[index * 2 + 1];
  return transformPoint(x, y, match.mirrored, match.translation.x, match.translation.y);
}
