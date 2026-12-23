'use strict';
/* One shared WebGL canvas draws everything (fire and portraits), then copies the result onto the page's own canvases. */
const GL = (() => {
  const el = document.createElement('canvas'), gl = el.getContext('webgl', { alpha: true, premultipliedAlpha: true, preserveDrawingBuffer: true, antialias: false });
  if (!gl) return null;
  const quad = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, quad); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const made = new Map();
  function program(source) {
    if (made.has(source)) return made.get(source);
    const p = gl.createProgram(), put = (type, text) => { const s = gl.createShader(type); gl.shaderSource(s, text); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) console.error(gl.getShaderInfoLog(s)); gl.attachShader(p, s); };
    put(gl.VERTEX_SHADER, 'attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}'); put(gl.FRAGMENT_SHADER, source);
    gl.bindAttribLocation(p, 0, 'p'); gl.linkProgram(p);
    const at = new Map(), out = { p, u: n => { if (!at.has(n)) at.set(n, gl.getUniformLocation(p, n)); return at.get(n); } };
    made.set(source, out); return out;
  }
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  for (const [k, v] of [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
  function row(values) { // a list of numbers from 0 to 1 the shader can read
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE, values.length, 1, 0, gl.LUMINANCE, gl.UNSIGNED_BYTE, new Uint8Array(values.map(v => Math.round(255 * v))));
  }
  row([.5]);
  function draw(source, w, h, set, values) {
    if (values) row(values);
    w = Math.round(w); h = Math.round(h);
    if (el.width < w || el.height < h) { el.width = Math.max(el.width, w); el.height = Math.max(el.height, h); }
    const { p, u } = program(source);
    gl.viewport(0, 0, w, h); gl.useProgram(p); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.enable(gl.SCISSOR_TEST); gl.scissor(0, 0, w, h); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); gl.uniform2f(u('R'), w, h);
    for (const [n, v] of Object.entries(set)) Array.isArray(v) ? gl[`uniform${v.length}f`](u(n), ...v) : v instanceof Float32Array ? gl.uniform1fv(u(n), v) : gl.uniform1f(u(n), v);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  // The drawing sits in the bottom left corner of the shared canvas
  const copy = (to, w, h) => { const c = to.getContext('2d'); if (to.width !== w || to.height !== h) { to.width = w; to.height = h; } else c.clearRect(0, 0, w, h); c.drawImage(el, 0, el.height - h, w, h, 0, 0, w, h); };
  const one = new Uint8Array(4), wait = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, one); // makes sure the drawing is finished, to time it
  return { draw, copy, wait, row, el };
})();
function drawFace(canvas, ip, w, h, { mode = 0, turn = [0, 0] } = {}) {
  if (!GL) { // no WebGL here: a plain bust
    const c = canvas.getContext('2d'); c.fillStyle = mode ? '#370615' : '#e8460f'; c.beginPath(); c.arc(w / 2, h * .36, h * .2, 0, 7); c.fill(); c.beginPath(); c.ellipse(w / 2, h, w * .42, h * .36, 0, 0, 7); c.fill(); return;
  }
  const f = lookOf(ip);
  GL.draw(FIGURE, w, h, { turn: [f.yaw + turn[0], turn[1] - .03], kind: f.kind, mode, seed: f.seed, T: 0, px: 1.45 / h, a: f.a, b: f.b });
  GL.copy(canvas, w, h);
}
