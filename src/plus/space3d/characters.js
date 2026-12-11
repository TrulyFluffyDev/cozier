/**
 * Low-poly characters to start from. Each one is an ordinary model: parts you can reshape, recolor or delete, already
 * connected with joints, so every ready-made animation works on them. They look away from you (-z), like all objects.
 */
import {count, primitive, push} from './poly';
import {connect} from './rig';

let nextId = 1;
const partId = () => `b${Date.now().toString(36)}${(nextId++).toString(36)}`;

/** A tube through rings, top to bottom: [height, half width, half depth, sideways, back]. */
const tube = (rings, n = 8) => {
    const mesh = {v: [], f: []};
    const k = 1 / Math.cos(Math.PI / n); // flat sides reach the full width
    const all = rings.map(([y, w, d, x = 0, z = 0]) => {
        const ring = [];
        for (let i = 0; i < n; i++) {
            const a = (i + 0.5) / n * Math.PI * 2;
            ring.push(push(mesh, [(Math.sin(a) * w * k) + x, y, (Math.cos(a) * d * k) + z]));
        }
        return ring;
    });
    for (let r = 0; r < all.length - 1; r++) {
        for (let i = 0; i < n; i++) {
            const j = (i + 1) % n;
            mesh.f.push([all[r][i], all[r + 1][i], all[r + 1][j], all[r][j]]);
        }
    }
    mesh.f.push(all[0].slice());
    mesh.f.push(all[all.length - 1].slice().reverse());
    return mesh;
};

const block = (w, h, d, x = 0, y = 0, z = 0) => {
    const mesh = primitive('box');
    mesh.v = mesh.v.map((v, i) => (v * [w, h, d][i % 3] / 100) + [x, y, z][i % 3]);
    return mesh;
};

const boxOf = mesh => {
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    mesh.v.forEach((v, i) => {
        min[i % 3] = Math.min(min[i % 3], v);
        max[i % 3] = Math.max(max[i % 3], v);
    });
    return {min, max};
};

/** A part from a mesh drawn where it goes: its position becomes its middle. */
const part = (name, role, color, mesh, more) => {
    const {min, max} = boxOf(mesh);
    const c = min.map((v, i) => Math.round((v + max[i]) / 2 * 10) / 10);
    return Object.assign({id: partId(),
        kind: 'poly',
        name,
        role,
        color,
        material: 'soft',
        smooth: false,
        mesh: {v: mesh.v.map((v, i) => Math.round((v - c[i % 3]) * 1000) / 1000), f: mesh.f},
        x: c[0],
        y: c[1],
        z: c[2],
        yaw: 0,
        pitch: 0,
        roll: 0,
        sx: 100,
        sy: 100,
        sz: 100}, more);
};

/** The same thing on both sides. Left is -x. */
const both = make => [make('L', 'Left', -1), make('R', 'Right', 1)].reduce((a, b) => a.concat(b), []);

const GLOW = {material: 'glow'};

const person = ({skin = '#e8b48c', hair = '#5a3a2a', shirt = '#4a86d8', pants = '#3b4358', shoes = '#2a2d36'} = {}) => [
    part('Hips', 'hips', pants, tube([[95, 14.5, 9], [84, 16.5, 10], [78, 14, 9]])),
    part('Body', 'torso', shirt, tube([[143, 8, 6], [140, 18, 9], [126, 20, 11], [108, 15.5, 9.5], [93, 15, 9.5]])),
    part('Head', 'head', skin, tube([[182, 8, 8.5, 0, 1], [177, 14, 14.5], [164, 16, 16], [154, 13.5, 14, 0, -1],
        [147, 7, 8, 0, -2], [146.5, 5, 5], [140, 5, 5]])),
    part('Hair', '', hair, tube([[188, 8, 9, 0, 2], [183, 16, 16.5, 0, 1], [173, 18, 18.5, 0, 2], [167, 17, 10, 0, 10],
        [156, 14, 7, 0, 12], [151, 9, 4, 0, 13]])),
    ...both((s, side, k) => [
        part(`${side} eye`, '', '#23262f', block(3.4, 6, 1.6, 6.2 * k, 166, -16.2)),
        part(`${side} arm`, `arm${s}`, shirt, tube([[141, 4, 4.5, 23.5 * k], [137, 6.6, 6.8, 25.5 * k], [122, 5.6, 6, 26 * k],
            [111, 4.6, 5, 26 * k]], 6)),
        part(`${side} forearm`, `fore${s}`, skin, tube([[113, 4, 4.3, 26 * k], [105, 4.8, 5, 26 * k], [87, 3.3, 3.5, 26 * k]], 6)),
        part(`${side} hand`, `hand${s}`, skin, tube([[89, 3, 3.4, 26 * k], [83, 4, 5, 26 * k, -0.5], [75, 3.4, 4.4, 26 * k, -1],
            [72, 2, 3, 26 * k, -1]], 6)),
        part(`${side} leg`, `leg${s}`, pants, tube([[87, 7.4, 8, 8.6 * k], [72, 8, 8.6, 9 * k], [47, 5.6, 6.2, 9 * k]], 6)),
        part(`${side} shin`, `shin${s}`, pants, tube([[50, 5.4, 6, 9 * k], [40, 6, 6.8, 9 * k, 1], [11, 4, 4.4, 9 * k, 1]], 6)),
        part(`${side} foot`, `foot${s}`, shoes, tube([[13, 4.6, 5.4, 9 * k, 0.5], [8, 5.8, 10, 9 * k, -4], [0, 6.4, 12, 9 * k, -5]], 6))
    ])
];

