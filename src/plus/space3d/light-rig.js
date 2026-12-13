/**
 * The lights you place (bulbs, spots and panels), the real sky and the light that comes from the sky, made from the
 * lighting settings (lighting.js). The World in render.js owns one and calls apply() when settings change and
 * update() every frame (lights that follow objects, flicker).
 */
import * as THREE from 'three';
import {Sky} from 'three/examples/jsm/objects/Sky.js';
import {RectAreaLightUniformsLib} from 'three/examples/jsm/lights/RectAreaLightUniformsLib.js';

import {findObject} from './state';
import {getSolo, lightColor} from './lighting';

const rad = THREE.MathUtils.degToRad;

/** Which way a light points. */
const aimOf = l => new THREE.Vector3(Math.sin(rad(l.yaw)) * Math.cos(rad(l.pitch)), Math.sin(rad(l.pitch)),
    -Math.cos(rad(l.yaw)) * Math.cos(rad(l.pitch)));

/* ---------- Patterns a spot shines through (a "cookie" or gobo) ---------- */

const patterns = new Map();
const patternTexture = kind => {
    if (patterns.has(kind)) return patterns.get(kind);
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const c = canvas.getContext('2d');
    c.fillStyle = '#000';
    c.fillRect(0, 0, size, size);
    c.fillStyle = '#fff';
    if (kind === 'window') {
        const pane = (size - 60) / 2;
        [[20, 20], [40 + pane, 20], [20, 40 + pane], [40 + pane, 40 + pane]].forEach(([x, y]) => c.fillRect(x, y, pane,
            pane));
    } else if (kind === 'blinds') {
        for (let y = 8; y < size; y += 26) c.fillRect(0, y, size, 15);
    } else if (kind === 'leaves') {
        c.fillRect(0, 0, size, size);
        c.fillStyle = '#000';
        let seed = 7;
        const rnd = () => {
            seed = (seed * 16807) % 2147483647;
            return seed / 2147483647;
        };
        for (let i = 0; i < 70; i++) {
            c.beginPath();
            c.ellipse(rnd() * size, rnd() * size, 8 + (rnd() * 22), 5 + (rnd() * 12), rnd() * Math.PI, 0, Math.PI * 2);
            c.fill();
        }
    } else if (kind === 'dots') {
        for (let y = 16; y < size; y += 32) {
            for (let x = 16; x < size; x += 32) {
                c.beginPath();
                c.arc(x, y, 9, 0, Math.PI * 2);
                c.fill();
            }
        }
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    patterns.set(kind, tex);
    return tex;
};

/* ---------- Light from the sky (image-based lighting) ---------- */

/**
 * A small picture of the whole sky around the world (an equirectangular map). three.js turns it into soft light
 * and reflections for every material, in each view.
 * @param {object} o `{mode, top, horizon, ground, sun (direction), sunColor}`
 * @return {THREE.CanvasTexture} the sky
 */
const skyPicture = o => {
    const w = 128;
    const h = 64;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const c = canvas.getContext('2d');
    const img = c.createImageData(w, h);
    const top = new THREE.Color(o.top);
    const horizon = new THREE.Color(o.horizon);
    const ground = new THREE.Color(o.ground);
    const sunColor = new THREE.Color(o.sunColor);
    const px = new THREE.Color();
    const d = new THREE.Vector3();
    const studio = o.mode === 'studio';
    // Studio: soft boxes over a dark room, like a photo studio
    const boxes = [[0.15, 0.3, 0.12, 0.22, 3], [0.62, 0.25, 0.16, 0.18, 2.2], [0.4, 0.05, 0.3, 0.08, 1.4]];
    for (let y = 0; y < h; y++) {
        const up = 1 - ((y + 0.5) / h * 2); // 1 straight up, -1 straight down
        for (let x = 0; x < w; x++) {
            if (studio) {
                px.setRGB(0.07, 0.075, 0.085).multiplyScalar(0.6 + (0.4 * Math.max(0, up)));
                boxes.forEach(([bx, by, bw, bh, k]) => {
                    const u = x / w;
                    const v = y / h;
                    if (u > bx && u < bx + bw && v > by && v < by + bh) px.setRGB(k, k, k * 0.98);
                });
            } else {
                if (up >= 0) px.copy(horizon).lerp(top, Math.pow(up, 0.6));
                else px.copy(horizon).lerp(ground, Math.min(1, -up * 4));
                const lon = ((x + 0.5) / w * Math.PI * 2) - Math.PI;
                const lat = Math.asin(up);
                d.set(Math.cos(lat) * Math.sin(lon), up, -Math.cos(lat) * Math.cos(lon));
                const glow = Math.max(0, d.dot(o.sun));
                if (o.sun.y > -0.1) px.add(sunColor.clone().multiplyScalar((Math.pow(glow, 64) * 6) + (Math.pow(glow, 6) * 0.25)));
            }
            const i = ((y * w) + x) * 4;
            // Stored as sRGB bytes; values over 1 (the sun) are kept as bright as a byte allows
            img.data[i] = Math.min(255, Math.round(Math.pow(px.r, 1 / 2.2) * 255));
            img.data[i + 1] = Math.min(255, Math.round(Math.pow(px.g, 1 / 2.2) * 255));
            img.data[i + 2] = Math.min(255, Math.round(Math.pow(px.b, 1 / 2.2) * 255));
            img.data[i + 3] = 255;
        }
    }
    c.putImageData(img, 0, 0);
    const tex = new THREE.CanvasTexture(canvas);
    tex.mapping = THREE.EquirectangularReflectionMapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
};

/* ---------- The rig ---------- */

let areaReady = false;

class LightRig {
    /**
     * @param {THREE.Scene} scene the world's scene
     * @param {number} editorLayer layer only the editor's views see (light markers)
     */
    constructor (scene, editorLayer) {
        this.scene = scene;
        this.layer = editorLayer;
        this.group = new THREE.Group();
        this.group.name = 'lights';
        scene.add(this.group);
        this.items = new Map(); // id -> {light, marker, data, kind}
        this.sky = null;
        this.envKey = '';
        this.env = null;
        this.soft = 1;
    }

    /** The real sky: scattered sunlight, like outside (three.js Sky). */
    setAtmosphere (on, sunDir, haze) {
        if (on && !this.sky) {
            this.sky = new Sky();
            this.sky.scale.setScalar(20000);
            this.sky.frustumCulled = false;
            this.sky.renderOrder = -10;
            this.sky.onBeforeRender = (renderer, scene, camera) => {
                this.sky.position.copy(camera.position);
                this.sky.updateMatrixWorld();
            };
            this.scene.add(this.sky);
        }
        if (!this.sky) return;
        this.sky.visible = on;
        if (!on) return;
        const u = this.sky.material.uniforms;
        u.turbidity.value = 1.5 + (haze / 100 * 12);
        u.rayleigh.value = 0.6 + (haze / 100 * 2.4);
        u.mieCoefficient.value = 0.003 + (haze / 100 * 0.01);
        u.mieDirectionalG.value = 0.8;
        u.sunPosition.value.copy(sunDir);
    }

    /** Light and reflections from the sky. Made again only when it looks different. */
    setEnvironment (o, strength) {
        const k = n => Math.round(n * 24);
        const key = [o.mode, new THREE.Color(o.top).getHexString(), new THREE.Color(o.horizon).getHexString(),
            new THREE.Color(o.ground).getHexString(), new THREE.Color(o.sunColor).getHexString(), k(o.sun.x), k(o.sun.y),
            k(o.sun.z)].join('|');
        if (key !== this.envKey) {
            this.envKey = key;
            if (this.env) this.env.dispose();
            this.env = skyPicture(o);
        }
        this.scene.environment = this.env;
        this.scene.environmentIntensity = strength;
    }

    /** Shadow settings shared by every light: softness, sharpness and how far the sun's shadows reach. */
    setShadows (sun, g) {
        this.soft = 1 + (g.shadowSoft / 100 * 9);
        const size = {low: 1024, high: 2048, ultra: 4096}[g.shadowQuality] || 2048;
        if (sun.shadow.mapSize.x !== size) {
            sun.shadow.mapSize.set(size, size);
            if (sun.shadow.map) {
                sun.shadow.map.dispose();
                sun.shadow.map = null;
            }
        }
        sun.shadow.radius = this.soft;
        sun.shadow.blurSamples = 16;
        const range = Math.max(200, g.shadowRange);
        const sc = sun.shadow.camera;
        if (sc.right !== range) {
            sc.left = -range;
            sc.right = range;
            sc.top = range;
            sc.bottom = -range;
            sc.updateProjectionMatrix();
        }
    }

    /** Make the placed lights match the settings. */
    setLights (list) {
        const solo = getSolo();
        const seen = new Set();
        list.forEach(l => {
            seen.add(l.id);
            let item = this.items.get(l.id);
            if (item && item.kind !== l.kind) {
                this.drop(l.id);
                item = null;
            }
            if (!item) item = this.make(l);
            item.data = l;
            this.dress(item, solo);
        });
        Array.from(this.items.keys()).forEach(id => !seen.has(id) && this.drop(id));
    }

    make (l) {
        let light;
        if (l.kind === 'spot') {
            light = new THREE.SpotLight();
            this.group.add(light.target);
        } else if (l.kind === 'area') {
            if (!areaReady) {
                RectAreaLightUniformsLib.init();
                areaReady = true;
            }
            light = new THREE.RectAreaLight();
        } else {
            light = new THREE.PointLight();
        }
        light.decay = 2;
        light.userData.lightId = l.id;
        this.group.add(light);
        // A marker only the editor sees: click it to pick the light
        const marker = new THREE.Group();
        const bulb = new THREE.Mesh(new THREE.SphereGeometry(9, 16, 12),
            new THREE.MeshBasicMaterial({color: 0xffffff, toneMapped: false, transparent: true}));
        bulb.userData.lightId = l.id;
        marker.add(bulb);
        const line = new THREE.LineSegments(new THREE.BufferGeometry(),
            new THREE.LineBasicMaterial({color: 0xffffff, transparent: true, opacity: 0.55, toneMapped: false}));
        marker.add(line);
        marker.traverse(o => o.layers.set(this.layer));
        this.group.add(marker);
        const item = {light, marker, bulb, line, kind: l.kind, flicker: Math.random() * 100};
        this.items.set(l.id, item);
        return item;
    }

    drop (id) {
        const item = this.items.get(id);
        if (!item) return;
        if (item.light.target) item.light.target.removeFromParent();
        item.light.removeFromParent();
        if (item.light.dispose) item.light.dispose();
        item.marker.removeFromParent();
        item.marker.traverse(o => {
            if (o.geometry) o.geometry.dispose();
            if (o.material) o.material.dispose();
        });
        this.items.delete(id);
    }

    dress (item, solo) {
        const l = item.data;
        const light = item.light;
        const color = lightColor(l);
        light.color.set(color);
        const power = l.power / 100;
        const reach = Math.max(1, l.range);
        if (l.kind === 'area') {
            light.width = Math.max(1, l.width);
            light.height = Math.max(1, l.height);
            light.intensity = power * 8;
        } else {
            light.distance = reach;
            light.intensity = power * (l.kind === 'spot' ? 1.4 : 1.1) * Math.pow(reach / 2, 2);
        }
        if (l.kind === 'spot') {
            light.angle = rad(Math.max(1, Math.min(89, l.cone)));
            light.penumbra = Math.max(0, Math.min(1, l.soft / 100));
            light.map = l.pattern === 'none' ? null : patternTexture(l.pattern);
        }
        const shadows = l.kind !== 'area' && (l.shadows || (l.kind === 'spot' && l.pattern !== 'none'));
        light.castShadow = shadows;
        if (shadows) {
            const size = l.kind === 'spot' ? 1024 : 512;
            if (light.shadow.mapSize.x !== size) light.shadow.mapSize.set(size, size);
            light.shadow.bias = -0.0005;
            light.shadow.normalBias = 1;
            light.shadow.radius = this.soft;
            light.shadow.camera.near = 5;
            light.shadow.camera.far = reach;
        }
        item.base = light.intensity;
        light.visible = l.on && (solo === null || solo === l.id);
        item.bulb.material.color.set(color);
        item.marker.visible = true;
        item.bulb.material.opacity = l.on ? 1 : 0.35;
        this.shape(item);
        this.place(item, null);
    }

    /** The marker's outline: the cone of a spot, the rectangle of a panel, the reach of a bulb. */
    shape (item) {
        const l = item.data;
        const points = [];
        const ring = (r, z, n = 24) => {
            for (let i = 0; i < n; i++) {
                const a = i / n * Math.PI * 2;
                const b = (i + 1) / n * Math.PI * 2;
                points.push(Math.cos(a) * r, Math.sin(a) * r, z, Math.cos(b) * r, Math.sin(b) * r, z);
            }
        };
        if (l.kind === 'spot') {
            const length = Math.min(l.range, 400);
            const r = Math.tan(rad(Math.min(85, l.cone))) * length;
            // The marker's +z points the way the light does (lookAt)
            ring(r, length);
            [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(([x, y]) => points.push(0, 0, 0, x * r, y * r, length));
        } else if (l.kind === 'area') {
            const w = l.width / 2;
            const h = l.height / 2;
            points.push(-w, -h, 0, w, -h, 0, w, -h, 0, w, h, 0, w, h, 0, -w, h, 0, -w, h, 0, -w, -h, 0, 0, 0, 0, 0, 0, 60);
        } else {
            ring(20, 0, 16);
        }
        item.line.geometry.dispose();
        item.line.geometry = new THREE.BufferGeometry();
        item.line.geometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
        item.line.material.color.set(lightColor(l));
    }

    /** Put a light where it goes: its place, or its place next to the object it follows. */
    place (item, runtime) {
        const l = item.data;
        const at = new THREE.Vector3(l.x, l.y, l.z);
        if (l.follow && runtime) {
            const t = findObject(runtime, l.follow);
            const o = t && t.cozier3d;
            if (o) {
                at.applyAxisAngle(new THREE.Vector3(0, 1, 0), -rad(o.yaw || 0));
                at.add(new THREE.Vector3(o.x, o.y, o.z));
            }
        }
        const light = item.light;
        const moved = !light.position.equals(at);
        light.position.copy(at);
        item.marker.position.copy(at);
        const aim = aimOf(l);
        if (l.kind === 'spot') light.target.position.copy(at).addScaledVector(aim, 100);
        if (l.kind === 'area') light.lookAt(at.clone().add(aim));
        item.marker.lookAt(at.clone().add(aim));
        if (l.kind === 'point') item.marker.rotation.set(0, 0, 0);
        return moved;
    }

    /**
     * Every frame: lights that follow objects, and flicker.
     * @param {Runtime} runtime the runtime
     * @param {number} now time in seconds
     * @return {boolean} whether a light changed
     */
    update (runtime, now) {
        let changed = false;
        this.items.forEach(item => {
            const l = item.data;
            if (l.follow && this.place(item, runtime)) changed = true;
            if (l.flicker > 0 && item.light.visible) {
                const t = (now * 9) + item.flicker;
                const n = (Math.sin(t) * 0.5) + (Math.sin(t * 2.7) * 0.3) + (Math.sin(t * 7.3) * 0.2);
                item.light.intensity = item.base * (1 - (l.flicker / 100 * (0.5 + (0.5 * n)) * 0.8));
                changed = true;
            }
        });
        return changed;
    }

    /** The light marker under a ray (the editor's picking). */
    pickMarker (raycaster) {
        const bulbs = Array.from(this.items.values()).map(i => i.bulb);
        const hit = raycaster.intersectObjects(bulbs, false)[0];
        return hit ? hit.object.userData.lightId : null;
    }

    showMarkers (on) {
        this.items.forEach(i => {
            i.marker.visible = on;
        });
    }
}

export {LightRig, aimOf};
