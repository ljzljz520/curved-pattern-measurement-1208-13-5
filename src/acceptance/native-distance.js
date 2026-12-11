// 原生曲线距离引擎：扫描边点到原设计解析曲线（直线/圆弧）的最短距离。
// 快速版用均匀空间网格 + 环带扩展，只访问可能含最近段的网格单元，
// 但距离判定本身始终走解析公式（点到弧 = |R - 到圆心距离| 夹回扫角），
// 因此与逐点逐弧硬查结果同精度，只是少算无关弧段。

import { distanceToSegment, TAU } from '../geometry.js';

// 每个扫描点的原生判定结果
function evaluatePoint(x, y, segments) {
  let bestSeg = -1;
  let bestDist = Infinity;
  let bestT = 0;
  let bestPoint = null;
  for (let s = 0; s < segments.length; s++) {
    const hit = distanceToSegment({ x, y }, segments[s]);
    if (hit.dist < bestDist) {
      bestDist = hit.dist;
      bestSeg = s;
      bestT = hit.t;
      bestPoint = hit.point;
    }
  }
  return { segIndex: bestSeg, dist: bestDist, t: bestT, foot: bestPoint };
}

// 参照实现：逐点逐弧硬查，不做任何空间裁剪
export function wearByBruteForce(template, designPoints, toleranceMm) {
  const n = designPoints.length / 2;
  const segMax = new Map();
  const segWorst = new Map();
  const segCount = new Map();
  let maxWear = 0;
  let worstPoint = -1;
  let overCount = 0;
  let sumSq = 0;
  const perPoint = new Float32Array(n);
  const perSeg = new Int32Array(n);
  const perT = new Float32Array(n);
  const overFlags = new Uint8Array(n);

  for (let i = 0; i < n; i++) {
    const r = evaluatePoint(designPoints[i * 2], designPoints[i * 2 + 1], template.segments);
    perPoint[i] = r.dist;
    perSeg[i] = r.segIndex;
    perT[i] = r.t;
    sumSq += r.dist * r.dist;
    const prevMax = segMax.get(r.segIndex) ?? -1;
    if (r.dist > prevMax) {
      segMax.set(r.segIndex, r.dist);
      segWorst.set(r.segIndex, i);
    }
    segCount.set(r.segIndex, (segCount.get(r.segIndex) ?? 0) + 1);
    if (r.dist > toleranceMm) {
      overFlags[i] = 1;
      overCount++;
    }
    if (r.dist > maxWear) {
      maxWear = r.dist;
      worstPoint = i;
    }
  }

  return {
    pointCount: n,
    maxWearDepthMm: maxWear,
    worstPointIndex: worstPoint,
    rmsMm: Math.sqrt(sumSq / n),
    overToleranceCount: overCount,
    perPointDistance: perPoint,
    perPointSegment: perSeg,
    perPointT: perT,
    overToleranceFlags: overFlags,
    segmentMax: segMax,
    segmentWorstPoint: segWorst,
    segmentPointCount: segCount,
  };
}

// 均匀网格：单元按设计弧的典型半径尺度取边长，段索引放入其覆盖的单元
class SegmentGrid {
  constructor(segments, cellSize) {
    this.segments = segments;
    this.cell = cellSize;
    this.cells = new Map();
    this.segMark = new Int32Array(segments.length);
    this.stamp = 0;
    this.bounds = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
    for (let s = 0; s < segments.length; s++) this.insert(s);
  }

  key(cx, cy) {
    return cx * 73856093 ^ cy * 19349663;
  }

  add(cx, cy, segIndex) {
    const k = this.key(cx, cy);
    let arr = this.cells.get(k);
    if (!arr) {
      arr = [];
      this.cells.set(k, arr);
    }
    if (arr[arr.length - 1] !== segIndex) arr.push(segIndex);
  }

  insert(segIndex) {
    const seg = this.segments[segIndex];
    const eat = (x, y) => {
      this.bounds.minX = Math.min(this.bounds.minX, x);
      this.bounds.minY = Math.min(this.bounds.minY, y);
      this.bounds.maxX = Math.max(this.bounds.maxX, x);
      this.bounds.maxY = Math.max(this.bounds.maxY, y);
    };
    eat(seg.p0.x, seg.p0.y);
    eat(seg.p1.x, seg.p1.y);
    if (seg.type === 'line') {
      this.rasterizeSegment(seg.p0, seg.p1, segIndex);
      return;
    }
    // 圆弧：按角度步长细分到每步弦长不超过单元尺寸，覆盖扫过的所有单元
    const maxStep = this.cell / Math.max(seg.r, 1e-9);
    const steps = Math.max(4, Math.ceil(Math.abs(seg.sweep) / Math.min(maxStep, Math.PI / 8)));
    let prevX = seg.p0.x, prevY = seg.p0.y;
    this.cellOfThenAdd(prevX, prevY, segIndex);
    for (let i = 1; i <= steps; i++) {
      const a = seg.a0 + seg.sweep * (i / steps);
      const x = seg.cx + seg.r * Math.cos(a);
      const y = seg.cy + seg.r * Math.sin(a);
      this.rasterizeSegment({ x: prevX, y: prevY }, { x, y }, segIndex);
      prevX = x; prevY = y;
    }
  }

