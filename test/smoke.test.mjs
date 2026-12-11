// 无头冒烟测试：桩掉 WebGL/Worker/DOM，驱动 app.js 的完整控制流，
// 验证加载、4 万段刷新、复核与半刻度对照在无浏览器环境下也能跑通。

globalThis.performance = globalThis.performance || { now: () => Number(process.hrtime.bigint() / 1000n) / 1e6 };

const elements = {};
function makeEl(tag) {
  const listeners = {};
  return {
    tag,
    innerHTML: '',
    textContent: '',
    value: '',
    checked: false,
    hidden: false,
    width: 1280,
    height: 800,
    clientWidth: 1280,
    clientHeight: 800,
    style: {},
    options: [],
    children: [],
    appendChild(child) { this.children.push(child); },
    addEventListener(k, fn) { (listeners[k] ||= []).push(fn); },
    removeEventListener() {},
    dispatch(k, ev) { (listeners[k] || []).forEach((fn) => fn(ev)); },
    querySelectorAll: () => [],
    scrollIntoView() {},
    classList: { add() {}, remove() {} },
  };
}
const ids = [
  'glCanvas', 'pieceSelect', 'fitBtn', 'stressBtn', 'pairBtn', 'rerunBtn',
  'jumpWorstBtn', 'perfLine', 'mPerim', 'mArea', 'mClosure', 'mCert',
  'mRefArea', 'fitWarn', 'pickInfo', 'hud', 'reviewSummary', 'reviewTable',
  'tabPattern', 'tabAccept', 'acceptView',
  'acTemplateSelect', 'acScanSelect', 'acRunBtn', 'acFitBtn', 'acCanvas',
  'acMatchInfo', 'acHud', 'acJumpWorstBtn', 'acSignReworkBtn', 'acSignRemeasureBtn',
  'acSummary', 'acOrderTable', 'acSignLog',
  'layerDesign', 'layerScanOk', 'layerScanOver', 'layerDev',
];
for (const id of ids) elements[id] = makeEl(id);
elements['reviewTable'].querySelector = () => makeEl('tbody');
const tbody = makeEl('tbody');
elements['reviewTable'].querySelector = () => tbody;
// 验收页复选框默认勾选
for (const id of ['layerDesign', 'layerScanOk', 'layerScanOver', 'layerDev']) {
  elements[id].checked = true;
}
// 验收页表格体
const acTbody = makeEl('ac-tbody');
elements['acOrderTable'].querySelector = () => acTbody;

const glStub = {
  VERTEX_SHADER: 1, FRAGMENT_SHADER: 2, COMPILE_STATUS: 3, LINK_STATUS: 4,
  ARRAY_BUFFER: 5, STATIC_DRAW: 6, DYNAMIC_DRAW: 7, COLOR_BUFFER_BIT: 8,
  FLOAT: 9, LINE_STRIP: 10, LINES: 11, POINTS: 12,
  createShader: () => ({}), shaderSource() {}, compileShader() {},
  getShaderParameter: () => true, getShaderInfoLog: () => '',
  createProgram: () => ({}), attachShader() {}, linkProgram() {},
  getProgramParameter: () => true, getProgramInfoLog: () => '',
  useProgram() {}, getAttribLocation: () => 0, getUniformLocation: () => ({}),
  viewport() {}, createBuffer: () => ({}), bindBuffer() {}, bufferData() {},
  enableVertexAttribArray() {}, vertexAttribPointer() {}, drawArrays() {},
  clearColor() {}, clear() {}, lineWidth() {}, deleteBuffer() {},
};
elements.glCanvas.getContext = () => glStub;
elements.acCanvas.getContext = () => glStub;

globalThis.document = {
  getElementById: (id) => elements[id],
  querySelector: (sel) => (sel.endsWith('tbody') ? tbody : makeEl('div')),
  querySelectorAll: () => [],
  createElement: () => makeEl('option'),
  createDocumentFragment: () => makeEl('frag'),
  addEventListener() {},
};
globalThis.window = {
  addEventListener() {},
  devicePixelRatio: 1,
};
globalThis.Worker = undefined; // 强制主线程回退路径
globalThis.requestAnimationFrame = () => {};
globalThis.fetch = async () => ({
  ok: true,
  json: async () => JSON.parse(await import('node:fs').then((fs) =>
    fs.readFileSync(new URL('../data/manifest.json', import.meta.url), 'utf8'))),
});

const { App } = await import('../src/app.js');
const app = new App();
await new Promise((r) => setTimeout(r, 50));

const assert = (cond, msg) => {
  if (!cond) { console.error('FAIL:', msg); process.exit(1); }
  console.log('ok  :', msg);
};

