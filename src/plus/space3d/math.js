/**
 * Vector and polygon math shared by the 3D editor, physics and modeling tools (no three.js).
 */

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

/** [tilt, direction, roll] in degrees of a turn made by `rotation`. */
const anglesOf = m => [Math.asin(Math.max(-1, Math.min(1, -m[5]))), -Math.atan2(m[2], m[8]), -Math.atan2(m[3], m[4])]
    .map(v => v * 180 / Math.PI);

const inverse = m => {
    const c = [(m[4] * m[8]) - (m[5] * m[7]), (m[5] * m[6]) - (m[3] * m[8]), (m[3] * m[7]) - (m[4] * m[6])];
    const d = (m[0] * c[0]) + (m[1] * c[1]) + (m[2] * c[2]);
    if (Math.abs(d) < 1e-12) return [1, 0, 0, 0, 1, 0, 0, 0, 1];
    return [c[0], (m[2] * m[7]) - (m[1] * m[8]), (m[1] * m[5]) - (m[2] * m[4]),
        c[1], (m[0] * m[8]) - (m[2] * m[6]), (m[2] * m[3]) - (m[0] * m[5]),
        c[2], (m[1] * m[6]) - (m[0] * m[7]), (m[0] * m[4]) - (m[1] * m[3])].map(v => v / d);
};

/* ---------- Polygons ---------- */

/** Which way a face points (counter-clockwise corners face you). */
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

export {anglesOf, inverse, add, apply, cross, dot, faceNormal, length, mul, normalize, rad, rotation, scale, scaled, sub, triangulate};