  cellOfThenAdd(x, y, segIndex) {
    this.add(Math.floor(x / this.cell), Math.floor(y / this.cell), segIndex);
  }

  rasterizeSegment(a, b, segIndex) {
    // DDA 格线穿越，覆盖弦经过的每个单元
    let cx = Math.floor(a.x / this.cell);
    let cy = Math.floor(a.y / this.cell);
    const ex = Math.floor(b.x / this.cell);
    const ey = Math.floor(b.y / this.cell);
    this.add(cx, cy, segIndex);
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const stepX = dx > 0 ? 1 : dx < 0 ? -1 : 0;
    const stepY = dy > 0 ? 1 : dy < 0 ? -1 : 0;
    const tDeltaX = stepX === 0 ? Infinity : Math.abs(this.cell / dx);
    const tDeltaY = stepY === 0 ? Infinity : Math.abs(this.cell / dy);
    let tMaxX = stepX === 0 ? Infinity :
      ((stepX > 0 ? (cx + 1) * this.cell - a.x : a.x - cx * this.cell) / Math.abs(dx));
    let tMaxY = stepY === 0 ? Infinity :
      ((stepY > 0 ? (cy + 1) * this.cell - a.y : a.y - cy * this.cell) / Math.abs(dy));
    let guard = 0;
    while ((cx !== ex || cy !== ey) && guard++ < 100000) {
      if (tMaxX < tMaxY) {
        cx += stepX;
        tMaxX += tDeltaX;
      } else {
        cy += stepY;
        tMaxY += tDeltaY;
      }
      this.add(cx, cy, segIndex);
    }
  }

  // 有界环带搜索：从点所在单元向外逐层找候选段。
  // 第 k 环任意单元到查询点的距离下界为 k·h（切比雪夫环几何保证），
  // 故当前最优 ≤ k·h 时外环不可能更近，结果与全量硬查同精度。
  // 段标记用时间戳数组，避免每点分配 Set。
  nearest(x, y) {
    const c0x = Math.floor(x / this.cell);
    const c0y = Math.floor(y / this.cell);
    const mark = this.segMark;
    const stamp = ++this.stamp;
    let best = { segIndex: -1, dist: Infinity, t: 0, point: null };
    const h = this.cell;
    for (let ring = 0; ring < 4096; ring++) {
      for (let dx = -ring; dx <= ring; dx++) {
        for (let dy = -ring; dy <= ring; dy++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
          const k = this.key(c0x + dx, c0y + dy);
          const arr = this.cells.get(k);
          if (!arr) continue;
          for (let ai = 0; ai < arr.length; ai++) {
            const s = arr[ai];
            if (mark[s] === stamp) continue;
            mark[s] = stamp;
            const hit = distanceToSegment({ x, y }, this.segments[s]);
            if (hit.dist < best.dist) {
              best = { segIndex: s, dist: hit.dist, t: hit.t, point: hit.point };
            }
          }
        }
      }
      // 下一外环（ring+1）单元到点的下界 = ring·h；最优已不大于它则收敛
      if (best.segIndex >= 0 && best.dist <= ring * h) break;
    }
    return best;
  }
}

function defaultCellSize(segments) {
  let sum = 0;
  for (const seg of segments) {
    if (seg.type === 'arc') sum += Math.abs(seg.sweep) * seg.r;
    else sum += Math.hypot(seg.p1.x - seg.p0.x, seg.p1.y - seg.p0.y);
  }
  const avgArcLen = sum / Math.max(1, segments.length);
  // 单元边长取平均弧长的 1/3：沿轮廓的点通常 1~2 环即命中并收敛
  return Math.max(1, avgArcLen / 3);
}

