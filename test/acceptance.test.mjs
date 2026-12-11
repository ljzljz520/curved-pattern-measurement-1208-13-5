// 实体模板验收：32 块登记模板 + 46 份扫描的端到端判定。
// 覆盖：纯平移重扫不误判、原生 vs 硬查/折线三路线磨损深度一致（≤0.03 mm）、
// 方向未定板的镜像判别与实测半径、镜像不变板签待复测、返修单跳转到偏差最大原设计弧。

import { templateRegistry } from '../src/acceptance/template-registry.js';
import { buildScanLibrary } from '../src/acceptance/scan-library.js';
import { matchScanToTemplate, bboxCoarseMatch, fitCircle } from '../src/acceptance/native-match.js';
import {
  wearByNativeGrid,
  wearByBruteForce,
  wearByPolylineReference,
  transformScanToDesign,
} from '../src/acceptance/native-distance.js';
import { buildReworkOrder, ACCEPT_PASS, ACCEPT_REWORK, ACCEPT_REMEASURE } from '../src/acceptance/rework-order.js';
import { closureError } from '../src/geometry.js';

let failures = 0;
const check = (cond, msg) => {
  if (!cond) { failures++; console.error('  FAIL:', msg); }
  else console.log('  ok  :', msg);
};

const registry = templateRegistry();
const scans = buildScanLibrary(registry);
const byId = new Map(registry.map((t) => [t.id, t]));
const scanById = new Map(scans.map((s) => [s.id, s]));

console.log('== 登记库：32 块模板且全部闭合 ==');
check(registry.length === 32, `登记模板 32 块（实测 ${registry.length}）`);
check(registry.every((t) => closureError(t) < 1e-9), '32 块模板轮廓全部闭合（误差 < 1e-9 mm）');
check(registry.every((t) => t.toleranceMm > 0), '每块模板带验收容差');

console.log('== 纯平移重扫绝不能误判磨损 ==');
const shiftScans = scans.filter((s) => s.id.endsWith('-shift'));
check(shiftScans.length >= 5, `含 ${shiftScans.length} 份仅整体平移的重扫数据`);
for (const sc of shiftScans) {
  const tpl = byId.get(sc.templateId);
  const m = matchScanToTemplate(tpl, sc);
  check(m.mirrored === false, `${sc.id} 未被误判为镜像`);
  const dp = transformScanToDesign(sc.positions, m);
  const wear = wearByNativeGrid(tpl, dp, tpl.toleranceMm);
  const order = buildReworkOrder(tpl, sc, m, wear);
  check(wear.overToleranceCount === 0, `${sc.id} 平移对齐后零超容差点（最大残差 ${wear.maxWearDepthMm.toFixed(4)} mm）`);
  check(order.status === ACCEPT_PASS, `${sc.id} 判定通过而非返修`);
  check(wear.rmsMm < tpl.toleranceMm, `${sc.id} 对齐 RMS ${wear.rmsMm.toFixed(4)} < 容差 ${tpl.toleranceMm}`);
}

console.log('== 三路线磨损深度：原生 vs 逐弧硬查 vs 稠密折线（限值 0.03 mm）==');
for (const sc of scans) {
  const tpl = byId.get(sc.templateId);
  const m = matchScanToTemplate(tpl, sc);
  const dp = transformScanToDesign(sc.positions, m);
  const native = wearByNativeGrid(tpl, dp, tpl.toleranceMm);
  const brute = wearByBruteForce(tpl, dp, tpl.toleranceMm);
  const poly = wearByPolylineReference(tpl, dp, tpl.toleranceMm);
  const dB = Math.abs(native.maxWearDepthMm - brute.maxWearDepthMm);
  const dP = Math.abs(native.maxWearDepthMm - poly.maxWearDepthMm);
  check(dB <= 1e-9, `${sc.id} 原生与硬查最大磨损深度一致（Δ=${dB.toExponential(1)} mm）`);
  check(dP <= 0.03, `${sc.id} 原生与折线参照 Δ=${dP.toExponential(2)} mm ≤ 0.03 mm`);
  check(native.worstPointIndex === brute.worstPointIndex, `${sc.id} 最差边点定位两路线一致`);
}

console.log('== 真实磨损被检出且返修单可跳到偏差最大原设计弧 ==');
const wornScans = scans.filter((s) => !s.groundTruth.clean && !s.id.startsWith('s-t32'));
for (const sc of wornScans) {
  const tpl = byId.get(sc.templateId);
  const m = matchScanToTemplate(tpl, sc);
  const dp = transformScanToDesign(sc.positions, m);
  const wear = wearByNativeGrid(tpl, dp, tpl.toleranceMm);
  const order = buildReworkOrder(tpl, sc, m, wear);
  const truth = sc.groundTruth.wears[0];
  check(order.status === ACCEPT_REWORK, `${sc.id} 签出可返工（rework）`);
  check(order.items.length >= 1, `${sc.id} 返修单含 ${order.items.length} 条超差弧段`);
  check(order.jumpSegmentIndex === truth.arcIndex,
    `${sc.id} 返修单跳转弧 #${order.jumpSegmentIndex} 与真实磨损弧 #${truth.arcIndex} 一致`);
  const item = order.items.find((it) => it.segIndex === truth.arcIndex);
  check(!!item && Math.abs(item.maxWearDepthMm - truth.depthMm) <= 0.05,
    `${sc.id} 返修深度 ${item?.maxWearDepthMm.toFixed(3)} 贴近真值 ${truth.depthMm}（±0.05）`);
  check(!!item && item.tRange[0] >= 0 && item.tRange[1] <= 1 && item.tRange[1] > item.tRange[0],
    `${sc.id} 返修条目带有效磨耗参数区间`);
}

