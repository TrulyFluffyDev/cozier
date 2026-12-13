/**
 * Rig mode of the Model tab: pick, move and turn bones in the viewport, and paint how much each of them bends the
 * model. Works inside a ModelEditor, which passes the mouse on.
 */
import * as THREE from 'three';

import BoneShapes from './bone-shapes';
import {headOf, moveBone, turnBone, twinOf} from './bones';
import {autoWeights, paintWeights, pointsOf, toLists, weightsOf} from './skin';

const AXES = ['X', 'Y', 'Z'];
const show = v => String(Math.round(v * 10) / 10);
const unit = a => new THREE.Vector3().setComponent(a, 1);
const rows = m => {
    const e = m.elements;
    return [e[0], e[4], e[8], e[1], e[5], e[9], e[2], e[6], e[10]];
};

/** No weight is dark blue, all of it red. */
const heat = (w, to) => to.setHSL((1 - w) * 0.62, 0.85, 0.2 + (0.32 * Math.min(1, w * 2)), THREE.SRGBColorSpace);

const neighborsOf = mesh => {
    const near = [];
    mesh.f.forEach(f => f.forEach((i, k) => {
        [f[(k + 1) % f.length], f[(k + f.length - 1) % f.length]].forEach(j => {
            if (!near[i]) near[i] = [];
            if (!near[i].includes(j)) near[i].push(j);
        });
    }));
    return near;
};

class RigEditor {
    /**
     * @param {ModelEditor} view the viewport
     * @param {object} on `pick(id, end, adding)`, `change(model)`, `paint(partId, lists)`, `note(text)`
     */
    constructor (view, on) {
        this.view = view;
        this.on = on;
        this.shapes = new BoneShapes(() => {
            view.dirty = true;
        });
        this.pivot = new THREE.Object3D();
        view.scene.add(this.shapes, this.pivot);
        this.state = {picked: [], end: 'body', brush: null};
        this.painted = [];
    }

    get active () {
        const id = this.state.picked[this.state.picked.length - 1];
        return this.model && (this.model.bones || []).find(b => b.id === id);
    }

    /** Show a model's bones. `state` is {picked, end, brush: null or {mode, size, strength, mirror}}. */
    update (model, state) {
        this.model = model;
        this.state = state;
        this.draw(model);
        this.place();
        this.showWeights();
    }

    draw (model) {
        this.shapes.draw((model.bones || []).map(b => ({id: b.id, head: headOf(b), tip: b.tip, reach: !!b.reach, still: b.still})),
            this.state.picked, this.state.end);
        this.view.dirty = true;
    }

    /** Where the handles are: on the picked end, or at the start to turn around it. */
    handle () {
        const bone = this.active;
        if (!bone) return null;
        const [head, tip] = [new THREE.Vector3(...headOf(bone)), new THREE.Vector3(...bone.tip)];
        if (this.view.tool !== 'move' || this.state.end === 'head') return head;
        return this.state.end === 'tip' ? tip : head.lerp(tip, 0.5);
    }

    place () {
        const {gizmo, helper, tool} = this.view;
        const at = this.handle();
        if (!at || this.state.brush || tool === 'select') {
            gizmo.detach();
            return;
        }
        this.pivot.position.copy(at);
        this.pivot.quaternion.identity();
        this.pivot.scale.set(1, 1, 1);
        this.pivot.updateMatrixWorld(true);
        gizmo.setSpace('world');
        gizmo.attach(this.pivot);
        helper.visible = true;
    }

    /* ---------- Handles ---------- */

    startDrag () {
        this.from = {model: this.model, at: this.pivot.position.clone(), next: null};
    }

    drag () {
        const {model, at} = this.from;
        const {id} = this.active;
        const p = this.pivot;
        if (this.view.tool === 'move') {
            this.from.next = moveBone(model, id, this.state.end, p.position.clone().sub(at)
                .toArray());
        } else {
            const m = this.view.tool === 'rotate' ? new THREE.Matrix4().makeRotationFromQuaternion(p.quaternion) :
                new THREE.Matrix4().makeScale(...p.scale.toArray().map(v => Math.max(0.01, Math.abs(v))));
            this.from.next = turnBone(model, id, rows(m));
        }
        this.draw(this.from.next);
    }

