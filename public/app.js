'use strict';

// ---------- Vaste lijsten ----------
// Categorieën losjes gebaseerd op Gottmans "love maps": wat weet je echt van iemands wereld?
const CATEGORIES = [
  { name: 'Interesses & hobby\'s', prompt: 'Waar kan deze persoon urenlang mee bezig zijn?' },
  { name: 'Houdt van', prompt: 'Waar wordt deze persoon blij van?' },
  { name: 'Houdt niet van', prompt: 'Waar heeft deze persoon een hekel aan?' },
  { name: 'Eten & drinken', prompt: 'Lievelingseten, favoriete drankje, dieetwensen?' },
  { name: 'Cadeau-ideeën', prompt: 'Wat zou deze persoon echt blij maken?' },
  { name: 'Dromen & doelen', prompt: 'Waar droomt deze persoon van, wat wil die nog bereiken?' },
  { name: 'Zorgen & stress', prompt: 'Wat houdt deze persoon nu bezig of zit dwars?' },
  { name: 'Werk & studie', prompt: 'Waar werkt deze persoon aan, en hoe vindt die het?' },
  { name: 'Levensverhaal', prompt: 'Welke gebeurtenissen hebben deze persoon gevormd?' },
  { name: 'Gezondheid', prompt: 'Allergieën, aandoeningen, waar moet je op letten?' },
  { name: 'Om op terug te komen', prompt: 'Waar moet je de volgende keer naar vragen?' },
  { name: 'Overig', prompt: 'Alles wat nergens anders past.' },
];
const CORE_CATEGORIES = CATEGORIES.filter((c) => c.name !== 'Overig' && c.name !== 'Om op terug te komen');

// Relatietypes. Met "inverse" is de relatie gericht (A ouder van B = B kind van A).
const REL_TYPES = [
  { type: 'partner van', group: 'familie' },
  { type: 'getrouwd met', group: 'familie' },
  { type: 'ouder van', inverse: 'kind van', group: 'familie' },
  { type: 'grootouder van', inverse: 'kleinkind van', group: 'familie' },
  { type: 'broer/zus van', group: 'familie' },
  { type: 'oom/tante van', inverse: 'neef/nicht van', group: 'familie' },
  { type: 'schoonfamilie van', group: 'familie' },
  { type: 'beste vriend(in) van', group: 'vriend' },
  { type: 'vriend(in) van', group: 'vriend' },
  { type: 'huisgenoot van', group: 'vriend' },
  { type: 'collega van', group: 'werk' },
  { type: 'leidinggevende van', inverse: 'medewerker van', group: 'werk' },
  { type: 'mentor van', inverse: 'mentee van', group: 'werk' },
  { type: 'buur van', group: 'overig' },
  { type: 'kennis van', group: 'overig' },
  { type: 'ex van', group: 'overig' },
];
const REL_BY_TYPE = Object.fromEntries(REL_TYPES.map((t) => [t.type, t]));
const REL_OPTIONS = REL_TYPES.flatMap((t) => (t.inverse ? [t.type, t.inverse] : [t.type]));
const EDGE_COLORS = { familie: '#e11d48', vriend: '#2563eb', werk: '#059669', overig: '#94a3b8' };

const DEFAULT_CIRCLES = ['familie', 'vrienden', 'werk', 'buren', 'sport', 'school'];
const CIRCLE_COLORS = {
  ik: '#f59e0b', familie: '#e11d48', vrienden: '#2563eb', werk: '#059669',
  buren: '#7c3aed', sport: '#ea580c', school: '#0891b2',
};
const PALETTE = ['#db2777', '#4f46e5', '#16a34a', '#ca8a04', '#0d9488', '#9333ea', '#dc2626', '#0284c7'];
const MONTHS = ['januari', 'februari', 'maart', 'april', 'mei', 'juni', 'juli', 'augustus', 'september', 'oktober', 'november', 'december'];

// ---------- State ----------
const S = {
  people: [], facts: [], relationships: [], events: [],
  selected: null,      // id van geselecteerde persoon
  selectedConcept: null, // sleutel van geselecteerd begrip (bv. 'c:pizza')
  focus: null,         // knoop waarop de graaf is ingezoomd (null = overzicht)
  trail: [],           // kruimelpad van aangeklikte knopen
  editing: false,      // basisgegevens in bewerkmodus
  isNew: false,        // nieuw persoon aan het aanmaken
  query: '',
  hiddenCircles: new Set(),
  tab: 'list',
  addCategory: '',
};
let network, nodesDS, edgesDS, graphText = '#1f2937';

// ---------- Helpers ----------
const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const norm = (s) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const person = (id) => S.people.find((p) => p.id === id);
const me = () => S.people.find((p) => p.is_me);

function circleColor(circle) {
  const c = norm(circle);
  if (!c) return '#64748b';
  if (CIRCLE_COLORS[c]) return CIRCLE_COLORS[c];
  let h = 0;
  for (const ch of c) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return PALETTE[h % PALETTE.length];
}

function initials(name) {
  return String(name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');
}

function toast(msg, isError = false) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = 'toast' + (isError ? ' error' : '');
  t.hidden = false;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => (t.hidden = true), 3000);
}

async function api(method, url, body) {
  const opts = { method, headers: {} };
  if (method !== 'GET') {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body ?? {});
  }
  const res = await fetch(url, opts);
  if (res.status === 401 && url !== '/api/login') {
    showLogin();
    throw new Error('Niet ingelogd.');
  }
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || res.statusText);
  return json;
}

