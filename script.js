const $ = (id) => document.getElementById(id);
const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

/* ---------- Вступление: частицы собирают силуэт в реальном времени ---------- */
let introProgress = 0;
(() => {
  const num = $("loaderNum"), hud = $("loader");
  const start = performance.now();
  const duration = 4200;
  const tick = (now) => {
    const raw = Math.min(1, (now - start) / duration);
    // Плавное замедление к моменту полной сборки силуэта
    introProgress = 1 - Math.pow(1 - raw, 3);
    num.textContent = `${String(Math.round(raw * 100)).padStart(3, "0")}%`;
    if (raw < 1) {
      requestAnimationFrame(tick);
    } else {
      introProgress = 1;
      hud.classList.add("done");
      document.body.classList.add("ready");
    }
  };
  requestAnimationFrame(tick);
})();

/* ---------- Свет и светящаяся точка за курсором ---------- */
const spotlight = $("spotlight");
const cursorOrb = $("cursorOrb");
const scrollLine = $("scrollLine");
const coordsEl = $("coords");
const stageEl = $("stageLabel");

const mouse = { x: 0, y: 0, sx: 0, sy: 0, cx: -100, cy: -100, scx: -100, scy: -100 };
addEventListener("pointermove", (e) => {
  mouse.x = (e.clientX / Math.max(1, innerWidth)) * 2 - 1;
  mouse.y = -((e.clientY / Math.max(1, innerHeight)) * 2 - 1);
  mouse.cx = e.clientX;
  mouse.cy = e.clientY;
  spotlight.style.setProperty("--mx", `${e.clientX}px`);
  spotlight.style.setProperty("--my", `${e.clientY}px`);
  if (cursorOrb) cursorOrb.style.opacity = "1";
}, { passive: true });

