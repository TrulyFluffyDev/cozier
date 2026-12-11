/**
 * Reaching (IK): the bones above a hand or a foot bend so it gets where you put it. Only points and turns here, no
 * three.js and no models.
 */
import {add, cross, dot, length, mul, normalize, scale, sub} from './math';

/** The shortest turn from one direction to another. */
const turnBetween = (from, to) => {
    const a = normalize(from);
    const b = normalize(to);
    const c = dot(a, b);
    if (c < -0.99999) {
        // Exactly the other way: half a turn around anything sideways
        const n = normalize(cross(a, Math.abs(a[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]));
        return [0, 1, 2].reduce((m, i) => m.concat([0, 1, 2].map(j => (2 * n[i] * n[j]) - (i === j ? 1 : 0))), []);
    }
    const [x, y, z] = cross(a, b);
    const k = [0, -z, y, z, 0, -x, -y, x, 0];
    const kk = mul(k, k);
    return [1, 0, 0, 0, 1, 0, 0, 0, 1].map((v, i) => v + k[i] + (kk[i] / (1 + c)));
};

/** The part of v that points away from a line. */
const beside = (v, way) => sub(v, scale(way, dot(v, way)));

/**
 * Bend a chain of points so its end gets to a place. The first one stays, and so does the distance between them.
 * @param {number[][]} points from the shoulder to the hand
 * @param {number[]} target where the last one should be (it gets as close as it can)
 * @param {?number[]} hint which way the middle goes: used when the chain is straight, or always with `always`
 * @param {boolean} [always] bend that way even if the chain is bent already
 * @return {number[][]} the new points
 */
const bendChain = (points, target, hint, always) => {
    const n = points.length - 1;
    const sizes = points.slice(1).map((p, i) => length(sub(p, points[i])));
    const total = sizes.reduce((a, b) => a + b, 0);
    const start = points[0];
    const way = sub(target, start);
    const far = length(way);
    if (far < 1e-6 || total < 1e-6) return points;
    const dir = scale(way, 1 / far);
    if (far >= total * 0.9999) {
        let at = start;
        return [start].concat(sizes.map(l => (at = add(at, scale(dir, l)))));
    }
    // Which way it bends: as it's bent now, or the hint
    const reach = normalize(sub(points[n], start));
    let side = [0, 0, 0];
    points.slice(1, -1).forEach(p => {
        side = add(side, beside(sub(p, start), reach));
    });
    const bent = length(side) > total * 0.02;
    if (bent && !always) {
        // Turned along with the whole chain
        const turn = turnBetween(reach, dir);
        side = [0, 3, 6].map(k => dot([turn[k], turn[k + 1], turn[k + 2]], side));
    } else {
        side = hint || [0, 0, -1];
    }
    side = beside(side, dir);
    if (length(side) < 1e-4) side = beside(Math.abs(dir[1]) < 0.9 ? [0, 1, 0] : [0, 0, -1], dir);
    side = normalize(side);

    if (n === 2) {
        const [a, b] = sizes;
        const d = Math.max(Math.abs(a - b) + 1e-4, Math.min(far, total));
        const along = ((a * a) - (b * b) + (d * d)) / (2 * d);
        const out = Math.sqrt(Math.max(0, (a * a) - (along * along)));
        return [start, add(start, add(scale(dir, along), scale(side, out))), add(start, scale(dir, d))];
    }
    // Longer ones: pull from both ends until they meet
    let list = points.map((p, i) => add(add(start, scale(dir, far * i / n)),
        scale(side, total * 0.3 * Math.sin(Math.PI * i / n))));
    for (let round = 0; round < 24; round++) {
        list[n] = target;
        for (let i = n - 1; i >= 0; i--) {
            list[i] = add(list[i + 1], scale(normalize(sub(list[i], list[i + 1])), sizes[i]));
        }
        list[0] = start;
        for (let i = 1; i <= n; i++) {
            list[i] = add(list[i - 1], scale(normalize(sub(list[i], list[i - 1])), sizes[i - 1]));
        }
        if (length(sub(list[n], target)) < 0.01) break;
    }
    list = list.map(p => p.slice());
    return list;
};

export {bendChain, turnBetween};
