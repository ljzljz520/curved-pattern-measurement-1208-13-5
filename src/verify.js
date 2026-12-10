// 复核入口：同一批原始曲线分别走解析公式、逐段自适应 Simpson、
// Gauss-Legendre 与屏幕细分拟合四条路线，输出逐段差异并定位最差弧段。

import {
  perimeter,
  area,
  segmentLength,
  pointAt,
  dist,
} from './geometry.js';
import {
  referenceSegmentLengthSimpson,
  referenceSegmentLengthGL,
  referenceSegmentAreaSimpson,
  referenceSegmentAreaGL,
  referencePiece,
} from './quadrature.js';
import { tessellateSegment } from './tessellator.js';

const pct = (measured, truth) =>
  truth === 0 ? 0 : (Math.abs(measured - truth) / Math.abs(truth)) * 100;

// 屏幕/细分拟合“量值”：仅证明重采样不能下料，不作生产依据
function displayFitLength(seg) {
  return tessellateSegment(seg).polyLength;
}

function displayFitAreaContribution(seg) {
  // 用细分多边形顶点重算该段 Green 贡献
  const { positions } = tessellateSegment(seg);
  let s = 0;
  for (let i = 0; i + 3 < positions.length; i += 2) {
    s += positions[i] * positions[i + 3] - positions[i + 2] * positions[i + 1];
  }
  return s / 2;
}

export function verifyPiece(piece, manifestEntry = null) {
  const rows = piece.segments.map((seg, index) => {
    const native = segmentLength(seg);
    const simpson = referenceSegmentLengthSimpson(seg);
    const gl = referenceSegmentLengthGL(seg);
    const fit = displayFitLength(seg);
    const areaNativeContrib = seg.type === 'line'
      ? 0.5 * (seg.p0.x * seg.p1.y - seg.p1.x * seg.p0.y)
      : referenceSegmentAreaSimpson(seg);
    const areaSimpson = referenceSegmentAreaSimpson(seg);
    const areaGL = referenceSegmentAreaGL(seg);
    const areaFit = displayFitAreaContribution(seg);
    const certified = manifestEntry
      ? manifestEntry.certifiedSegmentLengths.find((r) => r.index === index)
      : null;
    return {
      index,
      type: seg.type,
      radius: seg.type === 'arc' ? seg.r : null,
      native,
      certified: certified ? certified.certifiedLength : null,
      certErrorPct: certified ? pct(native, certified.certifiedLength) : null,
      simpson,
      gl,
      fit,
      nativeVsSimpsonPct: pct(native, simpson),
      nativeVsGLPct: pct(native, gl),
      fitVsNativePct: pct(fit, native),
      areaNativeContrib,
      areaSimpson,
      areaGL,
      areaFit,
      areaSimpsonPct: pct(areaNativeContrib, areaSimpson),
    };
  });

  const ref = referencePiece(piece);
  const nativeP = perimeter(piece);
  const nativeA = area(piece);
  const fitP = rows.reduce((s, r) => s + r.fit, 0);
  const fitArea = Math.abs(rows.reduce((s, r) => s + r.areaFit, 0));

  // 误差最大的弧段（按解析 vs Simpson 的相对误差；直线段不参与）
  const arcRows = rows.filter((r) => r.type === 'arc');
  const worst = arcRows.slice().sort((a, b) => b.nativeVsSimpsonPct - a.nativeVsSimpsonPct)[0] || null;

  return {
    pieceId: piece.id,
    summary: {
      nativePerimeter: nativeP,
      certifiedPerimeter: manifestEntry ? manifestEntry.certifiedPerimeter : null,
      certPerimeterErrorPct: manifestEntry ? pct(nativeP, manifestEntry.certifiedPerimeter) : null,
      simpsonPerimeter: ref.length,
      simpsonPerimeterErrorPct: pct(nativeP, ref.length),
      glPerimeter: rows.reduce((s, r) => s + r.gl, 0),
      fitPerimeter: fitP,
      fitPerimeterErrorPct: pct(fitP, nativeP),
      nativeArea: nativeA,
      simpsonArea: ref.area,
      simpsonAreaErrorPct: pct(nativeA, ref.area),
      glArea: Math.abs(rows.reduce((s, r) => s + r.areaGL, 0)),
      fitArea,
      fitAreaErrorPct: pct(fitArea, nativeA),
      passPerimeter: manifestEntry
        ? pct(nativeP, manifestEntry.certifiedPerimeter) < 0.08
        : pct(nativeP, ref.length) < 0.08,
      passArea: pct(nativeA, ref.area) < 0.1,
    },
    worstSegment: worst ? worst.index : -1,
    rows,
  };
}

// 窄凹口筛查：半径小、扫角大或局部弦长很短的弧段
export function findNarrowFeatures(piece) {
  const flags = [];
  piece.segments.forEach((seg, index) => {
    if (seg.type !== 'arc') return;
    const chord = dist(seg.p0, seg.p1);
    const sweepDeg = Math.abs((seg.sweep * 180) / Math.PI);
    const narrow = sweepDeg >= 90 || chord <= Math.max(8, seg.r * 0.35);
    if (narrow) {
      flags.push({
        index,
        radius: seg.r,
        sweepDeg,
        chord,
        midpoint: pointAt(seg, 0.5),
      });
    }
  });
  return flags;
}
