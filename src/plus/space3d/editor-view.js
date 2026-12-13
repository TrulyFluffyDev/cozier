/**
 * The Scene view of the 3D editor: an orbit camera over the shared world, click to select,
 * move / rotate / scale handles, grid and snapping. Only this view sees the editor helpers.
 */
import {OrbitControls} from 'three/examples/jsm/controls/OrbitControls.js';
import {TransformControls} from 'three/examples/jsm/controls/TransformControls.js';

import Nav, {VIEWS} from './nav';
import {THREE, LAYER_EDITOR, LAYER_LIGHTS, addView, getWorldScene, pickWith} from './render';
import {getWorld, touch} from './state';
import {applyTone} from './post';
import {setState} from '../store';

const deg = r => r * 180 / Math.PI;
const round = (v, step = 0.01) => Math.round(v / step) * step;

const originalOf = t => (t && !t.isOriginal && t.sprite.clones[0]) || t;

class EditorView {
    constructor (container, vm) {
        this.container = container;
        this.vm = vm;
        this.world = getWorldScene();
        this.renderer = new THREE.WebGLRenderer({antialias: true, powerPreference: 'high-performance'});
        this.renderer.shadowMap.enabled = true;
        this.renderer.shadowMap.type = THREE.PCFShadowMap;
        this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
        this.renderer.toneMappingExposure = 1.05;
        this.renderer.setPixelRatio(Math.min(1.5, window.devicePixelRatio || 1));
        this.canvas = this.renderer.domElement;
        container.appendChild(this.canvas);

        this.camera = new THREE.PerspectiveCamera(55, 1, 2, 60000);
        this.camera.layers.enable(LAYER_EDITOR);
        this.camera.layers.enable(LAYER_LIGHTS);
        this.camera.position.set(900, 750, 1100);

        this.orbit = new OrbitControls(this.camera, this.canvas);
        this.orbit.enableDamping = true;
        this.orbit.dampingFactor = 0.12;
        this.orbit.screenSpacePanning = true;
        this.orbit.target.set(0, 40, 0);

        this.gizmo = new TransformControls(this.camera, this.canvas);
        this.gizmo.setSize(0.9);
        this.helper = this.gizmo.getHelper ? this.gizmo.getHelper() : this.gizmo;
        this.helper.traverse(o => o.layers.set(LAYER_EDITOR));
        if (this.gizmo.getRaycaster) this.gizmo.getRaycaster().layers.enableAll();
        this.world.scene.add(this.helper);
        this.gizmo.addEventListener('dragging-changed', e => {
            this.orbit.enabled = !e.value;
            this.dragging = e.value;
        });
        this.gizmo.addEventListener('objectChange', () => this.writeBack());
        // Only draw when something changed: the camera, the handles, the selection or the world
        this.dirty = true;
        const redraw = () => {
            this.dirty = true;
        };
        this.orbit.addEventListener('change', redraw);
        this.gizmo.addEventListener('change', redraw);

        this.nav = new Nav(container, this.camera, this.orbit, {
            view: name => this.viewFrom(name),
            frame: () => this.focusSelected(),
            moved: redraw
        });

        this.grid = new THREE.GridHelper(6000, 120, 0x7f8fa8, 0x7f8fa8);
        this.grid.material.transparent = true;
        this.grid.material.opacity = 0.18;
        this.grid.material.depthWrite = false;
        this.grid.position.y = 0.5;
        this.grid.layers.set(LAYER_EDITOR);
        this.world.scene.add(this.grid);

        this.outline = new THREE.BoxHelper(undefined, 0x4cc3ff);
        this.outline.layers.set(LAYER_EDITOR);
        this.outline.material.depthTest = false;
        this.outline.material.transparent = true;
        this.outline.renderOrder = 10;
        this.world.scene.add(this.outline);

        this.tool = 'move';
        this.snap = false;
        this.down = null;
        this.onPointerDown = e => {
            this.down = {x: e.clientX, y: e.clientY, button: e.button};
        };
        this.onPointerUp = e => {
            const d = this.down;
            this.down = null;
            if (!d || d.button !== 0 || this.dragging) return;
            if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > 4) return;
            this.selectAt(e.clientX, e.clientY);
        };
        this.canvas.addEventListener('pointerdown', this.onPointerDown);
        this.canvas.addEventListener('pointerup', this.onPointerUp);
        this.canvas.addEventListener('dblclick', () => this.focusSelected());

        this.resizeObserver = new ResizeObserver(() => this.resize());
        this.resizeObserver.observe(container);
        this.resize();
        this.removeView = addView(this);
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

    ndc (clientX, clientY) {
        const r = this.canvas.getBoundingClientRect();
        return [(((clientX - r.left) / r.width) * 2) - 1, -((((clientY - r.top) / r.height) * 2) - 1)];
    }

    pick (clientX, clientY) {
        const [x, y] = this.ndc(clientX, clientY);
        return pickWith(this.camera, x, y, this.world.meshList());
    }

