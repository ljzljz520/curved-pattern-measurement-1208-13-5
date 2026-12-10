// 精度核验：周长对签单 < 0.08%，面积对高精度积分 < 0.1%；
// 另核解析 vs Simpson vs GL16 的机器级一致性与闭合误差。

import { readFileSync } from 'node:fs';
import { allPatterns } from '../src/patterns.js';
import { perimeter, area, closureError } from '../src/geometry.js';
import { referencePiece } from '../src/quadrature.js';
import { verifyPiece } from '../src/verify.js';

const manifest = JSON.parse(readFileSync(new URL('../data/manifest.json', import.meta.url)));
const entries = new Map(manifest.pieces.map((p) => [p.id, p]));

let failures = 0;
const check = (cond, msg) => {
  if (!cond) {
    failures += 1;
    console.error('  FAIL:', msg);
  } else {
    console.log('  ok  :', msg);
  }
};

console.log('== 闭合与几何一致性 ==');
for (const p of allPatterns()) {
  check(closureError(p) < 1e-9, `${p.id} 闭合误差 ${closureError(p).toExponential(2)} mm`);
}

console.log('== 10 样板 + 对照对：签单/积分精度 ==');
for (const p of allPatterns()) {
  const entry = entries.get(p.id);
  const review = verifyPiece(p, entry);
  const s = review.summary;
  check(s.certPerimeterErrorPct < 0.08,
    `${p.id} 周长对签单偏差 ${s.certPerimeterErrorPct.toExponential(2)}% < 0.08%`);
  check(s.simpsonAreaErrorPct < 0.1,
    `${p.id} 面积对 Simpson 参照偏差 ${s.simpsonAreaErrorPct.toExponential(2)}% < 0.1%`);
  check(s.simpsonPerimeterErrorPct < 1e-10,
    `${p.id} 解析周长 vs Simpson ${s.simpsonPerimeterErrorPct.toExponential(2)}%`);
  check(Math.abs(s.nativePerimeter - s.glPerimeter) / s.nativePerimeter < 1e-10,
    `${p.id} 解析周长 vs GL16 机器级一致`);
  check(s.passPerimeter && s.passArea, `${p.id} 综合判据通过`);
}

console.log('== 逐段复核：每段误差与最差弧段定位 ==');
for (const p of allPatterns()) {
  const review = verifyPiece(p, entries.get(p.id));
  const maxErr = Math.max(...review.rows.filter((r) => r.type === 'arc').map((r) => r.nativeVsSimpsonPct));
  const worstRow = review.rows[review.worstSegment];
  check(worstRow && worstRow.nativeVsSimpsonPct === maxErr,
    `${p.id} 最差弧段 #${review.worstSegment} 定位正确（${maxErr.toExponential(1)}%）`);
}

console.log('== 屏幕拟合值偏差为正且不可下料 ==');
for (const p of allPatterns().slice(0, 10)) {
  const s = verifyPiece(p, entries.get(p.id)).summary;
  check(s.fitPerimeterErrorPct >= 0,
    `${p.id} 多边形拟合周长不大于解析周长，偏差 ${s.fitPerimeterErrorPct.toFixed(4)}%`);
}

console.log(failures === 0 ? '\n全部精度测试通过。' : `\n${failures} 项失败。`);
process.exit(failures === 0 ? 0 : 1);