console.log('== 方向未定板 t31：外接框粗配歧义，原生匹配拆穿镜像 ==');
const t31 = byId.get('t31');
const coarse = bboxCoarseMatch(t31);
check(coarse.ambiguousKeys.length >= 1,
  `外接框粗配存在歧义组：${JSON.stringify(coarse.ambiguousKeys)}（两个对称弧配成同一个）`);
check(t31.notchRadii[0] !== t31.notchRadii[1],
  `两凹口实测设计半径不同（${t31.notchRadii.map((r) => r.toFixed(1)).join(' / ')}），真实凹口不互换`);
for (const id of ['s-t31-mirror', 's-t31-mirror-wear']) {
  const sc = scanById.get(id);
  const m = matchScanToTemplate(t31, sc);
  check(m.mirrored === true && m.orientationResolved === true,
    `${id} 原生匹配正确识别镜像方向（置信差 ${m.confidenceGapMm.toFixed(3)} mm）`);
  check(m.candidates.length === 2 && m.candidates[0].rmsMm < m.candidates[1].rmsMm,
    `${id} 两方向候选残差可分（${m.candidates.map((c) => c.rmsMm.toFixed(3)).join(' vs ')}）`);
  // 实测半径与设计半径吻合（镜像不改变半径），磨损弧半径漂移可被捕捉
  for (const rc of m.radiusChecks) {
    check(rc.measuredRadius != null && Math.abs(rc.deltaMm) < (id.includes('wear') ? 2 : 0.3),
      `${id} 弧#${rc.arcIndex} 实测半径 ${rc.measuredRadius?.toFixed(2)} 对设计 ${rc.designRadius.toFixed(2)}（Δ=${rc.deltaMm?.toFixed(3)}）`);
  }
}
const t31WearOrder = buildReworkOrder(t31, scanById.get('s-t31-mirror-wear'),
  matchScanToTemplate(t31, scanById.get('s-t31-mirror-wear')),
  wearByNativeGrid(t31,
    transformScanToDesign(scanById.get('s-t31-mirror-wear').positions,
      matchScanToTemplate(t31, scanById.get('s-t31-mirror-wear'))), t31.toleranceMm));
check(t31WearOrder.status === ACCEPT_REWORK && t31WearOrder.jumpSegmentIndex === 6,
  't31 镜像磨损扫描仍正确签返修并跳到左凹口弧 #6');

console.log('== 镜像不变板 t32：方向不可判定 → 待复测，不开返修 ==');
const t32 = byId.get('t32');
check(t32.mirrorInvariant === true, 't32 标记为镜像不变对称板');
const t32Scan = scanById.get('s-t32-mirror');
const m32 = matchScanToTemplate(t32, t32Scan);
check(m32.orientationResolved === false, 't32 扫描方向判定为不可解析');
const wear32 = wearByNativeGrid(t32, transformScanToDesign(t32Scan.positions, m32), t32.toleranceMm);
const order32 = buildReworkOrder(t32, t32Scan, m32, wear32);
check(order32.status === ACCEPT_REMEASURE, `t32 带超差点仍签待复测（remeasure），而非返修`);
check(wear32.overToleranceCount > 0, 't32 确有超差点（证明待复测不是因为没磨损）');

console.log('== Kasa 实测半径：镜像与真磨损不混淆 ==');
{
  const clean = scanById.get('s-t31-mirror');
  const mc = matchScanToTemplate(t31, clean);
  for (const rc of mc.radiusChecks) {
    check(Math.abs(rc.deltaMm) < 0.3, `干净镜像扫描弧#${rc.arcIndex} 半径无漂移（Δ=${rc.deltaMm.toFixed(3)}）`);
  }
  const fit = fitCircle([{ x: 1, y: 0 }, { x: 0, y: 1 }, { x: -1, y: 0 }, { x: 0, y: -1 }]);
  check(Math.abs(fit.r - 1) < 1e-9 && Math.abs(fit.cx) < 1e-9 && Math.abs(fit.cy) < 1e-9,
    `Kasa 圆拟合单位圆正确（R=${fit.r.toFixed(6)}）`);
}

console.log('== 干净首扫全部通过 ==');
const firstScans = scans.filter((s) => /^s-t\d+$/.test(s.id));
check(firstScans.length === 32, `32 块模板各有一份首扫（实测 ${firstScans.length}）`);
check(firstScans.every((sc) => {
  const tpl = byId.get(sc.templateId);
  const m = matchScanToTemplate(tpl, sc);
  const w = wearByNativeGrid(tpl, transformScanToDesign(sc.positions, m), tpl.toleranceMm);
  return buildReworkOrder(tpl, sc, m, w).status === ACCEPT_PASS;
}), '32 份首扫全部判定通过');

console.log(failures === 0 ? '\n实体验收测试全部通过。' : `\n${failures} 项失败。`);
process.exit(failures === 0 ? 0 : 1);
