/**
 * Model workspace viewport: one object's model on its own, with orbit, grid and move/rotate/scale
 * handles. Works on whole parts, or (in edit mode) on the points, edges and faces of one part.
 * Draws only when something changed.
 */
import * as THREE from 'three';
import {OrbitControls} from 'three/examples/jsm/controls/OrbitControls.js';
import {TransformControls} from 'three/examples/jsm/controls/TransformControls.js';

import {LIB} from './render';
import {buildPart, disposeModel, measure, meshGeometry, placePart} from './model';
import {faceNormal} from './collide';
import {average, convertSelection, count, edgeOf, edgesOf, point, pointsOf, transform} from './poly';

const deg = r => r * 180 / Math.PI;
const round = (v, step) => Math.round(v / step) * step;

const PICKED = new THREE.Color('#ff9d2e');
const EDGE = new THREE.Color('#0c0f15');
const POINT = new THREE.Color('#dfe6f2');

class ModelEditor {
    constructor (container, {onSelect, onChange, onPick, onBox, onMesh}) {
        this.container = container;
        this.onSelect = onSelect; // picked a part
        this.onChange = onChange; // handles moved a part
        this.onPick = onPick; // clicked a point, edge or face
        this.onBox = onBox; // dragged a box around some
        this.onMesh = onMesh; // handles or a live tool changed the mesh

        this.renderer = new THREE.WebGLRenderer({antialias: true});
        this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
        this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
        this.canvas = this.renderer.domElement;
        container.appendChild(this.canvas);
        this.frameBox = document.createElement('div');
        this.frameBox.style.cssText = 'position:absolute;display:none;pointer-events:none;' +
            'border:1px dashed #ff9d2e;background:rgba(255,157,46,.08)';
        container.appendChild(this.frameBox);

        this.scene = new THREE.Scene();
        this.scene.background = new THREE.Color('#1b1f27');
        this.scene.add(new THREE.HemisphereLight(0xffffff, 0x445066, 1.6));
        const key = new THREE.DirectionalLight(0xffffff, 2);
        key.position.set(300, 500, 400);
        this.scene.add(key);
        const rim = new THREE.DirectionalLight(0x9fc4ff, 0.8);
        rim.position.set(-400, 200, -300);
        this.scene.add(rim);

        this.grid = new THREE.GridHelper(1000, 40, 0x56627a, 0x2f3644);
        this.scene.add(this.grid);
        const axes = new THREE.AxesHelper(60);
        axes.position.y = 0.5;
        this.scene.add(axes);

        this.camera = new THREE.PerspectiveCamera(45, 1, 1, 20000);
        this.camera.position.set(260, 220, 320);
        this.orbit = new OrbitControls(this.camera, this.canvas);
        this.orbit.enableDamping = true;
        this.orbit.dampingFactor = 0.14;
        this.orbit.screenSpacePanning = true;

        this.parts = new THREE.Group();
        this.scene.add(this.parts);
        this.outline = new THREE.BoxHelper(undefined, 0x4cc3ff);
        this.outline.material.depthTest = false;
        this.outline.renderOrder = 10;
        this.scene.add(this.outline);

        this.gizmo = new TransformControls(this.camera, this.canvas);
        this.gizmo.setSize(0.85);
        this.helper = this.gizmo.getHelper ? this.gizmo.getHelper() : this.gizmo;
        this.scene.add(this.helper);
        this.gizmo.addEventListener('dragging-changed', e => {
            this.orbit.enabled = !e.value;
            this.dragging = e.value;
            if (this.edit) {
                if (e.value) this.startMeshDrag();
                else this.endMeshDrag();
            } else if (!e.value && this.gizmo.object) {
                this.writeBack(true);
            }
        });
        this.gizmo.addEventListener('objectChange', () => (this.edit ? this.meshDrag() : this.writeBack(false)));

        this.dirty = true;
        const redraw = () => {
            this.dirty = true;
        };
        this.orbit.addEventListener('change', redraw);
        this.gizmo.addEventListener('change', redraw);

        this.snap = false;
        this.xray = false;
        this.selected = null;
        this.objects = new Map();
        this.model = null;
        this.edit = null; // {id, mode, picked}
        this.live = null; // a tool following the mouse (extrude, inset)
        this.pointer = {x: 0, y: 0};

        this.down = null;
        this.onPointerDown = e => {
            this.pointer = {x: e.clientX, y: e.clientY};
            if (this.live) {
                // While a live tool runs, a click finishes it (right click cancels)
                this.endLive(e.button === 0);
                e.stopImmediatePropagation();
                e.preventDefault();
                return;
            }
            this.down = {x: e.clientX, y: e.clientY, button: e.button, handle: !!this.gizmo.axis};
            if (this.boxing && e.button === 0) {
                e.stopImmediatePropagation();
                this.down.box = true;
            }
        };
        this.onPointerMove = e => {
            this.pointer = {x: e.clientX, y: e.clientY};
            if (this.live) this.moveLive();
            if (this.down && this.down.box) this.drawBox(e.clientX, e.clientY);
        };
        this.onPointerUp = e => {
            const d = this.down;
            this.down = null;
            if (!d || d.button !== 0) return;
            if (d.box) {
                this.boxing = false;
                this.frameBox.style.display = 'none';
                this.canvas.style.cursor = '';
                this.onBox(this.pickBox(d.x, d.y, e.clientX, e.clientY), e.shiftKey);
                return;
            }
            if (this.dragging || d.handle) return;
            if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > 4) return;
            if (this.edit) this.onPick(this.pickElement(e.clientX, e.clientY), e.shiftKey);
            else this.onSelect(this.pick(e.clientX, e.clientY));
        };
        this.onMenu = e => e.preventDefault();
        // First in line, so live tools and box select can keep the mouse from the camera
        this.canvas.parentElement.addEventListener('pointerdown', this.onPointerDown, true);
        window.addEventListener('pointermove', this.onPointerMove);
        window.addEventListener('pointerup', this.onPointerUp);
        this.canvas.addEventListener('contextmenu', this.onMenu);

