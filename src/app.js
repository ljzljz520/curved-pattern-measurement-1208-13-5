// 主控制器：加载样板 -> 双 Worker 细分 -> WebGL 渲染；
// 量测/拾取走解析几何，显示拟合只作对照。

import { allPatterns, stressPiece } from './patterns.js';
import {
  perimeter, area, bounds, closureError, pickSegment, pointAt,
} from './geometry.js';
import { referencePiece } from './quadrature.js';
import { Renderer } from './renderer.js';
import { TessellationService } from './tess-service.js';
import { verifyPiece, findNarrowFeatures } from './verify.js';
import { tessellateSegmentFine } from './tessellator.js';

const COLOR_CURVE = [0.36, 0.78, 0.95];
const COLOR_HOVER = [0.95, 0.85, 0.35];
const COLOR_SELECT = [1.0, 0.55, 0.2];
const COLOR_JOINT = [0.7, 0.75, 0.85];
const COLOR_WORST = [1.0, 0.35, 0.35];

class App {
  constructor() {
    this.canvas = document.getElementById('glCanvas');
    this.renderer = new Renderer(this.canvas);
    this.service = new TessellationService();
    this.pieces = allPatterns();
    this.stress = null;
    this.current = null;
    this.manifest = null;
    this.hover = null;
    this.selected = null;
    this.worstIndex = -1;
    this.review = null;
    this.snapLine = null;
    this.lastRefreshMs = null;
    this.bindUI();
    this.bindViewTabs();
    this.loadManifest().then(() => this.loadPiece(this.pieces[0].id));
    this.startRenderLoop();
  }

  bindViewTabs() {
    const mainView = document.querySelector('main.layout');
    const acceptView = document.getElementById('acceptView');
    const tabPattern = document.getElementById('tabPattern');
    const tabAccept = document.getElementById('tabAccept');
    tabPattern.addEventListener('click', () => {
      mainView.hidden = false;
      acceptView.hidden = true;
      tabPattern.classList.add('active');
      tabAccept.classList.remove('active');
    });
    tabAccept.addEventListener('click', async () => {
      mainView.hidden = true;
      acceptView.hidden = false;
      tabAccept.classList.add('active');
      tabPattern.classList.remove('active');
      if (!this.acceptApp) {
        const { AcceptanceApp } = await import('./acceptance/acceptance-app.js');
        this.acceptApp = new AcceptanceApp();
      }
    });
  }

  async loadManifest() {
    try {
      const r = await fetch(new URL('../data/manifest.json', import.meta.url));
      if (r.ok) this.manifest = (await r.json()).pieces;
    } catch {
      this.manifest = null;
    }
  }

  manifestFor(id) {
    return this.manifest ? this.manifest.find((m) => m.id === id) : null;
  }