const blocky = () => [
    part('Body', 'torso', '#49b06d', block(40, 44, 20, 0, 92, 0)),
    part('Hips', 'hips', '#4a5270', block(40, 12, 20, 0, 66, 0)),
    part('Head', 'head', '#f0c39a', block(34, 34, 34, 0, 132, 0)),
    part('Hair', '', '#3d2c25', block(37, 14, 37, 0, 147, 1)),
    ...both((s, side, k) => [
        part(`${side} eye`, '', '#23262f', block(5, 8, 2, 8 * k, 132, -17.4)),
        part(`${side} arm`, `arm${s}`, '#49b06d', block(13, 26, 15, 27.5 * k, 100, 0)),
        part(`${side} forearm`, `fore${s}`, '#f0c39a', block(12, 24, 14, 27.5 * k, 76, 0)),
        part(`${side} leg`, `leg${s}`, '#4a5270', block(17, 32, 18, 10.5 * k, 46, 0)),
        part(`${side} shin`, `shin${s}`, '#4a5270', block(16, 24, 17, 10.5 * k, 20, 0)),
        part(`${side} foot`, `foot${s}`, '#2a2d36', block(17, 9, 24, 10.5 * k, 4.5, -3))
    ])
];

const robot = () => [
    part('Hips', 'hips', '#5b6475', tube([[84, 12, 9], [74, 16, 11], [68, 12, 9]])),
    part('Body', 'torso', '#c9502f', tube([[140, 14, 10], [134, 24, 14], [112, 22, 14], [88, 12, 9], [82, 9, 8]])),
    part('Chest light', '', '#ffd36b', tube([[126, 6, 1.5, 0, -14.5], [114, 6, 1.5, 0, -14.5]], 4), GLOW),
    part('Head', 'head', '#8b95a8', tube([[176, 9, 9], [171, 14, 13], [154, 15, 14], [147, 9, 9], [140, 5, 5]])),
    part('Eye', '', '#ff5a3c', block(20, 4.5, 3, 0, 163, -14), GLOW),
    part('Antenna', '', '#5b6475', tube([[192, 1.2, 1.2, 9, 4], [172, 1.6, 1.6, 9, 4]], 4)),
    ...both((s, side, k) => [
        part(`${side} shoulder`, `arm${s}`, '#c9502f', tube([[142, 5, 6, 30 * k], [136, 9.5, 10, 31 * k], [124, 8, 9, 32 * k],
            [108, 4.5, 4.5, 32 * k]], 6)),
        part(`${side} forearm`, `fore${s}`, '#8b95a8', tube([[112, 4.5, 4.5, 32 * k], [100, 7, 7.5, 32 * k], [78, 6, 6.5, 32 * k]], 6)),
        part(`${side} hand`, `hand${s}`, '#3c4252', tube([[79, 4, 4, 32 * k], [70, 5.5, 6, 32 * k, -1], [64, 3, 4, 32 * k, -2]], 4)),
        part(`${side} leg`, `leg${s}`, '#8b95a8', tube([[78, 6.5, 7, 10 * k], [62, 7, 7.5, 11 * k], [42, 4.6, 5, 11 * k]], 6)),
        part(`${side} shin`, `shin${s}`, '#c9502f', tube([[46, 5, 5.5, 11 * k], [32, 7.5, 8.5, 11 * k, 1], [12, 5, 5.5, 11 * k]], 6)),
        part(`${side} foot`, `foot${s}`, '#3c4252', tube([[13, 5, 6, 11 * k], [7, 7.5, 12, 11 * k, -3], [0, 8.5, 14, 11 * k, -4]], 6))
    ])
];