/* ---------- Наполненный силуэт девушки из частиц (flood-fill маска) ---------- */
function sampleGirlSilhouette(img, count) {
  const S = 280;
  const off = document.createElement("canvas");
  off.width = S; off.height = S;
  const ox = off.getContext("2d", { willReadFrequently: true });
  ox.drawImage(img, 0, 0, S, S);
  const { data } = ox.getImageData(0, 0, S, S);

  const lumaGrid = new Float32Array(S * S);
  const edgeGrid = new Float32Array(S * S);
  for (let i = 0; i < S * S; i++) {
    const k = i * 4;
    lumaGrid[i] = (data[k] * 0.299 + data[k + 1] * 0.587 + data[k + 2] * 0.114) / 255;
  }
  for (let y = 1; y < S - 1; y++) {
    for (let x = 1; x < S - 1; x++) {
      const idx = y * S + x;
      const gx = Math.abs(lumaGrid[idx + 1] - lumaGrid[idx - 1]);
      const gy = Math.abs(lumaGrid[idx + S] - lumaGrid[idx - S]);
      edgeGrid[idx] = Math.min(1, Math.hypot(gx, gy) * 2.8);
    }
  }

  // Строим барьер по контуру и делаем заливку снаружи от краёв, чтобы заполнить весь силуэт внутри
  const barrier = new Uint8Array(S * S);
  for (let y = 1; y < S - 1; y++) {
    for (let x = 1; x < S - 1; x++) {
      const i = y * S + x;
      if (lumaGrid[i] > 0.042 || edgeGrid[i] > 0.075) {
        barrier[i] = 1;
        barrier[i - 1] = 1;
        barrier[i + 1] = 1;
      }
    }
  }

  const outside = new Uint8Array(S * S);
  const queue = new Int32Array(S * S);
  let head = 0, tail = 0;
  const push = (idx) => {
    if (!outside[idx] && !barrier[idx]) {
      outside[idx] = 1;
      queue[tail++] = idx;
    }
  };
  for (let x = 0; x < S; x++) {
    push(x);
    if (x < S * 0.24 || x > S * 0.80) push((S - 1) * S + x);
    else barrier[(S - 1) * S + x] = 1;
  }
  for (let y = 0; y < S; y++) { push(y * S); push(y * S + S - 1); }

  while (head < tail) {
    const idx = queue[head++];
    const x = idx % S, y = (idx / S) | 0;
    if (x > 0) push(idx - 1);
    if (x < S - 1) push(idx + 1);
    if (y > 0) push(idx - S);
    if (y < S - 1) push(idx + S);
  }

  // Находим ширину силуэта на каждой строке для плавного 3D-объёма
  const rowMin = new Int16Array(S).fill(S);
  const rowMax = new Int16Array(S).fill(0);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      if (!outside[y * S + x]) {
        if (x < rowMin[y]) rowMin[y] = x;
        if (x > rowMax[y]) rowMax[y] = x;
      }
    }
  }

  const pool = [];
  for (let y = 2; y < S - 2; y++) {
    const span = Math.max(1, rowMax[y] - rowMin[y]);
    const midX = (rowMin[y] + rowMax[y]) * 0.5;
    for (let x = 2; x < S - 2; x++) {
      const i = y * S + x;
      const isInside = !outside[i];
      const luma = lumaGrid[i];
      const edge = edgeGrid[i];
      if (!isInside && luma < 0.06 && edge < 0.09) continue;

      // Внутренняя часть силуэта равномерно заполняется мелкими частицами + подчёркивается контур
      const nxCenter = (x - midX) / (span * 0.5 + 1);
      const volumeZ = isInside ? Math.sqrt(Math.max(0, 1 - nxCenter * nxCenter * 0.85)) * 0.24 : 0;
      const weight = (isInside ? 0.65 : 0.0) + luma * 0.85 + edge * 1.15;
      const brightness = isInside
        ? Math.min(1, 0.36 + luma * 0.65 + edge * 0.5)
        : Math.min(1, luma * 0.8 + edge * 0.7);

      pool.push({
        x: (x / S - 0.5) * 1.75,
        y: -(y / S - 0.5) * 1.75,
        z: volumeZ + (luma - 0.25) * 0.22 + (Math.random() - 0.5) * 0.04,
        luma: brightness,
        weight,
      });
    }
  }

  const totalW = pool.reduce((s, p) => s + p.weight, 0);
  const cdf = new Float32Array(pool.length);
  let acc = 0;
  for (let i = 0; i < pool.length; i++) {
    acc += pool[i].weight / totalW;
    cdf[i] = acc;
  }

  const pos = new Float32Array(count * 3);
  const meta = new Float32Array(count * 2);
  for (let i = 0; i < count; i++) {
    const r = Math.random();
    let lo = 0, hi = pool.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (cdf[mid] < r) lo = mid + 1;
      else hi = mid;
    }
    const p = pool[lo];
    pos[i * 3] = p.x + (Math.random() - 0.5) * 0.007;
    pos[i * 3 + 1] = p.y + (Math.random() - 0.5) * 0.007;
    pos[i * 3 + 2] = p.z;
    meta[i * 2] = p.luma;
    meta[i * 2 + 1] = Math.random() * Math.PI * 2;
  }
  return { pos, meta };
}

/* ---------- Сэмплирование спутника в плотные 3D-частицы ---------- */
function sampleSatellite(img, count) {
  const S = 260;
  const off = document.createElement("canvas");
  off.width = S; off.height = S;
  const ox = off.getContext("2d", { willReadFrequently: true });
  ox.drawImage(img, 0, 0, S, S);
  const { data } = ox.getImageData(0, 0, S, S);

  const pool = [];
  for (let y = 1; y < S - 1; y++) {
    for (let x = 1; x < S - 1; x++) {
      const i = (y * S + x) * 4;
      const luma = (data[i] * 0.2 + data[i + 1] * 0.5 + data[i + 2] * 0.3) / 255;
      const blue = data[i + 2] / 255;
      if (luma > 0.08 || blue > 0.14) {
        pool.push({
          x: (x / S - 0.5) * 1.15 + 0.72,
          y: -(y / S - 0.5) * 1.15 + 0.24,
          z: (luma - 0.3) * 0.18 - 0.22,
          weight: luma * 1.4 + blue * 0.8,
        });
      }
    }
  }
  const totalW = pool.reduce((s, p) => s + p.weight, 0) || 1;
  const cdf = new Float32Array(pool.length);
  let acc = 0;
  for (let i = 0; i < pool.length; i++) {
    acc += pool[i].weight / totalW;
    cdf[i] = acc;
  }
  const out = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const r = Math.random();
    let lo = 0, hi = pool.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (cdf[mid] < r) lo = mid + 1;
      else hi = mid;
    }
    const p = pool[lo] || { x: 0.72, y: 0.24, z: -0.22 };
    out[i * 3] = p.x + (Math.random() - 0.5) * 0.004;
    out[i * 3 + 1] = p.y + (Math.random() - 0.5) * 0.004;
    out[i * 3 + 2] = p.z;
  }
  return out;
}

