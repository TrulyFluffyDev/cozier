/**
 * three.js side of the 3D space: one shared world scene that mirrors the objects' data every
 * frame, the game view (drawn behind the 2D stage so 2D sprites become the HUD) and any editor
 * views that register themselves.
 */
import * as THREE from 'three';

import {
    findObject, fx, getShowHitboxes, getVm, getSpace, getWorld, isPlaying, objectTargets, rt, setPicker, setPointer
} from './state';
import {frameTime} from './physics';
import HitLines from './hit-lines';
import {applyPose, boxOfParts, buildModel, disposeModel, hasModel, showSets} from './model';
import {applyTexture, textureKey} from './textures';
import {buildFlat, faceCamera, flatKey, isFlat} from './flat';
import {facesOf, placeAt, poseOf as animPoseOf} from './animator';
import {rotation} from './math';
import {applyEffects, clearEffects, effectsKey} from './effects';
import {EYES} from './hits';
import {LightRig} from './light-rig';
import {Post} from './post';
import {getSolo, kelvinToHex, normalizeLighting} from './lighting';

const LAYER_EDITOR = 1;
const LAYER_SELF = 2; // whoever the camera looks through
const LAYER_LIGHTS = 3; // markers of placed lights: the Scene and Lighting views see them
const LAYER_LIGHT_VIEW = 4; // only the Lighting view: its grid and handles

const geometries = {};
const geometry = shape => {
    if (geometries[shape]) return geometries[shape];
    let g;
    switch (shape) {
    case 'sphere': g = new THREE.SphereGeometry(50, 40, 20); break;
    case 'cylinder': g = new THREE.CylinderGeometry(50, 50, 100, 40); break;
    case 'cone': g = new THREE.ConeGeometry(50, 100, 40); break;
    case 'capsule': g = new THREE.CapsuleGeometry(40, 20, 8, 24); break;
    case 'plane': g = new THREE.PlaneGeometry(100, 100).rotateX(-Math.PI / 2); break;
    case 'torus': g = new THREE.TorusGeometry(36, 14, 20, 48); break;
    case 'wedge': {
        const s = new THREE.Shape();
        s.moveTo(-50, -50);
        s.lineTo(50, -50);
        s.lineTo(-50, 50);
        s.closePath();
        g = new THREE.ExtrudeGeometry(s, {depth: 100, bevelEnabled: false});
        g.translate(0, 0, -50);
        g.rotateY(-Math.PI / 2);
        g.computeVertexNormals();
        break;
    }
    default: g = new THREE.BoxGeometry(100, 100, 100);
    }
    geometries[shape] = g;
    return g;
};

let toonRamp = null;
const toonGradient = () => {
    if (!toonRamp) {
        toonRamp = new THREE.DataTexture(new Uint8Array([90, 90, 90, 255, 180, 180, 180, 255, 255, 255, 255, 255]),
            3, 1, THREE.RGBAFormat);
        toonRamp.minFilter = THREE.NearestFilter;
        toonRamp.magFilter = THREE.NearestFilter;
        toonRamp.needsUpdate = true;
    }
    return toonRamp;
};

const makeMaterial = (kind, color, opacity) => {
    const c = new THREE.Color(color);
    const transparent = opacity < 100 || kind === 'glass';
    const base = {color: c,
        transparent,
        opacity: kind === 'glass' ? Math.min(opacity, 100) / 100 * 0.45 :
            opacity / 100};
    switch (kind) {
    case 'toon': return new THREE.MeshToonMaterial(Object.assign(base, {gradientMap: toonGradient()}));
    case 'shiny': return new THREE.MeshPhysicalMaterial(Object.assign(base, {roughness: 0.35,
        clearcoat: 1,
        clearcoatRoughness: 0.15}));
    case 'metal': return new THREE.MeshStandardMaterial(Object.assign(base, {roughness: 0.28, metalness: 0.95}));
    case 'glow': return new THREE.MeshStandardMaterial(Object.assign(base, {emissive: c,
        emissiveIntensity: 1.4,
        roughness: 0.6}));
    case 'glass': return new THREE.MeshPhysicalMaterial(Object.assign(base, {roughness: 0.05,
        metalness: 0,
        clearcoat: 1,
        depthWrite: false}));
    default: return new THREE.MeshStandardMaterial(Object.assign(base, {roughness: 0.82, metalness: 0}));
    }
};

const rad = d => d * Math.PI / 180;

