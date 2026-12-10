// 浏览器 Worker：接收一段段索引区间，回传细分后的可转移顶点缓冲。
import { tessellateBatch } from './tessellator.js';

self.onmessage = (e) => {
  const { id, segments, startIndex, endIndex } = e.data;
  const result = tessellateBatch(segments, startIndex, endIndex);
  self.postMessage({ id, ...result }, [result.positions.buffer]);
};