// Datums: opgeslagen als 'YYYY-MM-DD', of '0000-MM-DD' als het jaar onbekend is.
function parseDateInput(s) {
  s = String(s || '').trim();
  if (!s) return '';
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  let y, mo, d;
  if (m) [, y, mo, d] = m;
  else if ((m = s.match(/^(\d{1,2})[-/. ](\d{1,2})(?:[-/. ](\d{4}))?$/))) [, d, mo, y] = m;
  else return null;
  y = Number(y || 0); mo = Number(mo); d = Number(d);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  return `${String(y).padStart(4, '0')}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}
function splitDate(stored) {
  const m = String(stored || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? { y: Number(m[1]), m: Number(m[2]), d: Number(m[3]) } : null;
}
function dateToInput(stored) {
  const p = splitDate(stored);
  if (!p) return '';
  const dm = `${String(p.d).padStart(2, '0')}-${String(p.m).padStart(2, '0')}`;
  return p.y ? `${dm}-${p.y}` : dm;
}
function formatDate(stored) {
  const p = splitDate(stored);
  if (!p) return '';
  return `${p.d} ${MONTHS[p.m - 1]}${p.y ? ' ' + p.y : ''}`;
}
function today() {
  const t = new Date();
  return new Date(t.getFullYear(), t.getMonth(), t.getDate());
}
function nextOccurrence(stored) {
  const p = splitDate(stored);
  if (!p) return null;
  const t = today();
  let dt = new Date(t.getFullYear(), p.m - 1, p.d);
  if (dt < t) dt = new Date(t.getFullYear() + 1, p.m - 1, p.d);
  return { date: dt, days: Math.round((dt - t) / 864e5), year: p.y };
}
function age(stored) {
  const p = splitDate(stored);
  if (!p || !p.y) return null;
  const t = today();
  let a = t.getFullYear() - p.y;
  if (t.getMonth() + 1 < p.m || (t.getMonth() + 1 === p.m && t.getDate() < p.d)) a--;
  return a;
}
function inDays(n) {
  if (n === 0) return 'vandaag';
  if (n === 1) return 'morgen';
  return `over ${n} dagen`;
}
function relativeTime(sqlDate) {
  const dt = new Date(String(sqlDate).replace(' ', 'T') + 'Z');
  const days = Math.floor((Date.now() - dt) / 864e5);
  if (days < 1) return 'vandaag';
  if (days < 2) return 'gisteren';
  if (days < 31) return `${days} dagen geleden`;
  if (days < 365) return `${Math.floor(days / 30)} mnd geleden`;
  return `${Math.floor(days / 365)} jaar geleden`;
}

// Relatie bekijken vanuit één persoon.
function relFrom(rel, fromId) {
  if (rel.a_id === fromId) return { label: rel.type, other: rel.b_id };
  const t = REL_BY_TYPE[rel.type];
  return { label: t?.inverse || rel.type, other: rel.a_id };
}
// Gekozen label (evt. een inverse) omzetten naar wat we opslaan.
function relToStore(fromId, otherId, label) {
  label = label.trim();
  const inv = REL_TYPES.find((t) => t.inverse === label);
  if (inv) return { a_id: otherId, b_id: fromId, type: inv.type };
  return { a_id: fromId, b_id: otherId, type: label };
}

// ---------- Zoeken ----------
function haystack(p) {
  const fields = [
    ['Naam', p.name], ['Roepnaam', p.nickname], ['Kring', p.circle], ['Groepen & context', p.tags],
    ['Notities', p.notes], ['Woonplaats', p.city], ['Verjaardag', formatDate(p.birthday)],
  ];
  for (const f of S.facts) if (f.person_id === p.id) fields.push([f.category, f.value]);
  for (const e of S.events) if (e.person_id === p.id) fields.push(['Datum', `${e.label} ${formatDate(e.date)}`]);
  for (const r of S.relationships) {
    if (r.a_id !== p.id && r.b_id !== p.id) continue;
    const { label, other } = relFrom(r, p.id);
    fields.push(['Relatie', `${label} ${person(other)?.name ?? ''}`]);
  }
  return fields.filter(([, v]) => v);
}

function searchResults() {
  const tokens = norm(S.query).split(/\s+/).filter(Boolean);
  const visible = S.people.filter((p) => !S.hiddenCircles.has(norm(p.circle)));
  if (!tokens.length) return visible.map((p) => ({ p, snippet: null }));
  const out = [];
  for (const p of visible) {
    const fields = haystack(p);
    const all = norm(fields.map(([, v]) => v).join(' '));
    if (!tokens.every((t) => all.includes(t))) continue;
    // Toon het eerste veld (niet de naam) waarin iets gevonden is.
    const hit = fields.find(([k, v]) => k !== 'Naam' && tokens.some((t) => norm(v).includes(t)));
    out.push({ p, snippet: hit ? { key: hit[0], text: hit[1] } : null, score: norm(p.name).includes(tokens[0]) ? 0 : 1 });
  }
  return out.sort((a, b) => a.score - b.score);
}

function highlight(text, maxLen = 90) {
  const tokens = norm(S.query).split(/\s+/).filter(Boolean);
  let s = String(text);
  const n = norm(s);
  const first = tokens.map((t) => n.indexOf(t)).filter((i) => i >= 0).sort((a, b) => a - b)[0] ?? 0;
  let start = Math.max(0, first - 30);
  if (s.length > maxLen) s = (start > 0 ? '…' : '') + s.slice(start, start + maxLen) + (start + maxLen < s.length ? '…' : '');
  else start = 0;
  let html = esc(s);
  for (const t of tokens) {
    if (!t) continue;
    // Accentongevoelig markeren is lastig in HTML; markeer exacte (hoofdletterongevoelige) treffers.
    html = html.replace(new RegExp(t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), (m) => `<mark>${m}</mark>`);
  }
  return html;
}

// ---------- Kennisgraaf-model ----------
// Naast mensen zijn er "begrippen": losse interesses, voorkeuren, groepen, woonplaatsen en kringen.
// Mensen met hetzelfde begrip (bv. "pizza") hangen aan dezelfde knoop.
const KIND_COLORS = {
  "Interesses & hobby's": '#2563eb', 'Houdt van': '#16a34a', 'Houdt niet van': '#dc2626',
  'Eten & drinken': '#ea580c', 'Cadeau-ideeën': '#db2777', 'Dromen & doelen': '#7c3aed',
  'Zorgen & stress': '#ca8a04', 'Werk & studie': '#0d9488', 'Levensverhaal': '#9333ea',
  'Gezondheid': '#e11d48', 'Om op terug te komen': '#0284c7', 'Overig': '#64748b',
  'Groep': '#475569', 'Woonplaats': '#0891b2',
};
const kindColor = (kind) => KIND_COLORS[kind] || (kind?.startsWith('Kring ') ? circleColor(kind.slice(6)) : circleColor(kind));
const kindLabel = (kind) => (kind?.startsWith('Kring ') ? 'Kring' : kind === 'Groep' ? 'Groep & context' : kind);

// "pizza, curry, ijsjes" → drie losse waarden. Lange zinnen blijven één geheel.
function factItems(value) {
  const v = String(value || '').trim();
  const parts = v.split(/\s*[,;\n]\s*/).map((s) => s.trim()).filter(Boolean);
  if (parts.length > 1 && parts.every((s) => s.length <= 40)) return parts;
  return v ? [v] : [];
}
const conceptKey = (text) => 'c:' + norm(text).replace(/^#/, '').replace(/\s+/g, ' ').trim();

function buildModel() {
  const nodes = new Map();
  const adj = new Map();
  const edges = new Map();
  const link = (a, b, edge) => {
    if (edges.has(edge.id)) return;
    edges.set(edge.id, edge);
    if (!adj.has(a)) adj.set(a, new Set());
    if (!adj.has(b)) adj.set(b, new Set());
    adj.get(a).add(b);
    adj.get(b).add(a);
  };
  const attach = (p, key, label, kind, extra = {}) => {
    if (!nodes.has(key)) nodes.set(key, { id: key, type: 'concept', label, kinds: {}, members: new Map() });
    const c = nodes.get(key);
    c.kinds[kind] = (c.kinds[kind] || 0) + 1;
    if (!c.members.has(p.id)) c.members.set(p.id, []);
    c.members.get(p.id).push({ kind, ...extra });
    const pid = 'p:' + p.id;
    link(pid, key, { id: `e:${p.id}:${key}`, from: pid, to: key, kind });
  };

  for (const p of S.people) nodes.set('p:' + p.id, { id: 'p:' + p.id, type: 'person', person: p });
  for (const p of S.people) {
    for (const t of String(p.tags || '').split(',').map((s) => s.trim()).filter(Boolean)) attach(p, conceptKey(t), t, 'Groep');
    if (p.city) attach(p, conceptKey(p.city), p.city, 'Woonplaats');
    if (p.circle && !p.is_me) attach(p, 'k:' + norm(p.circle), p.circle, 'Kring ' + norm(p.circle));
  }
  // Kringen zijn jouw kringen: jij hoort er zelf ook bij.
  const self = me();
  if (self) {
    for (const key of [...nodes.keys()].filter((k) => k.startsWith('k:'))) {
      attach(self, key, nodes.get(key).label, 'Kring ' + key.slice(2));
    }
  }
  for (const f of S.facts) {
    const p = person(f.person_id);
    if (!p) continue;
    for (const item of factItems(f.value)) attach(p, conceptKey(item), item, f.category, { factId: f.id, text: f.value });
  }
  for (const r of S.relationships) {
    link('p:' + r.a_id, 'p:' + r.b_id, { id: 'r:' + r.id, from: 'p:' + r.a_id, to: 'p:' + r.b_id, rel: r });
  }
  for (const c of nodes.values()) {
    // Bij gelijke stand wint een love-map-categorie van een tag (bepaalt de kleur).
    const weight = ([k, n]) => n + (k === 'Groep' ? 0 : 0.5);
    if (c.type === 'concept') c.kind = Object.entries(c.kinds).sort((a, b) => weight(b) - weight(a))[0][0];
  }
  return { nodes, adj, edges: [...edges.values()] };
}
let MODEL = { nodes: new Map(), adj: new Map(), edges: [] };

// ---------- Graaf ----------
// Overzicht: jij + alle mensen, gekleurd per kring.
// Klik op iemand: alleen die persoon, met eigenschappen en directe relaties.
// Klik op een eigenschap: alleen die eigenschap, met iedereen die hem deelt. Enzovoort.
function initGraph() {
  nodesDS = new vis.DataSet();
  edgesDS = new vis.DataSet();
  graphText = getComputedStyle(document.body).getPropertyValue('--text').trim() || graphText;
  const bg = getComputedStyle(document.body).getPropertyValue('--bg').trim() || '#fff';
  network = new vis.Network($('#graph-canvas'), { nodes: nodesDS, edges: edgesDS }, {
    nodes: {
      shape: 'dot',
      borderWidth: 2,
      font: { color: graphText, size: 14, face: 'system-ui, sans-serif', strokeWidth: 3, strokeColor: bg },
    },
    edges: {
      width: 1.5,
      smooth: { type: 'continuous' },
      font: { size: 10, color: '#64748b', strokeWidth: 3, strokeColor: bg, align: 'middle' },
    },
    physics: {
      solver: 'forceAtlas2Based',
      forceAtlas2Based: { gravitationalConstant: -60, springLength: 150, springConstant: 0.06 },
      stabilization: { iterations: 250 },
    },
    interaction: { hover: true, tooltipDelay: 200 },
  });
  network.on('click', (e) => {
    if (e.nodes[0]) focusOn(e.nodes[0]);
  });
  // Rechtsklik ergens in de graaf: één niveau terug.
  $('#graph').addEventListener('contextmenu', (e) => {
    if (!S.focus) return; // in het overzicht gewoon het normale menu
    e.preventDefault();
    goBack();
  });
}

let pendingLayout = false;
function clearGraph() {
  nodesDS.clear();
  edgesDS.clear();
  pendingLayout = true; // volgende syncGraph: nette beginposities + inzoomen
}

function focusOn(id) {
  if (!MODEL.nodes.has(id)) return;
  const i = S.trail.indexOf(id);
  S.trail = i >= 0 ? S.trail.slice(0, i + 1) : [...S.trail, id].slice(-8);
  const changed = S.focus !== id;
  S.focus = id;
  S.editing = false;
  S.isNew = false;
  S.addCategory = '';
  if (id.startsWith('p:')) { S.selected = Number(id.slice(2)); S.selectedConcept = null; }
  else { S.selectedConcept = id; S.selected = null; }
  if (changed) clearGraph();
  render();
}

function goBack() {
  if (S.trail.length > 1) focusOn(S.trail[S.trail.length - 2]);
  else if (S.focus) resetFocus();
}

function resetFocus() {
  S.focus = null;
  S.trail = [];
  S.selected = null;
  S.selectedConcept = null;
  S.editing = false;
  S.isNew = false;
  clearGraph();
  render();
}

const openConcept = (key) => focusOn(key);

function personNode(p, faded, degree) {
  const color = faded ? '#cbd5e1' : circleColor(p.is_me ? 'ik' : p.circle);
  return {
    id: 'p:' + p.id,
    label: p.name,
    shape: p.is_me ? 'star' : 'dot',
    size: p.is_me ? 26 : 12 + Math.min(degree || 0, 10) * 1.6,
    borderWidth: 2,
    color: { background: color, border: color, highlight: { background: color, border: '#111827' }, hover: { background: color, border: '#111827' } },
    opacity: faded ? 0.35 : 1,
    font: { color: faded ? '#94a3b8' : graphText, size: 14 },
  };
}

function relEdge(r, faded) {
  const t = REL_BY_TYPE[r.type];
  return {
    id: 'r:' + r.id,
    from: 'p:' + r.a_id,
    to: 'p:' + r.b_id,
    label: r.type,
    width: 1.5,
    arrows: t?.inverse ? { to: { enabled: true, scaleFactor: 0.5 } } : '',
    color: { color: EDGE_COLORS[t?.group || 'overig'], opacity: faded ? 0.15 : 0.7 },
    dashes: t?.group === 'overig' || !t,
    font: { color: faded ? 'rgba(0,0,0,0)' : '#64748b', strokeWidth: faded ? 0 : 3 },
  };
}

function conceptLabel(c) {
  const prefix = c.kind === 'Woonplaats' ? '📍 ' : c.kind === 'Groep' ? '#' : '';
  const text = c.label.length > 60 ? c.label.slice(0, 57) + '…' : c.label;
  return prefix + text;
}

function nodeTitle(id) {
  const n = MODEL.nodes.get(id);
  if (!n) return '';
  return n.type === 'person' ? n.person.name : conceptLabel(n);
}

function syncGraph() {
  MODEL = buildModel();
  if (S.focus && !MODEL.nodes.has(S.focus)) S.focus = null;
  S.trail = S.trail.filter((id) => MODEL.nodes.has(id));
  const tokens = norm(S.query).split(/\s+/).filter(Boolean);
  const searching = tokens.length > 0;
  const matches = new Set(searchResults().map((r) => r.p.id));
  const hiddenPerson = (p) => S.hiddenCircles.has(norm(p.circle));
  const wantNodes = [];
  const wantEdges = [];

  if (!S.focus) {
    // Overzicht: alleen mensen en hun relaties.
    const visibleIds = new Set(S.people.filter((p) => !hiddenPerson(p)).map((p) => p.id));
    const degree = {};
    for (const r of S.relationships) {
      degree[r.a_id] = (degree[r.a_id] || 0) + 1;
      degree[r.b_id] = (degree[r.b_id] || 0) + 1;
    }
    for (const p of S.people) {
      if (visibleIds.has(p.id)) wantNodes.push(personNode(p, searching && !matches.has(p.id), degree[p.id]));
    }
    for (const r of S.relationships) {
      if (visibleIds.has(r.a_id) && visibleIds.has(r.b_id)) {
        wantEdges.push(relEdge(r, searching && !(matches.has(r.a_id) && matches.has(r.b_id))));
      }
    }
  } else {
    // Focus: de aangeklikte knoop + zijn directe buren, en de verbanden daartussen.
    const visible = new Set([S.focus]);
    for (const n of MODEL.adj.get(S.focus) || []) {
      const node = MODEL.nodes.get(n);
      if (node.type === 'person' && hiddenPerson(node.person)) continue;
      visible.add(n);
    }
    for (const id of visible) {
      const node = MODEL.nodes.get(id);
      const isFocus = id === S.focus;
      if (node.type === 'person') {
        const pn = personNode(node.person, searching && !matches.has(node.person.id), 4);
        if (isFocus) { pn.size = node.person.is_me ? 34 : 28; pn.font = { ...pn.font, size: 17, bold: true }; }
        wantNodes.push(pn);
        continue;
      }
      const faded = searching && !tokens.every((t) => norm(node.label).includes(t));
      const color = kindColor(node.kind);
      const shared = node.members.size > 1;
      wantNodes.push({
        id,
        label: conceptLabel(node) + (shared ? `  ·${node.members.size}` : ''),
        shape: 'box',
        size: 25,
        borderWidth: isFocus ? 3 : shared ? 2 : 1,
        margin: isFocus ? 10 : 7,
        widthConstraint: { maximum: 180 },
        color: {
          background: color + (isFocus ? '55' : '26'), border: color,
          highlight: { background: color + '55', border: color }, hover: { background: color + '40', border: color },
        },
        opacity: faded ? 0.3 : 1,
        font: { color: faded ? '#94a3b8' : graphText, size: isFocus ? 16 : 13, bold: isFocus },
      });
    }
    for (const e of MODEL.edges) {
      if (!visible.has(e.from) || !visible.has(e.to)) continue;
      if (e.rel) { wantEdges.push(relEdge(e.rel, false)); continue; }
      wantEdges.push({
        id: e.id, from: e.from, to: e.to, label: '', arrows: '',
        width: e.from === S.focus || e.to === S.focus ? 1.6 : 0.8,
        dashes: e.kind === 'Houdt niet van',
        color: { color: kindColor(e.kind), opacity: e.from === S.focus || e.to === S.focus ? 0.7 : 0.35 },
        font: { color: 'rgba(0,0,0,0)', strokeWidth: 0 },
      });
    }
  }

  const wantNodeIds = new Set(wantNodes.map((n) => n.id));
  const wantEdgeIds = new Set(wantEdges.map((e) => e.id));
  nodesDS.remove(nodesDS.getIds().filter((id) => !wantNodeIds.has(id)));
  edgesDS.remove(edgesDS.getIds().filter((id) => !wantEdgeIds.has(id)));
  if (pendingLayout && S.focus) {
    // Aangeklikte knoop in het midden, de rest in een cirkel eromheen.
    const others = wantNodes.filter((n) => n.id !== S.focus);
    const r = Math.max(180, others.length * 22);
    others.forEach((n, i) => {
      const a = (2 * Math.PI * i) / others.length;
      n.x = Math.cos(a) * r;
      n.y = Math.sin(a) * r;
    });
    const f = wantNodes.find((n) => n.id === S.focus);
    if (f) { f.x = 0; f.y = 0; }
  }
  nodesDS.update(wantNodes);
  edgesDS.update(wantEdges);
  if (pendingLayout) {
    pendingLayout = false;
    network.once('stabilizationIterationsDone', () => network.fit({ animation: { duration: 400 } }));
    network.stabilize(200);
  }

  const sel = S.selectedConcept || (S.selected ? 'p:' + S.selected : null);
  if (sel && wantNodeIds.has(sel)) network.selectNodes([sel]);
  else network.unselectAll();
  renderGraphBar(wantNodes);
}

function renderGraphBar(wantNodes) {
  const kinds = new Map();
  if (S.focus) {
    for (const n of wantNodes) {
      if (n.id.startsWith('p:')) continue;
      const k = MODEL.nodes.get(n.id).kind;
      kinds.set(kindLabel(k), kindColor(k));
    }
  }
  const crumbs = S.trail.map((id, i) => {
    const last = i === S.trail.length - 1;
    return `<button class="crumb ${last ? 'current' : ''}" data-focus="${esc(id)}" ${last ? 'disabled' : ''}>${esc(nodeTitle(id))}</button>`;
  }).join('<span class="sep">›</span>');
  $('#graph-bar').innerHTML = `
    <button class="reset" data-action="reset" ${S.focus ? '' : 'disabled'} title="Terug naar het overzicht (Esc)">⟲ Overzicht</button>
    ${S.focus ? `<div class="crumbs">${crumbs}</div><span class="hint-inline">rechtsklik = terug</span>` : `<span class="hint-inline">Klik op iemand om in te zoomen</span>`}`;
  const legend = $('#graph-legend');
  legend.innerHTML = [...kinds].map(([k, c]) => `<span><i style="background:${c}"></i>${esc(k)}</span>`).join('');
  legend.hidden = !kinds.size;
}

function renderConceptDetail(el) {
  const c = MODEL.nodes.get(S.selectedConcept);
  if (!c) { S.selectedConcept = null; el.hidden = true; return; }
  const kinds = Object.keys(c.kinds);
  const members = [...c.members].map(([pid, links]) => ({ p: person(pid), links })).filter((m) => m.p)
    .sort((a, b) => a.p.name.localeCompare(b.p.name));
  el.hidden = false;
  el.innerHTML = `
    <div class="detail-head">
      <span class="avatar lg concept" style="background:${kindColor(c.kind)}">${esc(c.kind === 'Woonplaats' ? '📍' : c.kind === 'Groep' ? '#' : c.label[0]?.toUpperCase())}</span>
      <div class="detail-title">
        <h2>${esc(c.label)}</h2>
        <div>${kinds.map((k) => `<span class="badge" style="--c:${kindColor(k)}">${esc(kindLabel(k))}</span>`).join(' ')}</div>
      </div>
      <div class="detail-actions"><button class="icon" data-action="close" title="Sluiten">✕</button></div>
    </div>
    <section>
      <h3>${members.length === 1 ? '1 persoon' : `${members.length} mensen`}</h3>
      <ul class="list">
        ${members.map(({ p, links }) => `
          <li>
            ${avatar(p)}
            <span class="row-main">
              <button class="link" data-person="${p.id}">${esc(p.name)}</button>
              <span class="row-sub">${[...new Set(links.map((l) => kindLabel(l.kind)))].map(esc).join(', ')}${
                links.some((l) => l.text && l.text !== c.label) ? ` · “${esc(links.find((l) => l.text && l.text !== c.label).text)}”` : ''}</span>
            </span>
          </li>`).join('')}
      </ul>
    </section>`;
}

// ---------- Filters ----------
function renderFilters() {
  const counts = {};
  for (const p of S.people) {
    if (p.is_me) continue;
    const c = norm(p.circle) || '';
    counts[c] = (counts[c] || 0) + 1;
  }
  const keys = Object.keys(counts).sort((a, b) => counts[b] - counts[a]);
  $('#circle-filters').innerHTML = keys.length < 1 ? '' : keys.map((c) => `
    <button class="chip ${S.hiddenCircles.has(c) ? 'off' : ''}" data-circle="${esc(c)}">
      <span class="dot" style="background:${circleColor(c)}"></span>${esc(c || 'geen kring')} <span class="count">${counts[c]}</span>
    </button>`).join('');
}

// ---------- Zijbalk ----------
function renderSidebar() {
  document.querySelectorAll('.tabs button').forEach((b) => b.classList.toggle('active', b.dataset.tab === S.tab));
  for (const t of ['list', 'upcoming', 'gaps']) $(`#tab-${t}`).hidden = S.tab !== t;
  if (S.tab === 'list') renderList();
  if (S.tab === 'upcoming') renderUpcoming();
  if (S.tab === 'gaps') renderGaps();
}

