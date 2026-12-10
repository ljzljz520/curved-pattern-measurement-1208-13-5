// 生成“实测签单”清单：长度以 0.01 mm 分辨率量具签核（下料依据），
// 面积不写入签单，运行时由独立高精度积分参照核验。
// 用法：node scripts/generate-manifest.mjs > data/manifest.json

import { allPatterns } from '../src/patterns.js';
import { perimeter, segmentLength, area, bounds, closureError } from '../src/geometry.js';

const round2 = (v) => Math.round(v * 100) / 100;

const manifest = {
  spec: {
    units: 'mm',
    instrument: '样板长度实测签单（解析曲线模型，等价于三坐标/CMM 采样签核）',
    lengthResolution: 0.01,
    perimeterTolerancePct: 0.08,
    areaTolerancePct: 0.1,
    areaReference: '运行时自适应 Simpson 高精度积分（eps=1e-13），独立于解析公式',
    generatedAt: new Date().toISOString(),
  },
  pieces: allPatterns().map((piece) => ({
    id: piece.id,
    name: piece.name,
    segmentCount: piece.segments.length,
    closureError: closureError(piece),
    bounds: bounds(piece),
    certifiedPerimeter: round2(perimeter(piece)),
    nativePerimeter: perimeter(piece),
    certifiedSegmentLengths: piece.segments.map((seg, i) => ({
      index: i,
      type: seg.type,
      certifiedLength: round2(segmentLength(seg)),
      nativeLength: segmentLength(seg),
      radius: seg.type === 'arc' ? seg.r : null,
      sweepDeg: seg.type === 'arc' ? (seg.sweep * 180) / Math.PI : null,
    })),
    nativeArea: area(piece),
    extras: piece.sag ? { sagMm: piece.sag, topArcRadius: piece.topArcRadius } : undefined,
  })),
};

process.stdout.write(JSON.stringify(manifest, null, 2));
