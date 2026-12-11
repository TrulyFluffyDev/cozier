/**
 * Bevel: replace sharp edges with a narrow strip (or a rounded one, with more segments).
 *
 * Around every corner the faces are walked in order. Each face gets pulled back from its beveled edges,
 * the gaps along the edges become strips, and the gap left at the corner becomes a small cap.
 */
import {add, cross, dot, faceNormal, length, normalize, scale, sub} from './math';
import {addFace, average, colorOf, edgeKey, edgeOf, point, push, tidy} from './poly';

/** Point where lines from these spots, along these normals, come closest together. */
const meeting = (spots, normals) => {
    const m = [0, 0, 0, 0, 0, 0, 0, 0, 0];
    const r = [0, 0, 0];
    spots.forEach((p, k) => {
        const n = normals[k];
        for (let i = 0; i < 3; i++) {
            for (let j = 0; j < 3; j++) {
                const v = (i === j ? 1 : 0) - (n[i] * n[j]);
                m[(i * 3) + j] += v;
                r[i] += v * p[j];
            }
        }
    });
    const det = (a, b, c) => dot(a, cross(b, c));
    const cols = [0, 1, 2].map(i => [m[i], m[i + 3], m[i + 6]]);
    const d = det(...cols);
    if (Math.abs(d) < 1e-6) return null;
    return [0, 1, 2].map(i => det(...cols.map((c, j) => (i === j ? r : c))) / d);
};

/**
 * Bevel edges.
 * @param {object} mesh the mesh
 * @param {Iterable<string>} picked the edges ("a,b" keys)
 * @param {number} width how far each face is pulled back (smaller when there's no room)
 * @param {number} segments 1 for a flat strip, more for a rounder one
 * @return {{mesh: object, edges: Set}} the new mesh and the edges of the new strips
 */
