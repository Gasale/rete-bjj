// Planeten-Layout: rechnet aus, wo Planeten und Monde stehen. Reine Funktion, gleiche Daten = gleiches Bild.
(() => {
  const R0 = 42, SUN = 36, RING = 112, GAP = 100, SLOT = 108, LABEL = 58;
  // Feste Plätze rund um die Sonne (kleine Maps bleiben genau hier)
  const BASE = [
    ['in_piedi', -360, -180], ['passaggi', 0, -226], ['controllo', 360, -180],
    ['guardia', -360, 180], ['gambe', 0, 226], ['schiena', 360, 180],
  ];
  const FULL = 6; // Monde auf dem ersten Ring
  const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

  // Plätze aller Ringe, einmal berechnet; jeder Ring so gedreht, dass Beschriftungen Platz haben
  const rings = [];
  function ring(k) {
    while (rings.length <= k) {
      const i = rings.length, r = RING + GAP * i;
      const n = i ? Math.floor(Math.PI / Math.asin(SLOT / 2 / r)) : FULL;
      const at = (off) => Array.from({ length: n }, (_, j) => {
        const a = -Math.PI / 2 + off + (j * 2 * Math.PI) / n;
        return { x: r * Math.cos(a), y: r * Math.sin(a), ring: i };
      });
      let best = at(0), score = -1;
      if (i) for (let t = 0; t < 24; t++) {
        const s = at((t / 24) * 2 * Math.PI / n);
        let m = Infinity;
        s.forEach((p, j) => [...rings[i - 1].slots, ...s.slice(0, j)].forEach((q) => {
          m = Math.min(m, Math.max(Math.abs(p.x - q.x) / 115, Math.abs(p.y - q.y) / 34));
        }));
        if (m > score + 1e-9) { score = m; best = s; }
      }
      rings.push({ r, slots: best });
    }
    return rings[k];
  }

  // Quadrat des Abstands von Punkt c zur Strecke a–b
  function segDist2(a, b, c) {
    const dx = b.x - a.x, dy = b.y - a.y, l = dx * dx + dy * dy;
    const t = l ? Math.max(0, Math.min(1, ((c.x - a.x) * dx + (c.y - a.y) * dy) / l)) : 0;
    const x = a.x + t * dx - c.x, y = a.y + t * dy - c.y;
    return x * x + y * y;
  }

  window.BJJ_layout = (nodes, edges, areaOf) => {
    const groups = Object.fromEntries(BASE.map(([id]) => [id, []]));
    const sorted = [...(nodes || [])].sort((a, b) => cmp(a.created_at || '', b.created_at || '')
      || cmp(a.title || '', b.title || '') || cmp(a.id, b.id));
    const area = {};
    sorted.forEach((n) => {
      let a = areaOf(n);
      if (!Object.hasOwn(groups, a)) a = 'guardia';
      area[n.id] = a;
      groups[a].push(n);
    });

    // Planeten: so viele Ringe wie nötig, dann nach aussen schieben, bis sich nichts überlappt
    const planets = BASE.map(([id, bx, by]) => {
      const count = groups[id].length;
      let k = 1, room = FULL;
      while (room < count) room += ring(k++).slots.length;
      const rr = Array.from({ length: k }, (_, i) => ring(i).r);
      return { id, x: bx, y: by, r: R0, rings: rr, R: rr[k - 1] + LABEL, count, bx, by };
    });
    const big = planets.some((p) => p.count > FULL);
    if (big) {
      const put = (p, f) => { p.f = f; p.x = p.bx * f; p.y = p.by * f; };
      const free = (p, f) => {
        const x = p.bx * f, y = p.by * f;
        return Math.hypot(x, y) >= p.R + SUN + 16
          && planets.every((o) => o === p || Math.hypot(o.x - x, o.y - y) >= o.R + p.R + 12);
      };
      let f = 1;
      do { f += 0.05; planets.forEach((p) => put(p, f)); } while (!planets.every((p) => free(p, p.f)));
      // Danach jeden so weit wie möglich wieder zur Sonne ziehen
      for (let pass = 0; pass < 40; pass++) {
        planets.forEach((p) => { if (p.f > 1.02 && free(p, p.f - 0.02)) put(p, p.f - 0.02); });
      }
    }
    const planet = Object.fromEntries(planets.map((p) => [p.id, p]));

    // Plätze je Planet
    const slots = {};
    planets.forEach((p) => {
      slots[p.id] = p.rings.flatMap((_, i) => ring(i).slots.map((s) => ({ x: p.x + s.x, y: p.y + s.y, ring: i, node: null })));
    });

    // Nachbarn (verwaiste und doppelte Verbindungen übergehen)
    const near = Object.fromEntries(sorted.map((n) => [n.id, new Set()]));
    (edges || []).forEach(({ source_id: a, target_id: b }) => {
      if (a !== b && near[a] && near[b]) { near[a].add(b); near[b].add(a); }
    });

    const pos = {}, bodies = [...planets, { x: 0, y: 0 }];
    const line = (a, b) => {
      let c = Math.hypot(a.x - b.x, a.y - b.y);
      for (const o of bodies) if (segDist2(a, b, o) < 2500) c += 260;
      return c;
    };
    const cost = (id, at, skip) => {
      let c = 0;
      near[id].forEach((m) => { if (m !== skip && pos[m]) c += line(at, pos[m]); });
      return c;
    };

    // Monde der Reihe nach setzen: innere Ringe zuerst, nahe bei schon gesetzten Nachbarn
    const done = [];
    sorted.forEach((n) => {
      const all = slots[area[n.id]], open = all.filter((s) => !s.node);
      const inner = Math.min(...open.map((s) => s.ring));
      let best = null, low = Infinity;
      open.forEach((s) => {
        if (s.ring !== inner) return;
        let c = cost(n.id, s);
        all.forEach((o) => { if (o.node) c += 4000 / Math.hypot(o.x - s.x, o.y - s.y); });
        if (!big) { // kleine Maps: Linien sollen auch nicht durch andere Monde laufen
          done.forEach((d) => {
            near[n.id].forEach((m) => { if (pos[m] && m !== d && segDist2(s, pos[m], pos[d]) < 484) c += 160; });
            near[d].forEach((m) => { if (pos[m] && d < m && segDist2(pos[d], pos[m], s) < 484) c += 160; });
          });
        }
        if (c < low - 1e-6) { low = c; best = s; }
      });
      best.node = n.id;
      pos[n.id] = best;
      done.push(n.id);
    });

    // Grosse Maps: Plätze tauschen, solange es die Linien verbessert (höchstens 6 Runden)
    if (big) for (let round = 0; round < 6; round++) {
      let changed = false;
      planets.forEach((p) => {
        const all = slots[p.id];
        for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) {
          const s = all[i], t = all[j], a = s.node, b = t.node;
          if (!a && !b) continue;
          if ((!a || !b) && s.ring !== t.ring) continue; // innere Ringe bleiben gefüllt
          const was = (a ? cost(a, s, b) : 0) + (b ? cost(b, t, a) : 0);
          const now = (a ? cost(a, t, b) : 0) + (b ? cost(b, s, a) : 0);
          if (now < was - 1) {
            s.node = b; t.node = a;
            if (a) pos[a] = t;
            if (b) pos[b] = s;
            changed = true;
          }
        }
      });
      if (!changed) break;
    }

    return {
      sun: { x: 0, y: 0, r: SUN },
      planets: planets.map(({ id, x, y, r, rings: rr, R, count }) => ({ id, x, y, r, rings: rr, R, count })),
      pos: Object.fromEntries(sorted.map((n) => [n.id, { x: pos[n.id].x, y: pos[n.id].y }])),
    };
  };
})();
