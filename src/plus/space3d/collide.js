/**
 * Exact collision math for the 3D space (no three.js, no state, so it can be unit-tested).
 *
 * Every object is a list of convex pieces that match what is drawn: a sphere is a real sphere, a
 * ramp is a real wedge, a turned or stretched cube is a real turned, stretched cube. Rings are made
 * of segments (so you can go through the hole) and edited meshes collide with their own triangles.
 *
 * - `gap`    distance and direction between two pieces (GJK)
 * - `sweep`  when a moving piece first hits another one (never skips through thin things)
 * - `unstick` how far to push two overlapping pieces apart (EPA)
 */

const SKIN = 0.003; // resting distance between surfaces (invisible, and below the 0.01 shown in reporters)
const TOUCH = 1e-5;

const rad = d => d * Math.PI / 180;
const dot = (a, b) => (a[0] * b[0]) + (a[1] * b[1]) + (a[2] * b[2]);
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const cross = (a, b) => [
    (a[1] * b[2]) - (a[2] * b[1]),
    (a[2] * b[0]) - (a[0] * b[2]),
    (a[0] * b[1]) - (a[1] * b[0])
];
const length = a => Math.sqrt(dot(a, a));
const normalize = a => {
    const l = length(a);
    return l > 0 ? scale(a, 1 / l) : [0, 1, 0];
};

/* ---------- Matrices (row-major 3×3) ---------- */

const mul = (a, b) => {
    const r = new Array(9);
    for (let i = 0; i < 3; i++) {
        for (let j = 0; j < 3; j++) {
            r[(i * 3) + j] = (a[i * 3] * b[j]) + (a[(i * 3) + 1] * b[3 + j]) + (a[(i * 3) + 2] * b[6 + j]);
        }
    }
    return r;
};

const apply = (m, v) => [
    (m[0] * v[0]) + (m[1] * v[1]) + (m[2] * v[2]),
    (m[3] * v[0]) + (m[4] * v[1]) + (m[5] * v[2]),
    (m[6] * v[0]) + (m[7] * v[1]) + (m[8] * v[2])
];

/** Same turn order as the renderer: direction, then tilt, then roll ("YXZ"). */
const rotation = (yaw, pitch, roll) => {
    const y = -rad(yaw);
    const x = rad(pitch);
    const z = -rad(roll);
    const [cy, sy, cx, sx, cz, sz] = [Math.cos(y), Math.sin(y), Math.cos(x), Math.sin(x), Math.cos(z), Math.sin(z)];
    return mul(mul([cy, 0, sy, 0, 1, 0, -sy, 0, cy], [1, 0, 0, 0, cx, -sx, 0, sx, cx]),
        [cz, -sz, 0, sz, cz, 0, 0, 0, 1]);
};

const scaled = (m, sx, sy, sz) => [
    m[0] * sx, m[1] * sy, m[2] * sz,
    m[3] * sx, m[4] * sy, m[5] * sz,
    m[6] * sx, m[7] * sy, m[8] * sz
];

/* ---------- Pieces ---------- */

const WEDGE = [-50, -50, 50, 50, -50, 50, -50, -50, -50, 50, -50, -50, -50, 50, -50, 50, 50, -50];

