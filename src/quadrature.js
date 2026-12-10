// 独立高精度积分参照：与解析公式完全不同的两条数值路线。
// 参照值用于核验解析量测，绝不参与下料清单的长度/面积来源。

import { derivativeAt, segmentLength } from './geometry.js';

function speed(seg, t) {
  const d = derivativeAt(seg, t);
  return Math.hypot(d.x, d.y);
}

function areaDensity(seg, t) {
  // 1/2 (x y' - y x')，对段参数 t 积分即该段对 Green 有向面积的贡献
  const d = derivativeAt(seg, t);
  const a = seg.type === 'arc'
    ? { x: seg.cx + seg.r * Math.cos(seg.a0 + seg.sweep * t),
        y: seg.cy + seg.r * Math.sin(seg.a0 + seg.sweep * t) }
    : { x: seg.p0.x + (seg.p1.x - seg.p0.x) * t,
        y: seg.p0.y + (seg.p1.y - seg.p0.y) * t };
  return 0.5 * (a.x * d.y - a.y * d.x);
}

// 自适应 Simpson：容差按被积函数量级缩放，避免绝对容差在大尺度段上永不收敛
function adaptiveSimpson(f, a, b, relEps, scale) {
  const eps = relEps * Math.max(1, Math.abs(scale));
  const whole = simpson(f, a, b);
  const m = (a + b) / 2;
  const left = simpson(f, a, m);
  const right = simpson(f, m, b);
  const delta = left + right - whole;
  if (Math.abs(delta) <= 15 * eps) {
    return left + right + delta / 15;
  }
  return (
    adaptiveSimpson(f, a, m, relEps, scale) +
    adaptiveSimpson(f, m, b, relEps, scale)
  );
}

function simpson(f, a, b) {
  const m = (a + b) / 2;
  return ((b - a) / 6) * (f(a) + 4 * f(m) + f(b));
}

// 16 点 Gauss-Legendre（区间 [0,1]），独立于 Simpson 的第二条参照路线
const GL16_NODES = [
  [-0.0950125098376374, 0.1894506104550685],
  [0.0950125098376374, 0.1894506104550685],
  [-0.2816035507792589, 0.1826034150449236],
  [0.2816035507792589, 0.1826034150449236],
  [-0.4580167776572274, 0.1691565193950025],
  [0.4580167776572274, 0.1691565193950025],
  [-0.6178762444026438, 0.1495959888165767],
  [0.6178762444026438, 0.1495959888165767],
  [-0.755404408355003, 0.1246289712555339],
  [0.755404408355003, 0.1246289712555339],
  [-0.8656312023878318, 0.0951585116824928],
  [0.8656312023878318, 0.0951585116824928],
  [-0.9445750230732326, 0.0622535239386479],
  [0.9445750230732326, 0.0622535239386479],
  [-0.9894009349916499, 0.0271524594117541],
  [0.9894009349916499, 0.0271524594117541],
];

function gaussLegendre16(f) {
  let s = 0;
  for (const [node, weight] of GL16_NODES) {
    s += weight * f((node + 1) / 2);
  }
  return s / 2;
}

export function referenceSegmentLengthSimpson(seg) {
  if (seg.type === 'line') return segmentLength(seg);
  return adaptiveSimpson((t) => speed(seg, t), 0, 1, 1e-12, seg.r * Math.abs(seg.sweep));
}

export function referenceSegmentLengthGL(seg) {
  if (seg.type === 'line') return segmentLength(seg);
  // 细分为 8 个子区间，使 16 点 GL 在大扫角弧上仍收敛到机器精度
  const N = 8;
  let total = 0;
  for (let i = 0; i < N; i++) {
    const lo = i / N;
    const hi = (i + 1) / N;
    total +=
      (hi - lo) *
      gaussLegendre16((u) => speed(seg, lo + (hi - lo) * u));
  }
  return total;
}

export function referenceSegmentAreaSimpson(seg) {
  const scale = seg.type === 'line'
    ? Math.abs(seg.p0.x * seg.p1.y - seg.p1.x * seg.p0.y)
    : seg.r * (Math.abs(seg.cx) + Math.abs(seg.cy)) + seg.r * seg.r;
  return adaptiveSimpson((t) => areaDensity(seg, t), 0, 1, 1e-12, scale);
}

export function referenceSegmentAreaGL(seg) {
  const N = 8;
  let total = 0;
  for (let i = 0; i < N; i++) {
    const lo = i / N;
    const hi = (i + 1) / N;
    total +=
      (hi - lo) *
      gaussLegendre16((u) => areaDensity(seg, lo + (hi - lo) * u));
  }
  return total;
}

export function referencePiece(piece) {
  let length = 0;
  let signedArea = 0;
  const segments = piece.segments.map((seg) => {
    const l = referenceSegmentLengthSimpson(seg);
    const a = referenceSegmentAreaSimpson(seg);
    length += l;
    signedArea += a;
    return {
      lengthSimpson: l,
      lengthGL: referenceSegmentLengthGL(seg),
      areaSimpson: a,
      areaGL: referenceSegmentAreaGL(seg),
    };
  });
  return { length, area: Math.abs(signedArea), signedArea, segments };
}
