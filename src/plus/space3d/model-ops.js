/**
 * Things you do with whole parts of a model: join them, cut one with another, mirror them, make their size
 * permanent. Each takes parts and gives new ones back.
 */
import {apply, rotation} from './math';
import {copyPart, toPoly} from './model';
import {meshWith, seenFrom} from './modifiers';
import {combine} from './boolean';
import {addFace, colorOf, count, flip, tidy} from './poly';
import {separate} from './poly-tools';

/** A part as an editable mesh with its modifiers made permanent. */
const solid = (part, model) => {
    const p = toPoly(part);
    return Object.assign({}, p, {mesh: meshWith(p, model), mods: []});
};

/** One part out of several: the others melt into the first (they stay separate surfaces). */
const joinParts = (active, others, model) => {
    const base = solid(active, model);
    const mesh = {v: base.mesh.v.slice(), f: []};
    base.mesh.f.forEach((f, k) => addFace(mesh, f.slice(), colorOf(base.mesh, k)));
    others.forEach(o => {
        const p = solid(o, model);
        const seen = seenFrom(p.mesh, p, base);
        const from = count(mesh);
        mesh.v.push(...seen.v);
        seen.f.forEach((f, k) => addFace(mesh, f.map(i => i + from),
            colorOf(p.mesh, k) || (p.color === base.color ? null : p.color)));
    });
    return Object.assign({}, base, {mesh});
};

/** Cut the others out of a part ('cut'), melt them in ('join') or keep what they share ('overlap'). */
const combineParts = (active, others, model, op) => {
    const base = solid(active, model);
    const mesh = others.reduce((m, o) => {
        const p = solid(o, model);
        return combine(m, seenFrom(p.mesh, p, base), op, p.color);
    }, base.mesh);
    if (!mesh.f.length) throw new Error('Nothing would be left. Do the parts touch each other?');
    return Object.assign({}, base, {mesh: tidy(mesh).mesh});
};

const swapSide = name => name.replace(/\b(left|right)\b/gi, w => {
    const to = /left/i.test(w) ? 'right' : 'left';
    return w[0] === w[0].toUpperCase() ? to[0].toUpperCase() + to.slice(1) : to;
});
const swapRole = role => {
    if (/L$/.test(role)) return role.replace(/L$/, 'R');
    return role.replace(/R$/, 'L');
};

/** A part on the other side of the middle. */
const mirrorPart = (part, model) => {
    const named = swapSide(part.name);
    const patch = {name: named === part.name ? `${part.name} mirror` : named,
        x: -part.x,
        yaw: -part.yaw,
        roll: -part.roll};
    if (part.role) patch.role = swapRole(part.role);
    if (part.joint) {
        const up = model.parts.find(p => p.id === part.joint.parent);
        const twin = up && up.role && model.parts.find(p => p.role === swapRole(up.role));
        patch.joint = Object.assign({}, part.joint, {x: -part.joint.x, parent: twin ? twin.id : part.joint.parent});
    }
    if (part.kind === 'poly') {
        const mesh = meshWith(part, model);
        const turned = {v: mesh.v.map((n, i) => (i % 3 === 0 ? -n : n)), f: mesh.f};
        if (mesh.c) turned.c = mesh.c;
        patch.mesh = flip(turned);
        patch.mods = [];
    }
    return copyPart(part, patch);
};

/** Make a part's rotation and size part of its mesh (so it's 100% and straight again). */
const bakePart = part => {
    const p = toPoly(part);
    const r = rotation(p.yaw, p.pitch, p.roll);
    const v = [];
    for (let i = 0; i < p.mesh.v.length; i += 3) {
        v.push(...apply(r, [p.mesh.v[i] * p.sx / 100, p.mesh.v[i + 1] * p.sy / 100, p.mesh.v[i + 2] * p.sz / 100])
            .map(n => Math.round(n * 1000) / 1000));
    }
    const mesh = {v, f: p.mesh.f};
    if (p.mesh.c) mesh.c = p.mesh.c;
    return Object.assign({}, p, {mesh, yaw: 0, pitch: 0, roll: 0, sx: 100, sy: 100, sz: 100});
};

/** Split the picked faces off into a part of their own: [what stays, the new part]. */
const splitPart = (part, faces) => {
    const {picked, rest} = separate(part.mesh, faces);
    return [Object.assign({}, part, {mesh: rest}), copyPart(part, {name: `${part.name} piece`, mesh: picked})];
};

export {bakePart, combineParts, joinParts, mirrorPart, solid, splitPart};
