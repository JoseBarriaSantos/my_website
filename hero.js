// ----- Diffusion hero -----
// The name is drawn in ink dots that a small diffusion model denoises out of
// random noise. The model ran offline (the diffusion project's sample.py);
// trajectory.js holds that recorded run and this file plays it back on a canvas.
//
// Playback: the name denoises on its own in slow motion, so the page is never
// static, and scroll gestures push it forward or back. While the page is at
// the top, the hero holds it there (see "the hero holds the page" below).
//
// trajectory.js is ~1.5 MB, so it is injected from here instead of a <script>
// tag: a deferred tag would hold back the other deferred modules (Motion
// reveals, blueprint grid) until the whole download finished.

const canvas = document.getElementById("hero-ink");

if (canvas) {
  const s = document.createElement("script");
  s.src = "trajectory.js";
  s.onload = () => init(window.NAME_DIFFUSION);
  s.onerror = () => init(null);
  document.head.append(s);
}

function init(D) {
  const hero = canvas.closest(".hero");
  const stepOut = document.getElementById("hero-step");
  if (!D) {
    // Recording missing: set the name in type rather than leave a blank sheet.
    hero.classList.add("hero--fallback");
    return;
  }
  const ctx = canvas.getContext("2d");

  // ---- unpack the recording --------------------------------------------
  // start: int16 positions of the pure noise; then one int8 move per frame,
  // with a scale per frame and axis (see pack() in sample.py).
  const bytes = (str) => {
    const bin = atob(str), out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  };
  const N = D.dots, F = D.frames, S = N * 2, T = D.steps[0];
  const pos = new Float32Array(F * S);
  const start = new Int16Array(bytes(D.start).buffer);
  for (let k = 0; k < S; k++) pos[k] = start[k] * D.startScale;
  const moves = new Int8Array(bytes(D.deltas).buffer);
  for (let f = 1; f < F; f++) {
    const [sx, sy] = D.scales[f - 1], cur = f * S, prev = cur - S, m = (f - 1) * S;
    for (let k = 0; k < S; k += 2) {
      pos[cur + k] = pos[prev + k] + moves[m + k] * sx;
      pos[cur + k + 1] = pos[prev + k + 1] + moves[m + k + 1] * sy;
    }
  }
  // the denoising step t shown at fractional keyframe p (T = pure noise, 0 = done)
  function stepAt(p) {
    const f = Math.min(Math.floor(p), F - 2), u = Math.min(1, p - f);
    return D.steps[f] + (D.steps[f + 1] - D.steps[f]) * u;
  }
  // the reverse: fractional keyframe index at denoising step t
  function frameAt(t) {
    let f = 0;
    while (f < F - 2 && D.steps[f + 1] > t) f++;
    return f + (D.steps[f] - t) / (D.steps[f] - D.steps[f + 1]);
  }

  // ---- look -----------------------------------------------------------
  const INK = getComputedStyle(canvas).getPropertyValue("--ink").trim() || "#1b2131";
  const DENSITY = [0.55, 0.75, 0.95];        // three ink densities, dots share them
  const size = new Float32Array(N);          // small per-dot size variation
  for (let i = 0; i < N; i++) size[i] = 0.8 + 0.4 * ((Math.sin(i * 12.9898) * 43758.5453) % 1 + 1) % 1;
  const COVER = 1.3;                          // dot area / letter area at rest

  let W = 0, H = 0, ppu = 1, ox = 0, oy = 0, radius = 1;
  function layout() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = canvas.clientWidth; H = canvas.clientHeight;
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const [x0, x1, y0, y1] = D.bbox;
    ppu = Math.min(0.84 * W / (x1 - x0), 0.34 * H / (y1 - y0));
    ox = W / 2 - (x0 + x1) / 2 * ppu;           // screen x of model x = 0
    oy = H / 2 + (y0 + y1) / 2 * ppu;          // screen y of model y = 0 (y points up)
    radius = Math.max(0.55, Math.min(3.2, Math.sqrt(COVER * D.inkArea * ppu * ppu / (N * Math.PI))));
  }

  // ---- draw frame p (a fractional keyframe index) ------------------------
  function draw(p, trails) {
    if (trails) {   // fade the last frame instead of erasing it: short ink trails
      ctx.globalCompositeOperation = "destination-out";
      ctx.globalAlpha = 1;
      ctx.fillStyle = "rgba(0,0,0,0.45)";
      ctx.fillRect(0, 0, W, H);
      ctx.globalCompositeOperation = "source-over";
    } else {
      ctx.clearRect(0, 0, W, H);
    }
    p = Math.max(0, Math.min(F - 1, p));
    const f = Math.min(Math.floor(p), F - 2), u = Math.min(1, p - f);
    // Uniform cubic B-spline over the keyframes around f. Each dot's direction
    // is random from one keyframe to the next (the sampler adds fresh noise
    // every step), and a curve that passes exactly through every keyframe
    // (Catmull-Rom) slows each dot at every keyframe and speeds it up between:
    // a ~1.7x pulse, all dots in step. A B-spline smooths through them instead
    // (~1.05x). At the two ends it uses mirrored phantom keyframes
    // (2·P0 − P1, 2·Plast − Pprev), so it still starts on the exact noise and
    // ends on the exact name.
    const a = Math.max(f - 1, 0) * S, b = f * S, c = (f + 1) * S, d = Math.min(f + 2, F - 1) * S;
    const u2 = u * u, u3 = u2 * u, v = 1 - u;
    let w0 = v * v * v / 6, w1 = (3 * u3 - 6 * u2 + 4) / 6,
        w2 = (-3 * u3 + 3 * u2 + 3 * u + 1) / 6, w3 = u3 / 6;
    if (f === 0) { w1 += 2 * w0; w2 -= w0; w0 = 0; }          // phantom before the first
    if (f === F - 2) { w2 += 2 * w3; w1 -= w3; w3 = 0; }      // phantom after the last
    ctx.fillStyle = INK;
    for (let g = 0; g < 3; g++) {
      ctx.globalAlpha = DENSITY[g];
      ctx.beginPath();
      for (let i = g; i < N; i += 3) {
        const k = 2 * i;
        const x = w0 * pos[a + k] + w1 * pos[b + k] + w2 * pos[c + k] + w3 * pos[d + k];
        const y = w0 * pos[a + k + 1] + w1 * pos[b + k + 1] + w2 * pos[c + k + 1] + w3 * pos[d + k + 1];
        const sx = ox + x * ppu, sy = oy - y * ppu, r = radius * size[i];
        if (sx < -r || sx > W + r || sy < -r || sy > H + r) continue;
        ctx.moveTo(sx + r, sy);
        ctx.arc(sx, sy, r, 0, 6.2832);
      }
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    stepOut.textContent = "t = " + Math.round(stepAt(p));
  }

  // ---- playback ------------------------------------------------------------
  // progress: 0 = pure noise, 1 = the finished name. It creeps forward on its
  // own (the drift), and scroll gestures push it forward or back.
  const DRIFT_MS = 50000;    // drift alone takes 12.5 min from noise to name (with DRIFT_SPEEDUP = 0)
  const DRIFT_SPEEDUP = 0;    // the drift speeds up linearly with the denoising step:
                              // 1× at t = 1000, (1 + DRIFT_SPEEDUP)× at t = 0. So 0 keeps
                              // it constant, 1 makes it twice as fast by the end, and so on.
  const SCRUB_SCREENS = 1.5;  // scrolling this many screen heights goes from noise to name
  const TOUCH_GAIN = 2;       // a swipe has no momentum, so each px of finger counts double
  const GESTURE_GAP_MS = 250; // a pause this long between wheel events starts a new gesture
  // TRYING: no easing (restore with targetFrame below)
  // const ease = (x) => 1 - Math.pow(1 - x, 1.3);  // linger a little as letters sharpen
  const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;

  // ---- the hero holds the page ---------------------------------------------
  // While the page is at the top, scroll gestures (wheel, swipe, arrow/page
  // keys) drive the animation instead of moving the page, and each gesture,
  // however hard, does one thing:
  //   animating: gestures push the denoising; the one that finishes the name
  //              stops there ("done", hint and counter still showing)
  //   done:      a gesture down fades the hint and counter ("quiet");
  //              a gesture up runs the denoising backwards ("animating")
  //   quiet:     a gesture down lets go and glides to About ("released");
  //              a gesture up only brings the hint and counter back ("done")
  // Gestures up while animating run it backwards. Once released
  // the page scrolls normally; scrolling back to the very top hands it back to
  // the hero, quiet. Anything else that moves the page (a link, the scrollbar,
  // find-in-page) releases it too. With reduced motion there is no hold and the
  // finished name just shows.
  let mode = !reduceMotion && scrollY < 1 ? "animating" : "released";
  let progress = mode === "animating" ? 0 : 1;
  let consumed = false;   // the current gesture has already done its one thing
  // TRYING: equal time per step instead of equal time per keyframe gap.
  // const targetFrame = () => ease(progress) * (F - 1);
  const targetFrame = () => frameAt(T * (1 - progress));

  function finish() { mode = "done"; consumed = true; }
  function push(dy, fresh) {   // dy in px, positive = down
    if (fresh) consumed = false;
    if (consumed || !dy) return;
    if (mode === "quiet") {
      consumed = true;
      if (dy < 0) {
        mode = "done";
        hero.classList.remove("hero--quiet");
      } else {
        mode = "released";
        scrollTo({ top: hero.getBoundingClientRect().bottom + scrollY, behavior: "smooth" });
      }
    } else if (mode === "done" && dy > 0) {
      mode = "quiet"; consumed = true;
      hero.classList.add("hero--quiet");
    } else {   // animating, or done + up: push the denoising
      mode = "animating";
      progress = Math.min(1, Math.max(0, progress + dy / (SCRUB_SCREENS * innerHeight)));
      if (progress === 1) finish();
    }
    wake();
  }
  function hold() {   // back at the top: the hero takes the page again
    mode = progress < 1 ? "animating" : "quiet";
    hero.classList.toggle("hero--quiet", mode === "quiet");
    consumed = true;  // the gesture that brought us up shouldn't also re-noise the name
    wake();
  }

  let lastWheel = 0;
  addEventListener("wheel", (e) => {
    if (e.ctrlKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;  // pinch-zoom, sideways swipes
    const now = performance.now(), fresh = now - lastWheel > GESTURE_GAP_MS;
    lastWheel = now;
    if (mode === "released") {
      if (fresh) consumed = false;
      if (consumed) e.preventDefault();  // tail of the gesture that let go: don't fight the glide
      return;
    }
    e.preventDefault();
    push(e.deltaY * (e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? innerHeight : 1), fresh);
  }, { passive: false });

  let touchY = null, touchFresh = false;
  addEventListener("touchstart", (e) => {
    touchY = e.touches.length === 1 ? e.touches[0].clientY : null;  // two fingers: let pinch-zoom be
    touchFresh = true;
  }, { passive: true });
  addEventListener("touchmove", (e) => {
    if (touchY === null) return;
    const y = e.touches[0].clientY, dy = (touchY - y) * TOUCH_GAIN, fresh = touchFresh;
    touchY = y; touchFresh = false;
    if (mode === "released") {
      if (fresh) consumed = false;
      if (consumed && e.cancelable) e.preventDefault();
      return;
    }
    if (e.cancelable) e.preventDefault();
    push(dy, fresh);
  }, { passive: false });
  const touchEnd = () => { touchY = null; };
  addEventListener("touchend", touchEnd);
  addEventListener("touchcancel", touchEnd);

  addEventListener("keydown", (e) => {
    if (mode === "released" || e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.target instanceof Element && e.target.closest("input, textarea, select, [contenteditable]")) return;
    const page = innerHeight * 0.9;
    const dy = { ArrowDown: 80, ArrowUp: -80, PageDown: page, PageUp: -page,
                 " ": e.shiftKey ? -page : page, End: Infinity, Home: -Infinity }[e.key];
    if (dy === undefined) return;
    e.preventDefault();
    push(dy, !e.repeat);
  });

  let lastY = scrollY;
  addEventListener("scroll", () => {
    const y = scrollY;
    if (mode === "released") {
      if (y < 1 && lastY >= 1 && !reduceMotion) hold();
    } else if (y >= 1) {
      mode = "released"; progress = 1;   // something else moved the page: let it go
      wake();
    }
    lastY = y;
  }, { passive: true });

  // The drawn frame glides toward the target rather than jumping, so a notched
  // mouse wheel still looks smooth. Trails show while it moves; once the name
  // is finished, one clean frame is drawn and the loop stops.
  let shown = targetFrame(), raf = 0, last = 0;
  function glide(now) {
    // rAF's timestamp can be a little older than the moment glide was queued,
    // so clamp dt at 0: a negative step would overshoot past frame 0.
    const dt = last ? Math.max(0, Math.min(64, now - last)) : 16.7;
    last = now;
    if (progress < 1) {
      const speed = 1 + DRIFT_SPEEDUP * (T - stepAt(targetFrame())) / T;
      progress = Math.min(1, progress + speed * dt / DRIFT_MS);
      if (progress === 1 && mode === "animating") finish();
    }
    const target = targetFrame();
    shown += (target - shown) * (1 - Math.pow(0.8, dt / 16.7));
    const settled = Math.abs(target - shown) < 0.01;
    if (settled) shown = target;
    if (settled && progress === 1) {
      raf = 0;
      draw(shown, false);
      return;
    }
    draw(shown, !settled);
    raf = requestAnimationFrame(glide);
  }
  function wake() {
    if (!raf && (progress < 1 || shown !== targetFrame())) {
      last = 0;
      raf = requestAnimationFrame(glide);
    }
  }

  layout();
  draw(shown, false);
  wake();
  addEventListener("resize", () => { layout(); draw(shown, false); });
}
