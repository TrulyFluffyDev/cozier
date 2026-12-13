/**
 * Model workspace viewport: one object's model on its own, with orbit, grid and move/rotate/scale
 * handles. Works on whole parts, or (in edit mode) on the points, edges and faces of one part.
 * Tools can follow the mouse (grab, extrude, bevel, loop cut...): click to finish, Esc to cancel, X / Y / Z
 * to keep to one direction, or type a number. Draws only when something changed.
 */
import * as THREE from 'three';
import {OrbitControls} from 'three/examples/jsm/controls/OrbitControls.js';
import {TransformControls} from 'three/examples/jsm/controls/TransformControls.js';

import Nav, {VIEWS} from './nav';
import {leftTurns} from './camera-preset';
import {applyTexture, onTextureLoad} from './textures';
import {LIB} from './render';
import RigEditor from './rig-editor';
import {boxOfParts, buildPart, buildRig, disposeModel, dressFaces, finishRig, measure, meshGeometry, showSets} from './model';
import {helpersOf, meshWith, mirrorAxes} from './modifiers';
import {faceNormal} from './math';
import {average, convertSelection, count, edgeOf, edgesOf, moveWeighted, point, pointsOf, softWeights} from './poly';

const deg = r => r * 180 / Math.PI;
const round = (v, step) => Math.round(v / step) * step;

const PICKED = new THREE.Color('#ff9d2e');
const DARK_EDGE = new THREE.Color('#0c0f15');
const LIGHT_EDGE = new THREE.Color('#8b97ad');
const POINT = new THREE.Color('#dfe6f2');
const GHOST = '#4cc3ff';

const FOV = 45;
const FLAT = 1.5; // a very long lens from far away: looks flat, and everything else keeps working
const PICTURE_WAY = {front: 'front', side: 'right'};
const AXIS_NAMES = ['X', 'Y', 'Z'];
const GRABS = {move: 'Move', rotate: 'Rotate', scale: 'Scale'};
const unit = a => new THREE.Vector3().setComponent(a, 1);
const show = v => String(Math.round(v * 100) / 100);
/** A typed number, or null while there isn't one yet. */
const typedNumber = text => (text && Number.isFinite(Number(text)) ? Number(text) : null);

/** The light in every view that shows a model on its own. */
const addLights = scene => {
    scene.add(new THREE.HemisphereLight(0xffffff, 0x445066, 1.6));
    const key = new THREE.DirectionalLight(0xffffff, 2);
    key.position.set(300, 500, -400);
    scene.add(key);
    const rim = new THREE.DirectionalLight(0x9fc4ff, 0.8);
    rim.position.set(-400, 200, 300);
    scene.add(rim);
};

