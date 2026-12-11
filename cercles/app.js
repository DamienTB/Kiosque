/* Cercles : les gens qui comptent, ce qu'ils t'ont raconté, et de quoi leur parler la prochaine fois.
   Les données sont dans la base privée de l'artefact (lecture et écriture réservées au propriétaire) :
   Claude peut y déposer ce que tu lui dictes depuis n'importe quelle conversation. */
import { createCloud } from './graph.js';

const COLORS = ['#ff7a59', '#22c38e', '#4c8dff', '#c264f2', '#f5a524', '#19b8c4', '#ff5c8a', '#7bc043', '#8f7dff'];

/* ---------- données ---------- */
const blank = () => ({
  version: 1, people: [], groups: [], links: [],
  settings: { morning: '08:00', evening: '21:00', staleDays: 45, appUrl: '', notDup: [] },
});
let state = blank();
let inbox = [];                 // textes dictés à Claude, en attente d'intégration
let loadState = 'loading';      // loading | ready | nodb | slow
const use = (n) => (window.claude && window.claude.use ? window.claude.use(n).catch(() => null) : Promise.resolve(null));
let db = null;
const caps = {};

/* chaque personne, groupe et lien est un document ; on n'écrit que ce qui a changé.
   Les écritures en attente (et les suppressions) l'emportent sur ce que la base renvoie entre-temps,
   sinon une personne supprimée pourrait réapparaître avant que la suppression soit faite. */
const saved = new Map();        // chemin -> JSON (clés triées) tel qu'il est en base
const pending = new Map();      // chemin -> JSON à écrire, ou null pour supprimer
let flushing = false;
const stable = (v) => JSON.stringify(v, (k, x) => (x && typeof x === 'object' && !Array.isArray(x)
  ? Object.keys(x).sort().reduce((o, key) => { o[key] = x[key]; return o; }, {}) : x));
function docsOf(st) {
  const m = new Map();
  st.people.forEach((p) => m.set('people/' + p.id, p));
  st.groups.forEach((g) => m.set('groups/' + g.id, g));
  st.links.forEach((l) => m.set('links/' + l.id, l));
  m.set('meta/settings', st.settings);
  return m;
}
function save() {
  renderAll();
  if (!db || loadState !== 'ready') return;
  const want = docsOf(state);
  for (const [path, data] of want) {
    const j = stable(data);
    if (pending.has(path) ? pending.get(path) !== j : saved.get(path) !== j) pending.set(path, j);
  }
  for (const path of new Set([...saved.keys(), ...pending.keys()])) {
    if (!want.has(path) && /^(people|groups|links)\//.test(path) && pending.get(path) !== null) pending.set(path, null);
  }
  flush();
}
async function flush() {
  if (flushing) return;
  flushing = true;
  let failed = 0;
  while (pending.size) {
    const batch = [...pending].slice(0, 4);   // quelques documents à la fois, jamais deux écritures sur le même
    await Promise.all(batch.map(async ([path, j]) => {
      try {
        if (j === null) { await db.doc(path).delete(); saved.delete(path); }
        else { await db.doc(path).set(JSON.parse(j)); saved.set(path, j); }
        if (pending.get(path) === j) pending.delete(path);
      } catch (e) {
        failed++;
        if (pending.get(path) === j) pending.delete(path);
        toast(e && e.code === 'quota_exceeded' ? 'Base pleine : supprime des notes anciennes' : "Échec de l'enregistrement, réessaie");
      }
    }));
  }
  flushing = false;
  if (failed) rebuild();
}
// pour l'inbox, écrite en dehors de l'état
const enqueue = (fn) => fn().catch(() => toast("Échec de l'enregistrement, réessaie"));
const remote = { people: null, groups: null, links: null, settings: null };
function normPerson(p, id) {
  return { name: '?', ring: 1, groups: [], birthday: '', info: '', topics: [], events: [], notes: [], lastSeen: '', created: today(), ...p, id };
}
function withPending(coll) {
  const m = new Map(remote[coll]);
  for (const [path, j] of pending) {
    if (!path.startsWith(coll + '/')) continue;
    const id = path.slice(coll.length + 1);
    if (j === null) m.delete(id); else m.set(id, JSON.parse(j));
  }
  return m;
}
function rebuild() {
  if (!remote.people || !remote.groups || !remote.links || !remote.settings) return;
  const sp = pending.get('meta/settings');
  state = {
    ...blank(),
    people: [...withPending('people')].map(([id, p]) => normPerson(structuredClone(p), id)).sort((a, b) => a.id.localeCompare(b.id)),
    groups: [...withPending('groups')].map(([id, g]) => ({ color: '#8f7dff', ...structuredClone(g), id })),
    links: [...withPending('links')].map(([id, l]) => ({ ...structuredClone(l), id })),
    settings: { ...blank().settings, ...structuredClone(sp ? JSON.parse(sp) : remote.settings) },
  };
  state.people.forEach((p) => p.notes.sort((a, b) => (b.date || '').localeCompare(a.date || '')));
  if (loadState !== 'ready') { loadState = 'ready'; start(); } else renderAll();
}
function subscribe(coll) {
  db.collection(coll).onSnapshot((snap) => {
    const m = new Map(snap.docs.map((d) => [d.id, d.data()]));
    if (coll === 'inbox') {
      inbox = [...m].map(([id, d]) => ({ id, text: String(d.text || ''), created: String(d.created || '') })).filter((x) => x.text).sort((a, b) => a.created.localeCompare(b.created));
      renderAll(); return;
    }
    for (const k of [...saved.keys()]) if (k.startsWith(coll + '/') && !m.has(k.slice(coll.length + 1))) saved.delete(k);
    m.forEach((v, id) => saved.set(coll + '/' + id, stable(v)));
    remote[coll] = m;
    rebuild();
  }, () => { if (loadState !== 'ready') { loadState = 'nodb'; renderAll(); } else toast('Connexion aux données perdue'); });
}
async function init() {
  renderAll();
  for (let i = 0; i < 30 && !(window.claude && window.claude.use); i++) await new Promise((r) => setTimeout(r, 100));
  const [d, dict, smp, dl] = await Promise.all(['db', 'dictation', 'sample', 'downloads'].map(use));
  db = d; caps.dictation = dict; caps.sample = smp; caps.downloads = dl;
  if (!db) { loadState = 'nodb'; renderAll(); return; }
  setTimeout(() => { if (loadState === 'loading') { loadState = 'slow'; renderAll(); } }, 10000);
  ['people', 'groups', 'links', 'inbox'].forEach(subscribe);
  db.doc('meta/settings').onSnapshot((snap) => {
    const v = snap.exists ? snap.data() : {};
    if (snap.exists) saved.set('meta/settings', stable(v));
    remote.settings = v;
    rebuild();
  }, () => {});
}

/* petite boîte de confirmation (les confirm() du navigateur sont bloqués ici) */
function ask(message, ok = 'Confirmer', no = 'Annuler') {
  return new Promise((resolve) => {
    const box = document.createElement('div');
    box.className = 'ask';
    box.innerHTML = `<div class="ask-card" role="alertdialog" aria-modal="true"><p></p><div class="row" style="justify-content:flex-end"><button class="btn ghost" value="0"></button><button class="btn primary" value="1"></button></div></div>`;
    box.querySelector('p').textContent = message;
    box.querySelector('button[value="1"]').textContent = ok;
    box.querySelector('button[value="0"]').textContent = no;
    box.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b && e.target !== box) return;
      box.remove(); resolve(b ? b.value === '1' : false);
    });
    document.body.appendChild(box);
    box.querySelector('button[value="1"]').focus();
  });
}

const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
const person = (id) => state.people.find((p) => p.id === id);
const group = (id) => state.groups.find((g) => g.id === id);
function newPerson(name, ring = 1, groups = []) {
  const p = { id: uid(), name: name.trim(), ring, groups, birthday: '', info: '', topics: [], events: [], notes: [], lastSeen: '', created: today() };
  state.people.push(p);
  return p;
}
function newGroup(name) {
  const g = { id: uid(), name: name.trim(), color: COLORS[state.groups.length % COLORS.length] };
  state.groups.push(g);
  return g;
}

/* ---------- dates & texte ---------- */
const pad = (n) => String(n).padStart(2, '0');
const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const today = () => iso(new Date());
const toDate = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const daysFrom = (s) => Math.round((toDate(s) - toDate(today())) / 86400000);
const fmtDay = (s) => toDate(s).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
function rel(n) {
  if (n === 0) return "aujourd'hui";
  if (n === 1) return 'demain';
  if (n === -1) return 'hier';
  if (n === 2) return 'après-demain';
  return n > 0 ? `dans ${n} j` : `il y a ${-n} j`;
}
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const norm = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const de = (name) => (/^[aeiouyhàâäéèêëîïôöûüœ]/i.test(name) ? `d'${name}` : `de ${name}`);
const findByName = (name) => state.people.find((p) => norm(p.name) === norm(name));
/* ---------- doublons ----------
   « Alyson », « Alison » et « allison » se ressemblent ; « Alyson » et « Alyson Martin » aussi. */
const sound = (s) => norm(s).replace(/\(.*?\)/g, '').replace(/[^a-z ]/g, '').replace(/ph/g, 'f').replace(/([^cps])h/g, '$1')
  .replace(/y/g, 'i').replace(/(.)\1+/g, '$1').replace(/e\b/g, '').replace(/\s+/g, ' ').trim();
