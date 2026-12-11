/**
 * How much every point of a part goes along with each bone (its weights). Worked out from how close the bones are, or
 * painted: then `part.skin.w = {boneId: [weight of every point]}`. No three.js here.
 */
import {add, apply, dot, length, rotation, scale, scaled, sub} from './math';
import {meshWith, mirrorAxes} from './modifiers';

const PER_POINT = 4; // what graphics cards take

/** The points of a mesh placed like a part, as one flat list in the model's space. */
const pointsOf = (part, mesh) => {
    const m = scaled(rotation(part.yaw, part.pitch, part.roll), part.sx / 100, part.sy / 100, part.sz / 100);
    const out = new Float32Array(mesh.v.length);
    for (let i = 0; i < mesh.v.length; i += 3) {
        const p = apply(m, [mesh.v[i], mesh.v[i + 1], mesh.v[i + 2]]);
        out[i] = p[0] + part.x;
        out[i + 1] = p[1] + part.y;
        out[i + 2] = p[2] + part.z;
    }
    return out;
};

const distance = (p, a, way, size) => {
    const along = size > 0 ? Math.max(0, Math.min(1, dot(sub(p, a), way) / size)) : 0;
    return length(sub(p, add(a, scale(way, along))));
};

/**
 * Weights from how close the bones are. Each point belongs to the closest bone; near a joint it's shared with the
 * bone on the other side of that joint. Never with others, so legs don't pull on each other.
 * @param {Float32Array} points flat list
 * @param {object[]} bones the model's bones
 * @param {number} soft 0 (bends like paper) to 100
 * @return {{index: Uint16Array, weight: Float32Array}} four bones (their place in the list) and weights for every point
 */
const autoWeights = (points, bones, soft) => {
    const n = points.length / 3;
    const index = new Uint16Array(n * PER_POINT);
    const weight = new Float32Array(n * PER_POINT);
    const place = new Map(bones.map((b, i) => [b.id, i]));
    const lines = bones.map(b => {
        const head = [b.joint.x, b.joint.y, b.joint.z];
        const way = sub(b.tip, head);
        return {still: b.still, head, way, size: dot(way, way), long: length(way), near: []};
    });
    if (lines.every(l => l.still)) {
        for (let i = 0; i < n; i++) weight[i * PER_POINT] = 1;
        return {index, weight};
    }
    bones.forEach((b, i) => {
        const up = place.get(b.joint.parent);
        if (up === undefined || lines[i].still || lines[up].still) return;
        lines[i].near.push(up);
        lines[up].near.push(i);
    });
    for (let i = 0; i < n; i++) {
        const p = [points[i * 3], points[(i * 3) + 1], points[(i * 3) + 2]];
        const far = lines.map(l => (l.still ? Infinity : distance(p, l.head, l.way, l.size)));
        let best = 0;
        for (let k = 1; k < far.length; k++) if (far[k] < far[best]) best = k;
        const found = [[best, 1]];
        lines[best].near.forEach(k => {
            const width = (soft / 100) * 0.5 * Math.min(lines[best].long, lines[k].long);
            const x = 1 - ((far[k] - far[best]) / Math.max(0.001, width));
            if (x > 0) found.push([k, x * x * (3 - (2 * x))]);
        });
        if (found.length > PER_POINT) found.sort((a, b) => b[1] - a[1]).length = PER_POINT;
        const total = found.reduce((sum, f) => sum + f[1], 0);
        found.forEach(([k, w], j) => {
            index[(i * PER_POINT) + j] = k;
            weight[(i * PER_POINT) + j] = w / total;
        });
    }
    return {index, weight};
};

/** As lists to paint on: {boneId: [weight of every point]}. */
const toLists = ({index, weight}, bones) => {
    const n = index.length / PER_POINT;
    const lists = {};
    for (let i = 0; i < index.length; i++) {
        if (!weight[i]) continue;
        const {id} = bones[index[i]];
        if (!lists[id]) lists[id] = new Array(n).fill(0);
        lists[id][Math.floor(i / PER_POINT)] = Math.round(weight[i] * 1000) / 1000;
    }
    return lists;
};

/** The strongest four of every point from painted lists. Points nobody painted take `rest`. */
const fromLists = (lists, bones, rest, n) => {
    const index = new Uint16Array(n * PER_POINT);
    const weight = new Float32Array(n * PER_POINT);
    const used = bones.map((b, k) => [k, lists[b.id]]).filter(([, l]) => l);
    for (let i = 0; i < n; i++) {
        const found = used.map(([k, l]) => [k, l[i] || 0]).filter(f => f[1] > 0.001)
            .sort((a, b) => b[1] - a[1])
            .slice(0, PER_POINT);
        const total = found.reduce((sum, f) => sum + f[1], 0);
        for (let j = 0; j < PER_POINT; j++) {
            const to = (i * PER_POINT) + j;
            if (total) {
                index[to] = found[j] ? found[j][0] : 0;
                weight[to] = found[j] ? found[j][1] / total : 0;
            } else {
                index[to] = rest.index[to];
                weight[to] = rest.weight[to];
            }
        }
    }
    return {index, weight};
};

