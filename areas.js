// Planeten der Karte: sechs Bereiche, dazu die Zuordnung einer Technik zu ihrem Bereich
(() => {
  const AREAS = {
    in_piedi:  { label: 'In piedi',  rgb: '168,124,28', hot: '250,214,110', ink: '#fff0bf' },
    guardia:   { label: 'Guardia',   rgb: '22,150,146', hot: '130,235,214', ink: '#b9fff2' },
    passaggi:  { label: 'Passaggi',  rgb: '196,82,30',  hot: '255,176,104', ink: '#ffd9b8' },
    controllo: { label: 'Controllo', rgb: '104,72,176', hot: '196,168,255', ink: '#e4d8ff' },
    schiena:   { label: 'Schiena',   rgb: '178,32,92',  hot: '255,132,164', ink: '#ffd0e0' },
    gambe:     { label: 'Gambe',     rgb: '28,92,158',  hot: '140,200,250', ink: '#cfe6ff' },
  };

  const norm = (v) => String(v ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[’‘`´]/g, "'").replace(/[‐-―]/g, '-').replace(/\s+/g, ' ').trim();

  // Alle Titel der Vorlage (build_nogi_net.py)
  const TITLES = {
    in_piedi: `In piedi|Clinch|Front headlock|Single leg|Double leg|Body lock takedown|Ghigliottina|High elbow guillotine|
      Arm-in guillotine|D’Arce|Anaconda|Japanese necktie|Peruvian necktie`,
    guardia: `Guardia chiusa|Rubber guard|Guardia seduta|Butterfly guard|Half butterfly|Mezza guardia|Knee shield|Deep half|
      De La Riva|Reverse De La Riva|K-guard|Dogfight|Lockdown|Shin-to-shin|Triangolo|Omoplata|Tarikoplata|Baratoplata|Gogoplata|
      Kimura sweep|Scissor sweep|Hip bump sweep|Flower sweep|Double ankle sweep|Muscle sweep|Omoplata sweep|Butterfly sweep|
      Sumi gaeshi|Shoulder crunch sweep|Wrestle-up|Arm drag|Old school sweep|Knee tap sweep|John Wayne sweep|Electric chair|
      Homer Simpson sweep|Waiter sweep|Tripod sweep|Sickle sweep|Overhead sweep`,
    passaggi: `Headquarters|Knee cut|Toreando|Leg drag|Over-under pass|Body lock pass|
      Percentuali di riuscita: sweep, passaggi e takedown`,
    controllo: `Controllo laterale|Kesa gatame|Nord-sud|Knee on belly|Monta|S-mount|Monta tecnica|Armbar|Kimura|Americana|
      Triangolo laterale|Arm triangle|North-south choke|Von Flue choke|Ezekiel no-gi|Buggy choke|Bicep slicer|Wrist lock|
      Top finalizzazioni no-gi`,
    schiena: `Schiena|Schiena in piedi|Tartaruga|Crucifix|Truck|RNC|Rear triangle|Twister|Banana split|Berimbolo|Kiss of the dragon`,
    gambe: `Guardia X|Single leg X|Outside ashi|Saddle|50/50|Backside 50/50|Straight ankle lock|Aoki lock|Heel hook interno|
      Heel hook esterno|Kneebar|Toe hold|Estima lock|Calf slicer|X-guard sweep|X-guard overhead sweep|SLX stand-up sweep|50/50 sweep`,
  };
  const BY_TITLE = new Map(Object.entries(TITLES).flatMap(([k, v]) => v.split('|').map((t) => [norm(t), k])));

  // Passagen zuerst: «Passaggio della mezza guardia» ist kein Guard-Spiel
  const PASS = /\bpass(aggi|are|ing|age|agem|ar)?\w*\b|toreand|bullfighter|knee (cut|slice)|leg drag|\bhq\b|headquarters|over[ -/]?under|back ?step|stack(ing)?\b|\blong step/;
  const KEEP = /(difes|difend|ritenzion|retention|recuper|recover|reposi|contro il|contro i )/;
  // Positionen: sie entscheiden vor der Technik
  const POSITIONS = [
    ['gambe', /ashi|saddle|honey ?hole|\b4-?11\b|inside sankaku|50 ?[/-]? ?50|fifty|single leg x|\bslx\b|\bx[ -]?guard|guardia x\b|guarda x\b|entanglement|cross ?body ride/],
    ['in_piedi', /front ?head ?lock|clinch|collar tie|in piedi|\bem pe\b|standing|grip fight|lotta per le prese/],
    ['guardia', /guardia|guard\b|guarda|half\b|meia|butterfly|farfalla|knee shield|z[ -]guard|de la riva|\br?dlr\b|lockdown|dogfight|shin[ -]to[ -]shin|spider|lasso/],
    ['schiena', /schiena|\bback\b|costas|dietro|tartaruga|turtle|quattro zampe|crucifi|\btruck\b|seat ?belt|body triangle|triangolo al corpo/],
    ['controllo', /\bmont(a|ata|ada)\b|mount|controllo laterale|side ?control|cem quilos|100 ?kg|kesa|scarf|nord[ -/]?sud|north[ -/]?south|norte[ -/]?sul|knee on belly|joelho na barriga|ginocchio sull[ao]|laterale/],
  ];
  const MOVES = [
    ['gambe', /heel ?hook|tallone|ankle|caviglia|kneebar|knee bar|leg ?lock|toe ?hold|estima|aoki|calf|polpaccio|chave de (pe|calcanhar)|leva al (ginocchio|piede)/],
    ['schiena', /\brnc\b|rear naked|mata ?leao|strozzatura da dietro|rear triangle|twister|banana split|berimbolo|kiss of the dragon|\bganci\b/],
    ['in_piedi', /single leg|double leg|take ?down|atterrament|proiezion|sprawl|snap ?down|ankle pick|fireman|\buchi|osoto|\bseoi|trip\b|lotta|wrestling|queda|ghigliottin|guillotin|guilhotin|marcelotin|d'?arce|brabo|anaconda|necktie/],
    ['guardia', /sweep|ribaltament|raspagem|triang|omoplata|\w+oplata|arm ?drag|wrestle[ -]?up|hip bump|sumi gaeshi|shoulder crunch|electric chair|old school|hip escape|shrimp|uscita d'anca/],
    ['passaggi', /body ?lock|pressing/],
    ['controllo', /arm ?triangle|kata ?gatame|arm ?bar|arm ?lock|juji|kimura|americana|ezekiel|von flue|buggy|wrist|bicep|polso|crossface|upa\b|\bfug|escape/],
  ];
  const first = (list, t) => list.find(([, re]) => re.test(t))?.[0];

  function byTitle(title) {
    const t = norm(title);
    if (!t) return null;
    if (BY_TITLE.has(t)) return BY_TITLE.get(t);
    // «… dalla monta»: der Ausgangspunkt zählt mehr als das Ziel
    const from = t.match(/(?:\b(?:da|dal|dallo|dalla|dai|dagli|dalle|das|dos|from)\s+|\bdall')(.+)$/)?.[1];
    if (PASS.test(t)) return KEEP.test(t) ? 'guardia' : 'passaggi';
    return (from && first(POSITIONS, from)) || first(POSITIONS, t) || first(MOVES, t) || null;
  }
  const own = (n) => (Object.hasOwn(AREAS, n?.area ?? '') ? n.area : byTitle(n?.title));

  window.BJJ_AREAS = AREAS;
  window.BJJ_guessArea = (node, nodes, edges) => {
    const mine = own(node);
    if (mine) return mine;
    // Sonst entscheidet die Mehrheit der verbundenen Techniken
    const all = Array.isArray(nodes) ? nodes : [], count = {};
    if (node?.id != null) (Array.isArray(edges) ? edges : []).forEach((e) => {
      const other = e?.source_id === node.id ? e.target_id : e?.target_id === node.id ? e.source_id : null;
      const k = other != null && own(all.find((n) => n?.id === other));
      if (k) count[k] = (count[k] || 0) + 1;
    });
    const best = Object.keys(AREAS).filter((k) => count[k]).sort((a, b) => count[b] - count[a])[0];
    return best || (node?.kind === 'uebergang' ? 'passaggi' : node?.kind === 'technik' ? 'controllo' : 'guardia');
  };
})();