const bevelEdges = (mesh, picked, width, segments = 1) => {
    const side = new Map(); // "a>b" -> face
    const uses = new Map(); // point -> its faces
    mesh.f.forEach((f, k) => f.forEach((a, i) => {
        side.set(`${a}>${f[(i + 1) % f.length]}`, k);
        if (!uses.has(a)) uses.set(a, []);
        uses.get(a).push(k);
    }));
    const normals = mesh.f.map(f => faceNormal(mesh.v, f));
    const nextTo = (k, v) => {
        const f = mesh.f[k];
        const i = f.indexOf(v);
        return [f[(i + f.length - 1) % f.length], f[(i + 1) % f.length]]; // before, after
    };

    /** Faces around a point in order (counter-clockwise from outside), or null for a messy corner. */
    const fans = new Map();
    const fanOf = v => {
        if (fans.has(v)) return fans.get(v);
        const all = uses.get(v);
        const rim = all.find(k => !side.has(`${nextTo(k, v)[1]}>${v}`)); // an open rim: begin there
        const start = typeof rim === 'number' ? rim : all[0];
        const list = [];
        let k = start;
        while (typeof k === 'number' && !list.includes(k)) {
            list.push(k);
            k = side.get(`${v}>${nextTo(k, v)[0]}`);
        }
        const fan = list.length === all.length ? {faces: list, closed: k === start} : null;
        fans.set(v, fan);
        return fan;
    };

    const cut = new Set();
    for (const key of picked) {
        const [a, b] = edgeOf(key);
        if (side.has(`${a}>${b}`) && side.has(`${b}>${a}`) && fanOf(a) && fanOf(b)) cut.add(key);
    }
    if (!cut.size || !(width > 0)) return {mesh, edges: new Set(cut)};
    const corners = new Set();
    cut.forEach(key => edgeOf(key).forEach(i => corners.add(i)));

    // How far points move along each edge for a width of 1, so a bevel never folds over itself
    const slides = new Map(); // "point|edge" -> distances along an edge that isn't beveled
    const back = new Map();
    const moved = new Set(); // edges that get shorter
    const note = (key, v, d) => back.set(`${key}|${v}`, Math.max(d, back.get(`${key}|${v}`) || 0));
    const angles = new Map(); // "face|point" -> {to, from, sin, cos}
    corners.forEach(v => fanOf(v).faces.forEach(k => {
        const [before, after] = nextTo(k, v);
        const from = normalize(sub(point(mesh, before), point(mesh, v)));
        const to = normalize(sub(point(mesh, after), point(mesh, v)));
        const sin = dot(cross(to, from), normals[k]);
        const cos = dot(to, from);
        angles.set(`${k}|${v}`, {to, from, sin, cos});
        const [p, n] = [edgeKey(before, v), edgeKey(v, after)];
        moved.add(p).add(n);
        const safe = Math.max(0.35, Math.abs(sin));
        if (cut.has(p) && cut.has(n)) {
            if (Math.abs(sin) < 0.15) return;
            note(p, v, (1 + cos) / sin);
            note(n, v, (1 + cos) / sin);
        } else if (cut.has(p) || cut.has(n)) {
            const still = cut.has(p) ? n : p;
            const id = `${v}|${still}`;
            if (!slides.has(id)) slides.set(id, []);
            slides.get(id).push(1 / safe);
            note(cut.has(p) ? p : n, v, cos / safe);
        }
    }));
    const slideOf = (v, key) => {
        const list = slides.get(`${v}|${key}`);
        return list ? list.reduce((a, b) => a + b, 0) / list.length : 0;
    };
    // Where there's little room, only the corners there get a smaller bevel
    const widths = new Map();
    const widthAt = v => (widths.has(v) ? widths.get(v) : width);
    moved.forEach(key => {
        const [a, b] = edgeOf(key);
        const used = cut.has(key) ? (back.get(`${key}|${a}`) || 0) + (back.get(`${key}|${b}`) || 0) :
            slideOf(a, key) + slideOf(b, key);
        if (!(used > 0)) return;
        const most = length(sub(point(mesh, a), point(mesh, b))) / used * 0.98;
        [a, b].forEach(v => widths.set(v, Math.min(widthAt(v), most)));
    });

    // Nor may it run into the other side of a narrow face
    mesh.f.forEach(f => {
        if (!f.some(v => corners.has(v))) return;
        f.forEach((v, i) => {
            const p = point(mesh, v);
            for (let n = 1; n < f.length - 1; n++) {
                const a = f[(i + n) % f.length];
                const b = f[(i + n + 1) % f.length];
                if (!corners.has(v) && !corners.has(a) && !corners.has(b)) continue;
                const way = sub(point(mesh, b), point(mesh, a));
                const t = Math.max(0, Math.min(1, dot(sub(p, point(mesh, a)), way) / (dot(way, way) || 1)));
                const far = length(sub(p, add(point(mesh, a), scale(way, t))));
                const most = far * (cut.has(edgeKey(a, b)) ? 0.49 : 0.98);
                [v, a, b].forEach(x => widths.set(x, Math.min(widthAt(x), most)));
            }
        });
    });

    const next = {v: mesh.v.slice(), f: []};
    const slid = new Map();
    const slidePoint = (v, key) => {
        const id = `${v}|${key}`;
        if (!slides.has(id)) return -1;
        if (!slid.has(id)) {
            const other = edgeOf(key).find(i => i !== v);
            const way = normalize(sub(point(mesh, other), point(mesh, v)));
            slid.set(id, push(next, add(point(mesh, v), scale(way, slideOf(v, key) * widthAt(v)))));
        }
        return slid.get(id);
    };

    // What each face has at a corner now: one or two points, in the face's own order
    const spots = new Map();
    corners.forEach(v => fanOf(v).faces.forEach(k => {
        const [before, after] = nextTo(k, v);
        const [p, n] = [edgeKey(before, v), edgeKey(v, after)];
        const id = `${k}|${v}`;
        if (cut.has(p) && cut.has(n)) {
            const {to, from, sin} = angles.get(id);
            const w = widthAt(v);
            const move = Math.abs(sin) < 0.15 ? scale(normalize(cross(normals[k], sub(to, from))), w) :
                scale(add(to, from), w / sin);
            spots.set(id, [push(next, add(point(mesh, v), move))]);
        } else if (cut.has(p)) {
            spots.set(id, [slidePoint(v, n)]);
        } else if (cut.has(n)) {
            spots.set(id, [slidePoint(v, p)]);
        } else {
            const [a, b] = [slidePoint(v, p), slidePoint(v, n)];
            spots.set(id, [a, a < 0 || b < 0 ? v : -1, b].filter(i => i >= 0));
        }
    }));
    const first = (k, v) => spots.get(`${k}|${v}`)[0];
    const last = (k, v) => spots.get(`${k}|${v}`).slice(-1)[0];

    // Rounded ends of the strips, shared by everything that touches them
    const arcs = new Map();
    const arcOf = (v, a, b, na, nb) => {
        const key = `${v}|${edgeKey(a, b)}`;
        if (!arcs.has(key)) {
            const [p, q] = [point(next, a), point(next, b)];
            const angle = Math.acos(Math.max(-1, Math.min(1, dot(na, nb))));
            const chord = sub(q, p);
            const size = length(chord);
            // Bulges towards the old corner, but never past it
            const middle = scale(add(p, q), 0.5);
            const up = normalize(add(na, nb));
            const room = dot(sub(point(mesh, v), middle), up); // negative for an inner corner
            const r = angle > 0.01 && angle < 3.1 ? size / 2 / Math.sin(angle / 2) : 0;
            const height = r * (1 - Math.cos(angle / 2));
            const bulge = height > 0 ? Math.max(-1, Math.min(1, room / 2 / height)) : 0;
            const list = [a];
            for (let i = 1; i < segments; i++) {
                const t = i / segments;
                let at = add(p, scale(chord, t));
                if (bulge) {
                    const turn = (t - 0.5) * angle;
                    at = add(add(middle, scale(chord, r * Math.sin(turn) / (size || 1))),
                        scale(up, bulge * r * (Math.cos(turn) - Math.cos(angle / 2))));
                }
                list.push(push(next, at));
            }
            list.push(b);
            arcs.set(key, list);
        }
        const list = arcs.get(key);
        return list[0] === a ? list : list.slice().reverse();
    };

    const edges = new Set();
    const made = [];
    const keep = (f, color) => {
        made.push(next.f.length);
        addFace(next, f, color);
    };
    const strips = [];
    cut.forEach(key => {
        const [a, b] = edgeOf(key);
        const l = side.get(`${a}>${b}`);
        const r = side.get(`${b}>${a}`);
        const atA = arcOf(a, last(l, a), first(r, a), normals[l], normals[r]);
        const atB = arcOf(b, first(l, b), last(r, b), normals[l], normals[r]);
        strips.push({atA, atB, color: colorOf(mesh, l)});
    });

    mesh.f.forEach((f, k) => {
        const face = [];
        f.forEach(v => {
            const list = corners.has(v) ? spots.get(`${k}|${v}`) : [v];
            const arc = list.length === 2 && arcs.get(`${v}|${edgeKey(list[0], list[1])}`);
            if (arc) face.push(...(arc[0] === list[0] ? arc : arc.slice().reverse()));
            else face.push(...list);
        });
        addFace(next, face, colorOf(mesh, k));
    });
    strips.forEach(({atA, atB, color}) => {
        for (let i = 0; i < segments; i++) keep([atB[i], atA[i], atA[i + 1], atB[i + 1]], color);
    });

    // Caps
    corners.forEach(v => {
        const {faces, closed} = fanOf(v);
        const ring = [];
        const plain = new Set();
        let round = true;
        faces.forEach((k, i) => {
            const list = spots.get(`${k}|${v}`).slice()
                .reverse();
            list.forEach(p => plain.add(p));
            ring.push(...list);
            const key = edgeKey(nextTo(k, v)[0], v);
            if (!cut.has(key)) {
                round = false;
                return;
            }
            if (!closed && i === faces.length - 1) return;
            const g = faces[(i + 1) % faces.length];
            const arc = arcs.get(`${v}|${edgeKey(first(k, v), last(g, v))}`);
            if (arc) ring.push(...(arc[0] === first(k, v) ? arc : arc.slice().reverse()).slice(1, -1));
        });
        const cap = ring.filter((p, i) => p !== ring[(i + 1) % ring.length]);
        if (plain.size < 3) return;
        const color = colorOf(mesh, faces[0]);
        const at = cap.indexOf(v);
        if (at >= 0 && cap.lastIndexOf(v) !== at) {
            // Several separate bevels end here: one small cap each, all touching the old corner
            let part = [];
            cap.slice(at + 1).concat(cap.slice(0, at + 1))
                .forEach(p => {
                    if (p !== v) {
                        part.push(p);
                        return;
                    }
                    if (new Set(part).size === part.length && part.length > 1) keep([v, ...part], color);
                    part = [];
                });
            return;
        }
        if (new Set(cap).size !== cap.length) return;
        if (segments === 1 || !round || !closed) {
            keep(cap, color);
            return;
        }
        // All edges here are round: make a piece of a ball
        const tips = faces.map(k => point(next, first(k, v)));
        const middle = meeting(tips, faces.map(k => normals[k]));
        const far = middle ? tips.map(p => length(sub(p, middle))) : [0];
        const size = far.reduce((a, b) => a + b, 0) / far.length;
        const ball = size > 1e-3 && far.every(d => Math.abs(d - size) < size * 0.1);
        const onBall = p => (ball ? add(middle, scale(normalize(sub(p, middle)), size)) : p);
        const center = average(tips);
        const steps = Math.max(1, Math.round(segments / 2));
        let rim = cap;
        for (let s = 1; s < steps; s++) {
            const inner = cap.map(i => push(next, onBall(add(scale(point(next, i), 1 - (s / steps)),
                scale(center, s / steps)))));
            for (let i = 0; i < rim.length; i++) {
                const j = (i + 1) % rim.length;
                keep([rim[i], rim[j], inner[j], inner[i]], color);
            }
            rim = inner;
        }
        const top = push(next, onBall(center));
        rim.forEach((p, i) => keep([p, rim[(i + 1) % rim.length], top], color));
    });

    const t = tidy(next);
    const isNew = new Set(made);
    t.faces.forEach((k, i) => {
        if (!isNew.has(k)) return;
        const f = t.mesh.f[i];
        f.forEach((a, n) => edges.add(edgeKey(a, f[(n + 1) % f.length])));
    });
    return {mesh: t.mesh, edges};
};

/** Edges where the surface turns more than an angle. */
const sharpEdges = (mesh, angle) => {
    const limit = Math.cos(angle * Math.PI / 180);
    const normals = mesh.f.map(f => faceNormal(mesh.v, f));
    const first = new Map();
    const found = new Set();
    mesh.f.forEach((f, k) => f.forEach((a, i) => {
        const key = edgeKey(a, f[(i + 1) % f.length]);
        if (!first.has(key)) first.set(key, k);
        else if (dot(normals[first.get(key)], normals[k]) < limit) found.add(key);
    }));
    return found;
};

export {bevelEdges, sharpEdges};