/* ---------- 3D-формы морфинга (включая планету со спутником и волновую ленту) ---------- */
function generateMorphForms(count, satImg) {
  const f1 = new Float32Array(count * 3); // 3D Планета + кольцо + спутник из частиц
  const f2 = new Float32Array(count * 3); // Текучая диагональная лента
  const f3 = new Float32Array(count * 3); // 3D Волновая топография
  const isRing = new Float32Array(count); // Метка синего кольца и спутника
  const isSat = new Float32Array(count);  // Метка частиц спутника
  const golden = Math.PI * (3 - Math.sqrt(5));
  const gridN = Math.ceil(Math.sqrt(count));

  const satCount = satImg ? 22000 : 0;
  const planetMain = count - satCount;
  const satPts = satImg ? sampleSatellite(satImg, satCount) : null;

  for (let i = 0; i < count; i++) {
    const t = i / count;

    // 1) 3D Планета + широкое синее кольцо + плотный спутник из частиц справа
    if (i < planetMain * 0.64) {
      const tt = i / (planetMain * 0.64);
      const y = 1 - tt * 2;
      const rad = Math.sqrt(Math.max(0, 1 - y * y));
      const theta = golden * i;
      const R = 0.72;
      f1[i * 3] = Math.cos(theta) * rad * R;
      f1[i * 3 + 1] = y * R;
      f1[i * 3 + 2] = Math.sin(theta) * rad * R;
    } else if (i < planetMain) {
      const a = Math.random() * Math.PI * 2;
      const rr = 1.25 + (Math.random() - 0.5) * 0.72;
      f1[i * 3] = Math.cos(a) * rr;
      f1[i * 3 + 1] = Math.sin(a) * rr * 0.22 + (Math.random() - 0.5) * 0.07;
      f1[i * 3 + 2] = Math.sin(a) * rr * 0.82;
      isRing[i] = 1.0;
    } else {
      const si = (i - planetMain) * 3;
      f1[i * 3] = satPts[si];
      f1[i * 3 + 1] = satPts[si + 1];
      f1[i * 3 + 2] = satPts[si + 2];
      isRing[i] = 1.0;
      isSat[i] = 1.0;
    }

    // 2) Текучая лента частиц по диагонали (как на скриншоте референса)
    const u = t * 2.0 - 1.0;
    const v = (Math.random() - 0.5) * 0.55;
    const twist = u * 3.8;
    const ribbonX = u * 1.65;
    const ribbonY = u * 0.72 + Math.sin(u * 3.2) * 0.28 + Math.cos(twist) * v * 0.35;
    const ribbonZ = Math.sin(twist) * v * 0.45;
    f2[i * 3] = ribbonX;
    f2[i * 3 + 1] = ribbonY;
    f2[i * 3 + 2] = ribbonZ;

    // 3) 3D Волновая архитектурная сетка
    const gx = (i % gridN) / gridN - 0.5;
    const gz = Math.floor(i / gridN) / gridN - 0.5;
    const wave = Math.sin(gx * 8.0) * Math.cos(gz * 8.0) * 0.22;
    f3[i * 3] = gx * 2.1;
    f3[i * 3 + 1] = wave - 0.08 + gz * 0.45;
    f3[i * 3 + 2] = gz * 1.6;
  }
  return { f1, f2, f3, isRing, isSat };
}

