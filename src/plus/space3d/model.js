/**
 * 3D models for objects. A model is a list of parts: simple shapes you place, color and size, meshes you
 * edit point by point ("poly", see poly.js), and meshes imported from .glb / .gltf / .obj files (kept
 * inside the project as .glb data).
 *
 * Stored on the object as `model = {rev, parts: [...], size: [w, h, d], center: [x, y, z]}`.
 * Units match the world: 100 = one cube. `center` is the middle of the model's bounds: the object's position.
 */
import * as THREE from 'three';
import {GLTFLoader} from 'three/examples/jsm/loaders/GLTFLoader.js';
import {GLTFExporter} from 'three/examples/jsm/exporters/GLTFExporter.js';
import {OBJExporter} from 'three/examples/jsm/exporters/OBJExporter.js';
import {STLExporter} from 'three/examples/jsm/exporters/STLExporter.js';
import {FBXLoader} from 'three/examples/jsm/loaders/FBXLoader.js';
import {OBJLoader} from 'three/examples/jsm/loaders/OBJLoader.js';
import {STLLoader} from 'three/examples/jsm/loaders/STLLoader.js';

import {fromTriangles, primitive, toTriangles} from './poly';
import {helpersOf, meshWith} from './modifiers';
import {applyTexture} from './textures';
import {movesOf} from './rig';

const MAX_IMPORT = 12 * 1024 * 1024;
const MAX_EDIT = 6000; // triangles of an imported mesh that can be edited, and that physics follows exactly

let nextId = 1;
const partId = () => `p${Date.now().toString(36)}${(nextId++).toString(36)}`;

/** Whether an object shows its model (a 2D sprite keeps its model, but doesn't show it). */
const hasModel = o => !!(o && o.shape !== 'sprite' && o.model && o.model.parts && o.model.parts.length);

/** A shape part with sensible defaults. */
const makePart = (shape, patch) => Object.assign({
    id: partId(),
    kind: 'shape',
    name: shape[0].toUpperCase() + shape.slice(1),
    shape,
    color: '#ffbf4d',
    material: 'soft',
    x: 0,
    y: 0,
    z: 0,
    yaw: 0,
    pitch: 0,
    roll: 0,
    sx: 100,
    sy: 100,
    sz: 100
}, patch);

/** Start a model from what the object looks like now (one part). */
const modelFromObject = o => ({
    rev: 1,
    parts: [makePart(o.shape === 'sprite' ? 'box' : o.shape,
        Object.assign({name: 'Body', color: o.color, material: o.material}, o.tex ? {tex: o.tex} : null))],
    size: [100, 100, 100],
    center: [0, 0, 0]
});

/* ---------- Imported meshes: base64 .glb kept in the part, parsed once ---------- */

const toBase64 = buffer => {
    const bytes = new Uint8Array(buffer);
    let s = '';
    for (let i = 0; i < bytes.length; i += 0x8000) {
        s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    }
    return btoa(s);
};

const fromBase64 = text => {
    const s = atob(text);
    const bytes = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) bytes[i] = s.charCodeAt(i);
    return bytes.buffer;
};

const meshCache = new Map(); // part id -> {scene, promise}

const parseGlb = buffer => new Promise((resolve, reject) => {
    new GLTFLoader().parse(buffer, '', gltf => resolve(gltf.scene), reject);
});

/**
 * The loaded scene of a mesh part, or null while it loads (onLoaded runs when it's ready).
 * @param {object} part mesh part
 * @param {Function} onLoaded called once loading finishes
 * @return {?THREE.Object3D} loaded scene
 */
const meshOf = (part, onLoaded) => {
    let entry = meshCache.get(part.id);
    if (!entry) {
        entry = {scene: null};
        entry.promise = parseGlb(fromBase64(part.data))
            .then(scene => {
                scene.traverse(o => {
                    if (o.isMesh) {
                        o.castShadow = true;
                        o.receiveShadow = true;
                    }
                });
                entry.scene = scene;
            })
            .catch(e => {
                entry.error = e;
            });
        meshCache.set(part.id, entry);
    }
    if (!entry.scene && onLoaded) entry.promise.then(onLoaded);
    return entry.scene;
};

/**
 * Drawable geometry of a polygon mesh. `userData.face` tells which face each triangle belongs to.
 * With `color` (the part's own), faces that have their own color show it.
 */
