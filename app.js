// BJJ-Netz – eine Map pro Schüler, dazu die Vorlage («Modello», student_id null), die nur der Trainer sieht
// Abgelaufener Login-Link: Supabase meldet das in der Adresse, bevor die Bibliothek sie aufräumt
const linkError = /error_code=|error=/.test(location.hash + location.search);
if (linkError) history.replaceState(null, '', location.pathname);
const sb = supabase.createClient(window.BJJ_CONFIG.url, window.BJJ_CONFIG.key);

const P = window.BJJ_place; // Farben, freie Plätze, Nebel (place.js)
const KINDS = {
  position:  { label: 'Posizione', size: 34 },
  uebergang: { label: 'Transizione', size: 20 },
  technik:   { label: 'Tecnica', size: 15 },
  konzept:   { label: 'Concetto', size: 18 },
};

const S = {
  me: null, students: [], studentId: null,
  map: 'student',     // 'student' | 'template'
  template: [],       // Neuronen der Vorlage, für Vorschläge
  pos: {},            // Plätze auf der Karte, vom Trainer frei gewählt
  colors: new Map(),  // Farbe je Eintrag, ergibt sich aus den Positionen
  spot: null,         // angetippte leere Stelle für den nächsten Eintrag
  lessonDate: null,   // zuletzt gewähltes Datum beim Eintragen
  nodes: [], edges: [], sessions: [],
  sel: null,          // { type: 'node' | 'edge', id }
  connect: null,      // { from, label }
  focusSession: null, // Session-ID, deren Neuronen leuchten
  loading: false,     // Map wird gerade neu geladen
  retry: null,        // nach einem Ladefehler: was «Riprova» tun soll
};
let cy = null, space = null;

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
const colorOf = (n) => `rgb(${P.COLORS[S.colors.get(n.id) ?? 0].hot})`;
const dot = (n) => `<span class="dot k-${n.kind}" style="--c:${colorOf(n)}"></span>`;
const today = () => new Date().toLocaleDateString('sv-SE'); // YYYY-MM-DD
const fmtDate = (d) => new Date(d + 'T00:00:00').toLocaleDateString('it-IT',
  { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' });
const countLabel = (n) => (n === 1 ? '1 tecnica' : `${n} tecniche`);
const sessionNodeIds = (s) => (s?.session_nodes || []).map((x) => x.node_id);
const safeUrl = (u) => {
  try { const x = new URL(u); return ['http:', 'https:'].includes(x.protocol) ? x.href : null; }
  catch { return null; }
};
function toast(msg, bad = false, action = null) {
  document.querySelectorAll('.toast').forEach((x) => x.remove());
  const t = document.createElement('div');
  t.className = 'toast' + (bad ? ' bad' : '');
  t.textContent = msg;
  t.setAttribute('role', bad ? 'alert' : 'status');
  if (action) {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'ghost sm'; b.textContent = action.label;
    b.addEventListener('click', () => { t.remove(); action.run(); });
    t.append(b);
  }
  document.body.append(t);
  setTimeout(() => t.remove(), bad || action ? 7000 : 3500);
}
const errText = (e) => (/fetch|network|load failed/i.test(e.message || '')
  ? 'Connessione assente. Controlla internet e riprova.' : (console.error(e), 'Qualcosa è andato storto. Riprova.'));
async function q(promise) {
  const { data, error } = await promise;
  if (error) { toast(errText(error), true); throw error; }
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
  const btn = $('#login-form button');
  btn.disabled = true;
  $('#login-msg').textContent = 'Invio…';
  const { error } = await sb.auth.signInWithOtp({
    email,
    // Nur bestehende Konten: neue Schüler lädt der Trainer ein
    options: { emailRedirectTo: location.origin + location.pathname, shouldCreateUser: false },
  });
  $('#login-msg').textContent = error
    ? (/after \d+ second/.test(error.message) ? 'Link già richiesto: controlla la posta o riprova tra un minuto.'
      : error.status === 429 ? 'Troppe richieste. Riprova più tardi.'
      : /signups not allowed/i.test(error.message) ? 'Questa e-mail non è abilitata. Chiedi al tuo istruttore.'
      : errText(error))
    : 'Link inviato! Controlla la tua casella di posta (anche lo spam) e apri il link.';
  setTimeout(() => { btn.disabled = false; }, error ? 0 : 60000);
});
$('#logout').addEventListener('click', () => sb.auth.signOut({ scope: 'local' }));
if (linkError) $('#login-msg').textContent = 'Link scaduto o già usato. Richiedine uno nuovo.';

let bootedFor = null;
sb.auth.onAuthStateChange((_event, session) => { setTimeout(() => boot(session), 0); });

async function boot(session) {
  // Abgemeldet oder anderes Konto: neu laden, damit nichts vom vorigen Nutzer stehen bleibt
  if (bootedFor && bootedFor !== session?.user.id) { location.reload(); return; }
  if (!session) { show('login'); return; }
  if (bootedFor) return;
  bootedFor = session.user.id;
  show('app');
  clearNet();
  try { await start(session); } catch (_) {
    bootedFor = null;
    failed(() => boot(session));
  }
}

async function start(session) {
  S.me = await q(sb.from('profiles').select('*').eq('id', session.user.id).single());
  $('#who').textContent = (S.me.full_name || S.me.email || '') + (isTrainer() ? ' · Istruttore' : '');
  S.map = isTrainer() && localStorage.getItem('bjj-map') === 'template' ? 'template' : 'student';
  if (isTrainer()) { await loadStudents(); await loadTemplate().catch(() => {}); }
  else S.studentId = S.me.id;
  renderSwitch();
  await loadNet();
}

async function loadTemplate() {
  S.template = await q(sb.from('nodes').select('*').is('student_id', null).order('title'));
}

function renderSwitch() {
  $('#map-switch').classList.toggle('hidden', !isTrainer());
  $('#map-switch').querySelectorAll('button').forEach((b) =>
    b.setAttribute('aria-pressed', String(b.dataset.map === S.map)));
  $('#student-select').classList.toggle('hidden', !isTrainer() || inTemplate() || !S.students.length);
  renderLegend();
  cy?.resize(); // die Kopfzeile kann höher geworden sein: sonst zielt das Antippen daneben
}
$('#map-switch').addEventListener('click', async (e) => {
  const map = e.target.closest('button')?.dataset.map;
  if (!map || map === S.map) return;
  const reload = inTemplate();
  S.map = map;
  S.lessonDate = null;
  localStorage.setItem('bjj-map', map);
  loadNo++; // ein noch laufendes Laden darf die neue Karte nicht füllen
  clearNet();
  renderSwitch();
  if (reload) await loadTemplate().catch(() => {});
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
  S.lessonDate = null;
  localStorage.setItem('bjj-student', S.studentId);
  loadNet();
});

// Zeitleiste unten im Bild
$('#graph-wrap').insertAdjacentHTML('beforeend', '<div id="timeline" class="hidden" role="group" aria-label="Lezioni nel tempo"></div>');

// ---------- Daten laden ----------
let loadNo = 0;
// Alte Map sofort ausräumen, damit nichts beim falschen Schüler gespeichert wird
function clearNet() {
  Object.assign(S, { nodes: [], edges: [], sessions: [], sel: null, connect: null, focusSession: null, loading: true, retry: null });
  Object.assign(S, { pos: {}, colors: new Map() });
  setSpot(null);
  stopReplay();
  parked.clear();
  $('#panel-dynamic').innerHTML = '';
  cy?.elements().remove();
  $('#timeline').classList.add('hidden');
  $('#empty').classList.add('hidden');
  $('#panel-tools').innerHTML = '';
  render();
}
function failed(retry) { Object.assign(S, { loading: false, retry }); render(); }

async function loadNet({ keep = false } = {}) {
  const no = ++loadNo;
  if (!keep) clearNet();
  const fresh = S.loading;
  let nodes = [], edges = [], sessions = [];
  if (hasMap()) {
    const owner = ownerId();
    const mine = (query) => (owner ? query.eq('student_id', owner) : query.is('student_id', null));
    try { [nodes, edges, sessions] = await Promise.all([
      q(mine(sb.from('nodes').select('*'))),
      q(mine(sb.from('edges').select('*'))),
      owner ? q(mine(sb.from('sessions').select('*, session_nodes(node_id)'))
        .order('session_date', { ascending: false }).order('created_at', { ascending: false })) : [],
    ]); } catch (err) {
      if (!fresh) throw err;
      if (no === loadNo) failed(() => loadNet());
      return;
    }
  }
  if (no !== loadNo) return; // inzwischen wurde eine andere Map gewählt
  Object.assign(S, { nodes, edges, sessions, loading: false, retry: null });
  if (S.focusSession && !sessions.some((x) => x.id === S.focusSession)) S.focusSession = null;
  if (S.sel?.type === 'node' && !nodeById(S.sel.id)) S.sel = null;
  if (S.sel?.type === 'edge' && !S.edges.some((e) => e.id === S.sel.id)) S.sel = null;
  const { pos, missing } = P.place(nodes, edges);
  S.pos = pos;
  drawGraph(fresh);
  // Einträge ohne Platz bekommen einen festen, sonst würden sie bei jeder Änderung springen
  if (isTrainer() && missing.length) savePlaces(missing).catch(() => {});
  render();
  renderTools();
}

// ---------- Netz zeichnen ----------
const STYLE = [
  { selector: 'node', style: {
    width: 'data(size)', height: 'data(size)', 'background-color': 'data(color)',
    label: 'data(label)', color: '#e6edf6', 'font-size': 'data(font)', 'text-opacity': 'data(show)',
    'text-valign': 'bottom', 'text-margin-y': 5, 'text-wrap': 'wrap', 'text-max-width': 'data(wrap)',
    'text-outline-color': '#05070d', 'text-outline-width': 2,
    'underlay-color': 'data(color)', 'underlay-padding': 5, 'underlay-opacity': 0.22, 'underlay-shape': 'ellipse',
    'transition-property': 'opacity, underlay-opacity, underlay-padding', 'transition-duration': '200ms',
  } },
  { selector: 'node[kind="position"]', style: {
    'background-fill': 'radial-gradient', 'background-gradient-stop-colors': 'data(shine)', 'background-gradient-stop-positions': '0 55 100',
  } },
  { selector: 'node[kind="uebergang"]', style: { 'background-color': '#0a101b', 'border-width': 'data(rim)', 'border-color': 'data(color)' } },
  { selector: 'node[kind="technik"]', style: { 'background-color': '#ffffff' } },
  { selector: 'node[kind="konzept"]', style: { shape: 'diamond' } },
  { selector: 'edge', style: {
    width: 'data(w)', 'line-color': '#ffffff', 'line-opacity': 'data(dim)', 'curve-style': 'straight',
    label: 'data(label)', 'font-size': 'data(font)', color: '#c3cede', 'text-opacity': 'data(show)', 'text-rotation': 'autorotate',
    'text-background-color': '#05070d', 'text-background-opacity': (e) => 0.8 * e.data('show'), 'text-background-padding': 2,
    'transition-property': 'opacity, line-opacity', 'transition-duration': '200ms',
  } },
  { selector: 'node.last', style: { color: '#ffffff', 'font-weight': 'bold', 'underlay-color': '#ffffff', 'underlay-opacity': 0.4, 'underlay-padding': 8 } },
  { selector: 'edge.last', style: { 'line-opacity': 0.95 } },
  { selector: 'node.active', style: { color: '#ffffff', 'font-weight': 'bold', 'underlay-opacity': 0.5, 'underlay-padding': 10 } },
  { selector: 'edge.active', style: {
    'line-opacity': 1, 'target-arrow-shape': 'triangle', 'target-arrow-color': '#ffffff', 'arrow-scale': 0.8, color: '#ffffff',
  } },
  { selector: '.faded', style: { opacity: 0.16 } },
  { selector: 'node.chosen', style: { 'outline-width': 2, 'outline-color': '#ffffff', 'outline-offset': 4 } },
  { selector: 'node.source', style: { 'outline-width': 3, 'outline-color': '#ffb27d', 'outline-style': 'dashed', 'outline-offset': 4 } },
];

// Farben und Nebel aus den Einträgen und ihren Plätzen ableiten
function paint() {
  S.colors = P.colors(S.nodes, S.edges, S.pos);
  space.setMap(P.clouds(S.nodes, S.pos, S.colors), P.COLORS);
}
const tint = (n) => {
  const { hot } = P.COLORS[S.colors.get(n.id)];
  return { color: `rgb(${hot})`, shine: `#ffffff rgb(${hot}) rgb(${hot.split(',').map((x) => Math.round(x * 0.55)).join(',')})` };
};

function drawGraph(fit) {
  space ||= window.BJJ_space($('#space'));
  paint();
  const els = [
    ...S.nodes.map((n) => ({
      group: 'nodes', position: { ...S.pos[n.id] },
      data: { id: n.id, label: n.title, kind: n.kind, ...tint(n), size: KINDS[n.kind]?.size || 15, rim: 4, font: 14, wrap: 130, show: 1 },
    })),
    ...S.edges.map((e) => ({
      group: 'edges',
      data: { id: e.id, source: e.source_id, target: e.target_id, label: e.label || '', font: 11, show: 0, w: 1.3, dim: 0.5 },
    })),
  ];
  if (!cy) {
    cy = cytoscape({ container: $('#graph'), style: STYLE, minZoom: 0.06, maxZoom: 3, wheelSensitivity: 0.3, autoungrabify: !isTrainer(), boxSelectionEnabled: false });
    bindGraph();
  }
  cy.stop();
  const view = { zoom: cy.zoom(), pan: { ...cy.pan() } };
  cy.elements().remove();
  cy.add(els);
  renderTimeline();
  cy.viewport(fit ? homeView() : view);
  syncSpace();
  $('#empty').innerHTML = inTemplate()
    ? 'Il modello è ancora vuoto.<br><span class="muted">Tocca un punto qualsiasi per aggiungere la prima posizione.</span>'
    : isTrainer() ? 'La mappa è ancora vuota.<br><span class="muted">Tocca un punto qualsiasi per aggiungere la prima posizione.</span>'
    : 'La mappa è ancora vuota.<br><span class="muted">Qui compaiono le tecniche fatte a lezione.</span>';
  $('#empty').classList.toggle('hidden', S.nodes.length > 0 || !hasMap());
  $('#fit').classList.toggle('hidden', !S.nodes.length);
  applyClasses();
}
const syncSpace = () => space?.setView({ zoom: cy.zoom(), pan: cy.pan() });

function applyClasses() {
  if (!cy) return;
  cy.elements().removeClass('faded active last source chosen');
  const inLesson = (s) => {
    const ns = cy.collection(sessionNodeIds(s).map((id) => cy.getElementById(id)));
    return ns.union(ns.edgesWith(ns));
  };
  inLesson(S.sessions[0]).addClass('last');
  let focus = null;
  if (S.sel?.type === 'node') {
    focus = cy.getElementById(S.sel.id).addClass('chosen').closedNeighborhood();
  } else if (S.sel?.type === 'edge') {
    const e = cy.getElementById(S.sel.id);
    focus = e.union(e.connectedNodes());
  } else if (S.focusSession) {
    focus = inLesson(S.sessions.find((x) => x.id === S.focusSession));
  }
  if (focus && focus.length) {
    cy.elements().addClass('faded');
    focus.removeClass('faded').addClass('active');
  }
  if (S.connect) cy.getElementById(S.connect.from).addClass('source');
  markTimeline();
  rescale();
}

// Monde und Schrift bleiben auch herausgezoomt erkennbar; Namen erscheinen, sobald Platz ist
const BIG_NET = 30;
function rescale() {
  const z = cy.zoom(), big = S.nodes.length > BIG_NET;
  cy.batch(() => {
    cy.nodes().forEach((n) => {
      const size = KINDS[n.data('kind')]?.size || 15;
      const on = n.hasClass('active') || (n.hasClass('last') && !cy.$('.active').length);
      const font = Math.max(14, (on ? 11.5 : 10.5) / z);
      const px = Math.max(size, size * (cy.width() < 600 && S.nodes.length <= 25 ? 0.65 : 0.42) / z);
      n.data({ size: px, rim: px * 0.2, font, wrap: font * 9, show: on || z >= 0.72 || (!big && z >= 0.5) || n.data('kind') === 'position' ? 1 : 0 });
    });
    declutter(z);
    cy.edges().forEach((e) => {
      const on = e.hasClass('active'), last = e.hasClass('last');
      e.data({ w: (on || last ? 2.4 : 1.2) / Math.min(1, z) * Math.min(1, Math.max(0.5, z)), dim: big ? 0.22 : 0.5,
        font: Math.max(11, 9.5 / z), show: on && (z >= 0.45 || S.sel?.type === 'edge') ? 1 : 0 });
    });
  });
}

// Namen, die sich herausgezoomt überdecken würden, ausblenden (im Panel stehen sie ohnehin)
function declutter(z) {
  const box = (x, y, w, h) => ({ x1: x - w / 2, x2: x + w / 2, y1: y, y2: y + h });
  const taken = [];
  const rank = (n) => (n.hasClass('chosen') ? 0 : n.hasClass('active') ? 1 : n.hasClass('last') ? 2 : n.data('kind') === 'position' ? 3 : 4);
  cy.nodes().filter((n) => n.data('show') === 1).sort((a, b) => rank(a) - rank(b)).forEach((n) => {
    const { font, wrap, size, label } = n.data(), { x, y } = n.position();
    const w = label.length * font * 0.55, b = box(x, y + size / 2 + 4, Math.min(w, wrap), Math.ceil(w / wrap) * font * 1.15);
    if (rank(n) && taken.some((t) => b.x1 < t.x2 && b.x2 > t.x1 && b.y1 < t.y2 && b.y2 > t.y1)) n.data('show', 0);
    else taken.push(b);
  });
}

// Höhe, die Legende und Zeitleiste unten im Bild verdecken
function bottomInset() {
  const bottom = $('#graph').getBoundingClientRect().bottom;
  return ['#legend', '#timeline'].reduce((m, id) => {
    const b = $(id).getBoundingClientRect();
    return b.height && b.top > bottom - 200 && b.top < bottom ? Math.max(m, bottom - b.top) : m;
  }, 0);
}
const topInset = () => Math.max(0, $('#app header').getBoundingClientRect().bottom - $('#graph').getBoundingClientRect().top);
// Ausschnitt, der den Kasten zwischen Kopfzeile und Zeitleiste zeigt
function viewForBox(bb, maxZoom) {
  const top = topInset(), w = cy.width(), h = cy.height() - bottomInset() - top;
  const pad = w < 600 ? 14 : 36;
  const zoom = Math.max(cy.minZoom(), Math.min(maxZoom, (w - 2 * pad) / (bb.w || 1), (h - 2 * pad) / (bb.h || 1)));
  return { zoom, pan: { x: w / 2 - zoom * (bb.x1 + bb.w / 2), y: top + h / 2 - zoom * (bb.y1 + bb.h / 2) } };
}
const viewFor = (eles, maxZoom) => viewForBox(eles.boundingBox({ includeLabels: false, includeUnderlays: false }), maxZoom);
// Startansicht: alles, was auf der Karte liegt, mit etwas Rand für die Namen
function homeView() {
  const ps = Object.values(S.pos);
  if (!ps.length) return viewForBox({ x1: -300, y1: -200, w: 600, h: 400 }, 1);
  const x1 = Math.min(...ps.map((p) => p.x)) - 70, y1 = Math.min(...ps.map((p) => p.y)) - 40;
  const x2 = Math.max(...ps.map((p) => p.x)) + 70, y2 = Math.max(...ps.map((p) => p.y)) + 70;
  return viewForBox({ x1, y1, w: x2 - x1, h: y2 - y1 }, 1.1);
}
const goHome = () => { const v = homeView(); cy.stop().animate({ zoom: v.zoom, pan: v.pan }, { duration: 350 }); };
$('#graph-wrap').insertAdjacentHTML('beforeend', '<button type="button" id="fit" class="ghost sm hidden" aria-label="Tutta la mappa">Tutta la mappa</button>');
$('#fit').addEventListener('click', () => { if (cy) goHome(); });

// ---------- Frei platzieren (nur Trainer) ----------
function setSpot(p) {
  S.spot = p;
  space?.setSpot(p);
  const note = $('#spot-note');
  if (note) note.textContent = spotText();
}
const spotText = () => (S.spot ? 'Va nel punto scelto sulla mappa.'
  : 'Tocca un punto vuoto della mappa per scegliere dove metterla. Poi puoi sempre trascinarla.');

async function savePlaces(ids) {
  const jobs = ids.map((id) => [id, S.pos[id]]);
  jobs.forEach(([id, p]) => { const n = nodeById(id); if (n) Object.assign(n, { pos_x: p.x, pos_y: p.y }); });
  for (let i = 0; i < jobs.length; i += 8) {
    await Promise.all(jobs.slice(i, i + 8).map(([id, p]) => q(sb.from('nodes').update({ pos_x: p.x, pos_y: p.y }).eq('id', id))));
  }
}
async function moveNode(id, to, undoable = true) {
  const from = S.pos[id];
  const put = (p) => {
    if (!S.pos[id]) return; // inzwischen eine andere Karte
    S.pos[id] = p;
    const el = cy.getElementById(id);
    el.position({ ...p });
    paint();
    cy.batch(() => S.nodes.forEach((n) => cy.getElementById(n.id).data(tint(n))));
    rescale();
  };
  put(to);
  try { await savePlaces([id]); } catch (_) { put(from); const n = nodeById(id); if (n) Object.assign(n, { pos_x: from.x, pos_y: from.y }); return; }
  if (undoable) toast('Spostata', false, { label: 'Annulla', run: () => { if (S.pos[id]) moveNode(id, from, false); } });
}

// Zur Auswahl fahren, ohne Auswahl (oder beim Verbinden) alles zeigen
function moveView() {
  if (!cy || !S.nodes.length || $('#new-session')?.open) return;
  const active = cy.elements('.active');
  if (active.length && !S.connect && cy.zoom() >= 0.5) { // schon gut lesbar: nur bewegen, wenn etwas aus dem Bild fällt
    const b = active.renderedBoundingBox({ includeLabels: false, includeUnderlays: false });
    if (b.x1 >= 0 && b.y1 >= topInset() && b.x2 <= cy.width() && b.y2 <= cy.height() - bottomInset()) return;
  }
  const v = S.connect || !active.length ? homeView() : viewFor(active, 1.1);
  cy.stop().animate({ zoom: v.zoom, pan: v.pan }, { duration: 350 });
}

// ---------- Zeitleiste: die Lektionen in ihrer Reihenfolge ----------
let replay = null;
function stopReplay() {
  clearTimeout(replay); replay = null;
  const b = $('#timeline [data-tl="play"]');
  if (b) b.textContent = 'Rivedi';
}
function renderTimeline() {
  const t = $('#timeline');
  t.classList.toggle('hidden', inTemplate() || !S.sessions.length);
  t.innerHTML = `${S.sessions.length > 1 ? `<button type="button" class="ghost" data-tl="play">${replay ? 'Pausa' : 'Rivedi'}</button>` : ''}
    <div class="dates">${[...S.sessions].reverse().map((s) =>
      `<button type="button" data-tl="${s.id}" aria-label="Lezione di ${fmtDate(s.session_date)}">${new Date(s.session_date + 'T00:00:00').toLocaleDateString('it-IT', { day: 'numeric', month: 'short' })}</button>`).join('')}</div>
    ${isTrainer() ? '<button type="button" data-tl="add">Aggiungi lezione</button>' : ''}`;
}
function markTimeline() {
  const on = S.focusSession || (S.sel ? null : S.sessions[0]?.id);
  $('#timeline').querySelectorAll('.dates button').forEach((b) => {
    const hit = b.dataset.tl === on;
    if (hit && b.getAttribute('aria-pressed') !== 'true') {
      const row = b.parentElement;
      row.scrollLeft = b.offsetLeft - row.offsetLeft - (row.clientWidth - b.offsetWidth) / 2;
    }
    b.setAttribute('aria-pressed', String(hit));
  });
}
function showLesson(id) {
  S.sel = null; S.connect = null; S.focusSession = id;
  applyClasses(); render(); moveView();
  $('#panel').scrollTop = 0;
}
$('#timeline').addEventListener('click', (e) => {
  const what = e.target.closest('[data-tl]')?.dataset.tl;
  if (!what) return;
  if (what === 'add') {
    stopReplay();
    S.focusSession = null; S.connect = null;
    const d = $('#new-session');
    d.open = true;
    applyClasses(); render();
    d.scrollIntoView({ block: 'start' });
    return;
  }
  if (what !== 'play') { stopReplay(); showLesson(what); return; }
  if (replay) { stopReplay(); return; }
  const ids = S.sessions.map((s) => s.id).reverse();
  e.target.textContent = 'Pausa';
  const step = (i) => {
    showLesson(ids[i]);
    replay = setTimeout(() => (i + 1 < ids.length ? step(i + 1) : stopReplay()), 1800);
  };
  step(0);
});

function bindGraph() {
  cy.on('tap', stopReplay);
  cy.on('tap', 'node', async (e) => {
    const id = e.target.id();
    if (S.connect) {
      const { from, label } = S.connect;
      S.connect = null;
      if (from !== id) await addEdge(from, id, label)
        .catch(() => loadNet({ keep: true })).catch(() => { applyClasses(); render(); });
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
    if (!sessForm?.open) $('#panel').scrollTop = 0;
  });
  cy.on('tap', 'edge', (e) => {
    S.sel = { type: 'edge', id: e.target.id() };
    S.focusSession = null; S.connect = null;
    applyClasses(); render();
    $('#panel').scrollTop = 0;
  });
  cy.on('tap', (e) => {
    if (e.target !== cy) return;
    const pick = isTrainer() && hasMap() && !S.loading && !S.connect && !$('#new-session')?.open;
    S.sel = null; S.focusSession = null; S.connect = null;
    applyClasses(); render();
    if (!pick) { if (!isTrainer()) moveView(); return; }
    setSpot({ x: Math.round(e.position.x), y: Math.round(e.position.y) });
    const d = $('#new-node');
    d.open = true;
    d.scrollIntoView({ block: 'start' });
    if (matchMedia('(pointer: fine)').matches) $('[name="title"]', d).focus({ preventScroll: true });
  });
  cy.on('dragfree', 'node', (e) => {
    const { x, y } = e.target.position();
    moveNode(e.target.id(), { x: Math.round(x), y: Math.round(y) });
  });
  cy.on('zoom', rescale);
  cy.on('viewport resize', syncSpace);
  let width = cy.width();
  window.addEventListener('resize', () => {
    cy.resize(); space.resize(); syncSpace();
    if (cy.width() === width) return;
    width = cy.width(); // Handy gedreht oder Fenster verändert: neu einpassen
    const active = cy.elements('.active');
    cy.viewport(active.length && !S.connect ? viewFor(active, 1.1) : homeView());
  });
}

function renderLegend() {
  $('#legend').innerHTML =
    Object.entries(KINDS).map(([k, v]) => `<span class="k-${k}">${v.label}</span>`).join('') +
    (inTemplate() ? '' : '<span class="last">Ultima lezione</span>');
}

// ---------- Schreiben (nur Trainer) ----------
async function addNode(fields, at) {
  const node = await q(sb.from('nodes').insert({ ...fields, student_id: ownerId(), pos_x: at.x, pos_y: at.y }).select().single());
  S.sel = { type: 'node', id: node.id };
  return node;
}

// Text ergänzen, ohne ihn bei einem zweiten Versuch zu verdoppeln
const joinText = (a, b) => (a && b ? (`\n${a}\n`.includes(`\n${b}\n`) ? a : a + '\n' + b) : a || b || null);

// Technik eintragen: neu anlegen oder die vorhandene ergänzen, auf Wunsch gleich in die Lektion des Tages
async function logNode({ title, kind, notes }, videos, date) {
  // Schüler und Lektionen vor dem ersten Warten festhalten: die Auswahl kann inzwischen wechseln
  const owner = ownerId();
  // Ohne gewählte Stelle: neben das gerade Ausgewählte, sonst in die Mitte der Karte
  const taken = Object.values(S.pos);
  const at = S.spot || P.freeSpot(taken, (S.sel?.type === 'node' && S.pos[S.sel.id]) || P.middle(taken));
  const lesson = date ? await findLesson(owner, date) : null;
  let old = S.nodes.find((n) => sameTitle(n.title, title));
  if (!old) { // vielleicht bei einem abgebrochenen Versuch schon gespeichert
    const same = sb.from('nodes').select('*').eq('title', title.trim());
    [old] = await q(owner ? same.eq('student_id', owner) : same.is('student_id', null));
  }
  if (ownerId() !== owner) throw new Error('Map gewechselt');
  let id = old?.id;
  if (old) {
    const merged = [...videosOf(old), ...videos.filter((v) => !videosOf(old).some((x) => x.url === v.url))];
    if (merged.length > MAX_VIDEOS) { toast(`Massimo ${MAX_VIDEOS} video per tecnica.`, true); return; }
    if (notes || videos.length) {
      await q(sb.from('nodes').update({
        notes: joinText(old.notes, notes), videos: merged,
      }).eq('id', id));
    }
    S.sel = { type: 'node', id };
  } else {
    id = (await addNode({ title: title.trim(), kind, notes, videos }, at)).id;
  }
  if (date) {
    const s = lesson
      || await q(sb.from('sessions').insert({ student_id: owner, session_date: date }).select().single());
    if (!sessionNodeIds(s).includes(id)) {
      await q(sb.from('session_nodes').insert({ session_id: s.id, node_id: id }));
    }
  }
  if (ownerId() !== owner) { toast('Salvato'); return; }
  S.focusSession = null; S.sel = null; sentForm = 'new-node:';
  setSpot(null);
  await loadNet({ keep: true });
  // Formular im Blick behalten: meistens folgt gleich die nächste Technik
  $('#new-node')?.scrollIntoView({ block: 'start' });
  if (matchMedia('(pointer: fine)').matches) $('#new-node [name="title"]')?.focus();
  const here = cy.getElementById(id);
  if (here.length) {
    const p = here.renderedPosition();
    if (p.x < 20 || p.y < topInset() + 20 || p.x > cy.width() - 20 || p.y > cy.height() - bottomInset() - 20) goHome();
  }
  toast(old ? `«${old.title}» era già nella mappa: aggiornata` : `«${title.trim()}» aggiunta`);
}

async function addEdge(from, to, label) {
  const exists = S.edges.some((e) =>
    (e.source_id === from && e.target_id === to) || (e.source_id === to && e.target_id === from));
  if (exists) { toast('Questo collegamento esiste già.', true); applyClasses(); render(); return; }
  const owner = ownerId();
  const edge = await q(sb.from('edges')
    .insert({ student_id: ownerId(), source_id: from, target_id: to, label: label || null }).select().single());
  if (ownerId() !== owner) { toast('Collegato'); return; }
  S.sel = { type: 'edge', id: edge.id };
  await loadNet({ keep: true });
  toast('Collegato');
}

// Lektion des Tages, auch wenn sie auf dem Bildschirm noch fehlt
async function findLesson(owner, date) {
  return S.sessions.find((x) => x.session_date === date)
    || (await q(sb.from('sessions').select('*, session_nodes(node_id)').eq('student_id', owner).eq('session_date', date)))[0];
}

async function addSession(fields, nodeIds) {
  const owner = ownerId();
  // Pro Tag eine Lektion: gibt es sie schon (z. B. durch eine eingetragene Technik), wird sie ergänzt
  const old = await findLesson(owner, fields.session_date);
  if (ownerId() !== owner) throw new Error('Map gewechselt');
  let s = old;
  if (!old) {
    s = await q(sb.from('sessions').insert({ ...fields, student_id: owner }).select().single());
  } else if (fields.notes || fields.next_focus) {
    await q(sb.from('sessions').update({
      notes: joinText(old.notes, fields.notes), next_focus: joinText(old.next_focus, fields.next_focus),
    }).eq('id', old.id));
  }
  const add = nodeIds.filter((id) => !sessionNodeIds(old).includes(id));
  if (add.length) {
    await q(sb.from('session_nodes').insert(add.map((node_id) => ({ session_id: s.id, node_id }))));
  }
  if (ownerId() !== owner) { toast('Salvato'); return; }
  S.sel = null; S.focusSession = null; sentForm = 'new-session:';
  await loadNet({ keep: true });
  toast(old ? 'Lezione aggiornata' : 'Lezione salvata');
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
  if (fd.getAll('video_url').some((u) => u.trim() && !safeUrl(u.trim()))) {
    toast('Il link di un video non è valido: deve iniziare con https://', true);
    throw new Error('Ungültiger Videolink');
  }
  return fd.getAll('video_url').map((u, i) => ({ url: safeUrl(u.trim()), label: labels[i].trim() })).filter((v) => v.url);
}

// ---------- Panel (Auswahl, letzte Stunde, Verlauf) ----------
function chipNode(id, extra = '') {
  const n = nodeById(id);
  if (!n) return '';
  return `<button class="chip" data-act="select-node" data-id="${n.id}">
    ${dot(n)}${h(n.title)}${extra}</button>`;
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
    <div class="kicker">${dot(n)}${k.label || ''}</div>
    <h3>${h(n.title)}</h3>
    ${n.notes ? `<p class="text">${h(n.notes)}</p>` : ''}
    ${videos.length ? `<ul class="videos">${videos.map((v, i) =>
      `<li><a href="${h(safeUrl(v.url))}" target="_blank" rel="noopener">▶ ${h(v.label || (videos.length > 1 ? `Guarda il video ${i + 1}` : 'Guarda il video'))}</a></li>`).join('')}</ul>` : ''}
    ${links.length ? `<div class="kicker" style="margin-top:.6rem">Collegato a</div><div class="chips">${links.map((e) => {
      const other = e.source_id === n.id ? e.target_id : e.source_id;
      const arrow = e.source_id === n.id ? '→' : '←';
      return chipNode(other, e.label ? ` <i>${arrow} ${h(e.label)}</i>` : ` <i>${arrow}</i>`);
    }).join('')}</div>` : ''}
    ${practiced.length ? `<div class="kicker" style="margin-top:.6rem">Allenata il</div><div class="chips">${practiced.map((s) =>
      `<button class="chip" data-act="focus-session" data-id="${s.id}">${fmtDate(s.session_date)}</button>`).join('')}</div>` : ''}
  </div>`;
  if (isTrainer()) {
    html += `<form class="card" data-form="connect" data-id="${n.id}">
      <h3>Collega</h3>
      <label>Etichetta (facoltativa)</label>
      <input name="label" placeholder="es. porta a, contrattacco, setup">
      <div class="row"><button type="submit">Scegli la tecnica da collegare</button></div>
    </form>
    <details class="card"><summary>Modifica</summary>
      <form data-form="edit-node" data-id="${n.id}">
        <label>Nome</label><input name="title" required value="${h(n.title)}">
        <label>Tipo</label><select name="kind">${kindOptions(n.kind)}</select>
        <label>Note</label><textarea name="notes">${h(n.notes)}</textarea>
        ${videoFields(videos)}
        <div class="row">
          <button type="submit">Salva</button>
          <button type="button" class="danger" data-act="delete-node" data-id="${n.id}">Elimina tecnica</button>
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
  if (S.loading) { p.innerHTML = '<p class="muted">Carico…</p>'; return; }
  if (S.retry) {
    p.innerHTML = `<div class="card"><h3>Caricamento non riuscito</h3><p>Controlla la connessione e riprova.</p>
      <button data-act="retry">Riprova</button></div>`;
    return;
  }
  if (isTrainer() && !inTemplate() && !S.students.length) {
    p.innerHTML = `<div class="card"><h3>Ancora nessun allievo</h3>
      <p>Gli allievi entrano solo su invito. Appena un allievo è invitato,
      compare nella selezione in alto e puoi costruire la sua mappa.</p></div>`;
    return;
  }
  let html = '';
  if (S.connect) {
    html += `<div class="banner">Ora tocca nella mappa la tecnica da collegare.
      <button class="ghost sm" data-act="cancel-connect">Annulla</button></div>`;
  }
  if (S.sel?.type === 'node' && nodeById(S.sel.id)) html += nodeBlock(nodeById(S.sel.id));
  else if (S.sel?.type === 'edge') {
    const e = S.edges.find((x) => x.id === S.sel.id);
    if (e) html += edgeBlock(e);
  } else if (S.focusSession) {
    html += sessionBlock(S.sessions.find((s) => s.id === S.focusSession), 'Lezione');
  } else if (inTemplate()) {
    html += `<div class="card"><h3>Modello</h3><p class="muted">La tua mappa di riferimento: la vedi solo tu.
      Tocca una tecnica per note e video. I nomi ti vengono suggeriti quando compili la mappa di un allievo.</p></div>`;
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
        <span>${fmtDate(s.session_date)}</span><span class="muted">${countLabel(sessionNodeIds(s).length)}</span>
      </button>`).join('')}</div>`;
  }
  // Halb fertige Bearbeitungen merken, auch wenn man zwischendurch etwas anderes antippt
  parked.delete(sentForm);
  readDrafts(p).forEach((d) => (d.dirty ? parked.set(d.key, d) : parked.delete(d.key)));
  p.innerHTML = html;
  writeDrafts(p, [...parked.values()]);
  linkLabels(p);
}

// Beschriftungen mit ihren Feldern verbinden (Vorlesefunktion, Antippen)
let fieldNo = 0;
function linkLabels(root) {
  root.querySelectorAll('label:not([for])').forEach((l) => {
    const x = l.nextElementSibling;
    if (!x?.matches('input, select, textarea')) return;
    x.id ||= 'f' + (++fieldNo);
    l.htmlFor = x.id;
  });
}

// ---------- Trainer-Werkzeuge ----------
function kindOptions(sel) {
  return Object.entries(KINDS).map(([k, v]) =>
    `<option value="${k}" ${k === sel ? 'selected' : ''}>${v.label}</option>`).join('');
}

// Angefangene Eingaben über das Neuzeichnen retten (ausser im gerade abgeschickten Formular)
const parked = new Map();
let sentForm = null, sentFields = ''; // wer während des Speicherns weitertippt, verliert nichts
const snapshot = (f) => JSON.stringify([...new FormData(f)]);
const formKey = (f) => `${f.dataset.form}:${f.dataset.id || ''}`;
const isDirty = (x) => (x.type === 'checkbox' ? x.checked !== x.defaultChecked
  : x.tagName === 'SELECT' ? [...x.options].some((o) => o.selected !== o.defaultSelected) : x.value !== x.defaultValue);
function readDrafts(t) {
  return [...t.querySelectorAll('form')].filter((f) => formKey(f) !== sentForm || snapshot(f) !== sentFields).map((f) => {
    const named = [...f.elements].filter((x) => x.name);
    return {
      key: formKey(f), open: f.closest('details')?.open, dirty: named.some(isDirty),
      fields: named.map((x) => ({ name: x.name, value: x.value, checked: x.checked })),
    };
  });
}
function writeDrafts(t, drafts) {
  drafts.forEach((d) => {
    const f = [...t.querySelectorAll('form')].find((x) => formKey(x) === d.key);
    if (!f) return;
    if (f.closest('details')) f.closest('details').open = d.open;
    if (!d.dirty) return;
    const seen = {};
    d.fields.forEach((x) => {
      const same = [...f.elements].filter((y) => y.name === x.name);
      if (x.name === 'n') { const box = same.find((y) => y.value === x.value); if (box) box.checked = x.checked; return; }
      const el = same[seen[x.name] = (seen[x.name] ?? -1) + 1];
      if (el) el.value = x.value;
      if (x.value) el?.closest('.video-row')?.classList.remove('hidden');
    });
  });
}
// App blieb über Nacht offen: unberührte Datumsfelder auf heute stellen
let shownDay = today();
document.addEventListener('visibilitychange', () => {
  if (document.hidden || shownDay === today()) return;
  document.querySelectorAll('#panel-tools input[type="date"]').forEach((x) => {
    if (x.value === shownDay) x.value = today();
  });
  shownDay = today();
});

function renderTools() {
  const t = $('#panel-tools');
  const drafts = readDrafts(t);
  if (!isTrainer() || !hasMap()) { t.innerHTML = ''; return; }
  const student = S.students.find((s) => s.id === S.studentId);
  const sorted = [...S.nodes].sort((a, b) => a.title.localeCompare(b.title, 'de'));
  const suggestions = [...S.nodes, ...S.template.filter((x) => !S.nodes.some((n) => sameTitle(n.title, x.title)))]
    .map((n) => n.title).sort((a, b) => a.localeCompare(b, 'it'));
  const newNode = `
    <details class="card" id="new-node" open><summary>${inTemplate() ? 'Aggiungi nel modello' : 'Aggiungi alla mappa'}</summary>
      <form data-form="new-node">
        <p id="spot-note" class="muted">${spotText()}</p>
        <label>Nome</label>
        <input name="title" required list="titles" autocomplete="off" placeholder="es. Armbar dalla guardia chiusa">
        <datalist id="titles">${suggestions.map((x) => `<option value="${h(x)}"></option>`).join('')}</datalist>
        <label>Tipo</label><select name="kind">${kindOptions('technik')}</select>
        <label>Note</label><textarea name="notes" placeholder="Dettagli, a cosa fare attenzione…"></textarea>
        ${videoFields()}
        ${inTemplate() ? '' : `<label>Fatta nella lezione del <span class="muted">(vuoto = nessuna lezione)</span></label>
        <input name="date" type="date" value="${S.lessonDate ?? today()}">`}
        <div class="row"><button type="submit">Aggiungi</button></div>
      </form>
    </details>`;
  if (inTemplate()) { t.innerHTML = newNode; writeDrafts(t, drafts); linkLabels(t); return; }
  t.innerHTML = newNode + `
    <details class="card" id="new-session"><summary>Note e obiettivo della lezione</summary>
      <form data-form="new-session">
        <label>Data</label><input name="session_date" type="date" required value="${today()}">
        <label>Cosa abbiamo fatto?</label><textarea name="notes"></textarea>
        <label>Obiettivo per la prossima volta</label><textarea name="next_focus"></textarea>
        <label>Tecniche allenate <span class="muted">(o toccale nella mappa)</span></label>
        <div class="checklist">${sorted.length ? sorted.map((n) =>
          `<label><input type="checkbox" name="n" value="${n.id}">${dot(n)}${h(n.title)}</label>`
        ).join('') : '<span class="muted">Ancora nessuna tecnica</span>'}</div>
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
  writeDrafts(t, drafts);
  linkLabels(t);
}

// ---------- Klicks & Formulare im Panel ----------
const formData = (f) => Object.fromEntries(new FormData(f).entries());
const orNull = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v === '' ? null : v]));

// Wer in ein Formular tippt, will nicht, dass „Rivedi“ weiterläuft
$('#panel').addEventListener('focusin', (e) => { if (e.target.form) stopReplay(); });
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
  stopReplay();
  if (act === 'retry') { const again = S.retry; clearNet(); again?.(); return; }
  if (act === 'select-node') {
    S.sel = { type: 'node', id }; S.focusSession = null;
    $('#panel').scrollTop = 0;
  } else if (act === 'focus-session') {
    S.sel = null; S.focusSession = S.focusSession === id ? null : id;
    $('#panel').scrollTop = 0;
  } else if (act === 'cancel-connect') {
    S.connect = null;
  } else if (act === 'delete-node') {
    const used = S.sessions.filter((s) => sessionNodeIds(s).includes(id)).length;
    if (!confirm('Eliminare la tecnica con note, video e collegamenti?'
      + (used ? ` Sparirà anche da ${used === 1 ? '1 lezione' : used + ' lezioni'}.` : ''))) return;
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
  if (document.activeElement === document.body) $('#panel-dynamic').focus({ preventScroll: true });
});

// Vorschlag übernommen: Typ aus der Vorlage setzen
$('#panel').addEventListener('input', (e) => {
  const f = e.target.form;
  if (f?.dataset.form !== 'new-node') return;
  if (e.target.name === 'kind') { delete f.dataset.auto; return; }
  if (e.target.name !== 'title') return;
  const hit = [...S.nodes, ...S.template].find((x) => sameTitle(x.title, e.target.value));
  if (hit) { f.elements.kind.value = hit.kind; f.dataset.auto = '1'; }
  else if (f.dataset.auto) { f.elements.kind.value = 'technik'; delete f.dataset.auto; }
});

let saving = false; // immer nur ein Speichern gleichzeitig
$('#panel').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target;
  const kind = f.dataset.form;
  if (saving) { toast('Sto ancora salvando…'); return; }
  saving = true;
  sentFields = snapshot(f);
  const btn = $('button[type="submit"]', f);
  if (btn) btn.disabled = true;
  try {
    if (kind === 'new-node') {
      const { title, kind: type, notes, date } = formData(f);
      if (!title.trim()) return;
      if (date !== undefined) S.lessonDate = date === today() ? null : date;
      await logNode({ title, kind: type, notes: notes.trim() || null }, readVideos(f), date);
    } else if (kind === 'edit-node') {
      const { title, kind: type, notes } = formData(f);
      if (!title.trim()) { toast('Scrivi un nome.', true); return; }
      const self = nodeById(f.dataset.id);
      if (!sameTitle(title, self?.title || '') && S.nodes.some((n) => n !== self && sameTitle(n.title, title))) {
        toast(`«${title.trim()}» c’è già in questa mappa.`, true); return;
      }
      await q(sb.from('nodes').update({
        title: title.trim(), kind: type, notes: notes.trim() || null, videos: readVideos(f),
      }).eq('id', f.dataset.id));
      sentForm = formKey(f);
      await loadNet({ keep: true }); moveView(); toast('Salvato');
    } else if (kind === 'connect') {
      S.connect = { from: S.sel.id, label: formData(f).label.trim() };
      sentForm = formKey(f);
      applyClasses(); render(); moveView();
      $('#panel').scrollTop = 0;
    } else if (kind === 'edit-edge') {
      await q(sb.from('edges').update({ label: formData(f).label.trim() || null }).eq('id', f.dataset.id));
      sentForm = formKey(f);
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
    // Fehler wurde schon als Toast gezeigt. Stand der Datenbank holen, Eingaben stehen lassen
    sentForm = null;
    if (['new-node', 'new-session'].includes(kind)) await loadNet({ keep: true }).catch(() => {});
  } finally {
    saving = false; sentForm = null;
    if (btn && btn.isConnected) btn.disabled = false;
  }
});
