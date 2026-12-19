// Weltraum-Hintergrund: Sterne und Gasnebel hinter den Einträgen.
// Liegt hinter dem durchsichtigen Cytoscape-Netz. Gezeichnet wird nur bei Änderungen, ohne Filter und ohne Dauerschleife.
(() => {
  const BG = '#05070d', CLOUD = 320, TAU = Math.PI * 2;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const rng = (seed) => { let s = seed % 2147483647 || 1; return () => (s = (s * 16807) % 2147483647) / 2147483647; };
  const sheet = (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h });

  // Weiches Rauschen auf einem 64er-Gitter, das sich nahtlos wiederholt
  function noise(seed) {
    const r = rng(seed), g = Float32Array.from({ length: 4096 }, r);
    const at = (x, y) => {
      const xi = Math.floor(x), yi = Math.floor(y);
      let u = x - xi, v = y - yi;
      u = u * u * (3 - 2 * u); v = v * v * (3 - 2 * v);
      const x0 = xi & 63, x1 = (xi + 1) & 63, y0 = (yi & 63) << 6, y1 = ((yi + 1) & 63) << 6;
      const a = g[y0 + x0], b = g[y0 + x1], c = g[y1 + x0], d = g[y1 + x1];
      const t = a + (b - a) * u;
      return t + (c + (d - c) * u - t) * v;
    };
    return (x, y, oct) => {
      let sum = 0, amp = 0.5, all = 0;
      for (let i = 0; i < oct; i++) { sum += amp * at(x, y); all += amp; amp *= 0.55; x = x * 2.03 + 17.1; y = y * 2.03 + 9.7; }
      return sum / all;
    };
  }

  // Eine Gaswolke, einmal berechnet und danach nur noch als Bild benutzt
  function makeCloud(seed, rgb, hot) {
    const c = sheet(CLOUD, CLOUD), g = c.getContext('2d'), img = g.createImageData(CLOUD, CLOUD), px = img.data;
    const f = noise(seed), A = rgb.split(',').map(Number), B = hot.split(',').map(Number), H = CLOUD / 2;
    for (let y = 0, i = 0; y < CLOUD; y++) {
      for (let x = 0; x < CLOUD; x++, i += 4) {
        const dx = (x - H) / H, dy = (y - H) / H;
        if (dx * dx + dy * dy >= 1) continue;
        const wx = f(dx * 2.2 + 5, dy * 2.2 + 5, 2) - 0.5, wy = f(dx * 2.2 + 31, dy * 2.2 + 19, 2) - 0.5;
        const ex = dx + wx * 0.95, ey = dy + wy * 0.95; // Rand ausfransen
        const edge = 1 - Math.sqrt(dx * dx + dy * dy), d = Math.sqrt(ex * ex + ey * ey) / 0.86;
        if (d >= 1) continue;
        const n = f(dx * 3.4 + wx * 3 + 40, dy * 3.4 + wy * 3 + 40, 5);
        const gas = clamp((n - 0.27) * 2.1, 0, 1), fall = (1 - d * d) * Math.min(1, edge * 4);
        const heat = clamp(gas * fall * 1.25 - 0.22, 0, 0.85);
        for (let k = 0; k < 3; k++) px[i + k] = A[k] + (B[k] - A[k]) * heat;
        px[i + 3] = 255 * clamp(fall * (0.1 + gas * 0.85), 0, 0.82);
      }
    }
    g.putImageData(img, 0, 0);
    return c;
  }

  window.BJJ_space = (el) => {
    const cv = document.createElement('canvas'), ctx = cv.getContext('2d');
    cv.setAttribute('aria-hidden', 'true');
    cv.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block;pointer-events:none';
    el.append(cv);
    const images = new Map();
    let w = 0, h = 0, dpr = 1, stars = null, map = null, spot = null, view = { zoom: 1, pan: { x: 0, y: 0 } }, due = 0;

    function makeStars() {
      stars = sheet(cv.width, cv.height);
      const g = stars.getContext('2d'), r = rng(71), n = Math.min(900, Math.round(w * h / 2100));
      g.fillStyle = BG; g.fillRect(0, 0, stars.width, stars.height);
      for (let i = 0; i < n; i++) {
        const big = i % 40 === 0, mid = i % 6 === 0;
        g.globalAlpha = (big ? 0.6 : mid ? 0.45 : 0.2) + r() * 0.35;
        g.fillStyle = big ? '#ffe2c4' : mid ? '#ffffff' : '#b9c9dd';
        g.beginPath();
        g.arc(r() * w * dpr, r() * h * dpr, (big ? 1.3 : mid ? 0.9 : 0.5) * dpr, 0, TAU);
        g.fill();
      }
    }

    function draw() {
      due = 0;
      if (!w || !h) return;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
      ctx.drawImage(stars, 0, 0);
      if (!map) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const z = view.zoom, sx = (x) => x * z + view.pan.x, sy = (y) => y * z + view.pan.y;
      const seen = (x, y, r) => x + r > 0 && y + r > 0 && x - r < w && y - r < h;
      ctx.globalCompositeOperation = 'lighter'; // Wolken mischen ihr Licht
      map.forEach((c) => {
        const x = sx(c.x), y = sy(c.y), r = c.r * z;
        if (!seen(x, y, r)) return;
        ctx.save();
        ctx.globalAlpha = c.alpha;
        ctx.translate(x, y); ctx.rotate(c.turn);
        ctx.drawImage(c.image, -r, -r, 2 * r, 2 * r);
        ctx.restore();
      });
      ctx.globalCompositeOperation = 'source-over';
      if (spot) { // gewählte Stelle für den nächsten Eintrag
        const x = sx(spot.x), y = sy(spot.y);
        ctx.globalAlpha = 1; ctx.strokeStyle = '#ffb27d'; ctx.lineWidth = 2;
        ctx.setLineDash([5, 4]); ctx.beginPath(); ctx.arc(x, y, 17, 0, TAU); ctx.stroke(); ctx.setLineDash([]);
        ctx.beginPath(); ctx.moveTo(x - 6, y); ctx.lineTo(x + 6, y); ctx.moveTo(x, y - 6); ctx.lineTo(x, y + 6); ctx.stroke();
      }
    }
    const redraw = () => { due ||= requestAnimationFrame(draw); };

    function resize() {
      const nw = el.clientWidth, nh = el.clientHeight, nd = Math.min(2, window.devicePixelRatio || 1);
      if (!nw || !nh) { w = h = 0; return; }
      if (nw !== w || nh !== h || nd !== dpr || !stars) {
        w = nw; h = nh; dpr = nd;
        cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
        makeStars();
        draw(); // sofort, sonst blitzt die geleerte Fläche auf
      }
    }

    // clouds: [{ x, y, r, alpha, turn, color }], color zeigt in die Palette
    function setMap(list, palette) {
      map = list.map((c) => {
        if (!images.has(c.color)) images.set(c.color, makeCloud(101 + c.color * 977, palette[c.color].rgb, palette[c.color].hot));
        return { ...c, image: images.get(c.color) };
      });
      redraw();
    }
    function setSpot(p) { spot = p; redraw(); }

    function setView(v) { view = { zoom: v.zoom, pan: { x: v.pan.x, y: v.pan.y } }; redraw(); }

    resize();
    return { setMap, setSpot, setView, resize };
  };
})();