/** Furthest point of a piece along a direction, written to out. */
const support = (p, dx, dy, dz, out) => {
    const m = p.m;
    let x = (m[0] * dx) + (m[3] * dy) + (m[6] * dz);
    let y = (m[1] * dx) + (m[4] * dy) + (m[7] * dz);
    let z = (m[2] * dx) + (m[5] * dy) + (m[8] * dz);
    switch (p.kind) {
    case 'box':
        x = x >= 0 ? 50 : -50;
        y = y >= 0 ? 50 : -50;
        z = z >= 0 ? 50 : -50;
        break;
    case 'round': { // sphere or capsule: a vertical segment with a radius
        const l = Math.sqrt((x * x) + (y * y) + (z * z)) || 1;
        const up = y >= 0 ? p.l : -p.l;
        x = x / l * p.r;
        y = (y / l * p.r) + up;
        z = z / l * p.r;
        break;
    }
    case 'cylinder': {
        const l = Math.sqrt((x * x) + (z * z));
        x = l > 0 ? x / l * 50 : 50;
        z = l > 0 ? z / l * 50 : 0;
        y = y >= 0 ? 50 : -50;
        break;
    }
    case 'cone': {
        const l = Math.sqrt((x * x) + (z * z));
        if (y * 50 >= (l * 50) - (y * 50)) {
            x = 0;
            y = 50;
            z = 0;
        } else {
            x = l > 0 ? x / l * 50 : 50;
            z = l > 0 ? z / l * 50 : 0;
            y = -50;
        }
        break;
    }
    default: {
        const pts = p.pts;
        let best = -Infinity;
        let at = 0;
        for (let i = 0; i < pts.length; i += 3) {
            const d = (pts[i] * x) + (pts[i + 1] * y) + (pts[i + 2] * z);
            if (d > best) {
                best = d;
                at = i;
            }
        }
        x = pts[at];
        y = pts[at + 1];
        z = pts[at + 2];
    }
    }
    out[0] = (m[0] * x) + (m[1] * y) + (m[2] * z) + p.c[0];
    out[1] = (m[3] * x) + (m[4] * y) + (m[5] * z) + p.c[1];
    out[2] = (m[6] * x) + (m[7] * y) + (m[8] * z) + p.c[2];
    return out;
};

const tmp = [0, 0, 0];

/** Evenly scaled spheres and capsules are handled as a point or line with a radius: exact and fast. */
const withCore = p => {
    if (p.kind !== 'round') return p;
    const m = p.m;
    const cols = [0, 1, 2].map(i => [m[i], m[i + 3], m[i + 6]]);
    const s = length(cols[0]);
    const even = cols.every(v => Math.abs(length(v) - s) < 1e-9 * (1 + s)) &&
        Math.abs(dot(cols[0], cols[1])) < 1e-9 * (1 + (s * s));
    if (even) {
        p.core = {kind: 'pts', pts: p.l ? [0, p.l, 0, 0, -p.l, 0] : [0, 0, 0], m, c: p.c};
        p.radius = p.r * s;
    }
    return p;
};

const withBounds = p => {
    withCore(p);
    p.min = [0, 0, 0];
    p.max = [0, 0, 0];
    for (let a = 0; a < 3; a++) {
        const d = [0, 0, 0];
        d[a] = 1;
        p.max[a] = support(p, d[0], d[1], d[2], tmp)[a];
        d[a] = -1;
        p.min[a] = support(p, d[0], d[1], d[2], tmp)[a];
    }
    return p;
};

const IDENTITY = [1, 0, 0, 0, 1, 0, 0, 0, 1];

/** Pieces of a basic shape placed by a matrix and an offset. */
const shapePieces = (shape, m, c) => {
    switch (shape) {
    case 'sphere': return [{kind: 'round', r: 50, l: 0, m, c}];
    case 'capsule': return [{kind: 'round', r: 40, l: 10, m, c}];
    case 'cylinder': return [{kind: 'cylinder', m, c}];
    case 'cone': return [{kind: 'cone', m, c}];
    case 'plane': return [{kind: 'pts', pts: [-50, 0, -50, 50, 0, -50, 50, 0, 50, -50, 0, 50], m, c}];
    case 'wedge': return [{kind: 'pts', pts: WEDGE, m, c}];
    case 'torus': {
        // 24 rounded segments around the ring, the hole stays open
        const list = [];
        const n = 24;
        const mid = 36 * Math.cos(Math.PI / n);
        for (let i = 0; i < n; i++) {
            const a = (i + 0.5) / n * Math.PI * 2;
            const turn = [Math.cos(a), -Math.sin(a), 0, Math.sin(a), Math.cos(a), 0, 0, 0, 1];
            list.push({kind: 'round',
                r: 14,
                l: 36 * Math.sin(Math.PI / n),
                m: mul(m, turn),
                c: add(c, apply(m, [Math.cos(a) * mid, Math.sin(a) * mid, 0]))});
        }
        return list;
    }
    default: return [{kind: 'box', m, c}];
    }
};