/**
 * Where to draw an object right now. Projects run at 30 frames a second but screens draw at 60 or
 * more, so while playing the picture glides between the last two project frames.
 */
const pose = [0, 0, 0, 0, 0, 0];
const poseOf = t => {
    const o = t.cozier3d;
    const r = t.cozier3dRt;
    pose[0] = o.x;
    pose[1] = o.y;
    pose[2] = o.z;
    pose[3] = o.yaw;
    pose[4] = o.pitch;
    pose[5] = o.roll;
    if (!isPlaying() || !r || !r.drawFrom) return pose;
    const k = (performance.now() - r.drawAt) / (frameTime() * 1000);
    if (k >= 1) return pose;
    const a = r.drawFrom;
    const b = r.drawTo;
    const jump = Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);
    if (jump > 400) return pose; // teleported
    for (let i = 0; i < 6; i++) {
        let d = b[i] - a[i];
        if (i > 2) d = ((((d + 180) % 360) + 360) % 360) - 180; // the short way round
        pose[i] = a[i] + (d * Math.max(0, k));
    }
    return pose;
};

const LIB = {geometry, makeMaterial};
let meshLoads = 0; // bumps when an imported mesh finishes loading, so models rebuild

/** Build what an object looks like: a simple shape, or its model. */
const buildLook = (t, o) => {
    if (isFlat(o)) return buildFlat(t, o);
    if (hasModel(o)) {
        const group = buildModel(o.model, LIB, () => {
            meshLoads++;
        });
        group.traverse(c => {
            c.userData.target = t;
            // Pictures that are only there to model from
            if (c.userData.reference) c.visible = false;
        });
        return group;
    }
    const mesh = new THREE.Mesh(geometry(o.shape), makeMaterial(o.material, o.color, o.opacity));
    if (o.tex) applyTexture(mesh, o.tex, [o.sx / 100, o.sy / 100, o.sz / 100]);
    mesh.userData.target = t;
    return mesh;
};

const lookKey = (t, o) => {
    if (isFlat(o)) return flatKey(t, o);
    if (hasModel(o)) return `model:${o.model.rev}:${meshLoads}:${o.model.center}`;
    const plain = `${o.shape}|${o.material}|${o.color}|${o.opacity}`;
    return o.tex ? `${plain}|${textureKey(o.tex)}|${o.sx}|${o.sy}|${o.sz}` : plain;
};

const disposeLook = obj => {
    clearEffects(obj);
    if (!obj.isMesh) {
        disposeModel(obj);
        return;
    }
    obj.material.dispose();
    if (obj.geometry.userData.own) obj.geometry.dispose();
};

/** Gradient sky as a small cube texture (used for the background and for reflections). */
const skyTexture = (top, bottom, ground) => {
    const size = 64;
    const face = kind => {
        const cv = document.createElement('canvas');
        cv.width = size;
        cv.height = size;
        const ctx = cv.getContext('2d');
        if (kind === 'side') {
            const grad = ctx.createLinearGradient(0, 0, 0, size);
            grad.addColorStop(0, top);
            grad.addColorStop(0.5, bottom);
            grad.addColorStop(0.5, ground);
            grad.addColorStop(1, ground);
            ctx.fillStyle = grad;
        } else {
            ctx.fillStyle = kind === 'top' ? top : ground;
        }
        ctx.fillRect(0, 0, size, size);
        return cv;
    };
    const tex = new THREE.CubeTexture([face('side'), face('side'), face('top'), face('bottom'), face('side'),
        face('side')]);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return tex;
};

/** Shade the sky by the time of day: 1 at noon, ~0.15 at night. */
const daylight = time => {
    const t = ((time % 24) + 24) % 24;
    const s = Math.sin((t - 6) / 12 * Math.PI);
    return Math.max(0.12, Math.min(1, (s * 1.3) + 0.15));
};

const mix = (a, b, k) => new THREE.Color(a).lerp(new THREE.Color(b), k);

