// 实体模板验收页控制器：扫描边点与原设计弧叠合显示，超容差点圈注，
// 生成返修单并支持一键跳到偏差最大的原设计弧线。

import { templateRegistry } from './template-registry.js';
import { buildScanLibrary } from './scan-library.js';
import { AcceptanceService } from './acceptance-service.js';
import { Renderer } from '../renderer.js';
import { tessellateSegmentFine } from '../tessellator.js';
import { pointAt, bounds } from '../geometry.js';
import { ACCEPT_PASS, ACCEPT_REWORK, ACCEPT_REMEASURE } from './rework-order.js';

const COLOR_DESIGN = [0.36, 0.78, 0.95];
const COLOR_SCAN_OK = [0.24, 0.86, 0.59];
const COLOR_SCAN_OVER = [1.0, 0.36, 0.36];
const COLOR_DEV = [0.95, 0.75, 0.3];
const COLOR_JUMP = [1.0, 0.55, 0.2];

const STATUS_TEXT = {
  [ACCEPT_PASS]: '验收通过',
  [ACCEPT_REWORK]: '可返工',
  [ACCEPT_REMEASURE]: '待复测',
};

export class AcceptanceApp {
  constructor() {
    this.registry = templateRegistry();
    this.scans = buildScanLibrary(this.registry);
    this.service = new AcceptanceService();
    this.canvas = document.getElementById('acCanvas');
    this.renderer = new Renderer(this.canvas);
    this.current = null; // { template, scan, result }
    this.jumpSeg = -1;
    this.signLog = [];
    this.fillSelects();
    this.bindCamera();
    this.startLoop();
  }

  fillSelects() {
    const tSel = document.getElementById('acTemplateSelect');
    for (const t of this.registry) {
      const opt = document.createElement('option');
      opt.value = t.id;
      opt.textContent = `${t.id} ${t.name}${t.orientationUndetermined ? '（方向未定）' : ''}${t.mirrorInvariant ? '（镜像不变）' : ''}`;
      tSel.appendChild(opt);
    }
    const sSel = document.getElementById('acScanSelect');
    const fillScans = (templateId) => {
      sSel.innerHTML = '';
      for (const sc of this.scans.filter((s) => s.templateId === templateId)) {
        const opt = document.createElement('option');
        opt.value = sc.id;
        opt.textContent = sc.name;
        sSel.appendChild(opt);
      }
    };
    tSel.addEventListener('change', () => fillScans(tSel.value));
    fillScans(this.registry[0].id);
    tSel.value = this.registry[0].id;
    sSel.addEventListener('change', () => { /* 由运行按钮触发核算 */ });
    document.getElementById('acRunBtn').addEventListener('click', () => this.runAcceptance());
    document.getElementById('acFitBtn').addEventListener('click', () => this.fitView());
    document.getElementById('acJumpWorstBtn').addEventListener('click', () => this.jumpToWorst());
    document.getElementById('acSignReworkBtn').addEventListener('click', () => this.signOut(ACCEPT_REWORK));
    document.getElementById('acSignRemeasureBtn').addEventListener('click', () => this.signOut(ACCEPT_REMEASURE));
    for (const id of ['layerDesign', 'layerScanOk', 'layerScanOver', 'layerDev']) {
      document.getElementById(id).addEventListener('change', () => this.drawLayers());
    }
  }

