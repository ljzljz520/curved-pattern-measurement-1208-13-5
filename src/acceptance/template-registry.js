// 实体模板登记库：32 块已登记模板，全部由原生直线/圆弧参数方程描述。
// 其中 t31 为登记时方向未定模板（两个对称凹口外接框同尺寸、半径不同、不可互换），
// t32 为镜像不变对称板（扫描方向在数学上不可判定，只能签待复测）。

import { arcFrom, line, dist, TAU } from '../geometry.js';

const P = (x, y) => ({ x, y });

function arcAngles(cx, cy, r, a0, a1) {
  return {
    type: 'arc',
    p0: P(cx + r * Math.cos(a0), cy + r * Math.sin(a0)),
    p1: P(cx + r * Math.cos(a1), cy + r * Math.sin(a1)),
    cx, cy, r, a0, sweep: a1 - a0,
  };
}

function arcBulge(p0, p1, cx, cy, ccw) {
  return arcFrom(p0, p1, cx, cy, ccw);
}

function build(id, name, segments, extra = {}) {
  let closure = 0;
  for (let i = 0; i < segments.length; i++) {
    closure = Math.max(closure, dist(segments[i].p1, segments[(i + 1) % segments.length].p0));
  }
  return {
    id,
    name,
    segments,
    closure,
    units: 'mm',
    toleranceMm: 0.1,
    ...extra,
  };
}

function buildCircle(r) {
  const segs = [];
  for (let k = 0; k < 4; k++) {
    segs.push(arcAngles(0, 0, r, (k * Math.PI) / 2, ((k + 1) * Math.PI) / 2));
  }
  return segs;
}

function buildSector(r, deg) {
  const end = (deg * Math.PI) / 180;
  return [
    line(P(0, 0), P(r, 0)),
    arcAngles(0, 0, r, 0, end),
    line(P(r * Math.cos(end), r * Math.sin(end)), P(0, 0)),
  ];
}

function buildSemicircle(r) {
  return [
    line(P(-r, 0), P(r, 0)),
    arcBulge(P(r, 0), P(-r, 0), 0, 0, true),
  ];
}

function buildRoundedRect(w, h, cr) {
  const xL = -w / 2, xR = w / 2, yB = -h / 2, yT = h / 2;
  return [
    line(P(xL + cr, yB), P(xR - cr, yB)),
    arcBulge(P(xR - cr, yB), P(xR, yB + cr), xR - cr, yB + cr, true),
    line(P(xR, yB + cr), P(xR, yT - cr)),
    arcBulge(P(xR, yT - cr), P(xR - cr, yT), xR - cr, yT - cr, true),
    line(P(xR - cr, yT), P(xL + cr, yT)),
    arcBulge(P(xL + cr, yT), P(xL, yT - cr), xL + cr, yT - cr, true),
    line(P(xL, yT - cr), P(xL, yB + cr)),
    arcBulge(P(xL, yB + cr), P(xL + cr, yB), xL + cr, yB + cr, true),
  ];
}

function buildEllipse(a, b) {
  const k = a - b;
  const cxR = k;
  const cyT = b - (a - k);
  const d = Math.hypot(cxR, cyT);
  const tx = cxR + (b * (-cxR)) / d;
  const ty = (b * cyT) / d;
  const q = P(tx, ty), qx = P(tx, -ty), qL = P(-tx, ty), qLx = P(-tx, -ty);
  return [
    arcBulge(P(a, 0), q, cxR, 0, true),
    arcBulge(q, P(0, b), 0, cyT, true),
    arcBulge(P(0, b), qL, 0, cyT, true),
    arcBulge(qL, P(-a, 0), -cxR, 0, true),
    arcBulge(P(-a, 0), qLx, -cxR, 0, true),
    arcBulge(qLx, P(0, -b), 0, -cyT, true),
    arcBulge(P(0, -b), qx, 0, -cyT, true),
    arcBulge(qx, P(a, 0), cxR, 0, true),
  ];
}

function buildLens(w, r) {
  const pL = P(-w / 2, 0), pR = P(w / 2, 0);
  const cx = Math.sqrt(r * r - (w / 2) * (w / 2));
  return [
    arcBulge(pL, pR, 0, cx, true),
    arcBulge(pR, pL, 0, -cx, true),
  ];
}

