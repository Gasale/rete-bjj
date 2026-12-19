// Weltraum-Hintergrund: Sterne, Gasnebel, Sonne, Umlaufbahnen und Planeten.
// Liegt hinter dem durchsichtigen Cytoscape-Netz. Gezeichnet wird nur bei Änderungen, ohne Filter und ohne Dauerschleife.
(() => {
  const BG = '#05070d', CLOUD = 320, TAU = Math.PI * 2;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const rng = (seed) => { let s = seed % 2147483647 || 1; return () => (s = (s * 16807) % 2147483647) / 2147483647; };
  const hash = (t) => [...String(t)].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 2147483629, 7) + 1;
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
    const clouds = new Map();
    let w = 0, h = 0, dpr = 1, stars = null, map = null, view = { zoom: 1, pan: { x: 0, y: 0 } }, due = 0, family = 'sans-serif';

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

    const circle = (x, y, r) => { ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); };
    const line = (color, alpha, width = 1) => { ctx.globalAlpha = alpha; ctx.strokeStyle = color; ctx.lineWidth = width; ctx.stroke(); };

    function drawSun(x, y, r) {
      let g = ctx.createRadialGradient(x, y, 0, x, y, r * 3.8);
      g.addColorStop(0, 'rgba(255,176,103,.6)'); g.addColorStop(0.4, 'rgba(255,138,76,.2)'); g.addColorStop(1, 'rgba(255,138,76,0)');
      ctx.globalAlpha = 1; ctx.fillStyle = g; circle(x, y, r * 3.8); ctx.fill();
      g = ctx.createRadialGradient(x - r * 0.16, y - r * 0.2, 0, x, y, r);
      g.addColorStop(0, '#fffaf0'); g.addColorStop(0.5, '#ffd08a'); g.addColorStop(1, '#f0702c');
      ctx.fillStyle = g; circle(x, y, r); ctx.fill();
    }

    function drawPlanet(p, x, y, r, z) {
      const a = p.area, dim = p.count ? 1 : 0.45;
      const orbit = (p.rings || []).filter((q) => q > 0);
      orbit.forEach((q) => { circle(x, y, q * z); line(a.ink, p.count ? 0.34 : 0.14); });
      // Deckender Grund, damit Umlaufbahnen nicht durchscheinen
      ctx.globalAlpha = 1; ctx.fillStyle = BG; circle(x, y, r); ctx.fill();
      ctx.save();
      circle(x, y, r); ctx.clip();
      ctx.globalAlpha = dim; ctx.fillStyle = `rgb(${a.rgb})`; ctx.fillRect(x - r, y - r, 2 * r, 2 * r);
      [-0.6, -0.2, 0.3, 0.7].forEach((t, i) => {
        const by = y + r * (t + (p.seed % 5) * 0.03);
        ctx.beginPath(); ctx.moveTo(x - r * 1.1, by); ctx.quadraticCurveTo(x, by + r * (i % 2 ? 0.34 : 0.2), x + r * 1.1, by);
        line(a.ink, 0.28 * dim, r * 0.14);
      });
      const g = ctx.createRadialGradient(x - r * 0.4, y - r * 0.44, r * 0.3, x - r * 0.4, y - r * 0.44, r * 1.75);
      g.addColorStop(0, 'rgba(5,7,13,0)'); g.addColorStop(1, 'rgba(5,7,13,.86)');
      ctx.globalAlpha = 1; ctx.fillStyle = g; ctx.fillRect(x - r, y - r, 2 * r, 2 * r);
      ctx.restore();
      if (p.ringed) { // hinter dem Planeten offen, vorne unter dem Namen durch
        ctx.beginPath(); ctx.moveTo(x - r * 0.98, y - r * 0.2);
        ctx.bezierCurveTo(x - r * 2, y - r * 0.05, x - r * 1.86, y + r * 0.57, x, y + r * 0.57);
        ctx.bezierCurveTo(x + r * 1.86, y + r * 0.57, x + r * 2, y - r * 0.05, x + r * 0.98, y - r * 0.2);
        line(a.ink, 0.8 * dim, Math.max(1, r * 0.08));
      }
    }

    function drawName(p, x, y, r) {
      const size = clamp(r * 0.36, 11, 18);
      ctx.font = `600 ${size}px ${family}`;
      const below = ctx.measureText(p.area.label).width > r * 1.9;
      const ty = below ? y + r + size * 0.85 : y;
      ctx.globalAlpha = p.count ? 1 : 0.75;
      ctx.lineJoin = 'round'; ctx.lineWidth = Math.max(3, size * 0.24); ctx.strokeStyle = 'rgba(5,7,13,.8)';
      ctx.strokeText(p.area.label, x, ty);
      ctx.fillStyle = '#ffffff'; ctx.fillText(p.area.label, x, ty);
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
      map.planets.forEach((p) => {
        const x = sx(p.x), y = sy(p.y), r = p.gas * z;
        if (!seen(x, y, r)) return;
        ctx.globalAlpha = p.count ? 0.8 : 0.3;
        ctx.drawImage(p.cloud, x - r, y - r, 2 * r, 2 * r);
      });
      ctx.globalCompositeOperation = 'source-over';
      const s = map.sun;
      if (s) {
        const x = sx(s.x), y = sy(s.y);
        map.orbits.forEach((r) => { circle(x, y, r * z); line('#ffffff', 0.16); });
        if (seen(x, y, s.r * z * 3.8)) drawSun(x, y, s.r * z);
      }
      const near = map.planets.filter((p) => seen(sx(p.x), sy(p.y), Math.max(p.R || 0, p.r * 2) * z + 40));
      near.forEach((p) => drawPlanet(p, sx(p.x), sy(p.y), p.r * z, z));
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      near.forEach((p) => drawName(p, sx(p.x), sy(p.y), p.r * z));
      ctx.globalAlpha = 1;
    }
    const redraw = () => { due ||= requestAnimationFrame(draw); };

    function resize() {
      const nw = el.clientWidth, nh = el.clientHeight, nd = Math.min(2, window.devicePixelRatio || 1);
      if (!nw || !nh) { w = h = 0; return; }
      if (nw !== w || nh !== h || nd !== dpr || !stars) {
        w = nw; h = nh; dpr = nd;
        cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
        makeStars();
        family = getComputedStyle(el).fontFamily || family;
        draw(); // sofort, sonst blitzt die geleerte Fläche auf
      }
    }

    function setMap(layout, areas) {
      const find = (id) => (Array.isArray(areas) ? areas.find((a) => a.id === id) : areas?.[id])
        || { label: '', rgb: '90,100,120', hot: '190,200,215', ink: '#dfe7f1' };
      const planets = (layout?.planets || []).map((p) => {
        const area = find(p.id), key = [p.id, area.rgb, area.hot].join('|');
        if (!clouds.has(key)) clouds.set(key, makeCloud(hash(p.id), area.rgb, area.hot));
        return { ...p, area, seed: hash(p.id), cloud: clouds.get(key), ringed: /^passa/i.test(area.label), gas: Math.max((p.R || 0) * 2.1, p.r * 5) };
      });
      const sun = layout?.sun || null, orbits = [];
      if (sun) planets.map((p) => Math.hypot(p.x - sun.x, p.y - sun.y)).sort((a, b) => a - b)
        .forEach((r) => { if (r > sun.r && !(r - orbits.at(-1) < r * 0.04)) orbits.push(r); });
      map = { sun, planets, orbits };
      redraw();
    }

    function setView(v) { view = { zoom: v.zoom, pan: { x: v.pan.x, y: v.pan.y } }; redraw(); }

    resize();
    document.fonts?.ready?.then(() => { if (w) redraw(); });
    return { setMap, setView, resize };
  };
})();