    endDrag () {
        const next = this.from && this.from.next;
        this.from = null;
        if (next) this.on.change(next);
    }

    /** Move, rotate or scale with the mouse, like everything else (G, R, S). */
    grab (kind) {
        const bone = this.active;
        const {view, model, state} = this;
        if (!bone || state.brush) return false;
        const at = kind === 'move' ? this.handle() : new THREE.Vector3(...headOf(bone));
        const eye = view.camera.position.clone().sub(at)
            .normalize();
        const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(eye, at);
        const spot = p => view.rayAt(p.x, p.y).ray.intersectPlane(plane, new THREE.Vector3()) || at.clone();
        const holder = {matrixWorld: new THREE.Matrix4()};
        const flat = view.project(holder, at.toArray());
        view.begin({axes: true,
            update: l => {
                const typed = l.typed && Number.isFinite(Number(l.typed)) ? Number(l.typed) : null;
                const name = axis => (axis < 0 ? '' : ` ${AXES[axis]}`);
                if (kind === 'move') {
                    const axis = l.axis < 0 && typed !== null ? 0 : l.axis;
                    const by = spot(view.pointer).sub(spot(l.from));
                    if (axis >= 0) {
                        const way = view.wayAlong(holder, at.toArray(), unit(axis).toArray());
                        const amount = ((view.pointer.x - l.from.x) * way[0]) + ((view.pointer.y - l.from.y) * way[1]);
                        by.set(0, 0, 0).setComponent(axis, typed === null ? amount : typed);
                    }
                    if (view.snap && typed === null) {
                        by.multiplyScalar(0.2).round()
                            .multiplyScalar(5);
                    }
                    view.say(`Move${name(axis)} ${by.toArray().map(show)
                        .join(', ')}`);
                    const next = moveBone(model, bone.id, state.end, by.toArray());
                    this.draw(next);
                    return next;
                }
                const m = new THREE.Matrix4();
                if (kind === 'rotate') {
                    const angleAt = p => Math.atan2(p.y - flat.y, p.x - flat.x);
                    let angle = angleAt(l.from) - angleAt(view.pointer);
                    const way = l.axis < 0 ? eye : unit(l.axis);
                    if (way.dot(eye) < 0) angle = -angle;
                    if (typed !== null) angle = THREE.MathUtils.degToRad(typed);
                    else if (view.snap) angle = Math.round(angle / (Math.PI / 12)) * Math.PI / 12;
                    m.makeRotationAxis(way, angle);
                    view.say(`Rotate${name(l.axis)} ${show(THREE.MathUtils.radToDeg(Math.atan2(Math.sin(angle), Math.cos(angle))))}°`);
                } else {
                    const far = p => Math.hypot(p.x - flat.x, p.y - flat.y);
                    const size = Math.max(0.01, typed === null ? far(view.pointer) / Math.max(1, far(l.from)) : Math.abs(typed));
                    m.makeScale(...[0, 1, 2].map(a => (l.axis < 0 || l.axis === a ? size : 1)));
                    view.say(`Scale${name(l.axis)} ${Math.round(size * 100) / 100}`);
                }
                const next = turnBone(model, bone.id, rows(m));
                this.draw(next);
                return next;
            },
            done: next => {
                if (next) {
                    this.on.change(next);
                } else {
                    this.draw(this.model);
                    this.place();
                }
            }});
        return true;
    }

    click (e) {
        if (this.state.brush) return;
        const found = this.shapes.pick(this.view.camera, this.view.canvas.getBoundingClientRect(), e.clientX, e.clientY);
        this.on.pick(found && found.id, found ? found.end : 'body', e.shiftKey);
    }

    /* ---------- Painting ---------- */

    partAt (x, y) {
        const id = this.view.pick(x, y);
        return id && this.model.parts.find(p => p.id === id);
    }