function buildCrescent(w, rOut, rIn) {
  const pL = P(-w / 2, 0), pR = P(w / 2, 0);
  const cxOut = Math.sqrt(rOut * rOut - (w / 2) * (w / 2));
  const cxIn = Math.sqrt(rIn * rIn - (w / 2) * (w / 2));
  return [
    arcBulge(pL, pR, 0, cxOut, true),
    arcBulge(pR, pL, 0, cxIn, false),
  ];
}

// 钥匙孔板：C 形外圆（缺口角 gap）+ 两条径向槽壁 + 槽底半圆弧，闭合轮廓
function buildNotchedDisc(R, neck) {
  const gap = 0.5; // 缺口半角（弧度）
  const rw = neck / 2;
  const aTop = gap;
  const aBot = TAU - gap;
  const outer = arcAngles(0, 0, R, aTop, aBot);
  const pTop = P(R * Math.cos(aTop), R * Math.sin(aTop));
  const pBot = P(R * Math.cos(aBot), R * Math.sin(aBot));
  const wTop = P(rw * Math.cos(aTop), rw * Math.sin(aTop));
  const wBot = P(rw * Math.cos(aBot), rw * Math.sin(aBot));
  // 槽底半圆：绕原点的小圆弧，从 wBot 跨过角度 0 走回到 wTop（扫角 = 2gap）
  const endArc = {
    type: 'arc',
    p0: { ...wBot },
    p1: { ...wTop },
    cx: 0, cy: 0, r: rw,
    a0: aBot,
    sweep: TAU - aBot + aTop,
  };
  return [
    outer,
    line(pBot, wBot),
    endArc,
    line(wTop, pTop),
  ];
}

function buildGear(teeth, rOut, rIn) {
  const segs = [];
  const pitch = TAU / teeth;
  const toothArc = pitch * 0.4;
  let prev = P(rOut, 0);
  for (let k = 0; k < teeth; k++) {
    const base = k * pitch;
    const topEnd = P(rOut * Math.cos(base + toothArc), rOut * Math.sin(base + toothArc));
    segs.push(arcBulge(prev, topEnd, 0, 0, true));
    const rootStart = P(rIn * Math.cos(base + toothArc), rIn * Math.sin(base + toothArc));
    segs.push(line(topEnd, rootStart));
    const rootEnd = P(rIn * Math.cos(base + pitch), rIn * Math.sin(base + pitch));
    segs.push(arcBulge(rootStart, rootEnd, 0, 0, true));
    const nextTop = P(rOut * Math.cos(base + pitch), rOut * Math.sin(base + pitch));
    segs.push(line(rootEnd, nextTop));
    prev = nextTop;
  }
  return segs;
}

function buildScalloped(n, r) {
  const segs = [];
  const pts = [];
  for (let k = 0; k < n; k++) {
    const a = (k * TAU) / n;
    pts.push(P(r * Math.cos(a), r * Math.sin(a)));
  }
  for (let k = 0; k < n; k++) {
    const p0 = pts[k], p1 = pts[(k + 1) % n];
    const chord = dist(p0, p1);
    const arcR = chord * 0.62;
    const mid = P((p0.x + p1.x) / 2, (p0.y + p1.y) / 2);
    const midLen = Math.hypot(mid.x, mid.y);
    const off = Math.sqrt(Math.max(0, arcR * arcR - (chord / 2) * (chord / 2)));
    segs.push(arcBulge(p0, p1, mid.x + (off * mid.x) / midLen, mid.y + (off * mid.y) / midLen, false));
  }
  return segs;
}