        this.resizeObserver = new ResizeObserver(() => this.resize());
        this.resizeObserver.observe(container);
        this.resize();
        this.loop = () => {
            this.raf = requestAnimationFrame(this.loop);
            this.render();
        };
        this.raf = requestAnimationFrame(this.loop);
    }

    resize () {
        const w = this.container.clientWidth;
        const h = this.container.clientHeight;
        if (!w || !h) return;
        this.renderer.setSize(w, h, false);
        this.canvas.style.width = `${w}px`;
        this.canvas.style.height = `${h}px`;
        this.camera.aspect = w / h;
        this.camera.updateProjectionMatrix();
        this.dirty = true;
    }

    /**
     * Show a model.
     * @param {object} model the model
     * @param {?string} selected picked part id
     */
    setModel (model, selected) {
        if (this.dragging) return;
        this.model = model;
        this.clearOverlay();
        disposeModel(this.parts);
        this.parts.clear();
        this.objects.clear();
        (model ? model.parts : []).forEach(part => {
            const obj = buildPart(part, LIB, () => this.setModel(this.model, this.selected));
            this.parts.add(obj);
            this.objects.set(part.id, obj);
        });
        // The floor sits under the model, not through it
        const bottom = new THREE.Box3().setFromObject(this.parts).min.y;
        this.grid.position.y = Number.isFinite(bottom) ? bottom - 0.2 : 0;
        this.select(selected);
        this.dirty = true;
    }

    select (id) {
        this.selected = id || null;
        const obj = id && this.objects.get(id);
        if (this.edit) {
            this.outline.visible = false;
            this.drawOverlay();
        } else if (obj) {
            this.gizmo.attach(obj);
            this.gizmo.setSpace('local');
            this.outline.setFromObject(obj);
            this.outline.visible = true;
        } else {
            this.gizmo.detach();
            this.outline.visible = false;
        }
        this.dirty = true;
    }

    rayAt (clientX, clientY) {
        const r = this.canvas.getBoundingClientRect();
        const ray = new THREE.Raycaster();
        ray.setFromCamera(new THREE.Vector2((((clientX - r.left) / r.width) * 2) - 1,
            -((((clientY - r.top) / r.height) * 2) - 1)), this.camera);
        return ray;
    }

    pick (clientX, clientY) {
        const hits = this.rayAt(clientX, clientY).intersectObjects(this.parts.children, true);
        if (!hits.length) return null;
        let o = hits[0].object;
        while (o && o.userData.partId === undefined) o = o.parent;
        return o ? o.userData.partId : null;
    }

    /* ---------- Edit mode: points, edges and faces ---------- */

    /**
     * Edit one part's mesh, or stop editing.
     * @param {?{id: string, mode: string, picked: Set}} edit what is edited and picked
     */
    setEdit (edit) {
        this.edit = edit;
        this.select(this.selected);
    }

    setXray (on) {
        this.xray = on;
        if (this.edit) this.drawOverlay();
    }

    editObject () {
        return this.edit ? this.objects.get(this.edit.id) : null;
    }

    editMesh () {
        const part = this.model && this.edit && this.model.parts.find(p => p.id === this.edit.id);
        return part && part.mesh;
    }

    clearOverlay () {
        if (!this.overlay) return;
        this.gizmo.detach();
        this.overlay.traverse(o => {
            if (o.geometry) o.geometry.dispose();
            if (o.material) o.material.dispose();
        });
        this.overlay.removeFromParent();
        this.overlay = null;
        this.pivot = null;
    }

    drawOverlay (mesh = this.editMesh(), keepPivot = false) {
        const pivot = keepPivot && this.pivot;
        if (pivot) pivot.removeFromParent();
        else this.gizmo.detach();
        if (this.overlay) {
            this.overlay.traverse(o => {
                if (o.geometry) o.geometry.dispose();
                if (o.material) o.material.dispose();
            });
            this.overlay.removeFromParent();
        }
        this.overlay = null;
        const obj = this.editObject();
        if (!obj || !mesh) return;
        this.dirty = true;
        const {mode, picked} = this.edit;
        const group = new THREE.Group();
        const points = pointsOf(mesh, mode, picked);
        const through = {depthTest: !this.xray, transparent: true, toneMapped: false};

        const edges = edgesOf(mesh);
        const at = [];
        const color = [];
        edges.forEach(k => {
            const [a, b] = edgeOf(k);
            at.push(...point(mesh, a), ...point(mesh, b));
            if (mode === 'edge') {
                const c = picked.has(k) ? PICKED : EDGE;
                color.push(c.r, c.g, c.b, c.r, c.g, c.b);
            } else {
                [a, b].forEach(i => {
                    const c = points.has(i) && (mode === 'vertex' || (points.has(a) && points.has(b))) ? PICKED : EDGE;
                    color.push(c.r, c.g, c.b);
                });
            }
        });
        const lines = new THREE.BufferGeometry();
        lines.setAttribute('position', new THREE.Float32BufferAttribute(at, 3));
        lines.setAttribute('color', new THREE.Float32BufferAttribute(color, 3));
        group.add(new THREE.LineSegments(lines, new THREE.LineBasicMaterial(
            Object.assign({vertexColors: true}, through))));

        if (mode === 'vertex') {
            const dots = new THREE.BufferGeometry();
            const c = [];
            for (let i = 0; i < count(mesh); i++) {
                const p = points.has(i) ? PICKED : POINT;
                c.push(p.r, p.g, p.b);
            }
            dots.setAttribute('position', new THREE.Float32BufferAttribute(mesh.v, 3));
            dots.setAttribute('color', new THREE.Float32BufferAttribute(c, 3));
            group.add(new THREE.Points(dots, new THREE.PointsMaterial(
                Object.assign({vertexColors: true, size: 7, sizeAttenuation: false}, through))));
        }
        if (mode === 'face' && picked.size) {
            const part = {v: mesh.v,
                f: Array.from(picked).map(k => mesh.f[k])
                    .filter(Boolean)};
            group.add(new THREE.Mesh(meshGeometry(part), new THREE.MeshBasicMaterial(Object.assign({}, through,
                {color: PICKED, opacity: 0.4, side: THREE.DoubleSide, depthWrite: false}))));
        }
        group.children.forEach(o => {
            o.raycast = () => {};
            o.renderOrder = 5;
        });
        obj.add(group);
        this.overlay = group;

        if (pivot) {
            group.add(pivot);
            return;
        }
        this.pivot = null;
        if (!points.size) return;
        this.pivot = new THREE.Object3D();
        this.pivot.position.set(...average(Array.from(points).map(i => point(mesh, i))));
        if (mode === 'face') {
            // Handles point along the face, so "out" is always an arrow
            const n = new THREE.Vector3();
            picked.forEach(k => mesh.f[k] && n.add(new THREE.Vector3(...faceNormal(mesh.v, mesh.f[k]))));
            const straight = [n.x, n.y, n.z].filter(v => Math.abs(v) > 1e-3).length <= 1;
            if (n.length() > 1e-3 && !straight) {
                this.pivot.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), n.normalize());
            }
        }
        group.add(this.pivot);
        this.gizmo.attach(this.pivot);
        this.gizmo.setSpace('local');
        this.gizmo.enabled = this.tool !== 'select';
        this.helper.visible = this.tool !== 'select';
    }

    /** Show a changed mesh without saving it yet. */
    preview (mesh, keepPivot) {
        const obj = this.editObject();
        const part = this.model.parts.find(p => p.id === this.edit.id);
        if (!obj || !part) return;
        obj.geometry.dispose();
        obj.geometry = meshGeometry(mesh, part.smooth);
        this.drawOverlay(mesh, keepPivot);
    }

    startMeshDrag () {
        const mesh = this.editMesh();
        if (!mesh || !this.pivot) return;
        this.pivot.updateMatrix();
        this.drag = {mesh,
            points: pointsOf(mesh, this.edit.mode, this.edit.picked),
            undo: this.pivot.matrix.clone().invert(),
            result: null};
    }

    meshDrag () {
        const d = this.drag;
        if (!d || !this.pivot) return;
        this.pivot.updateMatrix();
        const m = this.pivot.matrix.clone().multiply(d.undo);
        const p = new THREE.Vector3();
        d.result = transform(d.mesh, d.points, v => p.set(v[0], v[1], v[2]).applyMatrix4(m)
            .toArray());
        this.preview(d.result, true);
    }

    endMeshDrag () {
        const d = this.drag;
        this.drag = null;
        if (d && d.result) this.onMesh(d.result);
    }

    /** Screen position of a point of the edited part. */
    project (obj, p) {
        const r = this.canvas.getBoundingClientRect();
        const v = new THREE.Vector3(...p).applyMatrix4(obj.matrixWorld);
        const world = v.clone();
        v.project(this.camera);
        return {x: r.left + ((v.x + 1) / 2 * r.width), y: r.top + ((1 - v.y) / 2 * r.height), front: v.z < 1, world};
    }

    /** Whether something of the part is in front of a point. */
    covered (obj, world) {
        if (this.xray) return false;
        const dir = world.clone().sub(this.camera.position);
        const far = dir.length();
        const ray = new THREE.Raycaster(this.camera.position, dir.normalize());
        const hit = ray.intersectObject(obj, false)[0];
        return !!hit && hit.distance < far - Math.max(0.5, far * 0.002);
    }

    pickElement (x, y) {
        const obj = this.editObject();
        const mesh = this.editMesh();
        if (!obj || !mesh) return null;
        obj.updateWorldMatrix(true, false);
        if (this.edit.mode === 'face') {
            const hit = this.rayAt(x, y).intersectObject(obj, false)[0];
            return hit ? obj.geometry.userData.face[hit.faceIndex] : null;
        }
        const spots = [];
        for (let i = 0; i < count(mesh); i++) spots.push(this.project(obj, point(mesh, i)));
        const found = [];
        if (this.edit.mode === 'vertex') {
            spots.forEach((s, i) => {
                const d = Math.hypot(s.x - x, s.y - y);
                if (s.front && d < 14) found.push({key: i, d, world: s.world});
            });
        } else {
            edgesOf(mesh).forEach(key => {
                const [a, b] = edgeOf(key).map(i => spots[i]);
                if (!a.front || !b.front) return;
                const l = ((b.x - a.x) ** 2) + ((b.y - a.y) ** 2) || 1;
                const t = Math.max(0, Math.min(1, (((x - a.x) * (b.x - a.x)) + ((y - a.y) * (b.y - a.y))) / l));
                const d = Math.hypot(a.x + ((b.x - a.x) * t) - x, a.y + ((b.y - a.y) * t) - y);
                if (d < 10) found.push({key, d, world: a.world.clone().lerp(b.world, t)});
            });
        }
        found.sort((a, b) => a.d - b.d);
        const best = found.find(f => !this.covered(obj, f.world));
        return best ? best.key : null;
    }

    /** The next drag on the canvas selects everything inside it. */
    startBox () {
        this.boxing = true;
        this.canvas.style.cursor = 'crosshair';
    }

    drawBox (x, y) {
        const r = this.container.getBoundingClientRect();
        const d = this.down;
        Object.assign(this.frameBox.style, {display: 'block',
            left: `${Math.min(x, d.x) - r.left}px`,
            top: `${Math.min(y, d.y) - r.top}px`,
            width: `${Math.abs(x - d.x)}px`,
            height: `${Math.abs(y - d.y)}px`});
    }

    pickBox (x0, y0, x1, y1) {
        const obj = this.editObject();
        const mesh = this.editMesh();
        if (!obj || !mesh) return new Set();
        obj.updateWorldMatrix(true, false);
        const points = new Set();
        for (let i = 0; i < count(mesh); i++) {
            const s = this.project(obj, point(mesh, i));
            if (s.front && s.x >= Math.min(x0, x1) && s.x <= Math.max(x0, x1) && s.y >= Math.min(y0, y1) &&
                s.y <= Math.max(y0, y1) && !this.covered(obj, s.world)) points.add(i);
        }
        return convertSelection(mesh, points, this.edit.mode);
    }

    /**
     * Run a tool that follows the mouse until you click (or cancel with Esc / right click).
     * @param {object} tool the tool
     * @param {function(number): {mesh: object, picked: Set}} tool.apply result for an amount
     * @param {?number[]} tool.along direction to measure the mouse along (else left/right)
     * @param {function(?object)} tool.done called with the last result, or null when cancelled
     */
    startLive (tool) {
        const obj = this.editObject();
        const mesh = this.editMesh();
        if (!obj || !mesh) return;
        obj.updateWorldMatrix(true, false);
        const from = Object.assign({}, this.pointer);
        let way = [1 / 250, 0];
        if (tool.along) {
            const mid = average(Array.from(pointsOf(mesh, this.edit.mode, this.edit.picked)).map(i => point(mesh, i)));
            const a = this.project(obj, mid);
            const b = this.project(obj, mid.map((v, i) => v + (tool.along[i] * 10)));
            const dx = (b.x - a.x) / 10;
            const dy = (b.y - a.y) / 10;
            const l = (dx * dx) + (dy * dy);
            // Looking straight along it: use up/down instead
            way = l > 0.01 ? [dx / l, dy / l] : [0, -1];
        }
        this.live = {tool, from, way, result: null};
        this.orbit.enabled = false;
        this.gizmo.detach();
        this.canvas.style.cursor = 'move';
        this.moveLive();
    }

    moveLive () {
        const l = this.live;
        let amount = ((this.pointer.x - l.from.x) * l.way[0]) + ((this.pointer.y - l.from.y) * l.way[1]);
        if (this.snap && l.tool.along) amount = round(amount, 5);
        l.result = l.tool.apply(amount);
        this.edit = Object.assign({}, this.edit, {picked: l.result.picked});
        this.preview(l.result.mesh);
        this.gizmo.detach();
    }

    endLive (keep) {
        const l = this.live;
        if (!l) return;
        this.live = null;
        this.orbit.enabled = true;
        this.canvas.style.cursor = '';
        l.tool.done(keep ? l.result : null);
    }

    /* ---------- Whole parts ---------- */

    /** Handles moved a part: send its new transform (final = end of drag). */
    writeBack (final) {
        const obj = this.gizmo.object;
        if (!obj || obj.userData.partId === undefined) return;
        const e = new THREE.Euler().setFromQuaternion(obj.quaternion, 'YXZ');
        const s = this.snap;
        const patch = {
            x: round(obj.position.x, s ? 5 : 0.1),
            y: round(obj.position.y, s ? 5 : 0.1),
            z: round(obj.position.z, s ? 5 : 0.1),
            pitch: round(deg(e.x), s ? 15 : 0.1),
            yaw: round(-deg(e.y), s ? 15 : 0.1),
            roll: round(-deg(e.z), s ? 15 : 0.1),
            sx: round(obj.scale.x * 100, s ? 5 : 0.1),
            sy: round(obj.scale.y * 100, s ? 5 : 0.1),
            sz: round(obj.scale.z * 100, s ? 5 : 0.1)
        };
        this.outline.setFromObject(obj);
        this.onChange(obj.userData.partId, patch, final);
    }

    /** Re-place one part without rebuilding (number fields). */
    movePart (part) {
        const obj = this.objects.get(part.id);
        if (!obj) return;
        placePart(obj, part);
        if (part.id === this.selected && !this.edit) this.outline.setFromObject(obj);
        this.dirty = true;
    }

    setTool (tool) {
        this.tool = tool;
        const on = tool !== 'select';
        this.gizmo.enabled = on;
        this.helper.visible = on;
        if (on) this.gizmo.setMode({move: 'translate', rotate: 'rotate', scale: 'scale'}[tool]);
        this.dirty = true;
    }

    setSnap (on) {
        this.snap = on;
        this.gizmo.setTranslationSnap(on ? 5 : null);
        this.gizmo.setRotationSnap(on ? THREE.MathUtils.degToRad(15) : null);
        this.gizmo.setScaleSnap(on ? 0.05 : null);
        this.dirty = true;
    }

    /** Frame the whole model (or the picked part, or the picked points). */
    frame () {
        const box = new THREE.Box3();
        const obj = this.editObject();
        const mesh = this.editMesh();
        if (obj && mesh && this.edit.picked.size) {
            obj.updateWorldMatrix(true, false);
            pointsOf(mesh, this.edit.mode, this.edit.picked).forEach(i =>
                box.expandByPoint(new THREE.Vector3(...point(mesh, i)).applyMatrix4(obj.matrixWorld)));
        } else {
            box.setFromObject((this.selected && this.objects.get(this.selected)) || this.parts);
        }
        if (box.isEmpty()) return;
        const center = box.getCenter(new THREE.Vector3());
        const size = Math.max(40, box.getSize(new THREE.Vector3()).length());
        const dir = this.camera.position.clone().sub(this.orbit.target)
            .normalize();
        this.orbit.target.copy(center);
        this.camera.position.copy(center).addScaledVector(dir, size * 1.6);
        this.dirty = true;
    }

    viewFrom (preset) {
        const t = this.orbit.target;
        const d = this.camera.position.distanceTo(t);
        const way = {top: [0, 1, 0.0001], front: [0, 0, 1], side: [1, 0, 0]}[preset] || [0.55, 0.47, 0.68];
        this.camera.position.set(t.x + (way[0] * d), t.y + (way[1] * d), t.z + (way[2] * d));
        this.dirty = true;
    }

    /** Bounds of the parts as placed (for centering the object). */
    bounds () {
        return measure(this.parts);
    }

    /** The model on its own (no editing helpers), for exporting. */
    exportable () {
        const group = new THREE.Group();
        this.model.parts.forEach(part => group.add(buildPart(part, LIB)));
        return group;
    }

    render () {
        if (!this.container.offsetParent) return;
        this.orbit.update();
        if (!this.dirty) return;
        this.dirty = false;
        this.renderer.render(this.scene, this.camera);
    }

    dispose () {
        cancelAnimationFrame(this.raf);
        this.resizeObserver.disconnect();
        this.container.removeEventListener('pointerdown', this.onPointerDown, true);
        window.removeEventListener('pointermove', this.onPointerMove);
        window.removeEventListener('pointerup', this.onPointerUp);
        this.clearOverlay();
        this.gizmo.detach();
        this.gizmo.dispose();
        this.orbit.dispose();
        disposeModel(this.parts);
        this.renderer.dispose();
        this.canvas.remove();
        this.frameBox.remove();
    }
}

export default ModelEditor;