/* ---------- WebGL рендер 80 000 мелких частиц ---------- */
function startWebGLParticles(canvas, img, satImg) {
  const gl = canvas.getContext("webgl", { alpha: true, premultipliedAlpha: false, antialias: true });
  if (!gl) return startCanvasFallback(canvas, img);

  const COUNT = 80000;
  const { pos: form0, meta } = sampleGirlSilhouette(img, COUNT);
  const { f1: form1, f2: form2, f3: form3, isRing, isSat } = generateMorphForms(COUNT, satImg);

  const vsSource = `
    attribute vec3 aPos0;
    attribute vec3 aPos1;
    attribute vec3 aPos2;
    attribute vec3 aPos3;
    attribute vec2 aMeta;
    attribute float aRing;
    attribute float aSat;

    uniform float uIntro;
    uniform float uScroll;
    uniform float uTime;
    uniform float uAspect;
    uniform float uDpr;
    uniform float uHeroShift;
    uniform vec2 uMouse;

    varying float vAlpha;
    varying float vGlow;
    varying float vRing;

    vec3 rotY(vec3 p, float a) {
      float c = cos(a), s = sin(a);
      return vec3(p.x * c - p.z * s, p.y, p.x * s + p.z * c);
    }
    vec3 rotX(vec3 p, float a) {
      float c = cos(a), s = sin(a);
      return vec3(p.x, p.y * c - p.z * s, p.y * s + p.z * c);
    }

    void main() {
      // 4 шага прокрутки: 0 Силуэт -> 1 Планета -> 2 Волновая лента -> 3 Сетка -> 4 Силуэт
      float s = clamp(uScroll, 0.0, 1.0) * 4.0;
      float seg = floor(s);
      float f = smoothstep(0.0, 1.0, fract(s));

      vec3 pA = aPos0;
      vec3 pB = aPos1;
      if (seg >= 1.0 && seg < 2.0) { pA = aPos1; pB = aPos2; }
      else if (seg >= 2.0 && seg < 3.0) { pA = aPos2; pB = aPos3; }
      else if (seg >= 3.0) { pA = aPos3; pB = aPos0; }

      vec3 pos = mix(pA, pB, f);

      // Анимация вступления: частицы прилетают из закрученного 3D-облака и собирают силуэт
      float ph = aMeta.y;
      float introRem = 1.0 - uIntro;
      vec3 scatter = vec3(
        cos(ph * 7.0 + aPos0.y * 4.0) * 2.1,
        sin(ph * 11.0 + aPos0.x * 4.0) * 1.35,
        sin(ph * 5.0) * 1.4
      );
      pos = mix(scatter, pos, uIntro);
      pos = rotY(pos, introRem * 2.2);

      // Вихревой разлёт в середине каждого перехода при скролле
      float burst = sin(f * 3.14159265);
      pos += vec3(
        sin(uTime * 1.0 + ph * 3.0),
        cos(uTime * 0.8 + ph * 2.0),
        sin(uTime * 1.2 + ph)
      ) * (0.008 + burst * 0.18);

      // Вращение средних форм + интерактивный 3D-наклон от мыши (спутник парит отдельно)
      float satW = aSat * clamp(1.0 - abs(s - 1.0), 0.0, 1.0);
      float heroW = clamp(max(0.0, 1.0 - uScroll * 5.0) + max(0.0, (uScroll - 0.82) * 5.5), 0.0, 1.0);
      float isRibbon = clamp(1.0 - abs(s - 2.0), 0.0, 1.0);
      float spin = (1.0 - heroW) * (1.0 - isRibbon * 0.85) * (1.0 - satW) * uTime * 0.22;
      pos = rotY(pos, spin + uMouse.x * (0.32 - satW * 0.16));
      pos = rotX(pos, -uMouse.y * (0.20 - satW * 0.10) + (1.0 - heroW) * (1.0 - isRibbon) * (1.0 - satW) * 0.12);
      pos.y += satW * sin(uTime * 1.1) * 0.025;

      // Позиционирование силуэта справа на главном экране и в центре при скролле
      float heroOnly = max(0.0, 1.0 - uScroll * 4.2);
      pos.x += uHeroShift * heroOnly;
      pos.y -= 0.05 * heroOnly;

      // Перспективная проекция
      float zDist = 2.02 - pos.z;
      vec2 proj = vec2(pos.x / uAspect, pos.y) / max(0.5, zDist) * 2.46;

      // Отталкивание и подсветка возле курсора
      vec2 mDiff = proj - uMouse;
      mDiff.x *= uAspect;
      float mDist = length(mDiff);
      float mForce = smoothstep(0.36, 0.0, mDist);
      vec2 push = normalize(mDiff + vec2(0.0001)) * mForce * 0.055;
      proj += vec2(push.x / uAspect, push.y);

      float ringW = aRing * clamp(1.0 - abs(s - 1.0), 0.0, 1.0);
      gl_Position = vec4(proj, 0.0, 1.0);
      gl_PointSize = clamp((1.85 + aMeta.x * 2.0 + ringW * 0.75 + mForce * 1.4) * uDpr, 1.5, 5.8);

      vGlow = mForce;
      vRing = ringW;
      vAlpha = clamp((0.26 + aMeta.x * 0.74 + ringW * 0.25 + mForce * 0.35) * (0.35 + 0.65 * uIntro), 0.0, 1.0);
    }
  `;

  const fsSource = `
    precision mediump float;
    uniform float uLight;
    varying float vAlpha;
    varying float vGlow;
    varying float vRing;

    void main() {
      float d = length(gl_PointCoord - vec2(0.5));
      if (d > 0.5) discard;
      float soft = smoothstep(0.5, 0.05, d);
      vec3 darkBase = vec3(0.957, 0.953, 0.937);
      vec3 darkGlow = vec3(0.847, 0.816, 1.0);
      vec3 ringCol = vec3(0.32, 0.66, 1.0);
      vec3 lightBase = vec3(0.12, 0.12, 0.15);
      vec3 lightGlow = vec3(0.32, 0.27, 0.71);
      vec3 baseCol = mix(darkBase, lightBase, uLight);
      vec3 glowCol = mix(darkGlow, lightGlow, uLight);
      vec3 col = mix(baseCol, glowCol, vGlow);
      col = mix(col, ringCol, vRing * 0.9);
      gl_FragColor = vec4(col, vAlpha * soft);
    }
  `;

  const compile = (type, src) => {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) return null;
    return sh;
  };
  const vs = compile(gl.VERTEX_SHADER, vsSource);
  const fs = compile(gl.FRAGMENT_SHADER, fsSource);
  if (!vs || !fs) return startCanvasFallback(canvas, img);
  const prog = gl.createProgram();
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return startCanvasFallback(canvas, img);
  gl.useProgram(prog);

  const bindAttr = (name, data, size) => {
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, name);
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0);
  };

  bindAttr("aPos0", form0, 3);
  bindAttr("aPos1", form1, 3);
  bindAttr("aPos2", form2, 3);
  bindAttr("aPos3", form3, 3);
  bindAttr("aMeta", meta, 2);
  bindAttr("aRing", isRing, 1);
  bindAttr("aSat", isSat, 1);

  const uIntro = gl.getUniformLocation(prog, "uIntro");
  const uScroll = gl.getUniformLocation(prog, "uScroll");
  const uTime = gl.getUniformLocation(prog, "uTime");
  const uAspect = gl.getUniformLocation(prog, "uAspect");
  const uDpr = gl.getUniformLocation(prog, "uDpr");
  const uHeroShift = gl.getUniformLocation(prog, "uHeroShift");
  const uMouse = gl.getUniformLocation(prog, "uMouse");
  const uLight = gl.getUniformLocation(prog, "uLight");

  gl.enable(gl.BLEND);

  let dpr = 1, w = 1, h = 1;
  const resize = () => {
    dpr = Math.min(devicePixelRatio || 1, 2);
    w = canvas.clientWidth; h = canvas.clientHeight;
    canvas.width = Math.max(1, Math.floor(w * dpr));
    canvas.height = Math.max(1, Math.floor(h * dpr));
    gl.viewport(0, 0, canvas.width, canvas.height);
  };
  resize();
  addEventListener("resize", resize);

  let t = 0, smoothScroll = 0;
  function frame() {
    requestAnimationFrame(frame);
    t += 0.014;
    mouse.sx += (mouse.x - mouse.sx) * 0.032;
    mouse.sy += (mouse.y - mouse.sy) * 0.032;

    if (cursorOrb) {
      mouse.scx += (mouse.cx - mouse.scx) * 0.14;
      mouse.scy += (mouse.cy - mouse.scy) * 0.14;
      cursorOrb.style.transform = `translate3d(${mouse.scx - 6}px, ${mouse.scy - 6}px, 0)`;
    }

    const maxScroll = Math.max(1, document.documentElement.scrollHeight - innerHeight);
    const targetScroll = Math.min(1, Math.max(0, scrollY / maxScroll));
    smoothScroll += (targetScroll - smoothScroll) * 0.045;
    const isLight = document.documentElement.dataset.theme === "light";

    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.clearColor(0.0, 0.0, 0.0, 0.0);
    gl.clear(gl.COLOR_BUFFER_BIT);

    gl.uniform1f(uIntro, introProgress);
    gl.uniform1f(uScroll, smoothScroll);
    gl.uniform1f(uTime, t);
    gl.uniform1f(uAspect, w / Math.max(1, h));
    gl.uniform1f(uDpr, dpr);
    gl.uniform1f(uHeroShift, w > 860 ? 0.36 : 0.0);
    gl.uniform2f(uMouse, mouse.sx, mouse.sy);
    gl.uniform1f(uLight, isLight ? 1.0 : 0.0);

    gl.drawArrays(gl.POINTS, 0, COUNT);
  }
  frame();
}