function avatar(p, size = '') {
  return `<span class="avatar ${size}" style="background:${circleColor(p.is_me ? 'ik' : p.circle)}">${esc(p.is_me ? '★' : initials(p.name))}</span>`;
}

function renderList() {
  const results = searchResults();
  const el = $('#tab-list');
  if (!S.people.length || (S.people.length === 1 && !S.query)) {
    el.innerHTML = `<div class="empty">Nog niemand toegevoegd.<br><button class="primary" data-action="new">+ Eerste persoon toevoegen</button></div>`;
    return;
  }
  if (!results.length) {
    el.innerHTML = `<div class="empty">Niets gevonden voor “${esc(S.query)}”.</div>`;
    return;
  }
  el.innerHTML = (S.query ? `<div class="result-count">${results.length} gevonden</div>` : '') + results.map(({ p, snippet }) => `
    <button class="row ${p.id === S.selected ? 'active' : ''}" data-person="${p.id}">
      ${avatar(p)}
      <span class="row-main">
        <span class="row-title">${S.query ? highlight(p.name) : esc(p.name)}${p.nickname ? ` <span class="muted">(${esc(p.nickname)})</span>` : ''}</span>
        ${snippet ? `<span class="row-sub"><b>${esc(snippet.key)}:</b> ${highlight(snippet.text)}</span>` : `<span class="row-sub">${esc(p.is_me ? 'jij' : p.circle || '')}</span>`}
      </span>
    </button>`).join('');
}

