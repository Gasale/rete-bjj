// Freie Karte: Plätze kommen vom Trainer. Hier entsteht nur, was sich daraus von selbst ergibt:
// Farben, Plätze für Einträge ohne Platz und die Nebel hinter den Einträgen.
(() => {
  const COLORS = [ // rgb = dunkles Gas, hot = heller Kern und Mondfarbe
    { rgb: '34,120,108', hot: '143,240,214' }, { rgb: '176,84,36', hot: '255,178,125' },
    { rgb: '88,62,178', hot: '196,176,255' }, { rgb: '164,40,82', hot: '255,150,176' },
    { rgb: '36,92,172', hot: '150,200,255' }, { rgb: '150,116,30', hot: '255,222,130' },
    { rgb: '140,48,150', hot: '244,164,255' }, { rgb: '70,128,44', hot: '190,240,140' },
  ];
  const hash = (t) => [...String(t)].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 2147483629, 7);
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const byAge = (a, b) => (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : a.id < b.id ? -1 : 1);

  // Nächster freier Platz rund um einen Punkt
  const GAP = 120;
  function freeSpot(taken, near) {
    for (let i = 0; ; i++) {
      const r = i ? 70 + 34 * Math.sqrt(i) : 0, a = i * 2.39996;
      const p = { x: Math.round(near.x + r * Math.cos(a) * 1.15), y: Math.round(near.y + r * Math.sin(a)) };
      if (i > 4000 || taken.every((t) => dist(t, p) >= GAP)) return p;
    }
  }

  function neighbours(nodes, edges) {
    const m = new Map(nodes.map((n) => [n.id, []]));
    edges.forEach((e) => { m.get(e.source_id)?.push(e.target_id); m.get(e.target_id)?.push(e.source_id); });
    return m;
  }

  // Gespeicherte Plätze übernehmen, fehlende bei einem verbundenen Eintrag oder in der Mitte ergänzen
  function place(nodes, edges) {
    const pos = {}, near = neighbours(nodes, edges), taken = [];
    const put = (id, p) => { pos[id] = p; taken.push(p); };
    nodes.forEach((n) => { if (n.pos_x != null && n.pos_y != null) put(n.id, { x: n.pos_x, y: n.pos_y }); });
    const missing = nodes.filter((n) => !pos[n.id]).sort(byAge);
    const todo = [...missing];
    while (todo.length) {
      const i = Math.max(0, todo.findIndex((n) => near.get(n.id).some((id) => pos[id])));
      const [n] = todo.splice(i, 1), friend = near.get(n.id).find((id) => pos[id]);
      put(n.id, freeSpot(taken, friend ? pos[friend] : middle(taken)));
    }
    return { pos, missing: missing.map((n) => n.id) };
  }
  const middle = (ps) => (ps.length
    ? { x: ps.reduce((s, p) => s + p.x, 0) / ps.length, y: ps.reduce((s, p) => s + p.y, 0) / ps.length } : { x: 0, y: 0 });

  // Jede Posizione hat ihre eigene Farbe, alles andere übernimmt sie von der verbundenen oder nächsten Posizione
  function colors(nodes, edges, pos) {
    const out = new Map(), near = neighbours(nodes, edges), used = COLORS.map(() => 0);
    const roots = nodes.filter((n) => n.kind === 'position').sort(byAge);
    roots.forEach((n) => {
      const h = hash(n.id), least = Math.min(...used);
      let i = h % COLORS.length;
      while (used[i] > least) i = (i + 1) % COLORS.length;
      used[i]++; out.set(n.id, i);
    });
    const rest = nodes.filter((n) => !out.has(n.id)).sort(byAge);
    const closest = (n, list) => list.reduce((m, r) => (!m || dist(pos[n.id], pos[r.id]) < dist(pos[n.id], pos[m.id]) ? r : m), null);
    const byId = new Map(nodes.map((n) => [n.id, n]));
    rest.forEach((n) => {
      const linked = near.get(n.id).map((id) => byId.get(id)).filter((x) => x?.kind === 'position');
      const r = closest(n, linked.length ? linked : roots);
      if (r) out.set(n.id, out.get(r.id));
    });
    rest.forEach((n) => { if (!out.has(n.id)) out.set(n.id, hash(n.id) % COLORS.length); });
    return out;
  }

  // Benachbarte Einträge gleicher Farbe teilen sich einen Nebel
  function clouds(nodes, pos, color) {
    const list = [];
    [...nodes].sort(byAge).forEach((n) => {
      const p = pos[n.id], c = color.get(n.id);
      const q = list.find((x) => x.color === c && dist(x, p) < 210);
      if (q) { q.x += (p.x - q.x) / ++q.n; q.y += (p.y - q.y) / q.n; q.ps.push(p); } else list.push({ x: p.x, y: p.y, n: 1, color: c, ps: [p] });
    });
    list.forEach((q) => { q.r = 250 + Math.max(...q.ps.map((p) => dist(p, q))); });
    list.forEach((q) => {
      const crowd = list.reduce((s, o) => s + (o === q ? 0 : Math.max(0, 1 - dist(o, q) / (o.r + q.r) * 1.4)), 0);
      q.alpha = 0.85 / Math.sqrt(1 + crowd * 1.6);
      q.turn = (Math.abs(Math.round(q.x * 7 + q.y * 13)) % 628) / 100;
      delete q.ps;
    });
    return list;
  }

  window.BJJ_place = { COLORS, freeSpot, middle, place, colors, clouds };
})();