/** Keep only the outermost points of a big point cloud (enough for a convex stand-in). */
const thin = pts => {
    if (pts.length <= 64 * 3) return pts;
    const keep = new Set();
    const n = 160;
    for (let i = 0; i < n; i++) {
        const y = 1 - (2 * (i + 0.5) / n);
        const r = Math.sqrt(1 - (y * y));
        const a = i * 2.399963;
        const d = [Math.cos(a) * r, y, Math.sin(a) * r];
        let best = -Infinity;
        let at = 0;
        for (let k = 0; k < pts.length; k += 3) {
            const v = (pts[k] * d[0]) + (pts[k + 1] * d[1]) + (pts[k + 2] * d[2]);
            if (v > best) {
                best = v;
                at = k;
            }
        }
        keep.add(at);
    }
    const out = [];
    keep.forEach(k => out.push(pts[k], pts[k + 1], pts[k + 2]));
    return out;
};

const faceNormal = (v, f) => {
    const n = [0, 0, 0];
    for (let i = 0; i < f.length; i++) {
        const a = f[i] * 3;
        const b = f[(i + 1) % f.length] * 3;
        n[0] += (v[a + 1] - v[b + 1]) * (v[a + 2] + v[b + 2]);
        n[1] += (v[a + 2] - v[b + 2]) * (v[a] + v[b]);
        n[2] += (v[a] - v[b]) * (v[a + 1] + v[b + 1]);
    }
    return normalize(n);
};

/**
 * Split a face into triangles (cuts off ears, so faces with notches work too).
 * @param {number[]} v mesh points
 * @param {number[]} f the face's corners
 * @param {number[]} n the face's normal
 * @return {Array<number[]>} triangles
 */
const triangulate = (v, f, n) => {
    if (f.length === 3) return [f];
    const at = i => [v[i * 3], v[(i * 3) + 1], v[(i * 3) + 2]];
    const turn = (a, b, c) => dot(n, cross(sub(at(b), at(a)), sub(at(c), at(b))));
    const left = f.slice();
    const out = [];
    let tries = 0;
    let i = 0;
    while (left.length > 3 && tries <= left.length) {
        const a = left[(i + left.length - 1) % left.length];
        const b = left[i % left.length];
        const c = left[(i + 1) % left.length];
        const ear = turn(a, b, c) > 1e-9 && left.every(q => q === a || q === b || q === c ||
            !(turn(a, b, q) > -1e-9 && turn(b, c, q) > -1e-9 && turn(c, a, q) > -1e-9));
        if (ear) {
            out.push([a, b, c]);
            left.splice(i % left.length, 1);
            tries = 0;
        } else {
            i++;
            tries++;
        }
        i %= left.length;
    }
    // Whatever is left (or a twisted face that has no ears): a simple fan
    for (let k = 1; k < left.length - 1; k++) out.push([left[0], left[k], left[k + 1]]);
    return out;
};

/** Whether a mesh is a closed convex solid (then one piece is exact and fastest). */
const isConvex = mesh => {
    if (mesh.f.length < 4 || mesh.f.length > 400) return false;
    const edges = new Map();
    for (const f of mesh.f) {
        const n = faceNormal(mesh.v, f);
        const d = (n[0] * mesh.v[f[0] * 3]) + (n[1] * mesh.v[(f[0] * 3) + 1]) + (n[2] * mesh.v[(f[0] * 3) + 2]);
        for (let i = 0; i < mesh.v.length; i += 3) {
            if ((n[0] * mesh.v[i]) + (n[1] * mesh.v[i + 1]) + (n[2] * mesh.v[i + 2]) > d + 0.05) return false;
        }
        f.forEach((a, i) => {
            const b = f[(i + 1) % f.length];
            const key = a < b ? `${a},${b}` : `${b},${a}`;
            edges.set(key, (edges.get(key) || 0) + 1);
        });
    }
    return Array.from(edges.values()).every(n => n === 2);
};

