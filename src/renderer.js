// WebGL1 渲染器：屏幕拟合仅用于显示。相机变换在 GPU 完成，
// 拾取与量测始终在模型坐标（毫米）下走解析曲线，与像素重采样无关。

const VERT = `
attribute vec2 aPos;
attribute vec3 aColor;
uniform vec2 uCenter;
uniform float uScale;
uniform vec2 uViewport;
varying vec3 vColor;
void main() {
  vec2 px = (aPos - uCenter) * uScale + uViewport * 0.5;
  vec2 clip = px / (uViewport * 0.5);
  gl_Position = vec4(clip.x, -clip.y, 0.0, 1.0);
  vColor = aColor;
}`;

const FRAG = `
precision mediump float;
varying vec3 vColor;
void main() { gl_FragColor = vec4(vColor, 1.0); }`;

function compile(gl, type, src) {
  const sh = gl.createShader(type);
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    throw new Error(gl.getShaderInfoLog(sh));
  }
  return sh;
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    const gl = canvas.getContext('webgl', { antialias: true, preserveDrawingBuffer: false });
    if (!gl) throw new Error('当前环境不支持 WebGL');
    this.gl = gl;
    const prog = gl.createProgram();
    gl.attachShader(prog, compile(gl, gl.VERTEX_SHADER, VERT));
    gl.attachShader(prog, compile(gl, gl.FRAGMENT_SHADER, FRAG));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(prog));
    }
    gl.useProgram(prog);
    this.loc = {
      pos: gl.getAttribLocation(prog, 'aPos'),
      color: gl.getAttribLocation(prog, 'aColor'),
      center: gl.getUniformLocation(prog, 'uCenter'),
      scale: gl.getUniformLocation(prog, 'uScale'),
      viewport: gl.getUniformLocation(prog, 'uViewport'),
    };
    this.camera = { cx: 0, cy: 0, scale: 4 };
    this.meshes = [];
    this.gridMesh = null;
    this.overlays = [];
    this.jointMesh = null;
    gl.lineWidth(1);
  }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.floor(this.canvas.clientWidth * dpr);
    const h = Math.floor(this.canvas.clientHeight * dpr);
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    this.gl.viewport(0, 0, w, h);
    return { w, h, dpr };
  }

  // 用单一 Float32Array（x,y,r,g,b 交错）建网格
  uploadMesh(positions, color, mode) {
    const gl = this.gl;
    const n = positions.length / 2;
    const data = new Float32Array(n * 5);
    for (let i = 0; i < n; i++) {
      data[i * 5] = positions[i * 2];
      data[i * 5 + 1] = positions[i * 2 + 1];
      data[i * 5 + 2] = color[0];
      data[i * 5 + 3] = color[1];
      data[i * 5 + 4] = color[2];
    }
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
    return { buf, count: n, mode };
  }

  setPieceMesh(positions, ranges, color) {
    this.clearPieceMesh();
    const mesh = this.uploadMesh(positions, color, this.gl.LINE_STRIP);
    mesh.ranges = ranges;
    this.meshes = [mesh];
  }

  addOverlay(positions, color, mode = 'lines') {
    if (!positions || positions.length === 0) return;
    const glMode = mode === 'points' ? this.gl.POINTS : this.gl.LINE_STRIP;
    this.overlays.push(this.uploadMesh(positions, color, glMode));
  }

  setJoints(points, color) {
    this.clearJoints();
    if (!points.length) return;
    const positions = new Float32Array(points.length * 2);
    points.forEach((p, i) => {
      positions[i * 2] = p.x;
      positions[i * 2 + 1] = p.y;
    });
    this.jointMesh = this.uploadMesh(positions, color, this.gl.POINTS);
  }

  buildGrid(bounds, spacingMm, snapLine = null) {
    const { cx, cy, scale } = this.camera;
    const { w, h } = this.canvas;
    const halfW = w / 2 / scale;
    const halfH = h / 2 / scale;
    const x0 = Math.floor((cx - halfW) / spacingMm) * spacingMm;
    const x1 = Math.ceil((cx + halfW) / spacingMm) * spacingMm;
    const y0 = Math.floor((cy - halfH) / spacingMm) * spacingMm;
    const y1 = Math.ceil((cy + halfH) / spacingMm) * spacingMm;
    const minor = [];
    const major = [];
    const push = (arr, ax, ay, bx, by) => arr.push(ax, ay, bx, by);
    for (let x = x0; x <= x1; x += spacingMm) {
      const onSnap = snapLine && Math.abs(x - snapLine.x) < 1e-6;
      push(onSnap ? major : minor, x, cy - halfH, x, cy + halfH);
    }
    for (let y = y0; y <= y1; y += spacingMm) {
      const onSnap = snapLine && Math.abs(y - snapLine.y) < 1e-6;
      push(onSnap ? major : cx - halfW, y, cx + halfW, y);
    }
    this.gridMinor = this.uploadMesh(new Float32Array(minor), [0.12, 0.15, 0.2], this.gl.LINES);
    this.gridMajor = major.length
      ? this.uploadMesh(new Float32Array(major), [0.85, 0.45, 0.12], this.gl.LINES)
      : null;
  }

  fitTo(bounds, padding = 0.85) {
    // 用 CSS 像素尺寸与相机 scale 保持同一坐标系（render 时再按 DPR 放大）
    const w = this.canvas.clientWidth || this.canvas.width;
    const h = this.canvas.clientHeight || this.canvas.height;
    const sx = (w * padding) / Math.max(1e-9, bounds.width);
    const sy = (h * padding) / Math.max(1e-9, bounds.height);
    this.camera.scale = Math.min(sx, sy);
    this.camera.cx = (bounds.minX + bounds.maxX) / 2;
    this.camera.cy = (bounds.minY + bounds.maxY) / 2;
  }

  screenToModel(px, py) {
    const { cx, cy, scale } = this.camera;
    return {
      x: cx + (px - this.canvas.width / 2) / scale,
      y: cy + (py - this.canvas.height / 2) / scale,
    };
  }

  drawMesh(mesh) {
    const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, mesh.buf);
    gl.enableVertexAttribArray(this.loc.pos);
    gl.vertexAttribPointer(this.loc.pos, 2, gl.FLOAT, false, 20, 0);
    gl.enableVertexAttribArray(this.loc.color);
    gl.vertexAttribPointer(this.loc.color, 3, gl.FLOAT, false, 20, 8);
    gl.drawArrays(mesh.mode, 0, mesh.count);
  }

  render() {
    const gl = this.gl;
    this.resize();
    gl.clearColor(0.045, 0.055, 0.075, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.uniform2f(this.loc.center, this.camera.cx, this.camera.cy);
    gl.uniform1f(this.loc.scale, this.camera.scale);
    gl.uniform2f(this.loc.viewport, this.canvas.width, this.canvas.height);
    if (this.gridMinor) this.drawMesh(this.gridMinor);
    if (this.gridMajor) this.drawMesh(this.gridMajor);
    for (const m of this.meshes) this.drawMesh(m);
    for (const m of this.overlays) this.drawMesh(m);
    if (this.jointMesh) this.drawMesh(this.jointMesh);
  }

  clearPieceMesh() {
    for (const m of this.meshes) this.gl.deleteBuffer(m.buf);
    this.meshes = [];
  }
  clearOverlay() {
    for (const m of this.overlays) this.gl.deleteBuffer(m.buf);
    this.overlays = [];
  }
  clearJoints() {
    if (this.jointMesh) this.gl.deleteBuffer(this.jointMesh.buf);
    this.jointMesh = null;
  }
  clearGrid() {
    if (this.gridMinor) this.gl.deleteBuffer(this.gridMinor.buf);
    if (this.gridMajor) this.gl.deleteBuffer(this.gridMajor.buf);
    this.gridMinor = null;
    this.gridMajor = null;
  }
}
