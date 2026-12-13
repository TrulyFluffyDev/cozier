/**
 * The viewport of the Lighting tab: an orbit camera over the world, drawn with the game's screen effects so what you
 * see is what the game shows. Click a light's marker to pick it, then move it (G) or aim it (R) with the handles.
 */
import {OrbitControls} from 'three/examples/jsm/controls/OrbitControls.js';
import {TransformControls} from 'three/examples/jsm/controls/TransformControls.js';

import Nav, {VIEWS} from './nav';
import {THREE, LAYER_LIGHTS, LAYER_LIGHT_VIEW, addView, getGameCamera, getWorldScene} from './render';
import {getWorld, updateLight} from './state';
import {Post} from './post';

const deg = r => r * 180 / Math.PI;

/** Which way a light points, as [x, y, z]. */
const aimOfData = l => {
    const r = Math.PI / 180;
    return [Math.sin(l.yaw * r) * Math.cos(l.pitch * r), Math.sin(l.pitch * r), -Math.cos(l.yaw * r) * Math.cos(l.pitch * r)];
};

class LightView {
    /**
     * @param {HTMLElement} container where it goes
     * @param {object} on `{pick(id)}`: a light's marker was clicked
     */
    constructor (container, on) {
        this.container = container;
        this.on = on;
        this.world = getWorldScene();
        this.renderer = new THREE.WebGLRenderer({antialias: true, powerPreference: 'high-performance'});
        this.renderer.shadowMap.enabled = true;
        this.renderer.shadowMap.type = THREE.PCFShadowMap;
        this.renderer.setPixelRatio(Math.min(1.5, window.devicePixelRatio || 1));
        this.canvas = this.renderer.domElement;
        container.appendChild(this.canvas);

        this.camera = new THREE.PerspectiveCamera(55, 1, 2, 60000);
        this.camera.layers.enable(LAYER_LIGHTS);
        this.camera.layers.enable(LAYER_LIGHT_VIEW);
        // Start where the game's camera looks from
        const game = getGameCamera();
        if (game) this.camera.position.copy(game.position);
        else this.camera.position.set(900, 650, 1100);
        this.orbit = new OrbitControls(this.camera, this.canvas);
        this.orbit.enableDamping = true;
        this.orbit.dampingFactor = 0.12;
        this.orbit.screenSpacePanning = true;
        this.orbit.target.set(0, 60, 0);
        if (game) {
            this.orbit.target.copy(game.position).addScaledVector(game.getWorldDirection(new THREE.Vector3()), 600);
        }
        this.post = new Post(this.renderer, this.world.scene, this.camera);

        // Handles on a stand-in for the picked light
        this.proxy = new THREE.Object3D();
        this.world.scene.add(this.proxy);
        this.gizmo = new TransformControls(this.camera, this.canvas);
        this.gizmo.setSize(0.8);
        this.helper = this.gizmo.getHelper ? this.gizmo.getHelper() : this.gizmo;
        this.helper.traverse(o => o.layers.set(LAYER_LIGHT_VIEW));
        if (this.gizmo.getRaycaster) this.gizmo.getRaycaster().layers.enableAll();
        this.world.scene.add(this.helper);
        this.gizmo.addEventListener('dragging-changed', e => {
            this.orbit.enabled = !e.value;
            this.dragging = e.value;
        });
        this.gizmo.addEventListener('objectChange', () => this.writeBack());
        this.dirty = true;
        const redraw = () => {
            this.dirty = true;
        };
        this.orbit.addEventListener('change', redraw);
        this.gizmo.addEventListener('change', redraw);
        this.nav = new Nav(container, this.camera, this.orbit, {
            view: name => this.viewFrom(name),
            frame: () => this.frame(),
            moved: redraw
        });

        this.grid = new THREE.GridHelper(6000, 60, 0x7f8fa8, 0x7f8fa8);
        this.grid.material.transparent = true;
        this.grid.material.opacity = 0.12;
        this.grid.material.depthWrite = false;
        this.grid.position.y = 0.5;
        this.grid.layers.set(LAYER_LIGHT_VIEW);
        this.world.scene.add(this.grid);

        this.picked = null;
        this.tool = 'translate';
        this.down = null;
        this.onDown = e => {
            this.down = {x: e.clientX, y: e.clientY, button: e.button};
        };
        this.onUp = e => {
            const d = this.down;
            this.down = null;
            if (!d || d.button !== 0 || this.dragging || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 4) return;
            const id = this.markerAt(e.clientX, e.clientY);
            if (id) this.on.pick(id);
        };
        this.canvas.addEventListener('pointerdown', this.onDown);
        this.canvas.addEventListener('pointerup', this.onUp);
        this.canvas.addEventListener('dblclick', () => this.frame());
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

    markerAt (clientX, clientY) {
        const r = this.canvas.getBoundingClientRect();
        const ray = new THREE.Raycaster();
        ray.layers.set(LAYER_LIGHTS);
        ray.setFromCamera(new THREE.Vector2((((clientX - r.left) / r.width) * 2) - 1,
            -((((clientY - r.top) / r.height) * 2) - 1)), this.camera);
        return this.world.rig.pickMarker(ray);
    }

    /** Which light has the handles (null: none), and whether they move or aim it. */
    select (id, tool) {
        this.picked = id;
        if (tool) this.tool = tool;
        this.dirty = true;
    }

    item () {
        return this.picked ? this.world.rig.items.get(this.picked) : null;
    }

    writeBack () {
        const item = this.item();
        if (!item) return;
        const p = this.proxy.position;
        if (this.tool === 'rotate') {
            // lookAt turns an object's +z toward where it looks
            const aim = new THREE.Vector3(0, 0, 1).applyQuaternion(this.proxy.quaternion);
            updateLight(this.picked, {yaw: Math.round(deg(Math.atan2(aim.x, -aim.z))),
                pitch: Math.round(deg(Math.asin(Math.max(-1, Math.min(1, aim.y)))))});
        } else {
            updateLight(this.picked, {x: Math.round(p.x), y: Math.round(p.y), z: Math.round(p.z)});
        }
    }

    frame () {
        const item = this.item();
        const at = item ? item.light.position : new THREE.Vector3(0, 60, 0);
        const way = this.camera.position.clone().sub(this.orbit.target)
            .normalize();
        this.orbit.target.copy(at);
        this.camera.position.copy(at).addScaledVector(way, item ? 700 : 1400);
        this.dirty = true;
    }

    viewFrom (preset) {
        const t = this.orbit.target;
        const d = Math.max(600, this.camera.position.distanceTo(t));
        const way = new THREE.Vector3(...(VIEWS[preset] || [0.55, 0.5, 0.68])).normalize();
        this.camera.position.copy(t).addScaledVector(way, d);
        this.dirty = true;
    }

    render (dt, changed) {
        if (!this.container.isConnected) return;
        const item = this.item();
        // A light that follows an object is moved by its offset, in the panel
        const handles = item && !item.data.follow && (this.tool === 'translate' || item.kind !== 'point');
        const look = `${this.picked}|${this.tool}|${handles}`;
        if (!this.dirty && !changed && look === this.lastLook && !this.dragging) return;
        this.lastLook = look;
        this.dirty = false;
        if (handles) {
            if (!this.dragging) {
                this.proxy.position.copy(item.light.position);
                this.proxy.lookAt(item.light.position.clone().add(new THREE.Vector3(...aimOfData(item.data))));
            }
            if (this.gizmo.object !== this.proxy) this.gizmo.attach(this.proxy);
            if (this.gizmo.mode !== this.tool) this.gizmo.setMode(this.tool);
            this.helper.visible = true;
        } else if (this.gizmo.object) {
            this.gizmo.detach();
        }
        this.orbit.update();
        this.nav.draw();
        this.world.lookFrom(this.camera);
        this.post.render(getWorld().lighting);
    }

    dispose () {
        this.nav.dispose();
        this.removeView();
        this.resizeObserver.disconnect();
        this.gizmo.detach();
        this.gizmo.dispose();
        this.orbit.dispose();
        this.post.dispose();
        this.world.scene.remove(this.helper);
        this.world.scene.remove(this.grid);
        this.world.scene.remove(this.proxy);
        this.renderer.dispose();
        this.canvas.remove();
    }
}

export default LightView;