const convexCache = new WeakMap();

/** Pieces of a polygon mesh: its own triangles (exact), or one convex piece for things that move. */
const meshPieces = (mesh, m, c, exact) => {
    let info = convexCache.get(mesh);
    if (!info) {
        info = {convex: isConvex(mesh), pts: thin(mesh.v)};
        convexCache.set(mesh, info);
    }
    if (!mesh.v.length) return [];
    if (info.convex) return [{kind: 'pts', pts: mesh.v, m, c}];
    if (!exact || !mesh.f.length) return [{kind: 'pts', pts: info.pts, m, c}];
    const world = new Array(mesh.v.length);
    for (let i = 0; i < mesh.v.length; i += 3) {
        const p = apply(m, [mesh.v[i], mesh.v[i + 1], mesh.v[i + 2]]);
        world[i] = p[0] + c[0];
        world[i + 1] = p[1] + c[1];
        world[i + 2] = p[2] + c[2];
    }
    const list = [];
    mesh.f.forEach(f => {
        triangulate(mesh.v, f, faceNormal(mesh.v, f)).forEach(tri => {
            const pts = [];
            tri.forEach(k => pts.push(world[k * 3], world[(k * 3) + 1], world[(k * 3) + 2]));
            const n = cross([pts[3] - pts[0], pts[4] - pts[1], pts[5] - pts[2]],
                [pts[6] - pts[0], pts[7] - pts[1], pts[8] - pts[2]]);
            if (length(n) < 1e-6) return;
            list.push({kind: 'pts', pts, m: IDENTITY, c: [0, 0, 0], flat: normalize(n)});
        });
    });
    return list;
};

/** A box, sphere, capsule or cylinder given by its size in units (custom hitboxes). */
const sizedPieces = (h, m, c) => {
    const w = Math.max(0.1, Math.abs(h.w));
    const tall = Math.max(0.1, Math.abs(h.h));
    const d = Math.max(0.1, Math.abs(h.d));
    const at = add(c, apply(m, [h.x || 0, h.y || 0, -(h.z || 0)]));
    if (h.shape === 'capsule') {
        const r = Math.min(w, d, tall) / 2;
        return [{kind: 'round', r, l: (tall / 2) - r, m, c: at}];
    }
    if (h.shape === 'sphere') return [{kind: 'round', r: 50, l: 0, m: scaled(m, w / 100, tall / 100, d / 100), c: at}];
    return [{kind: h.shape === 'cylinder' ? 'cylinder' : 'box', m: scaled(m, w / 100, tall / 100, d / 100), c: at}];
};

const finish = pieces => {
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    pieces.forEach(p => {
        withBounds(p);
        for (let a = 0; a < 3; a++) {
            min[a] = Math.min(min[a], p.min[a]);
            max[a] = Math.max(max[a], p.max[a]);
        }
    });
    if (!pieces.length) return {pieces, min: [0, 0, 0], max: [0, 0, 0]};
    return {pieces, min, max};
};

const hasParts = o => !!(o.model && o.model.parts && o.model.parts.length);

/**
 * Collision pieces of an object, relative to its position.
 * Characters always stand upright (tilt and roll only change how they look).
 * @param {object} o object data
 * @return {{pieces: Array, min: number[], max: number[]}} collider
 */
const colliderOf = o => {
    const upright = o.body === 'character';
    const turn = rotation(o.yaw, upright ? 0 : o.pitch, upright ? 0 : o.roll);
    if (o.hitbox) return finish(sizedPieces(o.hitbox, turn, [0, 0, 0]));
    const m = scaled(turn, o.sx / 100, o.sy / 100, o.sz / 100);
    if (!hasParts(o)) return finish(shapePieces(o.shape, m, [0, 0, 0]));
    const exact = o.body === 'solid';
    const center = o.model.center || [0, 0, 0];
    let pieces = [];
    o.model.parts.forEach(part => {
        const c = apply(m, [part.x - center[0], part.y - center[1], part.z - center[2]]);
        const pm = mul(m, scaled(rotation(part.yaw, part.pitch, part.roll),
            part.sx / 100, part.sy / 100, part.sz / 100));
        if (part.kind === 'shape') {
            pieces = pieces.concat(shapePieces(part.shape, pm, c));
        } else if (part.kind === 'poly') {
            pieces = pieces.concat(meshPieces(part.mesh, pm, c, exact));
        } else if (part.hull) {
            pieces = pieces.concat(meshPieces(part.hull, pm, c, exact));
        } else {
            pieces = pieces.concat(shapePieces('box', pm, c));
        }
    });
    return finish(pieces);
};

