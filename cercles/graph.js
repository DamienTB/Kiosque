/* Le nuage : toi au centre, tes groupes (travail, lycée…) en nuages autour,
   les personnages secondaires (niveau 2) un peu plus loin, accrochés à la personne qui les relie à toi. */

const NS = 'http://www.w3.org/2000/svg';

function hash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return ((h >>> 0) % 1000) / 1000;
}

/* ----- disposition ----- */
export function computeLayout(state) {
  const people = state.people;
  const byId = new Map(people.map((p) => [p.id, p]));
  const center = people.filter((p) => p.ring === 0);
  const ring1 = people.filter((p) => p.ring === 1);
  const ring2 = people.filter((p) => p.ring === 2);

  // groupes réellement peuplés
  const clusters = [];
  for (const g of state.groups) {
    const members = ring1.filter((p) => p.groups.includes(g.id));
    if (members.length) clusters.push({ key: g.id, group: g, members });
  }
  const grouped = new Set(clusters.flatMap((c) => c.members.map((p) => p.id)));
  const loose = ring1.filter((p) => !grouped.has(p.id));
  if (loose.length) clusters.push({ key: '_none', group: null, members: loose });

  const radiusOf = (n) => 46 + 30 * Math.sqrt(n);
  const R1 = Math.max(230, clusters.reduce((s, c) => s + 2 * radiusOf(c.members.length) + 50, 0) / (2 * Math.PI));
  const totalW = clusters.reduce((s, c) => s + radiusOf(c.members.length), 0) || 1;
  let a = -Math.PI / 2;
  for (const c of clusters) {
    const span = (2 * Math.PI * radiusOf(c.members.length)) / totalW;
    c.angle = a + span / 2; a += span;
    c.ax = R1 * Math.cos(c.angle); c.ay = R1 * Math.sin(c.angle);
  }
  const anchor = new Map(clusters.map((c) => [c.key, c]));

  const nodes = new Map();
  center.forEach((p, i) => nodes.set(p.id, { p, x: (i - (center.length - 1) / 2) * 74, y: 0, fixed: true }));

  for (const p of ring1) {
    const cs = p.groups.map((id) => anchor.get(id)).filter(Boolean);
    const list = cs.length ? cs : [anchor.get('_none')];
    const tx = list.reduce((s, c) => s + c.ax, 0) / list.length;
    const ty = list.reduce((s, c) => s + c.ay, 0) / list.length;
    const j = hash(p.id) * Math.PI * 2;
    nodes.set(p.id, { p, tx, ty, x: tx + Math.cos(j) * 30, y: ty + Math.sin(j) * 30 });
  }

  // parents des niveaux 2 : les personnes (niveau 0/1) auxquelles ils sont liés
  const parents = new Map();
  for (const l of state.links) {
    for (const [x, y] of [[l.from, l.to], [l.to, l.from]]) {
      const px = byId.get(x), py = byId.get(y);
      if (px && py && px.ring === 2 && py.ring < 2) {
        if (!parents.has(x)) parents.set(x, []);
        parents.get(x).push(y);
      }
    }
  }
  ring2.forEach((p, i) => {
    const ps = parents.get(p.id) || [];
    let bx, by;
    if (ps.length) {
      bx = ps.reduce((s, id) => s + nodes.get(id).x, 0) / ps.length;
      by = ps.reduce((s, id) => s + nodes.get(id).y, 0) / ps.length;
    } else {
      const ang = (i / Math.max(1, ring2.length)) * Math.PI * 2;
      bx = (R1 + 150) * Math.cos(ang); by = (R1 + 150) * Math.sin(ang);
    }
    const d = Math.hypot(bx, by) || 1;
    const j = (hash(p.id) - .5) * 1.6;
    nodes.set(p.id, { p, parents: ps, x: bx + (bx / d) * 100 + j * 40, y: by + (by / d) * 100 + j * 30 });
  });

  // simulation : attraction vers sa place, répulsion entre voisins
  const list = [...nodes.values()];
  const ITER = 260;
  for (let it = 0; it < ITER; it++) {
    const alpha = 1 - it / ITER;
    for (const n of list) {
      if (n.fixed) continue;
      if (n.p.ring === 1) {
        n.x += (n.tx - n.x) * 0.05 * alpha; n.y += (n.ty - n.y) * 0.05 * alpha;
      } else if (n.parents && n.parents.length) {
        const bx = n.parents.reduce((s, id) => s + nodes.get(id).x, 0) / n.parents.length;
        const by = n.parents.reduce((s, id) => s + nodes.get(id).y, 0) / n.parents.length;
        const d = Math.hypot(bx, by) || 1;
        const tx = bx + (bx / d) * 95, ty = by + (by / d) * 95;
        n.x += (tx - n.x) * 0.08 * alpha; n.y += (ty - n.y) * 0.08 * alpha;
      }
    }
    for (let i = 0; i < list.length; i++) {
      for (let k = i + 1; k < list.length; k++) {
        const A = list[i], B = list[k];
        let dx = B.x - A.x, dy = B.y - A.y;
        let d = Math.hypot(dx, dy);
        if (d < 0.01) { dx = hash(A.p.id + B.p.id) - .5; dy = .5; d = 0.5; }
        const min = (A.p.ring === 2 || B.p.ring === 2) ? 58 : 76;
        if (d < min) {
          const push = (min - d) / d * 0.5;
          const fa = A.fixed ? 0 : (B.fixed ? 1 : 0.5), fb = B.fixed ? 0 : (A.fixed ? 1 : 0.5);
          A.x -= dx * push * fa * 2; A.y -= dy * push * fa * 2;
          B.x += dx * push * fb * 2; B.y += dy * push * fb * 2;
        }
      }
    }
  }

  for (const c of clusters) {
    const ms = c.members.map((p) => nodes.get(p.id));
    c.cx = ms.reduce((s, n) => s + n.x, 0) / ms.length;
    c.cy = ms.reduce((s, n) => s + n.y, 0) / ms.length;
    c.r = Math.max(...ms.map((n) => Math.hypot(n.x - c.cx, n.y - c.cy))) + 48;
  }
  return { nodes, clusters, R1 };
}