function upcomingItems(withinDays = 90) {
  const items = [];
  for (const p of S.people) {
    if (!p.birthday) continue;
    const n = nextOccurrence(p.birthday);
    if (n && n.days <= withinDays) {
      const turns = n.year ? n.date.getFullYear() - n.year : null;
      items.push({ p, days: n.days, date: n.date, label: turns ? `Verjaardag · wordt ${turns}` : 'Verjaardag', icon: '🎂' });
    }
  }
  for (const e of S.events) {
    const p = person(e.person_id);
    if (!p) continue;
    if (e.yearly) {
      const n = nextOccurrence(e.date);
      if (n && n.days <= withinDays) {
        const years = n.year ? n.date.getFullYear() - n.year : null;
        items.push({ p, days: n.days, date: n.date, label: e.label + (years ? ` · ${years} jaar` : ''), icon: '📅' });
      }
    } else {
      const d = splitDate(e.date);
      if (!d || !d.y) continue;
      const dt = new Date(d.y, d.m - 1, d.d);
      const days = Math.round((dt - today()) / 864e5);
      if (days >= 0 && days <= withinDays) items.push({ p, days, date: dt, label: e.label, icon: '📌' });
    }
  }
  return items.sort((a, b) => a.days - b.days);
}

function renderUpcoming() {
  const items = upcomingItems();
  $('#tab-upcoming').innerHTML = !items.length
    ? `<div class="empty">Niets in de komende 90 dagen.<br><span class="muted">Voeg verjaardagen en belangrijke data toe bij een persoon.</span></div>`
    : items.map((it) => `
      <button class="row" data-person="${it.p.id}">
        <span class="when ${it.days <= 7 ? 'soon' : ''}"><b>${it.date.getDate()}</b>${MONTHS[it.date.getMonth()].slice(0, 3)}</span>
        <span class="row-main">
          <span class="row-title">${it.icon} ${esc(it.p.name)}</span>
          <span class="row-sub">${esc(it.label)} · ${inDays(it.days)}</span>
        </span>
      </button>`).join('');
}