/** Painted weights for other points, taken from the closest old ones. `sides` mirrors some: [{axis, twin}]. */
const spread = (lists, from, to, sides = []) => {
    const ids = Object.keys(lists);
    const places = [];
    for (let i = 0; i < from.length; i += 3) {
        const p = [from[i], from[i + 1], from[i + 2]];
        places.push({p, i: i / 3, twin: null});
        sides.forEach(({axis, twin}) => {
            const q = p.slice();
            q[axis] = -q[axis];
            places.push({p: q, i: i / 3, twin});
        });
    }
    const out = {};
    const n = to.length / 3;
    for (let i = 0; i < n; i++) {
        const near = [];
        places.forEach(place => {
            const d = ((place.p[0] - to[i * 3]) ** 2) + ((place.p[1] - to[(i * 3) + 1]) ** 2) + ((place.p[2] - to[(i * 3) + 2]) ** 2);
            if (near.length < 3 || d < near[near.length - 1].d) {
                near.push({d, place});
                near.sort((a, b) => a.d - b.d);
                if (near.length > 3) near.pop();
            }
        });
        const pull = near.map(x => 1 / (x.d + 1e-6));
        const total = pull.reduce((a, b) => a + b, 0);
        near.forEach(({place}, k) => ids.forEach(id => {
            const w = lists[id][place.i];
            if (!w) return;
            const bone = place.twin ? place.twin(id) : id;
            if (!out[bone]) out[bone] = new Array(n).fill(0);
            out[bone][i] += w * pull[k] / total;
        }));
    }
    return out;
};

const known = new WeakMap(); // part -> {bones, mesh, weights}

/**
 * The weights of a part as it's drawn, with its modifiers.
 * @param {object} part a part with `skin`
 * @param {object} model its model
 * @param {function(string): string} twin the bone on the other side (its id), for mirrored halves
 * @return {{index: Uint16Array, weight: Float32Array}} for every point of meshWith(part, model)
 */
const weightsOf = (part, model, twin) => {
    const mesh = meshWith(part, model);
    const old = known.get(part);
    if (old && old.bones === model.bones && old.mesh === mesh) return old.weights;
    const points = pointsOf(part, mesh);
    let weights = autoWeights(points, model.bones, part.skin.soft);
    if (part.skin.w) {
        const same = mesh === part.mesh;
        const sides = same ? [] : mirrorAxes(part).map(axis => ({axis, twin: axis === 0 ? twin : id => id}));
        const lists = same ? part.skin.w : spread(part.skin.w, part.mesh.v, mesh.v, sides);
        weights = fromLists(lists, model.bones, weights, points.length / 3);
    }
    known.set(part, {bones: model.bones, mesh, weights});
    return weights;
};

/**
 * Paint: more or less of a bone on some points. The other bones of a point give or take what's left.
 * @param {object} lists {boneId: [weight of every point]}
 * @param {string} bone what's painted
 * @param {Map<number, number>} dab how strong it is on each point, 0 to 1
 * @param {string} mode 'add', 'remove' or 'smooth'
 * @param {number[][]} [near] for 'smooth': the neighbors of every point
 * @return {object} new lists
 */
const paintWeights = (lists, bone, dab, mode, near) => {
    const n = (Object.values(lists)[0] || []).length;
    const next = {};
    Object.keys(lists).forEach(id => {
        next[id] = lists[id].slice();
    });
    if (!next[bone]) next[bone] = new Array(n).fill(0);
    const ids = Object.keys(next);
    dab.forEach((k, i) => {
        if (mode === 'smooth') {
            const around = near[i] || [];
            if (!around.length) return;
            ids.forEach(id => {
                const mean = around.reduce((sum, j) => sum + (lists[id] ? lists[id][j] : 0), 0) / around.length;
                next[id][i] += (mean - next[id][i]) * k;
            });
            return;
        }
        const before = next[bone][i];
        const after = Math.max(0, Math.min(1, before + (mode === 'remove' ? -k : k)));
        const rest = ids.reduce((sum, id) => sum + (id === bone ? 0 : next[id][i]), 0);
        // Nothing else holds this point: it can't be let go
        if (rest < 0.001 && after < 1) return;
        next[bone][i] = after;
        ids.forEach(id => {
            if (id !== bone) next[id][i] *= (1 - after) / rest;
        });
    });
    ids.forEach(id => dab.forEach((k, i) => {
        next[id][i] = Math.round(next[id][i] * 1000) / 1000;
    }));
    return next;
};

/** After a mesh got other points: its painted weights for the new ones. */
const keepPaint = (part, mesh) => {
    if (!part.skin || !part.skin.w || mesh.v.length === part.mesh.v.length) return part.skin;
    return Object.assign({}, part.skin, {w: spread(part.skin.w, part.mesh.v, mesh.v)});
};

export {PER_POINT, autoWeights, keepPaint, paintWeights, pointsOf, spread, toLists, weightsOf};
