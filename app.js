// BJJ-Netz – eine Map pro Schüler, dazu die Vorlage («Modello», student_id null), die nur der Trainer sieht
const sb = supabase.createClient(window.BJJ_CONFIG.url, window.BJJ_CONFIG.key);

const KINDS = {
  position:  { label: 'Posizione', color: '#5b8def' },
  technik:   { label: 'Tecnica',  color: '#f2994a' },
  uebergang: { label: 'Transizione', color: '#2ec4a6' },
  konzept:   { label: 'Concetto',  color: '#bb6bd9' },
};

const S = {
  me: null, students: [], studentId: null,
  map: 'student',     // 'student' | 'template'
  template: [],       // Titel und Typ aus der Vorlage, für Vorschläge
  lessonDate: null,   // zuletzt gewähltes Datum beim Eintragen
  nodes: [], edges: [], sessions: [],
  sel: null,          // { type: 'node' | 'edge', id }
  connect: null,      // { from, label }
  focusSession: null, // Session-ID, deren Neuronen leuchten
};
let cy = null;

// ---------- Helfer ----------
const $ = (s, el = document) => el.querySelector(s);
const h = (v) => String(v ?? '').replace(/[&<>"']/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const isTrainer = () => S.me?.role === 'trainer';
const inTemplate = () => S.map === 'template';
const ownerId = () => (inTemplate() ? null : S.studentId);
const hasMap = () => inTemplate() || !!S.studentId;
const sameTitle = (a, b) => a.trim().toLocaleLowerCase('it') === b.trim().toLocaleLowerCase('it');
const nodeById = (id) => S.nodes.find((n) => n.id === id);
const today = () => new Date().toLocaleDateString('sv-SE'); // YYYY-MM-DD
const fmtDate = (d) => new Date(d + 'T00:00:00').toLocaleDateString('it-IT',
  { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' });
const sessionNodeIds = (s) => (s?.session_nodes || []).map((x) => x.node_id);
const safeUrl = (u) => {
  try { const x = new URL(u); return ['http:', 'https:'].includes(x.protocol) ? x.href : null; }
  catch { return null; }
};
function toast(msg, bad = false) {
  const t = document.createElement('div');
  t.className = 'toast' + (bad ? ' bad' : '');
  t.textContent = msg;
  document.body.append(t);
  setTimeout(() => t.remove(), 3500);
}
async function q(promise) {
  const { data, error } = await promise;
  if (error) { toast('Errore: ' + error.message, true); throw error; }
  return data;
}
function show(id) {
  $('#login').classList.toggle('hidden', id !== 'login');
  $('#app').classList.toggle('hidden', id !== 'app');
}

// ---------- Login ----------
$('#login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const email = $('#login-email').value.trim();
  $('#login-msg').textContent = 'Invio …';
  const { error } = await sb.auth.signInWithOtp({
    email,
    // Nur bestehende Konten: neue Schüler lädt der Trainer ein
    options: { emailRedirectTo: location.origin + location.pathname, shouldCreateUser: false },
  });
  $('#login-msg').textContent = error
    ? (error.status === 429 ? 'Troppe richieste. Riprova tra un’ora.'
      : /signups not allowed/i.test(error.message) ? 'Questa e-mail non è abilitata. Chiedi al tuo istruttore.'
      : 'Errore: ' + error.message)
    : 'Link inviato! Controlla la tua casella di posta e apri il link.';
});
$('#logout').addEventListener('click', () => sb.auth.signOut());

let bootedFor = null;
sb.auth.onAuthStateChange((_event, session) => { setTimeout(() => boot(session), 0); });

async function boot(session) {
  if (!session) { bootedFor = null; show('login'); return; }
  if (bootedFor === session.user.id) return;
  bootedFor = session.user.id;
  show('app');
  S.me = await q(sb.from('profiles').select('*').eq('id', session.user.id).single());
  $('#who').textContent = (S.me.full_name || S.me.email || '') + (isTrainer() ? ' · Istruttore' : '');
  S.map = isTrainer() && localStorage.getItem('bjj-map') === 'template' ? 'template' : 'student';
  if (isTrainer()) { await loadStudents(); await loadTemplate(); }
  else S.studentId = S.me.id;
  renderSwitch();
  await loadNet();
}

async function loadTemplate() {
  S.template = await q(sb.from('nodes').select('title, kind').is('student_id', null).order('title'));
}

function renderSwitch() {
  $('#map-switch').classList.toggle('hidden', !isTrainer());
  $('#map-switch').querySelectorAll('button').forEach((b) =>
    b.setAttribute('aria-pressed', String(b.dataset.map === S.map)));
  $('#student-select').classList.toggle('hidden', !isTrainer() || inTemplate() || !S.students.length);
  renderLegend();
}
$('#map-switch').addEventListener('click', async (e) => {
  const map = e.target.closest('button')?.dataset.map;
  if (!map || map === S.map) return;
  if (inTemplate()) await loadTemplate();
  S.map = map;
  localStorage.setItem('bjj-map', map);
  renderSwitch();
  loadNet();
});

async function loadStudents() {
  S.students = await q(sb.from('profiles').select('*').eq('role', 'student').order('full_name'));
  const sel = $('#student-select');
  sel.innerHTML = S.students.map((s) =>
    `<option value="${s.id}">${h(s.full_name || s.email || 'Senza nome')}</option>`).join('');
  const wanted = S.studentId || localStorage.getItem('bjj-student');
  S.studentId = S.students.some((s) => s.id === wanted) ? wanted : S.students[0]?.id || null;
  if (S.studentId) sel.value = S.studentId;
  renderSwitch();
}
$('#student-select').addEventListener('change', (e) => {
  S.studentId = e.target.value;
  localStorage.setItem('bjj-student', S.studentId);
  loadNet();
});

// ---------- Daten laden ----------
let loadNo = 0;
async function loadNet({ keep = false } = {}) {
  const no = ++loadNo;
  if (!keep) { S.sel = null; S.connect = null; S.focusSession = null; }
  let nodes = [], edges = [], sessions = [];
  if (hasMap()) {
    const owner = ownerId();
    const mine = (query) => (owner ? query.eq('student_id', owner) : query.is('student_id', null));
    [nodes, edges, sessions] = await Promise.all([
      q(mine(sb.from('nodes').select('*'))),
      q(mine(sb.from('edges').select('*'))),
      owner ? q(mine(sb.from('sessions').select('*, session_nodes(node_id)'))
        .order('session_date', { ascending: false }).order('created_at', { ascending: false })) : [],
    ]);
  }
  if (no !== loadNo) return; // inzwischen wurde eine andere Map gewählt
  Object.assign(S, { nodes, edges, sessions });
  if (S.sel?.type === 'node' && !nodeById(S.sel.id)) S.sel = null;
  if (S.sel?.type === 'edge' && !S.edges.some((e) => e.id === S.sel.id)) S.sel = null;
  drawGraph(!keep);
  render();
  renderTools();
}

// ---------- Netz zeichnen ----------
const STYLE = [
  { selector: 'node', style: {
    'background-color': '#888', width: 'data(size)', height: 'data(size)',
    'border-width': 2, 'border-color': '#0a0f1d',
    label: 'data(label)', color: '#e6ecff', 'font-size': 'data(font)', 'min-zoomed-font-size': 7,
    'text-valign': 'bottom', 'text-margin-y': 6,
    'text-outline-color': '#0a0f1d', 'text-outline-width': 2,
    'underlay-color': '#888', 'underlay-padding': 6, 'underlay-opacity': 0.18, 'underlay-shape': 'ellipse',
    'transition-property': 'opacity, underlay-opacity, underlay-padding', 'transition-duration': '200ms',
  } },
  ...Object.entries(KINDS).map(([k, v]) => ({
    selector: `node[kind="${k}"]`, style: { 'background-color': v.color, 'underlay-color': v.color },
  })),
  { selector: 'edge', style: {
    width: 1.6, 'line-color': '#34456f', 'curve-style': 'bezier',
    'target-arrow-shape': 'triangle', 'target-arrow-color': '#34456f', 'arrow-scale': 0.8,
    label: 'data(label)', 'font-size': 'data(font)', 'min-zoomed-font-size': 7, color: '#8a97b8', 'text-rotation': 'autorotate',
    'text-background-color': '#0a0f1d', 'text-background-opacity': 0.8, 'text-background-padding': 2,
    'transition-property': 'opacity, line-color, width', 'transition-duration': '200ms',
  } },
  { selector: 'node.last', style: {
    'border-color': '#ffd166', 'border-width': 3,
    'underlay-color': '#ffd166', 'underlay-opacity': 0.35, 'underlay-padding': 10,
  } },
  { selector: 'node.active', style: { 'underlay-opacity': 0.45, 'underlay-padding': 12, 'font-weight': 'bold' } },
  { selector: 'edge.active', style: {
    'line-color': '#9fb7ff', 'target-arrow-color': '#9fb7ff', width: 2.8, color: '#e6ecff',
  } },
  { selector: '.faded', style: { opacity: 0.12 } },
  { selector: 'node.source', style: { 'border-color': '#ffd166', 'border-style': 'dashed', 'border-width': 4 } },
];

function drawGraph(fit) {
  const els = [
    ...S.nodes.map((n) => ({
      group: 'nodes',
      data: { id: n.id, label: n.title, kind: n.kind, size: 26, font: 11 },
      position: n.pos_x != null ? { x: n.pos_x, y: n.pos_y } : undefined,
    })),
    ...S.edges.map((e) => ({
      group: 'edges',
      data: { id: e.id, source: e.source_id, target: e.target_id, label: e.label || '', font: 9 },
    })),
  ];
  if (!cy) {
    cy = cytoscape({ container: $('#graph'), style: STYLE, minZoom: 0.08, maxZoom: 3, wheelSensitivity: 0.3 });
    bindGraph();
  }
  const view = { zoom: cy.zoom(), pan: { ...cy.pan() } };
  cy.elements().remove();
  cy.add(els);
  cy.autoungrabify(!isTrainer());

  // Neuronen ohne gespeicherte Position automatisch anordnen
  const missing = cy.nodes().filter((n) => nodeById(n.id())?.pos_x == null);
  if (missing.length) {
    const placed = cy.nodes().difference(missing).lock();
    cy.layout({ name: 'cose', animate: false, nodeRepulsion: 9000, idealEdgeLength: 90 }).run();
    placed.unlock();
    if (isTrainer()) savePositions(missing);
    fit = true;
  }
  if (fit && cy.nodes().length) {
    cy.viewport(viewFor(cy.elements(), 1.4));
  } else {
    cy.viewport(view);
  }
  $('#empty').classList.toggle('hidden', S.nodes.length > 0 || !hasMap());
  applyClasses();
}

function applyClasses() {
  if (!cy) return;
  cy.elements().removeClass('faded active last source');
  sessionNodeIds(S.sessions[0]).forEach((id) => cy.getElementById(id).addClass('last'));
  let focus = null;
  if (S.sel?.type === 'node') {
    focus = cy.getElementById(S.sel.id).closedNeighborhood();
  } else if (S.sel?.type === 'edge') {
    const e = cy.getElementById(S.sel.id);
    focus = e.union(e.connectedNodes());
  } else if (S.focusSession) {
    const s = S.sessions.find((x) => x.id === S.focusSession);
    const ns = cy.collection(sessionNodeIds(s).map((id) => cy.getElementById(id)));
    focus = ns.union(ns.edgesWith(ns));
  }
  if (focus && focus.length) {
    cy.elements().addClass('faded');
    focus.removeClass('faded').addClass('active');
  }
  if (S.connect) cy.getElementById(S.connect.from).addClass('source');
  rescale();
}

// Grosse Netze: Positionen und Ausgewähltes bleiben auch herausgezoomt lesbar
const BIG_NET = 30;
function rescale() {
  const z = cy.zoom();
  cy.batch(() => {
    cy.nodes().forEach((n) => {
      const pos = n.data('kind') === 'position';
      const readable = pos || n.hasClass('active');
      n.data({ size: Math.max(pos ? 30 : 26, (pos ? 14 : 8) / z), font: readable ? Math.max(11, 10 / z) : 11 });
    });
    cy.edges().forEach((e) => e.data('font', e.hasClass('active') ? Math.max(9, 8.5 / z) : 9));
  });
}

// Ausschnitt, der die Elemente über der Legende zeigt
function viewFor(eles, maxZoom) {
  const bb = eles.boundingBox({ includeLabels: false, includeUnderlays: false });
  const w = cy.width(), h = cy.height() - $('#legend').offsetHeight - 10;
  const pad = w < 600 ? 20 : 45;
  const zoom = Math.max(cy.minZoom(), Math.min(maxZoom, (w - 2 * pad) / (bb.w || 1), (h - 2 * pad) / (bb.h || 1)));
  return { zoom, pan: { x: w / 2 - zoom * (bb.x1 + bb.w / 2), y: h / 2 - zoom * (bb.y1 + bb.h / 2) } };
}

// In grossen Netzen zur Auswahl fahren, ohne Auswahl (oder beim Verbinden) alles zeigen
function moveView() {
  if (!cy || S.nodes.length <= BIG_NET || $('#new-session')?.open) return;
  const active = cy.elements('.active');
  const v = viewFor(S.connect || !active.length ? cy.elements() : active, 1.2);
  cy.stop().animate({ zoom: v.zoom, pan: v.pan }, { duration: 350 });
}

function bindGraph() {
  cy.on('tap', 'node', async (e) => {
    const id = e.target.id();
    if (S.connect) {
      const { from, label } = S.connect;
      S.connect = null;
      if (from !== id) await addEdge(from, id, label);
      else { applyClasses(); render(); }
      return;
    }
    // Beim Erfassen einer Stunde: Tippen hakt das Neuron an
    const sessForm = $('#new-session');
    if (sessForm?.open) {
      const box = $(`input[name="n"][value="${id}"]`, sessForm);
      if (box) box.checked = !box.checked;
    }
    S.sel = { type: 'node', id };
    S.focusSession = null;
    applyClasses(); render(); moveView();
  });
  cy.on('tap', 'edge', (e) => {
    S.sel = { type: 'edge', id: e.target.id() };
    S.focusSession = null; S.connect = null;
    applyClasses(); render();
  });
  cy.on('tap', (e) => {
    if (e.target !== cy) return;
    S.sel = null; S.focusSession = null; S.connect = null;
    applyClasses(); render(); moveView();
  });
  cy.on('dragfree', 'node', (e) => { if (isTrainer()) savePositions(e.target); });
  cy.on('zoom', rescale);
  window.addEventListener('resize', () => cy.resize());
}

function renderLegend() {
  $('#legend').innerHTML =
    Object.values(KINDS).map((k) => `<span style="--c:${k.color}">${k.label}</span>`).join('') +
    (inTemplate() ? '' : '<span class="last">Ultima lezione</span>');
}

// ---------- Schreiben (nur Trainer) ----------
async function savePositions(coll) {
  await Promise.all(coll.map((n) => {
    const { x, y } = n.position();
    const node = nodeById(n.id());
    if (node) Object.assign(node, { pos_x: x, pos_y: y });
    return sb.from('nodes').update({ pos_x: x, pos_y: y }).eq('id', n.id());
  }));
}

async function addNode(fields) {
  // Neues Neuron neben das gewählte setzen, sonst in die Mitte der Ansicht
  let pos;
  const anchor = S.sel?.type === 'node' && cy.getElementById(S.sel.id);
  if (anchor && anchor.length) {
    const p = anchor.position();
    const a = Math.random() * Math.PI * 2;
    pos = { x: p.x + Math.cos(a) * 110, y: p.y + Math.sin(a) * 110 };
  } else {
    const ext = cy.extent();
    pos = { x: (ext.x1 + ext.x2) / 2 + (Math.random() - 0.5) * 80, y: (ext.y1 + ext.y2) / 2 + (Math.random() - 0.5) * 80 };
  }
  const node = await q(sb.from('nodes')
    .insert({ ...fields, student_id: ownerId(), pos_x: pos.x, pos_y: pos.y }).select().single());
  S.sel = { type: 'node', id: node.id };
  return node;
}

// Technik eintragen: neu anlegen oder die vorhandene ergänzen, auf Wunsch gleich in die Lektion des Tages
async function logNode({ title, kind, notes }, videos, date) {
  const old = S.nodes.find((n) => sameTitle(n.title, title));
  let id = old?.id;
  if (old) {
    const merged = [...videosOf(old), ...videos.filter((v) => !videosOf(old).some((x) => x.url === v.url))];
    if (merged.length > MAX_VIDEOS) { toast(`Massimo ${MAX_VIDEOS} video per tecnica.`, true); return; }
    if (notes || videos.length) {
      await q(sb.from('nodes').update({
        notes: [old.notes, notes].filter(Boolean).join('\n') || null, videos: merged,
      }).eq('id', id));
    }
    S.sel = { type: 'node', id };
  } else {
    id = (await addNode({ title: title.trim(), kind, notes, videos })).id;
  }
  if (date) {
    const s = S.sessions.find((x) => x.session_date === date)
      || await q(sb.from('sessions').insert({ student_id: S.studentId, session_date: date }).select().single());
    if (!sessionNodeIds(s).includes(id)) {
      await q(sb.from('session_nodes').insert({ session_id: s.id, node_id: id }));
    }
  }
  S.focusSession = null;
  await loadNet({ keep: true });
  toast(old ? `«${old.title}» era già nella mappa: aggiornato` : `«${title.trim()}» aggiunto`);
}

async function addEdge(from, to, label) {
  const exists = S.edges.some((e) =>
    (e.source_id === from && e.target_id === to) || (e.source_id === to && e.target_id === from));
  if (exists) { toast('Questo collegamento esiste già.', true); applyClasses(); render(); return; }
  const edge = await q(sb.from('edges')
    .insert({ student_id: ownerId(), source_id: from, target_id: to, label: label || null }).select().single());
  S.sel = { type: 'edge', id: edge.id };
  await loadNet({ keep: true });
  toast('Collegato');
}

async function addSession(fields, nodeIds) {
  const s = await q(sb.from('sessions').insert({ ...fields, student_id: S.studentId }).select().single());
  if (nodeIds.length) {
    await q(sb.from('session_nodes').insert(nodeIds.map((node_id) => ({ session_id: s.id, node_id }))));
  }
  S.sel = null; S.focusSession = null;
  await loadNet({ keep: true });
  toast('Lezione salvata');
}

// ---------- Videos ----------
const MAX_VIDEOS = 3;
const videosOf = (n) => (Array.isArray(n.videos) ? n.videos : []).filter((v) => safeUrl(v?.url));

function videoFields(videos = []) {
  return Array.from({ length: MAX_VIDEOS }, (_, i) => {
    const v = videos[i] || {};
    return `<div class="video-row${i && !v.url ? ' hidden' : ''}">
      <label>Video ${i + 1} <span class="muted">(link)</span></label>
      <input name="video_url" type="url" placeholder="https://…" aria-label="Link del video ${i + 1}" value="${h(v.url)}">
      <input name="video_label" placeholder="Descrizione (facoltativa)" aria-label="Descrizione del video ${i + 1}" value="${h(v.label)}">
    </div>`;
  }).join('') + (videos.length < MAX_VIDEOS
    ? '<button type="button" class="ghost sm" data-act="more-video">+ Altro video</button>' : '');
}

function readVideos(f) {
  const fd = new FormData(f), labels = fd.getAll('video_label');
  return fd.getAll('video_url').map((u, i) => ({ url: safeUrl(u.trim()), label: labels[i].trim() })).filter((v) => v.url);
}

// ---------- Panel (Auswahl, letzte Stunde, Verlauf) ----------
function chipNode(id, extra = '') {
  const n = nodeById(id);
  if (!n) return '';
  return `<button class="chip" data-act="select-node" data-id="${n.id}">
    <span class="dot" style="--c:${KINDS[n.kind]?.color}"></span>${h(n.title)}${extra}</button>`;
}

function sessionBlock(s, kicker) {
  if (!s) return '';
  const ids = sessionNodeIds(s);
  return `<div class="card">
    <div class="kicker">${kicker}</div>
    <h3>${fmtDate(s.session_date)}</h3>
    ${ids.length ? `<div class="chips">${ids.map((id) => chipNode(id)).join('')}</div>` : ''}
    ${s.notes ? `<p class="text">${h(s.notes)}</p>` : ''}
    ${s.next_focus ? `<div class="next"><div class="kicker">La prossima volta</div><div class="text">${h(s.next_focus)}</div></div>` : ''}
    ${isTrainer() ? `<div class="row"><button class="danger sm" data-act="delete-session" data-id="${s.id}">Elimina lezione</button></div>` : ''}
  </div>`;
}

function nodeBlock(n) {
  const k = KINDS[n.kind] || {};
  const links = S.edges.filter((e) => e.source_id === n.id || e.target_id === n.id);
  const practiced = S.sessions.filter((s) => sessionNodeIds(s).includes(n.id));
  const videos = videosOf(n);
  let html = `<div class="card">
    <div class="kicker"><span class="dot" style="--c:${k.color}"></span>${k.label || ''}</div>
    <h3>${h(n.title)}</h3>
    ${n.notes ? `<p class="text">${h(n.notes)}</p>` : ''}
    ${videos.length ? `<ul class="videos">${videos.map((v, i) =>
      `<li><a href="${h(safeUrl(v.url))}" target="_blank" rel="noopener">▶ ${h(v.label || (videos.length > 1 ? `Guarda il video ${i + 1}` : 'Guarda il video'))}</a></li>`).join('')}</ul>` : ''}
    ${links.length ? `<div class="kicker" style="margin-top:.6rem">Collegato a</div><div class="chips">${links.map((e) => {
      const other = e.source_id === n.id ? e.target_id : e.source_id;
      const arrow = e.source_id === n.id ? '→' : '←';
      return chipNode(other, e.label ? ` <i>${arrow} ${h(e.label)}</i>` : ` <i>${arrow}</i>`);
    }).join('')}</div>` : ''}
    ${practiced.length ? `<div class="kicker" style="margin-top:.6rem">Allenato il</div><div class="chips">${practiced.map((s) =>
      `<button class="chip" data-act="focus-session" data-id="${s.id}">${fmtDate(s.session_date)}</button>`).join('')}</div>` : ''}
  </div>`;
  if (isTrainer()) {
    html += `<form class="card" data-form="connect">
      <h3>Collega</h3>
      <label>Etichetta (facoltativa)</label>
      <input name="label" placeholder="es. porta a, contrattacco, setup">
      <div class="row"><button type="submit">Collega → tocca il neurone di arrivo</button></div>
    </form>
    <details class="card"><summary>Modifica</summary>
      <form data-form="edit-node" data-id="${n.id}">
        <label>Nome</label><input name="title" required value="${h(n.title)}">
        <label>Tipo</label><select name="kind">${kindOptions(n.kind)}</select>
        <label>Note</label><textarea name="notes">${h(n.notes)}</textarea>
        ${videoFields(videos)}
        <div class="row">
          <button type="submit">Salva</button>
          <button type="button" class="danger" data-act="delete-node" data-id="${n.id}">Elimina neurone</button>
        </div>
      </form>
    </details>`;
  }
  return html;
}

function edgeBlock(e) {
  const a = nodeById(e.source_id), b = nodeById(e.target_id);
  let html = `<div class="card">
    <div class="kicker">Collegamento</div>
    <div class="chips">${chipNode(a?.id)}<span class="muted">→ ${h(e.label || '')}</span>${chipNode(b?.id)}</div>
  </div>`;
  if (isTrainer()) {
    html += `<form class="card" data-form="edit-edge" data-id="${e.id}">
      <label>Etichetta</label><input name="label" value="${h(e.label)}">
      <div class="row">
        <button type="submit">Salva</button>
        <button type="button" class="danger" data-act="delete-edge" data-id="${e.id}">Elimina collegamento</button>
      </div>
    </form>`;
  }
  return html;
}

function render() {
  const p = $('#panel-dynamic');
  if (isTrainer() && !inTemplate() && !S.students.length) {
    p.innerHTML = `<div class="card"><h3>Ancora nessun allievo</h3>
      <p>Gli allievi entrano solo su invito. Appena un allievo è invitato,
      compare nella selezione in alto e puoi costruire la sua mappa.</p></div>`;
    return;
  }
  let html = '';
  if (S.connect) {
    html += `<div class="banner">Ora tocca il neurone di arrivo.
      <button class="ghost sm" data-act="cancel-connect">Annulla</button></div>`;
  }
  if (S.sel?.type === 'node' && nodeById(S.sel.id)) html += nodeBlock(nodeById(S.sel.id));
  else if (S.sel?.type === 'edge') {
    const e = S.edges.find((x) => x.id === S.sel.id);
    if (e) html += edgeBlock(e);
  } else if (S.focusSession) {
    html += sessionBlock(S.sessions.find((s) => s.id === S.focusSession), 'Lezione');
  } else if (inTemplate()) {
    html += `<div class="card"><h3>Modello</h3><p class="muted">La tua rete di riferimento: la vedi solo tu.
      Tocca un neurone per note e video. I nomi ti vengono suggeriti quando compili la mappa di un allievo.</p></div>`;
  } else if (S.sessions.length) {
    html += sessionBlock(S.sessions[0], 'L’ultima volta');
  } else {
    html += `<div class="card"><h3>Ancora nessuna lezione</h3><p class="muted">${isTrainer()
      ? 'Aggiungi qui sotto le tecniche fatte con il tuo allievo: con la data finiscono subito nella lezione.'
      : 'Appena il tuo istruttore registra la prima lezione, la vedrai qui.'}</p></div>`;
  }
  if (S.sessions.length) {
    html += `<div class="card history"><h3>Storico</h3>${S.sessions.map((s) =>
      `<button data-act="focus-session" data-id="${s.id}" class="${S.focusSession === s.id ? 'on' : ''}">
        <span>${fmtDate(s.session_date)}</span><span class="muted">${sessionNodeIds(s).length} neuroni</span>
      </button>`).join('')}</div>`;
  }
  p.innerHTML = html;
}

// ---------- Trainer-Werkzeuge ----------
function kindOptions(sel) {
  return Object.entries(KINDS).map(([k, v]) =>
    `<option value="${k}" ${k === sel ? 'selected' : ''}>${v.label}</option>`).join('');
}

function renderTools() {
  const t = $('#panel-tools');
  if (!isTrainer() || !hasMap()) { t.innerHTML = ''; return; }
  const student = S.students.find((s) => s.id === S.studentId);
  const sorted = [...S.nodes].sort((a, b) => a.title.localeCompare(b.title, 'de'));
  const suggestions = [...S.nodes, ...S.template.filter((x) => !S.nodes.some((n) => sameTitle(n.title, x.title)))]
    .map((n) => n.title).sort((a, b) => a.localeCompare(b, 'it'));
  const newNode = `
    <details class="card" id="new-node" open><summary>${inTemplate() ? 'Nuovo neurone nel modello' : 'Aggiungi una tecnica'}</summary>
      <form data-form="new-node">
        <label>Nome</label>
        <input name="title" required list="titles" autocomplete="off" placeholder="es. Armbar dalla guardia chiusa">
        <datalist id="titles">${suggestions.map((x) => `<option value="${h(x)}"></option>`).join('')}</datalist>
        <label>Tipo</label><select name="kind">${kindOptions('technik')}</select>
        <label>Note</label><textarea name="notes" placeholder="Dettagli, a cosa fare attenzione …"></textarea>
        ${videoFields()}
        ${inTemplate() ? '' : `<label>Fatta nella lezione del <span class="muted">(vuoto = nessuna lezione)</span></label>
        <input name="date" type="date" value="${S.lessonDate ?? today()}">`}
        <div class="row"><button type="submit">Aggiungi</button></div>
      </form>
    </details>`;
  if (inTemplate()) { t.innerHTML = newNode; return; }
  t.innerHTML = newNode + `
    <details class="card" id="new-session"><summary>Registra lezione</summary>
      <form data-form="new-session">
        <label>Data</label><input name="session_date" type="date" required value="${today()}">
        <label>Cosa abbiamo fatto?</label><textarea name="notes"></textarea>
        <label>Obiettivo per la prossima volta</label><textarea name="next_focus"></textarea>
        <label>Neuroni allenati <span class="muted">(o toccali nella rete)</span></label>
        <div class="checklist">${sorted.length ? sorted.map((n) =>
          `<label><input type="checkbox" name="n" value="${n.id}"><span class="dot" style="--c:${KINDS[n.kind]?.color}"></span>${h(n.title)}</label>`
        ).join('') : '<span class="muted">Ancora nessun neurone</span>'}</div>
        <div class="row"><button type="submit">Salva lezione</button></div>
      </form>
    </details>
    <details class="card"><summary>Allievo</summary>
      <form data-form="student-name">
        <label>Nome</label><input name="full_name" value="${h(student?.full_name)}" placeholder="${h(student?.email)}">
        <div class="row"><button type="submit">Salva</button></div>
        <p class="muted" style="font-size:.8rem">${h(student?.email)}</p>
      </form>
    </details>`;
}

// ---------- Klicks & Formulare im Panel ----------
const formData = (f) => Object.fromEntries(new FormData(f).entries());
const orNull = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v === '' ? null : v]));