class ModelEditor {
    constructor (container, {onSelect, onChange, onPick, onLoop, onBox, onMesh, onMenu, onToolEnd, onRig, onMeasured}) {
        this.container = container;
        this.onSelect = onSelect; // picked a part
        this.onChange = onChange; // handles moved parts: {id: new settings}
        this.onPick = onPick; // clicked a point, edge or face
        this.onLoop = onLoop; // Alt+clicked an edge: wants the whole ring
        this.onBox = onBox; // dragged a box around some
        this.onMesh = onMesh; // handles or a live tool changed the mesh
        this.onContext = onMenu; // right click
        this.onToolEnd = onToolEnd; // a live tool finished or was cancelled
        this.onRig = onRig; // what rig mode tells, see rig-editor.js
        this.onMeasured = onMeasured; // the model's bounds, once everything in it has loaded
        this.rig = null; // a RigEditor while in rig mode

        this.renderer = new THREE.WebGLRenderer({antialias: true});
        this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
        this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
        this.canvas = this.renderer.domElement;
        container.appendChild(this.canvas);
        this.frameBox = document.createElement('div');
        this.frameBox.style.cssText = 'position:absolute;display:none;pointer-events:none;' +
            'border:1px dashed #ff9d2e;background:rgba(255,157,46,.08)';
        container.appendChild(this.frameBox);
        this.status = document.createElement('div');
        this.status.style.cssText = 'position:absolute;left:44px;top:8px;pointer-events:none;' +
            'font-size:11px;color:#dfe6f2;text-shadow:0 1px 2px #000;white-space:pre';
        container.appendChild(this.status);
        this.ring = document.createElement('div');
        this.ring.style.cssText = 'position:absolute;display:none;pointer-events:none;border-radius:50%;' +
            'border:1px solid rgba(223,230,242,.6);transform:translate(-50%,-50%)';
        container.appendChild(this.ring);

        this.scene = new THREE.Scene();
        this.scene.background = new THREE.Color('#1b1f27');
        addLights(this.scene);

        this.grid = new THREE.GridHelper(1000, 40, 0x56627a, 0x2f3644);
        this.scene.add(this.grid);

        this.camera = new THREE.PerspectiveCamera(FOV, 1, 1, 20000);
        this.camera.position.set(260, 200, -320);
        this.orbit = new OrbitControls(this.camera, this.canvas);
        this.orbit.enableDamping = true;
        this.orbit.dampingFactor = 0.14;
        this.orbit.screenSpacePanning = true;
        this.nav = new Nav(container, this.camera, this.orbit, {
            view: name => this.viewFrom(name),
            frame: () => this.frame(),
            flat: () => this.toggleFlat(),
            moved: () => {
                this.dirty = true;
            }
        });

        this.pictures = new THREE.Group(); // reference pictures
        this.scene.add(this.pictures);
        this.parts = new THREE.Group();
        this.scene.add(this.parts);
        this.outlines = new THREE.Group(); // a box around every picked part, the active one brightest
        this.scene.add(this.outlines);

        this.gizmo = new TransformControls(this.camera, this.canvas);
        this.gizmo.setSize(0.85);
        this.helper = this.gizmo.getHelper ? this.gizmo.getHelper() : this.gizmo;
        this.scene.add(this.helper);
        this.gizmo.addEventListener('dragging-changed', e => {
            this.orbit.enabled = !e.value;
            this.dragging = e.value;
            if (this.rig) {
                if (e.value) this.rig.startDrag();
                else this.rig.endDrag();
                return;
            }
            if (e.value) this.rememberPicked();
            if (this.edit) {
                if (e.value) this.startMeshDrag();
                else this.endMeshDrag();
            } else if (!e.value && this.gizmo.object) {
                this.writeBack();
            }
        });
        this.gizmo.addEventListener('objectChange', () => {
            if (this.rig) this.rig.drag();
            else if (this.edit) this.meshDrag();
            else this.dragOthers();
        });

        this.dirty = true;
        const redraw = () => {
            this.dirty = true;
        };
        this.orbit.addEventListener('change', () => {
            redraw();
            if (!this.flat) return;
            const way = this.camera.position.clone().sub(this.orbit.target)
                .normalize();
            // Turned away from a flat view: back to normal
            if (VIEWS[this.flat] && way.dot(new THREE.Vector3(...VIEWS[this.flat]).normalize()) < 0.9998) this.setFlat(null);
        });
        this.gizmo.addEventListener('change', redraw);

        this.snap = false;
        this.xray = false;
        this.selected = null; // the active part
        this.picked = []; // all picked parts, the active one last
        this.wire = false;
        this.objects = new Map();
        this.model = null;
        this.edit = null; // {id, mode, picked}
        this.live = null; // a tool following the mouse
        this.flat = null; // looking straight from one side, without perspective
        this.soft = false; // nearby points come along
        this.reach = 60;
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
            if (this.rig && this.rig.down(e)) {
                e.stopImmediatePropagation();
                return;
            }
            this.down = {x: e.clientX, y: e.clientY, button: e.button, handle: !!this.gizmo.axis};
            const free = !this.rig && (this.tool === 'select' || !leftTurns()) && !e.altKey && !this.gizmo.axis;
            if ((this.boxing || free) && e.button === 0 && e.target === this.canvas) {
                e.stopImmediatePropagation();
                this.down.box = true;
                this.down.asked = this.boxing;
            }
        };
        this.onPointerMove = e => {
            this.pointer = {x: e.clientX, y: e.clientY};
            if (this.live) this.moveLive();
            else if (this.rig) this.rig.move(e);
            if (this.down && this.down.box) this.drawBox(e.clientX, e.clientY);
        };
        this.onPointerUp = e => {
            if (this.rig && this.rig.up()) return;
            const d = this.down;
            this.down = null;
            if (!d) return;
            const still = Math.hypot(e.clientX - d.x, e.clientY - d.y) <= 4;
            if (d.button === 2 && still && e.target === this.canvas) {
                if (this.rig) this.rig.click(e);
                this.onContext(e.clientX, e.clientY, this.edit || this.rig ? null : this.pick(e.clientX, e.clientY));
                return;
            }
            if (d.button !== 0 || (!d.box && e.target !== this.canvas)) return;
            if (d.box) {
                this.boxing = false;
                this.frameBox.style.display = 'none';
                this.canvas.style.cursor = '';
                if (!still || d.asked) {
                    this.onBox(this.pickBox(d.x, d.y, e.clientX, e.clientY), e.shiftKey);
                    return;
                }
            }
            if (this.dragging || d.handle) return;
            if (!still) return;
            if (this.rig) {
                this.rig.click(e);
                return;
            }
            if (this.edit && e.altKey) {
                const hit = this.nearestEdge(e.clientX, e.clientY, 30);
                if (hit) this.onLoop(hit.key, e.shiftKey);
            } else if (this.edit) this.onPick(this.pickElement(e.clientX, e.clientY), e.shiftKey);
            else this.onSelect(this.pick(e.clientX, e.clientY), e.shiftKey);
        };
        this.onMenu = e => e.preventDefault();
        this.onWheel = e => {
            const l = this.live;
            if (!l && !(this.drag && this.soft)) return;
            e.preventDefault();
            e.stopImmediatePropagation();
            const up = e.deltaY < 0;
            if (l && l.max) {
                l.steps = Math.max(1, Math.min(l.max, l.steps + (up ? 1 : -1)));
                this.moveLive();
            } else if (this.soft) {
                this.reach = Math.max(5, Math.min(1000, this.reach * (up ? 1.15 : 1 / 1.15)));
                if (l) this.moveLive();
                else this.meshDrag();
            }
        };
        container.addEventListener('wheel', this.onWheel, {capture: true, passive: false});
        // First in line, so live tools and box select can keep the mouse from the camera
        this.canvas.parentElement.addEventListener('pointerdown', this.onPointerDown, true);
        window.addEventListener('pointermove', this.onPointerMove);
        window.addEventListener('pointerup', this.onPointerUp);
        this.canvas.addEventListener('contextmenu', this.onMenu);