function alike(a, b) {
  const x = sound(a), y = sound(b);
  if (!x || !y) return false;
  if (x === y) return true;
  const [fx, ...rx] = x.split(' '), [fy, ...ry] = y.split(' ');
  return fx === fy && (!rx.length || !ry.length);   // même prénom, l'un des deux sans nom
}
const pairKey = (a, b) => [a, b].sort().join('|');
const apart = (a, b) => (state.settings.notDup || []).includes(pairKey(a, b));
const similarTo = (name, except) => state.people.filter((x) => x.id !== except && norm(x.name) !== norm(name) && alike(x.name, name));
function dupPairs() {
  const out = [], ps = state.people;
  for (let i = 0; i < ps.length; i++) for (let j = i + 1; j < ps.length; j++) {
    if (alike(ps[i].name, ps[j].name) && !apart(ps[i].id, ps[j].id)) out.push([ps[i], ps[j]]);
  }
  return out;
}
function markApart(id, ids) {
  if (!ids || !ids.length) return;
  const set = new Set(state.settings.notDup || []);
  ids.forEach((o) => set.add(pairKey(id, o)));
  state.settings.notDup = [...set];
}
// une personne connue sous ce nom exact, sinon la seule qui lui ressemble (dictée approximative)
const matchPerson = (name) => findByName(name) || ((l) => (l.length === 1 ? l[0] : null))(similarTo(name));
// avant de créer quelqu'un : « Alyson existe déjà, c'est elle ? »
async function existingOrNew(name) {
  const exact = findByName(name);
  if (exact) return { p: exact };
  const sim = similarTo(name);
  for (const q of sim) {
    if (await ask(`${q.name} (${subtitle(q)}) est déjà dans tes cercles. C'est la même personne que « ${name} » ?`, 'Oui, c\'est la même', 'Non, une autre')) return { p: q };
  }
  return { p: null, apart: sim.map((q) => q.id) };
}
// tout regrouper dans « keep » : rien n'est perdu
function mergePeople(keepId, dropId, name) {
  const k = person(keepId), d = person(dropId);
  if (!k || !d || k === d) return;
  if (name && name.trim()) k.name = name.trim();
  k.ring = Math.min(k.ring, d.ring);
  k.groups = [...new Set([...k.groups, ...d.groups])];
  k.birthday = k.birthday || d.birthday;
  if (!k.occ && d.occ) { k.occ = d.occ; if (d.occYear) k.occYear = d.occYear; }
  k.occAt = k.occAt || d.occAt || '';
  const infos = [k.info, d.info].map((x) => (x || '').trim()).filter(Boolean);
  k.info = [...new Set(infos)].join('\n');
  const uniq = (arr, key) => { const seen = new Set(); return arr.filter((x) => { const kk = key(x); if (seen.has(kk)) return false; seen.add(kk); return true; }); };
  k.notes = uniq([...k.notes, ...d.notes], (n) => n.date + norm(n.text)).sort((a, b) => b.date.localeCompare(a.date));
  k.topics = uniq([...k.topics, ...d.topics], (t) => norm(t.text));
  k.events = uniq([...k.events, ...d.events], (e) => e.date + norm(e.text));
  if ((d.lastSeen || '') > (k.lastSeen || '')) { k.lastSeen = d.lastSeen; if (d.prevSeen != null) k.prevSeen = d.prevSeen; else delete k.prevSeen; }
  if (d.created && (!k.created || d.created < k.created)) k.created = d.created;
  const pairs = new Set();
  state.links = state.links.map((l) => ({ ...l, from: l.from === d.id ? k.id : l.from, to: l.to === d.id ? k.id : l.to }))
    .filter((l) => { if (l.from === l.to) return false; const pk = pairKey(l.from, l.to); if (pairs.has(pk)) return false; pairs.add(pk); return true; });
  state.people = state.people.filter((x) => x.id !== d.id);
  state.settings.notDup = (state.settings.notDup || []).filter((x) => !x.split('|').includes(d.id));
  if (cloudSel === d.id) cloudSel = k.id;
  trail = trail.map((x) => (x === d.id ? k.id : x));
  if (captureFor === d.id) captureFor = k.id;
}
// pour proposer de garder la fiche la plus remplie
const weight = (p) => p.notes.length + p.topics.length + p.events.length + (p.info ? 2 : 0) + (p.birthday ? 2 : 0) + p.groups.length + relativesOf(p).length + (p.ring === 0 ? 50 : p.ring === 1 ? 1 : 0);
const initials = (name) => name.replace(/\(.*?\)/g, '').trim().split(/[\s-]+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('') || '?';

/* anniversaire saisi « 12/03 » ou « 12/03/1988 » */
function parseBirthday(s) {
  const m = (s || '').match(/^\s*(\d{1,2})[\/.\- ](\d{1,2})(?:[\/.\- ](\d{4}))?\s*$/);
  if (!m) return null;
  return { d: +m[1], m: +m[2], y: m[3] ? +m[3] : null };
}
function birthdayIn(p) {
  const b = parseBirthday(p.birthday);
  if (!b) return null;
  const now = toDate(today());
  let next = new Date(now.getFullYear(), b.m - 1, b.d);
  const last = new Date(now.getFullYear() - (next > now ? 1 : 0), b.m - 1, b.d);
  if (next < now) next = new Date(now.getFullYear() + 1, b.m - 1, b.d);
  const ahead = Math.round((next - now) / 86400000);
  const since = Math.round((now - last) / 86400000);
  return { ahead, since, age: b.y ? next.getFullYear() - b.y : null, date: iso(next) };
}

/* ---------- relations ---------- */
// un lien {from, to, label} se lit : « to est le/la <label> de from »
// liens proposés dans la liste (on peut toujours en écrire un autre) ; f = nom féminin (la / sa)
const RELATIONS = [
  ['femme', 'f'], ['mari', 'm'], ['compagne', 'f'], ['compagnon', 'm'], ['copine', 'f'], ['copain', 'm'], ['conjoint·e', 'm'], ['conjointe', 'f'], ['conjoint', 'm'], ['épouse', 'f'], ['époux', 'm'],
  ['fille', 'f'], ['fils', 'm'], ['enfant', 'm'], ['mère', 'f'], ['père', 'm'], ['sœur', 'f'], ['frère', 'm'],
  ['belle-sœur', 'f'], ['beau-frère', 'm'], ['belle-mère', 'f'], ['beau-père', 'm'], ['grand-mère', 'f'], ['grand-père', 'm'],
  ['petite-fille', 'f'], ['petit-fils', 'm'], ['tante', 'f'], ['oncle', 'm'], ['cousine', 'f'], ['cousin', 'm'], ['nièce', 'f'], ['neveu', 'm'],
  ['amie', 'f'], ['ami', 'm'], ['meilleure amie', 'f'], ['meilleur ami', 'm'], ['collègue', 'm'], ['cheffe', 'f'], ['chef', 'm'],
  ['colocataire', 'm'], ['voisine', 'f'], ['voisin', 'm'], ['ex', 'm'],
];
const relGender = (label) => (RELATIONS.find(([l]) => norm(l) === norm(label || '')) || [])[1];
const vowel = (w) => /^[aeiouyhàâäéèêëîïôöûüœ]/i.test(w);
const theRel = (label) => (vowel(label) ? `l'${label}` : relGender(label) === 'f' ? `la ${label}` : `le ${label}`);
const hisRel = (label) => (vowel(label) || relGender(label) !== 'f' ? `son ${label}` : `sa ${label}`);
/* ---------- déductions familiales ----------
   Les frères et sœurs de mes frères et sœurs sont mes frères et sœurs ; les enfants d'un même parent forment
   une fratrie et ont les mêmes parents ; le frère de mon conjoint est mon beau-frère ; l'enfant de ma sœur
   est mon neveu. Ces liens ne sont pas enregistrés : ils se recalculent à partir de ceux que tu as notés. */
const KIN = {
  sib: ['frère', 'sœur'], child: ['fils', 'fille', 'enfant'], parent: ['père', 'mère', 'parent'],
  spouse: ['femme', 'mari', 'épouse', 'époux', 'compagne', 'compagnon', 'conjoint·e', 'conjoint', 'conjointe'],
  partner: ['copine', 'copain'],
  wider: ['belle-sœur', 'beau-frère', 'belle-mère', 'beau-père', 'grand-mère', 'grand-père', 'petite-fille', 'petit-fils', 'tante', 'oncle', 'cousine', 'cousin', 'nièce', 'neveu', 'frère/sœur', 'beau-frère/belle-sœur', 'neveu/nièce', 'beau-parent'],
};
const kinOf = (label) => { const n = norm(label || '').replace('soeur', 'sœur'); for (const [k, ls] of Object.entries(KIN)) if (ls.some((x) => norm(x).replace('soeur', 'sœur') === n)) return k; return null; };
const NEUTRAL = ['enfant', 'parent', 'conjoint·e', 'conjoint', 'collègue', 'colocataire', 'ex'];
function genderOf(p) {
  if (!p) return null;
  if (p.sex === 'm' || p.sex === 'f') return p.sex;
  for (const l of state.links) {
    if (l.to !== p.id) continue;
    const lab = norm(l.label || '');
    if (NEUTRAL.some((x) => norm(x) === lab)) continue;
    const g = RELATIONS.find(([x]) => norm(x) === lab.replace('soeur', 'sœur'));
    if (g) return g[1];
  }
  return null;
}
let infCache = { key: '', links: [] };
function inferredLinks() {
  const key = stable(state.links) + state.people.map((p) => p.id + (p.sex || '')).join(',');
  if (infCache.key === key) return infCache.links;
  const ids = new Set(state.people.map((p) => p.id));
  const real = state.links.filter((l) => ids.has(l.from) && ids.has(l.to));
  const has = new Set(real.map((l) => pairKey(l.from, l.to)));
  const add = (m, a, b) => { if (!m.has(a)) m.set(a, new Set()); m.get(a).add(b); };
  const parentsOf = new Map(), spouses = new Map(), up = new Map();
  const find = (x) => { while (up.has(x)) x = up.get(x); return x; };
  const union = (a, b) => { const ra = find(a), rb = find(b); if (ra !== rb) up.set(ra, rb); };
  for (const l of real) {
    const k = kinOf(l.label);
    if (k === 'sib') union(l.from, l.to);
    if (k === 'child') add(parentsOf, l.to, l.from);
    if (k === 'parent') add(parentsOf, l.from, l.to);
    if (k === 'spouse') { add(spouses, l.from, l.to); add(spouses, l.to, l.from); }
  }
  for (let it = 0; it < 4; it++) {
    const kids = new Map();
    for (const [c, ps] of parentsOf) for (const x of ps) add(kids, x, c);
    for (const cs of kids.values()) { const a = [...cs]; a.slice(1).forEach((c) => union(a[0], c)); }
    const fam = new Map();
    for (const id of ids) add(fam, find(id), id);
    for (const ms of fam.values()) {
      if (ms.size < 2) continue;
      const all = new Set();
      ms.forEach((m) => (parentsOf.get(m) || []).forEach((x) => all.add(x)));
      ms.forEach((m) => all.forEach((x) => { if (x !== m && !ms.has(x)) add(parentsOf, m, x); }));
    }
  }
  const sibs = (id) => [...ids].filter((x) => x !== id && find(x) === find(id));
  const L = { sib: ['frère', 'sœur', 'frère/sœur'], child: ['fils', 'fille', 'enfant'], inlaw: ['beau-frère', 'belle-sœur', 'beau-frère/belle-sœur'],
    nephew: ['neveu', 'nièce', 'neveu/nièce'], pil: ['beau-père', 'belle-mère', 'beau-parent'], gp: ['grand-père', 'grand-mère', 'grand-parent'], cousin: ['cousin', 'cousine', 'cousin(e)'] };
  const lab = (t, id) => { const g = genderOf(person(id)); return L[t][g === 'm' ? 0 : g === 'f' ? 1 : 2]; };
  const out = [];
  const push = (from, to, label, why) => {
    if (from === to) return;
    const k = pairKey(from, to);
    if (has.has(k)) return;
    has.add(k); out.push({ id: 'inf-' + k, from, to, label, why, inferred: true });
  };
  const nm = (id) => person(id).name;
  for (const p of state.people) {
    const S = sibs(p.id);
    S.forEach((s) => push(p.id, s, lab('sib', s), 'même fratrie'));
    (parentsOf.get(p.id) || []).forEach((x) => push(x, p.id, lab('child', p.id), S.length ? 'parent de la fratrie' : 'parent'));
  }
  for (const p of state.people) {
    const S = sibs(p.id);
    (spouses.get(p.id) || []).forEach((sp) => {
      sibs(sp).forEach((s) => push(p.id, s, lab('inlaw', s), `par ${nm(sp)}`));
      (parentsOf.get(sp) || []).forEach((x) => push(p.id, x, lab('pil', x), `par ${nm(sp)}`));
    });
    S.forEach((s) => (spouses.get(s) || []).forEach((sp) => push(p.id, sp, lab('inlaw', sp), `par ${nm(s)}`)));
    S.forEach((s) => { for (const [c, ps] of parentsOf) if (ps.has(s) && !ps.has(p.id) && c !== p.id) push(p.id, c, lab('nephew', c), `par ${nm(s)}`); });
  }
  // grands-parents : les parents de mes parents ; cousins : les enfants des frères et sœurs de mes parents
  for (const p of state.people) {
    for (const x of parentsOf.get(p.id) || []) {
      for (const y of parentsOf.get(x) || []) push(p.id, y, lab('gp', y), `par ${nm(x)}`);
      for (const s of sibs(x)) for (const [c, ps] of parentsOf) if (ps.has(s) && c !== p.id && !sibs(p.id).includes(c)) push(p.id, c, lab('cousin', c), `par ${nm(x)}`);
    }
  }
  infCache = { key, links: out };
  return out;
}
/* ---------- le même lien vu de l'autre côté ----------
   « Mathilde est la sœur de Damien » se lit, depuis Mathilde : « Damien est son frère ». */
const TRI = { sib: ['frère', 'sœur', 'frère/sœur'], child: ['fils', 'fille', 'enfant'], parent: ['père', 'mère', 'parent'], spouse: ['mari', 'femme', 'conjoint·e'],
  comp: ['compagnon', 'compagne', 'compagnon/compagne'], cop: ['copain', 'copine', 'copain/copine'], gp: ['grand-père', 'grand-mère', 'grand-parent'],
  gc: ['petit-fils', 'petite-fille', 'petit-enfant'], unc: ['oncle', 'tante', 'oncle/tante'], nep: ['neveu', 'nièce', 'neveu/nièce'], cous: ['cousin', 'cousine', 'cousin(e)'],
  inl: ['beau-frère', 'belle-sœur', 'beau-frère/belle-sœur'], pil: ['beau-père', 'belle-mère', 'beau-parent'], cil: ['gendre', 'belle-fille', 'gendre/belle-fille'],
  friend: ['ami', 'amie', 'ami(e)'], best: ['meilleur ami', 'meilleure amie', 'meilleur(e) ami(e)'], neigh: ['voisin', 'voisine', 'voisin(e)'], coll: ['collègue', 'collègue', 'collègue'] };
const INV = { sib: 'sib', child: 'parent', parent: 'child', spouse: 'spouse', comp: 'comp', cop: 'cop', gp: 'gc', gc: 'gp', unc: 'nep', nep: 'unc', cous: 'cous',
  inl: 'inl', pil: 'cil', cil: 'pil', friend: 'friend', best: 'best', neigh: 'neigh', coll: 'coll' };
const EXTRA = { époux: 'spouse', épouse: 'spouse', conjoint: 'spouse', conjointe: 'spouse' };
const relClass = (label) => {
  const n = norm(label || '').replace('soeur', 'sœur');
  if (EXTRA[n]) return EXTRA[n];
  for (const [k, t] of Object.entries(TRI)) if (t.some((x) => norm(x).replace('soeur', 'sœur') === n)) return k;
  return null;
};
const gIdx = (g) => (g === 'm' ? 0 : g === 'f' ? 1 : 2);
// « to est <label> de from » ; ce que from est pour to
const inverseLabel = (label, fromPerson) => { const c = relClass(label); return c ? TRI[INV[c]][gIdx(genderOf(fromPerson))] : (label || 'proche'); };
// proximité de parenté avec le centre (toi, ton/ta conjoint·e) : 1 = parents, frères et sœurs, enfants ; 2 = grands-parents, oncles, tantes, neveux, beaux-…
const KIN_W = { sib: [1, 0], child: [1, 1], parent: [1, -1], spouse: [1, 0], comp: [1, 0], cop: [1, 0], gp: [2, -2], gc: [2, 2], unc: [2, -1], nep: [2, 1], cous: [3, 0], inl: [2, 0], pil: [2, -1], cil: [2, 1] };
function kinship() {
  const res = new Map();
  const edges = new Map();
  for (const l of [...state.links, ...inferredLinks()]) {
    const w = KIN_W[relClass(l.label)];
    if (!w || !person(l.from) || !person(l.to)) continue;
    if (!edges.has(l.from)) edges.set(l.from, []); if (!edges.has(l.to)) edges.set(l.to, []);
    edges.get(l.from).push([l.to, w[0], w[1]]); edges.get(l.to).push([l.from, w[0], -w[1]]);
  }
  const queue = state.people.filter((p) => p.ring === 0).map((p) => [p.id, 0, 0]);
  queue.forEach(([id]) => res.set(id, { deg: 0, gen: 0 }));
  while (queue.length) {
    queue.sort((a, b) => a[1] - b[1]);
    const [id, d, g] = queue.shift();
    if (res.get(id).deg < d) continue;
    for (const [o, w, dg] of edges.get(id) || []) {
      const nd = d + w;
      if (!res.has(o) || res.get(o).deg > nd) { res.set(o, { deg: nd, gen: g + dg }); queue.push([o, nd, g + dg]); }
    }
  }
  return res;
}
// le foyer : un couple se tient côte à côte
function householdOf(p) {
  const sp = state.links.find((l) => (l.from === p.id || l.to === p.id) && ['spouse', 'comp', 'cop'].includes(relClass(l.label)));
  return sp ? [sp.from, sp.to].sort().join('|') : p.id;
}
// lien de famille proche : pour garder ensemble parents, enfants et fratries
const isFam = (l) => ['sib', 'child', 'parent', 'spouse', 'partner'].includes(kinOf(l.label));

/* un lien {from, to, label} se lit « to est le/la <label> de from » : on ne le dit qu'une fois,
   il apparaît sur les deux fiches. Avec deduced, on ajoute les liens déduits. */
function relativesOf(p, deduced = false) {
  return (deduced ? [...state.links, ...inferredLinks()] : state.links).flatMap((l) => {
    const label = l.label || 'proche';
    if (l.from === p.id && person(l.to)) {
      const o = person(l.to);
      return [{ link: l, other: o, short: `${o.name} (${hisRel(label)})`, sentence: `${o.name} est ${theRel(label)} ${de(p.name)}` }];
    }
    if (l.to === p.id && person(l.from)) {
      const o = person(l.from);
      return [{ link: l, other: o, reverse: true, short: `${cap(label)} ${de(o.name)}`, sentence: `${p.name} est ${theRel(label)} ${de(o.name)}` }];
    }
    return [];
  });
}
const relationLine = (p) => relativesOf(p).map((r) => r.short).join(' · ');
/* ---------- occupation : métier, classe, études ----------
   Une classe (CP, 4e, Terminale…) avance toute seule à chaque rentrée. */
const CLASSES = ['Petite section', 'Moyenne section', 'Grande section', 'CP', 'CE1', 'CE2', 'CM1', 'CM2', '6e', '5e', '4e', '3e', 'Seconde', 'Première', 'Terminale'];
const CLASS_ALIASES = { ps: 0, 'petite section': 0, ms: 1, 'moyenne section': 1, gs: 2, 'grande section': 2, cp: 3, ce1: 4, ce2: 5, cm1: 6, cm2: 7,
  '6e': 8, '6eme': 8, sixieme: 8, '5e': 9, '5eme': 9, cinquieme: 9, '4e': 10, '4eme': 10, quatrieme: 10, '3e': 11, '3eme': 11, troisieme: 11,
  seconde: 12, '2nde': 12, '2de': 12, premiere: 13, '1ere': 13, terminale: 14, tle: 14, term: 14 };
const classIndex = (occ) => { const k = norm(occ || '').replace(/^en /, '').replace(/[.\s]+/g, ' ').trim(); return k in CLASS_ALIASES ? CLASS_ALIASES[k] : -1; };
const schoolYear = (d = new Date()) => (d.getMonth() >= 8 ? d.getFullYear() : d.getFullYear() - 1);   // la rentrée, en septembre
const OCC_COMMON = ['Étudiant·e', 'Retraité·e', 'En recherche d\'emploi', 'Congé parental', 'Crèche', 'Nounou'];
// l'occupation d'aujourd'hui : { text, cls } ; une classe notée il y a deux ans a gagné deux niveaux
function occNow(p) {
  if (!p.occ) return null;
  const i = classIndex(p.occ);
  if (i < 0) return { text: p.occ, cls: -1 };
  const j = i + Math.max(0, schoolYear() - (p.occYear || schoolYear()));
  return j < CLASSES.length ? { text: CLASSES[j], cls: j } : { text: 'Après le bac', cls: CLASSES.length };
}
const occLine = (p) => { const o = occNow(p); return o ? `${o.text}${p.occAt ? ` (${p.occAt})` : ''}` : (p.occAt || ''); };
function setOcc(p, occ, at) {
  occ = (occ || '').trim();
  const i = classIndex(occ);
  p.occ = i >= 0 ? CLASSES[i] : occ;
  if (i >= 0) p.occYear = schoolYear(); else delete p.occYear;
  if (at !== undefined) p.occAt = (at || '').trim();
}
function subtitle(p) {
  const base = subtitleBase(p), o = occLine(p);
  return o ? `${base} · ${o}` : base;
}
function subtitleBase(p) {
  if (p.ring === 0) return 'Au centre';
  if (p.ring === 2) {
    const l = state.links.find((x) => x.to === p.id && person(x.from) && person(x.from).ring < 2);
    if (l) return `${cap(l.label || 'proche')} ${de(person(l.from).name)}`;  // ex. « Femme de Benjamin »
    const l2 = state.links.find((x) => x.from === p.id && person(x.to) && person(x.to).ring < 2);
    if (l2) return `Proche ${de(person(l2.to).name)}`;
    return 'Niveau 2';
  }
  return p.groups.map((id) => group(id)?.name).filter(Boolean).join(' · ') || 'Niveau 1';
}
// pour un niveau 2, la personne de niveau 1 à qui en parler
// un proche de niveau 2, tu ne le connais pas : tu as de ses nouvelles par la personne principale la plus proche de lui
// (la sœur d'Eileen → Eileen ; la fille de la femme de Bruno → Bruno)
function hubOf(p) {
  if (p.ring < 2) return p;
  const seen = new Set([p.id]);
  let front = [p];
  while (front.length) {
    const next = [];
    for (const x of front) {
      const rels = relativesOf(x, true);
      const direct = rels.find((r) => r.other.ring === 1 && !r.link.inferred) || rels.find((r) => r.other.ring === 1) || rels.find((r) => r.other.ring === 0);
      if (direct) return direct.other;
      rels.forEach((r) => { if (!seen.has(r.other.id)) { seen.add(r.other.id); next.push(r.other); } });
    }
    front = next;
  }
  return p;
}
// ce que q est pour hub, en toutes lettres : « sa sœur », « son fils », « la fille de sa femme »
function roleTo(hub, q) {
  const r = relativesOf(hub, true).find((x) => x.other.id === q.id);
  if (r) return hisRel(r.reverse ? inverseLabel(r.link.label, r.other) : (r.link.label || 'proche'));
  for (const m of relativesOf(q, true)) {
    const r2 = relativesOf(hub, true).find((x) => x.other.id === m.other.id);
    if (r2) {
      const mid = r2.reverse ? inverseLabel(r2.link.label, r2.other) : (r2.link.label || 'proche');
      const qm = m.reverse ? (m.link.label || 'proche') : inverseLabel(m.link.label, q);
      return `${theRel(qm)} de ${hisRel(mid)}`;
    }
  }
  return 'un proche';
}
const colorOf = (p) => {
  const g = state.groups.find((x) => p.groups.includes(x.id));
  if (g) return g.color;
  if (p.ring === 2) { const h = hubOf(p); if (h !== p) return colorOf(h); }
  return p.ring === 0 ? '#7c6cff' : '#8b90aa';
};
const avatar = (p, big) => `<span class="avatar${big ? ' big' : ''}${p.ring === 2 ? ' r2' : ''}" style="--c:${colorOf(p)}" data-action="open" data-id="${p.id}">${esc(initials(p.name))}</span>`;

/* ---------- de quoi parler ---------- */
function talkingPoints(p) {
  const hub = hubOf(p);
  // un niveau 2 : tout se demande à la personne principale par qui tu as ses nouvelles
  if (p.ring === 2 && hub !== p) {
    const role = roleTo(hub, p);
    const out = [{ tag: `Par ${hub.name}`, c: '#2f7d5b', text: `Pour avoir des nouvelles de ${p.name}, passe par ${hub.name} : ${p.name} est ${role}.` }];
    const b = birthdayIn(p);
    if (b && b.ahead <= 14) out.push({ tag: 'Anniversaire', c: '#8a3a52', text: `Anniversaire de ${p.name} ${b.ahead === 0 ? "aujourd'hui" : rel(b.ahead)}${b.age ? `, ${b.age} ans` : ''} : tu peux en parler à ${hub.name}` });
    pointsAbout(p, '', hub).forEach((x) => out.push(x));
    for (const t of p.topics.filter((t) => !t.done)) out.push({ tag: 'À demander', c: '#9a6a12', text: `À ${hub.name} : ${t.text}`, act: 'topic-toggle', pid: p.id, iid: t.id });
    const last = p.notes[0];
    if (last) out.push({ tag: 'Dernière nouvelle', c: '#5d574c', text: last.text, when: fmtDay(last.date) });
    return out;
  }
  const out = [];
  const b = birthdayIn(p);
  if (b && b.ahead <= 14) out.push({ tag: 'Anniversaire', c: '#8a3a52', text: b.ahead === 0 ? `C'est son anniversaire aujourd'hui${b.age ? ` (${b.age} ans)` : ''} !` : `Anniversaire ${rel(b.ahead)} (${fmtDay(b.date)})${b.age ? `, ${b.age} ans` : ''}` });
  else if (b && b.since > 0 && b.since <= 5) out.push({ tag: 'Anniversaire', c: '#8a3a52', text: `C'était son anniversaire ${rel(-b.since)}` });
  pointsAbout(p, '', null).forEach((x) => out.push(x));
  for (const t of p.topics.filter((t) => !t.done)) out.push({ tag: 'À aborder', c: '#9a6a12', text: t.text, act: 'topic-toggle', pid: p.id, iid: t.id });

  // les proches de niveau 2 dont tu as des nouvelles par cette personne : c'est à elle qu'on les demande
  const mine = p.ring < 2 ? relatedSecondaries(p) : [];
  for (const q of mine) {
    const role = roleTo(p, q);
    const prefix = `${q.name} (${role}) : `;
    const qb = birthdayIn(q);
    if (qb && qb.ahead <= 14) out.push({ tag: 'Anniversaire', c: '#8a3a52', text: `${prefix}anniversaire ${qb.ahead === 0 ? "aujourd'hui" : rel(qb.ahead)}${qb.age ? `, ${qb.age} ans` : ''}` });
    pointsAbout(q, prefix, null).forEach((x) => out.push(x));
    for (const t of q.topics.filter((t) => !t.done)) out.push({ tag: 'À aborder', c: '#9a6a12', text: prefix + t.text, act: 'topic-toggle', pid: q.id, iid: t.id });
  }
  for (const q of mine) {
    const n = q.notes[0];
    out.push({ tag: 'Ses proches', c: '#2f7d5b', text: `Comment va ${q.name} (${roleTo(p, q)}) ?`, sub: n ? `${fmtDay(n.date)} : ${n.text}` : '' });
  }
  const last = p.notes[0];
  if (last) out.push({ tag: 'La dernière fois', c: '#5d574c', text: last.text, when: fmtDay(last.date) });
  return out;
}
// les niveaux 2 rattachés à p : ses proches directs, et ceux qui n'ont que lui comme porte d'entrée
function relatedSecondaries(p) {
  const set = new Map();
  relativesOf(p, true).filter((r) => r.other.ring === 2).forEach((r) => set.set(r.other.id, r.other));
  state.people.filter((q) => q.ring === 2 && !set.has(q.id) && hubOf(q) === p).forEach((q) => set.set(q.id, q));
  return [...set.values()];
}
// occupation scolaire et événements de q ; via : la personne à qui demander (pour un niveau 2)
function pointsAbout(q, prefix, via) {
  const out = [], month = new Date().getMonth(), ask = via ? `Demande à ${via.name} ` : '';
  const o = occNow(q);
  if (o && o.cls >= 0) {
    if (month === 8 && o.cls < CLASSES.length) out.push({ tag: 'Rentrée', c: '#3a6ea5', text: via ? `${ask}comment se passe la rentrée de ${q.name} en ${o.text}` : `${prefix}Comment se passe la rentrée en ${o.text} ?` });
    if (o.cls === 14 && month >= 4 && month <= 6) out.push({ tag: 'Bac', c: '#3a6ea5', text: via ? `${ask}comment ${q.name} prépare le bac` : `${prefix}Le bac, ça se prépare comment ?` });
    if (o.cls === 11 && month >= 4 && month <= 5) out.push({ tag: 'Brevet', c: '#3a6ea5', text: via ? `${ask}si ${q.name} est prêt(e) pour le brevet` : `${prefix}Le brevet approche : ça va ?` });
  }
  for (const e of q.events) {
    const d = daysFrom(e.date);
    if (d >= 0 && d <= 30) out.push({ tag: d === 0 ? "Aujourd'hui" : 'Bientôt', c: '#3a6ea5', text: `${prefix}${e.text}`, when: rel(d) });
    else if (d < 0 && d >= -30 && !e.done) out.push({ tag: 'Demander', c: '#b8502a', text: via ? `${ask}comment ça s'est passé : ${e.text}` : `Comment ça s'est passé ? ${prefix}${e.text}`, when: rel(d), act: 'event-done', pid: q.id, iid: e.id });
  }
  return out;
}
const hasNews = (p) => talkingPoints(p).some((t) => !['Ses proches', 'La dernière fois', 'Dernière nouvelle'].includes(t.tag) && !t.tag.startsWith('Par '));

function pointsHtml(points, withWho) {
  if (!points.length) return '<p class="empty">Rien de particulier pour l\'instant. Note ce qu\'on te raconte et les prochaines fois s\'en souviendront pour toi.</p>';
  return `<ul class="items topics">${points.map((t) => `
    <li>
      ${withWho && t.who ? avatar(t.who) : ''}
      <div class="grow">
        ${withWho && t.who ? `<span class="who" data-action="open" data-id="${t.who.id}">${esc(t.who.name)}</span><br>` : ''}
        <span class="tag" style="--c:${t.c}">${esc(t.tag)}</span><span class="what">${esc(t.text)}</span>
        ${t.sub ? `<div class="muted small">${esc(t.sub)}</div>` : ''}
      </div>
      ${t.when ? `<span class="when">${esc(t.when)}</span>` : ''}
      ${t.act ? `<button class="btn small" data-action="${t.act}" data-id="${t.pid}" data-item="${t.iid}">Fait</button>` : ''}
    </li>`).join('')}</ul>`;
}

/* ---------- vue « Aujourd'hui » ---------- */
function renderToday() {
  const view = document.getElementById('view-today');
  if (loadState !== 'ready') {
    view.innerHTML = `<div class="hero"><h1>Cercles</h1><p>${loadState === 'nodb'
      ? 'Tes données ne sont pas accessibles ici. Ouvre Cercles depuis claude.ai ou l\'app Claude, connecté à ton compte.'
      : loadState === 'slow' ? 'Les données mettent du temps à arriver… vérifie ta connexion.' : 'Chargement de tes cercles…'}</p></div>`;
    return;
  }
  const me = state.people.find((p) => p.ring === 0);
  const now = new Date();
  const evening = now.getHours() >= 17;
  const agenda = [], follow = [];
  for (const p of state.people) {
    const hub = hubOf(p);
    const sub = subtitle(p);
    const prefix = hub !== p ? `${p.name} (${roleTo(hub, p)}) : ` : '';
    const b = birthdayIn(p);
    if (b && b.ahead <= 7) agenda.push({ who: hub, tag: 'Anniversaire', c: '#8a3a52', text: `${hub !== p ? prefix : ''}anniversaire${b.age ? `, ${b.age} ans` : ''}`, when: rel(b.ahead), sort: b.ahead });
    for (const e of p.events) {
      const d = daysFrom(e.date);
      if (d >= 0 && d <= 7) agenda.push({ who: hub, tag: d === 0 ? "Aujourd'hui" : 'Bientôt', c: '#3a6ea5', text: prefix + e.text, when: rel(d), sort: d });
      if (d < 0 && d >= -14 && !e.done) follow.push({ who: hub, tag: 'Demander', c: '#b8502a', text: hub !== p ? `comment ça s'est passé pour ${p.name} (${roleTo(hub, p)}) : ${e.text}` : `comment ça s'est passé : ${e.text}`, when: rel(d), act: 'event-done', pid: p.id, iid: e.id, sort: -d });
    }
  }
  agenda.sort((a, b) => a.sort - b.sort);
  follow.sort((a, b) => a.sort - b.sort);
  const stale = state.people.filter((p) => p.ring === 1 && daysFrom(p.lastSeen || p.created || today()) <= -state.settings.staleDays)
    .sort((a, b) => (a.lastSeen || a.created || '').localeCompare(b.lastSeen || b.created || '')).slice(0, 5);
  const seenToday = state.people.filter((p) => p.lastSeen === today() && p.ring > 0);

  const html = `
    <div class="hero">
      <h1>${evening ? 'Bonsoir' : 'Bonjour'}${me ? ` <span>${esc(me.name)}</span>` : ''}</h1>
      <p>${agenda.length + follow.length ? 'Voici les nouvelles de tes proches.' : 'Rien de prévu chez tes proches ces jours-ci.'}</p>
      <div class="stats">
        <div class="stat"><b>${agenda.length}</b><span>cette semaine</span></div>
        <div class="stat"><b>${follow.length}</b><span>à demander</span></div>
        <div class="stat"><b>${state.people.filter((p) => p.ring > 0).length}</b><span>proches suivis</span></div>
      </div>
    </div>

    ${evening ? eveningCard(seenToday) : ''}

    <div class="row" style="margin-top:16px"><button class="btn primary grow" data-action="dictate"><svg viewBox="0 0 24 24" style="width:18px;height:18px;vertical-align:-3px;margin-right:6px"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0014 0M12 18v3"/></svg>Raconter ce que j'ai appris</button></div>

    ${inbox.length ? `<div class="card inbox" style="margin-top:14px">
      <div class="row"><div class="grow"><b>${inbox.length} message${inbox.length > 1 ? 's' : ''} dicté${inbox.length > 1 ? 's' : ''} à Claude</b>
        <div class="muted small">${esc(inbox[0].text.slice(0, 90))}${inbox[0].text.length > 90 ? '…' : ''}</div></div>
        <button class="btn small primary" data-action="inbox-open">Intégrer</button></div>
      <button class="btn small ghost" data-action="inbox-drop" style="margin-top:6px">Ignorer</button>
    </div>` : ''}

    <h2 class="section">Je vais voir…</h2>
    <div class="search-box"><svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg><input type="search" id="meet-search" placeholder="Qui vas-tu voir ? (prénom)" autocomplete="off"></div>
    <div id="meet-results"></div>

    <h2 class="section">Au programme <small>7 prochains jours</small></h2>
    <div class="card">${agenda.length ? pointsHtml(agenda, true) : '<p class="empty">Aucun événement ni anniversaire noté cette semaine.</p>'}</div>

    ${follow.length ? `<h2 class="section">À demander <small>c'est passé, prends des nouvelles</small></h2>
    <div class="card">${pointsHtml(follow, true)}</div>` : ''}

    ${stale.length ? `<h2 class="section">Ça fait longtemps</h2>
    <div class="card"><ul class="items">${stale.map((p) => `
      <li>${avatar(p)}<div class="grow"><span class="who" data-action="open" data-id="${p.id}">${esc(p.name)}</span>
        <div class="muted small">${p.lastSeen ? `Vu(e) ${rel(daysFrom(p.lastSeen))}` : 'Pas encore de nouvelles notées'}</div></div>
        <button class="btn small" data-action="seen" data-id="${p.id}">Vu aujourd'hui</button></li>`).join('')}</ul></div>` : ''}

    ${evening ? '' : eveningCard(seenToday)}
  `;
  view.innerHTML = html;
}
function eveningCard(seen) {
  return `
    <h2 class="section">Ce soir</h2>
    <div class="card evening">
      <h3>Qu'as-tu appris aujourd'hui ?</h3>
      <p style="margin:0 0 8px;line-height:1.45;opacity:.92">Un collègue t'a parlé de ses vacances, une amie de son nouveau boulot ? Note-le tant que c'est frais.</p>
      ${seen.length ? `<div class="muted small">Tu as vu aujourd'hui :</div><div class="seen-list">${seen.map((p) => `<button class="chip" style="--c:${colorOf(p)}" data-action="capture" data-id="${p.id}"><span class="dot"></span>${esc(p.name)}</button>`).join('')}</div>` : ''}
      <div class="row" style="margin-top:12px"><button class="btn" data-action="capture">Noter quelque chose</button></div>
    </div>`;
}
function renderMeetResults(q) {
  const box = document.getElementById('meet-results');
  if (!box) return;
  if (!q.trim()) { box.innerHTML = ''; return; }
  const hits = state.people.filter((p) => norm(p.name).includes(norm(q)))
    .sort((a, b) => (norm(b.name).startsWith(norm(q)) - norm(a.name).startsWith(norm(q))) || a.ring - b.ring);
  // on ne va pas voir un proche de niveau 2 : on va voir la personne par qui on a ses nouvelles
  const found = [], via = new Map();
  for (const p of hits) {
    const h = hubOf(p);
    if (h !== p) { if (!via.has(h.id)) via.set(h.id, []); via.get(h.id).push(p); }
    if (!found.includes(h)) found.push(h);
  }
  box.innerHTML = found.slice(0, 4).map((p) => `
    <div class="card" style="margin-top:10px">
      <div class="row" style="margin-bottom:6px">${avatar(p)}<div class="grow"><span class="who" data-action="open" data-id="${p.id}" style="font-weight:700">${esc(p.name)}</span><div class="muted small">${esc(subtitle(p))}</div></div></div>
      ${via.has(p.id) ? `<p class="muted small" style="margin:0 0 6px">${via.get(p.id).map((x) => `${esc(x.name)} est ${esc(roleTo(p, x))}`).join(', ')} : c'est par ${esc(p.name)} que tu as de ses nouvelles.</p>` : ''}
      ${pointsHtml(talkingPoints(p))}
    </div>`).join('') || '<p class="empty">Personne de ce nom. <a href="#" data-action="capture">L\'ajouter ?</a></p>';
}

/* ---------- suppression ---------- */
// supprime des personnes, leurs liens, et les proches de niveau 2 qui n'étaient rattachés qu'à elles
async function deletePeople(ids) {
  const gone = new Set(ids);
  const orphans = state.people.filter((q) => q.ring === 2 && !gone.has(q.id) && relativesOf(q).length && relativesOf(q).every((r) => gone.has(r.other.id)));
  const names = ids.map((id) => person(id)?.name).filter(Boolean);
  const msg = `Supprimer ${names.length > 3 ? `${names.length} personnes` : names.join(', ')} et tout ce que tu as noté ?`
    + (orphans.length === 1 ? ` ${orphans[0].name}, qui n'était lié(e) qu'à ${names.length > 1 ? 'elles' : 'cette personne'}, sera aussi supprimé(e).`
      : orphans.length ? ` Leurs proches ${orphans.map((q) => q.name).join(', ')}, liés à elles seules, seront aussi supprimés.` : '');
  if (!await ask(msg, 'Supprimer')) return false;
  orphans.forEach((q) => gone.add(q.id));
  state.people = state.people.filter((x) => !gone.has(x.id));
  state.links = state.links.filter((l) => !gone.has(l.from) && !gone.has(l.to));
  if (cloudSel && gone.has(cloudSel)) { cloudSel = null; trail = []; }
  save();
  toast(gone.size > 1 ? `${gone.size} personnes supprimées` : `${names[0]} supprimé(e)`);
  return true;
}

/* ---------- répertoire ----------
   dans chaque cercle, les familles restent ensemble : les parents d'abord, puis leurs enfants */
function familyOrder(list) {
  // familles calculées sur tout le monde : la femme et le fils de Bruno restent ensemble même sans Bruno dans la liste
  const ids = new Set(state.people.map((p) => p.id));
  const links = [...state.links, ...inferredLinks()].filter((l) => isFam(l) && ids.has(l.from) && ids.has(l.to));
  const up = new Map(), find = (x) => { while (up.has(x)) x = up.get(x); return x; };
  links.forEach((l) => { const a = find(l.from), b = find(l.to); if (a !== b) up.set(a, b); });
  // génération : un enfant est un cran sous ses parents
  const gen = new Map(state.people.map((p) => [p.id, 0]));
  for (let it = 0; it < state.people.length; it++) {
    let moved = false;
    for (const l of links) {
      const k = kinOf(l.label);
      const [par, kid] = k === 'child' ? [l.from, l.to] : k === 'parent' ? [l.to, l.from] : [null, null];
      if (par && gen.get(kid) < gen.get(par) + 1) { gen.set(kid, gen.get(par) + 1); moved = true; }
      if ((k === 'sib' || k === 'spouse' || k === 'partner') && gen.get(l.from) !== gen.get(l.to)) {
        const g = Math.max(gen.get(l.from), gen.get(l.to)); if (gen.get(l.from) !== g || gen.get(l.to) !== g) { gen.set(l.from, g); gen.set(l.to, g); moved = true; }
      }
    }
    if (!moved) break;
  }
  const groups = new Map();
  list.forEach((p) => { const r = find(p.id); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(p); });
  const fams = [...groups.values()].map((ms) => ms.sort((a, b) => gen.get(a.id) - gen.get(b.id) || a.name.localeCompare(b.name, 'fr')));
  fams.sort((a, b) => a[0].name.localeCompare(b[0].name, 'fr'));
  return fams.flatMap((ms) => ms.map((p, i) => ({ p, fam: ms.length > 1, first: i === 0, kid: ms.length > 1 && gen.get(p.id) > gen.get(ms[0].id) })));
}

let peopleQuery = '';
let selecting = null;   // mode « supprimer des personnes » : ensemble des ids cochés
function renderPeople() {
  const q = norm(peopleQuery);
  const match = (p) => !q || norm(p.name).includes(q) || norm(p.info || '').includes(q) || norm(occLine(p)).includes(q);
  const row = (p) => {
    const n = talkingPoints(p).filter((t) => t.tag !== 'Ses proches' && t.tag !== 'La dernière fois').length;
    const sub = [subtitle(p), p.ring !== 2 ? relationLine(p) : ''].filter(Boolean).join(' · ');
    if (selecting) return `<div class="person-row" data-action="select-toggle" data-id="${p.id}"><input type="checkbox" class="sel" ${selecting.has(p.id) ? 'checked' : ''} tabindex="-1">${avatar(p).replace('data-action="open"', '')}
      <div class="grow"><div>${esc(p.name)}</div><div class="sub">${esc(sub)}</div></div></div>`;
    return `<div class="person-row" data-action="open" data-id="${p.id}">${avatar(p)}
      <div class="grow"><div>${esc(p.name)}</div><div class="sub">${esc(sub)}${p.lastSeen ? ` · vu(e) ${rel(daysFrom(p.lastSeen))}` : ''}</div></div>
      ${n ? `<span class="badge">${n}</span>` : ''}</div>`;
  };
  const sections = [];
  const center = state.people.filter((p) => p.ring === 0 && match(p));
  if (center.length) sections.push(['Au centre', center]);
  for (const g of state.groups) {
    const list = state.people.filter((p) => p.ring === 1 && p.groups.includes(g.id) && match(p));
    if (list.length) sections.push([g.name, list, g.color]);
  }
  const loose = state.people.filter((p) => p.ring === 1 && !p.groups.some(group) && match(p));
  if (loose.length) sections.push(['Niveau 1 sans groupe', loose]);
  const r2 = state.people.filter((p) => p.ring === 2 && match(p));
  if (r2.length) sections.push(['Niveau 2 — leurs proches', r2]);

  const dups = selecting ? [] : dupPairs();
  const dupHtml = dups.length ? `<div class="card dup-card"><div class="dup-title">${dups.length > 1 ? `${dups.length} doublons possibles` : '1 doublon possible'}</div>
      ${dups.map(([a, b]) => `<div class="dup-row"><span class="grow">${avatar(a)}<b>${esc(a.name)}</b> <span class="muted small">${esc(subtitle(a))}</span><br>${avatar(b)}<b>${esc(b.name)}</b> <span class="muted small">${esc(subtitle(b))}</span></span>
        <span class="dup-acts"><button class="btn small primary" data-action="merge" data-id="${a.id}" data-item="${b.id}">Fusionner</button><button class="btn small ghost" data-action="not-dup" data-id="${a.id}" data-item="${b.id}">Pas un doublon</button></span></div>`).join('')}
    </div>` : '';
  document.getElementById('view-people').innerHTML = `
    ${dupHtml}
    <div class="search"><input type="search" id="people-search" placeholder="Chercher un prénom, un mot…" value="${esc(peopleQuery)}"></div>
    ${selecting ? `<div class="row select-bar"><span class="grow"><b>${selecting.size}</b> sélectionnée${selecting.size > 1 ? 's' : ''}</span>
        <button class="btn small ghost" data-action="select-mode">Annuler</button><button class="btn small danger-fill" data-action="delete-selected" ${selecting.size ? '' : 'disabled'}>Supprimer</button></div>`
      : `<div class="row" style="margin:4px 0 8px"><button class="btn" data-action="new-person">Ajouter une personne</button>
      <button class="btn ghost" data-action="quick-import">Saisie rapide</button><span class="grow"></span><button class="btn ghost danger small" data-action="select-mode">Supprimer…</button></div>`}
    ${sections.map(([title, list, c]) => `<h2 class="section"><span>${c ? `<span class="gdot" style="--c:${c}"></span>` : ''}${esc(title)}</span><small>${list.length}</small></h2>
      <div class="card" style="padding:4px 14px">${familyOrder(list).map(({ p, fam, first, kid }) => row(p).replace('class="person-row"', `class="person-row${fam ? ' fam' : ''}${fam && !first ? ' fam-cont' : ''}${kid ? ' kid' : ''}"`)).join('')}</div>`).join('')
      || '<p class="empty">Personne pour l\'instant.</p>'}`;
  const input = document.getElementById('people-search');
  input.addEventListener('input', () => { peopleQuery = input.value; renderPeople(); const i = document.getElementById('people-search'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); });
}

/* ---------- nuage ---------- */
let cloud = null, cloudFocus = null, cloudDirty = true, cloudSel = null, trail = [];
function renderCloud() {
  if (currentTab !== 'cloud') { cloudDirty = true; return; }
  if (!cloud) cloud = createCloud(document.getElementById('cloud'), { onSelect: (id) => hop(id), onClear: () => unfocus() });
  const groups = state.groups.filter((g) => state.people.some((p) => p.ring === 1 && p.groups.includes(g.id)));
  document.getElementById('cloud-filters').innerHTML =
    `<button class="chip" data-action="focus" data-id="" aria-pressed="${!cloudFocus}">Tout le monde</button>` +
    groups.map((g) => `<button class="chip" style="--c:${g.color}" data-action="focus" data-id="${g.id}" aria-pressed="${cloudFocus === g.id}"><span class="dot" style="background:#fff;opacity:.9"></span>${esc(g.name)}</button>`).join('');
  const kin = kinship();
  const view = { ...state, people: state.people.map((p) => ({ ...p, alert: hasNews(p), kinDeg: kin.has(p.id) ? kin.get(p.id).deg : Infinity, kinGen: kin.has(p.id) ? kin.get(p.id).gen : 0, house: householdOf(p) })),
    links: [...state.links, ...inferredLinks()].map((l) => {
      const c = relClass(l.label);
      return { ...l, fam: isFam(l), lf: l.label || 'proche', lt: inverseLabel(l.label, person(l.from)), icon: c === 'spouse' ? 'rings' : c === 'comp' || c === 'cop' ? 'heart' : null };
    }) };
  if (cloudSel && !person(cloudSel)) { cloudSel = null; trail = []; }
  cloud.setData(view, { focus: cloudFocus, colorOf });
  if (cloudSel) cloud.select(cloudSel);
  renderFocusCard();
  cloudDirty = false;
}
function hop(id) {
  if (!person(id)) return;
  if (cloudSel && cloudSel !== id) trail.push(cloudSel);
  if (!cloudSel) trail = [];
  trail = trail.filter((x) => x !== id).slice(-6);
  cloudSel = id;
  cloud.select(id);
  renderFocusCard();
}
function unfocus() {
  cloudSel = null; trail = [];
  cloud && cloud.clear();
  renderFocusCard();
}
function renderFocusCard() {
  const box = document.getElementById('focus-card');
  const p = cloudSel && person(cloudSel);
  if (!p) { box.hidden = true; return; }
  const pts = talkingPoints(p).slice(0, 3);
  const rels = relativesOf(p, true);
  box.hidden = false;
  box.innerHTML = `
    ${trail.length ? `<div class="trail"><button data-action="trail-back">‹ Retour</button>${trail.map((id) => person(id)).filter(Boolean).map((q) => `<button data-action="hop" data-id="${q.id}">${esc(q.name)}</button>›`).join('')}<b>${esc(p.name)}</b></div>` : ''}
    <div class="head">${avatar(p, true)}
      <div class="grow"><div class="name">${esc(p.name)}</div><div class="sub">${esc(subtitle(p))}${p.lastSeen ? ` · vu(e) ${rel(daysFrom(p.lastSeen))}` : ''}</div></div>
      <button class="btn small primary" data-action="open" data-id="${p.id}">Fiche</button>
      <button class="icon-btn" data-action="unfocus" aria-label="Fermer" style="width:34px;height:34px;border-radius:12px"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button>
    </div>
    ${p.ring > 0 && pts.length ? `<div style="margin-top:10px">${pointsHtml(pts)}</div>` : ''}
    ${rels.length ? `<div class="rel-lines">${rels.map((r) => relSentenceHtml(r, p, 'hop')).join('')}</div>` : ''}`;
}

/* ---------- fiche d'une personne ---------- */
let sheetPerson = null;
function openPerson(id) {
  if (sheetPerson !== id) { relSwap = false; relEdit = null; }
  sheetPerson = id;
  openSheet(personSheet);
}
// « Marion est la femme de Benjamin », chaque prénom ouvre sa fiche (ou y fait voler la caméra)
function relSentenceHtml(r, p, act = 'open') {
  const label = r.link.label || 'proche';
  const who = (q) => (q.id === p.id ? `<b>${esc(q.name)}</b>` : `<a href="#" class="rel-name" data-action="${act}" data-id="${q.id}" style="--c:${colorOf(q)}">${esc(q.name)}</a>`);
  const subject = r.reverse ? p : r.other, of = r.reverse ? r.other : p;
  return `<div class="rel-line"><span class="rel-dot" style="--c:${colorOf(r.other)}"></span><span>${who(subject)} est ${esc(theRel(label))} ${vowel(of.name) ? 'd\'' : 'de '}${who(of)}</span></div>`;
}
// modifier un lien noté : son libellé, et son sens (« A est la femme de B » ↔ « B est la femme de A »)
let relEdit = null;   // { id, flip }
function relEditHtml(l) {
  const a = person(l.from), b = person(l.to);
  if (!a || !b) return '';
  const [subj, of] = relEdit.flip ? [a, b] : [b, a];   // « subj est <label> de of »
  return `<li class="rel-edit"><form data-form="link-edit" data-id="${l.id}" class="rel-form" style="width:100%">
    <b>${esc(subj.name)}</b> est
    <div class="combo" data-combo="rel"><input type="text" name="label" value="${esc(l.label || '')}" placeholder="lien (femme, fils…)" autocomplete="off" required><div class="combo-list" hidden></div></div>
    de <b>${esc(of.name)}</b>
    <div class="row" style="margin-top:6px;width:100%"><button type="button" class="btn small ghost" data-action="link-flip" title="Inverser le sens">⇄ Inverser</button><span class="grow"></span>
      <button type="button" class="btn small ghost" data-action="link-edit-cancel">Annuler</button><button class="btn small primary">Enregistrer</button></div>
  </form></li>`;
}
let relSwap = false;  // false : « [X] est … de <fiche> » ; true : « <fiche> est … de [X] »
function personSheet() {
  const p = person(sheetPerson);
  if (!p) return closeSheet();
  const rels = relativesOf(p, true).sort((a, b) => (a.link.inferred ? 1 : 0) - (b.link.inferred ? 1 : 0));
  return `
    <div class="sheet-head">${avatar(p, true)}
      <div class="grow"><h1>${esc(p.name)}</h1><div class="sub">${esc(subtitle(p))}${p.lastSeen ? ` · vu(e) ${rel(daysFrom(p.lastSeen))}` : ''}</div>
        ${relationLine(p) && p.ring !== 2 ? `<div class="sub rel-sub">${esc(relationLine(p))}</div>` : ''}</div>
      <button class="icon-btn" data-action="edit" data-id="${p.id}" aria-label="Modifier"><svg viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16z"/></svg></button>
      <button class="icon-btn" data-action="close" aria-label="Fermer"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button>
    </div>
    ${p.ring === 2 && hubOf(p) !== p ? `<div class="via-hub">Pour avoir de ses nouvelles, passe par <a href="#" class="rel-name" data-action="open" data-id="${hubOf(p).id}" style="--c:${colorOf(hubOf(p))}">${esc(hubOf(p).name)}</a> : ${esc(p.name)} est ${esc(roleTo(hubOf(p), p))}. Ses événements et sujets s'affichent aussi sur la fiche ${esc(de(hubOf(p).name))}.</div>` : ''}
    ${p.ring === 1 || (p.ring === 2 && hubOf(p) === p) ? `<label class="seen-toggle"><input type="checkbox" data-action="seen" data-id="${p.id}" ${p.lastSeen === today() ? 'checked' : ''}><span>Je l'ai vu(e) aujourd'hui</span></label>` : ''}
    <div class="rank"><span class="muted small">Rang</span><div class="seg">${[[0, 'Au centre'], [1, 'Niveau 1'], [2, 'Niveau 2']].map(([r, l]) => `<button type="button" data-action="rank" data-id="${p.id}" data-item="${r}" aria-pressed="${p.ring === r}">${l}</button>`).join('')}</div></div>

    <h3>${p.ring === 2 && hubOf(p) !== p ? `À demander à ${esc(hubOf(p).name)}` : 'De quoi parler'}</h3>
    <div class="card">${pointsHtml(talkingPoints(p).filter((t) => !t.tag.startsWith('Par ')))}</div>

    <h3>Ajouter</h3>
    <div class="card">${entryForm(p)}</div>

    ${p.topics.length ? `<h3>À aborder la prochaine fois</h3>
    <div class="card">
      <ul class="items">${p.topics.map((t) => `<li><label class="check grow"><input type="checkbox" data-action="topic-toggle" data-id="${p.id}" data-item="${t.id}" ${t.done ? 'checked' : ''}><span style="${t.done ? 'text-decoration:line-through;color:var(--ink-3)' : ''}">${esc(t.text)}</span></label>
        <button class="x-btn" data-action="topic-del" data-id="${p.id}" data-item="${t.id}" aria-label="Supprimer">×</button></li>`).join('')}</ul>
      <p class="muted small" style="margin:6px 0 0">Coche quand c'est fait ; décoche si tu t'es trompé.</p>
    </div>` : ''}

    ${p.events.length ? `<h3>Événements</h3>
    <div class="card">
      <ul class="items">${[...p.events].sort((a, b) => a.date.localeCompare(b.date)).map((e) => `<li><div class="grow">${esc(e.text)}<div class="muted small">${fmtDay(e.date)} · ${rel(daysFrom(e.date))}</div>
        ${daysFrom(e.date) < 0 ? `<label class="check small" style="margin-top:6px"><input type="checkbox" data-action="event-toggle" data-id="${p.id}" data-item="${e.id}" ${e.done ? 'checked' : ''}> J'ai pris des nouvelles</label>` : ''}</div>
        <button class="x-btn" data-action="event-del" data-id="${p.id}" data-item="${e.id}" aria-label="Supprimer">×</button></li>`).join('')}</ul>
    </div>` : ''}

    <h3>Relations</h3>
    <div class="card">
      ${rels.length ? `<ul class="items">${rels.map((r) => (relEdit && relEdit.id === r.link.id ? relEditHtml(r.link) : `<li class="${r.link.inferred ? 'inferred' : ''}">${avatar(r.other)}<div class="grow">${relSentenceHtml(r, p)}${r.link.inferred ? `<div class="muted small">Déduit (${esc(r.link.why)})</div>` : ''}</div>
        ${r.link.inferred ? (r.link.label.includes('/') ? '' : `<button class="btn small ghost" data-action="link-keep" data-id="${r.link.id}" title="Enregistrer ce lien">Garder</button>`) : `<button class="icon-btn small" data-action="link-edit" data-id="${r.link.id}" aria-label="Modifier ce lien"><svg viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16z"/></svg></button><button class="x-btn" data-action="link-del" data-id="${r.link.id}" aria-label="Retirer ce lien">×</button>`}</li>`)).join('')}</ul>` : '<p class="empty" style="margin-top:0">Aucune relation notée.</p>'}
      <form data-form="relative" class="rel-form">
        ${relSwap ? `<b>${esc(p.name)}</b> est` : `<div class="combo" data-combo="person"><input type="text" name="name" placeholder="Choisir ou écrire un prénom" autocomplete="off"><div class="combo-list" hidden></div></div> est`}
        <div class="combo" data-combo="rel"><input type="text" name="label" placeholder="lien (femme, fils…)" autocomplete="off"><div class="combo-list" hidden></div></div>
        de ${relSwap ? `<div class="combo" data-combo="person"><input type="text" name="name" placeholder="Choisir ou écrire un prénom" autocomplete="off"><div class="combo-list" hidden></div></div>` : `<b>${esc(p.name)}</b>`}
        <div class="row" style="margin-top:4px;width:100%"><button type="button" class="btn small ghost" data-action="rel-swap" title="Inverser le sens">⇄ Inverser</button><span class="grow"></span><button class="btn small primary">Ajouter le lien</button></div>
      </form>
      <p class="muted small" style="margin:8px 0 0">Il suffit de le dire une fois : le lien s'affiche aussi sur la fiche de l'autre personne. Un prénom inconnu crée une personne de niveau 2.</p>
    </div>

    <h3>Ce que je sais</h3>
    <textarea data-field="info" data-id="${p.id}" placeholder="Métier, passions, prénoms des enfants, ce qu'il/elle n'aime pas…">${esc(p.info)}</textarea>
    ${p.birthday ? `<p class="muted small">Anniversaire : ${esc(p.birthday)}</p>` : ''}

    ${p.notes.length ? `<h3>Journal</h3>
    <div class="card">
      <ul class="items">${p.notes.map((n) => `<li><div class="grow"><div class="note-date">${fmtDay(n.date)} · ${rel(daysFrom(n.date))}</div>${esc(n.text)}</div>
        <button class="x-btn" data-action="note-del" data-id="${p.id}" data-item="${n.id}" aria-label="Supprimer">×</button></li>`).join('')}</ul>
    </div>` : ''}
    <div class="row" style="margin-top:26px;justify-content:center"><button class="btn ghost" data-action="merge" data-id="${p.id}">Fusionner avec…</button><button class="btn ghost danger" data-action="delete-person" data-id="${p.id}">Supprimer ${esc(p.name)}</button></div>`;
}

/* ---------- fusionner deux fiches ---------- */
let merge = null;   // { a, b } : b vide tant qu'on n'a pas choisi
const countsOf = (p) => {
  const n = [[p.notes.length, 'nouvelle'], [p.topics.length, 'sujet'], [p.events.length, 'événement'], [relativesOf(p).length, 'relation']]
    .filter(([c]) => c).map(([c, w]) => `${c} ${w}${c > 1 ? 's' : ''}`);
  if (p.birthday) n.push('anniversaire');
  return n.join(', ') || 'fiche vide';
};
function mergeSheet() {
  if (!merge) return closeSheet();
  const a = person(merge.a), b = merge.b && person(merge.b);
  if (!a) return closeSheet();
  const head = `<div class="sheet-head"><div class="grow"><h1>Fusionner</h1><div class="sub">Les deux fiches n'en font plus qu'une : nouvelles, sujets, événements et relations sont regroupés, rien n'est perdu.</div></div>
      <button class="icon-btn" data-action="close" aria-label="Fermer"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>`;
  if (!b) {
    const sim = similarTo(a.name, a.id);
    return `${head}
    <form data-form="merge-pick">
      <label class="field"><span>Fusionner ${esc(a.name)} avec…</span><div class="combo" data-combo="merge"><input type="text" name="name" placeholder="Choisir la personne" autocomplete="off"><div class="combo-list" hidden></div></div></label>
      ${sim.length ? `<p class="muted small" style="margin:4px 2px">Ressemblant${sim.length > 1 ? 's' : ''} : ${sim.map((q) => `<a href="#" data-action="merge" data-id="${a.id}" data-item="${q.id}">${esc(q.name)}</a>`).join(', ')}</p>` : ''}
      <div class="row" style="margin-top:14px"><button class="btn primary">Continuer</button></div>
    </form>`;
  }
  const [k, d] = weight(b) > weight(a) ? [b, a] : [a, b];
  const names = [...new Set([k.name, d.name])];
  const card = (p) => `<div class="merge-who">${avatar(p)}<div class="grow"><b>${esc(p.name)}</b><div class="muted small">${esc(subtitle(p))} · ${esc(countsOf(p))}</div></div></div>`;
  return `${head}
    <div class="card">${card(k)}${card(d)}</div>
    <form data-form="merge" data-id="${k.id}" data-item="${d.id}">
      <label class="field"><span>Nom de la fiche fusionnée</span><input type="text" name="name" value="${esc(names.sort((x, y) => y.length - x.length)[0])}" required></label>
      ${names.length > 1 ? `<div class="chips" style="margin:-4px 0 8px">${names.map((n) => `<button type="button" class="chip" data-action="merge-name" data-id="${esc(n)}">${esc(n)}</button>`).join('')}</div>` : ''}
      <div class="row" style="margin-top:14px"><button type="button" class="btn ghost" data-action="not-dup" data-id="${k.id}" data-item="${d.id}">Ce sont deux personnes</button><span class="grow"></span><button class="btn primary">Fusionner</button></div>
    </form>`;
}

/* ---------- listes déroulantes (saisie libre permise) ---------- */
function comboOptions(kind, q) {
  const nq = norm(q);
  if (kind === 'rel') {
    const list = RELATIONS.map(([l]) => l).filter((l) => !nq || norm(l).includes(nq));
    return [{ head: 'Liens' }, ...list.map((l) => ({ value: l, label: l }))];
  }
  const simOpts = () => {
    const sim = q.trim() && !findByName(q) ? similarTo(q) : [];
    return sim.length ? [{ head: 'Déjà dans tes cercles ?' }, ...sim.map((x) => ({ value: x.name, label: x.name, sub: subtitle(x), c: colorOf(x) }))] : [];
  };
  if (kind === 'occ') {
    const used = [...new Set(state.people.map((x) => (occNow(x) && occNow(x).cls < 0 ? occNow(x).text : '')).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'fr'));
    const f = (l) => l.filter((x) => !nq || norm(x).includes(nq));
    const out = [];
    // pour un enfant, les classes d'abord
    const ep = editId && person(editId);
    const kid = ep && [...state.links, ...inferredLinks()].some((l) => l.to === ep.id && ['child', 'nephew'].includes(kinOf(l.label)) || (l.to === ep.id && /^(neveu|nièce|petit)/.test(norm(l.label || ''))));
    const secs = [['Déjà notés', f(used)], ['Autres', f(OCC_COMMON.filter((x) => !used.includes(x)))], ['Classes', f(CLASSES)]];
    if (kid) secs.unshift(secs.pop());
    for (const [head, l] of secs) {
      if (l.length) out.push({ head }, ...l.map((x) => ({ value: x, label: x })));
    }
    return out;
  }
  if (kind === 'merge') {
    const m = merge && person(merge.a);
    const sim = m ? similarTo(m.name, m.id) : [];
    const pool = state.people.filter((x) => (!m || x.id !== m.id) && !sim.includes(x) && (!nq || norm(x.name).includes(nq)));
    const out = [];
    const simq = sim.filter((x) => !nq || norm(x.name).includes(nq));
    if (simq.length) out.push({ head: 'Ressemblants' }, ...simq.map((x) => ({ value: x.name, label: x.name, sub: subtitle(x), c: colorOf(x) })));
    if (pool.length) out.push({ head: 'Tout le monde' }, ...pool.sort((a, b) => a.name.localeCompare(b.name, 'fr')).map((x) => ({ value: x.name, label: x.name, sub: subtitle(x), c: colorOf(x) })));
    return out;
  }
  if (kind === 'who') {
    const pool = state.people.filter((x) => !nq || norm(x.name).includes(nq));
    const out = simOpts();
    if (q.trim() && !state.people.some((x) => norm(x.name) === nq)) out.push({ value: q.trim(), label: `+ Nouvelle personne : « ${q.trim()} »`, add: true });
    const recent = pool.filter((x) => x.lastSeen && daysFrom(x.lastSeen) >= -7).sort((a, b) => b.lastSeen.localeCompare(a.lastSeen));
    const used = new Set(recent.map((x) => x.id));
    const sections = [['Vu(e)s ces derniers jours', recent]];
    for (const g of state.groups) { const l = pool.filter((x) => !used.has(x.id) && x.ring === 1 && x.groups.includes(g.id)); l.forEach((x) => used.add(x.id)); sections.push([g.name, l]); }
    sections.push(['Autres', pool.filter((x) => !used.has(x.id) && x.ring < 2)], ['Niveau 2', pool.filter((x) => !used.has(x.id) && x.ring === 2)]);
    for (const [head, l] of sections) {
      if (!l.length) continue;
      out.push({ head });
      (head.startsWith('Vu') ? l : l.sort((a, b) => a.name.localeCompare(b.name, 'fr'))).forEach((x) => out.push({ value: x.name, label: x.name, sub: subtitle(x), c: colorOf(x) }));
    }
    return out;
  }
  const p = person(sheetPerson);
  const linked = new Set(p ? relativesOf(p).map((r) => r.other.id) : []);
  const pool = state.people.filter((x) => (!p || x.id !== p.id) && !linked.has(x.id) && (!nq || norm(x.name).includes(nq)));
  const out = simOpts();
  const exact = state.people.some((x) => norm(x.name) === nq);
  if (q.trim() && !exact) out.push({ value: q.trim(), label: `+ Nouvelle personne : « ${q.trim()} »`, add: true });
  const sections = [];
  if (p) for (const gid of p.groups) {
    const g = group(gid);
    if (g) sections.push([`Groupe ${g.name}`, pool.filter((x) => x.groups.includes(gid))]);
  }
  const shown = new Set(sections.flatMap(([, l]) => l.map((x) => x.id)));
  const rest = pool.filter((x) => !shown.has(x.id));
  sections.push(['Niveau 1', rest.filter((x) => x.ring < 2)], ['Niveau 2', rest.filter((x) => x.ring === 2)]);
  for (const [head, l] of sections) {
    if (!l.length) continue;
    out.push({ head });
    l.sort((a, b) => a.name.localeCompare(b.name, 'fr')).forEach((x) => out.push({ value: x.name, label: x.name, sub: subtitle(x), c: colorOf(x) }));
  }
  return out;
}
function openCombo(input) {
  const box = input.closest('.combo'), list = box.querySelector('.combo-list');
  const opts = comboOptions(box.dataset.combo, input.value);
  list.innerHTML = opts.map((o) => (o.head ? `<div class="combo-head">${esc(o.head)}</div>`
    : `<button type="button" class="combo-opt${o.add ? ' add' : ''}" data-value="${esc(o.value)}">${o.c ? `<span class="dot" style="--c:${o.c}"></span>` : ''}<span>${esc(o.label)}</span>${o.sub ? `<small>${esc(o.sub)}</small>` : ''}</button>`)).join('');
  const real = opts.filter((o) => !o.head);
  // rien à proposer, ou la saisie correspond déjà exactement : on referme
  list.hidden = !real.length || (real.length === 1 && norm(real[0].value) === norm(input.value));
}
document.addEventListener('keydown', (e) => {
  const box = e.target.closest && e.target.closest('.combo');
  if (box && (e.key === 'Escape' || e.key === 'Tab')) box.querySelector('.combo-list').hidden = true;
});
document.addEventListener('focusin', (e) => { if (e.target.closest && e.target.closest('.combo') && e.target.tagName === 'INPUT') openCombo(e.target); });
document.addEventListener('focusout', (e) => {
  const box = e.target.closest && e.target.closest('.combo');
  if (box) setTimeout(() => { if (!box.contains(document.activeElement)) box.querySelector('.combo-list').hidden = true; }, 120);
});
// on choisit au pointerdown pour ne pas perdre le champ avant le clic
document.addEventListener('pointerdown', (e) => {
  const opt = e.target.closest && e.target.closest('.combo-opt');
  if (!opt) return;
  e.preventDefault();
  const box = opt.closest('.combo'), input = box.querySelector('input');
  input.value = opt.dataset.value;
  box.querySelector('.combo-list').hidden = true;
  input.dispatchEvent(new Event('change', { bubbles: true }));
  const next = box.parentElement.querySelectorAll('.combo input');
  const i = [...next].indexOf(input);
  if (next[i + 1] && !next[i + 1].value) next[i + 1].focus(); else input.blur();
});

/* ---------- modifier une personne ---------- */
let editId = null;
function editSheet() {
  const p = editId ? person(editId) : { name: '', ring: 1, groups: [], birthday: '', sex: '', occ: '', occAt: '' };
  return `
    <div class="sheet-head"><div class="grow"><h1>${editId ? 'Modifier' : 'Nouvelle personne'}</h1></div>
      <button class="icon-btn" data-action="${editId ? 'back' : 'close'}" aria-label="Fermer"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>
    <form data-form="edit">
      <label class="field"><span>Prénom / nom</span><input type="text" name="name" value="${esc(p.name)}" required></label>
      <label class="field"><span>Niveau</span><select name="ring">
        <option value="0" ${p.ring === 0 ? 'selected' : ''}>Au centre (toi, ton/ta conjoint·e)</option>
        <option value="1" ${p.ring === 1 ? 'selected' : ''}>Niveau 1 — personnage principal</option>
        <option value="2" ${p.ring === 2 ? 'selected' : ''}>Niveau 2 — proche d'un personnage principal</option></select></label>
      <div class="field"><span class="muted small">Groupes</span>
        <div class="chips" style="margin-top:6px">${state.groups.map((g) => `<label class="chip" style="--c:${g.color}"><input type="checkbox" name="groups" value="${g.id}" ${p.groups.includes(g.id) ? 'checked' : ''} style="accent-color:${g.color}"> ${esc(g.name)}</label>`).join('')}
        <input type="text" name="newGroup" placeholder="+ nouveau groupe" style="width:160px;padding:5px 10px;border-radius:999px;font-size:14px"></div></div>
      <label class="field"><span>Occupation <small class="muted">(métier, classe, études…)</small></span><div class="combo" data-combo="occ"><input type="text" name="occ" value="${esc(occNow(p) ? occNow(p).text : '')}" placeholder="Infirmière, CE1, étudiant en droit…" autocomplete="off"><div class="combo-list" hidden></div></div></label>
      <label class="field"><span>Où <small class="muted">(entreprise, école, ville…)</small></span><input type="text" name="occAt" value="${esc(p.occAt || '')}" placeholder="Hôpital de Nantes, école Jean-Jaurès…"></label>
      <p class="muted small" style="margin:-4px 2px 10px">Une classe (CP, 4e, Terminale…) passe d'elle-même au niveau suivant à chaque rentrée.</p>
      <label class="field"><span>Genre <small class="muted">(pour bien dire frère ou sœur, neveu ou nièce)</small></span><select name="sex">
        <option value="" ${!p.sex ? 'selected' : ''}>Déduit des liens</option><option value="m" ${p.sex === 'm' ? 'selected' : ''}>Homme</option><option value="f" ${p.sex === 'f' ? 'selected' : ''}>Femme</option></select></label>
      <label class="field"><span>Anniversaire (JJ/MM ou JJ/MM/AAAA)</span><input type="text" name="birthday" value="${esc(p.birthday)}" inputmode="numeric" placeholder="12/03"></label>
      <div class="row" style="margin-top:16px"><button class="btn primary">Enregistrer</button>
        ${editId ? `<span class="grow"></span><button type="button" class="btn ghost danger" data-action="delete-person" data-id="${editId}">Supprimer</button>` : ''}</div>
    </form>`;
}

/* ---------- noter : un seul formulaire, le même dans « + » et dans chaque fiche ----------
   Les trois sortes ne changent que le libellé et le champ date ; rien n'est effacé quand on passe de l'une à l'autre. */
let captureFor = null;
let entryKind = 'note';
const KINDS = {
  note: { tab: 'Nouvelle', label: "Ce qu'on t'a raconté", ph: 'Ex. Sa fille Léa entre en CP, elle stresse un peu.', date: 'Date de la nouvelle' },
  topic: { tab: 'À aborder', label: 'Sujet à aborder la prochaine fois', ph: 'Ex. Lui demander comment se passe son déménagement.', date: '' },
  event: { tab: 'Événement', label: "L'événement", ph: 'Ex. Opération du genou, permis de conduire, voyage au Japon.', date: "Date de l'événement" },
};
function entryForm(p) {
  const k = KINDS[entryKind];
  return `<form data-form="entry" data-kind="${entryKind}" ${p ? `data-id="${p.id}"` : ''}>
    ${p ? '' : `<label class="field"><span>Qui ?</span><div class="combo" data-combo="who"><input type="text" name="who" value="${captureFor && person(captureFor) ? esc(person(captureFor).name) : ''}" placeholder="Choisir ou écrire un prénom" required autocomplete="off"><div class="combo-list" hidden></div></div></label>
    <div id="cap-new" class="card" hidden style="box-shadow:none">
      <div class="small muted" style="margin-bottom:6px">Nouvelle personne :</div>
      <div class="row"><select name="ring" class="grow"><option value="1">Niveau 1 (je la connais)</option><option value="2">Niveau 2 (un proche de…)</option></select>
        <select name="group" class="grow"><option value="">Sans groupe</option>${state.groups.map((g) => `<option value="${g.id}">${esc(g.name)}</option>`).join('')}</select></div>
    </div>`}
    <div class="seg">${Object.entries(KINDS).map(([key, v]) => `<button type="button" data-action="entry-kind" data-id="${key}" aria-pressed="${entryKind === key}">${v.tab}</button>`).join('')}</div>
    <label class="field"><span class="entry-label">${k.label}</span><textarea name="text" ${p ? 'required' : ''} placeholder="${esc(k.ph)}"></textarea></label>
    <label class="field entry-date" ${k.date ? '' : 'hidden'}><span>${k.date}</span><input type="date" name="date" value="${entryKind === 'event' ? '' : today()}" ${entryKind === 'event' ? 'required' : ''}></label>
    ${p ? '' : `<label class="check"><input type="checkbox" name="seen"> Je l'ai vu(e) aujourd'hui</label>`}
    <div class="row" style="margin-top:14px">${p ? '<button class="btn primary">Ajouter</button>'
      : '<button class="btn primary" name="again" value="0">Enregistrer</button><button class="btn" name="again" value="1">Enregistrer et noter autre chose</button>'}</div>
  </form>`;
}
function setEntryKind(form, kind) {
  entryKind = kind;
  const k = KINDS[kind];
  form.dataset.kind = kind;
  form.querySelectorAll('[data-action=entry-kind]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.id === kind));
  form.querySelector('.entry-label').textContent = k.label;
  form.elements.text.placeholder = k.ph;
  const box = form.querySelector('.entry-date'), d = form.elements.date;
  box.hidden = !k.date;
  if (k.date) box.querySelector('span').textContent = k.date;
  d.required = kind === 'event';
  // date du jour par défaut pour une nouvelle ; à choisir pour un événement (sauf si on l'a déjà saisie)
  if (!d.dataset.touched) d.value = kind === 'note' ? today() : '';
}
function captureSheet() {
  return `
    <div class="sheet-head"><div class="grow"><h1>Qu'as-tu appris ?</h1><div class="sub">Une nouvelle, un sujet à aborder ou un événement daté. <a href="#" data-action="dictate">Ou raconte tout d'un coup</a></div></div>
      <button class="icon-btn" data-action="close" aria-label="Fermer"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>
    ${entryForm(null)}`;
}
// « vu(e) aujourd'hui » se coche et se décoche : on garde la date d'avant pour pouvoir revenir en arrière
function setSeen(p, on) {
  const t = today();
  if (on && p.lastSeen !== t) { p.prevSeen = p.lastSeen || ''; p.lastSeen = t; }
  if (!on && p.lastSeen === t) { p.lastSeen = p.prevSeen || ''; delete p.prevSeen; }
}

/* ---------- raconter : dictée, puis Claude range tout ---------- */
let dict = null;     // { text, items, busy, inboxIds, error }
let mic = null;      // { state, partial }
const KIND = { note: ['Nouvelle', '#4c8dff'], topic: ['À aborder', '#f5a524'], event: ['Événement', '#19b8c4'], birthday: ['Anniversaire', '#ff5c8a'], seen: ['Vu(e)', '#22c38e'], info: ['À savoir', '#8f7dff'], job: ['Occupation', '#3a6ea5'], person: ['Nouvelle personne', '#c264f2'] };
function dictSheet() {
  const d = dict;
  const listening = mic && mic.state === 'listening';
  return `
    <div class="sheet-head"><div class="grow"><h1>Raconte-moi</h1><div class="sub">Tout ce que tu as appris aujourd'hui, en vrac : Claude le range pour toi et tu valides.</div></div>
      <button class="icon-btn" data-action="close" aria-label="Fermer"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>
    <textarea id="dict-text" style="min-height:150px" placeholder="Ex. Déjeuner avec Alexandre : sa fille Léa a son spectacle de danse samedi, il se fait opérer du genou le 15. Sarah et son mari ont trouvé une maison à Nantes.">${esc(d.text)}</textarea>
    <p class="muted small" id="dict-partial" style="margin:6px 2px;min-height:1em">${mic && mic.partial ? esc(mic.partial) : ''}</p>
    <div class="row" style="margin-top:10px">
      ${caps.dictation ? `<button class="btn ${listening ? 'primary' : ''}" data-action="mic"><svg viewBox="0 0 24 24" style="width:18px;height:18px;vertical-align:-3px;margin-right:6px"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0014 0M12 18v3"/></svg>${listening ? 'J\'écoute… (toucher pour arrêter)' : 'Dicter'}</button>` : ''}
      <span class="grow"></span>
      <button class="btn primary" data-action="analyse" ${d.busy || !caps.sample ? 'disabled' : ''}>${d.busy ? 'Claude réfléchit…' : 'Ranger avec Claude'}</button>
    </div>
    ${!caps.sample ? '<p class="muted small">Claude n\'est pas joignable depuis cette vue : utilise « Noter » pour saisir à la main.</p>' : ''}
    ${!caps.dictation ? '<p class="muted small">Astuce : le micro du clavier de ton téléphone marche aussi dans cette zone.</p>' : ''}
    ${d.error ? `<p class="small" style="color:#e5484d">${esc(d.error)}</p>` : ''}
    ${d.items ? `<h3>Ce que Claude a compris</h3>
      ${d.items.length ? `<div class="card"><ul class="items">${d.items.map((c, i) => `<li><label class="check grow" style="align-items:flex-start"><input type="checkbox" data-change="${i}" ${c.off ? '' : 'checked'}>
          <span><span class="tag" style="--c:${(KIND[c.type] || KIND.note)[1]}">${esc((KIND[c.type] || KIND.note)[0])}</span><b>${esc(matchPerson(c.person) ? matchPerson(c.person).name : c.person)}</b>${matchPerson(c.person) ? '' : ' <span class="muted small">(nouveau)</span>'}<br><span class="what">${esc(c.summary || c.text || '')}</span>${c.date ? ` <span class="muted small">· ${esc(fmtDay(c.date))}</span>` : ''}</span></label></li>`).join('')}</ul></div>
      <button class="btn primary" data-action="apply-changes">Enregistrer la sélection</button>` : '<p class="empty">Rien de précis à ranger dans ce texte.</p>'}` : ''}`;
}
function toggleMic() {
  const d = caps.dictation;
  if (!d) return;
  if (mic && mic.state === 'listening') { d.stop().catch(() => {}); return; }
  if (!mic) {
    mic = { state: 'idle', partial: '' };
    d.onPartial(({ text }) => { mic.partial = text; const p = sheetEl.querySelector('#dict-partial'); if (p) p.textContent = text; });
    d.onFinal(({ text }) => {
      const t = sheetEl.querySelector('#dict-text');
      if (t) { t.value = (t.value ? t.value.replace(/\s*$/, ' ') : '') + text; dict.text = t.value; }
      mic.partial = '';
    });
    d.onState(({ state: st }) => { mic.state = st; mic.partial = ''; if (sheetRender === dictSheet) refreshSheet(); });
  }
  d.start().catch((e) => { toast(e && e.code === 'not_granted' ? 'Micro refusé : tape ton texte' : 'Le micro ne démarre pas'); });
}
const VALID = ['note', 'topic', 'event', 'birthday', 'seen', 'info', 'job', 'person'];
async function analyse() {
  const t = sheetEl.querySelector('#dict-text');
  if (t) dict.text = t.value;
  const text = dict.text.trim();
  if (!text || !caps.sample || dict.busy) return;
  dict.busy = true; dict.error = ''; refreshSheet();
  const me = state.people.filter((p) => p.ring === 0).map((p) => p.name).join(' et ') || "l'utilisateur";
  const known = state.people.map((p) => `- ${p.name} (${p.ring === 0 ? 'au centre' : p.ring === 1 ? 'niveau 1' : 'niveau 2'} ; ${subtitle(p)})`).join('\n') || '(personne pour l\'instant)';
  const prompt = `Tu aides ${me} à tenir un carnet de ses proches pour se souvenir de ce qu'ils racontent.
Aujourd'hui : ${new Date().toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })} (${today()}).
Groupes : ${state.groups.map((g) => g.name).join(', ') || 'aucun'}.
Personnes connues :
${known}

Texte dicté (peut contenir des fautes de transcription vocale) :
"""
${text}
"""

Transforme ce texte en changements à enregistrer. Réponds UNIQUEMENT avec un objet JSON {"changes":[...]}, chaque changement ayant :
- "type" : "note" (une nouvelle, un fait raconté), "topic" (sujet à aborder la prochaine fois), "event" (quelque chose de daté à venir ou passé : examen, opération, voyage, naissance…), "birthday", "seen" (l'utilisateur a vu ou parlé à la personne), "job" (métier, classe ou études : "text" = l'occupation seule, ex. "Infirmière", "CE1", "Master de droit" ; "place" = l'entreprise, l'école ou la ville si elle est dite), "info" (fait durable : passion, prénom d'un enfant, allergie…), "person" (nouvelle personne sans autre information)
- "person" : le nom EXACT d'une personne connue quand c'est elle (corrige l'orthographe approximative de la dictée) ; sinon le prénom de la nouvelle personne, ou une description comme "Fille d'Alexandre" si le prénom n'est pas dit
- "text" : le contenu, court, en français, à la 3e personne (pas pour "seen" ni "person")
- "date" : "AAAA-MM-JJ" pour event (obligatoire, calcule les dates relatives comme « jeudi » ou « dans 15 jours ») et pour seen/note si une date est dite
- "birthday" : "JJ/MM" ou "JJ/MM/AAAA" pour le type birthday
- pour une NOUVELLE personne seulement : "ring" (1 si l'utilisateur la connaît lui-même, 2 si c'est un proche d'une personne connue), "relation_of" (nom exact de la personne connue dont elle est proche), "relation" (mari, fille, copain, collègue…), "group" (nom d'un groupe existant si c'est évident)
- "summary" : une phrase courte qui résume le changement pour l'utilisateur
Rattache chaque information à la personne qu'elle concerne : la fille d'Alexandre passe un examen → event sur la fille (créée si besoin avec relation_of Alexandre). Ajoute un "seen" pour chaque personne que l'utilisateur dit avoir vue ou eue au téléphone. N'invente rien.`;
  try {
    let out;
    if (typeof caps.sample.json === 'function') out = await caps.sample.json(prompt, { modelTier: 'default' });
    else { const r = await caps.sample(prompt, { modelTier: 'default' }); out = JSON.parse((r.text.match(/\{[\s\S]*\}/) || ['{}'])[0]); }
    const list = Array.isArray(out && out.changes) ? out.changes : [];
    dict.items = list.filter((c) => c && VALID.includes(c.type) && typeof c.person === 'string' && c.person.trim())
      .map((c) => ({ type: c.type, person: String(c.person).trim(), text: String(c.text || ''), summary: String(c.summary || ''),
        date: /^\d{4}-\d{2}-\d{2}$/.test(c.date || '') ? c.date : '', birthday: String(c.birthday || ''), ring: c.ring === 2 ? 2 : c.ring === 1 ? 1 : 0,
        relation_of: String(c.relation_of || ''), relation: String(c.relation || ''), group: String(c.group || ''), place: String(c.place || '') }));
  } catch (e) {
    dict.error = e && e.code === 'rate_limited' ? 'Claude est très sollicité, réessaie dans un moment.' : e && e.code === 'not_granted' ? 'Tu as refusé que la page interroge Claude.' : "Claude n'a pas pu analyser le texte. Réessaie, ou note à la main.";
  }
  dict.busy = false;
  if (sheetRender === dictSheet) refreshSheet();
}
function applyChange(c) {
  let p = matchPerson(c.person);
  if (!p) {
    const ring = c.ring || (c.relation_of ? 2 : 1);
    const g = c.group && ring === 1 ? state.groups.find((x) => norm(x.name) === norm(c.group)) : null;
    p = newPerson(c.person, ring, g ? [g.id] : []);
  }
  const o = c.relation_of && matchPerson(c.relation_of);
  if (o && o.id !== p.id && !state.links.some((l) => (l.from === o.id && l.to === p.id) || (l.from === p.id && l.to === o.id))) {
    state.links.push({ id: uid(), from: o.id, to: p.id, label: c.relation.toLowerCase() });
  }
  const text = c.text || c.summary;
  if (c.type === 'note' && text) addNote(p, text, c.date || today());
  if (c.type === 'topic' && text) p.topics.push({ id: uid(), text, done: false, created: today() });
  if (c.type === 'event' && text) { if (c.date) p.events.push({ id: uid(), date: c.date, text, done: false }); else addNote(p, text, today()); }
  if (c.type === 'birthday' && parseBirthday(c.birthday)) p.birthday = c.birthday;
  if (c.type === 'seen') { const dt = c.date || today(); if (dt === today()) setSeen(p, true); else if (!p.lastSeen || dt > p.lastSeen) p.lastSeen = dt; }
  if (c.type === 'job' && c.text) setOcc(p, c.text, c.place || p.occAt || '');
  if (c.type === 'info' && text) p.info = p.info ? `${p.info}\n${text}` : text;
}
function applySelected() {
  const chosen = dict.items.filter((c) => !c.off);
  // les nouvelles personnes d'abord, pour que les liens trouvent leur proche
  chosen.sort((a, b) => (matchPerson(a.person) ? 1 : 0) - (matchPerson(b.person) ? 1 : 0) || (a.relation_of ? 1 : 0) - (b.relation_of ? 1 : 0));
  chosen.forEach(applyChange);
  save();
  dict.inboxIds.forEach((id) => enqueue(() => db.doc('inbox/' + id).delete()));
  toast(`${chosen.length} information${chosen.length > 1 ? 's' : ''} enregistrée${chosen.length > 1 ? 's' : ''}`);
  dict = null; sheetRender = null; sheetEl.hidden = true; backdrop.hidden = true;
}
// le texte à donner à Claude pour qu'il dépose les vocaux dans Cercles
function claudePrompt() {
  const url = state.settings.appUrl || '(lien de ton artefact Cercles)';
  return `Mon carnet de proches est l'artefact Cercles : ${url}
Quand je te raconte des nouvelles de mes proches (vocal ou texte), dépose le texte tel que je l'ai dit dans sa base de données, collection "inbox", un document par message : {"text": "<mon message>", "created": "<date et heure ISO>"}. Ne touche pas aux autres collections sauf si je te le demande. Confirme-moi en une phrase ; je validerai dans Cercles.`;
}

/* ---------- réglages ---------- */
function settingsSheet() {
  const s = state.settings;
  return `
    <div class="sheet-head"><div class="grow"><h1>Réglages</h1></div>
      <button class="icon-btn" data-action="close" aria-label="Fermer"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>

    <h3>Dicter depuis Claude</h3>
    <div class="card">
      <p style="margin:0 0 10px;line-height:1.45">Envoie un vocal à Claude (« J'ai vu Alexandre, sa fille passe son bac blanc jeudi… ») : il le range dans Cercles et tu valides ici. Pour que Claude le sache dans toutes tes conversations, colle ce texte dans Réglages › Profil › Instructions de Claude, ou dans un Projet « Cercles ».</p>
      <pre class="help" style="user-select:all">${esc(claudePrompt())}</pre>
      <button class="btn" data-action="copy-prompt">Copier le texte</button>
    </div>

    <h3>Groupes</h3>
    <div class="card">
      <ul class="items">${state.groups.map((g) => `<li><input type="color" value="${g.color}" data-field="group-color" data-id="${g.id}" style="width:38px;height:34px;border:0;background:none;padding:0">
        <input type="text" class="grow" value="${esc(g.name)}" data-field="group-name" data-id="${g.id}">
        <span class="muted small" style="align-self:center">${state.people.filter((p) => p.groups.includes(g.id)).length}</span>
        <button class="x-btn" data-action="group-del" data-id="${g.id}" aria-label="Supprimer le groupe">×</button></li>`).join('')}</ul>
      <form data-form="group" class="row" style="margin-top:8px"><input class="grow" type="text" name="name" placeholder="Ex. Amis de Catherine, Famille, Escalade" required><button class="btn small">Ajouter</button></form>
    </div>

    <h3>Rappels quotidiens</h3>
    <div class="card">
      <p style="margin:0 0 10px;line-height:1.45">Deux rappels chaque jour dans l'agenda de ton téléphone : le matin, les nouvelles de tes proches ; le soir, noter ce que tu as appris. Les anniversaires notés sont ajoutés aussi.</p>
      <div class="row"><label class="field grow"><span>Le matin</span><input type="time" data-field="morning" value="${s.morning}"></label>
        <label class="field grow"><span>Le soir</span><input type="time" data-field="evening" value="${s.evening}"></label></div>
      <label class="field"><span>« Ça fait longtemps » après (jours)</span><input type="text" inputmode="numeric" data-field="staleDays" value="${s.staleDays}"></label>
      <button class="btn primary" data-action="ics">Ajouter les rappels à mon agenda</button>
      <p class="muted small" style="margin:8px 0 0">Un fichier .ics s'ouvre : accepte de l'ajouter à ton calendrier. Le rappel ouvre Cercles d'un toucher. Refais-le après avoir ajouté des anniversaires.</p>
    </div>

    <h3>Ajouter beaucoup de monde d'un coup</h3>
    <button class="btn" data-action="quick-import">Saisie rapide</button>

    <h3>Sauvegarde</h3>
    <div class="card">
      <p style="margin:0 0 10px;line-height:1.45">Tes données sont dans ton espace Claude, lisibles par toi seul (même si tu partages un jour ce lien, les autres ne verraient rien). Tu peux en garder une copie dans un fichier.</p>
      <div class="row"><button class="btn" data-action="export">Exporter</button>
        <label class="btn">Importer<input type="file" accept="application/json,.json" data-field="import" hidden></label>
        <span class="grow"></span><button class="btn ghost danger" data-action="reset">Tout effacer</button></div>
    </div>`;
}

/* ---------- saisie rapide ---------- */
const QUICK_HELP = `Moi : Prénom
Avec : Prénom de ton/ta conjoint·e

# Travail
Julie, Marc, Nadia
Paul : femme, fils Hugo

# Amis du foot
Karim : copine Inès
Léo

Un « # » ouvre un groupe. Chaque ligne donne une ou plusieurs personnes (niveau 1),
séparées par des virgules. Après « : », leurs proches (niveau 2) : le lien,
puis le prénom si tu le connais (« fils Hugo ») ; sinon juste le lien (« femme »).`;
function quickSheet(first) {
  return `
    <div class="sheet-head"><div class="grow"><h1>${first ? 'Bienvenue dans Cercles' : 'Saisie rapide'}</h1>
      <div class="sub">${first ? 'Commence par toi, puis tes cercles. Tu compléteras ensuite.' : 'Les personnes déjà présentes ne sont pas recréées.'}</div></div>
      ${first ? '' : '<button class="icon-btn" data-action="close" aria-label="Fermer"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button>'}</div>
    <form data-form="quick">
      <textarea name="text" style="min-height:260px;font-family:ui-monospace,Menlo,monospace;font-size:14px" placeholder="Moi : …" required>${first ? 'Moi : \nAvec : \n\n# Travail\n\n\n# Lycée\n\n' : ''}</textarea>
      <div class="row" style="margin-top:10px"><button class="btn primary">${first ? 'Créer mes cercles' : 'Ajouter'}</button>
        ${first ? '<label class="btn ghost">Importer une sauvegarde<input type="file" accept="application/json,.json" data-field="import" hidden></label>' : ''}</div>
      <h3>Comment écrire</h3>
      <pre class="help">${esc(QUICK_HELP)}</pre>
    </form>`;
}
function quickImport(text) {
  let current = null, added = 0;
  const ensure = (name, ring, g) => {
    let p = findByName(name);
    if (!p) { p = newPerson(name, ring, g ? [g.id] : []); added++; }
    else if (g && !p.groups.includes(g.id)) p.groups.push(g.id);
    return p;
  };
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const head = line.match(/^#+\s*(.+)$/);
    if (head) { current = state.groups.find((g) => norm(g.name) === norm(head[1])) || newGroup(head[1]); continue; }
    const center = line.match(/^(moi|avec|conjoint|conjointe|femme|mari)\s*:\s*(.*)$/i);
    if (center) { if (center[2].trim()) { const p = ensure(center[2].trim(), 0, null); p.ring = 0; } continue; }
    const [left, right] = line.split(/:(.*)/s);
    const names = left.split(',').map((s) => s.trim()).filter(Boolean);
    for (const name of names) {
      const p = ensure(name, 1, current);
      if (right && names.length === 1) {
        for (const tok of right.split(',').map((s) => s.trim()).filter(Boolean)) {
          const [label, ...rest] = tok.split(/\s+/);
          const relName = rest.join(' ') || `${cap(label)} ${de(p.name)}`;
          let r = findByName(relName);
          if (!r) { r = newPerson(relName, 2); added++; }
          if (!state.links.some((l) => l.from === p.id && l.to === r.id)) state.links.push({ id: uid(), from: p.id, to: r.id, label: label.toLowerCase() });
        }
      }
    }
  }
  return added;
}

/* ---------- rappels (.ics) ---------- */
function downloadIcs() {
  const url = state.settings.appUrl || 'https://claude.ai';
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  const icsEsc = (s) => s.replace(/\\/g, '\\\\').replace(/[,;]/g, (c) => '\\' + c).replace(/\n/g, '\\n');
  const t = (hm) => hm.replace(':', '') + '00';
  const start = today().replace(/-/g, '');
  const ev = [];
  const daily = (key, hm, title, desc, link) => ev.push(['BEGIN:VEVENT', `UID:cercles-${key}@cercles`, `DTSTAMP:${stamp}`,
    `DTSTART:${start}T${t(hm)}`, 'DURATION:PT10M', 'RRULE:FREQ=DAILY', `SUMMARY:${icsEsc(title)}`, `DESCRIPTION:${icsEsc(desc + '\n' + link)}`, `URL:${link}`,
    'BEGIN:VALARM', 'ACTION:DISPLAY', 'TRIGGER:PT0M', `DESCRIPTION:${icsEsc(title)}`, 'END:VALARM', 'END:VEVENT'].join('\r\n'));
  daily('matin', state.settings.morning, 'Cercles — les nouvelles de tes proches', 'Anniversaires, événements, à qui demander des nouvelles.', url + '#aujourdhui');
  daily('soir', state.settings.evening, "Cercles — qu'as-tu appris aujourd'hui ?", 'Note ce que tes proches t\'ont raconté.', url + '#noter');
  for (const p of state.people) {
    const b = parseBirthday(p.birthday);
    if (!b) continue;
    const d = `${new Date().getFullYear()}${pad(b.m)}${pad(b.d)}`;
    ev.push(['BEGIN:VEVENT', `UID:cercles-anniv-${p.id}@cercles`, `DTSTAMP:${stamp}`, `DTSTART;VALUE=DATE:${d}`, 'RRULE:FREQ=YEARLY',
      `SUMMARY:${icsEsc('Anniversaire ' + de(p.name))}`, 'BEGIN:VALARM', 'ACTION:DISPLAY', 'TRIGGER:PT9H', `DESCRIPTION:${icsEsc('Anniversaire ' + de(p.name))}`, 'END:VALARM', 'END:VEVENT'].join('\r\n'));
  }
  const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Cercles//FR', 'CALSCALE:GREGORIAN', 'X-WR-CALNAME:Cercles', ...ev, 'END:VCALENDAR'].join('\r\n');
  download(ics, 'cercles-rappels.ics');
}
function download(data, name) {
  if (!caps.downloads) { toast("Le téléchargement n'est pas possible ici"); return; }
  caps.downloads.save({ filename: name, data }).then(() => toast('Fichier enregistré'), (e) => { if (e && e.code !== 'declined') toast("Le fichier n'a pas pu être enregistré"); });
}

/* ---------- panneau ---------- */
let sheetRender = null;
const sheetEl = document.getElementById('sheet');
const backdrop = document.getElementById('sheet-backdrop');
function openSheet(fn) {
  sheetRender = fn;
  sheetEl.innerHTML = fn();
  sheetEl.hidden = false; backdrop.hidden = false;
  sheetEl.scrollTop = 0;
  sheetEl.querySelector('input[name=who]:placeholder-shown')?.focus();
}
function refreshSheet() {
  if (!sheetRender || sheetEl.hidden) return;
  if (sheetRender === dictSheet && dict) { const t = sheetEl.querySelector('#dict-text'); if (t) dict.text = t.value; }
  const top = sheetEl.scrollTop;
  const old = sheetEl.querySelector('form[data-form=entry]');
  const keep = old && { kind: old.dataset.kind, seenTouched: old.dataset.seenTouched, dateTouched: old.elements.date.dataset.touched,
    v: [...old.elements].filter((x) => x.name).map((x) => [x.name, x.type === 'checkbox' ? x.checked : x.value]) };
  sheetEl.innerHTML = sheetRender();
  const nf = sheetEl.querySelector('form[data-form=entry]');
  if (keep && nf && keep.v.some(([n, v]) => n === 'text' && v)) {
    setEntryKind(nf, keep.kind);
    keep.v.forEach(([n, v]) => { const x = nf.elements[n]; if (x && !x.length) { if (x.type === 'checkbox') x.checked = v; else x.value = v; } });
    if (keep.seenTouched) nf.dataset.seenTouched = keep.seenTouched;
    if (keep.dateTouched) nf.elements.date.dataset.touched = keep.dateTouched;
  }
  sheetEl.scrollTop = top;
}
function closeSheet() {
  if (!state.people.length) return; // l'accueil reste tant qu'il n'y a personne
  sheetEl.hidden = true; backdrop.hidden = true; sheetRender = null;
}
backdrop.addEventListener('click', closeSheet);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeSheet(); });

let toastTimer;
function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 2600);
}

