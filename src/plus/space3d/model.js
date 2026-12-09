/**
 * 3D models for objects. A model is a list of parts: simple shapes you place, color and size, and
 * meshes imported from .glb / .gltf / .obj files (kept inside the project as .glb data).
 *
 * Stored on the object as `model = {rev, parts: [...], size: [w, h, d], center: [x, y, z]}`.
 * Units match the world: 100 = one cube. `size`/`center` are the model's bounds, used for physics.
 */
import * as THREE from 'three';
import {GLTFLoader} from 'three/examples/jsm/loaders/GLTFLoader.js';
import {GLTFExporter} from 'three/examples/jsm/exporters/GLTFExporter.js';
import {OBJLoader} from 'three/examples/jsm/loaders/OBJLoader.js';

const MAX_IMPORT = 12 * 1024 * 1024;

let nextId = 1;
const partId = () => `p${Date.now().toString(36)}${(nextId++).toString(36)}`;

const hasModel = o => !!(o && o.model && o.model.parts && o.model.parts.length);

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
    parts: [makePart(o.shape, {name: 'Body', color: o.color, material: o.material})],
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

const rad = d => d * Math.PI / 180;

const placePart = (obj, part) => {
    obj.position.set(part.x, part.y, part.z);
    obj.rotation.set(rad(part.pitch), -rad(part.yaw), -rad(part.roll), 'YXZ');
    obj.scale.set(Math.max(0.0001, part.sx / 100), Math.max(0.0001, part.sy / 100),
        Math.max(0.0001, part.sz / 100));
};

/**
 * Build a part's three.js object.
 * @param {object} part the part
 * @param {{geometry: Function, makeMaterial: Function}} lib shape and material makers
 * @param {Function} onLoaded called when an imported mesh finishes loading
 * @return {THREE.Object3D} the part (empty while a mesh loads)
 */
const buildPart = (part, lib, onLoaded) => {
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
    } else {
        obj = new THREE.Mesh(lib.geometry(part.shape), lib.makeMaterial(part.material, part.color, 100));
        obj.castShadow = part.material !== 'glass' && part.material !== 'glow';
        obj.receiveShadow = true;
    }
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
    model.parts.forEach(part => inner.add(buildPart(part, lib, onLoaded)));
    const c = model.center || [0, 0, 0];
    inner.position.set(-c[0], -c[1], -c[2]);
    outer.add(inner);
    return outer;
};

/** Free the materials of a built model (shared geometry and imported meshes stay cached). */
const disposeModel = group => {
    group.traverse(o => {
        if (o.isMesh && o.userData.partId === undefined) return; // imported mesh internals
        if (o.isMesh && o.material && o.material.dispose) o.material.dispose();
    });
};

/**
 * Measure a built parts group (without the centering offset).
 * @param {THREE.Object3D} partsGroup group holding the parts at their own positions
 * @return {{size: number[], center: number[]}} bounds
 */
const measure = partsGroup => {
    const box = new THREE.Box3().setFromObject(partsGroup);
    if (box.isEmpty()) return {size: [100, 100, 100], center: [0, 0, 0]};
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    const r = v => Math.round(v * 100) / 100;
    return {
        size: [r(Math.max(1, size.x)), r(Math.max(1, size.y)), r(Math.max(1, size.z))],
        center: [r(center.x), r(center.y), r(center.z)]
    };
};

/* ---------- Files ---------- */

const exportGlb = object => new Promise((resolve, reject) => {
    new GLTFExporter().parse(object, result => resolve(new Blob([result], {type: 'model/gltf-binary'})),
        reject, {binary: true});
});

/**
 * Read a .glb, .gltf (self-contained) or .obj file into a mesh part, sized to one cube.
 * @param {File} file the file
 * @return {Promise<object>} the new part
 */
const importModelFile = async file => {
    if (file.size > MAX_IMPORT) throw new Error('That model is too big (12 MB max).');
    const ext = file.name.split('.').pop()
        .toLowerCase();
    let scene;
    if (ext === 'obj') {
        scene = new OBJLoader().parse(await file.text());
    } else if (ext === 'gltf') {
        scene = await new Promise((resolve, reject) => {
            file.text().then(text => new GLTFLoader().parse(text, '', gltf => resolve(gltf.scene), reject));
        });
    } else if (ext === 'glb') {
        scene = await parseGlb(await file.arrayBuffer());
    } else {
        throw new Error('Use a .glb, .gltf or .obj file.');
    }
    // Keep it as .glb inside the project, whatever the source format was
    const blob = await exportGlb(scene);
    const data = toBase64(await blob.arrayBuffer());
    const box = new THREE.Box3().setFromObject(scene);
    const size = box.isEmpty() ? new THREE.Vector3(1, 1, 1) : box.getSize(new THREE.Vector3());
    const center = box.isEmpty() ? new THREE.Vector3() : box.getCenter(new THREE.Vector3());
    const biggest = Math.max(size.x, size.y, size.z) || 1;
    return {
        id: partId(),
        kind: 'mesh',
        name: file.name.replace(/\.[^.]+$/, '').slice(0, 40) || 'Model',
        data,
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
    MAX_IMPORT,
    buildModel,
    buildPart,
    copyPart,
    disposeModel,
    exportGlb,
    hasModel,
    importModelFile,
    makePart,
    measure,
    modelFromObject,
    placePart
};