/** A named hitbox attached to an object (turns with its direction, tilt and roll). */
const hitboxCollider = (o, h) => finish(sizedPieces(h, rotation(o.yaw, o.pitch, o.roll), [0, 0, 0]));

const POINT = finish([{kind: 'round', r: 0, l: 0, m: IDENTITY, c: [0, 0, 0]}]);

/* ---------- GJK: distance between two pieces ---------- */

const sa = [0, 0, 0];
const sb = [0, 0, 0];

/** Support of A - B, where A is moved by r relative to B. */
const pair = (A, B, r, d) => {
    support(A, d[0], d[1], d[2], sa);
    support(B, -d[0], -d[1], -d[2], sb);
    return {w: [sa[0] + r[0] - sb[0], sa[1] + r[1] - sb[1], sa[2] + r[2] - sb[2]], b: [sb[0], sb[1], sb[2]]};
};

const closestSegment = (a, b) => {
    const ab = sub(b.w, a.w);
    const l = dot(ab, ab);
    const t = l > 0 ? -dot(a.w, ab) / l : 0;
    if (t <= 0) return {s: [a], k: [1]};
    if (t >= 1) return {s: [b], k: [1]};
    return {s: [a, b], k: [1 - t, t]};
};

const closestTriangle = (a, b, c) => {
    const ab = sub(b.w, a.w);
    const ac = sub(c.w, a.w);
    const d1 = -dot(ab, a.w);
    const d2 = -dot(ac, a.w);
    if (d1 <= 0 && d2 <= 0) return {s: [a], k: [1]};
    const d3 = -dot(ab, b.w);
    const d4 = -dot(ac, b.w);
    if (d3 >= 0 && d4 <= d3) return {s: [b], k: [1]};
    const vc = (d1 * d4) - (d3 * d2);
    if (vc <= 0 && d1 >= 0 && d3 <= 0) {
        const t = d1 - d3 > 0 ? d1 / (d1 - d3) : 0;
        return {s: [a, b], k: [1 - t, t]};
    }
    const d5 = -dot(ab, c.w);
    const d6 = -dot(ac, c.w);
    if (d6 >= 0 && d5 <= d6) return {s: [c], k: [1]};
    const vb = (d5 * d2) - (d1 * d6);
    if (vb <= 0 && d2 >= 0 && d6 <= 0) {
        const t = d2 - d6 > 0 ? d2 / (d2 - d6) : 0;
        return {s: [a, c], k: [1 - t, t]};
    }
    const va = (d3 * d6) - (d5 * d4);
    if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
        const q = (d4 - d3) + (d5 - d6);
        const t = q > 0 ? (d4 - d3) / q : 0;
        return {s: [b, c], k: [1 - t, t]};
    }
    const sum = va + vb + vc;
    if (!(sum > 0)) return closestSegment(a, b);
    return {s: [a, b, c], k: [va / sum, vb / sum, vc / sum]};
};

const pointOf = r => {
    const v = [0, 0, 0];
    r.s.forEach((p, i) => {
        v[0] += p.w[0] * r.k[i];
        v[1] += p.w[1] * r.k[i];
        v[2] += p.w[2] * r.k[i];
    });
    return v;
};