    selectAt (clientX, clientY) {
        const hit = this.pick(clientX, clientY);
        const target = hit && originalOf(hit.target);
        if (target) {
            this.vm.setEditingTarget(target.id);
        } else {
            const stage = this.vm.runtime.getTargetForStage();
            if (stage) this.vm.setEditingTarget(stage.id);
        }
        setState({engineFocus: null});
    }

    /** Where to put something new: under the cursor, or in front of the camera. */
    dropPoint (clientX, clientY) {
        if (typeof clientX === 'number') {
            const hit = this.pick(clientX, clientY);
            if (hit && hit.point) return hit.point;
        }
        return [Math.round(this.orbit.target.x), 0, Math.round(this.orbit.target.z)];
    }

    selectedMesh () {
        const t = this.vm.editingTarget;
        if (!t || !t.cozier3d) return null;
        const entry = this.world.meshes.get(t);
        return entry ? entry.mesh : null;
    }

    writeBack () {
        const mesh = this.selectedMesh();
        const t = this.vm.editingTarget;
        if (!mesh || !t || !t.cozier3d) return;
        const o = t.cozier3d;
        mesh.rotation.reorder('YXZ');
        Object.assign(o, {
            x: round(mesh.position.x),
            y: round(mesh.position.y),
            z: round(mesh.position.z),
            pitch: round(deg(mesh.rotation.x)),
            yaw: round(-deg(mesh.rotation.y)),
            roll: round(-deg(mesh.rotation.z)),
            sx: round(mesh.scale.x * 100),
            sy: round(mesh.scale.y * 100),
            sz: round(mesh.scale.z * 100)
        });
        touch();
    }

    setTool (tool) {
        this.dirty = true;
        this.tool = tool;
        if (tool !== 'select') this.gizmo.setMode(tool === 'move' ? 'translate' : tool);
    }

    setSnap (on) {
        this.dirty = true;
        this.snap = on;
        this.gizmo.setTranslationSnap(on ? 25 : null);
        this.gizmo.setRotationSnap(on ? THREE.MathUtils.degToRad(15) : null);
        this.gizmo.setScaleSnap(on ? 0.1 : null);
    }

    setLocal (on) {
        this.dirty = true;
        this.gizmo.setSpace(on ? 'local' : 'world');
    }

    setGrid (on) {
        this.dirty = true;
        this.grid.visible = on;
    }

    focusSelected () {
        this.dirty = true;
        const mesh = this.selectedMesh();
        if (!mesh) return;
        const box = new THREE.Box3().setFromObject(mesh);
        const size = box.getSize(new THREE.Vector3()).length();
        const center = box.getCenter(new THREE.Vector3());
        const dir = this.camera.position.clone().sub(this.orbit.target)
            .normalize();
        this.orbit.target.copy(center);
        this.camera.position.copy(center).addScaledVector(dir, Math.max(250, size * 1.6));
    }

    viewFrom (preset) {
        this.dirty = true;
        const t = this.orbit.target;
        const d = Math.max(600, this.camera.position.distanceTo(t));
        const way = new THREE.Vector3(...(VIEWS[preset] || [0.55, 0.5, 0.68])).normalize();
        this.camera.position.copy(t).addScaledVector(way, d);
    }

    /** Camera position and angles, for "set game camera from this view". */
    pose () {
        const e = new THREE.Euler().setFromQuaternion(this.camera.quaternion, 'YXZ');
        return {
            x: Math.round(this.camera.position.x),
            y: Math.round(this.camera.position.y),
            z: Math.round(this.camera.position.z),
            yaw: round(-deg(e.y), 0.1),
            pitch: round(deg(e.x), 0.1)
        };
    }

    render (dt, changed) {
        if (!this.container.offsetParent) return; // hidden
        this.orbit.update();
        const mesh = this.selectedMesh();
        const look = `${mesh ? mesh.uuid : ''}|${this.tool}|${this.grid.visible}`;
        if (!this.dirty && !changed && look === this.lastLook) return;
        this.lastLook = look;
        this.dirty = false;
        if (mesh && mesh.visible !== false) {
            if (this.gizmo.object !== mesh) this.gizmo.attach(mesh);
            this.gizmo.enabled = this.tool !== 'select';
            this.helper.visible = this.tool !== 'select';
            this.outline.setFromObject(mesh);
            this.outline.visible = true;
        } else {
            if (this.gizmo.object) this.gizmo.detach();
            this.outline.visible = false;
        }
        this.nav.draw();
        this.world.lookFrom(this.camera);
        if (getWorld().lighting) applyTone(this.renderer, getWorld().lighting);
        this.renderer.render(this.world.scene, this.camera);
    }

    dispose () {
        this.nav.dispose();
        this.removeView();
        this.resizeObserver.disconnect();
        this.gizmo.detach();
        this.gizmo.dispose();
        this.orbit.dispose();
        this.world.scene.remove(this.helper);
        this.world.scene.remove(this.grid);
        this.world.scene.remove(this.outline);
        this.renderer.dispose();
        this.canvas.remove();
    }
}

export default EditorView;
