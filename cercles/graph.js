/* Le nuage : toi au centre, tes groupes (travail, lycée…) en nuages autour,
   les personnages secondaires (niveau 2) un peu plus loin, accrochés à la personne qui les relie à toi. */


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
  // un cercle surtout familial devient un petit système solaire : une orbite par degré de parenté avec toi
  for (const c of clusters) {
    const kinM = c.members.filter((p) => Number.isFinite(p.kinDeg));
    if (kinM.length < 2 || kinM.length < c.members.length * .5) continue;
    const byDeg = new Map();
    for (const p of c.members) { const d = Number.isFinite(p.kinDeg) ? Math.min(Math.max(p.kinDeg, 1), 3) : 4; if (!byDeg.has(d)) byDeg.set(d, []); byDeg.get(d).push(p); }
    c.orbits = [];
    let r = 0;
    for (const d of [...byDeg.keys()].sort((x, y) => x - y)) {
      const l = byDeg.get(d);
      r = Math.max(r ? r + 74 : 66, (l.length * 88) / (2 * Math.PI));
      c.orbits.push({ d, r, people: l });
    }
    c.size = r + 44;
  }
  const sizeOf = (c) => c.size || radiusOf(c.members.length);
  const R1 = Math.max(230, clusters.reduce((s, c) => s + 2 * sizeOf(c) + 50, 0) / (2 * Math.PI));
  const totalW = clusters.reduce((s, c) => s + sizeOf(c), 0) || 1;
  let a = -Math.PI / 2;
  for (const c of clusters) {
    const span = (2 * Math.PI * sizeOf(c)) / totalW;
    c.angle = a + span / 2; c.span = span; a += span;
    c.ax = R1 * Math.cos(c.angle); c.ay = R1 * Math.sin(c.angle);
  }
  const anchor = new Map(clusters.map((c) => [c.key, c]));

  const nodes = new Map();
  center.forEach((p, i) => nodes.set(p.id, { p, x: (i - (center.length - 1) / 2) * 124, y: 0, fixed: true }));

  for (const p of ring1) {
    const cs = p.groups.map((id) => anchor.get(id)).filter(Boolean);
    const list = cs.length ? cs : [anchor.get('_none')];
    const tx = list.reduce((s, c) => s + c.ax, 0) / list.length;
    const ty = list.reduce((s, c) => s + c.ay, 0) / list.length;
    const j = hash(p.id) * Math.PI * 2;
    nodes.set(p.id, { p, tx, ty, x: tx + Math.cos(j) * 30, y: ty + Math.sin(j) * 30 });
  }

  // une famille (couple, parents et enfants, fratrie) d'un même cercle se tient ensemble : même point d'ancrage
  const famUp = new Map();
  const ffind = (x) => { while (famUp.has(x)) x = famUp.get(x); return x; };
  for (const l of state.links) {
    const A = nodes.get(l.from), B = nodes.get(l.to);
    if (!l.fam || !A || !B || A.fixed || B.fixed) continue;
    const share = A.p.groups.some((g) => B.p.groups.includes(g)) || (!A.p.groups.length && !B.p.groups.length);
    const ra = ffind(l.from), rb = ffind(l.to);
    if (share && ra !== rb) famUp.set(ra, rb);
  }
  // dans chaque cercle, les membres se rangent en couronne, chaque famille d'un seul tenant
  const offs = new Map();   // id -> décalages proposés par chacun de ses cercles
  for (const c of clusters) {
    // système solaire : l'orbite intérieure (parents, frères et sœurs, enfants) commence face à toi, côté centre ;
    // chacun des orbites suivantes se place près des proches auxquels il est lié (une tante près de sa sœur…)
    if (c.orbits) {
      const inC = new Set(c.members.map((p) => p.id));
      const nb = new Map();
      for (const l of state.links) {
        if (!l.fam || !inC.has(l.from) || !inC.has(l.to)) continue;
        if (!nb.has(l.from)) nb.set(l.from, []); if (!nb.has(l.to)) nb.set(l.to, []);
        nb.get(l.from).push(l.to); nb.get(l.to).push(l.from);
      }
      const angleOf = new Map();
      const face = c.angle + Math.PI;   // direction du centre du nuage
      c.orbits.forEach((o, oi) => {
        const gap = Math.min(2 * Math.PI / Math.max(1, o.people.length), 90 / o.r);
        let want;
        if (oi === 0) {
          const l = o.people.slice().sort((x, y) => x.kinGen - y.kinGen || String(x.house).localeCompare(String(y.house)) || x.name.localeCompare(y.name, 'fr'));
          want = l.map((p, i) => [p, face + (i - (l.length - 1) / 2) * gap]);
        } else {
          want = o.people.map((p) => {
            const rel = (nb.get(p.id) || []).filter((id) => angleOf.has(id));
            if (!rel.length) return [p, face + Math.PI + (hash(p.id) - .5) * 2];
            const sx = rel.reduce((s, id) => s + Math.cos(angleOf.get(id)), 0), sy = rel.reduce((s, id) => s + Math.sin(angleOf.get(id)), 0);
            return [p, Math.atan2(sy, sx) + (hash(p.id) - .5) * .2];
          });
        }
        // on écarte doucement ceux qui se marchent dessus sur l'orbite
        want.sort((x, y) => x[1] - y[1]);
        for (let it = 0; it < 60; it++) {
          for (let i = 0; i < want.length && want.length > 1; i++) {
            const A = want[i], B = want[(i + 1) % want.length];
            let d = B[1] - A[1]; if (i === want.length - 1) d += 2 * Math.PI;
            if (d < gap) { const push = (gap - d) / 2; A[1] -= push; B[1] += push; }
          }
        }
        for (const [p, th] of want) {
          angleOf.set(p.id, th);
          const rr = o.r + (hash(p.id + 'r') - .5) * 16;
          if (!offs.has(p.id)) offs.set(p.id, []);
          offs.get(p.id).push([c.ax + Math.cos(th) * rr, c.ay + Math.sin(th) * rr]);
          nodes.get(p.id).rowed = true;
        }
      });
      continue;
    }
    const units = new Map();
    for (const p of c.members) { const r = ffind(p.id); if (!units.has(r)) units.set(r, []); units.get(r).push(p); }
    const order = [...units.values()].sort((a, b) => b.length - a.length || hash(a[0].id) - hash(b[0].id)).flat();
    const n = order.length, rad = n < 2 ? 0 : Math.max(48, (n * 80) / (2 * Math.PI));
    order.forEach((p, i) => {
      const ang = c.angle + Math.PI + (i + .5) * (2 * Math.PI / n);
      if (!offs.has(p.id)) offs.set(p.id, []);
      offs.get(p.id).push([c.ax + Math.cos(ang) * rad, c.ay + Math.sin(ang) * rad]);
    });
  }
  for (const p of ring1) {
    const o = offs.get(p.id), n = nodes.get(p.id);
    if (!o) continue;
    n.tx = o.reduce((s, v) => s + v[0], 0) / o.length; n.ty = o.reduce((s, v) => s + v[1], 0) / o.length;
    n.x = n.tx; n.y = n.ty;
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
  // un proche d'un proche (la fille de la femme de Bruno) se place près de ce proche
  const near2 = new Map();
  for (const l of state.links) {
    const A = byId.get(l.from), B = byId.get(l.to);
    if (A && B && A.ring === 2 && B.ring === 2) {
      if (!near2.has(A.id)) near2.set(A.id, []); near2.get(A.id).push(B.id);
      if (!near2.has(B.id)) near2.set(B.id, []); near2.get(B.id).push(A.id);
    }
  }
  const placed = new Set(ring2.filter((p) => parents.has(p.id)).map((p) => p.id));
  const depth = new Map([...placed].map((id) => [id, 0]));
  for (let it = 0; it < 4; it++) {
    for (const p of ring2) {
      if (placed.has(p.id)) continue;
      const via = (near2.get(p.id) || []).filter((id) => placed.has(id));
      if (via.length) { parents.set(p.id, via); placed.add(p.id); depth.set(p.id, it + 1); }
    }
  }
  ring2.sort((a, b) => (depth.has(a.id) ? depth.get(a.id) : 9) - (depth.has(b.id) ? depth.get(b.id) : 9));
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
        const k = n.rowed ? 0.09 : 0.05;   // une famille garde son orbite
        n.x += (n.tx - n.x) * k * alpha; n.y += (n.ty - n.y) * k * alpha;
      } else if (n.parents && n.parents.length) {
        const bx = n.parents.reduce((s, id) => s + nodes.get(id).x, 0) / n.parents.length;
        const by = n.parents.reduce((s, id) => s + nodes.get(id).y, 0) / n.parents.length;
        const d = Math.hypot(bx, by) || 1;
        const tx = bx + (bx / d) * 95, ty = by + (by / d) * 95;
        n.x += (tx - n.x) * 0.08 * alpha; n.y += (ty - n.y) * 0.08 * alpha;
      }
    }
    for (const l of state.links) {
      const A = nodes.get(l.from), B = nodes.get(l.to);
      if (!A || !B || A.p.ring !== 1 || B.p.ring !== 1 || (A.rowed && B.rowed)) continue;
      const dx = B.x - A.x, dy = B.y - A.y, d = Math.hypot(dx, dy) || 1, k = l.fam ? (d - 78) / d * 0.07 * alpha : (d - 90) / d * 0.03 * alpha;
      A.x += dx * k; A.y += dy * k; B.x -= dx * k; B.y -= dy * k;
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


/* ----- rendu 3D (canvas) -----
   Le nuage est un disque légèrement incliné, vu en perspective : chaque groupe flotte à sa propre
   profondeur, les niveaux 2 un peu plus loin, et un champ d'étoiles très lointain donne la parallaxe.
   La caméra suit le doigt, le gyroscope (ou la souris) et glisse d'une personne à l'autre. */

const initials = (name) => name.replace(/\(.*?\)/g, '').trim().split(/[\s-]+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('') || '?';
const lerp = (a, b, t) => a + (b - a) * t;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const FOCAL = 900;
const BASE_TILT = 0.42;

function hexToRgb(c) {
  const m = /^#?([0-9a-f]{6})$/i.exec(c || '');
  if (!m) return [140, 140, 160];
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
const rgba = (rgb, a) => `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${a})`;
const mix = (rgb, to, t) => rgb.map((v, i) => Math.round(v + (to[i] - v) * t));

export function createCloud(container, { onSelect, onClear }) {
  const canvas = document.createElement('canvas');
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', 'Nuage de relations');
  container.appendChild(canvas);
  const ctx = canvas.getContext('2d');
  let W = 0, H = 0, dpr = 1;

  let theme = {};
  function readTheme() {
    const cs = getComputedStyle(document.documentElement);
    const v = (n) => cs.getPropertyValue(n).trim();
    theme = { dark: v('--is-dark') === '1', bg: v('--bg'), bg2: v('--bg-2'), ink: v('--ink'), ink2: v('--ink-2'), ink3: v('--ink-3'), line: v('--line'), accent: v('--accent'), accent2: v('--accent-2') };
    theme.inkRgb = hexToRgb(theme.ink); theme.bgRgb = hexToRgb(theme.bg);
  }
  readTheme();

  function resize() {
    dpr = Math.min(2, window.devicePixelRatio || 1);
    W = container.clientWidth; H = container.clientHeight;
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    canvas.style.width = W + 'px'; canvas.style.height = H + 'px';
    // sur un téléphone en portrait, on étire le nuage en hauteur pour occuper l'écran
    const a = H > W * 1.2 ? { x: .92, y: 1.38 } : { x: 1, y: 1 };
    if (last && (a.x !== aspect.x || !last.done)) { aspect = a; last.done = true; setData(last.state, last.opts); }
    aspect = a;
    wake();
  }
  new ResizeObserver(resize).observe(container);

  /* --- scène --- */
  let nodes = new Map();      // id -> nœud animé
  let edges = [];
  let clusters = [];
  let R1 = 230, RMAX = 400;
  let selected = null, neighbors = new Set(), focusGroup = null;
  const stars = Array.from({ length: 140 }, (_, i) => {
    const a = Math.random() * Math.PI * 2, d = 200 + Math.random() * 1400;
    return { x: Math.cos(a) * d, y: Math.sin(a) * d, z: 500 + Math.random() * 2200, r: .5 + Math.random() * 1.3, tw: Math.random() * 6 };
  });

  /* --- caméra --- */
  const cam = { x: 0, y: 0, k: 0.8, rx: BASE_TILT, ry: 0, oy: 0 };
  let aspect = { x: 1, y: 1 }, last = null;
  const goal = { x: 0, y: 0, k: 0.8 };
  const par = { x: 0, y: 0, tx: 0, ty: 0 };     // parallaxe (souris / gyroscope)
  let vel = { x: 0, y: 0 };                     // inertie après un glissé
  let dragging = false, lastInput = 0;

  function project(x, y, z) {
    const X = x - cam.x, Y = y - cam.y;
    const cy = Math.cos(cam.ry), sy = Math.sin(cam.ry), cx = Math.cos(cam.rx), sx = Math.sin(cam.rx);
    const x1 = X * cy + z * sy, z1 = -X * sy + z * cy;
    const y2 = Y * cx + z1 * sx, z2 = z1 * cx - Y * sx;
    const f = FOCAL / Math.max(80, FOCAL + z2 * cam.k);
    return { sx: W / 2 + x1 * f * cam.k, sy: H / 2 + y2 * f * cam.k + H * 0.04 + cam.oy, f, z: z2 };
  }

  function setData(state, opts = {}) {
    const { focus = null, colorOf } = opts;
    last = { state, opts, done: !!W };
    const L = computeLayout(state);
    for (const n of L.nodes.values()) { n.x *= aspect.x; n.y *= aspect.y; }
    R1 = L.R1;
    clusters = L.clusters;
    const zOf = new Map();
    clusters.forEach((c) => { c.z = (hash(c.key + 'z') - .5) * 220; });
    const old = nodes;
    nodes = new Map();
    for (const [id, n] of L.nodes) {
      let z = 0;
      if (n.p.ring === 1) {
        const cs = clusters.filter((c) => c.members.includes(n.p));
        z = cs.length ? cs.reduce((s, c) => s + c.z, 0) / cs.length : 0;
        z += (hash(id + 'j') - .5) * (n.rowed ? 30 : 50);
      }
      zOf.set(id, z);
      const prev = old.get(id);
      nodes.set(id, {
        id, p: n.p, ring: n.p.ring, parents: n.parents || [], rowed: !!n.rowed,
        tx: n.x, ty: n.y, tz: z,
        x: prev ? prev.x : n.x * 0.05, y: prev ? prev.y : n.y * 0.05, z: prev ? prev.z : 0,
        a: prev ? prev.a : 0, delay: prev ? 0 : (n.p.ring * 120 + hash(id) * 260),
        r: n.p.ring === 0 ? 26 : n.p.ring === 1 ? 19 : 13,
        rgb: hexToRgb(colorOf(n.p)), alert: n.p.alert,
      });
    }
    for (const n of nodes.values()) {
      if (n.ring === 2) {
        const pz = n.parents.length ? n.parents.reduce((s, id) => s + zOf.get(id), 0) / n.parents.length : 0;
        n.tz = pz + 70 + hash(n.id + 'z') * 40;
      }
    }
    RMAX = Math.max(R1 + 150, ...[...nodes.values()].map((n) => Math.hypot(n.tx / aspect.x, n.ty / aspect.y) + 40));

    // liens : toi → niveau 1, les liens notés, et entre collègues d'un même groupe (2 plus proches)
    edges = [];
    const center = [...nodes.values()].filter((n) => n.ring === 0);
    for (const n of nodes.values()) {
      if (n.ring === 1) center.forEach((c) => edges.push({ a: c.id, b: n.id, kind: 'me' }));
    }
    const seen = new Set();
    for (const c of clusters) {
      const ms = c.members.map((p) => nodes.get(p.id));
      for (const m of ms) {
        const near = ms.filter((o) => o !== m).sort((A, B) => Math.hypot(A.tx - m.tx, A.ty - m.ty) - Math.hypot(B.tx - m.tx, B.ty - m.ty)).slice(0, 2);
        for (const o of near) {
          if (m.rowed && o.rowed) continue;
          const k = [m.id, o.id].sort().join('|');
          if (!seen.has(k)) { seen.add(k); edges.push({ a: m.id, b: o.id, kind: 'group', rgb: c.group ? hexToRgb(c.group.color) : null }); }
        }
      }
    }
    for (const l of state.links) {
      if (nodes.has(l.from) && nodes.has(l.to)) edges.push({ a: l.from, b: l.to, kind: 'link', label: l.label, inferred: !!l.inferred, lf: l.lf, lt: l.lt, icon: l.inferred ? null : l.icon });
    }

    focusGroup = focus;
    if (selected && !nodes.has(selected)) selected = null;
    computeNeighbors();
    if (!selected) frame();
    wake();
  }

  function computeNeighbors() {
    neighbors = new Set();
    if (!selected) return;
    neighbors.add(selected);
    for (const e of edges) {
      if (e.kind === 'me' && nodes.get(selected)?.ring !== 0) continue;   // depuis le centre, on voit tout le niveau 1
      if (e.a === selected) neighbors.add(e.b);
      if (e.b === selected) neighbors.add(e.a);
    }
  }

  const visible = (n) => {
    if (selected) return neighbors.has(n.id) || n.ring === 0;
    if (!focusGroup) return true;
    if (n.ring === 0 || n.p.groups.includes(focusGroup)) return true;
    return n.parents.some((id) => nodes.get(id)?.p.groups.includes(focusGroup));
  };

  function fitPoints(pts, pad, hFrac = .78) {
    if (!pts.length || !W) return;
    const xs = pts.map((n) => n.tx), ys = pts.map((n) => n.ty);
    const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
    const k = Math.min(1.7, (W - 2 * pad) / Math.max(120, maxX - minX), (H * hFrac - 2 * pad) / Math.max(120, (maxY - minY) * Math.cos(BASE_TILT)));
    goal.k = clamp(k, 0.25, 1.7);
    goal.x = (minX + maxX) / 2; goal.y = (minY + maxY) / 2;
    wake();
  }
  function frame() {
    if (selected) {
      const ns = [...neighbors].map((id) => nodes.get(id)).filter(Boolean);
      fitPoints(ns, 40, .4);
      goal.k = Math.min(goal.k, 1.25);
      cam.oyGoal = -H * .2;
    } else if (focusGroup) {
      cam.oyGoal = 0;
      fitPoints([...nodes.values()].filter((n) => visible(n) && n.ring > 0), 50, .7);
      goal.k = Math.min(goal.k, 1.1);
    } else {
      cam.oyGoal = 0;
      fitPoints([...nodes.values()], 34);
    }
  }

  /* --- dessin --- */
  let t0 = performance.now(), running = false;
  function wake() { if (!running) { running = true; requestAnimationFrame(tick); } }

  function tick(now) {
    if (!container.getClientRects().length || document.hidden) { running = false; return; }   // vue cachée : on dort
    const t = now - t0;
    // caméra
    if (!dragging) {
      goal.x += vel.x; goal.y += vel.y;
      vel.x *= 0.92; vel.y *= 0.92;
    }
    cam.x = lerp(cam.x, goal.x, dragging ? 1 : .1);
    cam.y = lerp(cam.y, goal.y, dragging ? 1 : .1);
    cam.k = lerp(cam.k, goal.k, .12);
    cam.oy = lerp(cam.oy, cam.oyGoal || 0, .1);
    const idle = now - lastInput > 2500;
    const ambX = idle ? Math.sin(t / 5200) * .35 : 0, ambY = idle ? Math.cos(t / 6100) * .25 : 0;
    par.x = lerp(par.x, par.tx + ambX + clamp(vel.x * .02, -.4, .4), .05);
    par.y = lerp(par.y, par.ty + ambY + clamp(vel.y * .02, -.3, .3), .05);
    cam.ry = par.x * 0.22;
    cam.rx = BASE_TILT + par.y * 0.14;

    // nœuds (apparition progressive au premier affichage)
    for (const n of nodes.values()) {
      const go = t > n.delay;
      if (go) {
        n.x = lerp(n.x, n.tx, .09); n.y = lerp(n.y, n.ty, .09); n.z = lerp(n.z, n.tz, .09);
        n.a = lerp(n.a, visible(n) ? 1 : .12, .1);
      }
    }
    draw(t);
    requestAnimationFrame(tick);
  }

  function ring(rad, z, alpha) {
    ctx.beginPath();
    for (let i = 0; i <= 96; i++) {
      const a = (i / 96) * Math.PI * 2;
      const P = project(Math.cos(a) * rad * aspect.x, Math.sin(a) * rad * aspect.y, z);
      i ? ctx.lineTo(P.sx, P.sy) : ctx.moveTo(P.sx, P.sy);
    }
    ctx.strokeStyle = rgba(theme.inkRgb, alpha);
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 7]);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  function label(text, x, y, { size = 12, weight = 500, color, halo = true, alpha = 1, spacing = 0 } = {}) {
    ctx.font = `${weight} ${size}px ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    if ('letterSpacing' in ctx) ctx.letterSpacing = spacing + 'px';
    ctx.globalAlpha = alpha;
    if (halo) { ctx.lineWidth = 4; ctx.lineJoin = 'round'; ctx.strokeStyle = rgba(theme.bgRgb, .85); ctx.strokeText(text, x, y); }
    ctx.fillStyle = color || theme.ink;
    ctx.fillText(text, x, y);
    ctx.globalAlpha = 1;
    if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
  }

  function draw(t) {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    // fond
    const g = ctx.createRadialGradient(W / 2, H * .45, 0, W / 2, H * .45, Math.max(W, H) * .8);
    g.addColorStop(0, theme.bg2); g.addColorStop(1, theme.bg);
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);

    // étoiles lointaines : elles bougent beaucoup moins que les gens → parallaxe
    for (const s of stars) {
      const P = project(s.x + cam.x * .7, s.y + cam.y * .7, s.z);
      if (P.sx < -5 || P.sx > W + 5 || P.sy < -5 || P.sy > H + 5) continue;
      const tw = .55 + .45 * Math.sin(t / 900 + s.tw);
      ctx.fillStyle = rgba(theme.inkRgb, (theme.dark ? .55 : .22) * tw);
      ctx.beginPath(); ctx.arc(P.sx, P.sy, s.r * (theme.dark ? 1 : 1.3), 0, 7); ctx.fill();
    }

    // orbites
    ring(R1, 0, theme.dark ? .14 : .12);
    ring(RMAX, 60, theme.dark ? .09 : .08);
    const o1 = project(0, -R1 * aspect.y, 0), o2 = project(0, -RMAX * aspect.y, 60);
    label('NIVEAU 1', o1.sx, o1.sy, { size: 9, weight: 600, color: theme.ink3, spacing: 1.5, alpha: .8 });
    label('NIVEAU 2', o2.sx, o2.sy, { size: 9, weight: 600, color: theme.ink3, spacing: 1.5, alpha: .8 });

    // projections
    const P = new Map();
    for (const n of nodes.values()) P.set(n.id, project(n.x, n.y, n.z));

    // nébuleuses des groupes
    ctx.globalCompositeOperation = theme.dark ? 'lighter' : 'source-over';
    for (const c of clusters) {
      if (!c.group) continue;
      const rgb = hexToRgb(c.group.color);
      const dim = (focusGroup && focusGroup !== c.key) || (selected && !c.members.some((p) => neighbors.has(p.id)));
      const base = (theme.dark ? .26 : .2) * (dim ? .25 : 1);
      for (const p of c.members) {
        const n = nodes.get(p.id), Q = P.get(p.id);
        const R = 95 * Q.f * cam.k;
        const rg = ctx.createRadialGradient(Q.sx, Q.sy, 0, Q.sx, Q.sy, R);
        rg.addColorStop(0, rgba(rgb, base * n.a + .02)); rg.addColorStop(1, rgba(rgb, 0));
        ctx.fillStyle = rg;
        ctx.beginPath(); ctx.arc(Q.sx, Q.sy, R, 0, 7); ctx.fill();
      }
    }
    ctx.globalCompositeOperation = 'source-over';

    // orbites des systèmes familiaux
    for (const c of clusters) {
      if (!c.orbits || !c.group) continue;
      const dim = (focusGroup && focusGroup !== c.key) || selected;
      const rgb = hexToRgb(c.group.color);
      ctx.strokeStyle = rgba(rgb, (theme.dark ? .45 : .42) * (dim ? .35 : 1));
      ctx.lineWidth = 1; ctx.setLineDash([2, 6]);
      for (const o of c.orbits) {
        ctx.beginPath();
        for (let i = 0; i <= 72; i++) {
          const th = (i / 72) * Math.PI * 2;
          const Q = project((c.ax + Math.cos(th) * o.r) * aspect.x, (c.ay + Math.sin(th) * o.r) * aspect.y, c.z || 0);
          if (i) ctx.lineTo(Q.sx, Q.sy); else ctx.moveTo(Q.sx, Q.sy);
        }
        ctx.stroke();
      }
      ctx.setLineDash([]);
    }

    // liens (les étiquettes « femme », « fils »… sont posées après les personnes, pour rester lisibles)
    const pills = [];
    for (const e of edges) {
      const A = nodes.get(e.a), B = nodes.get(e.b), PA = P.get(e.a), PB = P.get(e.b);
      const hot = selected && (e.a === selected || e.b === selected) && e.kind !== 'me';
      if (e.inferred && !hot) continue;   // les liens déduits n'apparaissent qu'autour de la personne choisie
      let alpha = Math.min(A.a, B.a);
      let rgb = theme.inkRgb, w = 1;
      if (e.kind === 'me') { alpha *= theme.dark ? .1 : .12; }
      else if (e.kind === 'group') { rgb = e.rgb || rgb; alpha *= theme.dark ? .35 : .4; }
      else { rgb = B.ring === 2 ? B.rgb : A.ring === 2 ? A.rgb : mix(A.rgb, B.rgb, .5); alpha *= e.inferred ? .45 : .85; w = e.inferred ? 1.4 : 2.2; }
      if (hot) { alpha = e.inferred ? .7 : .95; w = e.inferred ? 1.6 : 2.2; rgb = A.id === selected ? B.rgb : A.rgb; }
      if (e.inferred) ctx.setLineDash([5, 6]);
      ctx.strokeStyle = rgba(rgb, alpha);
      ctx.lineWidth = w * Math.min(PA.f, PB.f) * Math.max(.7, cam.k);
      ctx.beginPath(); ctx.moveTo(PA.sx, PA.sy); ctx.lineTo(PB.sx, PB.sy); ctx.stroke();
      ctx.setLineDash([]);
      if (hot) {
        // petite lumière qui voyage le long du lien
        const u = ((t / 1400) + hash(e.a + e.b)) % 1;
        const from = e.a === selected ? PA : PB, to = e.a === selected ? PB : PA;
        ctx.fillStyle = rgba(rgb, .9);
        ctx.beginPath(); ctx.arc(lerp(from.sx, to.sx, u), lerp(from.sy, to.sy, u), 2.6, 0, 7); ctx.fill();
      }
      // un couple : des alliances (ou un cœur), dans les deux sens ; les autres liens se lisent depuis la personne choisie
      const px = (PA.sx + PB.sx) / 2, py = (PA.sy + PB.sy) / 2, pa = hot ? 1 : Math.min(A.a, B.a);
      if (e.icon) pills.push({ icon: e.icon, x: px, y: py, rgb, alpha: pa });
      else if (hot && e.kind === 'link') pills.push({ text: e.a === selected ? (e.lf || e.label) : (e.lt || e.label), x: px, y: py, rgb, alpha: 1 });
    }

    // personnes, des plus lointaines aux plus proches
    const order = [...nodes.values()].sort((a, b) => P.get(b.id).z - P.get(a.id).z);
    for (const n of order) {
      const Q = P.get(n.id);
      const r = Math.max(n.ring === 0 ? 15 : n.ring === 1 ? 11 : 7, n.r * Q.f * cam.k);
      if (Q.sx < -60 || Q.sx > W + 60 || Q.sy < -60 || Q.sy > H + 60) continue;
      const depthFade = clamp(1.25 - Q.z / 500, .55, 1);
      const a = n.a * depthFade;
      const isSel = n.id === selected;

      ctx.globalAlpha = a;
      // halo
      if (n.ring === 0 || isSel) {
        const pulse = isSel ? 1 + .12 * Math.sin(t / 380) : 1;
        const hg = ctx.createRadialGradient(Q.sx, Q.sy, r * .8, Q.sx, Q.sy, r * 2.4 * pulse);
        hg.addColorStop(0, rgba(n.rgb, .45)); hg.addColorStop(1, rgba(n.rgb, 0));
        ctx.fillStyle = hg; ctx.beginPath(); ctx.arc(Q.sx, Q.sy, r * 2.4 * pulse, 0, 7); ctx.fill();
      }
      // ombre portée douce
      ctx.fillStyle = `rgba(0,0,0,${theme.dark ? .35 : .12})`;
      ctx.beginPath(); ctx.ellipse(Q.sx, Q.sy + r * .9, r * .85, r * .28, 0, 0, 7); ctx.fill();
      // sphère
      const sg = ctx.createRadialGradient(Q.sx - r * .35, Q.sy - r * .4, r * .1, Q.sx, Q.sy, r);
      sg.addColorStop(0, rgba(mix(n.rgb, [255, 255, 255], .45), 1));
      sg.addColorStop(1, rgba(mix(n.rgb, [0, 0, 0], .12), 1));
      ctx.fillStyle = sg;
      ctx.beginPath(); ctx.arc(Q.sx, Q.sy, r, 0, 7); ctx.fill();
      ctx.lineWidth = Math.max(1.2, r * .12);
      ctx.strokeStyle = isSel ? theme.ink : rgba(theme.dark ? [255, 255, 255] : [255, 255, 255], theme.dark ? .35 : .9);
      ctx.stroke();
      ctx.globalAlpha = 1;
      if (r > 7) label(initials(n.p.name), Q.sx, Q.sy + .5, { size: Math.round(r * .72), weight: 700, color: '#fff', halo: false, alpha: a });
      if (n.alert) {
        ctx.globalAlpha = a;
        ctx.fillStyle = theme.accent2; ctx.strokeStyle = theme.bg; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(Q.sx + r * .72, Q.sy - r * .72, Math.max(3.5, r * .26), 0, 7); ctx.fill(); ctx.stroke();
        ctx.globalAlpha = 1;
      }
      // prénom : toujours pour les proches, au zoom pour le niveau 2
      const showName = n.ring < 2 || cam.k > .75 || neighbors.has(n.id);
      if (showName && a > .2) {
        label(n.p.name, Q.sx, Q.sy + r + 10, { size: n.ring === 0 ? 13 : n.ring === 1 ? 12 : 10.5, weight: n.ring === 0 || isSel ? 700 : 500, color: n.ring === 2 ? theme.ink2 : theme.ink, alpha: a });
      }
    }

    for (const pl of pills) {
      if (pl.alpha < .3) continue;
      ctx.font = '700 10.5px ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
      const w = pl.icon ? 24 : ctx.measureText(pl.text).width + 12, h = 17;
      ctx.globalAlpha = pl.alpha;
      ctx.fillStyle = theme.dark ? 'rgba(20,26,48,.92)' : 'rgba(255,255,255,.95)';
      ctx.strokeStyle = rgba(pl.rgb, .9); ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.roundRect ? ctx.roundRect(pl.x - w / 2, pl.y - h / 2, w, h, 8.5) : ctx.rect(pl.x - w / 2, pl.y - h / 2, w, h);
      ctx.fill(); ctx.stroke();
      ctx.globalAlpha = 1;
      const ink = rgba(mix(pl.rgb, theme.inkRgb, theme.dark ? .1 : .35), 1);
      if (pl.icon === 'rings') {
        ctx.globalAlpha = pl.alpha; ctx.strokeStyle = ink; ctx.lineWidth = 1.5;
        for (const dx of [-2.6, 2.6]) { ctx.beginPath(); ctx.arc(pl.x + dx, pl.y + .5, 3.8, 0, 7); ctx.stroke(); }
        ctx.globalAlpha = 1;
      } else if (pl.icon === 'heart') label('♥', pl.x, pl.y + 1, { size: 11, weight: 700, color: ink, halo: false, alpha: pl.alpha });
      else label(pl.text, pl.x, pl.y + .5, { size: 10.5, weight: 700, color: ink, halo: false, alpha: pl.alpha });
    }

    // noms des groupes, au-dessus de leur nuage
    for (const c of clusters) {
      if (!c.group) continue;
      const ms = c.members.map((p) => nodes.get(p.id));
      const top = ms.reduce((m, n) => (n.y < m.y ? n : m), ms[0]);
      const cx = ms.reduce((s, n) => s + n.x, 0) / ms.length;
      const z = ms.reduce((s, n) => s + n.z, 0) / ms.length;
      const Q = project(cx, top.y - 46, z);
      const dim = (focusGroup && focusGroup !== c.key) || (selected && !c.members.some((p) => neighbors.has(p.id)));
      label(c.group.name.toUpperCase(), Q.sx, Q.sy, { size: 11, weight: 800, color: c.group.color, spacing: 1.6, alpha: dim ? .25 : 1 });
    }
  }

  /* --- gestes --- */
  const pointers = new Map();
  let moved = 0, pinch = null, lastMove = null;
  let askedMotion = false;
  canvas.style.touchAction = 'none';
  canvas.addEventListener('pointerdown', (e) => {
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    moved = 0; dragging = true; vel = { x: 0, y: 0 }; lastInput = performance.now();
    lastMove = { x: e.clientX, y: e.clientY, t: performance.now() };
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), k: goal.k };
    }
    askMotion();
    wake();
  });
  canvas.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'mouse' && !pointers.size) {
      const rect = canvas.getBoundingClientRect();
      par.tx = ((e.clientX - rect.left) / rect.width - .5) * 1.6;
      par.ty = ((e.clientY - rect.top) / rect.height - .5) * 1.2;
      lastInput = performance.now();
      return;
    }
    const prev = pointers.get(e.pointerId);
    if (!prev) return;
    const cur = { x: e.clientX, y: e.clientY };
    pointers.set(e.pointerId, cur);
    lastInput = performance.now();
    if (pointers.size === 1) {
      const dx = (cur.x - prev.x) / cam.k, dy = (cur.y - prev.y) / cam.k / Math.cos(cam.rx);
      goal.x -= dx; goal.y -= dy; cam.x = goal.x; cam.y = goal.y;
      moved += Math.abs(cur.x - prev.x) + Math.abs(cur.y - prev.y);
      const now = performance.now(), dt = Math.max(8, now - lastMove.t);
      vel = { x: -(cur.x - lastMove.x) / cam.k * 16 / dt, y: -(cur.y - lastMove.y) / cam.k * 16 / dt };
      lastMove = { x: cur.x, y: cur.y, t: now };
    } else if (pointers.size === 2 && pinch && !touchPinch) {
      const [a, b] = [...pointers.values()];
      zoomAt(pinch.k * Math.hypot(a.x - b.x, a.y - b.y) / pinch.d, (a.x + b.x) / 2, (a.y + b.y) / 2);
      moved += 10;
    }
  });
  const up = (e) => {
    const wasTap = pointers.size === 1 && moved < 8;
    pointers.delete(e.pointerId);
    if (pointers.size < 2) pinch = null;
    if (!pointers.size) { dragging = false; if (performance.now() - lastMove.t > 80) vel = { x: 0, y: 0 }; }
    if (wasTap && e.type === 'pointerup') {
      vel = { x: 0, y: 0 };
      const hit = hitTest(e.clientX, e.clientY);
      if (hit) onSelect(hit); else if (selected) onClear();
    }
  };
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', up);
  canvas.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') { par.tx = 0; par.ty = 0; } });
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    zoomAt(goal.k * Math.exp(-e.deltaY * .0015), e.clientX, e.clientY);
  }, { passive: false });

  // zoom en gardant fixe le point sous les doigts (ou sous la souris)
  function zoomAt(k, cx, cy) {
    k = clamp(k, .25, 3);
    const rect = canvas.getBoundingClientRect();
    const ox = cx - rect.left - W / 2, oy = (cy - rect.top - H / 2 - H * .04 - cam.oy) / Math.cos(cam.rx);
    goal.x += ox / goal.k - ox / k; goal.y += oy / goal.k - oy / k;
    goal.k = k;
    lastInput = performance.now(); wake();
  }

  /* Pincer avec deux doigts : sur téléphone, les événements « touch » sont les plus sûrs, et on empêche
     l'application autour (ou le navigateur) de zoomer toute la page à la place du nuage. */
  let touchPinch = null;
  const tDist = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
  const tMid = (t) => [(t[0].clientX + t[1].clientX) / 2, (t[0].clientY + t[1].clientY) / 2];
  canvas.addEventListener('touchstart', (e) => {
    if (e.touches.length < 2) return;
    e.preventDefault();
    touchPinch = { d: tDist(e.touches) || 1, k: goal.k, mid: tMid(e.touches) };
    pointers.clear(); pinch = null; dragging = false; moved = 99; vel = { x: 0, y: 0 };
    wake();
  }, { passive: false });
  canvas.addEventListener('touchmove', (e) => {
    e.preventDefault();
    if (!touchPinch || e.touches.length < 2) return;
    const [mx, my] = tMid(e.touches);
    // déplacer à deux doigts fait aussi glisser la vue
    goal.x -= (mx - touchPinch.mid[0]) / goal.k; goal.y -= (my - touchPinch.mid[1]) / goal.k / Math.cos(cam.rx);
    touchPinch.mid = [mx, my];
    zoomAt(touchPinch.k * tDist(e.touches) / touchPinch.d, mx, my);
  }, { passive: false });
  const touchEnd = (e) => { if (e.touches.length < 2) touchPinch = null; };
  canvas.addEventListener('touchend', touchEnd);
  canvas.addEventListener('touchcancel', touchEnd);
  // Safari : bloque le zoom de page natif (le zoom du nuage est fait ci-dessus)
  ['gesturestart', 'gesturechange', 'gestureend'].forEach((t) => canvas.addEventListener(t, (e) => e.preventDefault(), { passive: false }));

  function hitTest(cx, cy) {
    const rect = canvas.getBoundingClientRect();
    const x = cx - rect.left, y = cy - rect.top;
    let best = null, bestZ = Infinity;
    for (const n of nodes.values()) {
      if (n.a < .3) continue;
      const Q = project(n.x, n.y, n.z);
      const r = n.r * Q.f * cam.k + 10;
      if (Math.hypot(Q.sx - x, Q.sy - y) < r && Q.z < bestZ) { best = n.id; bestZ = Q.z; }
    }
    return best;
  }

  // gyroscope : incliner le téléphone fait pivoter légèrement la scène
  function onOrient(e) {
    if (e.gamma == null) return;
    par.tx = clamp(e.gamma / 25, -1.2, 1.2);
    par.ty = clamp((e.beta - 45) / 30, -1, 1);
    lastInput = performance.now();
  }
  function askMotion() {
    if (askedMotion) return;
    askedMotion = true;
    const D = window.DeviceOrientationEvent;
    if (!D) return;
    if (typeof D.requestPermission === 'function') {
      D.requestPermission().then((s) => { if (s === 'granted') window.addEventListener('deviceorientation', onOrient); }).catch(() => {});
    } else window.addEventListener('deviceorientation', onOrient);
  }

  return {
    setData,
    select(id) { selected = id; computeNeighbors(); frame(); wake(); },
    clear() { selected = null; computeNeighbors(); frame(); wake(); },
    focusGroup(id) { focusGroup = id; selected = null; computeNeighbors(); frame(); wake(); },
    zoom(f) { goal.k = clamp(goal.k * f, .25, 3); wake(); },
    fit() { frame(); },
    refreshTheme() { readTheme(); wake(); },
    wake,
  };
}