const closestTetra = (a, b, c, d) => {
    let best = null;
    let bestLen = Infinity;
    const face = (p, q, s, other) => {
        const n = cross(sub(q.w, p.w), sub(s.w, p.w));
        const side = dot(n, sub(other.w, p.w));
        const origin = -dot(n, p.w);
        // Origin on the same side as the other corner: not outside this face
        const size = length(n) * length(sub(other.w, p.w));
        if (Math.abs(side) > 1e-10 * size && origin * side > 0) return;
        const r = closestTriangle(p, q, s);
        const v = pointOf(r);
        const l = dot(v, v);
        if (l < bestLen) {
            bestLen = l;
            best = r;
        }
    };
    face(a, b, c, d);
    face(a, c, d, b);
    face(a, d, b, c);
    face(b, d, c, a);
    return best;
};

/**
 * Distance between two convex pieces, ignoring any rounding.
 * @param {object} A piece
 * @param {object} B piece
 * @param {number[]} r where A is, seen from B
 * @return {{d: number, n: number[], p: number[], s: Array}} distance, direction from B to A, the closest
 * point on B (relative to B), and the simplex. d is 0 when they overlap.
 */
const gapOf = (A, B, r) => {
    let dir = [r[0] + A.c[0] - B.c[0], r[1] + A.c[1] - B.c[1], r[2] + A.c[2] - B.c[2]];
    if (dot(dir, dir) < 1e-12) dir = [0, 1, 0];
    const first = pair(A, B, r, scale(dir, -1));
    let cur = {s: [first], k: [1]};
    let v = first.w;
    let len = dot(v, v);
    for (let i = 0; i < 64; i++) {
        if (len < TOUCH * TOUCH) return {d: 0, n: [0, 1, 0], p: null, s: cur.s};
        const next = pair(A, B, r, [-v[0], -v[1], -v[2]]);
        // No support point is meaningfully closer: done
        if (len - dot(v, next.w) <= Math.max(1e-9 * len, 1e-7 * Math.sqrt(len))) break;
        if (cur.s.some(q => q.w[0] === next.w[0] && q.w[1] === next.w[1] && q.w[2] === next.w[2])) break;
        const s = cur.s.concat(next);
        let res;
        if (s.length === 2) res = closestSegment(s[0], s[1]);
        else if (s.length === 3) res = closestTriangle(s[0], s[1], s[2]);
        else res = closestTetra(s[0], s[1], s[2], s[3]);
        if (!res) return {d: 0, n: [0, 1, 0], p: null, s};
        const nv = pointOf(res);
        const nl = dot(nv, nv);
        if (nl >= len) break; // as precise as it gets
        cur = res;
        v = nv;
        len = nl;
    }
    if (len < TOUCH * TOUCH) return {d: 0, n: [0, 1, 0], p: null, s: cur.s};
    const d = Math.sqrt(len);
    const p = [0, 0, 0];
    cur.s.forEach((q, i) => {
        p[0] += q.b[0] * cur.k[i];
        p[1] += q.b[1] * cur.k[i];
        p[2] += q.b[2] * cur.k[i];
    });
    return {d, n: [v[0] / d, v[1] / d, v[2] / d], p, s: cur.s};
};

/**
 * Distance between A (moved by r) and B. When rounded pieces overlap only by their rounding, `depth`
 * and `n` already say how to separate them.
 * @param {object} A piece
 * @param {object} B piece
 * @param {number[]} r where A is, seen from B
 * @return {{d: number, n: number[], p: ?number[], s: Array, depth: ?number}} see gapOf
 */
const gap = (A, B, r) => {
    if (!A.core && !B.core) return gapOf(A, B, r);
    const g = gapOf(A.core || A, B.core || B, r);
    if (g.d === 0) return g;
    if (B.radius) g.p = add(g.p, scale(g.n, B.radius));
    const d = g.d - (A.radius || 0) - (B.radius || 0);
    if (d > TOUCH) g.d = d;
    else Object.assign(g, {d: 0, depth: -d});
    return g;
};

/* ---------- EPA: push two overlapping pieces apart ---------- */