class World {
    constructor () {
        this.scene = new THREE.Scene();
        this.meshes = new Map(); // target -> {mesh, look}
        this.hemi = new THREE.HemisphereLight(0xffffff, 0x8a7a66, 1);
        this.scene.add(this.hemi);
        this.sun = new THREE.DirectionalLight(0xffffff, 2.2);
        this.sun.castShadow = true;
        this.sun.shadow.mapSize.set(1536, 1536);
        this.sun.shadow.bias = -0.0004;
        this.sun.shadow.normalBias = 1.5;
        const sc = this.sun.shadow.camera;
        sc.left = -1400;
        sc.right = 1400;
        sc.top = 1400;
        sc.bottom = -1400;
        sc.near = 10;
        sc.far = 6000;
        this.scene.add(this.sun);
        this.scene.add(this.sun.target);
        this.skyKey = '';
        this.worldKey = '';
        this.focus = new THREE.Vector3();
        this.hitLines = new HitLines(this.scene);
        this.rig = new LightRig(this.scene, LAYER_LIGHTS);
    }

    /**
     * Update lights, sky and fog when the world settings (or the camera focus) changed.
     * @return {boolean} whether anything changed
     */
    applyWorld () {
        const w = getWorld();
        const g = w.lighting || normalizeLighting(null);
        const solo = getSolo();
        const lit = id => (solo === null || solo === id ? 1 : 0) * (g[`${id}On`] === false ? 0 : 1);
        // Shadows follow the camera in whole steps, so their edges don't crawl
        const at = new THREE.Vector3(Math.round(this.focus.x / 100) * 100, Math.round(this.focus.y / 100) * 100,
            Math.round(this.focus.z / 100) * 100);
        const key = JSON.stringify([Object.assign({}, w, {camera: 0}), at.x, at.y, at.z, solo]);
        if (key === this.worldKey) return false;
        this.worldKey = key;
        const light = daylight(w.time);
        const night = '#0d1630';
        const dusk = Math.max(0, 1 - (Math.abs(Math.sin((w.time - 6) / 12 * Math.PI)) * 3));
        const studio = g.sky === 'studio';
        const skyTop = studio ? new THREE.Color('#3a3e45') : mix(night, w.sky, light);
        const horizon = studio ? new THREE.Color('#2a2d33') :
            mix(mix(night, w.horizon, light), '#ffb37a', dusk * 0.6);
        const ground = studio ? new THREE.Color('#1d1f23') : mix(horizon, '#6d6a62', 0.08);
        // Sun moves east to west through the day, along a path you can turn
        const a = (w.time - 6) / 12 * Math.PI;
        const turn = THREE.MathUtils.degToRad(g.sunTurn);
        const up = new THREE.Vector3(0, 1, 0);
        const sky = new THREE.Vector3(Math.cos(a) * 0.8, Math.max(-0.03, Math.sin(a)), 0.45).normalize()
            .applyAxisAngle(up, turn);
        const dir = new THREE.Vector3(Math.cos(a) * 0.8, Math.max(0.15, Math.sin(a)), 0.45).normalize()
            .applyAxisAngle(up, turn);
        const sunColor = g.sunKelvin > 0 ? new THREE.Color(kelvinToHex(g.sunKelvin)) : mix('#ffffff', '#ffb070', dusk * 0.8);
        // What's behind everything: a gradient, the real sky, or a studio
        // (the real sky has no stars: once the sun is well down, the night gradient takes over)
        const real = g.sky === 'atmosphere' && Math.sin(a) > -0.08;
        this.rig.setAtmosphere(real, sky, g.haze);
        const skyKey = real ? 'real' : `${skyTop.getHexString()}|${horizon.getHexString()}|${ground.getHexString()}`;
        if (skyKey !== this.skyKey) {
            this.skyKey = skyKey;
            if (this.scene.background && this.scene.background.dispose) this.scene.background.dispose();
            this.scene.background = real ? null : skyTexture(`#${skyTop.getHexString()}`, `#${horizon.getHexString()}`,
                `#${ground.getHexString()}`);
        }
        // Light and reflections from the sky
        const sunUp = Math.sin(a) > 0 ? light : 0.05;
        this.rig.setEnvironment({mode: studio ? 'studio' : 'sky',
            top: skyTop,
            horizon,
            ground,
            sun: sky,
            sunColor: sunColor.clone().multiplyScalar(sunUp * w.sun / 100)},
        (0.35 + (0.4 * light)) * (g.env / 100) * lit('sky'));
        this.hemi.color.copy(mix(night, w.sky, light)).lerp(new THREE.Color('#ffffff'), 0.5);
        if (studio) this.hemi.color.set('#ffffff');
        this.hemi.groundColor.copy(ground);
        this.hemi.intensity = (w.ambient / 100) * (0.35 + (0.9 * light)) * lit('sky');
        this.sun.position.copy(at).addScaledVector(dir, 2500);
        this.sun.target.position.copy(at);
        this.sun.intensity = (w.sun / 100) * 2.4 * Math.max(0.05, sunUp) * lit('sun');
        this.sun.color.copy(sunColor);
        this.sun.castShadow = !!w.shadows;
        this.rig.setShadows(this.sun, g);
        // Fog: fades with distance, or thick haze that swallows things far away
        const fogColor = g.fogColor ? new THREE.Color(g.fogColor) : horizon;
        if (w.fog) {
            const haze = g.fogKind === 'haze';
            if (this.scene.fog && !!this.scene.fog.isFogExp2 !== haze) this.scene.fog = null;
            if (!this.scene.fog) this.scene.fog = haze ? new THREE.FogExp2(fogColor, 0.001) : new THREE.Fog(fogColor, 100, 1000);
            this.scene.fog.color.copy(fogColor);
            if (haze) {
                this.scene.fog.density = 1.5 / Math.max(50, w.fogDistance);
            } else {
                this.scene.fog.near = w.fogDistance * 0.3;
                this.scene.fog.far = w.fogDistance;
            }
        } else {
            this.scene.fog = null;
        }
        this.rig.setLights(g.lights);
        return true;
    }

