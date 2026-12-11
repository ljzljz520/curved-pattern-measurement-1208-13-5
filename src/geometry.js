// 解析几何内核：所有量测与拾取均基于曲线原始参数方程，不依赖屏幕采样。
// 单位：毫米。轮廓段为直线段(line)或圆弧段(arc)，按顺序首尾相接构成闭合裁片。

export const TAU = Math.PI * 2;

export function dist(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

// 将有向角归一到 (-PI, PI]
export function angDiff(a, b) {
  let d = (a - b) % TAU;
  if (d > Math.PI) d -= TAU;
  if (d <= -Math.PI) d += TAU;
  return d;
}

// 两点圆弧：ccw 为有向扫角（带符号），由三点/凹凸关系决定
export function arcFrom(p0, p1, cx, cy, ccw) {
  const r = Math.hypot(p0.x - cx, p0.y - cy);
  const a0 = Math.atan2(p0.y - cy, p0.x - cx);
  const a1 = Math.atan2(p1.y - cy, p1.x - cx);
  const sweep = ccw ? ((a1 - a0 + TAU) % TAU) : -((a0 - a1 + TAU) % TAU);
  return { type: 'arc', p0: { ...p0 }, p1: { ...p1 }, cx, cy, r, a0, sweep };
}

export function line(p0, p1) {
  return { type: 'line', p0: { ...p0 }, p1: { ...p1 } };
}

// 圆弧在 t∈[0,1] 处的点与导数
export function arcPoint(seg, t) {
  const a = seg.a0 + seg.sweep * t;
  return { x: seg.cx + seg.r * Math.cos(a), y: seg.cy + seg.r * Math.sin(a) };
}

export function arcDerivative(seg, t) {
  const a = seg.a0 + seg.sweep * t;
  const k = seg.r * seg.sweep;
  return { x: -k * Math.sin(a), y: k * Math.cos(a) };
}

export function linePoint(seg, t) {
  return {
    x: seg.p0.x + (seg.p1.x - seg.p0.x) * t,
    y: seg.p0.y + (seg.p1.y - seg.p0.y) * t,
  };
}

export function lineDerivative(seg) {
  return { x: seg.p1.x - seg.p0.x, y: seg.p1.y - seg.p0.y };
}

export function pointAt(seg, t) {
  return seg.type === 'arc' ? arcPoint(seg, t) : linePoint(seg, t);
}

export function derivativeAt(seg, t) {
  return seg.type === 'arc' ? arcDerivative(seg, t) : lineDerivative(seg);
}

// 解析弧长
export function segmentLength(seg) {
  if (seg.type === 'line') return dist(seg.p0, seg.p1);
  return Math.abs(seg.sweep) * seg.r;
}

// 解析周长
export function perimeter(piece) {
  let s = 0;
  for (const seg of piece.segments) s += segmentLength(seg);
  return s;
}

// Green 定理有向面积：A = 1/2 ∮(x dy - y dx)
export function signedArea(piece) {
  let area = 0;
  for (const seg of piece.segments) {
    if (seg.type === 'line') {
      area += seg.p0.x * seg.p1.y - seg.p1.x * seg.p0.y;
    } else {
      // 解析积分：1/2 [ r·c·(sin a1 - sin a0 等) + r²·sweep ]
      const a0 = seg.a0;
      const a1 = a0 + seg.sweep;
      area +=
        seg.r *
        (seg.cx * (Math.sin(a1) - Math.sin(a0)) -
          seg.cy * (Math.cos(a1) - Math.cos(a0)));
      area += seg.r * seg.r * seg.sweep;
    }
  }
  return area / 2;
}

export function area(piece) {
  return Math.abs(signedArea(piece));
}

// 包围盒（解析采样直线/圆弧端点与极值方向）
export function bounds(piece) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const eat = (p) => {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  };
  for (const seg of piece.segments) {
    eat(seg.p0);
    eat(seg.p1);
    if (seg.type === 'arc') {
      for (let k = 0; k < 4; k++) {
        const a = (k * Math.PI) / 2;
        // 落在扫角区间内的极值方向才计入
        const lo = Math.min(seg.a0, seg.a0 + seg.sweep);
        const hi = Math.max(seg.a0, seg.a0 + seg.sweep);
        let inside = false;
        for (let n = -2; n <= 2; n++) {
          if (a + n * TAU >= lo - 1e-12 && a + n * TAU <= hi + 1e-12) {
            inside = true;
            break;
          }
        }
        if (inside) eat({ x: seg.cx + seg.r * Math.cos(a), y: seg.cy + seg.r * Math.sin(a) });
      }
    }
  }
  return { minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY };
}

// 闭合误差：末段终点与首段起点的偏差
export function closureError(piece) {
  const first = piece.segments[0];
  const last = piece.segments[piece.segments.length - 1];
  return dist(last.p1, first.p0);
}

// 点到原始解析曲线段的最短距离，返回 {dist, t, point}
export function distanceToSegment(p, seg) {
  if (seg.type === 'line') {
    const dx = seg.p1.x - seg.p0.x;
    const dy = seg.p1.y - seg.p0.y;
    const len2 = dx * dx + dy * dy;
    const t = len2 === 0 ? 0 : clamp01(((p.x - seg.p0.x) * dx + (p.y - seg.p0.y) * dy) / len2);
    const q = linePoint(seg, t);
    return { dist: dist(p, q), t, point: q };
  }
  // 圆弧：把点的极角卷绕到弧的有向扫角区间，再夹回 [0,1]；
  // 大弧（>180°）必须沿扫角方向卷绕，否则弧中点会被误夹到端点
  const a = Math.atan2(p.y - seg.cy, p.x - seg.cx);
  let d = (a - seg.a0) % TAU;
  if (d < 0) d += TAU;
  if (seg.sweep < 0) d = TAU - d;
  const tRaw = d / Math.abs(seg.sweep);
  const t = clamp01(tRaw);
  const q = arcPoint(seg, t);
  return { dist: dist(p, q), t, point: q };
}

export function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

// 解析拾取：在模型坐标下逐段比较，像素容差按当前缩放换算为毫米
export function pickSegment(piece, modelPoint, toleranceMm) {
  let best = null;
  piece.segments.forEach((seg, index) => {
    const hit = distanceToSegment(modelPoint, seg);
    if (hit.dist <= toleranceMm && (!best || hit.dist < best.dist)) {
      best = { index, ...hit, seg };
    }
  });
  return best;
}
