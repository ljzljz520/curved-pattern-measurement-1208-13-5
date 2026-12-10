// 样板库：10 个圆弧裁片 + 半刻度对照对(A/B) + 4 万段应力裁片。
// 所有样板由直线段与圆弧段首尾相接构成，构造时校验闭合误差。

import { arcFrom, line, dist, TAU } from './geometry.js';

const P = (x, y) => ({ x, y });

function arcAngles(cx, cy, r, a0, a1) {
  const p0 = P(cx + r * Math.cos(a0), cy + r * Math.sin(a0));
  const p1 = P(cx + r * Math.cos(a1), cy + r * Math.sin(a1));
  const sweep = a1 - a0;
  return {
    type: 'arc', p0, p1, cx, cy, r,
    a0, sweep,
  };
}

// 过两点、给定圆心与凹凸方向的弧
function arcBulge(p0, p1, cx, cy, ccw) {
  return arcFrom(p0, p1, cx, cy, ccw);
}

function build(id, name, segments, extra = {}) {
  const closure = (() => {
    let e = 0;
    for (let i = 0; i < segments.length; i++) {
      const a = segments[i].p1;
      const b = segments[(i + 1) % segments.length].p0;
      e = Math.max(e, dist(a, b));
    }
    return e;
  })();
  return {
    id,
    name,
    segments,
    closure,
    units: 'mm',
    ...extra,
  };
}

// 1. 整圆
function circle() {
  const segs = [];
  const r = 60;
  for (let k = 0; k < 4; k++) {
    segs.push(arcAngles(0, 0, r, (k * Math.PI) / 2, ((k + 1) * Math.PI) / 2));
  }
  return build('p01', '01 整圆样板 R60', segs);
}

// 2. 扇形（90° 扇面，两条直边 + 一段弧）
function sector() {
  const r = 80;
  const p0 = P(0, 0);
  const p1 = P(r, 0);
  const p2 = P(0, r);
  return build('p02', '02 扇形样板 R80/90°', [
    line(p0, p1),
    arcBulge(p1, p2, 0, 0, true),
    line(p2, p0),
  ]);
}

// 3. 半圆片（底边直线 + 半圆弧）
function semicircle() {
  const r = 55;
  const pL = P(-r, 0);
  const pR = P(r, 0);
  return build('p03', '03 半圆样板 R55', [
    line(pL, pR),
    arcBulge(pR, pL, 0, 0, true),
  ]);
}

// 4. 圆角矩形
function roundedRect() {
  const w = 160;
  const h = 100;
  const cr = 18;
  const xL = -w / 2;
  const xR = w / 2;
  const yB = -h / 2;
  const yT = h / 2;
  const segs = [
    line(P(xL + cr, yB), P(xR - cr, yB)),
    arcBulge(P(xR - cr, yB), P(xR, yB + cr), xR - cr, yB + cr, true),
    line(P(xR, yB + cr), P(xR, yT - cr)),
    arcBulge(P(xR, yT - cr), P(xR - cr, yT), xR - cr, yT - cr, true),
    line(P(xR - cr, yT), P(xL + cr, yT)),
    arcBulge(P(xL + cr, yT), P(xL, yT - cr), xL + cr, yT - cr, true),
    line(P(xL, yT - cr), P(xL, yB + cr)),
    arcBulge(P(xL, yB + cr), P(xL + cr, yB), xL + cr, yB + cr, true),
  ];
  return build('p04', '04 圆角矩形 160×100 R18', segs);
}