const animal = () => {
    const lying = mesh => Object.assign({}, mesh, {v: mesh.v.map((_, i) => {
        // Tubes are made standing: lay them down so their top looks forward
        const n = i - (i % 3);
        return [mesh.v[n], mesh.v[n + 2], -mesh.v[n + 1]][i % 3];
    })});
    const at = (mesh, y) => Object.assign({}, mesh, {v: mesh.v.map((v, i) => (i % 3 === 1 ? v + y : v))});
    return [
        part('Body', 'torso', '#c98a4b', at(lying(tube([[40, 10, 10], [32, 15, 16], [4, 14, 14.5], [-26, 14, 15], [-38, 9, 10]])), 62)),
        part('Head', 'head', '#c98a4b', at(lying(tube([[75, 5, 5, 0, -5], [60, 8, 7, 0, -4], [57, 13, 13], [40, 13, 13], [33, 8, 8, 0, -4]])), 88)),
        part('Nose', '', '#2b2422', block(6, 5, 4, 0, 85, -75)),
        part('Tail', 'tail', '#a96f38', at(lying(tube([[-32, 5, 5], [-50, 4.5, 4.5, 0, 8], [-66, 2, 2, 0, 18]], 6)), 68)),
        ...both((s, side, k) => [
            part(`${side} eye`, '', '#23262f', block(2, 5, 4, 12.6 * k, 92, -50)),
            part(`${side} ear`, '', '#a96f38', tube([[116, 1.5, 1.5, 9 * k, -40], [100, 5, 3, 8 * k, -42], [98, 4, 2.5, 8 * k, -42]], 4)),
            part(`${side} front leg`, `leg${s}`, '#c98a4b', tube([[60, 6, 7, 9 * k, -28], [30, 4.2, 4.8, 9.5 * k, -28],
                [7, 4, 4.4, 9.5 * k, -28], [0, 5.2, 7, 9.5 * k, -30]], 6)),
            part(`${side} back leg`, `legB${s}`, '#c98a4b', tube([[62, 6.5, 8.5, 9 * k, 28], [32, 4.4, 5.2, 9.5 * k, 31],
                [7, 4, 4.4, 9.5 * k, 30], [0, 5.2, 7, 9.5 * k, 28]], 6))
        ])
    ];
};

const slime = () => [
    part('Body', 'torso', '#5fc9a0', tube([[78, 12, 12], [70, 30, 28], [48, 42, 39], [20, 50, 46], [4, 52, 48], [0, 46, 42]], 10)),
    part('Mouth', '', '#23423a', block(16, 4, 3, 0, 34, -43)),
    ...both((s, side, k) => [
        part(`${side} eye`, '', '#1f2b2a', tube([[58, 4, 2.5, 14 * k, -37.5], [52, 5.5, 3, 14 * k, -39], [44, 4, 2.5, 14 * k, -41]], 6))
    ])
];

const CHARACTERS = {
    person: {name: 'Person', make: person},
    blocky: {name: 'Blocky person', make: blocky},
    robot: {name: 'Robot', make: robot},
    animal: {name: 'Four-legged animal', make: animal},
    slime: {name: 'Slime', make: slime}
};

/** Body parts on their own, to build your own character from. */
const BODY_PARTS = {Head: ['Head'],
    Hair: ['Hair'],
    Eyes: ['Left eye', 'Right eye'],
    Body: ['Body', 'Hips'],
    Arm: ['Right arm', 'Right forearm', 'Right hand'],
    Leg: ['Right leg', 'Right shin', 'Right foot']};

const placed = p => {
    const {min, max} = boxOf(p.mesh);
    const at = [p.x, p.y, p.z];
    return {min: min.map((v, i) => v + at[i]), max: max.map((v, i) => v + at[i])};
};

/**
 * Make a character's model.
 * @param {string} kind key of CHARACTERS
 * @param {object} colors colors to use instead of the usual ones (person only)
 * @return {object} the model
 */
const makeCharacter = (kind, colors) => {
    const model = {rev: 1, parts: CHARACTERS[kind].make(colors)};
    const boxes = new Map(model.parts.map(p => [p.id, placed(p)]));
    const all = Array.from(boxes.values());
    const min = [0, 1, 2].map(a => Math.min(...all.map(b => b.min[a])));
    const max = [0, 1, 2].map(a => Math.max(...all.map(b => b.max[a])));
    const round = v => Math.round(v * 100) / 100;
    model.size = min.map((v, i) => round(max[i] - v));
    model.center = min.map((v, i) => round((v + max[i]) / 2));
    model.parts = connect(model, boxes);
    return model;
};

/** The parts of one body part, with colors of the person they come from. */
const makeBodyPart = name => {
    const parts = person().filter(p => BODY_PARTS[name].includes(p.name));
    return parts;
};

const facesOf = model => model.parts.reduce((n, p) => n + (p.mesh ? p.mesh.f.length : 0), 0);

export {BODY_PARTS, CHARACTERS, block, count, facesOf, makeBodyPart, makeCharacter, part, tube};
