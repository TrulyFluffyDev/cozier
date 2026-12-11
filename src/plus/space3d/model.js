/**
 * 3D models for objects. A model is a list of parts: simple shapes you place, color and size, meshes you
 * edit point by point ("poly", see poly.js), and meshes imported from files (import-model.js; kept inside the
 * project as .glb data).
 *
 * Stored on the object as `model = {rev, parts: [...], size: [w, h, d], center: [x, y, z]}`.
 * Units match the world: 100 = one cube. `center` is the middle of the model's bounds: the object's position.
 */
import * as THREE from 'three';
import {GLTFLoader} from 'three/examples/jsm/loaders/GLTFLoader.js';
import {GLTFExporter} from 'three/examples/jsm/exporters/GLTFExporter.js';
import {OBJExporter} from 'three/examples/jsm/exporters/OBJExporter.js';
import {STLExporter} from 'three/examples/jsm/exporters/STLExporter.js';
import {clone as cloneRigged} from 'three/examples/jsm/utils/SkeletonUtils.js';

import {fromTriangles, primitive, toTriangles} from './poly';
import {helpersOf, meshWith} from './modifiers';
import {applyTexture} from './textures';
import {movesOf, rootMove, sample, uniqueName} from './rig';
import {twinOf} from './bones';
import {PER_POINT, autoWeights, weightsOf} from './skin';

const MAX_EDIT = 6000; // triangles of an imported mesh that physics follows exactly
const MAX_POLY = 60000; // triangles of an imported mesh that can be made editable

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

const meshCache = new Map(); // part id -> {scene, rigged, promise}