        this.offTextures = onTextureLoad(redraw);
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
     * @param {string[]} picked ids of picked parts, the active one last
     */
    setModel (model, picked = this.picked) {
        if (this.dragging) return;
        this.model = model;
        this.clearOverlay();
        disposeModel(this.parts);
        this.parts.clear();
        this.objects.clear();
        const helpers = model ? helpersOf(model) : new Set();
        (model ? model.parts : []).forEach(part => {
            const obj = buildPart(part, LIB, () => this.setModel(this.model), model);
            obj.visible = !part.hidden;
            this.showLook(obj);
            if (helpers.has(part.id)) this.makeGhost(obj);
            this.parts.add(obj);
            this.objects.set(part.id, obj);
        });
        showSets(this.parts, model);
        this.box = boxOfParts(this.parts);
        const loading = model && model.parts.some(p => p.kind === 'mesh' && !p.hidden && !this.objects.get(p.id).children.length);
        // The floor goes under the model once, and then stays put: moving parts down doesn't take it along
        const bottom = this.box.min.y;
        if (!this.floorSet && !loading && Number.isFinite(bottom)) {
            this.grid.position.y = bottom - 0.2;
            this.floorSet = true;
        }
        this.select(picked);
        if (model && !loading && this.onMeasured) this.onMeasured(this.bounds());
        this.dirty = true;
    }

    /** Wireframe, and plain colors without textures. Only here: the Scene keeps its look. */
    showLook (obj) {
        if (!this.wire && !this.plain) return;
        obj.traverse(o => {
            if (!o.isMesh) return;
            // An imported model's materials are shared with the Scene: change copies of them
            if (o.userData.partId === undefined && !o.userData.ownMaterial) {
                o.material = Array.isArray(o.material) ? o.material.map(m => m.clone()) : o.material.clone();
                o.userData.ownMaterial = true;
            }
            [].concat(o.material).forEach(m => {
                m.wireframe = this.wire;
                if (this.plain && m.map) {
                    m.map = null;
                    if (m.color && m.color.getHex() === 0xffffff) m.color.set('#c8cdd6');
                    m.needsUpdate = true;
                }
            });
        });
    }

    setWire (on) {
        this.wire = on;
        if (this.model) this.setModel(this.model);
    }

    setPlain (on) {
        this.plain = on;
        if (this.model) this.setModel(this.model);
    }

    /** A part that only cuts others: see-through, with its edges drawn. */
    makeGhost (obj) {
        obj.userData.helper = true;
        const meshes = [];
        obj.traverse(o => o.isMesh && meshes.push(o));
        meshes.forEach(o => {
            o.material = new THREE.MeshBasicMaterial({color: GHOST,
                transparent: true,
                opacity: 0.12,
                depthWrite: false,
                side: THREE.DoubleSide});
            o.castShadow = false;
            const lines = new THREE.LineSegments(new THREE.EdgesGeometry(o.geometry, 20),
                new THREE.LineBasicMaterial({color: GHOST, transparent: true, opacity: 0.7}));
            lines.raycast = () => {};
            o.add(lines);
        });
    }

    /** Show other choices of expression sets for a moment (null: what the model says). */
    previewSets (choice) {
        if (!this.model) return;
        this.parts.traverse(o => {
            if (!o.userData.sub) return;
            const part = this.model.parts.find(p => p.id === o.userData.of) || {};
            o.visible = !((part.subs || {})[o.userData.sub] || {}).hidden;
        });
        showSets(this.parts, this.model, choice);
        this.dirty = true;
    }

    select (ids) {
        this.picked = ids.filter(id => this.objects.has(id));
        // Out of Edit Mode, its points and lines go
        if (!this.edit || this.rig) this.clearOverlay();
        this.selected = this.picked[this.picked.length - 1] || null;
        const obj = this.selected && this.objects.get(this.selected);
        this.outlines.children.slice().forEach(o => {
            o.geometry.dispose();
            o.material.dispose();
            o.removeFromParent();
        });
        if (this.rig) {
            this.rig.place();
        } else if (this.edit) {
            this.drawOverlay();
        } else {
            this.picked.forEach(id => {
                const box = new THREE.BoxHelper(this.objects.get(id), id === this.selected ? 0xffa53a : 0xd9681d);
                box.material.depthTest = false;
                box.material.toneMapped = false;
                box.renderOrder = 10;
                box.raycast = () => {};
                box.userData.id = id;
                this.outlines.add(box);
            });
            if (obj && obj.visible) {
                this.gizmo.attach(obj);
                this.gizmo.setSpace('local');
                this.helper.visible = this.tool !== 'select';
            } else {
                this.gizmo.detach();
            }
        }
        this.dirty = true;
    }

    /** The boxes around picked parts, after they moved. */
    outlineAll () {
        this.outlines.children.forEach(box => box.setFromObject(this.objects.get(box.userData.id)));
        this.dirty = true;
    }

    /** Where the picked parts are when a drag starts. */
    rememberPicked () {
        this.before = new Map(this.picked.map(id => {
            const obj = this.objects.get(id);
            obj.updateMatrix();
            return [id, obj.matrix.clone()];
        }));
    }

    /** The other picked parts do what the active one does. */
    dragOthers () {
        const lead = this.gizmo.object;
        if (!lead || !this.before || !this.before.has(this.selected)) return;
        lead.updateMatrix();
        const by = lead.matrix.clone().multiply(this.before.get(this.selected).clone()
            .invert());
        this.before.forEach((m, id) => {
            if (id === this.selected) return;
            const obj = this.objects.get(id);
            by.clone().multiply(m)
                .decompose(obj.position, obj.quaternion, obj.scale);
        });
        this.outlineAll();
    }