    /**
     * Bring the meshes in line with the objects.
     * @param {Runtime} runtime the runtime
     * @return {boolean} whether anything visible changed since last time
     */
    sync (runtime) {
        const seen = new Set();
        let changed = false;
        objectTargets(runtime).forEach(t => {
            const o = t.cozier3d;
            seen.add(t);
            let entry = this.meshes.get(t);
            const look = lookKey(t, o);
            if (!entry) {
                const mesh = buildLook(t, o);
                this.scene.add(mesh);
                entry = {mesh, look, sig: '', fx: ''};
                this.meshes.set(t, entry);
                changed = true;
            } else if (entry.look !== look) {
                changed = true;
                const old = entry.mesh;
                const mesh = buildLook(t, o);
                mesh.position.copy(old.position);
                mesh.rotation.copy(old.rotation);
                mesh.scale.copy(old.scale);
                this.scene.add(mesh);
                this.scene.remove(old);
                disposeLook(old);
                entry.mesh = mesh;
                entry.look = look;
                entry.sig = '';
                entry.fx = '';
                entry.faces = '';
            }
            const m = entry.mesh;
            // Animations change the parts every frame, without building anything again
            const r = t.cozier3dRt;
            const moving = r && (r.anim || r.over || r.bend || r.fade) && m.userData.parts;
            if (moving || entry.posed) {
                const extra = r && isPlaying() ? Math.min(frameTime(), (performance.now() - r.animAt) / 1000) : 0;
                applyPose(m.userData.parts || [], o.model, moving ? animPoseOf(t, extra || 0) : null);
                entry.posed = !!moving;
                changed = true;
            }
            // Expressions picked by blocks
            const choice = r ? facesOf(t) : null;
            const faces = choice ? JSON.stringify(choice) : '';
            if ((entry.faces || '') !== faces) {
                showSets(m, o.model, choice);
                entry.faces = faces;
                changed = true;
            }
            const effects = effectsKey(t);
            if (entry.fx !== effects) {
                applyEffects(m, t);
                entry.fx = effects;
                changed = true;
            }
            const gone = t.effects.ghost >= 100;
            const q = poseOf(t);
            const sig = `${q.join()},${o.sx},${o.sy},${o.sz},${t.visible},${o.shadow},${
                o.face},${o.flip},${gone}`;
            if (sig === entry.sig) return;
            entry.sig = sig;
            changed = true;
            m.position.set(q[0], q[1], q[2]);
            m.rotation.set(rad(q[4]), -rad(q[3]), -rad(q[5]), 'YXZ');
            m.scale.set(Math.max(0.0001, o.sx / 100), Math.max(0.0001, o.sy / 100), Math.max(0.0001, o.sz / 100));
            m.visible = t.visible && o.opacity > 0;
            if (m.isMesh) {
                m.castShadow = o.shadow && !gone && o.material !== 'glass' && o.material !== 'glow';
                m.receiveShadow = true;
            } else {
                m.traverse(c => {
                    if (c.isMesh) c.castShadow = !!o.shadow && !gone;
                });
            }
        });
        this.meshes.forEach((entry, t) => {
            if (!seen.has(t)) {
                this.scene.remove(entry.mesh);
                disposeLook(entry.mesh);
                this.meshes.delete(t);
                changed = true;
            }
        });
        const all = fx.hitboxes || getShowHitboxes();
        const outlined = objectTargets(runtime).filter(t => t.visible && (all ||
            (!isPlaying() && t === getVm().editingTarget && (t.cozier3d.hitbox || t.cozier3d.hitboxes))));
        if (this.hitLines.show(outlined)) changed = true;
        if (this.rig.update(runtime, performance.now() / 1000)) changed = true;
        return this.applyWorld() || changed;
    }