function renderGaps() {
  const rows = S.people.filter((p) => !p.is_me).map((p) => {
    const filled = new Set(S.facts.filter((f) => f.person_id === p.id).map((f) => f.category));
    const missing = CORE_CATEGORIES.filter((c) => !filled.has(c.name));
    const followUps = S.facts.filter((f) => f.person_id === p.id && f.category === 'Om op terug te komen');
    return { p, missing, followUps, known: CORE_CATEGORIES.length - missing.length };
  }).sort((a, b) => b.followUps.length - a.followUps.length || a.known - b.known);
  if (!rows.length) {
    $('#tab-gaps').innerHTML = `<div class="empty">Voeg eerst mensen toe.</div>`;
    return;
  }
  $('#tab-gaps').innerHTML = `<p class="hint">Hoe goed ken je iedereen? Hieronder wie je het minst kent, met een vraag om eens te stellen.</p>` +
    rows.map(({ p, missing, followUps, known }) => {
      const q = followUps[0]
        ? `↩ ${followUps[0].value}`
        : missing.length ? missing[(p.id * 7) % missing.length].prompt : 'Je weet al veel. Mooi!';
      return `
      <button class="row" data-person="${p.id}">
        ${avatar(p)}
        <span class="row-main">
          <span class="row-title">${esc(p.name)} <span class="meter"><span style="width:${Math.round((known / CORE_CATEGORIES.length) * 100)}%"></span></span></span>
          <span class="row-sub">${esc(q)}</span>
        </span>
      </button>`;
    }).join('');
}