    rayAt (clientX, clientY) {
        const r = this.canvas.getBoundingClientRect();
        const ray = new THREE.Raycaster();
        ray.setFromCamera(new THREE.Vector2((((clientX - r.left) / r.width) * 2) - 1,
            -((((clientY - r.top) / r.height) * 2) - 1)), this.camera);
        return ray;
    }

    pick (clientX, clientY) {
        const hits = this.rayAt(clientX, clientY).intersectObjects(this.parts.children.filter(o => o.visible), true);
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
        this.select(this.picked);
    }

    /** Show and edit the bones ({picked, end, brush}), or stop that (null). */
    setRig (state) {
        if (!state) {
            if (!this.rig) return;
            const {rig} = this;
            rig.hideWeights();
            this.rig = null;
            rig.dispose();
            this.select(this.picked);
            return;
        }
        if (!this.rig) {
            this.rig = new RigEditor(this, this.onRig);
            this.select(this.picked);
        }
        this.rig.update(this.model, state);
    }

    setXray (on) {
        this.xray = on;
        this.dirty = true;
        if (this.edit) this.drawOverlay();
    }

    editObject () {
        return this.edit ? this.objects.get(this.edit.id) : null;
    }

    editMesh () {
        const part = this.model && this.edit && this.model.parts.find(p => p.id === this.edit.id);
        return part && part.mesh;
    }

    editPart () {
        return this.model && this.edit && this.model.parts.find(p => p.id === this.edit.id);
    }

    /** The mesh being edited on its own, without modifiers: what clicks and "is it hidden" are tested on. */
    cage () {
        const obj = this.editObject();
        const mesh = this.editMesh();
        if (!this.cageMesh || this.cageMesh.userData.mesh !== mesh) {
            if (this.cageMesh) this.cageMesh.geometry.dispose();
            this.cageMesh = new THREE.Mesh(meshGeometry(mesh), new THREE.MeshBasicMaterial({side: THREE.DoubleSide}));
            this.cageMesh.userData.mesh = mesh;
        }
        obj.updateWorldMatrix(true, false);
        this.cageMesh.matrixWorld.copy(obj.matrixWorld);
        return this.cageMesh;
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
        group.userData.helper = true;
        const points = pointsOf(mesh, mode, picked);
        // With modifiers the lines can float in front of the dark background
        const EDGE = (this.editPart().mods || []).some(m => m.on) ? LIGHT_EDGE : DARK_EDGE;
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
        const part = this.editPart();
        if (!obj || !part) return;
        if (obj.geometry.userData.face) obj.geometry.dispose();
        const ghost = obj.userData.helper;
        const shown = meshWith(Object.assign({}, part, {mesh}), this.model);
        obj.geometry = meshGeometry(shown, part.smooth, ghost ? null : part.color);
        if (ghost) {
            // just the shape
        } else if (Array.isArray(obj.material)) {
            dressFaces(obj, part, shown, null);
        } else if (part.tex) {
            applyTexture(obj, part.tex, [part.sx / 100, part.sy / 100, part.sz / 100]);
        }
        this.drawOverlay(mesh, keepPivot);
    }

    startMeshDrag () {
        const mesh = this.editMesh();
        if (!mesh || !this.pivot) return;
        this.pivot.updateMatrix();
        const points = pointsOf(mesh, this.edit.mode, this.edit.picked);
        this.drag = {mesh,
            points,
            middle: average(Array.from(points).map(i => point(mesh, i))),
            stuck: mirrorAxes(this.editPart()),
            undo: this.pivot.matrix.clone().invert(),
            result: null};
    }

    /** How much each point follows, with the reach of a soft move. */
    weightsFor (d) {
        const reach = this.soft ? this.reach : 0;
        if (!d.weights || d.reach !== reach) {
            d.weights = softWeights(d.mesh, d.points, reach);
            d.reach = reach;
        }
        this.drawRing(d.middle);
        return d.weights;
    }

    /** The circle that shows how far a soft move reaches. */
    drawRing (middle) {
        const on = this.soft && middle && this.editObject();
        this.ring.style.display = on ? 'block' : 'none';
        if (!on) return;
        const r = this.container.getBoundingClientRect();
        const at = this.project(this.editObject(), middle);
        const size = 2 * this.reach / this.unitsPerPixel(at.world);
        Object.assign(this.ring.style, {left: `${at.x - r.left}px`,
            top: `${at.y - r.top}px`,
            width: `${size}px`,
            height: `${size}px`});
    }