// 5. 椭圆（四段圆弧近似：标准四心椭圆构造）
function ellipse() {
  const a = 90;
  const b = 52;
  // 四心近似：侧圆心在长轴上，端圆心在短轴上
  const k = a - b;
  const cSide = P(-k, 0);   // 左右大弧圆心（对称取 x=±k 上的右心/左心）
  const rSide = a - k;      // = b
  const cEnd = P(0, b - (a - k)); // 顶端小弧圆心
  const rEnd = b - cEnd.y;
  // 连接点：两段弧在连接点共线于两圆心连线
  // 右心 (k,0) 半径 rSide；顶心 (0,cEnd.y) 半径 rEnd
  const cxR = k;
  const cyT = cEnd.y;
  const dx = -cxR;
  const dy = cyT;
  const d = Math.hypot(dx, dy);
  const tx = cxR + (rSide * dx) / d;
  const ty = 0 + (rSide * dy) / d;
  const q = P(tx, ty);
  const qx = P(tx, -ty);
  const qL = P(-tx, ty);
  const qLx = P(-tx, -ty);
  const segs = [
    arcBulge(P(a, 0), q, cxR, 0, true),
    arcBulge(q, P(0, b), 0, cyT, true),
    arcBulge(P(0, b), qL, 0, cyT, true),
    arcBulge(qL, P(-a, 0), -cxR, 0, true),
    arcBulge(P(-a, 0), qLx, -cxR, 0, true),
    arcBulge(qLx, P(0, -b), 0, -cyT, true),
    arcBulge(P(0, -b), qx, 0, -cyT, true),
    arcBulge(qx, P(a, 0), cxR, 0, true),
  ];
  return build('p05', '05 四心椭圆样板 180×104', segs);
}

// 6. 双凸镜片（两段等弧对扣）
function lens() {
  const w = 120;
  const r = 95;
  const pL = P(-w / 2, 0);
  const pR = P(w / 2, 0);
  const cx = Math.sqrt(r * r - (w / 2) * (w / 2));
  return build('p06', '06 双凸镜片样板 R95', [
    arcBulge(pL, pR, 0, cx, true),
    arcBulge(pR, pL, 0, -cx, true),
  ]);
}

// 7. 月牙片（外凸大弧 + 内凹小弧，含窄凹区）
function crescent() {
  const pL = P(-45, 0);
  const pR = P(45, 0);
  const rOut = 80;
  const rIn = 62;
  const cxOut = Math.sqrt(rOut * rOut - 45 * 45);
  const cxIn = Math.sqrt(rIn * rIn - 45 * 45);
  return build('p07', '07 月牙凹弧样板（窄凹口）', [
    arcBulge(pL, pR, 0, cxOut, true),
    arcBulge(pR, pL, 0, cxIn, false),
  ]);
}

// 8. 钥匙孔缺口片：270° 外圆 + 平行直壁 + 半圆端头（含深窄通道）
function notchedDisc() {
  const R = 50;
  const neck = 20;
  const endR = neck / 2;
  // 外圆从角度 0 逆时针走到 270°（即 (0,-R)）
  const outer = arcAngles(0, 0, R, 0, (3 * Math.PI) / 2);
  const pA = P(0, -R);
  const pB = P(0, -neck / 2);
  const pC = P(endR, -neck / 2);
  const pD = P(endR, 0);
  const endArc = arcBulge(pC, pD, 0, -neck / 2, true); // 下半圆端头
  return build('p08', '08 钥匙孔缺口样板（深窄凹口）', [
    outer,
    line(pA, pB),
    line(pB, pC),
    endArc,
    line(pD, P(R, 0)),
  ]);
}

// 9. 齿轮坯：齿顶/齿根同心圆弧 + 径向直线交替闭合
function gearBlank() {
  const teeth = 12;
  const rOut = 62;
  const rIn = 54;
  const segs = [];
  const pitch = TAU / teeth;
  const toothArc = pitch * 0.4;
  let prev = P(rOut, 0);
  for (let k = 0; k < teeth; k++) {
    const base = k * pitch;
    // 齿顶弧
    const aTopEnd = base + toothArc;
    const topEnd = P(rOut * Math.cos(aTopEnd), rOut * Math.sin(aTopEnd));
    segs.push(arcBulge(prev, topEnd, 0, 0, true));
    // 径向直线落到齿根圆
    const rootStart = P(rIn * Math.cos(aTopEnd), rIn * Math.sin(aTopEnd));
    segs.push(line(topEnd, rootStart));
    // 齿根弧
    const aRootEnd = base + pitch;
    const rootEnd = P(rIn * Math.cos(aRootEnd), rIn * Math.sin(aRootEnd));
    segs.push(arcBulge(rootStart, rootEnd, 0, 0, true));
    // 径向直线升回下一齿顶
    const nextTop = P(rOut * Math.cos(aRootEnd), rOut * Math.sin(aRootEnd));
    segs.push(line(rootEnd, nextTop));
    prev = nextTop;
  }
  return build('p09', '09 齿轮坯样板 12 齿', segs);
}