/* ---------- Запасной 2D-рендер из чистых частиц ---------- */
function startCanvasFallback(canvas, img) {
  const ctx = canvas.getContext("2d");
  const COUNT = 5500;
  const { pos: form0, meta } = sampleGirlSilhouette(img, COUNT);
  const { f1: form1, f2: form2, f3: form3 } = generateMorphForms(COUNT);
  let w = 0, h = 0, dpr = 1;
  const resize = () => {
    dpr = Math.min(devicePixelRatio || 1, 2);
    w = canvas.clientWidth; h = canvas.clientHeight;
    canvas.width = w * dpr; canvas.height = h * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };
  resize(); addEventListener("resize", resize);

  function frame() {
    requestAnimationFrame(frame);
    ctx.fillStyle = "#27262b";
    ctx.fillRect(0, 0, w, h);
    const maxScroll = Math.max(1, document.documentElement.scrollHeight - innerHeight);
    const scroll = Math.min(1, Math.max(0, scrollY / maxScroll)) * 4;
    const seg = Math.floor(scroll), f = scroll - seg;
    const A = [form0, form1, form2, form3, form0][seg] || form0;
    const B = [form1, form2, form3, form0, form0][seg] || form0;
    const sc = Math.min(w, h) * 0.62;
    for (let i = 0; i < COUNT; i++) {
      const px = w * 0.5 + (A[i * 3] + (B[i * 3] - A[i * 3]) * f) * sc;
      const py = h * 0.5 - (A[i * 3 + 1] + (B[i * 3 + 1] - A[i * 3 + 1]) * f) * sc;
      const l = meta[i * 2];
      ctx.fillStyle = `rgba(244,243,239,${(0.35 + l * 0.65).toFixed(2)})`;
      ctx.fillRect(px, py, 1.4, 1.4);
    }
  }
  frame();
}