    /** How big one pixel is at a place in the world. */
    unitsPerPixel (world) {
        const d = this.camera.position.distanceTo(world);
        return 2 * d * Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)) / (this.canvas.clientHeight || 1);
    }

    meshDrag () {
        const d = this.drag;
        if (!d || !this.pivot) return;
        this.pivot.updateMatrix();
        const m = this.pivot.matrix.clone().multiply(d.undo);
        const p = new THREE.Vector3();
        d.result = moveWeighted(d.mesh, this.weightsFor(d), v => p.set(v[0], v[1], v[2]).applyMatrix4(m)
            .toArray(), d.stuck);
        this.preview(d.result, true);
    }

    endMeshDrag () {
        const d = this.drag;
        this.drag = null;
        this.drawRing(null);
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
    covered (world) {
        if (this.xray) return false;
        const dir = world.clone().sub(this.camera.position);
        const far = dir.length();
        const ray = new THREE.Raycaster(this.camera.position, dir.normalize());
        const hit = ray.intersectObject(this.cage(), false)[0];
        return !!hit && hit.distance < far - Math.max(0.5, Math.min(2, far * 0.002));
    }

    /**
     * The visible edge closest to a place on screen.
     * @param {number} x screen position
     * @param {number} y screen position
     * @param {number} most how many pixels away it may be
     * @return {?{key: string, t: number}} the edge, and how far along it (0 to 1)
     */
    nearestEdge (x, y, most) {
        const obj = this.editObject();
        const mesh = this.editMesh();
        if (!obj || !mesh) return null;
        obj.updateWorldMatrix(true, false);
        const spots = [];
        for (let i = 0; i < count(mesh); i++) spots.push(this.project(obj, point(mesh, i)));
        const found = [];
        edgesOf(mesh).forEach(key => {
            const [a, b] = edgeOf(key).map(i => spots[i]);
            if (!a.front || !b.front) return;
            const l = ((b.x - a.x) ** 2) + ((b.y - a.y) ** 2) || 1;
            const t = Math.max(0, Math.min(1, (((x - a.x) * (b.x - a.x)) + ((y - a.y) * (b.y - a.y))) / l));
            const d = Math.hypot(a.x + ((b.x - a.x) * t) - x, a.y + ((b.y - a.y) * t) - y);
            if (d < most) found.push({key, d, t, world: a.world.clone().lerp(b.world, t)});
        });
        found.sort((a, b) => a.d - b.d);
        return found.find(f => !this.covered(f.world)) || null;
    }

    pickElement (x, y) {
        const obj = this.editObject();
        const mesh = this.editMesh();
        if (!obj || !mesh) return null;
        obj.updateWorldMatrix(true, false);
        if (this.edit.mode === 'face') {
            const cage = this.cage();
            const hit = this.rayAt(x, y).intersectObject(cage, false)[0];
            return hit ? cage.geometry.userData.face[hit.faceIndex] : null;
        }
        if (this.edit.mode === 'edge') {
            const hit = this.nearestEdge(x, y, 10);
            return hit ? hit.key : null;
        }
        const found = [];
        for (let i = 0; i < count(mesh); i++) {
            const at = this.project(obj, point(mesh, i));
            const d = Math.hypot(at.x - x, at.y - y);
            if (at.front && d < 14) found.push({key: i, d, world: at.world});
        }
        found.sort((a, b) => a.d - b.d);
        const best = found.find(f => !this.covered(f.world));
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
        const inside = s => s.front && s.x >= Math.min(x0, x1) && s.x <= Math.max(x0, x1) &&
            s.y >= Math.min(y0, y1) && s.y <= Math.max(y0, y1);
        if (!this.edit) {
            const found = [];
            this.objects.forEach((o, id) => {
                if (!o.visible) return;
                const c = new THREE.Box3().setFromObject(o)
                    .getCenter(new THREE.Vector3());
                if (inside(this.project({matrixWorld: new THREE.Matrix4()}, c.toArray()))) found.push(id);
            });
            return found;
        }
        const obj = this.editObject();
        const mesh = this.editMesh();
        if (!obj || !mesh) return new Set();
        obj.updateWorldMatrix(true, false);
        const points = new Set();
        for (let i = 0; i < count(mesh); i++) {
            const s = this.project(obj, point(mesh, i));
            if (inside(s) && !this.covered(s.world)) points.add(i);
        }
        return convertSelection(mesh, points, this.edit.mode);
    }

    /* ---------- Tools that follow the mouse ---------- */

    say (text) {
        this.status.textContent = text || '';
    }

    /** Start following the mouse. `update` is called for every move, `done` with its last result (or null). */
    begin (live) {
        this.live = Object.assign({from: Object.assign({}, this.pointer), typed: '', axis: -1, steps: 1, result: null}, live);
        this.orbit.enabled = false;
        this.gizmo.detach();
        this.canvas.style.cursor = 'move';
        this.moveLive();
    }

    moveLive () {
        const l = this.live;
        l.result = l.update(l);
        this.gizmo.detach();
        this.dirty = true;
    }

    endLive (keep) {
        const l = this.live;
        if (!l) return;
        this.live = null;
        this.orbit.enabled = true;
        this.canvas.style.cursor = '';
        this.say('');
        this.drawRing(null);
        l.done(keep ? l.result : null);
        if (this.onToolEnd) this.onToolEnd();
        this.dirty = true;
    }

    /** Keys while a tool follows the mouse: numbers, and X / Y / Z to keep to one direction. */
    liveKey (key) {
        const l = this.live;
        const axis = ['x', 'y', 'z'].indexOf(key);
        if (key === 'escape') this.endLive(false);
        else if (key === 'enter') this.endLive(true);
        else if (axis >= 0 && l.axes) l.axis = l.axis === axis ? -1 : axis;
        else if (/^[0-9.]$/.test(key)) l.typed += key;
        else if (key === '-') l.typed = l.typed.startsWith('-') ? l.typed.slice(1) : `-${l.typed}`;
        else if (key === 'backspace') l.typed = l.typed.slice(0, -1);
        else return;
        if (this.live) this.moveLive();
    }

    /** Pixels on screen for one unit in a direction: [x, y] to multiply the mouse's way with. */
    wayAlong (obj, from, dir) {
        const a = this.project(obj, from);
        const b = this.project(obj, from.map((v, i) => v + (dir[i] * 10)));
        const dx = (b.x - a.x) / 10;
        const dy = (b.y - a.y) / 10;
        const l = (dx * dx) + (dy * dy);
        // Looking straight along it: use up/down instead
        return l > 0.01 ? [dx / l, dy / l] : [0, -1];
    }

    /**
     * Run a tool with an amount until you click (or cancel with Esc / right click).
     * @param {object} tool the tool
     * @param {string} tool.name shown while it runs
     * @param {function(number, number): {mesh: object, picked: Set}} tool.apply result for an amount (and steps)
     * @param {?number[]} tool.along direction to measure the mouse along (else left/right)
     * @param {?number} tool.part left/right counts as parts of a whole, shown times this (else as units)
     * @param {?number} tool.max the wheel changes the steps, up to this many
     * @param {?string} tool.hint what the wheel does
     * @param {function(?object)} tool.done called with the last result, or null when cancelled
     */
    startLive (tool) {
        const obj = this.editObject();
        const mesh = this.editMesh();
        if (!obj || !mesh) return;
        obj.updateWorldMatrix(true, false);
        const middle = average(Array.from(pointsOf(mesh, this.edit.mode, this.edit.picked)).map(i => point(mesh, i)));
        let way = [1 / 250, 0];
        if (tool.along) way = this.wayAlong(obj, middle, tool.along);
        else if (!tool.part) way = [this.unitsPerPixel(this.project(obj, middle).world), 0];
        const times = tool.part || 1;
        this.begin({max: tool.max,
            done: tool.done,
            update: l => {
                const typed = typedNumber(l.typed);
                let amount = ((this.pointer.x - l.from.x) * way[0]) + ((this.pointer.y - l.from.y) * way[1]);
                if (this.snap && !tool.part) amount = round(amount, 5);
                if (typed !== null) amount = typed / times;
                const result = Object.assign(tool.apply(amount, l.steps), {amount, steps: l.steps});
                this.edit = Object.assign({}, this.edit, {picked: result.picked});
                this.preview(result.mesh);
                this.say(`${tool.name} ${l.typed || show(amount * times)}${tool.part ? '%' : ''}${
                    tool.hint ? ` · wheel: ${tool.hint} (${l.steps})` : ''}`);
                return result;
            }});
    }

    /**
     * Run a tool on whatever edge the mouse points at.
     * @param {object} tool the tool
     * @param {string} tool.name shown while it runs
     * @param {function(string, number, number): ?{mesh: object, picked: Set}} tool.apply result for an edge, how far
     * along it (0 to 1), and steps
     * @param {number} tool.max the wheel changes the steps, up to this many
     * @param {string} tool.hint what the wheel does
     * @param {function(?object)} tool.done called with the last result, or null when cancelled
     */
    startPointing (tool) {
        const before = this.edit;
        this.begin({max: tool.max,
            done: tool.done,
            update: l => {
                const hit = this.nearestEdge(this.pointer.x, this.pointer.y, 60);
                const at = hit && (Math.abs(hit.t - 0.5) < 0.08 ? 0.5 : Math.max(0.02, Math.min(0.98, hit.t)));
                const result = hit && tool.apply(hit.key, at, l.steps);
                if (result) Object.assign(result, {key: hit.key, at, steps: l.steps});
                this.edit = result ? Object.assign({}, before, {picked: result.picked, mode: 'edge'}) : before;
                this.preview(result ? result.mesh : this.editMesh());
                this.say(`${tool.name}: ${hit ? 'click to cut' : 'point at an edge'} · wheel: ${tool.hint} (${l.steps})`);
                return result;
            }});
    }

    /**
     * Move, rotate or scale what is picked (points, or the whole part) with the mouse.
     * @param {string} kind 'move', 'rotate' or 'scale'
     * @return {boolean} false when nothing is picked
     */
    startGrab (kind) {
        if (this.rig) return this.rig.grab(kind);
        const obj = this.edit ? this.editObject() : this.objects.get(this.selected);
        const mesh = this.edit && this.editMesh();
        if (!obj || (this.edit && !(mesh && this.edit.picked.size))) return false;
        obj.updateWorldMatrix(true, false);
        this.rememberPicked();
        const space = mesh ? obj.matrixWorld.clone() : new THREE.Matrix4();
        const back = space.clone().invert();
        const start = {position: obj.position.clone(), quaternion: obj.quaternion.clone(), scale: obj.scale.clone()};
        const d = mesh ? {mesh, points: pointsOf(mesh, this.edit.mode, this.edit.picked)} : null;
        if (d) d.middle = average(Array.from(d.points).map(i => point(mesh, i)));
        const stuck = d ? mirrorAxes(this.editPart()) : [];
        const middle = d ? new THREE.Vector3(...d.middle) : start.position.clone();
        const center = middle.clone().applyMatrix4(space);
        const holder = {matrixWorld: space};
        const eye = this.camera.position.clone().sub(center)
            .normalize();
        const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(eye, center);
        const spotAt = p => this.rayAt(p.x, p.y).ray.intersectPlane(plane, new THREE.Vector3()) || center.clone();
        const flat = this.project(holder, middle.toArray());
        const around = p => Math.atan2(p.y - flat.y, p.x - flat.x);
        const away = p => Math.hypot(p.x - flat.x, p.y - flat.y);

        const matrixFor = l => {
            const typed = typedNumber(l.typed);
            const axis = l.axis < 0 && typed !== null && kind === 'move' ? 0 : l.axis;
            const name = `${GRABS[kind]}${axis < 0 ? '' : ` ${AXIS_NAMES[axis]}`}`;
            const step = (v, size) => (this.snap && typed === null ? round(v, size) : v);
            const m = new THREE.Matrix4();
            if (kind === 'move') {
                const by = new THREE.Vector3();
                if (axis >= 0) {
                    const way = this.wayAlong(holder, middle.toArray(), unit(axis).toArray());
                    const amount = ((this.pointer.x - l.from.x) * way[0]) + ((this.pointer.y - l.from.y) * way[1]);
                    by.setComponent(axis, typed === null ? step(amount, 5) : typed);
                    this.say(`${name} ${l.typed || show(by.getComponent(axis))}`);
                } else {
                    const to = center.clone().add(spotAt(this.pointer))
                        .sub(spotAt(l.from));
                    by.copy(to.applyMatrix4(back).sub(middle));
                    by.set(step(by.x, 5), step(by.y, 5), step(by.z, 5));
                    this.say(`${name} ${by.toArray().map(v => show(v))
                        .join(', ')}`);
                }
                return m.makeTranslation(by.x, by.y, by.z);
            }
            const aside = new THREE.Matrix4().makeTranslation(-middle.x, -middle.y, -middle.z);
            if (kind === 'rotate') {
                let way = eye.clone().transformDirection(back);
                let angle = around(l.from) - around(this.pointer);
                if (axis >= 0) {
                    way = unit(axis);
                    if (way.clone().transformDirection(space)
                        .dot(eye) < 0) angle = -angle;
                }
                angle = Math.atan2(Math.sin(angle), Math.cos(angle));
                angle = typed === null ? step(angle, Math.PI / 12) : THREE.MathUtils.degToRad(typed);
                this.say(`${name} ${l.typed || show(deg(angle))}°`);
                m.makeRotationAxis(way, angle);
            } else {
                const size = typed === null ? step(away(this.pointer) / Math.max(1, away(l.from)), 0.05) : typed;
                l.size = [0, 1, 2].map(a => (axis < 0 || a === axis ? size : 1));
                this.say(`${name} ${l.typed || show(size)}`);
                m.makeScale(...l.size);
            }
            return m.multiply(aside).premultiply(new THREE.Matrix4().makeTranslation(middle.x, middle.y, middle.z));
        };

        const p = new THREE.Vector3();
        this.begin({axes: true,
            update: l => {
                const m = matrixFor(l);
                if (d) {
                    const next = moveWeighted(mesh, this.weightsFor(d), v => p.set(v[0], v[1], v[2]).applyMatrix4(m)
                        .toArray(), stuck);
                    this.preview(next);
                    return next;
                }
                if (kind === 'scale') {
                    // Parts stretch along their own sides
                    l.size.forEach((v, a) => obj.scale.setComponent(a, Math.max(0.01, start.scale.getComponent(a) * Math.abs(v))));
                } else {
                    m.multiply(new THREE.Matrix4().compose(start.position, start.quaternion, start.scale))
                        .decompose(obj.position, obj.quaternion, obj.scale);
                }
                this.dragLead(obj);
                return true;
            },
            done: result => {
                if (d) {
                    if (result) {
                        this.onMesh(result);
                    } else {
                        this.preview(mesh);
                    }
                    return;
                }
                if (!result) {
                    obj.position.copy(start.position);
                    obj.quaternion.copy(start.quaternion);
                    obj.scale.copy(start.scale);
                    this.dragLead(obj);
                }
                this.select(this.picked);
                if (result) this.writeBack(true);
            }});
        return true;
    }

    /* ---------- Whole parts ---------- */

    dragLead (obj) {
        obj.updateMatrix();
        const by = obj.matrix.clone().multiply(this.before.get(this.selected).clone()
            .invert());
        this.before.forEach((m, id) => {
            const o = this.objects.get(id);
            if (o !== obj) {
                by.clone().multiply(m)
                    .decompose(o.position, o.quaternion, o.scale);
            }
        });
        this.outlineAll();
    }

    /** Parts were moved: send their new places (exact = don't snap them again). */
    writeBack (exact) {
        const patches = {};
        this.picked.forEach(id => {
            patches[id] = this.placeOf(this.objects.get(id), exact || id !== this.selected);
        });
        this.outlineAll();
        if (this.picked.length) this.onChange(patches);
    }

    placeOf (obj, exact) {
        const e = new THREE.Euler().setFromQuaternion(obj.quaternion, 'YXZ');
        const s = this.snap && !exact;
        return {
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
    }

    setTool (tool) {
        this.tool = tool;
        const on = tool !== 'select';
        this.gizmo.enabled = on;
        this.helper.visible = on && !!this.gizmo.object;
        if (on) this.gizmo.setMode({move: 'translate', rotate: 'rotate', scale: 'scale'}[tool]);
        if (this.rig) this.rig.place();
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
            this.picked.forEach(id => box.expandByObject(this.objects.get(id)));
            if (box.isEmpty()) box.copy(boxOfParts(this.parts));
        }
        if (box.isEmpty()) return;
        const center = box.getCenter(new THREE.Vector3());
        const size = Math.max(40, box.getSize(new THREE.Vector3()).length());
        const dir = this.camera.position.clone().sub(this.orbit.target)
            .normalize();
        this.orbit.target.copy(center);
        this.camera.position.copy(center).addScaledVector(dir, size * 1.6 * this.lens());
        this.dirty = true;
    }

    /** How much further away the camera is because of its lens. */
    lens () {
        return Math.tan(THREE.MathUtils.degToRad(FOV / 2)) / Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
    }

    /** Perspective on or off, from where you are. */
    toggleFlat () {
        this.setFlat(this.flat ? null : 'free');
    }

    /** Flat pictures without perspective ('top', 'front'...; 'free' stays where you are), or back to normal (null). */
    setFlat (view) {
        this.flat = view;
        const before = this.lens();
        this.camera.fov = view ? FLAT : FOV;
        this.camera.updateProjectionMatrix();
        const t = this.orbit.target;
        const d = this.camera.position.distanceTo(t) * this.lens() / before;
        const way = VIEWS[view] ? new THREE.Vector3(...VIEWS[view]) : this.camera.position.clone().sub(t);
        this.camera.position.copy(t).addScaledVector(way.normalize(), d);
        this.dirty = true;
    }

    viewFrom (preset) {
        this.setFlat(VIEWS[preset] ? preset : null);
        if (VIEWS[preset]) return;
        const t = this.orbit.target;
        this.camera.position.copy(t).addScaledVector(new THREE.Vector3(0.55, 0.42, -0.68).normalize(),
            this.camera.position.distanceTo(t));
        this.dirty = true;
    }

    /**
     * Reference pictures to model from: behind the model (in front of it with "See through" on), and only
     * there when you look from their side.
     * @param {object} refs `{front: {src, size, x, y, opacity}, side: {...}}`
     */
    setPictures (refs) {
        this.pictures.children.slice().forEach(o => {
            o.material.map.dispose();
            o.material.dispose();
            o.geometry.dispose();
            o.removeFromParent();
        });
        Object.keys(refs || {}).forEach(view => {
            const ref = refs[view];
            const map = new THREE.TextureLoader().load(ref.src, () => {
                this.dirty = true;
            });
            map.colorSpace = THREE.SRGBColorSpace;
            const o = new THREE.Mesh(new THREE.PlaneGeometry(ref.size * ref.ratio, ref.size),
                new THREE.MeshBasicMaterial({map,
                    transparent: true,
                    opacity: ref.opacity,
                    depthWrite: false,
                    toneMapped: false}));
            o.renderOrder = -1;
            o.userData.way = new THREE.Vector3(...VIEWS[PICTURE_WAY[view]]);
            if (view === 'side') {
                o.rotation.y = Math.PI / 2;
                o.position.set(0, ref.y, -ref.x);
            } else {
                o.rotation.y = Math.PI;
                o.position.set(-ref.x, ref.y, 0);
            }
            this.pictures.add(o);
        });
        this.dirty = true;
    }

    /** Bounds of the parts as placed (for centering the object). */
    bounds () {
        return measure(this.parts);
    }

    /** The model on its own (no editing helpers), for exporting. */
    exportable () {
        const group = new THREE.Group();
        const helpers = helpersOf(this.model);
        const rig = buildRig(this.model);
        this.model.parts.forEach(part => !helpers.has(part.id) && !part.hidden &&
            group.add(buildPart(part, LIB, null, this.model, rig)));
        if (rig) group.add(rig.root);
        group.updateMatrixWorld(true);
        finishRig(rig);
        group.scale.setScalar(0.01); // a cube is 1 m in other programs
        return group;
    }

    render () {
        if (!this.container.offsetParent) return;
        // A part that was rebuilt or taken apart is gone from the scene: let go of it
        const held = this.gizmo.object;
        if (held) {
            let top = held;
            while (top.parent) top = top.parent;
            if (top !== this.scene) this.gizmo.detach();
        }
        this.orbit.update();
        if (!this.dirty) return;
        this.dirty = false;
        this.nav.draw();
        const way = this.camera.position.clone().sub(this.orbit.target);
        const d = way.length();
        this.camera.near = Math.max(1, d - 4000);
        this.camera.far = d + 20000;
        this.camera.updateProjectionMatrix();
        this.pictures.children.forEach(o => {
            o.visible = way.dot(o.userData.way) > d * 0.5;
            o.material.depthTest = !this.xray;
            const axis = o.userData.way.x ? 'x' : 'z';
            const empty = !this.box || this.box.isEmpty();
            if (axis === 'x') o.position.x = (empty ? 0 : this.box.min.x) - 2;
            else o.position.z = (empty ? 0 : this.box.max.z) + 2;
        });
        this.renderer.render(this.scene, this.camera);
    }

    dispose () {
        cancelAnimationFrame(this.raf);
        this.offTextures();
        this.nav.dispose();
        this.resizeObserver.disconnect();
        this.container.removeEventListener('pointerdown', this.onPointerDown, true);
        this.container.removeEventListener('wheel', this.onWheel, true);
        window.removeEventListener('pointermove', this.onPointerMove);
        window.removeEventListener('pointerup', this.onPointerUp);
        this.clearOverlay();
        this.edit = null;
        if (this.rig) this.rig.dispose();
        this.rig = null;
        this.select([]);
        this.gizmo.dispose();
        this.orbit.dispose();
        this.setPictures(null);
        if (this.cageMesh) this.cageMesh.geometry.dispose();
        disposeModel(this.parts);
        this.renderer.dispose();
        [this.canvas, this.frameBox, this.status, this.ring].forEach(o => o.remove());
    }
}

export {addLights};
export default ModelEditor;