  bindCamera() {
    const canvas = this.canvas;
    let dragging = false;
    let last = null;
    canvas.addEventListener('mousedown', (e) => {
      dragging = true;
      last = { x: e.offsetX, y: e.offsetY };
    });
    window.addEventListener('mouseup', () => { dragging = false; last = null; });
    canvas.addEventListener('mousemove', (e) => {
      if (!dragging || !last) return;
      const dpr = canvas.width / canvas.clientWidth;
      const dx = (e.offsetX - last.x) * dpr;
      const dy = (e.offsetY - last.y) * dpr;
      this.renderer.camera.cx -= dx / this.renderer.camera.scale;
      this.renderer.camera.cy -= dy / this.renderer.camera.scale;
      last = { x: e.offsetX, y: e.offsetY };
    });
    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      const dpr = canvas.width / canvas.clientWidth;
      const px = e.offsetX * dpr;
      const py = e.offsetY * dpr;
      const before = this.renderer.screenToModel(px, py);
      const factor = Math.exp(-e.deltaY * 0.0012);
      this.renderer.camera.scale = Math.min(2000, Math.max(0.05, this.renderer.camera.scale * factor));
      const after = this.renderer.screenToModel(px, py);
      this.renderer.camera.cx += before.x - after.x;
      this.renderer.camera.cy += before.y - after.y;
    }, { passive: false });
    window.addEventListener('resize', () => this.renderer.resize());
  }

  async runAcceptance() {
    const tId = document.getElementById('acTemplateSelect').value;
    const sId = document.getElementById('acScanSelect').value;
    const template = this.registry.find((t) => t.id === tId);
    const scan = this.scans.find((s) => s.id === sId);
    if (!template || !scan) return;
    const result = await this.service.accept(template, scan);
    this.current = { template, scan, result };
    this.jumpSeg = result.order.jumpSegmentIndex;
    this.fitView();
    this.renderMatchInfo();
    this.renderOrder();
    this.drawLayers();
    document.getElementById('acHud').textContent =
      `${scan.name} · ${scan.positions.length / 2} 边点 · 核算 ${result.wearMs.toFixed(1)} ms` +
      (result.parallel ? '（四核并行）' : '（主线程）');
  }

  fitView() {
    if (!this.current) return;
    this.renderer.fitTo(bounds(this.current.template), 0.85);
  }

  renderMatchInfo() {
    const { match, order } = this.current.result;
    const el = document.getElementById('acMatchInfo');
    const orient = match.orientationResolved
      ? (match.mirrored ? '镜像放置（已原生定位）' : '正向放置')
      : '方向不可判定（镜像等价）';
    el.innerHTML =
      `状态：<b class="${order.status === ACCEPT_PASS ? 'pass' : 'fail'}">${STATUS_TEXT[order.status]}</b>\n` +
      `放置方向：${orient}\n` +
      `平移：(${match.translation.x.toFixed(3)}, ${match.translation.y.toFixed(3)}) mm\n` +
      `匹配 RMS：${match.rmsMm.toFixed(4)} mm · 置信差 ${match.confidenceGapMm === Infinity ? '∞' : match.confidenceGapMm.toFixed(3)} mm\n` +
      (match.radiusChecks.length
        ? '实测半径：\n' + match.radiusChecks.map((r) =>
            `  弧#${r.arcIndex} 设计 ${r.designRadius.toFixed(2)} / 实测 ${r.measuredRadius?.toFixed(2)}（Δ ${r.deltaMm?.toFixed(3)}）`).join('\n')
        : '');
  }

  renderOrder() {
    const { order, wear } = this.current.result;
    const tbody = document.querySelector('#acOrderTable tbody');
    tbody.innerHTML = '';
    const frag = document.createDocumentFragment();
    for (const it of order.items) {
      const tr = document.createElement('tr');
      if (it.segIndex === order.jumpSegmentIndex) tr.className = 'worst';
      tr.innerHTML = `
        <td>${it.itemId}</td>
        <td>${it.segIndex}</td>
        <td><span class="pill ${it.segType}">${it.segType === 'arc' ? '弧' : '直'}</span></td>
        <td>${it.radius == null ? '—' : it.radius.toFixed(2)}</td>
        <td>${it.maxWearDepthMm.toFixed(4)}</td>
        <td>${it.overToleranceByMm.toFixed(4)}</td>
        <td>${it.overTolerancePoints}</td>
        <td>${it.tRange[0].toFixed(2)}–${it.tRange[1].toFixed(2)}</td>`;
      tr.addEventListener('click', () => this.jumpToSegment(it.segIndex));
      frag.appendChild(tr);
    }
    tbody.appendChild(frag);

    const s = order;
    const cls = (ok) => (ok ? 'pass' : 'fail');
    document.getElementById('acSummary').innerHTML = `
      <div>返修单：${s.orderId}</div>
      <div>判定：<b class="${cls(s.status === ACCEPT_PASS)}">${STATUS_TEXT[s.status]}</b></div>
      <div>容差 ${s.toleranceMm.toFixed(2)} mm · 最大磨损深度 <b>${s.maxWearDepthMm.toFixed(4)}</b> mm</div>
      <div>超容差点 ${s.overToleranceCount} / ${s.pointCount} · 对齐 RMS ${s.rmsMm.toFixed(4)} mm</div>
      <div>方向置信：${s.orientationResolved ? '已定位' : '不可判定'}${s.mirrored ? ' · 镜像' : ''}</div>`;
    // 预留 wear 引用便于扩展
    void wear;
  }

  // 圈注：超差点 + 偏差连线 + 设计弧高亮
  drawLayers() {
    const r = this.renderer;
    r.clearOverlay();
    if (!this.current) return;
    const { template, result } = this.current;
    const { designPoints, wear, order } = result;
    const showDesign = document.getElementById('layerDesign').checked;
    const showOk = document.getElementById('layerScanOk').checked;
    const showOver = document.getElementById('layerScanOver').checked;
    const showDev = document.getElementById('layerDev').checked;

    if (showDesign) {
      for (const seg of template.segments) {
        r.addOverlay(tessellateSegmentFine(seg), COLOR_DESIGN);
      }
    }

    const okPts = [];
    const overPts = [];
    const devLines = [];
    const n = wear.pointCount;
    for (let i = 0; i < n; i++) {
      const x = designPoints[i * 2];
      const y = designPoints[i * 2 + 1];
      if (wear.overToleranceFlags[i]) {
        if (showOver) overPts.push(x, y);
        if (showDev) {
          const seg = template.segments[wear.perPointSegment[i]];
          const foot = pointAt(seg, wear.perPointT[i]);
          devLines.push(x, y, foot.x, foot.y);
        }
      } else if (showOk) {
        okPts.push(x, y);
      }
    }
    if (okPts.length) r.addOverlay(new Float32Array(okPts), COLOR_SCAN_OK, 'points');
    if (overPts.length) {
      r.addOverlay(new Float32Array(overPts), COLOR_SCAN_OVER, 'points');
      r.addOverlay(this.circleMarkers(overPts, 0.6), COLOR_SCAN_OVER);
    }
    if (devLines.length) r.addOverlay(new Float32Array(devLines), COLOR_DEV);

    // 跳转目标弧高亮
    if (this.jumpSeg >= 0 && template.segments[this.jumpSeg]) {
      r.addOverlay(tessellateSegmentFine(template.segments[this.jumpSeg]), COLOR_JUMP);
    }
    void order;
  }

  // 给每个超差点画一个小圈（24 边形）
  circleMarkers(flat, radius) {
    const out = [];
    const STEPS = 24;
    for (let i = 0; i < flat.length; i += 2) {
      const x = flat[i], y = flat[i + 1];
      for (let k = 0; k <= STEPS; k++) {
        const a = (k / STEPS) * Math.PI * 2;
        out.push(x + radius * Math.cos(a), y + radius * Math.sin(a));
      }
    }
    return new Float32Array(out);
  }

  jumpToSegment(segIndex) {
    if (!this.current || segIndex < 0) return;
    this.jumpSeg = segIndex;
    const q = pointAt(this.current.template.segments[segIndex], 0.5);
    this.renderer.camera.cx = q.x;
    this.renderer.camera.cy = q.y;
    this.renderer.camera.scale = Math.max(this.renderer.camera.scale, 14);
    this.drawLayers();
    document.querySelectorAll('#acOrderTable tr').forEach((tr) => tr.classList.remove('selected'));
    const rows = document.querySelectorAll('#acOrderTable tbody tr');
    for (const tr of rows) {
      if (tr.children[1] && tr.children[1].textContent === String(segIndex)) {
        tr.classList.add('selected');
        tr.scrollIntoView({ block: 'nearest' });
      }
    }
  }

  jumpToWorst() {
    if (!this.current) return;
    const idx = this.current.result.order.jumpSegmentIndex;
    if (idx >= 0) this.jumpToSegment(idx);
  }

  signOut(kind) {
    if (!this.current) return;
    const { order } = this.current.result;
    const allowed = kind === ACCEPT_REWORK
      ? order.status === ACCEPT_REWORK
      : order.status === ACCEPT_REMEASURE;
    const stamp = new Date().toLocaleTimeString();
    const line = allowed
      ? `[${stamp}] ${order.orderId} 签出 ${STATUS_TEXT[kind]}（${order.items.length} 条返修弧）`
      : `[${stamp}] ${order.orderId} 拒签：当前判定为「${STATUS_TEXT[order.status]}」，不能签 ${STATUS_TEXT[kind]}`;
    this.signLog.push(line);
    const log = document.getElementById('acSignLog');
    const div = document.createElement('div');
    div.className = allowed ? 'sign-ok' : 'sign-bad';
    div.textContent = line;
    log.appendChild(div);
  }

  startLoop() {
    const frame = () => {
      this.renderer.clearGrid();
      if (this.current) {
        this.renderer.buildGrid(bounds(this.current.template), this.gridSpacing());
      }
      this.renderer.render();
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }

  gridSpacing() {
    const s = this.renderer.camera.scale;
    const targetPx = 90;
    const raw = targetPx / s;
    const pow = Math.pow(10, Math.floor(Math.log10(raw)));
    const candidates = [1, 2, 5, 10].map((m) => m * pow);
    return candidates.find((c) => c * s >= targetPx) || candidates[candidates.length - 1] || pow * 10;
  }
}