// ---------- Detailpaneel ----------
function select(id) {
  focusOn('p:' + id);
}

function closeDetail() {
  S.selected = null;
  S.selectedConcept = null;
  S.editing = false;
  S.isNew = false;
  render();
}

function renderDetail() {
  const el = $('#detail');
  if (S.isNew) {
    el.hidden = false;
    el.innerHTML = editForm({ name: '', nickname: '', birthday: '', circle: '', tags: '', city: '', notes: '' }, true);
    el.querySelector('input[name=name]')?.focus();
    return;
  }
  if (S.selectedConcept) return renderConceptDetail(el);
  const p = person(S.selected);
  if (!p) { el.hidden = true; el.innerHTML = ''; return; }
  el.hidden = false;
  if (S.editing) { el.innerHTML = editForm(p, false); return; }

  const a = age(p.birthday);
  const facts = S.facts.filter((f) => f.person_id === p.id);
  const byCat = {};
  for (const f of facts) (byCat[f.category] ||= []).push(f);
  const catOrder = [...CATEGORIES.map((c) => c.name), ...Object.keys(byCat).filter((c) => !CATEGORIES.some((x) => x.name === c)).sort()];
  const rels = S.relationships.filter((r) => r.a_id === p.id || r.b_id === p.id).map((r) => ({ r, ...relFrom(r, p.id) }));
  const events = S.events.filter((e) => e.person_id === p.id);
  const missing = CORE_CATEGORIES.filter((c) => !byCat[c.name]);
  const allCats = [...new Set([...CATEGORIES.map((c) => c.name), ...S.facts.map((f) => f.category)])];
  const others = S.people.filter((x) => x.id !== p.id);

  el.innerHTML = `
    <div class="detail-head">
      ${avatar(p, 'lg')}
      <div class="detail-title">
        <h2>${esc(p.name)}</h2>
        <div class="muted">
          ${p.nickname ? `“${esc(p.nickname)}” · ` : ''}
          ${p.circle && !p.is_me ? `<span class="badge" style="--c:${circleColor(p.circle)}">${esc(p.circle)}</span>` : ''}
          ${p.is_me ? 'Dit ben jij. Hernoem gerust.' : ''}
        </div>
      </div>
      <div class="detail-actions">
        <button class="icon" data-action="edit" title="Bewerken">✎</button>
        <button class="icon" data-action="close" title="Sluiten">✕</button>
      </div>
    </div>

    <div class="facts-grid">
      ${p.birthday ? `<div><span class="k">Verjaardag</span>${esc(formatDate(p.birthday))}${a !== null ? ` <span class="muted">(${a})</span>` : ''}</div>` : ''}
      ${p.city ? `<div><span class="k">Woonplaats</span><button class="link" data-concept="${esc(conceptKey(p.city))}" title="Wie woont er nog meer?">${esc(p.city)}</button></div>` : ''}
      ${p.tags ? `<div><span class="k">Groepen</span>${p.tags.split(',').map((t) => t.trim()).filter(Boolean).map((t) => `<button class="tag" data-concept="${esc(conceptKey(t))}">${esc(t)}</button>`).join(' ')}</div>` : ''}
    </div>
    ${p.notes ? `<div class="notes">${esc(p.notes)}</div>` : ''}

    <section>
      <h3>Relaties <span class="count">${rels.length}</span></h3>
      <ul class="list">
        ${rels.map(({ r, label, other }) => {
          const o = person(other);
          return `<li><span class="rel-label">${esc(label)}</span> <button class="link" data-person="${other}">${esc(o?.name ?? '?')}</button>
            ${r.notes ? `<span class="muted"> · ${esc(r.notes)}</span>` : ''}
            <button class="icon sm" data-del="relationships" data-id="${r.id}" title="Verwijderen">✕</button></li>`;
        }).join('') || '<li class="muted">Nog geen relaties.</li>'}
      </ul>
      ${others.length ? `
      <form class="inline-form" data-form="relationship">
        <input name="type" list="rel-types" placeholder="relatie, bv. ouder van" required>
        <select name="other" required>
          <option value="">… met wie?</option>
          ${others.map((o) => `<option value="${o.id}">${esc(o.name)}</option>`).join('')}
        </select>
        <button type="submit">+</button>
      </form>` : ''}
    </section>

    <section>
      <h3>Wat je weet <span class="count">${facts.length}</span></h3>
      ${catOrder.filter((c) => byCat[c]).map((c) => `
        <div class="cat">
          <div class="cat-name">${esc(c)}</div>
          <ul class="list">
            ${byCat[c].map((f) => `
              <li class="fact" data-fact="${f.id}">
                <span class="fact-value">${factValueHtml(f)}</span>
                <span class="fact-meta" title="${esc(f.updated_at)}">${relativeTime(f.updated_at)}</span>
                <button class="icon sm" data-action="edit-fact" data-id="${f.id}" title="Bewerken">✎</button>
                <button class="icon sm" data-del="facts" data-id="${f.id}" title="Verwijderen">✕</button>
              </li>`).join('')}
          </ul>
        </div>`).join('') || '<p class="muted">Nog niets vastgelegd.</p>'}

      <form class="add-fact" data-form="fact">
        <input name="category" list="categories" placeholder="Categorie" value="${esc(S.addCategory || 'Interesses & hobby\'s')}" required>
        <textarea name="value" rows="2" placeholder="${esc((CATEGORIES.find((c) => c.name === S.addCategory)?.prompt || 'Wat weet je?') + ' Meerdere? Scheid met komma\'s.')}" required></textarea>
        <button type="submit" class="primary">Toevoegen</button>
      </form>
      <datalist id="categories">${allCats.map((c) => `<option value="${esc(c)}">`).join('')}</datalist>

      ${missing.length && !p.is_me ? `
        <div class="prompts">
          <div class="cat-name">Nog te ontdekken</div>
          ${missing.map((c) => `<button class="prompt" data-category="${esc(c.name)}" title="${esc(c.prompt)}">${esc(c.name)}</button>`).join('')}
        </div>` : ''}
    </section>

    <section>
      <h3>Belangrijke data <span class="count">${events.length}</span></h3>
      <ul class="list">
        ${events.map((e) => `<li><b>${esc(e.label)}</b> · ${esc(formatDate(e.date))}${e.yearly ? ' <span class="muted">(jaarlijks)</span>' : ''}
          <button class="icon sm" data-del="events" data-id="${e.id}" title="Verwijderen">✕</button></li>`).join('') || '<li class="muted">Bv. trouwdag, sterfdag van een ouder, examen, verhuizing.</li>'}
      </ul>
      <form class="inline-form" data-form="event">
        <input name="label" placeholder="Wat?" required>
        <input name="date" placeholder="dd-mm-jjjj" required size="10">
        <label class="check"><input type="checkbox" name="yearly" checked> jaarlijks</label>
        <button type="submit">+</button>
      </form>
    </section>

    ${p.is_me ? '' : `<div class="danger-zone"><button class="danger" data-action="delete-person">Persoon verwijderen</button></div>`}
  `;
}