const parseGltf = (buffer, manager) => new Promise((resolve, reject) => {
    new GLTFLoader(manager).parse(buffer, '', resolve, reject);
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
        entry.promise = parseGltf(fromBase64(part.data))
            .then(({scene}) => {
                scene.traverse(o => {
                    if (o.isMesh) {
                        o.castShadow = true;
                        o.receiveShadow = true;
                    }
                    if (o.isSkinnedMesh) {
                        o.frustumCulled = false; // an animation can take it anywhere
                        entry.rigged = true;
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
    g.userData.at = t.at;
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
            o.getVertexPosition(index ? index.getX(i) : i, v).applyMatrix4(o.matrixWorld);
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

/* ---------- Bones ---------- */

/** Tell a geometry which bones move its points. `at` says which point of the part each of its corners is. */
const setWeights = (geometry, at, index, weight) => {
    const n = at ? at.length : index.length / PER_POINT;
    const bones = new Uint16Array(n * PER_POINT);
    const much = new Float32Array(n * PER_POINT);
    for (let i = 0; i < n; i++) {
        const from = (at ? at[i] : i) * PER_POINT;
        for (let k = 0; k < PER_POINT; k++) {
            bones[(i * PER_POINT) + k] = index[from + k];
            much[(i * PER_POINT) + k] = weight[from + k];
        }
    }
    geometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(bones, PER_POINT));
    geometry.setAttribute('skinWeight', new THREE.Float32BufferAttribute(much, PER_POINT));
};

/**
 * The three.js bones of a model, to give to buildPart. Put `root` next to the parts and call finishRig after them.
 * Each joint knows its `node`, `base` (the joint above it, '' for the whole model), `over` (where the node's parent
 * is in the model at rest) and `rest` (its own matrix).
 */
const buildRig = model => {
    if (!model || !model.bones || !model.bones.length) return null;
    const rig = {root: new THREE.Group(), joints: [], byId: new Map(), skinned: [], model};
    rig.root.matrixAutoUpdate = false;
    const own = model.bones.filter(b => !b.of);
    const made = new Map();
    const make = (bone, trail) => {
        if (made.has(bone.id)) return made.get(bone.id);
        const up = own.find(b => b.id === bone.joint.parent && !trail.includes(b.id));
        const parent = up ? make(up, trail.concat(bone.id)) : null;
        const node = new THREE.Bone();
        node.name = bone.name;
        const from = parent ? [up.joint.x, up.joint.y, up.joint.z] : [0, 0, 0];
        node.position.set(bone.joint.x - from[0], bone.joint.y - from[1], bone.joint.z - from[2]);
        node.updateMatrix();
        (parent || rig.root).add(node);
        made.set(bone.id, node);
        const joint = {id: bone.id,
            node,
            base: up ? up.id : '',
            over: new THREE.Matrix4().makeTranslation(...from),
            rest: node.matrix.clone()};
        rig.joints.push(joint);
        rig.byId.set(bone.id, joint);
        return node;
    };
    own.forEach(b => make(b, []));
    return rig;
};

/** The bones inside an imported model: model.bones moves them too. */
const findBones = (inner, obj, part, model, rig) => {
    obj.updateMatrixWorld(true);
    const mine = new Set(model.bones.filter(b => b.of === part.id).map(b => b.id));
    model.bones.forEach(bone => {
        const node = mine.has(bone.id) && inner.getObjectByName(bone.node);
        if (!node) return;
        node.updateMatrix();
        const joint = {id: bone.id,
            node,
            base: mine.has(bone.joint.parent) ? bone.joint.parent : '',
            over: node.parent.matrixWorld.clone(),
            rest: node.matrix.clone()};
        rig.joints.push(joint);
        rig.byId.set(bone.id, joint);
    });
    inner.traverse(o => o.isSkinnedMesh && rig.skinned.push({mesh: o, bound: true}));
};

/** Let bones bend an imported model that came without any. */
const bendMesh = (inner, obj, part, model, rig) => {
    obj.updateMatrixWorld(true);
    const meshes = [];
    inner.traverse(o => o.isMesh && o.geometry.attributes.position && meshes.push(o));
    const v = new THREE.Vector3();
    meshes.forEach(o => {
        const at = o.geometry.attributes.position;
        const points = new Float32Array(at.count * 3);
        for (let i = 0; i < at.count; i++) {
            v.fromBufferAttribute(at, i).applyMatrix4(o.matrixWorld)
                .toArray(points, i * 3);
        }
        const {index, weight} = autoWeights(points, model.bones, part.skin.soft);
        const geometry = o.geometry.clone();
        geometry.userData = {own: true};
        setWeights(geometry, null, index, weight);
        const mesh = new THREE.SkinnedMesh(geometry, o.material);
        mesh.name = o.name;
        mesh.position.copy(o.position);
        mesh.quaternion.copy(o.quaternion);
        mesh.scale.copy(o.scale);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        rig.skinned.push({mesh, place: o.matrixWorld.clone()});
        o.children.slice().forEach(c => mesh.add(c));
        o.parent.add(mesh);
        o.removeFromParent();
    });
};

/** Once every part is there: tie the ones that bend to the bones. */
const finishRig = rig => {
    if (!rig) return;
    const bones = [];
    const backs = [];
    rig.model.bones.forEach(b => {
        const joint = rig.byId.get(b.id);
        bones.push(joint ? joint.node : new THREE.Bone()); // not there yet: its file is still loading
        backs.push(joint ? joint.over.clone().multiply(joint.rest)
            .invert() : new THREE.Matrix4());
    });
    rig.skinned.forEach(({mesh, place, bound}) => {
        mesh.frustumCulled = false;
        if (!bound) mesh.bind(new THREE.Skeleton(bones, backs), place);
    });
};

/**
 * Build a part's three.js object.
 * @param {object} part the part
 * @param {{geometry: Function, makeMaterial: Function}} lib shape and material makers
 * @param {Function} onLoaded called when an imported mesh finishes loading
 * @param {?object} model the whole model (for modifiers that use other parts)
 * @param {?object} rig from buildRig, to let bones bend it
 * @return {THREE.Object3D} the part (empty while a mesh loads)
 */
const buildPart = (part, lib, onLoaded, model, rig) => {
    const bends = rig && part.skin;
    let obj;
    if (part.kind === 'mesh') {
        obj = new THREE.Group();
        const scene = meshOf(part, onLoaded);
        if (scene) {
            const {rigged} = meshCache.get(part.id);
            const inner = rigged ? cloneRigged(scene) : scene.clone(true);
            const fit = part.fit || 1;
            const off = part.offset || [0, 0, 0];
            inner.scale.setScalar(fit);
            inner.position.set(-off[0] * fit, -off[1] * fit, -off[2] * fit);
            obj.add(inner);
            placePart(obj, part);
            if (rig && rigged) findBones(inner, obj, part, model, rig);
            else if (bends) bendMesh(inner, obj, part, model, rig);
        }
    } else if (part.kind === 'poly') {
        const mesh = meshWith(part, model);
        const geometry = meshGeometry(mesh, part.smooth, part.color);
        const material = partMaterial(part, lib, !!mesh.c);
        if (bends) {
            const {index, weight} = weightsOf(part, model, id => twinOf(model.bones, model.bones.find(b => b.id === id)).id);
            setWeights(geometry, geometry.userData.at, index, weight);
            obj = new THREE.SkinnedMesh(geometry, material);
        } else {
            obj = new THREE.Mesh(geometry, material);
        }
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
    if (rig) {
        obj.userData.rig = rig;
        obj.userData.bends = !!part.skin;
        if (obj.isSkinnedMesh) {
            obj.updateMatrix();
            rig.skinned.push({mesh: obj, place: obj.matrix.clone()});
        }
    }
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
    const rig = buildRig(model);
    model.parts.forEach(part => {
        if (!helpers.has(part.id) && !part.hidden) inner.add(buildPart(part, lib, onLoaded, model, rig));
    });
    if (rig) inner.add(rig.root);
    finishRig(rig);
    const c = model.center || [0, 0, 0];
    inner.position.set(-c[0], -c[1], -c[2]);
    outer.add(inner);
    outer.userData.parts = inner.children;
    return outer;
};

const matrix = new THREE.Matrix4();

const toMatrix = ({m, t}, to) => to.set(m[0], m[1], m[2], t[0], m[3], m[4], m[5], t[1], m[6], m[7], m[8], t[2], 0, 0, 0, 1);
const local = new THREE.Matrix4();

/** Put the bones where a pose wants them (null: as they were made). */
const poseRig = (rig, moves, root) => {
    if (root) toMatrix(root, rig.root.matrix);
    else rig.root.matrix.identity();
    rig.root.matrixWorldNeedsUpdate = true;
    rig.joints.forEach(({id, node, base, over, rest}) => {
        local.copy(rest);
        if (moves) {
            // What it does on top of the joint above it, seen from the node it's in
            toMatrix(moves.get(base) || root, matrix).invert()
                .multiply(toMatrix(moves.get(id), new THREE.Matrix4()));
            local.copy(over).invert()
                .multiply(matrix)
                .multiply(over)
                .multiply(rest);
        }
        local.decompose(node.position, node.quaternion, node.scale);
    });
    rig.skinned.forEach(({mesh}) => {
        // These were for the pose before
        mesh.boundingBox = null;
        mesh.boundingSphere = null;
    });
};

/**
 * Put built parts where a pose wants them.
 * @param {THREE.Object3D[]} parts built parts (each knows its `partId`)
 * @param {object} model the model
 * @param {?object} pose {partId: {r, p, s}}, or null for the model as it was made
 */
const applyPose = (parts, model, pose) => {
    const moves = pose ? movesOf(model, pose) : null;
    const root = pose ? rootMove(model, pose) : null;
    const rigged = parts.find(obj => obj.userData.rig);
    if (rigged) poseRig(rigged.userData.rig, moves, root);
    parts.forEach(obj => {
        if (obj.userData.partId === undefined) return;
        if (!obj.userData.rest) {
            obj.updateMatrix();
            obj.userData.rest = obj.matrix.clone();
            obj.matrixAutoUpdate = false;
        }
        // Bones take care of the ones that bend
        const move = obj.userData.bends ? root : moves && moves.get(obj.userData.partId);
        if (move) obj.matrix.multiplyMatrices(toMatrix(move, matrix), obj.userData.rest);
        else obj.matrix.copy(obj.userData.rest);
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
        if (o.isSkinnedMesh && o.skeleton) o.skeleton.dispose();
        if (o.isMesh && o.geometry.userData.own) o.geometry.dispose();
        if (o.isMesh && o.userData.ownMaterial) [].concat(o.material).forEach(m => m.dispose());
        if (o.isMesh && o.userData.partId === undefined) return; // imported mesh internals
        if (o.isMesh && o.material && o.material.dispose) o.material.dispose();
        if (o.isMesh && o.geometry.userData.face) o.geometry.dispose();
    });
};

/** Bounds of what will really be there: no editing lines, and no parts that only cut others. */
const boxOfParts = partsGroup => {
    const box = new THREE.Box3();
    const p = new THREE.Vector3();
    partsGroup.updateWorldMatrix(true, false);
    // Not updateWorldMatrix for the rest: only updateMatrixWorld tells a bending mesh where its bones are
    partsGroup.updateMatrixWorld(true);
    const visit = o => {
        if (o.userData.helper) return;
        const at = o.isMesh && o.geometry.attributes.position;
        const n = at ? at.count : 0;
        for (let i = 0; i < n; i++) box.expandByPoint(o.getVertexPosition(i, p).applyMatrix4(o.matrixWorld));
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

const pixelsOf = new WeakMap(); // texture -> {data, w, h}
const SAMPLE = 256;
const pixels = texture => {
    if (pixelsOf.has(texture)) return pixelsOf.get(texture);
    let found = null;
    const image = texture.image;
    if (image && image.width) {
        const canvas = document.createElement('canvas');
        canvas.width = Math.min(SAMPLE, image.width);
        canvas.height = Math.min(SAMPLE, image.height);
        const ctx = canvas.getContext('2d', {willReadFrequently: true});
        try {
            ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
            found = {data: ctx.getImageData(0, 0, canvas.width, canvas.height).data, w: canvas.width, h: canvas.height};
        } catch (e) {
            found = null; // a picture that can't be read back
        }
    }
    pixelsOf.set(texture, found);
    return found;
};
const wrap = v => v - Math.floor(v);
const hex = (r, g, b) => {
    // Near colors become one, so a painted model doesn't turn into thousands of colors
    const q = v => Math.min(255, Math.round(Math.max(0, Math.min(1, v)) * 31) * 8.226);
    return `#${[r, g, b].map(v => Math.round(q(v)).toString(16)
        .padStart(2, '0')).join('')}`;
};

/** One color for every triangle of a loaded scene, in the order trianglesOf gives them: texture, vertex colors, color. */
const faceColors = scene => {
    const out = [];
    const c = new THREE.Color();
    scene.traverse(o => {
        if (!o.isMesh || !o.geometry.attributes.position) return;
        const g = o.geometry;
        const index = g.index;
        const n = (index ? index.count : g.attributes.position.count) / 3;
        const uv = g.attributes.uv;
        const tint = g.attributes.color;
        const materials = [].concat(o.material);
        const groups = Array.isArray(o.material) && g.groups.length ? g.groups : null;
        const at = k => (index ? index.getX(k) : k);
        for (let t = 0; t < n; t++) {
            const group = groups && groups.find(x => t * 3 >= x.start && t * 3 < x.start + x.count);
            const m = materials[group ? group.materialIndex : 0] || materials[0];
            let [r, gg, b] = m && m.color ? [m.color.r, m.color.g, m.color.b] : [0.78, 0.8, 0.84];
            const map = m && m.map && uv ? pixels(m.map) : null;
            if (map) {
                let u = 0;
                let v = 0;
                for (let k = 0; k < 3; k++) {
                    u += uv.getX(at((t * 3) + k)) / 3;
                    v += uv.getY(at((t * 3) + k)) / 3;
                }
                const px = Math.min(map.w - 1, Math.floor(wrap(u) * map.w));
                const py = Math.min(map.h - 1, Math.floor((m.map.flipY ? 1 - wrap(v) : wrap(v)) * map.h));
                const i = ((py * map.w) + px) * 4;
                c.setRGB(map.data[i] / 255, map.data[i + 1] / 255, map.data[i + 2] / 255, THREE.SRGBColorSpace);
                r *= c.r;
                gg *= c.g;
                b *= c.b;
            } else if (tint && m && m.vertexColors) {
                let [tr, tg, tb] = [0, 0, 0];
                for (let k = 0; k < 3; k++) {
                    const p = at((t * 3) + k);
                    tr += tint.getX(p) / 3;
                    tg += tint.getY(p) / 3;
                    tb += tint.getZ(p) / 3;
                }
                r *= tr;
                gg *= tg;
                b *= tb;
            }
            // Working colors are linear, face colors are written like CSS ones
            c.setRGB(r, gg, b).convertLinearToSRGB();
            out.push(hex(c.r, c.g, c.b));
        }
    });
    return out;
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
    ['tex', 'role', 'joint', 'hidden', 'group'].forEach(k => {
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
    if (tris.length / 9 > MAX_POLY) {
        throw new Error(`That model has ${Math.round(tris.length / 9)} triangles. Up to ${MAX_POLY} can be edited. ` +
            'Make a lighter copy first, like with Decimate in Blender.');
    }
    // Its textures and colors stay on as face colors
    const colors = faceColors(scene);
    const counts = new Map();
    colors.forEach(c => counts.set(c, (counts.get(c) || 0) + 1));
    const color = Array.from(counts).sort((a, b) => b[1] - a[1])[0][0];
    return Object.assign(common, {color, material: 'soft', smooth: false, mesh: fromTriangles(tris, colors)});
};

/* ---------- Files ---------- */

const exportGlb = (object, animations = [], maxTextureSize = 4096) => new Promise((resolve, reject) => {
    new GLTFExporter().parse(object, result => resolve(new Blob([result], {type: 'model/gltf-binary'})),
        reject, {binary: true, animations, maxTextureSize});
});

/** The model's animations as three.js ones, for other programs. */
const clipsOf = (object, model) => {
    const rigged = object.children.find(o => o.userData.rig);
    const joints = rigged ? rigged.userData.rig.joints.map(j => j.node) : [];
    const parts = object.children.filter(o => o.userData.partId !== undefined && !o.userData.bends);
    const nodes = joints.concat(parts);
    const [p, q, s] = [new THREE.Vector3(), new THREE.Quaternion(), new THREE.Vector3()];
    const clips = (model.anims || []).map(anim => {
        const steps = Math.max(1, Math.ceil(anim.len * 30));
        const times = Array.from({length: steps + 1}, (_, i) => anim.len * i / steps);
        const lists = nodes.map(() => [[], [], []]);
        times.forEach(t => {
            applyPose(object.children, model, sample(anim, t));
            nodes.forEach((o, i) => {
                if (o.matrixAutoUpdate) o.updateMatrix();
                o.matrix.decompose(p, q, s);
                [p, q, s].forEach((v, k) => lists[i][k].push(...v.toArray()));
            });
        });
        const tracks = [];
        nodes.forEach((o, i) => [['position', THREE.VectorKeyframeTrack, 3], ['quaternion', THREE.QuaternionKeyframeTrack, 4],
            ['scale', THREE.VectorKeyframeTrack, 3]].forEach(([name, Track, size], k) => {
            const list = lists[i][k];
            if (list.some((v, n) => Math.abs(v - list[n % size]) > 1e-4)) {
                tracks.push(new Track(`${o.uuid}.${name}`, times, list));
            }
        }));
        return new THREE.AnimationClip(anim.name, anim.len, tracks);
    }).filter(c => c.tracks.length);
    applyPose(object.children, model, null);
    parts.forEach(o => {
        o.matrix.decompose(o.position, o.quaternion, o.scale);
        o.matrixAutoUpdate = true;
    });
    return clips;
};

/**
 * Save a built model as a file.
 * @param {THREE.Object3D} object what to save
 * @param {string} format 'glb' (with colors, pictures, bones and animations), 'obj' or 'stl'
 * @param {object} model the model it was built from
 * @return {Promise<Blob>} the file
 */
const exportModel = (object, format, model) => {
    object.updateMatrixWorld(true);
    if (format === 'obj') {
        return Promise.resolve(new Blob([new OBJExporter().parse(object)], {type: 'text/plain'}));
    }
    if (format === 'stl') {
        // .stl files have Z up (3D printers, and Cozier reads them that way too)
        const upright = new THREE.Group();
        upright.rotation.x = Math.PI / 2;
        upright.add(object);
        upright.updateMatrixWorld(true);
        const blob = new Blob([new STLExporter().parse(upright, {binary: true})], {type: 'model/stl'});
        upright.remove(object);
        return Promise.resolve(blob);
    }
    const clips = clipsOf(object, model);
    object.traverse(o => {
        o.userData = {}; // ours, not for the file
    });
    return exportGlb(object, clips);
};

/**
 * Take an imported model apart: one part for each mesh in it, each where it was. Null when it has only one, or when
 * bones hold it together.
 * @param {object} part an imported mesh part (loaded)
 * @return {Promise<?object[]>} the new parts
 */
const separateMesh = async part => {
    const scene = part.kind === 'mesh' && meshOf(part);
    if (!scene) return null;
    if (meshCache.get(part.id).rigged) throw new Error('A model with bones stays in one piece. Press Tab to edit it instead.');
    const meshes = [];
    scene.updateMatrixWorld(true);
    scene.traverse(o => o.isMesh && o.geometry.attributes.position && meshes.push(o));
    if (meshes.length < 2) return null;
    const fit = part.fit || 1;
    const offset = part.offset || [0, 0, 0];
    const names = [];
    const made = [];
    for (const o of meshes) {
        const alone = new THREE.Scene();
        const copy = new THREE.Mesh(o.geometry, o.material);
        o.matrixWorld.decompose(copy.position, copy.quaternion, copy.scale);
        alone.add(copy);
        const data = toBase64(await (await exportGlb(alone)).arrayBuffer());
        // Each piece turns around its own middle
        const box = new THREE.Box3().setFromObject(alone);
        const middle = box.getCenter(new THREE.Vector3());
        const own = middle.toArray();
        const shift = new THREE.Vector3(...own.map((v, i) => (v - offset[i]) * fit))
            .multiply(new THREE.Vector3(part.sx / 100, part.sy / 100, part.sz / 100))
            .applyEuler(new THREE.Euler(rad(part.pitch), -rad(part.yaw), -rad(part.roll), 'YXZ'));
        const tris = trianglesOf(alone, fit, own);
        const hull = fromTriangles(tris);
        if (tris.length / 9 > MAX_EDIT) hull.f = [];
        const called = (o.name || o.parent.name || '').replace(/_\d+$/, '').replace(/_/g, ' ')
            .trim()
            .slice(0, 40);
        const name = uniqueName(names, called || part.name);
        names.push({name});
        made.push(Object.assign({}, part, {id: partId(),
            name,
            data,
            hull,
            offset: own,
            x: part.x + shift.x,
            y: part.y + shift.y,
            z: part.z + shift.z}));
    }
    return made;
};

/** A copy of a part with a new id (imported mesh data is shared text, so this stays cheap). */
const copyPart = (part, patch) => {
    const copy = Object.assign({}, part, patch, {id: partId()});
    const cached = meshCache.get(part.id);
    if (cached) meshCache.set(copy.id, cached);
    return copy;
};

export {
    MAX_EDIT,
    applyPose,
    boxOfParts,
    buildModel,
    buildPart,
    buildRig,
    copyPart,
    disposeModel,
    exportGlb,
    exportModel,
    finishRig,
    hasModel,
    makePart,
    separateMesh,
    measure,
    meshGeometry,
    modelFromObject,
    parseGltf,
    partMaterial,
    placePart,
    toBase64,
    toPoly,
    trianglesOf
};