const unstickByBounds = (A, B, r) => {
    let best = null;
    for (let a = 0; a < 3; a++) {
        const up = B.max[a] - (A.min[a] + r[a]);
        const down = (A.max[a] + r[a]) - B.min[a];
        const depth = Math.min(up, down);
        if (!best || depth < best.depth) {
            const n = [0, 0, 0];
            n[a] = up < down ? 1 : -1;
            best = {depth: Math.max(0, depth), n};
        }
    }
    return best;
};

/**
 * Shortest push that separates overlapping pieces.
 * @param {object} A piece
 * @param {object} B piece
 * @param {number[]} r where A is, seen from B
 * @param {object} g what gap() returned
 * @return {{depth: number, n: number[]}} move A by n × depth
 */
const unstick = (A, B, r, g) => {
    if (g.depth !== undefined) return {depth: g.depth, n: g.n};
    if (B.flat) {
        // A triangle of a mesh: always push out of its front
        support(A, -B.flat[0], -B.flat[1], -B.flat[2], sa);
        const depth = dot(B.flat, sub([B.pts[0], B.pts[1], B.pts[2]], add(sa, r)));
        return {depth: Math.max(0, depth), n: B.flat};
    }
    const pts = g.s.slice();
    const axes = [[1, 0, 0], [0, 1, 0], [0, 0, 1], [-1, 0, 0], [0, -1, 0], [0, 0, -1]];
    const distinct = w => pts.every(q => length(sub(q.w, w)) > 1e-7);
    // Grow the simplex to a tetrahedron with some volume
    for (const d of axes) {
        if (pts.length >= 4) break;
        const q = pair(A, B, r, d);
        if (!distinct(q.w)) continue;
        if (pts.length === 2 && length(cross(sub(pts[1].w, pts[0].w), sub(q.w, pts[0].w))) < 1e-6) continue;
        if (pts.length === 3 && Math.abs(dot(cross(sub(pts[1].w, pts[0].w), sub(pts[2].w, pts[0].w)),
            sub(q.w, pts[0].w))) < 1e-6) continue;
        pts.push(q);
    }
    if (pts.length < 4) return unstickByBounds(A, B, r);
    const verts = pts.slice(0, 4).map(p => p.w);
    const mid = scale(add(add(verts[0], verts[1]), add(verts[2], verts[3])), 0.25);
    const makeFace = (a, b, c) => {
        let n = cross(sub(verts[b], verts[a]), sub(verts[c], verts[a]));
        const l = length(n);
        if (l < 1e-10) return null;
        n = scale(n, 1 / l);
        let f = [a, b, c];
        let d = dot(n, verts[a]);
        if (dot(n, sub(verts[a], mid)) < 0) {
            n = scale(n, -1);
            d = -d;
            f = [a, c, b];
        }
        return {f, n, d};
    };
    let faces = [makeFace(0, 1, 2), makeFace(0, 1, 3), makeFace(0, 2, 3), makeFace(1, 2, 3)];
    if (faces.some(f => !f)) return unstickByBounds(A, B, r);
    let best = null;
    for (let i = 0; i < 64; i++) {
        best = faces.reduce((x, y) => (y.d < x.d ? y : x));
        const q = pair(A, B, r, best.n).w;
        if (dot(best.n, q) - best.d < 1e-4) break;
        const edges = new Map();
        const keep = [];
        for (const face of faces) {
            if (dot(face.n, sub(q, verts[face.f[0]])) <= 1e-9) {
                keep.push(face);
                continue;
            }
            for (let e = 0; e < 3; e++) {
                const a = face.f[e];
                const b = face.f[(e + 1) % 3];
                if (edges.has(`${b},${a}`)) edges.delete(`${b},${a}`);
                else edges.set(`${a},${b}`, [a, b]);
            }
        }
        verts.push(q);
        const added = [];
        edges.forEach(([a, b]) => added.push(makeFace(a, b, verts.length - 1)));
        if (!added.length || added.some(f => !f)) break;
        faces = keep.concat(added);
    }
    if (!best || !Number.isFinite(best.d)) return unstickByBounds(A, B, r);
    // The real extent in that direction, so the push always clears
    const depth = dot(best.n, pair(A, B, r, best.n).w);
    return {depth: Math.max(0, depth), n: scale(best.n, -1)};
};