  bindUI() {
    const sel = document.getElementById('pieceSelect');
    const fill = (pieces) => {
      sel.innerHTML = '';
      for (const p of pieces) {
        const opt = document.createElement('option');
        opt.value = p.id;
        opt.textContent = `${p.name}（${p.segments.length} 段）`;
        sel.appendChild(opt);
      }
    };
    fill(this.pieces);
    sel.addEventListener('change', () => this.loadPiece(sel.value));
    document.getElementById('fitBtn').addEventListener('click', () => this.fitView());
    document.getElementById('stressBtn').addEventListener('click', () => this.runStress());
    document.getElementById('pairBtn').addEventListener('click', () => this.loadPairOnGrid());
    document.getElementById('rerunBtn').addEventListener('click', () => this.runReview(true));
    document.getElementById('jumpWorstBtn').addEventListener('click', () => this.jumpToSegment(this.worstIndex));

    // 平移
    let dragging = false;
    let last = null;
    this.canvas.addEventListener('mousedown', (e) => {
      dragging = true;
      last = { x: e.offsetX, y: e.offsetY };
    });
    window.addEventListener('mouseup', () => { dragging = false; last = null; });
    this.canvas.addEventListener('mousemove', (e) => {
      const dpr = this.canvas.width / this.canvas.clientWidth;
      if (dragging && last) {
        const dx = (e.offsetX - last.x) * dpr;
        const dy = (e.offsetY - last.y) * dpr;
        this.renderer.camera.cx -= dx / this.renderer.camera.scale;
        this.renderer.camera.cy -= dy / this.renderer.camera.scale;
        last = { x: e.offsetX, y: e.offsetY };
        this.snapLine = null;
      } else {
        this.updateHover(e.offsetX * dpr, e.offsetY * dpr);
      }
    });
    this.canvas.addEventListener('mouseleave', () => {
      this.hover = null;
      this.updateOverlay();
    });
    this.canvas.addEventListener('click', (e) => {
      const dpr = this.canvas.width / this.canvas.clientWidth;
      this.updateHover(e.offsetX * dpr, e.offsetY * dpr, true);
    });
    this.canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      const dpr = this.canvas.width / this.canvas.clientWidth;
      const px = e.offsetX * dpr;
      const py = e.offsetY * dpr;
      const before = this.renderer.screenToModel(px, py);
      const factor = Math.exp(-e.deltaY * 0.0012);
      this.renderer.camera.scale = Math.min(2000, Math.max(0.05, this.renderer.camera.scale * factor));
      const after = this.renderer.screenToModel(px, py);
      this.renderer.camera.cx += before.x - after.x;
      this.renderer.camera.cy += before.y - after.y;
      this.snapLine = null;
    }, { passive: false });
    window.addEventListener('resize', () => this.renderer.resize());
  }

  async loadPiece(id) {
    const piece = this.stress && this.stress.id === id
      ? this.stress
      : this.pieces.find((p) => p.id === id);
    this.current = piece;
    this.hover = null;
    this.selected = null;
    this.snapLine = null;
    document.getElementById('pieceSelect').value = piece.id;

    const t0 = performance.now();
    const job = await this.service.refresh(piece.segments);
    this.lastRefreshMs = job.elapsedMs;
    this.meshRanges = job.ranges;
    this.polyLengths = job.polyLengths;
    this.renderer.setPieceMesh(job.positions, job.ranges, COLOR_CURVE);
    this.renderer.setJoints(piece.segments.map((s) => s.p0), COLOR_JOINT);
    const readyMs = performance.now() - t0;
    this.readyMs = readyMs;
    this.fitView();
    this.updateMetrics();
    this.runReview(false);
    this.updatePerfLine(piece, readyMs, job);
  }

  async runStress() {
    const tBuild0 = performance.now();
    this.stress = stressPiece(40000);
    const buildMs = performance.now() - tBuild0;
    await this.loadPiece(this.stress.id);
    document.getElementById('hud').textContent =
      `4 万段应力刷新：构造 ${buildMs.toFixed(1)} ms · 细分+上屏 ${this.readyMs.toFixed(1)} ms`;
  }

  fitView() {
    this.renderer.fitTo(bounds(this.current), 0.82);
    this.snapLine = null;
  }

  // 半刻度对照：加载 B 片并使其上边缘落在显示栅格边线上
  async loadPairOnGrid() {
    const b = this.pieces.find((p) => p.id === 'pair-b');
    await this.loadPiece(b.id);
    const bb = bounds(b);
    const spacing = this.gridSpacing();
    const gridY = Math.round(bb.maxY / spacing) * spacing;
    this.snapLine = { x: NaN, y: gridY };
    // 镜头微移，让该栅格线恰好位于 B 片上边缘
    this.renderer.camera.cy += gridY - bb.maxY;
    this.showPairDiff();
  }

  showPairDiff() {
    const a = this.pieces.find((p) => p.id === 'pair-a');
    const b = this.pieces.find((p) => p.id === 'pair-b');
    const dP = perimeter(b) - perimeter(a);
    const dA = area(b) - area(a);
    document.getElementById('hud').textContent =
      `半刻度对照：矢高差 0.50 mm · 周长差 ${dP.toFixed(3)} mm · 面积差 ${dA.toFixed(2)} mm²（B 上缘已对齐栅格线）`;
  }

  gridSpacing() {
    const s = this.renderer.camera.scale;
    const targetPx = 90;
    const raw = targetPx / s;
    const pow = Math.pow(10, Math.floor(Math.log10(raw)));
    const candidates = [1, 2, 5, 10].map((m) => m * pow);
    return candidates.find((c) => c * s >= targetPx) || candidates[candidates.length - 1] || pow * 10;
  }

  updateMetrics() {
    const p = this.current;
    const P = perimeter(p);
    const A = area(p);
    document.getElementById('mPerim').textContent = P.toFixed(4);
    document.getElementById('mArea').textContent = A.toFixed(4);
    document.getElementById('mClosure').textContent = closureError(p).toExponential(2);
    const entry = this.manifestFor(p.id);
    if (entry) {
      const eP = Math.abs(P - entry.certifiedPerimeter) / entry.certifiedPerimeter * 100;
      document.getElementById('mCert').innerHTML =
        `${entry.certifiedPerimeter.toFixed(2)} mm · <span class="${eP < 0.08 ? 'pass' : 'fail'}">${eP.toFixed(4)}%</span>`;
    } else {
      document.getElementById('mCert').textContent = '无签单（应力件）';
    }
    const ref = referencePiece(p);
    const eA = Math.abs(A - ref.area) / ref.area * 100;
    document.getElementById('mRefArea').innerHTML =
      `${ref.area.toFixed(4)} mm² · <span class="${eA < 0.1 ? 'pass' : 'fail'}">${eA.toExponential(2)}%</span>`;
  }

  updateHover(px, py, clickToSelect = false) {
    if (!this.current) return;
    const model = this.renderer.screenToModel(px, py);
    const tolPx = 8;
    const tolMm = tolPx / this.renderer.camera.scale;
    const hit = pickSegment(this.current, model, tolMm);
    this.hover = hit;
    if (clickToSelect && hit) this.selected = hit.index;
    const info = document.getElementById('pickInfo');
    if (!hit) {
      info.textContent = '未命中曲线（解析拾取，容差 8 像素换算为毫米）。';
    } else {
      const seg = hit.seg;
      const q = pointAt(seg, hit.t);
      info.innerHTML =
        `段 #${hit.index}（${seg.type === 'arc' ? `圆弧 R=${seg.r.toFixed(3)}` : '直线'}）\n` +
        `参数 t=${hit.t.toFixed(4)} · 模型坐标 (${q.x.toFixed(3)}, ${q.y.toFixed(3)}) mm\n` +
        `点到原曲线距离 ${hit.dist.toFixed(4)} mm（与缩放级别无关）`;
    }
    this.updateOverlay();
  }

  updateOverlay() {
    const draw = (index) => {
      if (index == null || index < 0) return null;
      return tessellateSegmentFine(this.current.segments[index]);
    };
    this.renderer.clearOverlay();
    const layers = [
      [this.worstIndex, COLOR_WORST],
      [this.hover ? this.hover.index : null, COLOR_HOVER],
      [this.selected, COLOR_SELECT],
    ];
    for (const [index, color] of layers) {
      const pos = draw(index);
      if (pos) this.renderer.addOverlay(pos, color);
    }
  }

  runReview(announce) {
    const entry = this.manifestFor(this.current.id);
    this.review = verifyPiece(this.current, entry);
    this.worstIndex = this.review.worstSegment;
    const narrow = findNarrowFeatures(this.current);
    this.renderReviewTable();
    const s = this.review.summary;
    const cls = (ok) => (ok ? 'pass' : 'fail');
    document.getElementById('reviewSummary').innerHTML = `
      <div>周长（解析）= ${s.nativePerimeter.toFixed(4)} mm</div>
      <div>签单偏差：<span class="${cls(s.passPerimeter)}">${
      s.certPerimeterErrorPct == null ? '无签单' : s.certPerimeterErrorPct.toExponential(2) + ' %（限值 0.08%）'
    }</span></div>
      <div>Simpson 周长偏差：${s.simpsonPerimeterErrorPct.toExponential(2)} % · GL16 周长 ${s.glPerimeter.toFixed(4)}</div>
      <div>面积偏差：<span class="${cls(s.passArea)}">${s.simpsonAreaErrorPct.toExponential(2)} %（限值 0.1%）</span></div>
      <div>屏幕拟合周长偏差：<b>${s.fitPerimeterErrorPct.toFixed(3)} %</b> · 面积偏差 ${s.fitAreaErrorPct.toFixed(3)} %（不得下料）</div>
      <div>窄凹口特征：${narrow.length} 处 · 误差最大弧段：#${this.worstIndex}</div>`;
    if (announce) {
      document.getElementById('hud').textContent =
        `已重跑 ${this.current.segments.length} 段原始曲线（Simpson + GL16 双路线），最差弧段 #${this.worstIndex}`;
    }
    this.updateOverlay();
  }

  renderReviewTable() {
    const tbody = document.querySelector('#reviewTable tbody');
    tbody.innerHTML = '';
    const rows = this.review.rows;
    const frag = document.createDocumentFragment();
    for (const r of rows) {
      const tr = document.createElement('tr');
      if (r.index === this.worstIndex) tr.className = 'worst';
      tr.innerHTML = `
        <td>${r.index}</td>
        <td><span class="pill ${r.type}">${r.type === 'arc' ? '弧' : '直'}</span></td>
        <td>${r.native.toFixed(4)}</td>
        <td>${r.certified == null ? '—' : r.certified.toFixed(2)}</td>
        <td>${r.simpson.toFixed(5)}</td>
        <td>${r.gl.toFixed(5)}</td>
        <td>${r.fit.toFixed(4)}</td>
        <td>${r.nativeVsSimpsonPct.toExponential(1)}</td>
        <td>${r.fitVsNativePct.toFixed(3)}%</td>`;
      tr.addEventListener('click', () => this.jumpToSegment(r.index));
      frag.appendChild(tr);
    }
    tbody.appendChild(frag);
  }

  jumpToSegment(index) {
    if (index < 0 || !this.current.segments[index]) return;
    this.selected = index;
    const q = pointAt(this.current.segments[index], 0.5);
    this.renderer.camera.cx = q.x;
    this.renderer.camera.cy = q.y;
    this.renderer.camera.scale = Math.max(this.renderer.camera.scale, 12);
    this.snapLine = null;
    this.updateOverlay();
    document.querySelectorAll('#reviewTable tr').forEach((tr) => tr.classList.remove('selected'));
    const row = document.querySelector(`#reviewTable tbody tr:nth-child(${index + 1})`);
    if (row) {
      row.classList.add('selected');
      row.scrollIntoView({ block: 'nearest' });
    }
  }

  updatePerfLine(piece, readyMs, job) {
    const mode = job.parallel ? '双 Worker 并发' : '主线程回退';
    const verts = job.positions.length / 2;
    document.getElementById('perfLine').textContent =
      `${piece.segments.length} 段 · ${verts.toLocaleString()} 顶点 · ${mode} · 就绪 ${readyMs.toFixed(1)} ms（限值 550 ms）`;
  }

  startRenderLoop() {
    const frame = () => {
      this.renderer.clearGrid();
      if (this.current) {
        this.renderer.buildGrid(bounds(this.current), this.gridSpacing(), this.snapLine);
      }
      this.renderer.render();
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }
}

const boot = () => {
  window.app = new App();
};

if (document.readyState === 'loading') {
  window.addEventListener('DOMContentLoaded', boot);
} else {
  boot();
}

export { App };