const meshGeometry = (mesh, smooth, color) => {
    const t = toTriangles(mesh, smooth);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(t.position, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(t.normal, 3));
    g.userData.face = t.face;
    if (mesh.c && color) {
        const tints = new Map();
        const list = [];
        t.face.forEach(k => {
            const name = mesh.c[k] || color;
            if (!tints.has(name)) tints.set(name, new THREE.Color(name));
            const c = tints.get(name);
            list.push(c.r, c.g, c.b, c.r, c.g, c.b, c.r, c.g, c.b);
        });
        g.setAttribute('color', new THREE.Float32BufferAttribute(list, 3));
    }
    return g;
};

/** Triangle corners of a loaded scene, sized and centered like the part that shows it. */
const trianglesOf = (scene, fit, offset) => {
    const out = [];
    const v = new THREE.Vector3();
    scene.updateMatrixWorld(true);
    scene.traverse(o => {
        if (!o.isMesh || !o.geometry.attributes.position) return;
        const at = o.geometry.attributes.position;
        const index = o.geometry.index;
        const n = index ? index.count : at.count;
        for (let i = 0; i < n; i++) {
            v.fromBufferAttribute(at, index ? index.getX(i) : i).applyMatrix4(o.matrixWorld);
            out.push((v.x - offset[0]) * fit, (v.y - offset[1]) * fit, (v.z - offset[2]) * fit);
        }
    });
    return out;
};

const rad = d => d * Math.PI / 180;

const placePart = (obj, part) => {
    obj.position.set(part.x, part.y, part.z);
    obj.rotation.set(rad(part.pitch), -rad(part.yaw), -rad(part.roll), 'YXZ');
    obj.scale.set(Math.max(0.0001, part.sx / 100), Math.max(0.0001, part.sy / 100),
        Math.max(0.0001, part.sz / 100));
};

/** The material of a part whose mesh has `painted` faces (their colors are in the geometry) or not. */
const partMaterial = (part, lib, painted) => {
    let material = lib.makeMaterial(part.material, part.color, 100);
    if (painted) {
        if (part.material === 'glow') {
            material.dispose();
            material = new THREE.MeshBasicMaterial();
            material.color.setScalar(1.5);
        } else {
            material.color.set('#ffffff');
        }
        material.vertexColors = true;
    }
    material.side = THREE.DoubleSide;
    material.shadowSide = THREE.DoubleSide;
    material.polygonOffset = true;
    material.polygonOffsetFactor = 1;
    material.polygonOffsetUnits = 1;
    return material;
};

/**
 * Build a part's three.js object.
 * @param {object} part the part
 * @param {{geometry: Function, makeMaterial: Function}} lib shape and material makers
 * @param {Function} onLoaded called when an imported mesh finishes loading
 * @param {?object} model the whole model (for modifiers that use other parts)
 * @return {THREE.Object3D} the part (empty while a mesh loads)
 */
const buildPart = (part, lib, onLoaded, model) => {
    let obj;
    if (part.kind === 'mesh') {
        obj = new THREE.Group();
        const scene = meshOf(part, onLoaded);
        if (scene) {
            const inner = scene.clone(true);
            const fit = part.fit || 1;
            const off = part.offset || [0, 0, 0];
            inner.scale.setScalar(fit);
            inner.position.set(-off[0] * fit, -off[1] * fit, -off[2] * fit);
            obj.add(inner);
        }
    } else if (part.kind === 'poly') {
        const mesh = meshWith(part, model);
        obj = new THREE.Mesh(meshGeometry(mesh, part.smooth, part.color), partMaterial(part, lib, !!mesh.c));
        obj.castShadow = part.material !== 'glass' && part.material !== 'glow';
        obj.receiveShadow = true;
    } else {
        obj = new THREE.Mesh(lib.geometry(part.shape), lib.makeMaterial(part.material, part.color, 100));
        obj.castShadow = part.material !== 'glass' && part.material !== 'glow';
        obj.receiveShadow = true;
    }
    if (obj.isMesh && part.tex) applyTexture(obj, part.tex, [part.sx / 100, part.sy / 100, part.sz / 100]);
    obj.userData.partId = part.id;
    placePart(obj, part);
    return obj;
};

/**
 * Build a whole model (parts in a group, centered on its bounds).
 * @param {object} model the model
 * @param {object} lib shape and material makers
 * @param {Function} onLoaded called when an imported mesh finishes loading
 * @return {THREE.Group} group whose origin is the model's center
 */
const buildModel = (model, lib, onLoaded) => {
    const outer = new THREE.Group();
    const inner = new THREE.Group();
    const helpers = helpersOf(model);
    model.parts.forEach(part => {
        if (!helpers.has(part.id) && !part.hidden) inner.add(buildPart(part, lib, onLoaded, model));
    });
    const c = model.center || [0, 0, 0];
    inner.position.set(-c[0], -c[1], -c[2]);
    outer.add(inner);
    outer.userData.parts = inner.children;
    return outer;
};

