// 半刻度对照对：同尺度、凹口矢高仅差 0.5 mm；显示栅格对齐不改变量测。

import { allPatterns } from '../src/patterns.js';
import { perimeter, area, bounds } from '../src/geometry.js';
import { verifyPiece } from '../src/verify.js';

let failures = 0;
const check = (cond, msg) => {
  if (!cond) { failures++; console.error('  FAIL:', msg); }
  else console.log('  ok  :', msg);
};

const [a, b] = allPatterns().filter((p) => p.id.startsWith('pair-'));
const ba = bounds(a);
const bb = bounds(b);

console.log('== 尺度相同，仅内凹段差半刻度 ==');
check(Math.abs(ba.width - bb.width) < 1e-9, `宽度一致 ${ba.width.toFixed(3)} mm`);
check(Math.abs(ba.minY - bb.minY) < 1e-9, `底边与高度基准一致`);
check(Math.abs(b.sag - a.sag - 0.5) < 1e-9, `矢高差恰为 0.50 mm（${a.sag} → ${b.sag}）`);
check(a.segments.length === b.segments.length, '段数与拓扑一致');

const dP = perimeter(b) - perimeter(a);
const dA = area(b) - area(a);
console.log(`  周长差 ${dP.toFixed(4)} mm · 面积差 ${dA.toFixed(4)} mm²`);
check(Math.abs(dP) > 0.01, '半刻度差异在原生周长上可分辨（亚毫米级）');
check(dP !== 0 && dA !== 0, '两片量测结果不同，不会被栅格对齐掩盖');

console.log('== 两片各自仍满足精度判据 ==');
for (const p of [a, b]) {
  const s = verifyPiece(p).summary;
  check(s.simpsonPerimeterErrorPct < 0.08 && s.simpsonAreaErrorPct < 0.1,
    `${p.id} 周长/面积精度通过`);
}

console.log('== 显示拟合与原生量测分别成立 ==');
const sa = verifyPiece(a).summary;
const sb = verifyPiece(b).summary;
check(sa.fitPerimeterErrorPct > 0 && sb.fitPerimeterErrorPct > 0,
  '屏幕/多边形拟合存在正偏差，仅作对照、不作下料依据');
check(sa.nativePerimeter === perimeter(a), '下料清单长度取自原生解析几何');

console.log(failures === 0 ? '\n对照对测试通过。' : `\n${failures} 项失败。`);
process.exit(failures === 0 ? 0 : 1);