// 快速原生版：网格裁剪候选段，解析距离与硬查完全一致
export function wearByNativeGrid(template, designPoints, toleranceMm, cellSize = null) {
  const grid = new SegmentGrid(template.segments, cellSize ?? defaultCellSize(template.segments));
  const n = designPoints.length / 2;
  const segMax = new Map();
  const segWorst = new Map();
  const segCount = new Map();
  let maxWear = 0;
  let worstPoint = -1;
  let overCount = 0;
  let sumSq = 0;
  const perPoint = new Float32Array(n);
  const perSeg = new Int32Array(n);
  const perT = new Float32Array(n);
  const overFlags = new Uint8Array(n);

  for (let i = 0; i < n; i++) {
    const x = designPoints[i * 2];
    const y = designPoints[i * 2 + 1];
    const r = grid.nearest(x, y);
    perPoint[i] = r.dist;
    perSeg[i] = r.segIndex;
    perT[i] = r.t;
    sumSq += r.dist * r.dist;
    const prevMax = segMax.get(r.segIndex) ?? -1;
    if (r.dist > prevMax) {
      segMax.set(r.segIndex, r.dist);
      segWorst.set(r.segIndex, i);
    }
    segCount.set(r.segIndex, (segCount.get(r.segIndex) ?? 0) + 1);
    if (r.dist > toleranceMm) {
      overFlags[i] = 1;
      overCount++;
    }
    if (r.dist > maxWear) {
      maxWear = r.dist;
      worstPoint = i;
    }
  }

  return {
    pointCount: n,
    maxWearDepthMm: maxWear,
    worstPointIndex: worstPoint,
    rmsMm: Math.sqrt(sumSq / n),
    overToleranceCount: overCount,
    perPointDistance: perPoint,
    perPointSegment: perSeg,
    perPointT: perT,
    overToleranceFlags: overFlags,
    segmentMax: segMax,
    segmentWorstPoint: segWorst,
    segmentPointCount: segCount,
    grid,
  };
}

// 稠密折线参照：把原设计弧细分为折线，扫描点到折线距离（独立第三条路线）
export function wearByPolylineReference(template, designPoints, toleranceMm, stepsPerArc = 96) {
  const pl = []; // {ax,ay,bx,by,segIndex}
  for (let s = 0; s < template.segments.length; s++) {
    const seg = template.segments[s];
    const n = seg.type === 'line' ? 1 : stepsPerArc;
    let prev = seg.p0;
    for (let i = 1; i <= n; i++) {
      const t = i / n;
      let q;
      if (seg.type === 'arc') {
        const a = seg.a0 + seg.sweep * t;
        q = { x: seg.cx + seg.r * Math.cos(a), y: seg.cy + seg.r * Math.sin(a) };
      } else {
        q = { x: seg.p0.x + (seg.p1.x - seg.p0.x) * t, y: seg.p0.y + (seg.p1.y - seg.p0.y) * t };
      }
      pl.push({ ax: prev.x, ay: prev.y, bx: q.x, by: q.y, segIndex: s });
      prev = q;
    }
  }
  const n = designPoints.length / 2;
  const segMax = new Map();
  const segWorst = new Map();
  let maxWear = 0;
  let worstPoint = -1;
  let overCount = 0;
  let sumSq = 0;
  const perPoint = new Float32Array(n);
  const perSeg = new Int32Array(n);
  const perT = new Float32Array(n);
  const overFlags = new Uint8Array(n);

  for (let i = 0; i < n; i++) {
    const x = designPoints[i * 2], y = designPoints[i * 2 + 1];
    let bd = Infinity, bs = -1, bt = 0;
    for (const e of pl) {
      const dx = e.bx - e.ax, dy = e.by - e.ay;
      const len2 = dx * dx + dy * dy || 1;
      let t = ((x - e.ax) * dx + (y - e.ay) * dy) / len2;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const qx = e.ax + dx * t, qy = e.ay + dy * t;
      const d = Math.hypot(x - qx, y - qy);
      if (d < bd) { bd = d; bs = e.segIndex; bt = t; }
    }
    perPoint[i] = bd;
    perSeg[i] = bs;
    perT[i] = bt;
    sumSq += bd * bd;
    if (bd > (segMax.get(bs) ?? -1)) {
      segMax.set(bs, bd);
      segWorst.set(bs, i);
    }
    if (bd > toleranceMm) { overFlags[i] = 1; overCount++; }
    if (bd > maxWear) { maxWear = bd; worstPoint = i; }
  }
  return {
    pointCount: n,
    maxWearDepthMm: maxWear,
    worstPointIndex: worstPoint,
    rmsMm: Math.sqrt(sumSq / n),
    overToleranceCount: overCount,
    perPointDistance: perPoint,
    perPointSegment: perSeg,
    perPointT: perT,
    overToleranceFlags: overFlags,
    segmentMax: segMax,
    segmentWorstPoint: segWorst,
  };
}

// 把扫描点整体变换到设计坐标系（镜像 + 平移），返回新缓冲
export function transformScanToDesign(positions, match) {
  const n = positions.length / 2;
  const out = new Float32Array(positions.length);
  const s = match.mirrored ? -1 : 1;
  for (let i = 0; i < n; i++) {
    out[i * 2] = s * positions[i * 2] + match.translation.x;
    out[i * 2 + 1] = positions[i * 2 + 1] + match.translation.y;
  }
  return out;
}

export { TAU };