/* ---------- Sweeps ---------- */

/**
 * Move A along `delta` and find when it first hits B.
 * Steps forward by distances that are proven safe, so nothing is ever skipped, however fast or thin.
 * @param {object} A piece
 * @param {object} B piece
 * @param {number[]} r where A starts, seen from B
 * @param {number[]} delta movement
 * @return {?{t: number, n: number[], p: number[]}} fraction of the movement, surface direction, point on B
 */
const sweepPiece = (A, B, r, delta) => {
    const L = length(delta);
    if (L < 1e-12) return null;
    let t = 0;
    let g = gap(A, B, r);
    if (g.d === 0) {
        const e = unstick(A, B, r, g);
        if (dot(e.n, delta) >= -1e-9 * L) return null; // on its way out
        return {t: 0, n: e.n, p: null};
    }
    for (let i = 0; i < 48; i++) {
        const closing = -dot(delta, g.n);
        if (closing <= 1e-7 * L) return null;
        const arrived = g.d <= SKIN * 1.5;
        let dt = (g.d - (arrived ? SKIN * 0.5 : SKIN)) / closing;
        let probing = false;
        if (arrived && dt * L < 0.02) {
            dt = 0.02 / L;
            probing = true;
        }
        const next = t + dt;
        if (next >= 1 && !probing) return null;
        const g2 = gap(A, B, [r[0] + (delta[0] * next), r[1] + (delta[1] * next), r[2] + (delta[2] * next)]);
        if (probing) {
            // Right at the surface: a real hit only if going on would go inside (sliding past an edge isn't)
            if (g2.d <= SKIN * 0.5) return {t, n: g.n, p: g.p};
            if (next >= 1) return null;
        } else if (g2.d === 0) {
            return {t, n: g.n, p: g.p};
        }
        t = next;
        g = g2;
    }
    return {t, n: g.n, p: g.p};
};

const boxesMeet = (a, b, r, delta, margin) => {
    for (let i = 0; i < 3; i++) {
        const d = delta ? delta[i] : 0;
        if (a.min[i] + r[i] + Math.min(0, d) > b.max[i] + margin) return false;
        if (a.max[i] + r[i] + Math.max(0, d) < b.min[i] - margin) return false;
    }
    return true;
};

/** First hit between two colliders while A moves by delta. */
const sweep = (A, B, r, delta) => {
    if (!boxesMeet(A, B, r, delta, SKIN * 2)) return null;
    let best = null;
    for (const a of A.pieces) {
        for (const b of B.pieces) {
            if (!boxesMeet(a, b, r, delta, SKIN * 2)) continue;
            const hit = sweepPiece(a, b, r, delta);
            if (hit && (!best || hit.t < best.t)) best = hit;
        }
    }
    return best;
};

/** Whether two colliders are within `margin` of each other (0 = really overlapping). */
const touches = (A, B, r, margin = 0) => {
    if (!boxesMeet(A, B, r, null, margin)) return false;
    for (const a of A.pieces) {
        for (const b of B.pieces) {
            if (boxesMeet(a, b, r, null, margin) && gap(a, b, r).d <= margin) return true;
        }
    }
    return false;
};

/** Deepest push needed to separate two colliders, or null when they don't overlap. */
const separate = (A, B, r) => {
    if (!boxesMeet(A, B, r, null, 0)) return null;
    let best = null;
    for (const a of A.pieces) {
        for (const b of B.pieces) {
            if (!boxesMeet(a, b, r, null, 0)) continue;
            const g = gap(a, b, r);
            if (g.d > 0) continue;
            const e = unstick(a, b, r, g);
            if (!best || e.depth > best.depth) best = e;
        }
    }
    return best;
};

export {
    IDENTITY,
    POINT,
    SKIN,
    add,
    apply,
    boxesMeet,
    colliderOf,
    cross,
    dot,
    faceNormal,
    gap,
    hitboxCollider,
    length,
    normalize,
    rad,
    rotation,
    scale,
    separate,
    sub,
    sweep,
    touches,
    triangulate
};