assert(elements.mPerim.textContent.includes('376.99'), '首件整圆周长立即显示 ' + elements.mPerim.textContent);
assert(elements.mArea.textContent !== '—', '面积立即显示');
assert(app.service.parallel === false, '无 Worker 时主线程回退正常');
assert(app.review && app.review.summary.passPerimeter, '复核面板判据通过');
assert(app.worstIndex >= 0, '误差最大弧段已定位 #' + app.worstIndex);

// 4 万段应力刷新
await app.runStress();
assert(app.current.segments.length === 40000, '4 万段应力件加载');
assert(app.readyMs < 5500, `主线程就绪时间可接受 ${app.readyMs.toFixed(0)} ms（浏览器双 Worker 目标 <550 ms）`);
assert(elements.perfLine.textContent.includes('40,000') || elements.perfLine.textContent.includes('40000'),
  '性能行显示段数与就绪时间：' + elements.perfLine.textContent);

// 半刻度对照与栅格对齐
await app.loadPairOnGrid();
assert(!!app.snapLine && Number.isFinite(app.snapLine.y), 'B 片上缘对齐到显示栅格线 y=' + app.snapLine?.y);
assert(elements.hud.textContent.includes('0.50'), 'HUD 展示半刻度差异');

// 重跑复核与跳转
app.runReview(true);
const before = app.selected;
app.jumpToSegment(app.worstIndex);
assert(app.selected === app.worstIndex, '一键跳回误差最大弧段');
assert(before !== undefined, '重跑复核不丢状态');

// 模拟鼠标拾取（构造事件坐标）
const cam = app.renderer.camera;
const seg = app.current.segments[0];
const target = seg.type === 'arc'
  ? { x: seg.cx + seg.r * Math.cos(seg.a0 + seg.sweep * 0.5), y: seg.cy + seg.r * Math.sin(seg.a0 + seg.sweep * 0.5) }
  : { x: (seg.p0.x + seg.p1.x) / 2, y: (seg.p0.y + seg.p1.y) / 2 };
const px = (target.x - cam.cx) * cam.scale + 640;
const py = (target.y - cam.cy) * cam.scale + 400;
app.updateHover(px, py, true);
assert(app.hover && app.hover.index === 0, '鼠标戳点解析拾取到首段');

// 实体模板验收页（懒加载，无头环境走主线程回退）
await app.bindViewTabs();
document.getElementById('tabAccept').dispatch('click');
await new Promise((r) => setTimeout(r, 30));
assert(!!app.acceptApp, '验收页控制器懒加载完成');
const ac = app.acceptApp;
assert(ac.registry.length === 32, '验收页载入 32 块登记模板');
assert(ac.scans.length >= 40, `验收页载入 ${ac.scans.length} 份扫描`);

// 选一块带磨损的扫描并执行完整验收（主线程四核分块回退）
const tSel = document.getElementById('acTemplateSelect');
const sSel = document.getElementById('acScanSelect');
tSel.value = 't03';
tSel.dispatch('change');
sSel.value = 's-t03-wear';
await ac.runAcceptance();
assert(!!ac.current, '验收流程产出匹配/磨损/返修单');
assert(ac.current.result.order.status === 'rework', '磨损扫描签出可返工');
assert(ac.current.result.order.jumpSegmentIndex === 0, '返修单跳转目标为磨损弧 #0');
const beforeJump = ac.jumpSeg;
ac.jumpToWorst();
assert(ac.jumpSeg === 0 && beforeJump === 0, '一键跳到偏差最大原设计弧线');
assert(ac.current.result.wear.overToleranceCount > 0, '超容差点被圈注');

// 纯平移重扫不得误判
tSel.value = 't01';
tSel.dispatch('change');
sSel.value = 's-t01-shift';
await ac.runAcceptance();
assert(ac.current.result.order.status === 'pass', '纯平移重扫判定通过（不误判磨损）');
assert(ac.current.result.wear.overToleranceCount === 0, '平移重扫零超容差点');

// 镜像不变板签待复测，且拒签可返工
tSel.value = 't32';
tSel.dispatch('change');
sSel.value = 's-t32-mirror';
await ac.runAcceptance();
assert(ac.current.result.order.status === 'remeasure', '镜像不变板签待复测');
ac.signOut('rework');
ac.signOut('remeasure');
const logEl = document.getElementById('acSignLog');
assert(logEl.children.length === 2, '两次签出均留痕（含一次拒签）');

// 图层开关不抛错
document.getElementById('layerScanOver').checked = false;
ac.drawLayers();
assert(true, '图层开关与圈注重绘正常');

console.log('\n无头冒烟测试通过。');