    /** Turn the 2D sprites to whoever is looking now. */
    lookFrom (camera) {
        this.meshes.forEach((entry, t) => {
            if (entry.mesh.userData.flat) faceCamera(entry.mesh, t.cozier3d, camera);
        });
    }

    meshList () {
        return Array.from(this.meshes.values()).map(e => e.mesh)
            .filter(m => m.visible);
    }
}

let world = null;
let vmRef = null;
const views = new Set();

const getWorldScene = () => world;

/** Find what is under a point given in normalized device coordinates. */
const pickWith = (camera, ndcX, ndcY, meshes) => {
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(ndcX, ndcY), camera);
    const hits = ray.intersectObjects(meshes, true).filter(h => h.object.userData.target);
    if (hits.length) {
        const p = hits[0].point;
        // A model is a group of parts: hand back the object's top-level group
        let mesh = hits[0].object;
        while (mesh.parent && mesh.parent.userData.target === mesh.userData.target) mesh = mesh.parent;
        return {target: hits[0].object.userData.target, point: [p.x, p.y, p.z], mesh};
    }
    const ground = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    const p = new THREE.Vector3();
    if (ray.ray.intersectPlane(ground, p)) return {target: null, point: [p.x, p.y, p.z]};
    return null;
};

/* ---------- Game view: drawn behind the 2D stage ---------- */

/**
 * The Game tab makes the stage bigger with a CSS transform. Clicks are measured on the bigger stage, but the renderer
 * finds sprites by the stage's own size: scale them back, or buttons can't be clicked there.
 * @param {object} renderer the stage's renderer
 */
const fixPicking = renderer => {
    if (!renderer || renderer.cozierPicking) return;
    renderer.cozierPicking = true;
    const pick = renderer.pick;
    renderer.pick = function (x, y, ...rest) {
        const canvas = this.canvas;
        const drawn = canvas.getBoundingClientRect().width;
        const k = drawn ? canvas.clientWidth / drawn : 1;
        return pick.call(this, x * k, y * k, ...rest);
    };
};