/* ---------- thème : celui de Claude ou du système ---------- */
const refreshTheme = () => { if (cloud) cloud.refreshTheme(); };
window.matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', refreshTheme);
new MutationObserver(refreshTheme).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

/* ---------- navigation ---------- */
let currentTab = 'today';
function showTab(tab) {
  currentTab = tab;
  document.querySelectorAll('.view').forEach((v) => { v.hidden = v.dataset.view !== tab; });
  document.body.classList.toggle('on-cloud', tab === 'cloud');
  if (tab === 'cloud' && cloud) cloud.wake();
  document.querySelectorAll('.tabbar button').forEach((b) => b.setAttribute('aria-current', b.dataset.tab === tab ? 'page' : 'false'));
  if (tab === 'cloud' && cloudDirty) renderCloud();
  window.scrollTo(0, 0);
}
// une mise à jour qui arrive pendant qu'on écrit ne doit pas effacer la saisie
const typingIn = (el) => {
  const a = document.activeElement;
  return !!(a && el.contains(a) && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) && a.type !== 'checkbox');
};
function renderAll() {
  document.getElementById('today-date').textContent = new Date().toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
  const q = document.getElementById('meet-search')?.value || '';
  if (!typingIn(document.getElementById('view-today'))) {
    renderToday();
    if (q) { const i = document.getElementById('meet-search'); if (i) { i.value = q; renderMeetResults(q); } }
  }
  if (!typingIn(document.getElementById('view-people'))) renderPeople();
  cloudDirty = true;
  if (currentTab === 'cloud') renderCloud();
  if (!typingIn(sheetEl)) refreshSheet();
}

