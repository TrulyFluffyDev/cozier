/**
 * Draws bones on top of the model, and finds the one under the mouse. Used by the Rig mode and the Animate tab. Two
 * looks (Settings menu): detailed, the way Blender does it (thick near the start, pointed at the end, round joints),
 * or simple lines.
 */
import * as THREE from 'three';
import {subscribe} from '../store';
import {boneLook} from './camera-preset';

const NORMAL = new THREE.Color('#a9b8cf');
const REACHES = new THREE.Color('#6fd08c');
const STILL = new THREE.Color('#7a8296');
const PICKED = new THREE.Color('#ffa53a');
const ENDS = 9; // pixels
const BODY = 8;

const ROUND = 12; // segments of a joint's circle

class BoneShapes extends THREE.Group {
    /** @param {Function} [onChange] called when they're drawn again by themselves (the look changed) */
    constructor (onChange) {
        super();
        this.look = boneLook();
        this.stop = subscribe(state => {
            if (state.boneLook === this.look) return;
            this.look = state.boneLook;
            if (this.last) this.draw(...this.last);
            if (onChange) onChange();
        });
        const look = {depthTest: false, transparent: true, toneMapped: false, vertexColors: true};
        this.body = new THREE.Mesh(new THREE.BufferGeometry(),
            new THREE.MeshBasicMaterial(Object.assign({opacity: 0.28, depthWrite: false}, look)));
        this.lines = new THREE.LineSegments(new THREE.BufferGeometry(),
            new THREE.LineBasicMaterial(Object.assign({opacity: 0.9}, look)));
        this.dots = new THREE.Points(new THREE.BufferGeometry(),
            new THREE.PointsMaterial(Object.assign({size: 6, sizeAttenuation: false}, look)));
        [this.body, this.lines, this.dots].forEach((o, i) => {
            o.renderOrder = 8 + i;
            o.frustumCulled = false;
            o.raycast = () => {};
            this.add(o);
        });
        this.list = [];
    }

    /**
     * @param {Array<{id: string, head: number[], tip: number[], reach: boolean, still: boolean}>} list bones
     * @param {string[]} picked ids of picked ones
     * @param {?string} end which end of the last picked one is picked: 'head' or 'tip'
     */
    draw (list, picked, end) {
        this.list = list;
        this.last = [list, picked, end];
        const simple = this.look === 'simple';
        this.body.visible = !simple;
        this.dots.material.size = simple ? 5 : 6;
        const faces = [];
        const faceColors = [];
        const lines = [];
        const lineColors = [];
        const dots = [];
        const dotColors = [];
        const [a, b, way, x, y] = Array.from({length: 5}, () => new THREE.Vector3());
        const active = picked[picked.length - 1];
        list.forEach(bone => {
            a.fromArray(bone.head);
            b.fromArray(bone.tip);
            way.subVectors(b, a);
            const size = way.length() || 1;
            const on = picked.includes(bone.id);
            let color = NORMAL;
            if (on) color = PICKED;
            else if (bone.reach) color = REACHES;
            else if (bone.still) color = STILL;
            x.set(0, 0, 1).cross(way);
            if (x.lengthSq() < 1e-6) x.set(1, 0, 0);
            x.normalize().multiplyScalar(Math.min(size * 0.1, 6));
            y.crossVectors(way, x).setLength(x.length());
            const paint = (n, into) => {
                for (let k = 0; k < n; k++) into.push(color.r, color.g, color.b);
            };
            if (simple) {
                lines.push(...a.toArray(), ...b.toArray());
                paint(2, lineColors);
            } else {
                // Round joints: three circles at each end
                const along = way.clone().setLength(x.length());
                [[a, 1], [b, 0.6]].forEach(([at, k]) => [[x, y], [x, along], [y, along]].forEach(([u, w]) => {
                    for (let i = 0; i < ROUND; i++) {
                        const t0 = i / ROUND * Math.PI * 2;
                        const t1 = (i + 1) / ROUND * Math.PI * 2;
                        const p = t => at.clone().addScaledVector(u, Math.cos(t) * k)
                            .addScaledVector(w, Math.sin(t) * k);
                        lines.push(...p(t0).toArray(), ...p(t1).toArray());
                        paint(2, lineColors);
                    }
                }));
            }
            const middle = a.clone().addScaledVector(way, 0.15);
            const ring = simple ? [] : [x, y, x.clone().negate(), y.clone().negate()].map(v => middle.clone().add(v));
            ring.forEach((p, i) => {
                const q = ring[(i + 1) % 4];
                faces.push(...a.toArray(), ...q.toArray(), ...p.toArray(), ...b.toArray(), ...p.toArray(), ...q.toArray());
                lines.push(...a.toArray(), ...p.toArray(), ...p.toArray(), ...b.toArray(), ...p.toArray(), ...q.toArray());
                for (let k = 0; k < 6; k++) {
                    faceColors.push(color.r, color.g, color.b);
                    lineColors.push(color.r, color.g, color.b);
                }
            });
            [['head', a], ['tip', b]].forEach(([name, p]) => {
                const here = bone.id === active && (!end || end === 'body' || end === name) ? PICKED : NORMAL;
                dots.push(...p.toArray());
                dotColors.push(here.r, here.g, here.b);
            });
        });
        const fill = (o, position, color) => {
            o.geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
            o.geometry.setAttribute('color', new THREE.Float32BufferAttribute(color, 3));
        };
        fill(this.body, faces, faceColors);
        fill(this.lines, lines, lineColors);
        fill(this.dots, dots, dotColors);
    }

    /**
     * The bone at a place on the screen.
     * @param {THREE.Camera} camera the camera
     * @param {DOMRect} rect where the picture is on the page
     * @param {number} px where on the page
     * @param {number} py where on the page
     * @return {?{id: string, end: string}} the bone, and 'head', 'tip' or 'body'
     */
    pick (camera, rect, px, py) {
        const v = new THREE.Vector3();
        const onScreen = p => {
            v.fromArray(p).applyMatrix4(this.matrixWorld)
                .project(camera);
            return [rect.left + ((v.x + 1) / 2 * rect.width), rect.top + ((1 - v.y) / 2 * rect.height)];
        };
        let best = null;
        let least = Infinity;
        this.list.forEach(bone => {
            const a = onScreen(bone.head);
            const b = onScreen(bone.tip);
            const try1 = (end, d, most) => {
                if (d < most && d < least) [least, best] = [d, {id: bone.id, end}];
            };
            // An end counts before the body, and the tip before the head of the next one
            const tip = Math.hypot(px - b[0], py - b[1]);
            const head = Math.hypot(px - a[0], py - a[1]);
            try1('tip', tip < ENDS ? tip / 4 : Infinity, ENDS);
            try1('head', head < ENDS ? (head / 4) + 0.5 : Infinity, ENDS);
            const way = [b[0] - a[0], b[1] - a[1]];
            const size = (way[0] ** 2) + (way[1] ** 2);
            const f = size ? Math.max(0, Math.min(1, (((px - a[0]) * way[0]) + ((py - a[1]) * way[1])) / size)) : 0;
            try1('body', Math.hypot(px - a[0] - (way[0] * f), py - a[1] - (way[1] * f)) + 3, BODY + 3);
        });
        return best;
    }

    dispose () {
        this.stop();
        this.children.forEach(o => {
            o.geometry.dispose();
            o.material.dispose();
        });
        this.removeFromParent();
    }
}

export default BoneShapes;