const matrix = new THREE.Matrix4();

/**
 * Put built parts where a pose wants them.
 * @param {THREE.Object3D[]} parts built parts (each knows its `partId`)
 * @param {object} model the model
 * @param {?object} pose {partId: {r, p, s}}, or null for the model as it was made
 */
const applyPose = (parts, model, pose) => {
    const moves = pose ? movesOf(model, pose) : null;
    parts.forEach(obj => {
        if (obj.userData.partId === undefined) return;
        if (!obj.userData.rest) {
            obj.updateMatrix();
            obj.userData.rest = obj.matrix.clone();
            obj.matrixAutoUpdate = false;
        }
        const move = moves && moves.get(obj.userData.partId);
        if (move) {
            const {m, t} = move;
            matrix.set(m[0], m[1], m[2], t[0], m[3], m[4], m[5], t[1], m[6], m[7], m[8], t[2], 0, 0, 0, 1);
            obj.matrix.multiplyMatrices(matrix, obj.userData.rest);
        } else {
            obj.matrix.copy(obj.userData.rest);
        }
        obj.matrixWorldNeedsUpdate = true;
    });
};

/** Free the materials of a built model (shared geometry and imported meshes stay cached). */
const disposeModel = group => {
    group.traverse(o => {
        if (o.isLineSegments) { // the edges of a ghost
            o.geometry.dispose();
            o.material.dispose();
        }
        if (o.isMesh && o.userData.partId === undefined) return; // imported mesh internals
        if (o.isMesh && o.material && o.material.dispose) o.material.dispose();
        if (o.isMesh && (o.geometry.userData.face || o.geometry.userData.own)) o.geometry.dispose();
    });
};

/** Bounds of what will really be there: no editing lines, and no parts that only cut others. */
const boxOfParts = partsGroup => {
    const box = new THREE.Box3();
    const p = new THREE.Vector3();
    partsGroup.updateWorldMatrix(true, true);
    const visit = o => {
        if (o.userData.helper) return;
        const at = o.isMesh && o.geometry.attributes.position;
        const n = at ? at.count : 0;
        for (let i = 0; i < n; i++) box.expandByPoint(p.fromBufferAttribute(at, i).applyMatrix4(o.matrixWorld));
        o.children.forEach(visit);
    };
    visit(partsGroup);
    return box;
};

/**
 * Measure a built parts group (without the centering offset).
 * @param {THREE.Object3D} partsGroup group holding the parts at their own positions
 * @return {{size: number[], center: number[]}} bounds
 */
const measure = partsGroup => {
    const box = boxOfParts(partsGroup);
    if (box.isEmpty()) return {size: [100, 100, 100], center: [0, 0, 0]};
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    const r = v => Math.round(v * 100) / 100;
    return {
        size: [r(Math.max(1, size.x)), r(Math.max(1, size.y)), r(Math.max(1, size.z))],
        center: [r(center.x), r(center.y), r(center.z)]
    };
};

/**
 * The same part as a mesh you can edit point by point.
 * @param {object} part a shape or imported part
 * @return {object} the new part (throws when it has too much detail, or is still loading)
 */
const toPoly = part => {
    if (part.kind === 'poly') return part;
    const common = {id: part.id,
        kind: 'poly',
        name: part.name,
        x: part.x,
        y: part.y,
        z: part.z,
        yaw: part.yaw,
        pitch: part.pitch,
        roll: part.roll,
        sx: part.sx,
        sy: part.sy,
        sz: part.sz};
    ['tex', 'role', 'joint', 'hidden'].forEach(k => {
        if (part[k]) common[k] = part[k];
    });
    if (part.kind !== 'mesh') {
        return Object.assign(common, {color: part.color,
            material: part.material,
            smooth: ['sphere', 'capsule', 'torus'].includes(part.shape),
            mesh: primitive(part.shape)});
    }
    const scene = meshOf(part);
    if (!scene) throw new Error('That model is still loading. Try again in a moment.');
    const tris = trianglesOf(scene, part.fit || 1, part.offset || [0, 0, 0]);
    if (tris.length / 9 > MAX_EDIT) {
        throw new Error(`That model has ${Math.round(tris.length / 9)} triangles. Up to ${MAX_EDIT} can be edited.`);
    }
    let color = '#c8cdd6';
    scene.traverse(o => {
        if (o.isMesh && o.material && o.material.color && color === '#c8cdd6') {
            color = `#${o.material.color.getHexString()}`;
        }
    });
    return Object.assign(common, {color, material: 'soft', smooth: false, mesh: fromTriangles(tris)});
};

/* ---------- Files ---------- */