/* ---------- actions ---------- */
const actions = {
  open: (id) => openPerson(id),
  close: () => closeSheet(),
  back: () => (sheetPerson && person(sheetPerson) ? openPerson(sheetPerson) : closeSheet()),
  settings: () => openSheet(settingsSheet),
  'quick-import': () => openSheet(() => quickSheet(false)),
  capture: (id) => { captureFor = id || null; entryKind = 'note'; openSheet(captureSheet); syncSeen(sheetEl.querySelector('form[data-form=entry]')); },
  'entry-kind': (k, _, el) => setEntryKind(el.closest('form'), k),
  'new-person': () => { editId = null; openSheet(editSheet); },
  edit: (id) => { editId = id; openSheet(editSheet); },
  seen: (id) => {
    const p = person(id), on = p.lastSeen !== today();
    setSeen(p, on); save();
    toast(on ? `${p.name} : vu(e) aujourd'hui` : `${p.name} : annulé`);
  },
  'event-toggle': (id, item) => { const e = person(id).events.find((x) => x.id === item); e.done = !e.done; save(); },
  'topic-toggle': (id, item) => { const t = person(id).topics.find((x) => x.id === item); t.done = !t.done; save(); },
  'topic-del': (id, item) => { const p = person(id); p.topics = p.topics.filter((x) => x.id !== item); save(); },
  'event-done': (id, item) => { const e = person(id).events.find((x) => x.id === item); e.done = true; save(); toast('Noté, nouvelles prises'); },
  'event-del': (id, item) => { const p = person(id); p.events = p.events.filter((x) => x.id !== item); save(); },
  'note-del': async (id, item) => { if (!await ask('Supprimer cette note ?', 'Supprimer')) return; const p = person(id); p.notes = p.notes.filter((x) => x.id !== item); save(); },
  'link-keep': (id) => {
    const l = inferredLinks().find((x) => x.id === id);
    if (!l) return;
    state.links.push({ id: uid(), from: l.from, to: l.to, label: l.label });
    save(); toast('Lien enregistré');
  },
  'link-edit': (id) => { relEdit = { id, flip: false }; refreshSheet(); const i = sheetEl.querySelector('form[data-form=link-edit] input[name=label]'); if (i) { i.focus(); i.select(); } },
  'link-flip': () => {
    if (!relEdit) return;
    const i = sheetEl.querySelector('form[data-form=link-edit] input[name=label]');
    const v = i ? i.value : '';
    relEdit.flip = !relEdit.flip; refreshSheet();
    const j = sheetEl.querySelector('form[data-form=link-edit] input[name=label]'); if (j) j.value = v;
  },
  'link-edit-cancel': () => { relEdit = null; refreshSheet(); },
  'link-del': (id) => { state.links = state.links.filter((l) => l.id !== id); save(); },
  'delete-person': async (id) => {
    if (await deletePeople([id])) { sheetRender = null; sheetEl.hidden = true; backdrop.hidden = true; }
  },
  'select-mode': () => { selecting = selecting ? null : new Set(); renderPeople(); },
  'select-toggle': (id) => { selecting.has(id) ? selecting.delete(id) : selecting.add(id); renderPeople(); },
  'delete-selected': async () => { if (selecting.size && await deletePeople([...selecting])) { selecting = null; renderPeople(); } },
  rank: (id, r) => {
    const p = person(id), ring = +r;
    if (!p || p.ring === ring) return;
    const up = ring < p.ring;
    p.ring = ring; save();
    toast(ring === 0 ? `${p.name} est maintenant au centre`
      : `${p.name} ${up ? 'monte' : 'passe'} au niveau ${ring}${up && ring === 1 && !p.groups.some(group) ? ' : ajoute-lui un groupe avec le crayon' : ''}`);
  },
  'rel-swap': () => { relSwap = !relSwap; refreshSheet(); },
  merge: (a, b) => { merge = { a, b: b || null }; openSheet(mergeSheet); },
  'merge-name': (n) => { const i = sheetEl.querySelector('form[data-form=merge] input[name=name]'); if (i) i.value = n; },
  'not-dup': (a, b) => {
    markApart(a, [b]); save();
    toast('Noté : deux personnes différentes');
    if (sheetRender === mergeSheet) openPerson(a);
  },
  'group-del': async (id) => {
    const g = group(id);
    if (!await ask(`Supprimer le groupe « ${g.name} » ? Les personnes restent.`, 'Supprimer')) return;
    state.groups = state.groups.filter((x) => x.id !== id);
    state.people.forEach((p) => { p.groups = p.groups.filter((x) => x !== id); });
    if (cloudFocus === id) cloudFocus = null;
    save();
  },
  focus: (id) => { cloudFocus = id || null; cloudSel = null; trail = []; renderCloud(); },
  hop: (id) => hop(id),
  unfocus: () => unfocus(),
  'trail-back': () => { const prev = trail.pop(); if (prev && person(prev)) { cloudSel = prev; cloud.select(prev); renderFocusCard(); } },
  'zoom-in': () => cloud && cloud.zoom(1.3),
  'zoom-out': () => cloud && cloud.zoom(1 / 1.3),
  fit: () => cloud && cloud.fit(),
  ics: () => downloadIcs(),
  export: () => download(JSON.stringify(state, null, 1), `cercles-${today()}.json`),
  reset: async () => {
    if (!await ask('Tout effacer ? Pense à exporter une sauvegarde avant.', 'Continuer')) return;
    if (!await ask('Vraiment tout effacer ? Cette action est définitive.', 'Tout effacer')) return;
    state = { ...blank(), settings: state.settings }; save(); sheetEl.hidden = true; backdrop.hidden = true; sheetRender = null; start();
  },
  'copy-prompt': () => {
    navigator.clipboard?.writeText(claudePrompt()).then(() => toast('Copié : colle-le dans tes instructions Claude'), () => toast('Copie impossible : sélectionne le texte à la main'));
  },
  dictate: () => { dict = { text: '', items: null, busy: false, inboxIds: [] }; openSheet(dictSheet); },
  'inbox-open': () => { dict = { text: inbox.map((x) => x.text).join('\n\n'), items: null, busy: false, inboxIds: inbox.map((x) => x.id) }; openSheet(dictSheet); analyse(); },
  'inbox-drop': async () => { if (!await ask('Supprimer ces messages dictés sans les intégrer ?', 'Supprimer')) return; inbox.forEach((x) => enqueue(() => db.doc('inbox/' + x.id).delete())); },
  mic: () => toggleMic(),
  analyse: () => analyse(),
  'apply-changes': () => applySelected(),
};

