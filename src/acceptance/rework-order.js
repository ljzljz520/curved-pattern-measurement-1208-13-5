// 返修单：把超容差点按原设计弧段聚成返修条目，并按匹配方向置信度签出。
// 可返工（rework）：方向已定、超差弧段明确；
// 待复测（remeasure）：方向不可判定（镜像不变板等），先复测再判，不开返修条目。
// 每条返修单可直接跳到偏差最大的那条原设计弧线。

export const ACCEPT_PASS = 'pass';
export const ACCEPT_REWORK = 'rework';
export const ACCEPT_REMEASURE = 'remeasure';

export function buildReworkOrder(template, scan, match, wear, { now = new Date() } = {}) {
  const tol = template.toleranceMm;
  const items = [];
  const overSegs = [...wear.segmentMax.entries()]
    .filter(([, d]) => d > tol)
    .sort((a, b) => b[1] - a[1]);

  for (const [segIndex, maxDepth] of overSegs) {
    const seg = template.segments[segIndex];
    const worstPoint = wear.segmentWorstPoint.get(segIndex);
    // 该弧上的超差点参数范围（用于圈出磨耗段）
    let tMin = 1, tMax = 0;
    let overOnSeg = 0;
    for (let i = 0; i < wear.pointCount; i++) {
      if (wear.perPointSegment[i] !== segIndex) continue;
      if (wear.overToleranceFlags[i]) {
        overOnSeg++;
        const t = pointParameter(wear, i);
        if (t < tMin) tMin = t;
        if (t > tMax) tMax = t;
      }
    }
    items.push({
      itemId: `RW-${scan.id}-${String(segIndex).padStart(2, '0')}`,
      segIndex,
      segType: seg.type,
      radius: seg.type === 'arc' ? seg.r : null,
      maxWearDepthMm: maxDepth,
      overToleranceByMm: maxDepth - tol,
      overTolerancePoints: overOnSeg,
      tRange: [Number.isFinite(tMin) ? tMin : 0, Number.isFinite(tMax) ? 1 : 1],
      worstPointIndex: worstPoint,
    });
  }

  const hasOver = wear.overToleranceCount > 0;
  let status;
  if (!hasOver) {
    status = ACCEPT_PASS;
  } else if (!match.orientationResolved) {
    status = ACCEPT_REMEASURE;
  } else {
    status = ACCEPT_REWORK;
  }

  const worstItem = items[0] || null;
  return {
    orderId: `RO-${scan.id}-${now.getTime().toString(36)}`,
    templateId: template.id,
    templateName: template.name,
    scanId: scan.id,
    scanName: scan.name,
    createdAt: now.toISOString(),
    toleranceMm: tol,
    status,
    orientationResolved: match.orientationResolved,
    mirrored: match.mirrored,
    confidenceGapMm: match.confidenceGapMm,
    maxWearDepthMm: wear.maxWearDepthMm,
    rmsMm: wear.rmsMm,
    overToleranceCount: wear.overToleranceCount,
    pointCount: wear.pointCount,
    items,
    // 顺着返修单直接跳到偏差最大的原设计弧线
    jumpSegmentIndex: worstItem ? worstItem.segIndex : -1,
    jumpPointIndex: worstItem ? worstItem.worstPointIndex : -1,
  };
}

// 由最近点结果反推参数 t（弧：角度；直线：投影比例）
function pointParameter(wear, pointIndex) {
  return wear.perPointT ? wear.perPointT[pointIndex] : 0;
}