$('#panel').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const { act, id } = b.dataset;
  if (act === 'more-video') {
    const rows = [...b.closest('form').querySelectorAll('.video-row.hidden')];
    rows[0]?.classList.remove('hidden');
    $('input', rows[0])?.focus();
    if (rows.length <= 1) b.remove();
    return;
  }
  if (act === 'select-node') {
    S.sel = { type: 'node', id }; S.focusSession = null;
    if (S.nodes.length <= BIG_NET) cy.animate({ center: { eles: cy.getElementById(id) } }, { duration: 300 });
  } else if (act === 'focus-session') {
    S.sel = null; S.focusSession = S.focusSession === id ? null : id;
  } else if (act === 'cancel-connect') {
    S.connect = null;
  } else if (act === 'delete-node') {
    if (!confirm('Eliminare il neurone e tutti i suoi collegamenti?')) return;
    await q(sb.from('nodes').delete().eq('id', id));
    S.sel = null; await loadNet({ keep: true }); return;
  } else if (act === 'delete-edge') {
    await q(sb.from('edges').delete().eq('id', id));
    S.sel = null; await loadNet({ keep: true }); return;
  } else if (act === 'delete-session') {
    if (!confirm('Eliminare questa lezione?')) return;
    await q(sb.from('sessions').delete().eq('id', id));
    S.focusSession = null; await loadNet({ keep: true }); return;
  }
  applyClasses(); render(); moveView();
});