const silhouetteImg = new Image();
silhouetteImg.src = "assets/girl-silhouette.jpg";
const satImg = new Image();
satImg.src = "assets/satellite.jpg";

let loadedImgs = 0;
const tryStart = () => {
  loadedImgs += 1;
  if (loadedImgs >= 2) startWebGLParticles($("scene"), silhouetteImg, satImg);
};
if (silhouetteImg.complete && silhouetteImg.naturalWidth) tryStart();
else silhouetteImg.addEventListener("load", tryStart);
if (satImg.complete && satImg.naturalWidth) tryStart();
else satImg.addEventListener("load", tryStart);

/* ---------- Hover. Dissolve. Rebuild. эффект на ссылках ---------- */
const CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789·/";
document.addEventListener("pointerenter", (e) => {
  const el = e.target.closest?.(".dissolve-link");
  if (!el || !el.dataset.text) return;
  const orig = el.dataset.text;
  let step = 0;
  clearInterval(el._iv);
  el._iv = setInterval(() => {
    step += 1;
    el.textContent = orig.split("").map((ch, idx) => {
      if (ch === " ") return " ";
      return idx < step ? orig[idx] : CHARS[Math.floor(Math.random() * CHARS.length)];
    }).join("");
    if (step >= orig.length) {
      clearInterval(el._iv);
      el.textContent = orig;
    }
  }, 24);
}, true);