// 左右双凹口板：两个凹口弦宽相同（外接框尺寸一致），矢高/半径由参数决定。
// sagL 作用于左侧凹口，sagR 作用于右侧凹口；两者相等时整板关于 y 轴镜像不变。
function buildNotchPlate(id, name, sagL, sagR, extra = {}) {
  const w = 180, h = 110;
  const xL = -w / 2, xR = w / 2, yB = -h / 2, yT = h / 2;
  const halfChord = 18;
  const mk = (sag) => {
    const R = (sag * sag + halfChord * halfChord) / (2 * sag);
    return { R, sag };
  };
  const nL = mk(sagL);
  const nR = mk(sagR);
  // 凹口向板内凹入：短弧弧心在板外距边 R-sag 处，ccw 走小弧
  const cR = xR + nR.R - sagR;
  const cL = xL - nL.R + sagL;
  const segs = [
    line(P(xL, yB), P(xR, yB)),
    line(P(xR, yB), P(xR, -halfChord)),
    arcBulge(P(xR, -halfChord), P(xR, halfChord), cR, 0, false),
    line(P(xR, halfChord), P(xR, yT)),
    line(P(xR, yT), P(xL, yT)),
    line(P(xL, yT), P(xL, halfChord)),
    arcBulge(P(xL, halfChord), P(xL, -halfChord), cL, 0, false),
    line(P(xL, -halfChord), P(xL, yB)),
  ];
  return build(id, name, segs, {
    notchArcIndexes: [6, 2],
    notchRadii: [nL.R, nR.R],
    ...extra,
  });
}

export function templateRegistry() {
  const list = [];
  const push = (id, name, segments, extra) => list.push(build(id, name, segments, extra));

  for (const r of [40, 50, 60, 70, 80]) {
    push(`t${String(list.length + 1).padStart(2, '0')}`, `整圆样板 R${r}`, buildCircle(r));
  }
  for (const [r, deg] of [[70, 60], [80, 90], [90, 120]]) {
    push(`t${String(list.length + 1).padStart(2, '0')}`, `扇形样板 R${r}/${deg}°`, buildSector(r, deg));
  }
  for (const r of [45, 55, 65]) {
    push(`t${String(list.length + 1).padStart(2, '0')}`, `半圆样板 R${r}`, buildSemicircle(r));
  }
  for (const [w, h, cr] of [[140, 90, 14], [160, 100, 18], [180, 110, 22], [120, 120, 16]]) {
    push(`t${String(list.length + 1).padStart(2, '0')}`, `圆角矩形 ${w}×${h} R${cr}`, buildRoundedRect(w, h, cr));
  }
  for (const [a, b] of [[80, 46], [90, 52], [100, 58]]) {
    push(`t${String(list.length + 1).padStart(2, '0')}`, `四心椭圆样板 ${a * 2}×${b * 2}`, buildEllipse(a, b));
  }
  for (const [w, r] of [[110, 90], [120, 95]]) {
    push(`t${String(list.length + 1).padStart(2, '0')}`, `双凸镜片样板 ${w} R${r}`, buildLens(w, r));
  }
  for (const [w, ro, ri] of [[40, 75, 58], [45, 80, 62], [50, 85, 66]]) {
    push(`t${String(list.length + 1).padStart(2, '0')}`, `月牙凹弧样板 ${w} R${ro}/${ri}`, buildCrescent(w, ro, ri));
  }
  for (const [R, neck] of [[45, 18], [50, 20], [55, 22]]) {
    push(`t${String(list.length + 1).padStart(2, '0')}`, `钥匙孔缺口样板 R${R}`, buildNotchedDisc(R, neck));
  }
  for (const [teeth, ro, ri] of [[10, 60, 53], [12, 62, 54]]) {
    push(`t${String(list.length + 1).padStart(2, '0')}`, `齿轮坯样板 ${teeth} 齿`, buildGear(teeth, ro, ri));
  }
  for (const [n, r] of [[8, 55], [12, 64]]) {
    push(`t${String(list.length + 1).padStart(2, '0')}`, `荷叶边样板 ${n} 凹弧 R${r}`, buildScalloped(n, r));
  }

  // t31：登记时方向未定——左右凹口外接框同宽同弦，半径不同，不能互换
  list.push(buildNotchPlate(
    't31',
    '双凹口板（登记方向未定 · 凹口不可互换）',
    4, 6,
    { toleranceMm: 0.1, orientationUndetermined: true },
  ));
  // t32：完全镜像对称板，扫描方向数学上不可判定
  list.push(buildNotchPlate(
    't32',
    '对称双凹口板（镜像不变 · 方向待复测）',
    5, 5,
    { toleranceMm: 0.1, mirrorInvariant: true },
  ));

  return list;
}
