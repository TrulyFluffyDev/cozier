/**
 * Outlines of what really collides: an object's body hitbox (green) and its named hitboxes (orange).
 * Built from the same pieces the physics uses, so what you see is exactly what is hit.
 */
import * as THREE from 'three';
import {ConvexGeometry} from 'three/examples/jsm/geometries/ConvexGeometry.js';

import {collider} from './physics';
import {hitboxCollider} from './collide';

const BODY_COLOR = 0x3ddc84;
const NAMED_COLOR = 0xff9d2e;

const unit = {};
const unitLines = (kind, make) => {
    if (!unit[kind]) unit[kind] = new THREE.EdgesGeometry(make(), 12);
    return unit[kind];
};

const pieceGeometry = p => {
    if (p.kind === 'box') return unitLines('box', () => new THREE.BoxGeometry(100, 100, 100));
    if (p.kind === 'cylinder') return unitLines('cylinder', () => new THREE.CylinderGeometry(50, 50, 100, 16));
    if (p.kind === 'cone') return unitLines('cone', () => new THREE.ConeGeometry(50, 100, 16));
    if (p.kind === 'round') {
        return new THREE.EdgesGeometry(p.l ? new THREE.CapsuleGeometry(p.r, p.l * 2, 4, 12) :
            new THREE.SphereGeometry(p.r, 16, 8), 1);
    }
    const pts = [];
    for (let i = 0; i < p.pts.length; i += 3) pts.push(new THREE.Vector3(p.pts[i], p.pts[i + 1], p.pts[i + 2]));
    const ring = pts.length < 5 && pts.every(v => Math.abs(v.y - pts[0].y) < 1e-6);
    if (ring) return new THREE.BufferGeometry().setFromPoints(pts.flatMap((v, i) => [v, pts[(i + 1) % pts.length]]));
    try {
        return new THREE.EdgesGeometry(new ConvexGeometry(pts), 1);
    } catch (e) {
        return new THREE.BufferGeometry().setFromPoints(pts);
    }
};

const shared = g => Object.values(unit).includes(g);

const buildLines = (col, color) => {
    const group = new THREE.Group();
    const material = new THREE.LineBasicMaterial({color, depthTest: false, transparent: true, opacity: 0.9});
    const flat = [];
    col.pieces.forEach(p => {
        if (p.flat) {
            for (let i = 0; i < 3; i++) {
                const j = (i + 1) % 3;
                flat.push(p.pts[i * 3], p.pts[(i * 3) + 1], p.pts[(i * 3) + 2],
                    p.pts[j * 3], p.pts[(j * 3) + 1], p.pts[(j * 3) + 2]);
            }
            return;
        }
        const line = new THREE.LineSegments(pieceGeometry(p), material);
        const m = p.m;
        line.matrixAutoUpdate = false;
        line.matrix.set(m[0], m[1], m[2], p.c[0], m[3], m[4], m[5], p.c[1], m[6], m[7], m[8], p.c[2], 0, 0, 0, 1);
        group.add(line);
    });
    if (flat.length) {
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(flat, 3));
        group.add(new THREE.LineSegments(g, material));
    }
    group.children.forEach(c => {
        c.renderOrder = 9;
        c.raycast = () => {};
    });
    return group;
};

const disposeLines = group => {
    group.traverse(c => {
        if (!c.isLineSegments) return;
        if (!shared(c.geometry)) c.geometry.dispose();
        c.material.dispose();
    });
};

class HitLines {
    constructor (scene) {
        this.scene = scene;
        this.entries = new Map();
    }

    /**
     * Show the outlines of some objects.
     * @param {Array<RenderedTarget>} targets which objects
     * @return {boolean} whether anything changed
     */
    show (targets) {
        let changed = false;
        const keep = new Set(targets);
        this.entries.forEach((e, t) => {
            if (keep.has(t)) return;
            this.scene.remove(e.group);
            disposeLines(e.group);
            this.entries.delete(t);
            changed = true;
        });
        targets.forEach(t => {
            const o = t.cozier3d;
            const col = collider(t);
            let e = this.entries.get(t);
            const turn = `${o.yaw}|${o.pitch}|${o.roll}`;
            if (!e || e.col !== col || e.boxes !== o.hitboxes || (o.hitboxes && e.turn !== turn)) {
                if (e) {
                    this.scene.remove(e.group);
                    disposeLines(e.group);
                }
                const group = new THREE.Group();
                if (o.body !== 'none') group.add(buildLines(col, BODY_COLOR));
                Object.values(o.hitboxes || {}).forEach(h => {
                    group.add(buildLines(hitboxCollider(o, h), NAMED_COLOR));
                });
                e = {group, col, boxes: o.hitboxes, turn};
                this.entries.set(t, e);
                this.scene.add(group);
                changed = true;
            }
            const p = e.group.position;
            if (p.x !== o.x || p.y !== o.y || p.z !== o.z) {
                p.set(o.x, o.y, o.z);
                changed = true;
            }
        });
        return changed;
    }
}

export default HitLines;