document.addEventListener('click', (e) => {
  const tab = e.target.closest('[data-tab]');
  if (tab) return showTab(tab.dataset.tab);
  const a = e.target.closest('[data-action]');
  if (!a || a.tagName === 'INPUT' && a.type !== 'checkbox') return;
  const fn = actions[a.dataset.action];
  if (!fn) return;
  if (a.tagName === 'A' || a.tagName === 'BUTTON') e.preventDefault();
  fn(a.dataset.id, a.dataset.item, a);
});

document.addEventListener('submit', async (e) => {
  const f = e.target.closest('form[data-form]');
  if (!f) return;
  e.preventDefault();
  const kind = f.dataset.form;
  const p = person(sheetPerson);
  const val = (n) => (f.elements[n] ? f.elements[n].value.trim() : '');
  const again = e.submitter && e.submitter.value === '1';
  if (kind === 'merge-pick') {
    const q = matchPerson(val('name'));
    if (!q || q.id === merge.a) { toast('Choisis une personne de la liste'); return; }
    merge.b = q.id; refreshSheet(); return;
  }
  if (kind === 'merge') {
    const k = person(f.dataset.id), d = person(f.dataset.item);
    if (!k || !d) return closeSheet();
    const dn = d.name;
    mergePeople(k.id, d.id, val('name'));
    merge = null; openPerson(k.id); save();
    toast(`${dn} fusionné(e) dans ${k.name}`);
    return;
  }
  if (kind === 'link-edit') {
    const l = state.links.find((x) => x.id === f.dataset.id);
    const label = val('label').toLowerCase().replace(/^(le |la |l'|son |sa )/, '');
    if (!l || !label) { toast('Choisis ou écris le lien'); return; }
    l.label = label;
    if (relEdit && relEdit.flip) [l.from, l.to] = [l.to, l.from];
    relEdit = null; save();
    toast(`${person(l.to).name} est ${theRel(label)} ${de(person(l.from).name)}`);
    return;
  }
  if (kind === 'relative') {
    const label = val('label').toLowerCase().replace(/^(le |la |l'|son |sa )/, ''), name = val('name');
    if (!label) { toast('Choisis ou écris le lien (femme, fils, ami…)'); return; }
    if (relSwap && !name) { toast('Choisis la personne'); return; }
    const found = name ? await existingOrNew(name) : { p: null };
    let r = found.p;
    const created = !r;
    if (!r) { r = newPerson(name || `${cap(label)} ${de(p.name)}`, p.ring === 0 ? 1 : 2); markApart(r.id, found.apart); }
    if (r.id === p.id) return;
    const [from, to] = relSwap ? [r, p] : [p, r];   // « to est <label> de from »
    state.links = state.links.filter((l) => !((l.from === from.id && l.to === to.id) || (l.from === to.id && l.to === from.id)));
    state.links.push({ id: uid(), from: from.id, to: to.id, label });
    save(); toast(`${to.name} est ${theRel(label)} ${de(from.name)}${created ? ' (nouvelle personne)' : ''}`);
  }
  if (kind === 'group') { newGroup(val('name')); save(); }
  if (kind === 'edit') {
    const data = { name: val('name'), ring: +val('ring'), birthday: val('birthday'), sex: val('sex'),
      groups: [...f.querySelectorAll('input[name=groups]:checked')].map((i) => i.value) };
    if (val('newGroup')) data.groups.push(newGroup(val('newGroup')).id);
    if (data.birthday && !parseBirthday(data.birthday)) { toast('Anniversaire : écris par exemple 12/03 ou 12/03/1988'); return; }
    const occ = val('occ'), occAt = val('occAt');
    if (editId) { const ep = person(editId); Object.assign(ep, data); if (occ !== (occNow(ep) ? occNow(ep).text : '') || occAt !== (ep.occAt || '')) setOcc(ep, occ, occAt); }
    else {
      const found = await existingOrNew(data.name);
      if (found.p) { toast(`${found.p.name} est déjà là : voici sa fiche`); sheetPerson = found.p.id; openPerson(found.p.id); return; }
      const np = newPerson(data.name, data.ring, data.groups); np.birthday = data.birthday; np.sex = data.sex; setOcc(np, occ, occAt); editId = np.id; markApart(np.id, found.apart);
    }
    sheetPerson = editId; save(); openPerson(editId);
  }
  if (kind === 'entry') {
    const fixed = f.dataset.id && person(f.dataset.id);
    const k = f.dataset.kind || 'note', text = val('text'), date = val('date');
    if (!text) {
      // pas de texte : on peut seulement cocher ou décocher « vu(e) aujourd'hui »
      const q0 = !fixed && findByName(val('who'));
      if (!q0) { toast(val('who') ? 'Écris ce que tu as appris' : 'Choisis la personne'); return; }
      const on = f.elements.seen.checked;
      if ((q0.lastSeen === today()) === on) { toast(`Écris ce que tu as appris, ou change « vu(e) aujourd'hui »`); return; }
      setSeen(q0, on); save();
      toast(on ? `${q0.name} : vu(e) aujourd'hui` : `${q0.name} : « vu(e) aujourd'hui » retiré`);
      sheetRender = null; sheetEl.hidden = true; backdrop.hidden = true;
      return;
    }
    if (k === 'event' && !date) { toast("Indique la date de l'événement"); f.elements.date.focus(); return; }
    let q = fixed;
    if (!q) {
      const who = val('who');
      if (!who) { toast('Choisis la personne'); return; }
      const found = await existingOrNew(who);
      q = found.p;
      if (!q) { q = newPerson(who, +val('ring') || 1, val('group') ? [val('group')] : []); markApart(q.id, found.apart); }
    }
    if (k === 'note') addNote(q, text, date || today());
    if (k === 'topic') q.topics.push({ id: uid(), text, done: false, created: today() });
    if (k === 'event') q.events.push({ id: uid(), date, text, done: false });
    if (f.elements.seen) setSeen(q, f.elements.seen.checked);
    if (fixed) { f.reset(); delete f.elements.date.dataset.touched; }   // sinon le texte resterait après le rafraîchissement
    save();
    toast(`Enregistré pour ${q.name}`);
    if (fixed) { /* la fiche se redessine avec un formulaire vide */ }
    else if (again) {
      captureFor = null;
      f.reset(); delete f.elements.date.dataset.touched; delete f.dataset.seenTouched;
      setEntryKind(f, entryKind); updateCaptureNew();
      f.elements.who.focus();
    } else { sheetRender = null; sheetEl.hidden = true; backdrop.hidden = true; }
  }
  if (kind === 'quick') {
    const n = quickImport(f.elements.text.value);
    save(); sheetRender = null; sheetEl.hidden = true; backdrop.hidden = true;
    toast(n ? `${n} personne${n > 1 ? 's' : ''} ajoutée${n > 1 ? 's' : ''}` : 'Rien de nouveau');
    if (state.people.length) showTab('cloud');
  }
});
function addNote(p, text, date) {
  p.notes.push({ id: uid(), date, text });
  p.notes.sort((a, b) => b.date.localeCompare(a.date));
}

document.addEventListener('change', (e) => {
  const t = e.target;
  const f = t.dataset && t.dataset.field;
  if (!f) return;
  if (f === 'info') { person(t.dataset.id).info = t.value; save(); toast('Enregistré'); return; }
  if (f === 'group-name' && t.value.trim()) { group(t.dataset.id).name = t.value.trim(); save(); }
  if (f === 'group-color') { group(t.dataset.id).color = t.value; save(); }
  if (f === 'morning' || f === 'evening') { state.settings[f] = t.value; save(); }
  if (f === 'staleDays') { state.settings.staleDays = Math.max(1, parseInt(t.value, 10) || 45); save(); }
  if (f === 'import' && t.files[0]) {
    t.files[0].text().then(async (txt) => {
      const data = JSON.parse(txt);
      if (!Array.isArray(data.people)) throw new Error('format');
      if (state.people.length && !await ask('Remplacer toutes les données actuelles par cette sauvegarde ?', 'Remplacer')) return;
      state = { ...blank(), ...data, settings: { ...blank().settings, ...data.settings } };
      save(); sheetRender = null; sheetEl.hidden = true; backdrop.hidden = true;
      toast(`${state.people.length} personnes importées`);
    }).catch(() => toast("Ce fichier n'est pas une sauvegarde Cercles"));
  }
});

function updateCaptureNew() {
  const f = sheetEl.querySelector('form[data-form=entry]:not([data-id])');
  if (!f) return;
  const v = f.who.value.trim();
  sheetEl.querySelector('#cap-new').hidden = !v || !!findByName(v);
  syncSeen(f);
}
function syncSeen(f) {
  if (!f || !f.elements.seen || f.dataset.seenTouched) return;
  const q = f.elements.who && findByName(f.elements.who.value.trim());
  f.elements.seen.checked = !!(q && q.lastSeen === today());
}
document.addEventListener('change', (e) => {
  if (e.target.name === 'seen') e.target.form.dataset.seenTouched = '1';
  if (e.target.name === 'date' && e.target.form) e.target.dataset.touched = '1';
  if (e.target.name === 'who') updateCaptureNew();
  const i = e.target.dataset && e.target.dataset.change;
  if (i != null && dict && dict.items) dict.items[+i].off = !e.target.checked;
});
document.addEventListener('input', (e) => {
  if (e.target.closest && e.target.closest('.combo')) openCombo(e.target);
  if (e.target.id === 'dict-text' && dict) dict.text = e.target.value;
  if (e.target.name === 'who') updateCaptureNew();
  if (e.target.id === 'meet-search') renderMeetResults(e.target.value);
});

/* ---------- démarrage ---------- */
function start() {
  renderAll();
  if (!state.people.length) { openSheet(() => quickSheet(true)); return; }
  const h = location.hash;
  if (h === '#noter') actions.capture();
  else if (h === '#nuage') showTab('cloud');
  else if (h === '#repertoire') showTab('people');
}
init();
// au retour sur l'app (le lendemain par exemple), on remet « Aujourd'hui » à jour
document.addEventListener('visibilitychange', () => { if (!document.hidden) renderAll(); });
window.addEventListener('hashchange', () => { if (location.hash === '#noter') actions.capture(); });