// Vorschlag übernommen: Typ aus der Vorlage setzen
$('#panel').addEventListener('input', (e) => {
  if (e.target.name !== 'title' || e.target.form?.dataset.form !== 'new-node') return;
  const hit = [...S.nodes, ...S.template].find((x) => sameTitle(x.title, e.target.value));
  if (hit) e.target.form.elements.kind.value = hit.kind;
});

$('#panel').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target;
  const kind = f.dataset.form;
  const btn = $('button[type="submit"]', f);
  if (btn) btn.disabled = true;
  try {
    if (kind === 'new-node') {
      const { title, kind: type, notes, date } = formData(f);
      if (!title.trim()) return;
      if (date !== undefined) S.lessonDate = date;
      await logNode({ title, kind: type, notes: notes.trim() || null }, readVideos(f), date);
    } else if (kind === 'edit-node') {
      const { title, kind: type, notes } = formData(f);
      await q(sb.from('nodes').update({
        title: title.trim(), kind: type, notes: notes.trim() || null, videos: readVideos(f),
      }).eq('id', f.dataset.id));
      await loadNet({ keep: true }); toast('Salvato');
    } else if (kind === 'connect') {
      S.connect = { from: S.sel.id, label: formData(f).label.trim() };
      applyClasses(); render(); moveView();
    } else if (kind === 'edit-edge') {
      await q(sb.from('edges').update({ label: formData(f).label.trim() || null }).eq('id', f.dataset.id));
      await loadNet({ keep: true }); toast('Salvato');
    } else if (kind === 'new-session') {
      const fd = new FormData(f);
      const nodeIds = fd.getAll('n');
      await addSession(orNull({
        session_date: fd.get('session_date'), notes: fd.get('notes'), next_focus: fd.get('next_focus'),
      }), nodeIds);
    } else if (kind === 'student-name') {
      await q(sb.from('profiles').update(orNull(formData(f))).eq('id', S.studentId));
      await loadStudents(); toast('Salvato');
    }
  } catch (_) {
    // Fehler wurde schon als Toast gezeigt
  } finally {
    if (btn && btn.isConnected) btn.disabled = false;
  }
});
