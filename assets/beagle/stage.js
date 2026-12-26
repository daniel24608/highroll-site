/* Hero stage: turns beagle.glb into a rotatable field of square dots that light up under the pointer.
   Loads and compiles while the dice intro is showing; the reveal starts on the document event "intro:open". */
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";

/* ---- tuning: edit here, open the page with ?tune for sliders, or call beagle.set({ dots: 30000 }) in the console ---- */
const CONFIG = {
  dots: 30000,         // dot density: how many dots cover the whole surface
  glowRadius: 0.3,     // reach of the pointer glow; the model is 2 units tall
  glowIntensity: 1,    // 0 = off, 1 = default, 2 = strong
  drift: 0.22,         // idle sway in radians, 0 = still
};
const START = { theta: -0.5, phi: 1.42 };   // opening camera angle: round, down
/* "Snoopy Pilot" (https://skfb.ly/pOt88) by SidewalkNZ, CC BY 4.0 (http://creativecommons.org/licenses/by/4.0/); shown as dots. The visible credit is in #credits at the bottom of index.html. */
const BACKDROP = {     // behind the model: [centre, edges]; the edges match the day and night sky tiles
  light: [[0.725, 0.862, 0.892], [0.651, 0.808, 0.843]],
  dark: [[0.133, 0.176, 0.243], [0.102, 0.141, 0.196]],
};
const MODEL = new URL("beagle.glb", import.meta.url).href;

/* ---------- model to dots ---------- */