/* ---------- Избранные работы (витрина как SOME SELECTED WORKS на референсе) ---------- */
const grid = $("grid"), filters = $("filters");
function workPreviewHTML(p) {
  if (p.link) {
    return `<iframe class="work-iframe" src="${esc(p.link)}" title="${esc(p.title)}" loading="lazy" tabindex="-1"></iframe>`;
  }
  return `<div class="work-stage work-stage--0"></div>`;
}

function render(tag) {
  const list = tag === "Все" ? PROJECTS : PROJECTS.filter((p) => p.tags.includes(tag));
  grid.innerHTML = list.map((p) => `
    <article class="work-item reveal">
      <a class="work-frame work-frame-link" href="${esc(p.link || "#")}" target="_blank" rel="noopener">
        ${workPreviewHTML(p)}
      </a>
      <div class="work-meta">
        <span class="work-year">${esc(p.year || "2026")}</span>
        <div class="work-info">
          <h3 class="work-title">${esc(p.title)}</h3>
          <p class="work-desc">${esc(p.description)}</p>
        </div>
        <div class="work-links">
          ${p.link ? `<a class="dissolve-link" href="${esc(p.link)}" target="_blank" rel="noopener" data-text="Открыть ↗">Открыть ↗</a>` : ""}
          ${p.repo ? `<a class="dissolve-link" href="${esc(p.repo)}" target="_blank" rel="noopener" data-text="Код ↗">Код ↗</a>` : ""}
        </div>
      </div>
    </article>`).join("");
  observe();
}

// Перелистывание проектов стрелками и перетаскиванием мышкой
(() => {
  const prev = $("worksPrev"), next = $("worksNext");
  const step = () => Math.min(740, innerWidth * 0.78);
  if (prev) prev.addEventListener("click", () => grid.scrollBy({ left: -step(), behavior: "smooth" }));
  if (next) next.addEventListener("click", () => grid.scrollBy({ left: step(), behavior: "smooth" }));

  let down = false, startX = 0, scrollStart = 0;
  grid.addEventListener("pointerdown", (e) => {
    if (e.target.closest("a")) return;
    down = true; startX = e.clientX; scrollStart = grid.scrollLeft;
    grid.classList.add("dragging");
  });
  addEventListener("pointermove", (e) => {
    if (!down) return;
    grid.scrollLeft = scrollStart - (e.clientX - startX);
  });
  addEventListener("pointerup", () => {
    if (!down) return;
    down = false;
    grid.classList.remove("dragging");
  });
})();

const allTags = ["Все", ...new Set(PROJECTS.flatMap((p) => p.tags))];
filters.innerHTML = allTags.map((t, i) => `<button class="${i ? "" : "active"}">${esc(t)}</button>`).join("");
filters.addEventListener("click", (e) => {
  if (e.target.tagName !== "BUTTON") return;
  filters.querySelectorAll("button").forEach((b) => b.classList.toggle("active", b === e.target));
  render(e.target.textContent);
});

