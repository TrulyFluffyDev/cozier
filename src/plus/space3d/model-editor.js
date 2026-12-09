/**
 * Model workspace viewport: one object's model on its own, with orbit, grid and move/rotate/scale
 * handles for the picked part. Draws only when something changed.
 */
import * as THREE from 'three';
import {OrbitControls} from 'three/examples/jsm/controls/OrbitControls.js';
import {TransformControls} from 'three/examples/jsm/controls/TransformControls.js';

import {LIB} from './render';
import {buildPart, disposeModel, measure, placePart} from './model';

const deg = r => r * 180 / Math.PI;
const round = (v, step) => Math.round(v / step) * step;

class ModelEditor {
    constructor (container, {onSelect, onChange}) {
        this.container = container;
        this.onSelect = onSelect;
        this.onChange = onChange;

        this.renderer = new THREE.WebGLRenderer({antialias: true});
        this.renderer.setPixelRatio(Math.min(1.5, window.devicePixelRatio || 1));
        this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
        this.canvas = this.renderer.domElement;
        container.appendChild(this.canvas);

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
            if (!e.value && this.gizmo.object) this.writeBack(true);
        });
        this.gizmo.addEventListener('objectChange', () => this.writeBack(false));

        this.dirty = true;
        const redraw = () => {
            this.dirty = true;
        };
        this.orbit.addEventListener('change', redraw);
        this.gizmo.addEventListener('change', redraw);

        this.snap = false;
        this.selected = null;
        this.objects = new Map();
        this.model = null;

        this.down = null;
        this.onPointerDown = e => {
            this.down = {x: e.clientX, y: e.clientY, button: e.button};
        };
        this.onPointerUp = e => {
            const d = this.down;
            this.down = null;
            if (!d || d.button !== 0 || this.dragging) return;
            if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > 4) return;
            this.onSelect(this.pick(e.clientX, e.clientY));
        };
        this.canvas.addEventListener('pointerdown', this.onPointerDown);
        this.canvas.addEventListener('pointerup', this.onPointerUp);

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
     * Show a model. Rebuilds everything unless only the picked part moved.
     * @param {object} model the model
     * @param {?string} selected picked part id
     */
    setModel (model, selected) {
        if (this.dragging) return;
        this.model = model;
        disposeModel(this.parts);
        this.parts.clear();
        this.objects.clear();
        (model ? model.parts : []).forEach(part => {
            const obj = buildPart(part, LIB, () => this.setModel(this.model, this.selected));
            this.parts.add(obj);
            this.objects.set(part.id, obj);
        });
        this.select(selected);
        this.dirty = true;
    }

    select (id) {
        this.selected = id || null;
        const obj = id && this.objects.get(id);
        if (obj) {
            this.gizmo.attach(obj);
            this.outline.setFromObject(obj);
            this.outline.visible = true;
        } else {
            this.gizmo.detach();
            this.outline.visible = false;
        }
        this.dirty = true;
    }

    pick (clientX, clientY) {
        const r = this.canvas.getBoundingClientRect();
        const ndc = new THREE.Vector2((((clientX - r.left) / r.width) * 2) - 1,
            -((((clientY - r.top) / r.height) * 2) - 1));
        const ray = new THREE.Raycaster();
        ray.setFromCamera(ndc, this.camera);
        const hits = ray.intersectObjects(this.parts.children, true);
        if (!hits.length) return null;
        let o = hits[0].object;
        while (o && o.userData.partId === undefined) o = o.parent;
        return o ? o.userData.partId : null;
    }

    /** Handles moved a part: send its new transform (final = end of drag). */
    writeBack (final) {
        const obj = this.gizmo.object;
        if (!obj) return;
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
        if (part.id === this.selected) this.outline.setFromObject(obj);
        this.dirty = true;
    }

    setTool (tool) {
        this.tool = tool;
        if (tool === 'select') {
            this.gizmo.enabled = false;
            this.helper.visible = false;
        } else {
            this.gizmo.enabled = true;
            this.helper.visible = true;
            this.gizmo.setMode({move: 'translate', rotate: 'rotate', scale: 'scale'}[tool]);
        }
        this.dirty = true;
    }

    setSnap (on) {
        this.snap = on;
        this.gizmo.setTranslationSnap(on ? 5 : null);
        this.gizmo.setRotationSnap(on ? THREE.MathUtils.degToRad(15) : null);
        this.gizmo.setScaleSnap(on ? 0.05 : null);
        this.dirty = true;
    }

    /** Frame the whole model (or the picked part). */
    frame () {
        const target = (this.selected && this.objects.get(this.selected)) || this.parts;
        const box = new THREE.Box3().setFromObject(target);
        if (box.isEmpty()) return;
        const center = box.getCenter(new THREE.Vector3());
        const size = box.getSize(new THREE.Vector3()).length() || 100;
        const dir = this.camera.position.clone().sub(this.orbit.target)
            .normalize();
        this.orbit.target.copy(center);
        this.camera.position.copy(center).addScaledVector(dir, size * 1.4);
        this.dirty = true;
    }

    /** Bounds of the parts as placed (for the object's physics box and centering). */
    bounds () {
        return measure(this.parts);
    }

    /** The parts group, for exporting. */
    exportable () {
        return this.parts;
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
        this.gizmo.detach();
        this.gizmo.dispose();
        this.orbit.dispose();
        disposeModel(this.parts);
        this.renderer.dispose();
        this.canvas.remove();
    }
}

export default ModelEditor;