// 10. 荷叶边圆片：圆周上均布内凹弧
function scalloped() {
  const n = 10;
  const r = 60;
  const segs = [];
  const pts = [];
  for (let k = 0; k < n; k++) {
    const a = (k * TAU) / n;
    pts.push(P(r * Math.cos(a), r * Math.sin(a)));
  }
  for (let k = 0; k < n; k++) {
    const p0 = pts[k];
    const p1 = pts[(k + 1) % n];
    // 凹向圆心的弧：圆心位于弦的外侧
    const chord = dist(p0, p1);
    const arcR = chord * 0.62;
    const mid = P((p0.x + p1.x) / 2, (p0.y + p1.y) / 2);
    const midLen = Math.hypot(mid.x, mid.y);
    const off = Math.sqrt(Math.max(0, arcR * arcR - (chord / 2) * (chord / 2)));
    const cx = mid.x + (off * mid.x) / midLen;
    const cy = mid.y + (off * mid.y) / midLen;
    segs.push(arcBulge(p0, p1, cx, cy, false));
  }
  return build('p10', '10 荷叶边样板 10 凹弧', segs);
}

// 半刻度对照对：同尺度，仅内凹段矢高相差 0.5 mm
function concavePair() {
  const w = 80;
  const h = 110;
  const xL = -w / 2;
  const xR = w / 2;
  const yB = -h / 2;
  const yT = h / 2;

  function make(id, name, sag) {
    const half = w / 2;
    // 凹弧端点固定在顶部两角，半径由目标矢高反解：R = (s² + half²)/(2s)
    const R = (sag * sag + half * half) / (2 * sag);
    const cy = yT - sag + R; // 圆心在端点下方（凹口朝向料内）
    const pTL = P(xL, yT);
    const pTR = P(xR, yT);
    const topArc = arcBulge(pTL, pTR, 0, cy, true);
    const segs = [
      line(P(xL, yB), P(xR, yB)),
      line(P(xR, yB), pTR),
      topArc,
      line(pTL, P(xL, yB)),
    ];
    return build(id, name, segs, { sag, topArcRadius: R });
  }

  const sag = 1.5;
  const a = make('pair-a', '对照 A：凹口矢高 1.50 mm', sag);
  const b = make('pair-b', '对照 B：凹口矢高 2.00 mm（差半刻度）', sag + 0.5);
  return [a, b];
}

// 4 万段应力裁片：半径方向带波动的全弧闭合轮廓
function stressPiece(segmentCount = 40000) {
  const baseR = 70;
  const amp = 6;
  const waves = 40;
  const segs = new Array(segmentCount);
  let prev = P(baseR + amp, 0);
  for (let k = 0; k < segmentCount; k++) {
    const a1 = ((k + 1) / segmentCount) * TAU;
    const r1 = baseR + amp * Math.cos(waves * a1);
    const next = P(r1 * Math.cos(a1), r1 * Math.sin(a1));
    const r0 = Math.hypot(prev.x, prev.y);
    const a0 = Math.atan2(prev.y, prev.x);
    segs[k] = {
      type: 'arc',
      p0: prev,
      p1: next,
      cx: 0,
      cy: 0,
      r: r0,
      a0,
      sweep: angDelta(a0, a1),
    };
    prev = next;
  }
  return build('stress', `应力裁片 ${segmentCount} 段圆弧`, segs, {
    segmentCount,
  });
}

function angDelta(a0, a1) {
  let d = (a1 - a0) % TAU;
  if (d <= 0) d += TAU;
  return d;
}

export function allPatterns() {
  const [pairA, pairB] = concavePair();
  return [
    circle(),
    sector(),
    semicircle(),
    roundedRect(),
    ellipse(),
    lens(),
    crescent(),
    notchedDisc(),
    gearBlank(),
    scalloped(),
    pairA,
    pairB,
  ];
}

export { stressPiece, concavePair };