    down (e) {
        const {brush} = this.state;
        if (!brush || e.button !== 0 || e.altKey || e.target !== this.view.canvas) return false;
        const part = this.partAt(e.clientX, e.clientY);
        if (!part) return false; // beside the model: turns the camera
        if (!this.active) {
            this.on.note('Pick a bone in the list to paint.');
        } else if (!part.skin) {
            this.on.note(`${part.name} doesn't bend with the bones yet. Change that under Skin.`);
        } else if (part.kind === 'poly') {
            const points = pointsOf(part, part.mesh);
            const lists = part.skin.w || toLists(autoWeights(points, this.model.bones, part.skin.soft), this.model.bones);
            this.stroke = {part, points, lists, near: neighborsOf(part.mesh)};
            this.dab(e.clientX, e.clientY, e.ctrlKey);
        } else {
            this.on.note('Press Tab on this part first, to make its mesh editable.');
        }
        return true;
    }

    move (e) {
        const {brush} = this.state;
        this.view.drawRing(null);
        if (!brush) return;
        const r = this.view.container.getBoundingClientRect();
        if (e.target === this.view.canvas) {
            Object.assign(this.view.ring.style, {display: 'block',
                left: `${e.clientX - r.left}px`,
                top: `${e.clientY - r.top}px`,
                width: `${brush.size * 2}px`,
                height: `${brush.size * 2}px`});
        }
        if (this.stroke) this.dab(e.clientX, e.clientY, e.ctrlKey);
    }

    up () {
        const s = this.stroke;
        if (!s) return false;
        this.stroke = null;
        this.on.paint(s.part.id, s.lists);
        return true;
    }

    dab (x, y, other) {
        const s = this.stroke;
        const {brush} = this.state;
        const hit = this.view.rayAt(x, y).intersectObject(this.view.objects.get(s.part.id), true)[0];
        if (!hit) return;
        const reach = brush.size * this.view.unitsPerPixel(hit.point);
        const paint = (at, bone) => {
            const dab = new Map();
            for (let i = 0; i < s.points.length; i += 3) {
                const d = Math.hypot(s.points[i] - at[0], s.points[i + 1] - at[1], s.points[i + 2] - at[2]) / reach;
                if (d < 1) dab.set(i / 3, (1 - (d * d)) * brush.strength / 100 * 0.4);
            }
            if (!dab.size) return;
            const mode = other && brush.mode !== 'smooth' ? {add: 'remove', remove: 'add'}[brush.mode] : brush.mode;
            s.lists = paintWeights(s.lists, bone.id, dab, mode, s.near);
        };
        const at = hit.point.toArray();
        paint(at, this.active);
        if (brush.mirror && Math.abs(at[0]) > 0.5) paint([-at[0], at[1], at[2]], twinOf(this.model.bones, this.active));
        this.showWeights(Object.assign({}, s.part, {skin: Object.assign({}, s.part.skin, {w: s.lists})}));
    }

    /** While painting, the colors of the model show how much the picked bone bends it. */
    showWeights (changed) {
        const {brush} = this.state;
        if (!brush) {
            this.hideWeights();
            return;
        }
        const bones = this.model.bones || [];
        const k = this.active ? bones.indexOf(this.active) : -1;
        const color = new THREE.Color();
        this.model.parts.forEach(p => {
            if (changed && p.id !== changed.id) return;
            const obj = this.view.objects.get(p.id);
            if (!obj || !obj.isMesh || !p.skin) return;
            if (!obj.userData.plain) {
                obj.userData.plain = obj.material;
                obj.material = new THREE.MeshBasicMaterial({vertexColors: true, side: THREE.DoubleSide, toneMapped: false});
                this.painted.push(obj);
            }
            const {index, weight} = weightsOf(changed || p, this.model, id => twinOf(bones, bones.find(b => b.id === id)).id);
            const {at} = obj.geometry.userData;
            const colors = new Float32Array(at.length * 3);
            at.forEach((i, n) => {
                let w = 0;
                for (let j = i * 4; j < (i * 4) + 4; j++) if (index[j] === k) w += weight[j];
                heat(w, color).toArray(colors, n * 3);
            });
            obj.geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
        });
        this.view.dirty = true;
    }

    hideWeights () {
        // Parts that were built again since are gone already
        const left = this.painted.filter(o => o.parent);
        this.painted = [];
        if (left.length) this.view.setModel(this.view.model);
    }

    dispose () {
        this.view.drawRing(null);
        this.view.gizmo.detach();
        this.shapes.dispose();
        this.pivot.removeFromParent();
        this.state = {picked: [], end: 'body', brush: null};
    }
}

export default RigEditor;
