/* Cercles : les gens qui comptent, ce qu'ils t'ont raconté, et de quoi leur parler la prochaine fois.
   Tout reste sur le téléphone (localStorage) ; une sauvegarde se fait en exportant un fichier. */
import { createCloud } from './graph.js';

const KEY = 'cercles';
const COLORS = ['#ff7a59', '#22c38e', '#4c8dff', '#c264f2', '#f5a524', '#19b8c4', '#ff5c8a', '#7bc043', '#8f7dff'];

/* ---------- données ---------- */
const blank = () => ({
  version: 1, people: [], groups: [], links: [],
  settings: { morning: '08:00', evening: '21:00', staleDays: 45, theme: 'auto' },
});
let state = load();
function load() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY));
    if (s && Array.isArray(s.people)) return { ...blank(), ...s, settings: { ...blank().settings, ...s.settings } };
  } catch { /* données illisibles : on repart de zéro */ }
  return blank();
}
function save() {
  localStorage.setItem(KEY, JSON.stringify(state));
  renderAll();
}
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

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
function relativesOf(p) {
  return state.links.flatMap((l) => {
    if (l.from === p.id && person(l.to)) return [{ link: l, other: person(l.to), text: l.label ? cap(l.label) : 'Lien' }];
    if (l.to === p.id && person(l.from)) return [{ link: l, other: person(l.from), text: l.label ? `${cap(p.name)} est ${l.label} ${de(person(l.from).name)}` : 'Lien', reverse: true }];
    return [];
  });
}
function subtitle(p) {
  if (p.ring === 0) return 'Au centre';
  if (p.ring === 2) {
    const l = state.links.find((x) => x.to === p.id && person(x.from) && person(x.from).ring < 2);
    if (l) return `${cap(l.label || 'proche')} ${de(person(l.from).name)}`;
    const l2 = state.links.find((x) => x.from === p.id && person(x.to) && person(x.to).ring < 2);
    if (l2) return `Proche ${de(person(l2.to).name)}`;
    return 'Niveau 2';
  }
  return p.groups.map((id) => group(id)?.name).filter(Boolean).join(' · ') || 'Niveau 1';
}
// pour un niveau 2, la personne de niveau 1 à qui en parler
function hubOf(p) {
  if (p.ring < 2) return p;
  const r = relativesOf(p).find((x) => x.other.ring < 2);
  return r ? r.other : p;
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
  const out = [];
  const b = birthdayIn(p);
  if (b && b.ahead <= 14) out.push({ tag: 'Anniversaire', c: '#8a3a52', text: b.ahead === 0 ? `C'est son anniversaire aujourd'hui${b.age ? ` (${b.age} ans)` : ''} !` : `Anniversaire ${rel(b.ahead)} (${fmtDay(b.date)})${b.age ? `, ${b.age} ans` : ''}` });
  else if (b && b.since > 0 && b.since <= 5) out.push({ tag: 'Anniversaire', c: '#8a3a52', text: `C'était son anniversaire ${rel(-b.since)}` });

  // pour un personnage principal, on remonte aussi les nouvelles de ses proches (niveau 2)
  const who = [{ q: p, prefix: '' }, ...(p.ring < 2 ? relativesOf(p).filter((r) => r.other.ring === 2) : []).map((r) => ({ q: r.other, prefix: `${r.other.name} : ` }))];
  for (const { q, prefix } of who) {
    for (const e of q.events) {
      const d = daysFrom(e.date);
      if (d >= 0 && d <= 30) out.push({ tag: d === 0 ? "Aujourd'hui" : 'Bientôt', c: '#3a6ea5', text: `${prefix}${e.text}`, when: rel(d) });
      else if (d < 0 && d >= -30 && !e.done) out.push({ tag: 'Demander', c: '#b8502a', text: `Comment ça s'est passé ? ${prefix}${e.text}`, when: rel(d), act: `event-done`, pid: q.id, iid: e.id });
    }
  }
  for (const t of p.topics.filter((t) => !t.done)) out.push({ tag: 'À aborder', c: '#9a6a12', text: t.text, act: 'topic-toggle', pid: p.id, iid: t.id });
  for (const r of relativesOf(p)) {
    if (r.other.ring < 2) continue;
    const n = r.other.notes[0];
    out.push({ tag: 'Ses proches', c: '#2f7d5b', text: `Comment va ${r.other.name}${r.reverse ? '' : ` (${r.text.toLowerCase()})`} ?`, sub: n ? `${fmtDay(n.date)} : ${n.text}` : '' });
  }
  const last = p.notes[0];
  if (last) out.push({ tag: 'La dernière fois', c: '#5d574c', text: last.text, when: fmtDay(last.date) });
  return out;
}
const hasNews = (p) => talkingPoints(p).some((t) => t.tag !== 'Ses proches' && t.tag !== 'La dernière fois');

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
  const me = state.people.find((p) => p.ring === 0);
  const now = new Date();
  const evening = now.getHours() >= 17;
  const agenda = [], follow = [];
  for (const p of state.people) {
    const hub = hubOf(p);
    const sub = subtitle(p);
    const prefix = hub !== p ? `${p.name} (${sub.charAt(0).toLowerCase() + sub.slice(1)}) : ` : '';
    const b = birthdayIn(p);
    if (b && b.ahead <= 7) agenda.push({ who: hub, tag: 'Anniversaire', c: '#8a3a52', text: `${hub !== p ? prefix : ''}anniversaire${b.age ? `, ${b.age} ans` : ''}`, when: rel(b.ahead), sort: b.ahead });
    for (const e of p.events) {
      const d = daysFrom(e.date);
      if (d >= 0 && d <= 7) agenda.push({ who: hub, tag: d === 0 ? "Aujourd'hui" : 'Bientôt', c: '#3a6ea5', text: prefix + e.text, when: rel(d), sort: d });
      if (d < 0 && d >= -14 && !e.done) follow.push({ who: hub, tag: 'Demander', c: '#b8502a', text: `comment ça s'est passé : ${prefix}${e.text}`, when: rel(d), act: 'event-done', pid: p.id, iid: e.id, sort: -d });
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
  document.getElementById('view-today').innerHTML = html;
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
  const found = state.people.filter((p) => norm(p.name).includes(norm(q))).slice(0, 4);
  box.innerHTML = found.map((p) => `
    <div class="card" style="margin-top:10px">
      <div class="row" style="margin-bottom:6px">${avatar(p)}<div class="grow"><span class="who" data-action="open" data-id="${p.id}" style="font-weight:700">${esc(p.name)}</span><div class="muted small">${esc(subtitle(p))}</div></div></div>
      ${pointsHtml(talkingPoints(p))}
    </div>`).join('') || '<p class="empty">Personne de ce nom. <a href="#" data-action="capture">L\'ajouter ?</a></p>';
}

/* ---------- répertoire ---------- */
let peopleQuery = '';
function renderPeople() {
  const q = norm(peopleQuery);
  const match = (p) => !q || norm(p.name).includes(q) || norm(p.info || '').includes(q);
  const row = (p) => {
    const n = talkingPoints(p).filter((t) => t.tag !== 'Ses proches' && t.tag !== 'La dernière fois').length;
    return `<div class="person-row" data-action="open" data-id="${p.id}">${avatar(p)}
      <div class="grow"><div>${esc(p.name)}</div><div class="sub">${esc(subtitle(p))}${p.lastSeen ? ` · vu(e) ${rel(daysFrom(p.lastSeen))}` : ''}</div></div>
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

  document.getElementById('view-people').innerHTML = `
    <div class="search"><input type="search" id="people-search" placeholder="Chercher un prénom, un mot…" value="${esc(peopleQuery)}"></div>
    <div class="row" style="margin:4px 0 8px"><button class="btn" data-action="new-person">Ajouter une personne</button>
      <button class="btn ghost" data-action="quick-import">Saisie rapide</button></div>
    ${sections.map(([title, list, c]) => `<h2 class="section"><span>${c ? `<span class="gdot" style="--c:${c}"></span>` : ''}${esc(title)}</span><small>${list.length}</small></h2>
      <div class="card" style="padding:4px 14px">${list.sort((a, b) => a.name.localeCompare(b.name, 'fr')).map(row).join('')}</div>`).join('')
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
  const view = { ...state, people: state.people.map((p) => ({ ...p, alert: hasNews(p) })) };
  if (cloudSel && !person(cloudSel)) { cloudSel = null; trail = []; }
  cloud.setData(view, { focus: cloudFocus, colorOf });
  if (cloudSel) cloud.select(cloudSel);
  renderFocusCard();
  cloudDirty = false;
}
// voisins d'une personne dans le nuage : ses proches, puis ses collègues / amis du même groupe
function neighborsOf(p) {
  const out = relativesOf(p).map((r) => r.other);
  if (p.ring === 1) out.push(...state.people.filter((q) => q.id !== p.id && q.ring === 1 && q.groups.some((g) => p.groups.includes(g))));
  if (p.ring === 0) out.push(...state.people.filter((q) => q.id !== p.id && q.ring < 2));
  return [...new Map(out.map((q) => [q.id, q])).values()];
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
  const nb = neighborsOf(p);
  box.hidden = false;
  box.innerHTML = `
    ${trail.length ? `<div class="trail"><button data-action="trail-back">‹ Retour</button>${trail.map((id) => person(id)).filter(Boolean).map((q) => `<button data-action="hop" data-id="${q.id}">${esc(q.name)}</button>›`).join('')}<b>${esc(p.name)}</b></div>` : ''}
    <div class="head">${avatar(p, true)}
      <div class="grow"><div class="name">${esc(p.name)}</div><div class="sub">${esc(subtitle(p))}${p.lastSeen ? ` · vu(e) ${rel(daysFrom(p.lastSeen))}` : ''}</div></div>
      <button class="btn small primary" data-action="open" data-id="${p.id}">Fiche</button>
      <button class="icon-btn" data-action="unfocus" aria-label="Fermer" style="width:34px;height:34px;border-radius:12px"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button>
    </div>
    ${p.ring > 0 && pts.length ? `<div style="margin-top:10px">${pointsHtml(pts)}</div>` : ''}
    ${nb.length ? `<div class="hop">${nb.map((q) => `<button class="chip" style="--c:${colorOf(q)}" data-action="hop" data-id="${q.id}"><span class="dot"></span>${esc(q.name)}</button>`).join('')}</div>` : ''}`;
}

/* ---------- fiche d'une personne ---------- */
let sheetPerson = null;
function openPerson(id) {
  sheetPerson = id;
  openSheet(personSheet);
}
function personSheet() {
  const p = person(sheetPerson);
  if (!p) return closeSheet();
  const rels = relativesOf(p);
  const names = state.people.filter((x) => x.id !== p.id).map((x) => `<option value="${esc(x.name)}">`).join('');
  return `
    <div class="sheet-head">${avatar(p, true)}
      <div class="grow"><h1>${esc(p.name)}</h1><div class="sub">${esc(subtitle(p))}${p.lastSeen ? ` · vu(e) ${rel(daysFrom(p.lastSeen))}` : ''}</div></div>
      <button class="icon-btn" data-action="edit" data-id="${p.id}" aria-label="Modifier"><svg viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16z"/></svg></button>
      <button class="icon-btn" data-action="close" aria-label="Fermer"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button>
    </div>
    ${p.ring > 0 ? `<div class="row"><button class="btn small" data-action="seen" data-id="${p.id}">${p.lastSeen === today() ? "✓ Vu(e) aujourd'hui" : "Je l'ai vu(e) aujourd'hui"}</button>
      <button class="btn small" data-action="capture" data-id="${p.id}">Noter ce que j'ai appris</button></div>` : ''}

    <h3>De quoi parler</h3>
    <div class="card">${pointsHtml(talkingPoints(p))}</div>

    <h3>À aborder la prochaine fois</h3>
    <div class="card">
      <ul class="items">${p.topics.map((t) => `<li><label class="check grow"><input type="checkbox" data-action="topic-toggle" data-id="${p.id}" data-item="${t.id}" ${t.done ? 'checked' : ''}><span style="${t.done ? 'text-decoration:line-through;color:var(--ink-3)' : ''}">${esc(t.text)}</span></label>
        <button class="x-btn" data-action="topic-del" data-id="${p.id}" data-item="${t.id}" aria-label="Supprimer">×</button></li>`).join('')}</ul>
      <form data-form="topic" class="row" style="margin-top:8px"><input class="grow" type="text" name="text" placeholder="Ex. lui demander pour son déménagement" required><button class="btn small">Ajouter</button></form>
    </div>

    <h3>Événements à venir ou passés</h3>
    <div class="card">
      <ul class="items">${[...p.events].sort((a, b) => a.date.localeCompare(b.date)).map((e) => `<li><div class="grow">${esc(e.text)}<div class="muted small">${fmtDay(e.date)} · ${rel(daysFrom(e.date))}${e.done ? ' · nouvelles prises ✓' : ''}</div></div>
        <button class="x-btn" data-action="event-del" data-id="${p.id}" data-item="${e.id}" aria-label="Supprimer">×</button></li>`).join('')}</ul>
      <form data-form="event" class="row" style="margin-top:8px"><input type="date" name="date" required style="width:auto"><input class="grow" type="text" name="text" placeholder="Ex. entretien d'embauche, opération, vacances au Japon" required><button class="btn small">Ajouter</button></form>
    </div>

    <h3>Ses proches & relations</h3>
    <div class="card">
      <ul class="items">${rels.map((r) => `<li>${avatar(r.other)}<div class="grow"><span class="who" data-action="open" data-id="${r.other.id}">${esc(r.other.name)}</span><div class="muted small">${esc(r.text)}</div></div>
        <button class="x-btn" data-action="link-del" data-id="${r.link.id}" aria-label="Retirer le lien">×</button></li>`).join('')}</ul>
      <form data-form="relative" class="row" style="margin-top:8px">
        <input type="text" name="label" placeholder="Lien : mari, fille, copain…" style="flex:1;min-width:110px">
        <input type="text" name="name" placeholder="Prénom (si connu)" list="names" style="flex:1;min-width:110px">
        <button class="btn small">Ajouter</button>
        <datalist id="names">${names}</datalist>
      </form>
      <p class="muted small" style="margin:6px 0 0">Une personne nouvelle est ajoutée au niveau 2. Choisis un prénom existant pour relier deux personnes que tu connais.</p>
    </div>

    <h3>Ce que je sais</h3>
    <textarea data-field="info" data-id="${p.id}" placeholder="Métier, passions, prénoms des enfants, ce qu'il/elle n'aime pas…">${esc(p.info)}</textarea>
    ${p.birthday ? `<p class="muted small">Anniversaire : ${esc(p.birthday)}</p>` : ''}

    <h3>Journal</h3>
    <div class="card">
      <form data-form="note"><textarea name="text" placeholder="Ce qu'on t'a raconté…" required style="min-height:64px"></textarea>
        <div class="row" style="margin-top:8px"><input type="date" name="date" value="${today()}" style="width:auto"><span class="grow"></span><button class="btn small primary">Noter</button></div></form>
      <ul class="items" style="margin-top:10px">${p.notes.map((n) => `<li><div class="grow"><div class="note-date">${fmtDay(n.date)} · ${rel(daysFrom(n.date))}</div>${esc(n.text)}</div>
        <button class="x-btn" data-action="note-del" data-id="${p.id}" data-item="${n.id}" aria-label="Supprimer">×</button></li>`).join('')}</ul>
    </div>`;
}

/* ---------- modifier une personne ---------- */
let editId = null;
function editSheet() {
  const p = editId ? person(editId) : { name: '', ring: 1, groups: [], birthday: '' };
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
      <label class="field"><span>Anniversaire (JJ/MM ou JJ/MM/AAAA)</span><input type="text" name="birthday" value="${esc(p.birthday)}" inputmode="numeric" placeholder="12/03"></label>
      <div class="row" style="margin-top:16px"><button class="btn primary">Enregistrer</button>
        ${editId ? `<span class="grow"></span><button type="button" class="btn ghost danger" data-action="delete-person" data-id="${editId}">Supprimer</button>` : ''}</div>
    </form>`;
}

/* ---------- noter (capture rapide) ---------- */
let captureFor = null, captureKind = 'note';
function captureSheet() {
  const p = captureFor && person(captureFor);
  const names = state.people.filter((x) => x.ring > 0).map((x) => `<option value="${esc(x.name)}">`).join('');
  return `
    <div class="sheet-head"><div class="grow"><h1>Qu'as-tu appris ?</h1><div class="sub">Une nouvelle, un projet, un souci, un prénom…</div></div>
      <button class="icon-btn" data-action="close" aria-label="Fermer"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>
    <form data-form="capture">
      <label class="field"><span>Qui ?</span><input type="text" name="who" list="cap-names" value="${p ? esc(p.name) : ''}" placeholder="Prénom" required autocomplete="off"><datalist id="cap-names">${names}</datalist></label>
      <div id="cap-new" class="card" hidden style="box-shadow:none">
        <div class="small muted" style="margin-bottom:6px">Nouvelle personne :</div>
        <div class="row"><select name="ring" class="grow"><option value="1">Niveau 1 (je la connais)</option><option value="2">Niveau 2 (un proche de…)</option></select>
          <select name="group" class="grow"><option value="">Sans groupe</option>${state.groups.map((g) => `<option value="${g.id}">${esc(g.name)}</option>`).join('')}</select></div>
      </div>
      <div class="seg" style="margin:12px 0">
        ${[['note', 'Une nouvelle'], ['topic', 'À aborder'], ['event', 'Un événement']].map(([k, l]) => `<button type="button" data-action="cap-kind" data-id="${k}" aria-pressed="${captureKind === k}">${l}</button>`).join('')}
      </div>
      <label class="field"><span>${captureKind === 'event' ? 'Quoi ? (ex. « passe son permis », « part au Japon »)' : captureKind === 'topic' ? 'Sujet à aborder la prochaine fois' : 'Ce qu\'on t\'a raconté'}</span>
        <textarea name="text" required placeholder="${captureKind === 'note' ? 'Ex. Sa fille Léa entre en CP, elle stresse un peu.' : ''}"></textarea></label>
      ${captureKind === 'event' ? `<label class="field"><span>Quand ?</span><input type="date" name="date" required></label>` : ''}
      <label class="check"><input type="checkbox" name="seen" ${captureKind === 'note' ? 'checked' : ''}> Je l'ai vu(e) aujourd'hui</label>
      <div class="row" style="margin-top:16px"><button class="btn primary" name="again" value="0">Enregistrer</button><button class="btn" name="again" value="1">Enregistrer et noter autre chose</button></div>
    </form>`;
}

/* ---------- réglages ---------- */
function settingsSheet() {
  const s = state.settings;
  return `
    <div class="sheet-head"><div class="grow"><h1>Réglages</h1></div>
      <button class="icon-btn" data-action="close" aria-label="Fermer"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>

    <h3>Apparence</h3>
    <div class="seg">${[['auto', 'Automatique'], ['light', 'Clair'], ['dark', 'Sombre']].map(([k, l]) => `<button type="button" data-action="theme" data-id="${k}" aria-pressed="${(s.theme || 'auto') === k}">${l}</button>`).join('')}</div>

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
      <p style="margin:0 0 10px;line-height:1.45">Tout est enregistré sur ce téléphone seulement. Exporte de temps en temps un fichier de sauvegarde (dans Fichiers, iCloud, Drive…) : il sert aussi à passer sur un autre appareil.</p>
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
  const url = location.href.split('#')[0];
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
  download(new Blob([ics], { type: 'text/calendar' }), 'cercles-rappels.ics');
}
function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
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
  const top = sheetEl.scrollTop;
  sheetEl.innerHTML = sheetRender();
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

/* ---------- thème ---------- */
const media = window.matchMedia('(prefers-color-scheme: dark)');
const isDark = () => state.settings.theme === 'dark' || (state.settings.theme !== 'light' && media.matches);
const nextTheme = () => (isDark() ? 'light' : 'dark');
function applyTheme() {
  const t = state.settings.theme;
  if (t === 'light' || t === 'dark') document.documentElement.dataset.theme = t;
  else delete document.documentElement.dataset.theme;
  document.querySelectorAll('meta[name=theme-color]').forEach((m) => m.setAttribute('content', isDark() ? '#0a0d1a' : '#f3f4fa'));
  const btn = document.getElementById('theme-btn');
  if (btn) btn.innerHTML = isDark()
    ? '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="4.5"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>'
    : '<svg viewBox="0 0 24 24"><path d="M20 14.5A8 8 0 019.5 4a8 8 0 1010.5 10.5z"/></svg>';
  if (cloud) cloud.refreshTheme();
}
media.addEventListener?.('change', applyTheme);
applyTheme();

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
function renderAll() {
  document.getElementById('today-date').textContent = new Date().toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
  const q = document.getElementById('meet-search')?.value || '';
  renderToday();
  if (q) { const i = document.getElementById('meet-search'); i.value = q; renderMeetResults(q); }
  renderPeople();
  cloudDirty = true;
  if (currentTab === 'cloud') renderCloud();
  refreshSheet();
}

/* ---------- actions ---------- */
const actions = {
  open: (id) => openPerson(id),
  close: () => closeSheet(),
  back: () => (sheetPerson && person(sheetPerson) ? openPerson(sheetPerson) : closeSheet()),
  settings: () => openSheet(settingsSheet),
  'quick-import': () => openSheet(() => quickSheet(false)),
  capture: (id) => { captureFor = id || null; captureKind = 'note'; openSheet(captureSheet); },
  'cap-kind': (k) => {
    const f = sheetEl.querySelector('form[data-form=capture]');
    const who = f.who.value, text = f.text.value;
    captureKind = k; refreshSheet();
    const g = sheetEl.querySelector('form[data-form=capture]');
    g.who.value = who; g.text.value = text; updateCaptureNew();
  },
  'new-person': () => { editId = null; openSheet(editSheet); },
  edit: (id) => { editId = id; openSheet(editSheet); },
  seen: (id) => { const p = person(id); p.lastSeen = today(); save(); toast(`${p.name} : vu(e) aujourd'hui`); },
  'topic-toggle': (id, item) => { const t = person(id).topics.find((x) => x.id === item); t.done = !t.done; save(); },
  'topic-del': (id, item) => { const p = person(id); p.topics = p.topics.filter((x) => x.id !== item); save(); },
  'event-done': (id, item) => { const e = person(id).events.find((x) => x.id === item); e.done = true; save(); toast('Noté, nouvelles prises'); },
  'event-del': (id, item) => { const p = person(id); p.events = p.events.filter((x) => x.id !== item); save(); },
  'note-del': (id, item) => { if (!confirm('Supprimer cette note ?')) return; const p = person(id); p.notes = p.notes.filter((x) => x.id !== item); save(); },
  'link-del': (id) => { state.links = state.links.filter((l) => l.id !== id); save(); },
  'delete-person': (id) => {
    const p = person(id);
    if (!confirm(`Supprimer ${p.name} et tout ce que tu as noté ?`)) return;
    state.people = state.people.filter((x) => x.id !== id);
    state.links = state.links.filter((l) => l.from !== id && l.to !== id);
    save(); sheetRender = null; closeSheet(); toast(`${p.name} supprimé(e)`);
  },
  'group-del': (id) => {
    const g = group(id);
    if (!confirm(`Supprimer le groupe « ${g.name} » ? Les personnes restent.`)) return;
    state.groups = state.groups.filter((x) => x.id !== id);
    state.people.forEach((p) => { p.groups = p.groups.filter((x) => x !== id); });
    if (cloudFocus === id) cloudFocus = null;
    save();
  },
  focus: (id) => { cloudFocus = id || null; cloudSel = null; trail = []; renderCloud(); },
  hop: (id) => hop(id),
  unfocus: () => unfocus(),
  'trail-back': () => { const prev = trail.pop(); if (prev && person(prev)) { cloudSel = prev; cloud.select(prev); renderFocusCard(); } },
  theme: (t) => { state.settings.theme = t || nextTheme(); applyTheme(); save(); },
  'zoom-in': () => cloud && cloud.zoom(1.3),
  'zoom-out': () => cloud && cloud.zoom(1 / 1.3),
  fit: () => cloud && cloud.fit(),
  ics: () => downloadIcs(),
  export: () => download(new Blob([JSON.stringify(state, null, 1)], { type: 'application/json' }), `cercles-${today()}.json`),
  reset: () => {
    if (!confirm('Tout effacer ? Pense à exporter une sauvegarde avant.')) return;
    if (!confirm('Vraiment tout effacer ?')) return;
    state = blank(); save(); sheetEl.hidden = true; backdrop.hidden = true; sheetRender = null; start();
  },
};

document.addEventListener('click', (e) => {
  const tab = e.target.closest('[data-tab]');
  if (tab) return showTab(tab.dataset.tab);
  const a = e.target.closest('[data-action]');
  if (!a || a.tagName === 'INPUT' && a.type !== 'checkbox') return;
  const fn = actions[a.dataset.action];
  if (!fn) return;
  if (a.tagName === 'A' || a.tagName === 'BUTTON') e.preventDefault();
  fn(a.dataset.id, a.dataset.item);
});

document.addEventListener('submit', (e) => {
  const f = e.target.closest('form[data-form]');
  if (!f) return;
  e.preventDefault();
  const kind = f.dataset.form;
  const p = person(sheetPerson);
  const val = (n) => (f.elements[n] ? f.elements[n].value.trim() : '');
  if (kind === 'topic') { p.topics.push({ id: uid(), text: val('text'), done: false, created: today() }); save(); focusField('topic'); }
  if (kind === 'event') { p.events.push({ id: uid(), date: val('date'), text: val('text'), done: false }); save(); }
  if (kind === 'note') { addNote(p, val('text'), val('date') || today()); save(); }
  if (kind === 'relative') {
    const label = val('label').toLowerCase(), name = val('name');
    if (!label && !name) return;
    let r = name && findByName(name);
    if (!r) r = newPerson(name || `${cap(label || 'proche')} ${de(p.name)}`, 2);
    if (r.id !== p.id) state.links.push({ id: uid(), from: p.id, to: r.id, label });
    save(); toast(`${r.name} ajouté(e) aux proches de ${p.name}`);
  }
  if (kind === 'group') { newGroup(val('name')); save(); }
  if (kind === 'edit') {
    const data = { name: val('name'), ring: +val('ring'), birthday: val('birthday'),
      groups: [...f.querySelectorAll('input[name=groups]:checked')].map((i) => i.value) };
    if (val('newGroup')) data.groups.push(newGroup(val('newGroup')).id);
    if (data.birthday && !parseBirthday(data.birthday)) { toast('Anniversaire : écris par exemple 12/03 ou 12/03/1988'); return; }
    if (editId) Object.assign(person(editId), data);
    else { const np = newPerson(data.name, data.ring, data.groups); np.birthday = data.birthday; editId = np.id; }
    sheetPerson = editId; save(); openPerson(editId);
  }
  if (kind === 'capture') {
    const who = val('who');
    let q = findByName(who);
    if (!q) {
      const ring = +val('ring') || 1, g = val('group');
      q = newPerson(who, ring, g ? [g] : []);
    }
    const text = val('text');
    if (captureKind === 'note') addNote(q, text, today());
    if (captureKind === 'topic') q.topics.push({ id: uid(), text, done: false, created: today() });
    if (captureKind === 'event') q.events.push({ id: uid(), date: val('date'), text, done: false });
    if (f.elements.seen.checked) { q.lastSeen = today(); const h = hubOf(q); if (h !== q) h.lastSeen = today(); }
    const again = e.submitter && e.submitter.value === '1';
    save();
    toast(`Noté pour ${q.name}`);
    if (again) { captureFor = null; refreshSheet(); sheetEl.querySelector('input[name=who]').focus(); }
    else { sheetRender = null; sheetEl.hidden = true; backdrop.hidden = true; }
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
function focusField(form) { sheetEl.querySelector(`form[data-form=${form}] input[name=text]`)?.focus(); }

document.addEventListener('change', (e) => {
  const t = e.target;
  const f = t.dataset && t.dataset.field;
  if (!f) return;
  if (f === 'info') { person(t.dataset.id).info = t.value; localStorage.setItem(KEY, JSON.stringify(state)); toast('Enregistré'); return; }
  if (f === 'group-name' && t.value.trim()) { group(t.dataset.id).name = t.value.trim(); save(); }
  if (f === 'group-color') { group(t.dataset.id).color = t.value; save(); }
  if (f === 'morning' || f === 'evening') { state.settings[f] = t.value; save(); }
  if (f === 'staleDays') { state.settings.staleDays = Math.max(1, parseInt(t.value, 10) || 45); save(); }
  if (f === 'import' && t.files[0]) {
    t.files[0].text().then((txt) => {
      const data = JSON.parse(txt);
      if (!Array.isArray(data.people)) throw new Error('format');
      if (state.people.length && !confirm('Remplacer toutes les données actuelles par cette sauvegarde ?')) return;
      state = { ...blank(), ...data, settings: { ...blank().settings, ...data.settings } };
      save(); sheetRender = null; sheetEl.hidden = true; backdrop.hidden = true;
      toast(`${state.people.length} personnes importées`);
    }).catch(() => toast("Ce fichier n'est pas une sauvegarde Cercles"));
  }
});

function updateCaptureNew() {
  const f = sheetEl.querySelector('form[data-form=capture]');
  if (!f) return;
  const v = f.who.value.trim();
  sheetEl.querySelector('#cap-new').hidden = !v || !!findByName(v);
}
document.addEventListener('input', (e) => {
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
start();
// au retour sur l'app (le lendemain par exemple), on remet « Aujourd'hui » à jour
document.addEventListener('visibilitychange', () => { if (!document.hidden) renderAll(); });
window.addEventListener('hashchange', () => { if (location.hash === '#noter') actions.capture(); });

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js', { scope: './' }).catch(() => {});
