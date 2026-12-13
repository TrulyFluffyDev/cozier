/**
 * The view of the Animate tab: shows a model in a pose. Click a part and turn, move or scale it around its
 * joint; in "joint" mode the handles move the joint itself. Draws only when something changed.
 */
import * as THREE from 'three';
import {OrbitControls} from 'three/examples/jsm/controls/OrbitControls.js';
import {TransformControls} from 'three/examples/jsm/controls/TransformControls.js';

import Nav, {VIEWS} from './nav';
import {LIB} from './render';
import {onTextureLoad} from './textures';
import BoneShapes from './bone-shapes';
import {applyPose, boxOfParts, buildPart, buildRig, disposeModel, finishRig, showSets} from './model';
import {helpersOf} from './modifiers';
import {REST, ROOT, baseMove, jointOf, jointsOf, movesOf, nearest, rootJoint} from './rig';
import {addLights} from './model-editor';

const MODES = {rotate: 'rotate', move: 'translate', scale: 'scale', joint: 'translate'};

const rad = THREE.MathUtils.degToRad;
const deg = THREE.MathUtils.radToDeg;
const round = (v, k = 10) => Math.round(v * k) / k;

class PoseEditor {
    /**
     * @param {HTMLElement} container where it goes
     * @param {object} on `pick(id)`, `pose(id, {r, p, s})` while dragging, `joint(id, [x, y, z])`, `done()`,
     * `frame(seconds)` before every picture
     */
    constructor (container, on) {
        this.container = container;
        this.on = on;
        this.renderer = new THREE.WebGLRenderer({antialias: true});
        this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
        this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
        this.canvas = this.renderer.domElement;
        container.appendChild(this.canvas);

        this.scene = new THREE.Scene();
        this.scene.background = new THREE.Color('#1b1f27');
        addLights(this.scene);
        this.grid = new THREE.GridHelper(1000, 40, 0x56627a, 0x2f3644);
        this.scene.add(this.grid);
        this.camera = new THREE.PerspectiveCamera(40, 1, 1, 40000);
        this.camera.position.set(260, 120, -420);
        this.orbit = new OrbitControls(this.camera, this.canvas);
        this.orbit.enableDamping = true;
        this.orbit.dampingFactor = 0.14;
        this.orbit.screenSpacePanning = true;
        const redraw = () => {
            this.dirty = true;
        };
        this.nav = new Nav(container, this.camera, this.orbit, {
            view: name => this.viewFrom(name),
            frame: () => this.frame(),
            moved: redraw
        });
        this.orbit.addEventListener('change', redraw);

        this.parts = new THREE.Group();
        this.scene.add(this.parts);
        this.objects = [];
        this.place = new THREE.Object3D(); // the joint, as the parts above it move it
        this.place.matrixAutoUpdate = false;
        this.pivot = new THREE.Object3D(); // what the part does around its joint
        this.place.add(this.pivot);
        this.scene.add(this.place);
        this.bones = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({
            color: '#ffa53a', depthTest: false, transparent: true, opacity: 0.55, toneMapped: false}));
        this.dots = new THREE.Points(new THREE.BufferGeometry(), new THREE.PointsMaterial({
            vertexColors: true, size: 7, sizeAttenuation: false, depthTest: false, transparent: true, toneMapped: false}));
        [this.bones, this.dots].forEach(o => {
            o.renderOrder = 8;
            o.frustumCulled = false;
            this.scene.add(o);
        });
        this.shapes = new BoneShapes(() => {
            this.dirty = true;
        });
        this.scene.add(this.shapes);
        this.outline = new THREE.BoxHelper(undefined, 0xffa53a);
        this.outline.material.depthTest = false;
        this.outline.material.transparent = true;
        this.outline.material.opacity = 0.6;
        this.outline.visible = false;
        this.scene.add(this.outline);