const exportGlb = object => new Promise((resolve, reject) => {
    new GLTFExporter().parse(object, result => resolve(new Blob([result], {type: 'model/gltf-binary'})),
        reject, {binary: true});
});

const FORMATS = ['glb', 'gltf', 'obj', 'fbx', 'stl'];
const ACCEPT = FORMATS.map(f => `.${f}`).join();

/**
 * Save a built model as a file.
 * @param {THREE.Object3D} object what to save
 * @param {string} format 'glb' (with colors and pictures), 'obj' or 'stl'
 * @return {Promise<Blob>} the file
 */
const exportModel = (object, format) => {
    object.updateMatrixWorld(true);
    if (format === 'obj') {
        return Promise.resolve(new Blob([new OBJExporter().parse(object)], {type: 'text/plain'}));
    }
    if (format === 'stl') {
        return Promise.resolve(new Blob([new STLExporter().parse(object, {binary: true})], {type: 'model/stl'}));
    }
    return exportGlb(object);
};

/** Loaders want to fetch the pictures next to a file; inside a page there are none. */
const readScene = async (file, ext) => {
    if (ext === 'obj') return new OBJLoader().parse(await file.text());
    if (ext === 'stl') {
        const g = new STLLoader().parse(await file.arrayBuffer());
        g.deleteAttribute('color');
        const group = new THREE.Group();
        group.add(new THREE.Mesh(g, new THREE.MeshStandardMaterial({color: '#c8cdd6'})));
        group.rotation.x = -Math.PI / 2; // .stl files have Z up
        return group;
    }
    if (ext === 'fbx') {
        const group = new FBXLoader().parse(await file.arrayBuffer(), '');
        group.traverse(o => {
            if (!o.isMesh) return;
            // Old-style materials don't survive saving: keep their color and picture
            const list = [].concat(o.material).map(m => new THREE.MeshStandardMaterial({color: m.color,
                map: m.map && m.map.image ? m.map : null,
                roughness: 0.8}));
            o.material = Array.isArray(o.material) ? list : list[0];
        });
        return group;
    }
    if (ext === 'gltf') {
        const text = await file.text();
        return new Promise((resolve, reject) => new GLTFLoader().parse(text, '', g => resolve(g.scene), reject));
    }
    return parseGlb(await file.arrayBuffer());
};

/**
 * Read a 3D file into a mesh part, sized to one cube.
 * @param {File} file the file
 * @return {Promise<object>} the new part
 */
const importModelFile = async file => {
    if (file.size > MAX_IMPORT) throw new Error('That model is too big (12 MB max).');
    const ext = file.name.split('.').pop()
        .toLowerCase();
    if (!FORMATS.includes(ext)) throw new Error(`Use a ${FORMATS.map(f => `.${f}`).join(', ')} file.`);
    const scene = await readScene(file, ext);
    // Keep it as .glb inside the project, whatever the source format was
    const blob = await exportGlb(scene);
    const data = toBase64(await blob.arrayBuffer());
    const box = new THREE.Box3().setFromObject(scene);
    const size = box.isEmpty() ? new THREE.Vector3(1, 1, 1) : box.getSize(new THREE.Vector3());
    const center = box.isEmpty() ? new THREE.Vector3() : box.getCenter(new THREE.Vector3());
    const biggest = Math.max(size.x, size.y, size.z) || 1;
    // What physics collides with: the model's own surface, or just its outside when it's very detailed
    const tris = trianglesOf(scene, 100 / biggest, [center.x, center.y, center.z]);
    const hull = fromTriangles(tris);
    if (tris.length / 9 > MAX_EDIT) hull.f = [];
    return {
        id: partId(),
        kind: 'mesh',
        name: file.name.replace(/\.[^.]+$/, '').slice(0, 40) || 'Model',
        data,
        hull,
        fit: 100 / biggest,
        offset: [center.x, center.y, center.z],
        x: 0,
        y: 0,
        z: 0,
        yaw: 0,
        pitch: 0,
        roll: 0,
        sx: 100,
        sy: 100,
        sz: 100
    };
};

/** A copy of a part with a new id (imported mesh data is shared text, so this stays cheap). */
const copyPart = (part, patch) => {
    const copy = Object.assign({}, part, patch, {id: partId()});
    const cached = meshCache.get(part.id);
    if (cached) meshCache.set(copy.id, cached);
    return copy;
};

export {
    ACCEPT,
    MAX_IMPORT,
    applyPose,
    boxOfParts,
    buildModel,
    buildPart,
    copyPart,
    disposeModel,
    exportModel,
    hasModel,
    importModelFile,
    makePart,
    measure,
    meshGeometry,
    partMaterial,
    modelFromObject,
    placePart,
    toPoly
};