function factValueHtml(f) {
  const items = factItems(f.value);
  if (items.length === 1 && items[0].length > 40) return esc(f.value);
  return items.map((it) => {
    const key = conceptKey(it);
    const n = MODEL.nodes.get(key)?.members.size || 1;
    return `<button class="value-chip" data-concept="${esc(key)}" style="--c:${kindColor(f.category)}" title="${n > 1 ? n + ' mensen' : 'Alleen deze persoon'}">${esc(it)}${n > 1 ? ` <b>${n}</b>` : ''}</button>`;
  }).join(' ');
}

function editForm(p, isNew) {
  const circles = [...new Set([...DEFAULT_CIRCLES, ...S.people.map((x) => x.circle).filter(Boolean)])].filter((c) => norm(c) !== 'ik');
  return `
    <div class="detail-head">
      <div class="detail-title"><h2>${isNew ? 'Nieuw persoon' : 'Bewerken'}</h2></div>
      <div class="detail-actions"><button class="icon" data-action="${isNew ? 'close' : 'cancel-edit'}" title="Annuleren">✕</button></div>
    </div>
    <form class="edit-form" data-form="person">
      <label>Naam <input name="name" value="${esc(p.name)}" required></label>
      <label>Roepnaam / bijnaam <input name="nickname" value="${esc(p.nickname)}"></label>
      <label>Verjaardag <input name="birthday" value="${esc(dateToInput(p.birthday))}" placeholder="dd-mm-jjjj of dd-mm"></label>
      ${p.is_me ? '' : `<label>Kring <input name="circle" list="circles" value="${esc(p.circle)}" placeholder="familie, vrienden, werk…"></label>
      <datalist id="circles">${circles.map((c) => `<option value="${esc(c)}">`).join('')}</datalist>`}
      ${isNew && me() ? `<label>Hoe ken jij deze persoon?
        <select name="rel_to_me">
          <option value="">(niet vastleggen)</option>
          ${REL_OPTIONS.map((t) => `<option value="${esc(t)}">ik ben ${esc(t)} deze persoon</option>`).join('')}
        </select></label>` : ''}
      <label>Groepen & context <input name="tags" value="${esc(p.tags)}" placeholder="bv. studieclub, via Sanne, kan oppassen">
        <span class="field-hint">Hoe past deze persoon in jouw leven? Groepen, hoe je elkaar kent, praktische dingen. Wat iemand leuk vindt hoort bij "Wat je weet". Scheid met komma's.</span></label>
      <label>Woonplaats <input name="city" list="cities" value="${esc(p.city)}"></label>
      <datalist id="cities">${[...new Set(S.people.map((x) => x.city).filter(Boolean))].sort().map((c) => `<option value="${esc(c)}">`).join('')}</datalist>
      <label>Notities <textarea name="notes" rows="4">${esc(p.notes)}</textarea></label>
      <div class="form-actions">
        <button type="submit" class="primary">${isNew ? 'Toevoegen' : 'Opslaan'}</button>
        <button type="button" data-action="${isNew ? 'close' : 'cancel-edit'}">Annuleren</button>
      </div>
    </form>`;
}

// ---------- Acties ----------
async function refresh() {
  const data = await api('GET', '/api/data');
  Object.assign(S, data);
  if (S.selected && !person(S.selected)) S.selected = null;
  render();
}

function render() {
  syncGraph();
  renderFilters();
  renderSidebar();
  renderDetail();
}

async function onSubmit(e) {
  const form = e.target.closest('form[data-form]');
  if (!form) return;
  e.preventDefault();
  const fd = Object.fromEntries(new FormData(form));
  try {
    switch (form.dataset.form) {
      case 'person': {
        const birthday = parseDateInput(fd.birthday);
        if (birthday === null) return toast('Verjaardag niet herkend. Gebruik dd-mm-jjjj of dd-mm.', true);
        const body = { ...fd, birthday };
        delete body.rel_to_me;
        if (S.isNew) {
          const created = await api('POST', '/api/people', body);
          if (fd.rel_to_me && me()) {
            // "ik ben <label> deze persoon"
            await api('POST', '/api/relationships', relToStore(me().id, created.id, fd.rel_to_me));
          }
          S.isNew = false;
          S.selected = created.id;
          toast(`${created.name} toegevoegd`);
        } else {
          await api('PUT', `/api/people/${S.selected}`, body);
          toast('Opgeslagen');
        }
        S.editing = false;
        await refresh();
        focusOn('p:' + S.selected);
        break;
      }
      case 'fact': {
        S.addCategory = fd.category.trim();
        await api('POST', '/api/facts', { person_id: S.selected, category: S.addCategory, value: fd.value });
        await refresh();
        $('#detail .add-fact textarea')?.focus();
        break;
      }
      case 'relationship': {
        await api('POST', '/api/relationships', relToStore(S.selected, Number(fd.other), fd.type));
        await refresh();
        break;
      }
      case 'event': {
        const date = parseDateInput(fd.date);
        if (!date) return toast('Datum niet herkend. Gebruik dd-mm-jjjj of dd-mm.', true);
        if (!fd.yearly && date.startsWith('0000')) return toast('Een eenmalige datum heeft een jaar nodig.', true);
        await api('POST', '/api/events', { person_id: S.selected, label: fd.label, date, yearly: fd.yearly ? 1 : 0 });
        await refresh();
        break;
      }
    }
  } catch (err) {
    toast(err.message, true);
  }
}