/* flatten every mesh, in its rest pose, to one centred triangle list, 2 units tall */
function bake(root) {
  const pos = [], uv = [], index = [], v = new THREE.Vector3(); let image = null;
  root.updateMatrixWorld(true);
  root.traverse((o) => {
    if (!o.isMesh) return;
    if (o.skeleton) o.skeleton.update();
    const g = o.geometry, base = pos.length / 3, n = g.attributes.position.count, t = g.attributes.uv;
    for (let i = 0; i < n; i++) {
      o.getVertexPosition(i, v).applyMatrix4(o.matrixWorld);   // includes skinning
      pos.push(v.x, v.y, v.z); uv.push(t ? t.getX(i) : 0, t ? t.getY(i) : 0);
    }
    for (let i = 0, m = g.index ? g.index.count : n; i < m; i++) index.push(base + (g.index ? g.index.getX(i) : i));
    if (o.material.map) image = o.material.map.image;
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(index); geo.computeBoundingBox();
  const c = geo.boundingBox.getCenter(new THREE.Vector3()), s = 2 / (geo.boundingBox.max.y - geo.boundingBox.min.y);
  geo.translate(-c.x, -c.y, -c.z); geo.scale(s, s, s);
  geo.computeBoundingBox(); geo.computeBoundingSphere();

  /* smooth normals, shared across texture seams */
  const p = geo.attributes.position, sums = new Map(), keys = [], a = new THREE.Vector3(), b = new THREE.Vector3(), d = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    const k = [p.getX(i), p.getY(i), p.getZ(i)].map((x) => Math.round(x * 2000)).join(); keys.push(k);
    if (!sums.has(k)) sums.set(k, new THREE.Vector3());
  }
  for (let i = 0; i < index.length; i += 3) {
    a.fromBufferAttribute(p, index[i]); b.fromBufferAttribute(p, index[i + 1]).sub(a); d.fromBufferAttribute(p, index[i + 2]).sub(a); b.cross(d);
    for (let k = 0; k < 3; k++) sums.get(keys[index[i + k]]).add(b);
  }
  sums.forEach((n) => n.normalize());
  const nor = new Float32Array(p.count * 3); keys.forEach((k, i) => sums.get(k).toArray(nor, i * 3));
  geo.setAttribute("normal", new THREE.BufferAttribute(nor, 3));

  return { geo, uv, tone: toneReader(image) };
}

/* texture lookup as a single grey value, so dark markings become small, dim dots */
function toneReader(image) {
  if (!image) return () => 0.8;
  const c = document.createElement("canvas"), w = c.width = Math.min(512, image.width), h = c.height = Math.min(512, image.height);
  const x = c.getContext("2d", { willReadFrequently: true }); x.drawImage(image, 0, 0, w, h);
  const px = x.getImageData(0, 0, w, h).data, wrap = (t) => t - Math.floor(t);
  return (u, v) => { const i = (Math.min(h - 1, Math.floor(wrap(v) * h)) * w + Math.min(w - 1, Math.floor(wrap(u) * w))) * 4; return (px[i] * 0.3 + px[i + 1] * 0.59 + px[i + 2] * 0.11) / 255; };
}

/* Even dots at any polygon count: lay a square grid over each triangle, seen along the axis it faces most.
   The grid is shared by the whole model, so neighbouring triangles line up into rows. */
function sample({ geo, uv, tone }, count) {
  const P = geo.attributes.position.array, N = geo.attributes.normal.array, I = geo.index.array, tris = []; let area = 0;
  for (let t = 0; t < I.length; t += 3) {
    const a = I[t] * 3, b = I[t + 1] * 3, c = I[t + 2] * 3, e = [0, 1, 2].map((k) => P[b + k] - P[a + k]), f = [0, 1, 2].map((k) => P[c + k] - P[a + k]);
    const n = [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]], m = n.map(Math.abs);
    const ax = m[0] > m[1] && m[0] > m[2] ? 0 : m[1] > m[2] ? 1 : 2;
    if (m[ax] < 1e-12) continue;
    area += m[ax] / 2; tris.push([t, ax]);
  }
  const step = Math.sqrt(area / count), pos = [], nor = [], look = [];
  for (const [t, ax] of tris) {
    const i = I[t], j = I[t + 1], k = I[t + 2], U = (ax + 1) % 3, V = (ax + 2) % 3;
    const ax0 = P[i * 3 + U], ay0 = P[i * 3 + V], bx = P[j * 3 + U], by = P[j * 3 + V], cx = P[k * 3 + U], cy = P[k * 3 + V];
    const det = (by - cy) * (ax0 - cx) + (cx - bx) * (ay0 - cy);
    for (let gx = Math.ceil(Math.min(ax0, bx, cx) / step); gx * step <= Math.max(ax0, bx, cx); gx++) {
      for (let gy = Math.ceil(Math.min(ay0, by, cy) / step); gy * step <= Math.max(ay0, by, cy); gy++) {
        const x = gx * step, y = gy * step, r = ((by - cy) * (x - cx) + (cx - bx) * (y - cy)) / det, s = ((cy - ay0) * (x - cx) + (ax0 - cx) * (y - cy)) / det, q = 1 - r - s;
        if (r < 0 || s < 0 || q < 0) continue;
        for (let d = 0; d < 3; d++) { pos.push(P[i * 3 + d] * r + P[j * 3 + d] * s + P[k * 3 + d] * q); nor.push(N[i * 3 + d] * r + N[j * 3 + d] * s + N[k * 3 + d] * q); }
        look.push(tone(uv[i * 2] * r + uv[j * 2] * s + uv[k * 2] * q, uv[i * 2 + 1] * r + uv[j * 2 + 1] * s + uv[k * 2 + 1] * q), Math.random());
      }
    }
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  out.setAttribute("aLook", new THREE.Float32BufferAttribute(look, 2));   // tone, random seed
  return { geo: out, step };
}

/* ---------- shaders ---------- */
const DOT = /* glsl */`
  attribute vec2 aLook;
  uniform float uReveal, uGlow, uRadius, uPower, uStep, uPx, uDay;
  uniform vec3 uHit;
  varying float vLight, vGlow;
  float rnd(float s, float k) { return fract(sin(s * k) * 43758.5453); }
  vec3 scatter(float s) {   // where a dot waits among the stars before it joins the model
    float a = rnd(s, 91.7) * 6.283, z = rnd(s, 247.3) * 2. - 1., r = sqrt(1. - z * z);
    return vec3(r * cos(a), z, r * sin(a)) * (2.2 + 3.5 * rnd(s, 613.1));
  }
  void main() {
    float k = clamp(uReveal * 1.6 - aLook.y * .6, 0., 1.); k = 1. - pow(1. - k, 4.);
    vec3 n = normalize(normal);
    float d = distance(position, uHit) / uRadius, g = exp(-d * d * 1.6) * uGlow * uPower * k;
    vec4 mv = modelViewMatrix * vec4(mix(scatter(aLook.y), position + n * (.004 + .03 * g), k), 1.);
    vec3 vn = normalize(normalMatrix * n); float face = dot(vn, normalize(-mv.xyz));
    float key = clamp(dot(vn, normalize(vec3(-.55, .7, .6))) * .5 + .5, 0., 1.), rim = pow(1. - clamp(face, 0., 1.), 3.);
    float tone = smoothstep(.02, .72, aLook.x);
    float light = tone * (.1 + .56 * key * key) + (1. - tone) * .12 * key * key + rim * .46 + .165;
    float ink = clamp((1. - tone) * .72 + (1. - key * key) * .36 + rim * .5, 0., 1.);   // by day: dark dots, densest on dark markings and in shadow
    vGlow = g;
    float show = mix(1., step(.02, face), k);
    gl_Position = projectionMatrix * mv;
    float cell = uStep * uPx / -mv.z;   // one grid square, in device pixels
`;
const dotMaterial = (uniforms) => new THREE.ShaderMaterial({
  uniforms, transparent: true, depthWrite: false,
  vertexShader: DOT + `
    vLight = mix(.4, mix(light, .4 + .6 * ink, uDay) + g * .9, k);
    gl_PointSize = show * max(1.2, cell * mix(.22, clamp(mix(.26 + .42 * light, .27 + .6 * ink, uDay) + .3 * g, 0., .98), k));
    if (show < .5) gl_Position = vec4(2., 2., 2., 1.);
  }`,
  fragmentShader: "uniform float uDay; varying float vLight, vGlow; void main() { gl_FragColor = vec4(mix(vec3(.95, .97, 1.), mix(vec3(.07, .13, .17), vec3(.72, .27, .02), min(1., vGlow)), uDay), min(1., vLight)); }",
});
const haloMaterial = (uniforms) => new THREE.ShaderMaterial({
  uniforms, transparent: true, depthWrite: false, depthTest: false,
  blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,   // adds light by night, tints like sunlight by day
  vertexShader: DOT + `
    vLight = g * (.35 + .65 * tone);
    gl_PointSize = cell * 7.;
    if (show < .5 || g < .02) gl_Position = vec4(2., 2., 2., 1.);
  }`,
  fragmentShader: "uniform float uDay; varying float vLight; void main() { float r = length(gl_PointCoord - .5) * 2.; if (r > 1.) discard; float a = vLight * .11 * pow(1. - r, 2.); gl_FragColor = vec4(mix(vec3(.85, .93, 1.), vec3(1., .77, .3), uDay) * a, a * uDay); }",
});
const SKY = /* glsl */`
    uniform vec2 uRes, uCentre; uniform float uTime; uniform vec3 uNear, uFar;
    float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
    vec3 sky() {
      float d = distance(gl_FragCoord.xy, uCentre) / uRes.y;
      vec3 c = mix(uNear, uFar, smoothstep(0., .95, d));
      return c + (hash(gl_FragCoord.xy + floor(uTime * 12.) * 17.) - .5) * .028;   // film grain
    }`;
const backdropMaterial = (uniforms) => new THREE.ShaderMaterial({
  uniforms, depthTest: false, depthWrite: false,
  vertexShader: "void main() { gl_Position = vec4(position.xy, 1., 1.); }",
  fragmentShader: SKY + "void main() { gl_FragColor = vec4(sky(), 1.); }",
});
/* the solid model: hides the dots on the far side and catches the pointer ray. Invisible by night, paper white under the ink dots by day */
const bodyMaterial = (uniforms) => new THREE.ShaderMaterial({
  uniforms, colorWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 1.5, polygonOffsetUnits: 4,
  vertexShader: "varying vec3 vN; void main() { vN = normalMatrix * normal; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }",
  fragmentShader: SKY + `
    uniform float uDay, uReveal; varying vec3 vN;
    void main() {
      float key = clamp(dot(normalize(vN), normalize(vec3(-.55, .7, .6))) * .5 + .5, 0., 1.);
      gl_FragColor = vec4(mix(sky(), mix(vec3(.72, .81, .84), vec3(.985, .98, .95), smoothstep(.1, .8, key)), uDay * smoothstep(.45, 1., uReveal)), 1.);
    }`,
});
const starMaterial = (uniforms) => new THREE.ShaderMaterial({
  uniforms, transparent: true, depthWrite: false, depthTest: false,
  vertexShader: /* glsl */`
    attribute float aSeed; uniform float uTime, uDpr, uDay; varying float vA;
    void main() {
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      float f = fract(aSeed * 57.3); gl_PointSize = uDpr * (f > .9 ? 2.4 : 1.4);
      vA = (.22 + .6 * f * f) * (.8 + .2 * sin(uTime * (.4 + aSeed) + aSeed * 40.)) * (1. - uDay);   // no stars by day
    }`,
  fragmentShader: "varying float vA; void main() { gl_FragColor = vec4(.86, .9, .95, vA); }",
});

/* ---------- stage ---------- */
function createStage(canvas, hero) {
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches, off = new AbortController(), on = { signal: off.signal, passive: true };
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(28, 1, 0.1, 100), model = new THREE.Group(); scene.add(model);
  const controls = new OrbitControls(camera, canvas);
  controls.enableZoom = controls.enablePan = false; controls.enableDamping = !still; controls.dampingFactor = 0.06; controls.rotateSpeed = 0.7;
  controls.minPolarAngle = 0.7; controls.maxPolarAngle = 1.85;
  canvas.style.touchAction = "pan-y";   // sideways drags turn the model, vertical ones still scroll the page

  const val = (value) => ({ value });
  const U = { uReveal: val(0), uGlow: val(0), uRadius: val(CONFIG.glowRadius), uPower: val(CONFIG.glowIntensity), uStep: val(0.02), uPx: val(1), uHit: val(new THREE.Vector3(0, 9, 0)), uDay: val(0) };
  const B = { uRes: val(new THREE.Vector2()), uCentre: val(new THREE.Vector2()), uTime: val(0), uDpr: val(1), uNear: val(new THREE.Vector3()), uFar: val(new THREE.Vector3()), uDay: U.uDay, uReveal: U.uReveal };
  const near = new THREE.Vector3(), far = new THREE.Vector3(); let day = 0;   // where the backdrop is heading
  function theme(jump) {
    const dark = document.documentElement.dataset.theme === "dark", c = dark ? BACKDROP.dark : BACKDROP.light; day = dark ? 0 : 1; near.fromArray(c[0]); far.fromArray(c[1]);
    if (jump) { B.uNear.value.copy(near); B.uFar.value.copy(far); U.uDay.value = day; }
  }
  theme(true);

  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), backdropMaterial(B)); quad.frustumCulled = false; quad.renderOrder = -2; scene.add(quad);
  const starGeo = new THREE.BufferGeometry(), sp = [], ss = [];
  for (let i = 0; i < 2600; i++) { const v = new THREE.Vector3().randomDirection().multiplyScalar(30 + Math.random() * 20); sp.push(v.x, v.y, v.z); ss.push(Math.random()); }
  starGeo.setAttribute("position", new THREE.Float32BufferAttribute(sp, 3)); starGeo.setAttribute("aSeed", new THREE.Float32BufferAttribute(ss, 1));
  const stars = new THREE.Points(starGeo, starMaterial(B)); stars.renderOrder = -1; scene.add(stars);

  let baked = null, proxy = null, dots = null, halo = null, girth = 1, dist = 8;
  let raf = 0, last = 0, time = 0, sway = 0, visible = true, open = false, dead = false, dragging = false, pointer = null;

  function fill() {
    const s = sample(baked, CONFIG.dots); U.uStep.value = s.step;
    if (dots) { dots.geometry.dispose(); dots.geometry = halo.geometry = s.geo; return; }
    dots = new THREE.Points(s.geo, dotMaterial(U)); halo = new THREE.Points(s.geo, haloMaterial(U)); halo.renderOrder = 2; dots.renderOrder = 1;
    dots.frustumCulled = halo.frustumCulled = false; model.add(dots, halo);
  }

  /* framing: right of the text on wide screens, under it on narrow ones */
  function frame() {
    const w = hero.clientWidth, h = hero.clientHeight, wide = !matchMedia("(max-width: 760px), (max-width: 1100px) and (max-aspect-ratio: 1/1)").matches, dpr = Math.min(devicePixelRatio || 1, 2);
    renderer.setPixelRatio(dpr); renderer.setSize(w, h, false);
    const boxW = wide ? w * 0.46 : w * 0.92, boxH = wide ? Math.min(h * 0.74, 860) : Math.min(h * 0.5, w * 1.05);
    const cx = wide ? w * 0.765 : w * 0.5, cy = wide ? h * 0.52 : h - boxH * 0.53, unit = Math.min(boxW / (2 * girth), boxH / 2.05);
    dist = h / (2 * Math.tan(camera.fov * Math.PI / 360) * unit);
    camera.aspect = w / h; camera.setViewOffset(w, h, w / 2 - cx, h / 2 - cy, w, h);
    U.uPx.value = h * dpr / (2 * Math.tan(camera.fov * Math.PI / 360));
    B.uDpr.value = dpr; B.uRes.value.set(w * dpr, h * dpr); B.uCentre.value.set(cx * dpr, (h - cy) * dpr);
    aim(orbit.setFromVector3(offset.copy(camera.position).sub(controls.target)));
  }
  const orbit = new THREE.Spherical(), offset = new THREE.Vector3(), ray = new THREE.Raycaster(), ndc = new THREE.Vector2(), hit = new THREE.Vector3(), ORIGIN = new THREE.Vector3();
  function aim(s) {   // the camera starts further out and pushes in as the intro opens
    s.radius = dist * (1 + 0.55 * Math.pow(1 - U.uReveal.value, 3)); s.makeSafe();
    camera.position.copy(controls.target).add(offset.setFromSpherical(s)); camera.lookAt(controls.target);
  }
  /* the glow follows the surface under the pointer; just off the edge it follows the nearest depth, so the outline still reacts */
  function trace(dt) {
    if (still) return;
    if (pointer) {
      ndc.set(pointer.x, pointer.y); ray.setFromCamera(ndc, camera);
      const h = ray.intersectObject(proxy, false)[0];
      if (h) hit.copy(h.point); else ray.ray.closestPointToPoint(ORIGIN, hit);
      model.worldToLocal(hit);
      if (U.uGlow.value < 0.03) U.uHit.value.copy(hit); else U.uHit.value.lerp(hit, 1 - Math.exp(-dt * 13));
    }
    U.uGlow.value += ((pointer ? 1 : 0) - U.uGlow.value) * (1 - Math.exp(-dt * (pointer ? 7 : 2.4)));
  }

  function tick(now) {
    raf = 0; if (dead || !visible || !open) return;
    const dt = Math.min(0.05, (now - last) / 1000 || 0.016); last = now;
    if (still) U.uReveal.value = 1;
    else {
      time += dt; B.uTime.value = time;
      U.uReveal.value = Math.min(1, U.uReveal.value + dt / 1.9);
      if (!dragging) sway += dt * (pointer ? 0.35 : 1);
      model.rotation.y = Math.sin(sway * 0.45) * CONFIG.drift;
    }
    const f = 1 - Math.exp(-dt * 6); B.uNear.value.lerp(near, f); B.uFar.value.lerp(far, f); U.uDay.value += (day - U.uDay.value) * f; proxy.material.colorWrite = U.uDay.value > 0.004;
    controls.update();
    orbit.setFromVector3(offset.copy(camera.position).sub(controls.target));
    aim(orbit); model.updateMatrixWorld(); camera.updateMatrixWorld();
    trace(dt);
    renderer.render(scene, camera);
    if (!still) kick();
  }
  function kick() { if (!raf && !dead && open && baked) raf = requestAnimationFrame(tick); }
  function start() { if (open) return; open = true; last = performance.now(); kick(); }

  const ready = new GLTFLoader().loadAsync(MODEL).then(async (gltf) => {
    if (dead) return;
    baked = bake(gltf.scene);
    gltf.scene.traverse((o) => { if (!o.isMesh) return; o.geometry.dispose(); if (o.skeleton) o.skeleton.dispose(); const m = o.material.map; if (m) { if (m.image && m.image.close) m.image.close(); m.dispose(); } o.material.dispose(); });
    const p = baked.geo.attributes.position; girth = 0; for (let i = 0; i < p.count; i++) girth = Math.max(girth, Math.hypot(p.getX(i), p.getZ(i)));
    proxy = new THREE.Mesh(baked.geo, bodyMaterial(B)); model.add(proxy);
    fill(); aim(orbit.set(1, START.phi, START.theta)); controls.update(); frame();
    if (still) { model.updateMatrixWorld(); U.uHit.value.set(-0.2, 0.55, 0.45); U.uGlow.value = 0.35; }
    await renderer.compileAsync(scene, camera);
    if (dead) return;
    renderer.render(scene, camera);   // uploads the buffers now, so the handoff does not stutter
    if (document.documentElement.classList.contains("locked")) document.addEventListener("intro:open", start, { once: true, signal: off.signal }); else start();
  });

  hero.addEventListener("pointermove", (e) => { const b = canvas.getBoundingClientRect(); pointer = { x: (e.clientX - b.left) / b.width * 2 - 1, y: 1 - (e.clientY - b.top) / b.height * 2 }; }, on);
  for (const t of ["pointerleave", "pointercancel"]) hero.addEventListener(t, () => { pointer = null; }, on);
  hero.addEventListener("pointerup", (e) => { if (e.pointerType !== "mouse") pointer = null; }, on);
  controls.addEventListener("start", () => { dragging = true; });
  controls.addEventListener("end", () => { dragging = false; });
  if (still) controls.addEventListener("change", kick);
  const ro = new ResizeObserver(() => { if (baked) { frame(); if (open) kick(); } }); ro.observe(hero);
  const mo = new MutationObserver(() => { theme(still || !visible); kick(); }); mo.observe(document.documentElement, { attributeFilter: ["data-theme"] });
  const io = new IntersectionObserver((es) => { visible = es[0].isIntersecting; last = performance.now(); if (visible) kick(); }); io.observe(hero);

  return {
    ready, config: CONFIG,
    set(o) { const n = CONFIG.dots; Object.assign(CONFIG, o); U.uRadius.value = CONFIG.glowRadius; U.uPower.value = CONFIG.glowIntensity; if (baked && CONFIG.dots !== n) fill(); kick(); },
    dispose() {
      if (dead) return; dead = true; cancelAnimationFrame(raf); off.abort(); ro.disconnect(); io.disconnect(); mo.disconnect(); controls.dispose();
      scene.traverse((o) => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); });
      renderer.dispose(); renderer.forceContextLoss();
    },
  };
}

/* ---------- mount ---------- */
const canvas = document.getElementById("stage");
try {
  const stage = window.beagle = createStage(canvas, document.getElementById("top"));
  stage.ready.catch((e) => { console.warn("Hero model unavailable:", e); stage.dispose(); canvas.remove(); });   // the text stands on its own
  addEventListener("pagehide", (e) => { if (!e.persisted) stage.dispose(); });
  if (new URLSearchParams(location.search).has("tune")) {
    const box = document.createElement("div"); box.className = "tune mono";
    for (const [k, min, max, step] of [["dots", 6000, 80000, 1000], ["glowRadius", 0.05, 1, 0.01], ["glowIntensity", 0, 2, 0.05]]) {
      const l = document.createElement("label"), i = document.createElement("input"), o = document.createElement("output");
      Object.assign(i, { type: "range", min, max, step, value: CONFIG[k] }); o.textContent = CONFIG[k];
      i.addEventListener("input", () => { o.textContent = i.value; stage.set({ [k]: +i.value }); }); l.append(k, i, o); box.append(l);
    }
    document.body.append(box);
  }
} catch (e) { console.warn("WebGL unavailable:", e); canvas.remove(); }