$("skillList").innerHTML = Object.entries(SKILLS).map(([group, list]) => `
  <div class="skill-group reveal">
    <h3>${esc(group)}</h3>
    <ul class="chips">${list.map((s) => `<li>${esc(s)}</li>`).join("")}</ul>
  </div>`).join("");

$("certGrid").innerHTML = CERTIFICATES.map((c) => `
  <article class="card cert-card reveal">
    ${c.image ? `<a class="cert-thumb" href="${esc(c.image)}" target="_blank" rel="noopener" title="Открыть диплом"><img src="${esc(c.image)}" alt="${esc(c.title)}"></a>` : ""}
    <h3>${esc(c.title)}</h3>
    <p>${esc(c.issuer)}</p>
  </article>`).join("");

$("year").textContent = new Date().getFullYear();

/* ---------- Появление при прокрутке ---------- */
const io = new IntersectionObserver((es) => es.forEach((e) => e.isIntersecting && (e.target.classList.add("in"), io.unobserve(e.target))), { threshold: 0.12 });
function observe() {
  document.querySelectorAll(".reveal:not(.in), .box, .sec-head").forEach((el) => {
    el.classList.add("reveal");
    io.observe(el);
  });
}
render("Все");

/* ---------- Меню, прогресс прокрутки, тема, форма ---------- */
$("burger").addEventListener("click", () => $("menu").classList.toggle("open"));
$("menu").addEventListener("click", (e) => e.target.tagName === "A" && $("menu").classList.remove("open"));

const STAGES = [
  "FORM 01 / GIRL SILHOUETTE",
  "FORM 02 / 3D SPHERE",
  "FORM 03 / PARTICLE RIBBON",
  "FORM 04 / WAVE GRID",
  "FORM 05 / SILHOUETTE REBORN",
];

const updateScrollUI = () => {
  $("nav").classList.toggle("scrolled", scrollY > 40);
  const maxScroll = Math.max(1, document.documentElement.scrollHeight - innerHeight);
  const ratio = Math.min(1, Math.max(0, scrollY / maxScroll));
  const pct = ratio * 100;
  scrollLine.style.width = `${pct.toFixed(1)}%`;
  const idx = Math.min(4, Math.round(ratio * 4));
  if (coordsEl) coordsEl.textContent = `${pct.toFixed(1).padStart(4, "0")}% // METAMORPHOSIS`;
  if (stageEl) stageEl.textContent = STAGES[idx];
};
addEventListener("scroll", updateScrollUI, { passive: true });
updateScrollUI();

const root = document.documentElement;
const saved = localStorage.getItem("theme");
if (saved) root.dataset.theme = saved;
$("theme").addEventListener("click", () => {
  const dark = (root.dataset.theme || "dark") === "dark";
  root.dataset.theme = dark ? "light" : "dark";
  localStorage.setItem("theme", root.dataset.theme);
});

// Отправка сообщения с формы напрямую в Telegram (@mardonasbot)
const TG_BOT_TOKEN = "9100849904:AAF3B3Mel1m-oIiaJrmpESJ29cZN3pu5ThM";
const TG_CHAT_ID = "496090854";

$("form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const form = e.target;
  const btn = form.querySelector('button[type="submit"]');
  const f = new FormData(form);
  const text = `📩 Новое сообщение с портфолио\n\n👤 Имя: ${f.get("name")}\n📧 Email: ${f.get("email")}\n💬 Сообщение:\n${f.get("message")}`;

  const origText = btn.dataset.text || btn.textContent;
  btn.disabled = true;
  btn.textContent = "ОТПРАВКА...";

  try {
    const res = await fetch(`https://api.telegram.org/bot${TG_BOT_TOKEN}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: TG_CHAT_ID, text }),
    });
    if (!res.ok) throw new Error("Telegram API error");
    btn.textContent = "ОТПРАВЛЕНО В TELEGRAM ✓";
    form.reset();
  } catch {
    btn.textContent = "ОШИБКА ОТПРАВКИ — ПОПРОБУЙТЕ ПОЗЖЕ";
  } finally {
    setTimeout(() => {
      btn.disabled = false;
      btn.textContent = origText;
    }, 3500);
  }
});