class GameView {
    constructor (vm) {
        this.vm = vm;
        this.canvas = document.createElement('canvas');
        this.canvas.className = 'cozier-game-3d';
        this.labels = document.createElement('div');
        this.labels.className = 'cozier-game-labels';
        this.renderer = new THREE.WebGLRenderer({canvas: this.canvas,
            antialias: true,
            alpha: false,
            powerPreference: 'high-performance'});
        this.renderer.shadowMap.enabled = true;
        this.renderer.shadowMap.type = THREE.PCFShadowMap;
        this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
        this.renderer.toneMappingExposure = 1.05;
        this.camera = new THREE.PerspectiveCamera(60, 4 / 3, 2, 40000);
        this.camera.position.set(0, 300, 700);
        this.labelEls = new Map();
        this.lastTime = performance.now();
        this.canvas.addEventListener('contextmenu', e => e.preventDefault());
        setPicker((sx, sy) => {
            const w = vm.runtime.stageWidth || 480;
            const h = vm.runtime.stageHeight || 360;
            return pickWith(this.camera, sx / (w / 2), sy / (h / 2), world.meshList());
        });
        setPointer((sx, sy, o) => {
            const ray = new THREE.Raycaster();
            ray.setFromCamera(new THREE.Vector2(sx / ((vm.runtime.stageWidth || 480) / 2),
                sy / ((vm.runtime.stageHeight || 360) / 2)), this.camera);
            const p = new THREE.Vector3();
            const plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), -o.z);
            return ray.ray.intersectPlane(plane, p) ? [p.x, p.y] : null;
        }, o => {
            const p = new THREE.Vector3(o.x, o.y, o.z).project(this.camera);
            if (p.z > 1) return null; // behind the camera
            return [p.x * (vm.runtime.stageWidth || 480) / 2, p.y * (vm.runtime.stageHeight || 360) / 2];
        });
        // Clicking a 3D object runs its "when this sprite clicked" scripts
        this.onMouseDown = e => {
            const stageCanvas = vm.renderer && vm.renderer.canvas;
            if (!stageCanvas || e.target !== stageCanvas || getSpace() !== '3d') return;
            const r = stageCanvas.getBoundingClientRect();
            const nx = (((e.clientX - r.left) / r.width) * 2) - 1;
            const ny = -((((e.clientY - r.top) / r.height) * 2) - 1);
            // 2D sprites on top win
            const hud = vm.renderer.pick(e.clientX - r.left, e.clientY - r.top);
            const hudTarget = hud !== null && vm.runtime.getTargetByDrawableId(hud);
            if (hudTarget && !hudTarget.isStage) return;
            const hit = pickWith(this.camera, nx, ny, world.meshList());
            if (hit && hit.target) {
                vm.runtime.startHats('event_whenthisspriteclicked', null, hit.target);
            }
        };
        document.addEventListener('mousedown', this.onMouseDown, true);
    }

    attach () {
        fixPicking(this.vm.renderer);
        const stageCanvas = this.vm.renderer && this.vm.renderer.canvas;
        const parent = stageCanvas && stageCanvas.parentElement;
        if (!parent) return false;
        if (this.canvas.parentElement !== parent || this.canvas.nextSibling !== this.labels ||
            this.labels.nextSibling !== stageCanvas) {
            parent.insertBefore(this.canvas, stageCanvas);
            parent.insertBefore(this.labels, stageCanvas);
            // Bottom to top: the world, name tags, then the 2D sprites (the HUD). Without this the world
            // covers the HUD, because it is positioned and the stage canvas isn't.
            Object.assign(parent.style, {position: 'relative', isolation: 'isolate'});
            Object.assign(stageCanvas.style, {position: 'relative', zIndex: 2});
            this.canvas.style.zIndex = 0;
            this.labels.style.zIndex = 1;
        }
        const w = stageCanvas.clientWidth;
        const h = stageCanvas.clientHeight;
        if (!w || !h) return false;
        const style = `${w}px`;
        if (this.canvas.style.width !== style || this.canvas.style.height !== `${h}px`) {
            this.canvas.style.width = style;
            this.canvas.style.height = `${h}px`;
            this.labels.style.width = style;
            this.labels.style.height = `${h}px`;
        }
        // Drawn at the size it shows on screen (the game screen can be scaled up), capped for speed
        const shown = this.canvas.getBoundingClientRect().width / w || 1;
        const dpr = Math.min(1.5, window.devicePixelRatio || 1) * Math.min(3, shown);
        if (this.canvas.width !== Math.round(w * dpr) || this.canvas.height !== Math.round(h * dpr)) {
            this.renderer.setPixelRatio(dpr);
            this.renderer.setSize(w, h, false);
            this.camera.aspect = w / h;
            this.camera.updateProjectionMatrix();
        }
        return true;
    }

    updateCamera (dt) {
        const cam = getWorld().camera;
        const c = this.camera;
        const target = cam.target ? findObject(this.vm.runtime, cam.target) : null;
        const o = target && target.cozier3d;
        const at = o ? poseOf(target).slice() : null;
        const desired = new THREE.Vector3();
        const look = new THREE.Vector3();
        let mode = cam.mode;
        if (!o && mode !== 'free') mode = 'free';
        if (mode === 'eyes') {
            const r = rt(target);
            desired.set(at[0], at[1] + (o.sy * EYES), at[2]);
            c.position.copy(desired);
            c.up.set(0, 1, 0);
            c.rotation.set(rad(at[4] + (r.lookUp || 0)), -rad(r.looking ? o.yaw : at[3]), 0, 'YXZ');
        } else if (mode === 'free') {
            // Placed by you or by blocks: exactly there
            c.position.set(cam.x, cam.y, cam.z);
            c.rotation.set(rad(cam.pitch), -rad(cam.yaw), 0, 'YXZ');
        } else {
            look.set(at[0], at[1] + (o.sy * 0.2), at[2]);
            const a = rad(cam.angle);
            const y = rad(cam.yaw);
            desired.set(
                look.x - (Math.sin(y) * Math.cos(a) * cam.distance),
                look.y + (Math.sin(a) * cam.distance),
                look.z + (Math.cos(y) * Math.cos(a) * cam.distance)
            );
            const k = 1 - Math.pow(Math.min(0.97, cam.smooth / 100) * 0.9, dt * 30);
            c.position.lerp(desired, Math.min(1, k * 1.5));
            if (c.position.distanceTo(desired) > cam.distance * 3) c.position.copy(desired);
            c.lookAt(look);
            world.focus.copy(look);
        }
        if (mode !== 'follow' && mode !== 'top-down') world.focus.copy(c.position);
        if (mode !== 'free') {
            cam.x = Math.round(c.position.x * 100) / 100;
            cam.y = Math.round(c.position.y * 100) / 100;
            cam.z = Math.round(c.position.z * 100) / 100;
        }
        if (fx.shake && performance.now() < fx.shakeUntil) {
            c.position.x += (Math.random() - 0.5) * fx.shake * 2;
            c.position.y += (Math.random() - 0.5) * fx.shake * 2;
        }
        if (c.fov !== cam.fov) {
            c.fov = cam.fov;
            c.updateProjectionMatrix();
        }
    }

    updateLabels () {
        const w = this.labels.clientWidth;
        const h = this.labels.clientHeight;
        const live = new Set();
        const v = new THREE.Vector3();
        objectTargets(this.vm.runtime).forEach(t => {
            const r = t.cozier3dRt;
            if (!r || !t.visible || (!r.label && !r.tag && !r.bar)) return;
            const o = t.cozier3d;
            const at = poseOf(t);
            const top = r.col ? r.col.max[1] : Math.abs(o.sy) / 2;
            v.set(at[0], at[1] + top + 12, at[2]).project(this.camera);
            if (v.z > 1) return;
            live.add(t.id);
            let el = this.labelEls.get(t.id);
            if (!el) {
                el = document.createElement('div');
                el.className = 'cozier-label';
                el.innerHTML = '<div class="cozier-label-bubble"></div><div class="cozier-label-tag"></div>' +
                    '<div class="cozier-label-bar"><i></i></div>';
                this.labels.appendChild(el);
                this.labelEls.set(t.id, el);
            }
            const [bubble, tag, bar] = el.children;
            bubble.style.display = r.label ? '' : 'none';
            if (r.label && bubble.textContent !== r.label.text) bubble.textContent = r.label.text;
            bubble.classList.toggle('cozier-label-think', !!(r.label && r.label.kind === 'think'));
            tag.style.display = r.tag ? '' : 'none';
            if (r.tag && tag.textContent !== r.tag) tag.textContent = r.tag;
            bar.style.display = r.bar ? '' : 'none';
            if (r.bar) {
                bar.firstChild.style.width = `${Math.round(r.bar.value * 100)}%`;
                bar.firstChild.style.background = r.bar.color;
            }
            el.style.transform = `translate(${((v.x + 1) / 2 * w).toFixed(1)}px, ${((1 - v.y) / 2 * h).toFixed(1)}px)`;
        });
        this.labelEls.forEach((el, id) => {
            if (!live.has(id)) {
                el.remove();
                this.labelEls.delete(id);
            }
        });
    }

    /** In the editor the game only needs drawing while the Game view is open or the stage is full screen. */
    hidden () {
        const root = document.documentElement.classList;
        if (!root.contains('cozier-engine') || root.contains('cozier-game-view')) return false;
        const stageCanvas = this.vm.renderer && this.vm.renderer.canvas;
        return !(stageCanvas && stageCanvas.closest('[class*="stage-wrapper_full-screen_"]'));
    }

    /** Things held in front of the camera (a weapon, a torch) move with it exactly, not a frame later. */
    holdThings () {
        const c = this.camera;
        const deg = THREE.MathUtils.radToDeg;
        const turn = rotation(-deg(c.rotation.y), deg(c.rotation.x), -deg(c.rotation.z));
        world.meshes.forEach((entry, t) => {
            const on = t.cozier3dRt && t.cozier3dRt.onCam;
            if (!on) return;
            const o = t.cozier3d;
            placeAt(o, {m: turn, t: [c.position.x, c.position.y, c.position.z]}, on);
            entry.mesh.position.set(o.x, o.y, o.z);
            entry.mesh.rotation.set(rad(o.pitch), -rad(o.yaw), -rad(o.roll), 'YXZ');
            entry.sig = '';
        });
    }

    render (dt) {
        if (this.hidden() || !this.attach()) return;
        this.updateCamera(dt);
        this.holdThings();
        world.lookFrom(this.camera);
        // Looking through someone's eyes: they don't see themselves, but their shadow stays
        const cam = getWorld().camera;
        const eyes = cam.mode === 'eyes' && findObject(this.vm.runtime, cam.target);
        const self = eyes && world.meshes.get(eyes);
        if (self) self.mesh.traverse(m => m.layers.set(LAYER_SELF));
        if (!this.post) this.post = new Post(this.renderer, world.scene, this.camera);
        this.post.render(getWorld().lighting || normalizeLighting(null));
        if (self) self.mesh.traverse(m => m.layers.set(0));
        this.updateLabels();
    }

    detach () {
        this.canvas.remove();
        this.labels.remove();
    }
}