async function onClick(e) {
  const t = e.target.closest('button, [data-person]');
  if (!t) return;

  if (t.dataset.person) return select(Number(t.dataset.person));
  if (t.dataset.concept) return openConcept(t.dataset.concept);
  if (t.dataset.focus) return focusOn(t.dataset.focus);
  if (t.dataset.tab) { S.tab = t.dataset.tab; return renderSidebar(); }
  if (t.dataset.circle !== undefined) {
    const c = t.dataset.circle;
    S.hiddenCircles.has(c) ? S.hiddenCircles.delete(c) : S.hiddenCircles.add(c);
    return render();
  }
  if (t.dataset.search) {
    $('#search').value = S.query = t.dataset.search;
    S.tab = 'list';
    return render();
  }
  if (t.dataset.category) {
    S.addCategory = t.dataset.category;
    renderDetail();
    $('#detail .add-fact textarea')?.focus();
    return;
  }
  if (t.dataset.del) {
    if (!confirm('Verwijderen?')) return;
    try {
      await api('DELETE', `/api/${t.dataset.del}/${t.dataset.id}`);
      await refresh();
    } catch (err) { toast(err.message, true); }
    return;
  }

  switch (t.dataset.action) {
    case 'new':
      S.isNew = true; S.editing = false; S.selected = null; S.selectedConcept = null;
      return render();
    case 'close': return closeDetail();
    case 'reset': return resetFocus();
    case 'edit': S.editing = true; return renderDetail();
    case 'cancel-edit': S.editing = false; return renderDetail();
    case 'delete-person': {
      const p = person(S.selected);
      if (!confirm(`${p.name} en alles wat je over deze persoon weet verwijderen? Dit kan niet ongedaan worden (behalve via een backup).`)) return;
      try {
        await api('DELETE', `/api/people/${p.id}`);
        S.selected = null;
        await refresh();
        toast(`${p.name} verwijderd`);
      } catch (err) { toast(err.message, true); }
      return;
    }
    case 'edit-fact': return editFact(Number(t.dataset.id));
  }
}

function editFact(id) {
  const f = S.facts.find((x) => x.id === id);
  const li = document.querySelector(`li[data-fact="${id}"]`);
  if (!f || !li) return;
  li.innerHTML = `<form class="fact-edit">
      <textarea rows="2">${esc(f.value)}</textarea>
      <div class="form-actions"><button type="submit" class="primary">Opslaan</button><button type="button" class="cancel">Annuleren</button></div>
    </form>`;
  const form = li.querySelector('form');
  const ta = form.querySelector('textarea');
  ta.focus();
  ta.setSelectionRange(ta.value.length, ta.value.length);
  form.querySelector('.cancel').onclick = () => renderDetail();
  form.onsubmit = async (e) => {
    e.preventDefault();
    e.stopPropagation();
    try {
      await api('PUT', `/api/facts/${id}`, { value: ta.value });
      await refresh();
    } catch (err) { toast(err.message, true); }
  };
  ta.onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); form.requestSubmit(); } };
}

// ---------- Login ----------
function showLogin() {
  $('#app').hidden = true;
  $('#login').hidden = false;
  $('#login-password').focus();
}

async function start() {
  $('#login').hidden = true;
  $('#app').hidden = false;
  if (!network) initGraph();
  await refresh();
  setTimeout(() => network.fit({ animation: false }), 50);
}

$('#login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const err = $('#login-error');
  err.hidden = true;
  try {
    await api('POST', '/api/login', { password: $('#login-password').value });
    $('#login-password').value = '';
    await start();
  } catch (ex) {
    err.textContent = ex.message;
    err.hidden = false;
  }
});

// ---------- Overige bediening ----------
document.addEventListener('submit', onSubmit);
document.addEventListener('click', onClick);

$('#btn-add').addEventListener('click', () => { S.isNew = true; S.editing = false; S.selected = null; S.selectedConcept = null; render(); });
$('#btn-fit').addEventListener('click', () => { network.fit({ animation: true }); $('.menu').open = false; });
$('#btn-logout').addEventListener('click', async () => { await api('POST', '/api/logout'); location.reload(); });

$('#import-file').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  $('.menu').open = false;
  if (!file) return;
  if (!confirm('Een backup terugzetten VERVANGT alle huidige gegevens. Download eerst een backup als je twijfelt. Doorgaan?')) return;
  try {
    const data = JSON.parse(await file.text());
    const res = await api('POST', '/api/import', data);
    Object.assign(S, res);
    S.selected = null;
    render();
    toast('Backup teruggezet');
  } catch (err) { toast(err.message, true); }
});

let searchTimer;
$('#search').addEventListener('input', (e) => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    S.query = e.target.value;
    if (S.query) S.tab = 'list';
    renderSidebar();
    syncGraph();
  }, 120);
});
$('#search').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    clearTimeout(searchTimer);
    S.query = e.target.value;
    const first = searchResults()[0];
    if (first) select(first.p.id);
  }
});

document.addEventListener('keydown', (e) => {
  const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName);
  if (e.key === '/' && !typing) { e.preventDefault(); $('#search').focus(); }
  if (e.key === 'Escape') {
    if (typing && document.activeElement.id === 'search') {
      $('#search').value = S.query = '';
      render();
      $('#search').blur();
    } else if (!typing) {
      if (!$('#detail').hidden) closeDetail();
      else if (S.focus) resetFocus();
    }
  }
});

// Datalist met relatietypes (één keer nodig).
document.body.insertAdjacentHTML('beforeend', `<datalist id="rel-types">${REL_OPTIONS.map((t) => `<option value="${esc(t)}">`).join('')}</datalist>`);

// Start: kijk of er al een sessie is.
fetch('/api/me').then((r) => (r.ok ? start() : showLogin())).catch(showLogin);