/* ----- rendu ----- */
function el(tag, attrs = {}, parent) {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (parent) parent.appendChild(e);
  return e;
}
const initials = (name) => name.replace(/\(.*?\)/g, '').trim().split(/[\s-]+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('') || '?';

export function createCloud(container, { onSelect }) {
  const svg = el('svg', { role: 'img', 'aria-label': 'Nuage de relations' });
  container.appendChild(svg);
  const defs = el('defs', {}, svg);
  const blur = el('filter', { id: 'cloud-blur', x: '-50%', y: '-50%', width: '200%', height: '200%' }, defs);
  el('feGaussianBlur', { stdDeviation: 22 }, blur);
  const world = el('g', {}, svg);

  let view = { x: 0, y: 0, k: 1 };
  let bounds = null;
  let layout = null;
  const apply = () => {
    const w = container.clientWidth, h = container.clientHeight;
    world.setAttribute('transform', `translate(${w / 2 + view.x},${h / 2 + view.y}) scale(${view.k})`);
  };

  function fitTo(pts, pad = 50) {
    if (!pts.length) return;
    const w = container.clientWidth || 360, h = container.clientHeight || 500;
    const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
    const minX = Math.min(...xs) - pad, maxX = Math.max(...xs) + pad;
    const minY = Math.min(...ys) - pad, maxY = Math.max(...ys) + pad;
    const k = Math.min(1.5, Math.min(w / (maxX - minX), h / (maxY - minY)));
    view = { k, x: -((minX + maxX) / 2) * k, y: -((minY + maxY) / 2) * k };
    apply();
  }

  function render(state, { focus = null } = {}) {
    layout = computeLayout(state);
    const { nodes, clusters, R1 } = layout;
    world.replaceChildren();
    const colorOf = (p) => {
      const g = state.groups.find((x) => p.groups.includes(x.id));
      if (g) return g.color;
      if (p.ring === 2) {
        const n = nodes.get(p.id);
        const par = n && n.parents && n.parents[0] && nodes.get(n.parents[0]);
        if (par) return colorOf(par.p);
      }
      return p.ring === 0 ? 'var(--accent)' : '#8f877a';
    };
    const inFocus = (p) => {
      if (!focus) return true;
      if (p.ring === 0) return true;
      if (p.groups.includes(focus)) return true;
      const n = nodes.get(p.id);
      return !!(n.parents && n.parents.some((id) => nodes.get(id).p.groups.includes(focus)));
    };

    // orbites
    const maxR = Math.max(R1 + 160, ...[...nodes.values()].map((n) => Math.hypot(n.x, n.y) + 30));
    el('circle', { class: 'orbit', r: R1 }, world);
    el('circle', { class: 'orbit', r: maxR }, world);
    el('text', { class: 'olabel', x: 0, y: -R1 + 16, 'text-anchor': 'middle' }, world).textContent = 'Niveau 1';
    el('text', { class: 'olabel', x: 0, y: -maxR + 16, 'text-anchor': 'middle' }, world).textContent = 'Niveau 2';

    // nuages de groupes
    const cloudLayer = el('g', { filter: 'url(#cloud-blur)' }, world);
    for (const c of clusters) {
      if (!c.group) continue;
      const dim = focus && focus !== c.key;
      const g = el('g', { opacity: dim ? 0.07 : 0.3, fill: c.group.color }, cloudLayer);
      el('circle', { cx: c.cx, cy: c.cy, r: Math.max(60, c.r * 0.75) }, g);
      for (const p of c.members) { const n = nodes.get(p.id); el('circle', { cx: n.x, cy: n.y, r: 58 }, g); }
    }

    // liens
    const linkLayer = el('g', {}, world);
    for (const n of nodes.values()) {
      if (n.p.ring !== 1) continue;
      el('line', { x1: 0, y1: 0, x2: n.x, y2: n.y, stroke: 'var(--line)', 'stroke-width': 1, class: inFocus(n.p) ? '' : 'dim' }, linkLayer);
    }
    for (const l of state.links) {
      const A = nodes.get(l.from), B = nodes.get(l.to);
      if (!A || !B) continue;
      const vis = inFocus(A.p) && inFocus(B.p);
      const strong = A.p.ring === 2 || B.p.ring === 2;
      el('line', { x1: A.x, y1: A.y, x2: B.x, y2: B.y, stroke: strong ? colorOf(B.p.ring === 2 ? B.p : A.p) : 'var(--ink-3)',
        'stroke-width': strong ? 1.6 : 1.2, 'stroke-dasharray': strong ? '' : '4 4', opacity: .7, class: vis ? '' : 'dim' }, linkLayer);
      if (l.label && vis) {
        el('text', { class: 'elabel', x: (A.x + B.x) / 2, y: (A.y + B.y) / 2 - 3 }, linkLayer).textContent = l.label;
      }
    }

    // personnes
    const nodeLayer = el('g', {}, world);
    for (const n of nodes.values()) {
      const p = n.p;
      const r = p.ring === 0 ? 26 : p.ring === 1 ? 20 : 14;
      const g = el('g', { class: 'node' + (inFocus(p) ? '' : ' dim'), transform: `translate(${n.x},${n.y})`, 'data-id': p.id }, nodeLayer);
      el('circle', { r, fill: colorOf(p), opacity: p.ring === 2 ? 0.75 : 1, stroke: 'var(--paper)', 'stroke-width': 2.5 }, g);
      el('text', { class: 'initials', 'font-size': r * 0.75 }, g).textContent = initials(p.name);
      el('text', { class: 'name r' + p.ring, y: r + 14 }, g).textContent = p.name;
      if (p.alert) el('circle', { cx: r * 0.72, cy: -r * 0.72, r: 5.5, fill: 'var(--accent)', stroke: 'var(--paper)', 'stroke-width': 2 }, g);
    }

    // étiquettes de groupes (par-dessus)
    for (const c of clusters) {
      if (!c.group) continue;
      const dim = focus && focus !== c.key;
      const d = Math.hypot(c.cx, c.cy) || 1;
      const top = Math.min(...c.members.map((p) => nodes.get(p.id).y));
      const lx = c.cx - (c.cx / d) * (c.r * 0.1), ly = top - 34;
      el('text', { class: 'glabel', x: lx, y: ly, fill: c.group.color, opacity: dim ? .2 : 1 }, world).textContent = c.group.name;
    }

    const pts = [...nodes.values()].filter((n) => inFocus(n.p));
    bounds = pts;
    fitTo(pts, 70);
  }

  /* déplacement & zoom au doigt / à la souris */
  const pointers = new Map();
  let moved = 0, pinch = null;
  svg.addEventListener('pointerdown', (e) => {
    svg.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    moved = 0;
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), k: view.k };
    }
  });
  svg.addEventListener('pointermove', (e) => {
    const prev = pointers.get(e.pointerId);
    if (!prev) return;
    const cur = { x: e.clientX, y: e.clientY };
    pointers.set(e.pointerId, cur);
    if (pointers.size === 1) {
      view.x += cur.x - prev.x; view.y += cur.y - prev.y;
      moved += Math.abs(cur.x - prev.x) + Math.abs(cur.y - prev.y);
      apply();
    } else if (pointers.size === 2 && pinch) {
      const [a, b] = [...pointers.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      zoomAt(pinch.k * d / pinch.d, (a.x + b.x) / 2, (a.y + b.y) / 2);
      moved += 10;
    }
  });
  const up = (e) => {
    const wasTap = pointers.size === 1 && moved < 8;
    pointers.delete(e.pointerId);
    if (pointers.size < 2) pinch = null;
    if (wasTap && e.type === 'pointerup') {
      const target = document.elementFromPoint(e.clientX, e.clientY);
      const node = target && target.closest && target.closest('.node');
      if (node) onSelect(node.dataset.id);
    }
  };
  svg.addEventListener('pointerup', up);
  svg.addEventListener('pointercancel', up);
  svg.addEventListener('wheel', (e) => {
    e.preventDefault();
    zoomAt(view.k * Math.exp(-e.deltaY * 0.0015), e.clientX, e.clientY);
  }, { passive: false });

  function zoomAt(k, cx, cy) {
    k = Math.max(0.2, Math.min(4, k));
    const rect = container.getBoundingClientRect();
    const ox = cx - rect.left - rect.width / 2, oy = cy - rect.top - rect.height / 2;
    view.x = ox - (ox - view.x) * (k / view.k);
    view.y = oy - (oy - view.y) * (k / view.k);
    view.k = k;
    apply();
  }

  window.addEventListener('resize', apply);

  return {
    render,
    zoom: (f) => { const r = container.getBoundingClientRect(); zoomAt(view.k * f, r.left + r.width / 2, r.top + r.height / 2); },
    fit: () => bounds && fitTo(bounds, 60),
  };
}
