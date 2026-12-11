// 验收扫描库：按模板生成实物扫描边点（弧长等距采样 + 测量噪声 + 放置位姿）。
// 磨损沿原设计弧的法向（圆心方向）磨入；重扫数据仅整体平移/镜像，绝无形状偏差。
// groundTruth 仅测试断言使用，验收匹配算法不得读取。

import {
  segmentLength, derivativeAt, pointAt,
} from '../geometry.js';

// 确定性 PRNG（mulberry32），保证测试可复现
const TAU = Math.PI * 2;

export function makeRng(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Box–Muller 标准正态
function gaussian(rng) {
  return Math.sqrt(-2 * Math.log(1 - rng() * 0.999999)) * Math.cos(TAU * rng());
}

// 设计轮廓的等弧长边点
function sampleDesignPoints(template, spacingMm, rng, jitterMm) {
  const points = [];
  const segIndex = [];
  for (let s = 0; s < template.segments.length; s++) {
    const seg = template.segments[s];
    const len = segmentLength(seg);
    const n = Math.max(2, Math.ceil(len / spacingMm));
    for (let i = 0; i < n; i++) {
      const t = i / n;
      const q = pointAt(seg, t);
      points.push({ x: q.x, y: q.y });
      segIndex.push(s);
    }
  }
  if (jitterMm > 0) {
    for (let i = 0; i < points.length; i++) {
      points[i].x += gaussian(rng) * jitterMm;
      points[i].y += gaussian(rng) * jitterMm;
    }
  }
  return { points, segIndex };
}

// 磨损：指定弧段中央弧长区间沿内法线（指向圆心）磨入 depthMm，两端余弦过渡
function applyWear(points, segIndex, template, rng, wears, noiseMm) {
  for (const w of wears) {
    const seg = template.segments[w.arcIndex];
    const lo = w.tRange?.[0] ?? 0.25;
    const hi = w.tRange?.[1] ?? 0.75;
    const baseDepth = w.depthMm * (1 + (rng() - 0.5) * 0.06);
    for (let i = 0; i < points.length; i++) {
      if (segIndex[i] !== w.arcIndex) continue;
      const seg2 = template.segments[w.arcIndex];
      // 用扫描点反推参数 t（按角度/参数位置近似，磨损前点即设计点）
      let t;
      if (seg2.type === 'arc') {
        const a = Math.atan2(points[i].y - seg2.cy, points[i].x - seg2.cx);
        // 卷绕到 a0 起的有向扫角区间，兼容 >180° 的大弧
        let d = (a - seg2.a0) % TAU;
        if (d < 0) d += TAU;
        if (seg2.sweep < 0) d = TAU - d;
        t = d / Math.abs(seg2.sweep);
      } else {
        const dx = seg2.p1.x - seg2.p0.x;
        const dy = seg2.p1.y - seg2.p0.y;
        t = (((points[i].x - seg2.p0.x) * dx + (points[i].y - seg2.p0.y) * dy) / (dx * dx + dy * dy));
      }
      if (t < lo || t > hi) continue;
      const u = (t - lo) / (hi - lo);
      const envelope = 0.5 * (1 - Math.cos(TAU * u * 0.5)); // 0→1→0 平滑鼓包
      const depth = baseDepth * envelope;
      if (seg2.type === 'arc') {
        const nx = seg2.cx - points[i].x;
        const ny = seg2.cy - points[i].y;
        const nl = Math.hypot(nx, ny) || 1;
        points[i].x += (nx / nl) * depth;
        points[i].y += (ny / nl) * depth;
      } else {
        const der = derivativeAt(seg2, t);
        const nl = Math.hypot(der.x, der.y) || 1;
        points[i].x += (-der.y / nl) * depth;
        points[i].y += (der.x / nl) * depth;
      }
    }
  }
  if (noiseMm > 0) {
    for (const p of points) {
      p.x += gaussian(rng) * noiseMm;
      p.y += gaussian(rng) * noiseMm;
    }
  }
}

// 位姿：镜像（绕 y 轴，x→-x）后整体平移
function applyPlacement(points, mirrored, translation) {
  const out = new Float32Array(points.length * 2);
  for (let i = 0; i < points.length; i++) {
    const x = mirrored ? -points[i].x : points[i].x;
    const y = points[i].y;
    out[i * 2] = x + translation.x;
    out[i * 2 + 1] = y + translation.y;
  }
  return out;
}

export function buildScan(template, opts = {}) {
  const {
    seed = 1,
    spacingMm = 0.6,
    jitterMm = 0.008,
    noiseMm = 0.012,
    translation = { x: 3.5, y: -2.25 },
    mirrored = false,
    wears = [],
  } = opts;
  const rng = makeRng(seed);
  const { points, segIndex } = sampleDesignPoints(template, spacingMm, rng, jitterMm);
  applyWear(points, segIndex, template, rng, wears, noiseMm);
  const positions = applyPlacement(points, mirrored, translation);
  const maxWear = wears.reduce((m, w) => Math.max(m, w.depthMm), 0);
  return {
    id: opts.id ?? `scan-${template.id}`,
    name: opts.name ?? `${template.name} 验收扫描`,
    templateId: template.id,
    positions,
    pointSpacingMm: spacingMm,
    placement: { mirrored, translation: { ...translation } },
    groundTruth: {
      mirrored,
      translation: { ...translation },
      wears: wears.map((w) => ({ arcIndex: w.arcIndex, depthMm: w.depthMm, tRange: w.tRange ?? [0.25, 0.75] })),
      maxWearDepthMm: maxWear,
      clean: wears.length === 0,
    },
  };
}

// 32 块模板的首扫 + 纯平移重扫 + 带磨损扫描 + 镜像方向扫描
export function buildScanLibrary(registry) {
  const byId = new Map(registry.map((t) => [t.id, t]));
  const scans = [];

  registry.forEach((tpl, i) => {
    const tx = 2 + (i % 7) * 1.35;
    const ty = -1.5 - (i % 5) * 1.1;
    scans.push(buildScan(tpl, {
      id: `s-${tpl.id}`,
      seed: 1000 + i,
      translation: { x: tx, y: ty },
    }));
  });

  // 纯平移重扫（仅摆歪，绝不能误判磨损）
  const rescanTargets = ['t01', 't05', 't09', 't15', 't22', 't27'];
  rescanTargets.forEach((id, k) => {
    const tpl = byId.get(id);
    scans.push(buildScan(tpl, {
      id: `s-${id}-shift`,
      name: `${tpl.name} 重扫（整体平移）`,
      seed: 2000 + k,
      translation: { x: -8.4 + k * 2.1, y: 6.7 - k * 1.7 },
    }));
  });

  // 带真实磨损的验收扫描（磨损落在不同弧段）
  const worn = [
    { templateId: 't03', arcIndex: 0, depthMm: 0.32 },
    { templateId: 't10', arcIndex: 1, depthMm: 0.28, tRange: [0.3, 0.8] },
    { templateId: 't16', arcIndex: 4, depthMm: 0.4 },
    { templateId: 't23', arcIndex: 1, depthMm: 0.25 },
    { templateId: 't26', arcIndex: 2, depthMm: 0.35, tRange: [0.2, 0.65] },
  ];
  worn.forEach((w, k) => {
    const tpl = byId.get(w.templateId);
    scans.push(buildScan(tpl, {
      id: `s-${w.templateId}-wear`,
      name: `${tpl.name} 返修扫描（磨耗）`,
      seed: 3000 + k,
      translation: { x: 5.25 + k, y: -4.4 + k * 0.8 },
      wears: [{ arcIndex: w.arcIndex, depthMm: w.depthMm, tRange: w.tRange }],
    }));
  });

  // t31 方向未定板：镜像重扫（干净）+ 镜像带磨损
  const t31 = byId.get('t31');
  scans.push(buildScan(t31, {
    id: 's-t31-mirror',
    name: 't31 镜像重扫（方向未定）',
    seed: 4101,
    mirrored: true,
    translation: { x: -6.6, y: 3.3 },
  }));
  scans.push(buildScan(t31, {
    id: 's-t31-mirror-wear',
    name: 't31 镜像返修扫描（磨耗）',
    seed: 4102,
    mirrored: true,
    translation: { x: 7.1, y: 2.6 },
    wears: [{ arcIndex: 6, depthMm: 0.34, tRange: [0.25, 0.7] }],
  }));

  // t32 镜像不变板：扫描方向不可判定（带轻微磨损 → 待复测）
  const t32 = byId.get('t32');
  scans.push(buildScan(t32, {
    id: 's-t32-mirror',
    name: 't32 对称板重扫（方向不可判定）',
    seed: 4201,
    mirrored: true,
    translation: { x: 4.2, y: -5.1 },
    wears: [{ arcIndex: 6, depthMm: 0.22, tRange: [0.35, 0.8] }],
  }));

  return scans;
}