let game = null;
let lastFrame = 0;

const frame = () => {
    requestAnimationFrame(frame);
    if (getSpace() !== '3d' || !vmRef) return;
    const now = performance.now();
    const dt = lastFrame ? Math.min(0.1, (now - lastFrame) / 1000) : 1 / 60;
    lastFrame = now;
    const changed = world.sync(vmRef.runtime);
    game.render(dt);
    views.forEach(view => view.render(dt, changed));
};

/** Show or hide the 2D stage's backdrop so the world can be seen behind it. */
const applySpace = () => {
    const is3d = getSpace() === '3d';
    document.documentElement.classList.toggle('cozier-space-3d', is3d);
    if (vmRef && vmRef.renderer) {
        vmRef.renderer.setBackgroundColor(1, 1, 1, is3d ? 0 : 1);
        vmRef.renderer.dirty = true;
        if (vmRef.runtime.requestRedraw) vmRef.runtime.requestRedraw();
    }
    if (!is3d && game) game.detach();
};

/** A small picture of an object, for the backpack. */
const pictureOf = target => {
    const entry = getSpace() === '3d' && target.cozier3d && world.meshes.get(target);
    if (!entry) return null;
    const box = boxOfParts(entry.mesh);
    if (box.isEmpty()) return null;
    const scene = new THREE.Scene();
    const sun = new THREE.DirectionalLight(0xffffff, 2.5);
    sun.position.set(-1, 2, 1.5);
    scene.add(new THREE.HemisphereLight(0xffffff, 0x8890a0, 2), sun);
    const ball = box.getBoundingSphere(new THREE.Sphere());
    const camera = new THREE.PerspectiveCamera(30, 1, ball.radius / 10, ball.radius * 10);
    const way = target.cozier3d.shape === 'sprite' ? new THREE.Vector3(0, 0, 1).applyQuaternion(entry.mesh.quaternion) :
        new THREE.Vector3(-0.6, 0.45, -1).applyQuaternion(entry.mesh.quaternion);
    camera.position.copy(ball.center).addScaledVector(way.normalize(), ball.radius * 4);
    camera.lookAt(ball.center);
    const renderer = new THREE.WebGLRenderer({antialias: true, alpha: true, preserveDrawingBuffer: true});
    try {
        renderer.setSize(192, 192, false);
        scene.add(entry.mesh);
        renderer.render(scene, camera);
        return renderer.domElement.toDataURL('image/png');
    } finally {
        world.scene.add(entry.mesh);
        entry.sig = ''; // draws the views again
        renderer.dispose();
        renderer.forceContextLoss();
    }
};

/**
 * Start the 3D renderer (idempotent).
 * @param {VirtualMachine} vm the VM
 * @param {Function} subscribe state subscribe function
 */
const start = (vm, subscribe) => {
    if (vmRef) return;
    vmRef = vm;
    world = new World();
    game = new GameView(vm);
    vm.cozierPictureOf = pictureOf;
    // Screenshots of a 3D project: the world, drawn right now so the picture can be read
    vm.cozierWorldShot = () => {
        if (getSpace() !== '3d' || game.hidden() || !game.attach()) return null;
        game.render(0);
        return game.canvas;
    };
    applySpace();
    subscribe(applySpace);
    vm.runtime.on('PROJECT_LOADED', applySpace);
    requestAnimationFrame(frame);
};

const addView = view => {
    views.add(view);
    return () => views.delete(view);
};

const getGameCamera = () => game && game.camera;

export {
    THREE,
    LAYER_EDITOR,
    LAYER_LIGHTS,
    LAYER_LIGHT_VIEW,
    LIB,
    start,
    addView,
    getWorldScene,
    getGameCamera,
    pickWith,
    rt
};