        this.gizmo = new TransformControls(this.camera, this.canvas);
        this.gizmo.setSize(0.8);
        this.gizmo.setSpace('local');
        this.helper = this.gizmo.getHelper ? this.gizmo.getHelper() : this.gizmo;
        this.scene.add(this.helper);
        this.gizmo.addEventListener('change', redraw);
        this.gizmo.addEventListener('dragging-changed', e => {
            this.orbit.enabled = !e.value;
            this.dragging = e.value;
            if (e.value) {
                this.from = this.above(this.selected).joint;
            } else {
                this.on.done();
                this.placeHandles();
            }
        });
        this.gizmo.addEventListener('objectChange', () => this.changed());

        this.model = null;
        this.pose = {};
        this.selected = null;
        this.setMode('rotate');

        this.onDown = e => {
            this.down = {x: e.clientX, y: e.clientY, button: e.button, handle: !!this.gizmo.axis};
        };
        this.onUp = e => {
            const d = this.down;
            this.down = null;
            if (!d || d.button !== 0 || d.handle || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 4) return;
            this.on.pick(this.pick(e.clientX, e.clientY));
        };
        this.canvas.addEventListener('pointerdown', this.onDown);
        this.canvas.addEventListener('pointerup', this.onUp);
        this.offTextures = onTextureLoad(redraw);
        this.resizeObserver = new ResizeObserver(() => this.resize());
        this.resizeObserver.observe(container);
        this.resize();
        this.loop = now => {
            this.raf = requestAnimationFrame(this.loop);
            this.on.frame(Math.min(0.1, (now - (this.before || now)) / 1000));
            this.before = now;
            this.draw();
        };
        this.raf = requestAnimationFrame(this.loop);
    }

    resize () {
        const w = this.container.clientWidth;
        const h = this.container.clientHeight;
        if (!w || !h) return;
        this.renderer.setSize(w, h, false);
        Object.assign(this.canvas.style, {width: `${w}px`, height: `${h}px`});
        this.camera.aspect = w / h;
        this.camera.updateProjectionMatrix();
        this.dirty = true;
    }

    /** Show a model. Only builds it again when its parts changed. */
    setModel (model) {
        this.model = model;
        if (this.built !== model.parts || this.builtBones !== model.bones || this.builtSets !== model.sets) {
            this.builtSets = model.sets;
            this.built = model.parts;
            this.builtBones = model.bones;
            disposeModel(this.parts);
            this.parts.clear();
            const helpers = helpersOf(model);
            const rig = buildRig(model);
            this.objects = model.parts.map(part => {
                const obj = buildPart(part, LIB, () => {
                    this.built = null;
                    this.setModel(this.model);
                    if (this.empty) this.frame();
                }, model, rig);
                obj.visible = !part.hidden && !helpers.has(part.id);
                this.parts.add(obj);
                return obj;
            });
            if (rig) this.parts.add(rig.root);
            finishRig(rig);
            showSets(this.parts, this.model, this.faces);
            const box = boxOfParts(this.parts);
            this.grid.position.y = Number.isFinite(box.min.y) ? box.min.y - 0.2 : 0;
        }
        this.setPose(this.pose);
    }

    /** Where every part is at rest, for working out joints. */
    boxes () {
        applyPose(this.objects, this.model, null);
        this.parts.updateMatrixWorld(true);
        const boxes = new Map();
        this.objects.forEach(obj => {
            const box = new THREE.Box3().setFromObject(obj);
            if (!box.isEmpty()) boxes.set(obj.userData.partId, {min: box.min.toArray(), max: box.max.toArray()});
        });
        applyPose(this.objects, this.model, this.pose);
        return boxes;
    }

    /** Show expressions ({set name: item}) on top of the model's own. */
    setFaces (choice) {
        this.faces = choice;
        if (!this.model) return;
        this.parts.traverse(o => {
            if (!o.userData.sub) return;
            const part = this.model.parts.find(p => p.id === o.userData.of) || {};
            o.visible = !((part.subs || {})[o.userData.sub] || {}).hidden;
        });
        showSets(this.parts, this.model, choice);
        this.dirty = true;
    }

    setPose (pose) {
        this.pose = pose;
        this.dirty = true;
        if (!this.model) return;
        applyPose(this.objects, this.model, pose);
        if (!this.dragging) this.placeHandles();
        this.drawBones();
    }

    select (id) {
        this.selected = id;
        this.setPose(this.pose);
    }

    setMode (mode) {
        this.mode = mode;
        this.gizmo.setMode(MODES[mode]);
        this.placeHandles();
        this.drawBones();
    }

    /** Where the joint of a part is and what moves it along, before its own turn. */
    above (id) {
        if (id === ROOT) return {m: [1, 0, 0, 0, 1, 0, 0, 0, 1], t: [0, 0, 0], joint: rootJoint(this.model)};
        const part = jointsOf(this.model).find(p => p.id === id);
        if (!part) return null;
        const joint = jointOf(part);
        return Object.assign({joint: [joint.x, joint.y, joint.z]}, baseMove(this.model, part, this.pose));
    }

    placeHandles () {
        this.dirty = true;
        const above = this.model && this.selected && this.above(this.selected);
        const still = this.mode === 'joint';
        if (!above || (still && this.selected === ROOT)) {
            this.gizmo.detach();
            this.outline.visible = false;
            return;
        }
        const {m, t, joint} = above;
        this.place.matrix.set(m[0], m[1], m[2], t[0], m[3], m[4], m[5], t[1], m[6], m[7], m[8], t[2], 0, 0, 0, 1)
            .multiply(new THREE.Matrix4().makeTranslation(...joint));
        const own = still ? REST : this.pose[this.selected] || REST;
        this.pivot.position.set(...own.p);
        this.pivot.rotation.set(rad(own.r[0]), -rad(own.r[1]), -rad(own.r[2]), 'YXZ');
        this.pivot.scale.set(...own.s.map(v => Math.max(0.001, v / 100)));
        this.place.updateMatrixWorld(true);
        this.gizmo.attach(this.pivot);
    }

    /** The handles moved. */
    changed () {
        const id = this.selected;
        const p = this.pivot;
        if (this.mode === 'joint') {
            this.on.joint(id, this.from.map((v, i) => round(v + p.position.getComponent(i))));
            return;
        }
        const before = this.pose[id] || REST;
        const e = p.rotation.clone().reorder('YXZ');
        this.on.pose(id, {
            r: this.mode === 'rotate' ? nearest([deg(e.x), -deg(e.y), -deg(e.z)], before.r) : before.r,
            p: this.mode === 'move' ? p.position.toArray().map(v => round(v)) : before.p,
            s: this.mode === 'scale' ? p.scale.toArray().map(v => Math.max(1, Math.round(v * 100))) : before.s
        });
    }

    /** Lines between the joints. */
    drawBones () {
        if (!this.model) return;
        const moves = movesOf(this.model, this.pose);
        const bones = this.model.bones || [];
        this.shapes.draw(bones.map(b => {
            const {m, t} = moves.get(b.id);
            const put = v => [0, 3, 6].map((k, i) => (m[k] * v[0]) + (m[k + 1] * v[1]) + (m[k + 2] * v[2]) + t[i]);
            return {id: b.id, head: put([b.joint.x, b.joint.y, b.joint.z]), tip: put(b.tip), reach: !!b.reach, still: b.still};
        }), this.selected ? [this.selected] : [], 'body');
        const at = new Map();
        this.model.parts.forEach(part => {
            const j = jointOf(part);
            const {m, t} = moves.get(part.id);
            const v = [j.x, j.y, j.z];
            at.set(part.id, [0, 3, 6].map((k, i) => (m[k] * v[0]) + (m[k + 1] * v[1]) + (m[k + 2] * v[2]) + t[i]));
        });
        const lines = [];
        const dots = [];
        const colors = [];
        this.model.parts.forEach(part => {
            const parent = jointOf(part).parent;
            // Eyes and hair just sit on the head: their dots would only be in the way
            const main = part.id === this.selected || (!bones.length && (part.role || !this.model.parts.some(p => p.role)));
            if (!main) return;
            if (at.has(parent)) lines.push(...at.get(parent), ...at.get(part.id));
            dots.push(...at.get(part.id));
            colors.push(...(part.id === this.selected ? [1, 0.62, 0.18] : [0.87, 0.9, 0.95]));
        });
        this.bones.geometry.setAttribute('position', new THREE.Float32BufferAttribute(lines, 3));
        this.dots.geometry.setAttribute('position', new THREE.Float32BufferAttribute(dots, 3));
        this.dots.geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
        const obj = this.objects.find(x => x.userData.partId === this.selected);
        this.outline.visible = !!obj;
        if (obj) {
            this.parts.updateMatrixWorld(true);
            this.outline.setFromObject(obj);
        }
        this.dirty = true;
    }

    setBones (on) {
        this.bones.visible = on;
        this.shapes.visible = on;
        this.dots.visible = on;
        this.dirty = true;
    }

    pick (clientX, clientY) {
        const r = this.canvas.getBoundingClientRect();
        const bone = this.shapes.visible && this.shapes.pick(this.camera, r, clientX, clientY);
        if (bone) return bone.id;
        const ray = new THREE.Raycaster();
        ray.setFromCamera(new THREE.Vector2((((clientX - r.left) / r.width) * 2) - 1,
            1 - (((clientY - r.top) / r.height) * 2)), this.camera);
        const hits = ray.intersectObjects(this.objects.filter(o => o.visible), true);
        if (!hits.length) return null;
        let o = hits[0].object;
        while (o && o.userData.partId === undefined) o = o.parent;
        if (!o) return null;
        // On something that bends: the bone closest to where you clicked
        const own = (this.model.bones || []).some(b => b.of === o.userData.partId);
        if (!own && !o.userData.bends) return o.userData.partId;
        const [line, near] = [new THREE.Line3(), new THREE.Vector3()];
        let found = null;
        let least = Infinity;
        this.shapes.list.forEach(b => {
            line.start.fromArray(b.head);
            line.end.fromArray(b.tip);
            const d = line.closestPointToPoint(hits[0].point, true, near).distanceTo(hits[0].point);
            if (d < least && !b.still) [least, found] = [d, b.id];
        });
        return found;
    }

    frame () {
        const box = boxOfParts(this.parts);
        this.empty = box.isEmpty(); // its file is still loading: comes back here then
        if (this.empty) return;
        const way = this.camera.position.clone().sub(this.orbit.target)
            .normalize();
        box.getCenter(this.orbit.target);
        const size = Math.max(40, box.getSize(new THREE.Vector3()).length());
        this.camera.position.copy(this.orbit.target).addScaledVector(way, size * 1.7);
        this.dirty = true;
    }

    viewFrom (name) {
        const far = this.camera.position.distanceTo(this.orbit.target);
        this.camera.position.copy(this.orbit.target)
            .addScaledVector(new THREE.Vector3(...VIEWS[name]).normalize(), far);
        this.dirty = true;
    }

    draw () {
        this.orbit.update();
        if (!this.dirty) return;
        this.dirty = false;
        this.nav.draw();
        this.renderer.render(this.scene, this.camera);
    }

    dispose () {
        cancelAnimationFrame(this.raf);
        this.resizeObserver.disconnect();
        this.offTextures();
        this.gizmo.detach();
        this.gizmo.dispose();
        this.orbit.dispose();
        this.nav.dispose();
        this.shapes.dispose();
        disposeModel(this.parts);
        this.renderer.dispose();
        this.canvas.remove();
    }
}

export default PoseEditor;
