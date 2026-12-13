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

import {fromTriangles, lookOf, primitive, toTriangles} from './poly';
import {helpersOf, meshWith} from './modifiers';
import {PATTERNS, applyTexture, boxUv, textureKey, textureOf} from './textures';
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
    if (entry && entry.data && entry.data !== part.data) entry = null; // changed since: read it again
    if (!entry) {
        entry = {scene: null, data: part.data};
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

/** The loaded scene of a mesh part, once it's there. */
const loadMesh = part => {
    meshOf(part);
    const entry = meshCache.get(part.id);
    return entry.promise.then(() => {
        if (entry.error) throw entry.error;
        return entry.scene;
    });
};

/** Whether an imported mesh part bends with bones of its own (known once it's loaded). */
const isRigged = part => !!(meshCache.get(part.id) || {}).rigged;

/**
 * The meshes inside an imported model, each with a name that tells it apart (the same in every copy of it).
 * @param {THREE.Object3D} scene the loaded (or copied) model
 * @return {Array<{key: string, mesh: THREE.Mesh}>} its meshes
 */
const subsOf = scene => {
    const out = [];
    const seen = new Map();
    scene.traverse(o => {
        if (!o.isMesh || !o.geometry.attributes.position) return;
        const base = o.name || 'Mesh';
        const n = (seen.get(base) || 0) + 1;
        seen.set(base, n);
        out.push({key: n > 1 ? `${base}#${n}` : base, mesh: o});
    });
    return out;
};

/** The names of the meshes in an imported mesh part, or null while it loads. */
const subKeysOf = part => {
    const scene = part.kind === 'mesh' && meshOf(part);
    return scene ? subsOf(scene).map(s => s.key) : null;
};

/** A picture or pattern on one mesh of an imported model. Pictures use the model's own layout when it has one. */
const dressSub = (mesh, tex) => {
    const own = tex.kind === 'picture' && mesh.geometry.attributes.uv;
    const map = textureOf(tex, !!own);
    if (!map) return;
    mesh.material = Array.isArray(mesh.material) ? mesh.material.map(m => m.clone()) : mesh.material.clone();
    if (!own) {
        mesh.geometry.computeBoundingBox();
        const size = mesh.geometry.boundingBox.getSize(new THREE.Vector3());
        const geometry = mesh.geometry;
        applyTexture(mesh, tex, size.toArray().map(v => Math.max(0.01, v / 100)));
        if (geometry !== mesh.geometry) mesh.geometry.userData = {own: true};
        return;
    }
    [].concat(mesh.material).forEach(m => {
        m.map = map;
        if (m.color && !tex.tint) m.color.set('#ffffff');
        m.needsUpdate = true;
    });
};

/** What each mesh of an imported model is called, whether it's hidden, and its own texture. */
const markSubs = (inner, part) => subsOf(inner).forEach(({key, mesh}) => {
    mesh.userData.sub = key;
    mesh.userData.of = part.id;
    const own = (part.subs && part.subs[key]) || {};
    if (own.hidden) mesh.visible = false;
    const tex = own.tex || part.tex;
    if (tex) dressSub(mesh, tex);
});

/**
 * Show one choice of each expression set and hide the others. A set (`model.sets`) is
 * `{name, items: [{part, sub?, name}], on}`: whole parts, or meshes inside an imported one.
 * @param {THREE.Object3D} root built parts
 * @param {object} model the model
 * @param {?object} choice {set name: item index} picked by blocks, over what the model says
 */
const showSets = (root, model, choice) => {
    const sets = model && model.sets;
    if (!sets || !sets.length) return;
    const shown = new Map();
    sets.forEach(set => {
        const pick = choice && choice[set.name] !== undefined ? choice[set.name] : set.on;
        set.items.forEach((item, i) => {
            const key = item.sub ? `${item.part}|${item.sub}` : item.part;
            if (i === pick || !shown.has(key)) shown.set(key, i === pick);
        });
    });
    root.traverse(o => {
        const key = o.userData.sub ? `${o.userData.of}|${o.userData.sub}` : o.userData.partId;
        if (key !== undefined && shown.has(key)) o.visible = shown.get(key);
    });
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
            const name = lookOf(mesh.c[k]).c || color;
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

/* ---------- Pictures standing in the space ---------- */

/**
 * A picture part: one flat side, 100 across before it's scaled (like a cube), seen from both sides. A picture that's
 * only there to model from (`inGame` off) doesn't show in the game.
 * @param {object} part `{src, opacity, flipX, flipY, lit, inGame}`
 * @return {THREE.Mesh} the picture
 */
const imageMesh = part => {
    const geometry = new THREE.PlaneGeometry(100, 100);
    const uv = geometry.attributes.uv;
    for (let i = 0; i < uv.count; i++) {
        uv.setXY(i, part.flipX ? 1 - uv.getX(i) : uv.getX(i), part.flipY ? 1 - uv.getY(i) : uv.getY(i));
    }
    const opacity = (part.opacity === undefined ? 100 : part.opacity) / 100;
    const look = {map: textureOf({kind: 'picture', src: part.src, pixel: !!part.pixel}),
        transparent: true,
        opacity,
        alphaTest: 0.02,
        depthWrite: opacity >= 1,
        side: THREE.DoubleSide};
    const material = part.lit ? new THREE.MeshStandardMaterial(Object.assign({roughness: 0.9}, look)) :
        new THREE.MeshBasicMaterial(Object.assign({toneMapped: false}, look));
    const obj = new THREE.Mesh(geometry, material);
    obj.castShadow = !!part.lit && opacity >= 1;
    obj.receiveShadow = !!part.lit;
    obj.userData.reference = part.inGame === false;
    return obj;
};

/** A new picture part, as wide as the picture is. */
const makeImagePart = (src, ratio, patch) => makePart('box', Object.assign({kind: 'image',
    name: 'Image',
    src,
    ratio,
    opacity: 100,
    inGame: true,
    sx: Math.round(ratio >= 1 ? 200 : 200 * ratio),
    sy: Math.round(ratio >= 1 ? 200 / ratio : 200),
    sz: 100}, patch));

/* ---------- Faces with a texture or material of their own ---------- */

const lookKey = look => `${look.m || ''}|${look.t ? textureKey(look.t) : ''}`;

/**
 * Give the faces that have a texture or material of their own a material of their own (geometry groups). The
 * materials are made once per look and kept on the mesh, so a changed geometry can be grouped again.
 * @param {THREE.Mesh} obj the part's mesh
 * @param {object} part the part
 * @param {object} mesh its mesh ({v, f, c})
 * @param {?object} lib shape and material makers (null: keep the materials it has)
 * @return {boolean} whether it has faces like that
 */
const dressFaces = (obj, part, mesh, lib) => {
    const g = obj.geometry;
    const faces = g.userData.face;
    if (!faces || !mesh.c) return false;
    const looks = faces.map(k => lookOf(mesh.c[k]));
    if (!looks.some(l => l.t || l.m)) return false;
    const size = [part.sx / 100, part.sy / 100, part.sz / 100];
    const position = g.attributes.position.array;
    const uv = part.tex ? new Float32Array(boxUv(position, part.tex, size)) : new Float32Array(faces.length * 6);
    // A picture on a face fills that face
    const own = new Map();
    faces.forEach((k, i) => looks[i].t && own.set(k, (own.get(k) || []).concat(i)));
    own.forEach(tris => {
        const corners = [].concat(...tris.map(i => Array.from(position.subarray(i * 9, (i * 9) + 9))));
        const mine = boxUv(corners, looks[tris[0]].t, size);
        tris.forEach((i, n) => uv.set(mine.slice(n * 6, (n * 6) + 6), i * 6));
    });
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    // Pictures show their own colors, unless the face has a color too
    const colors = g.attributes.color;
    if (colors) {
        looks.forEach((l, i) => {
            if (l.t && !PATTERNS[l.t.kind] && !l.t.tint && !l.c) {
                for (let n = 0; n < 3; n++) colors.setXYZ((i * 3) + n, 1, 1, 1);
            }
        });
    }
    if (lib) {
        const kept = new Map();
        const list = [];
        const base = obj.material;
        const materialOf = look => {
            const key = lookKey(look);
            if (kept.has(key)) return;
            let m = base;
            if (list.length) m = partMaterial(Object.assign({}, part, look.m ? {material: look.m} : null), lib, !!colors);
            const tex = look.t || part.tex;
            const map = tex && textureOf(tex);
            if (map) m.map = map;
            kept.set(key, list.length);
            list.push(m);
        };
        materialOf({});
        looks.forEach(materialOf);
        obj.material = list;
        obj.userData.looks = kept;
    }
    const index = obj.userData.looks || new Map();
    g.clearGroups();
    let start = 0;
    let now = index.get(lookKey(looks[0])) || 0;
    for (let i = 1; i <= looks.length; i++) {
        const at = i < looks.length ? (index.get(lookKey(looks[i])) || 0) : -1;
        if (at === now) continue;
        g.addGroup(start * 3, (i - start) * 3, now);
        start = i;
        now = at;
    }
    return true;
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
    const byNode = new Map();
    model.bones.forEach(bone => {
        const node = mine.has(bone.id) && inner.getObjectByName(bone.node);
        if (node) byNode.set(node, bone.id);
    });
    // Moves are worked out from the bone the node really hangs from in the file (a bone can be given another
    // parent to follow, like a weapon put in a hand)
    const baseOf = node => {
        for (let p = node.parent; p; p = p.parent) if (byNode.has(p)) return byNode.get(p);
        return '';
    };
    model.bones.forEach(bone => {
        const node = mine.has(bone.id) && inner.getObjectByName(bone.node);
        if (!node) return;
        node.updateMatrix();
        const joint = {id: bone.id,
            node,
            base: baseOf(node),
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
            markSubs(inner, part);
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
        obj.userData.dressed = dressFaces(obj, part, mesh, lib);
    } else if (part.kind === 'image') {
        obj = imageMesh(part);
    } else {
        obj = new THREE.Mesh(lib.geometry(part.shape), lib.makeMaterial(part.material, part.color, 100));
        obj.castShadow = part.material !== 'glass' && part.material !== 'glow';
        obj.receiveShadow = true;
    }
    if (obj.isMesh && part.tex && !obj.userData.dressed) applyTexture(obj, part.tex, [part.sx / 100, part.sy / 100, part.sz / 100]);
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
    showSets(inner, model);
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
    if (part.kind === 'image') throw new Error('A picture can\'t be edited point by point: move, turn and scale it instead.');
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

/* ---------- Taking imported models apart ---------- */

/**
 * The loose parts of a mesh: groups of triangles that touch each other and nothing else. Points closer than `near`
 * count as one, so files that keep every triangle apart (like .stl) still hold together. Close to O(points +
 * triangles): one pass to join points, one to join triangles.
 * @param {THREE.BufferGeometry} g the geometry
 * @param {number} near how close points must be to be the same one (0: only shared points join)
 * @return {number[][]} triangle numbers of each loose part, biggest first
 */
const islandsOf = (g, near) => {
    const pos = g.attributes.position;
    const index = g.index ? g.index.array : null;
    const tris = Math.floor((index ? index.length : pos.count) / 3);
    const up = new Int32Array(pos.count);
    for (let i = 0; i < up.length; i++) up[i] = i;
    const top = i => {
        let r = i;
        while (up[r] !== r) {
            up[r] = up[up[r]];
            r = up[r];
        }
        return r;
    };
    const join = (a, b) => {
        const ra = top(a);
        const rb = top(b);
        if (ra !== rb) up[rb] = ra;
    };
    if (near > 0) {
        const cells = new Map();
        for (let i = 0; i < pos.count; i++) {
            const key = `${Math.round(pos.getX(i) / near)},${Math.round(pos.getY(i) / near)},${Math.round(pos.getZ(i) / near)}`;
            const was = cells.get(key);
            if (was === undefined) cells.set(key, i);
            else join(was, i);
        }
    }
    const corner = (t, k) => (index ? index[(t * 3) + k] : (t * 3) + k);
    for (let t = 0; t < tris; t++) {
        join(corner(t, 0), corner(t, 1));
        join(corner(t, 0), corner(t, 2));
    }
    const groups = new Map();
    for (let t = 0; t < tris; t++) {
        const r = top(corner(t, 0));
        if (!groups.has(r)) groups.set(r, []);
        groups.get(r).push(t);
    }
    // Specks with no area (degenerate triangles) aren't parts of their own: they stay with the biggest one
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    const c = new THREE.Vector3();
    const areaOf = list => list.reduce((sum, t) => {
        a.fromBufferAttribute(pos, corner(t, 0));
        b.fromBufferAttribute(pos, corner(t, 1));
        c.fromBufferAttribute(pos, corner(t, 2));
        return sum + b.sub(a).cross(c.sub(a))
            .length();
    }, 0);
    const list = Array.from(groups.values()).sort((x, y) => y.length - x.length);
    const solid = list.filter((l, i) => i === 0 || areaOf(l) > 1e-12);
    if (solid.length < list.length) list.filter(l => !solid.includes(l)).forEach(l => solid[0].push(...l));
    return solid;
};

/** A geometry with only some triangles of another: every attribute and material slot kept, points numbered anew. */
const pickTriangles = (g, tris) => {
    const index = g.index ? g.index.array : null;
    const corner = (t, k) => (index ? index[(t * 3) + k] : (t * 3) + k);
    const slotOf = t => {
        const at = t * 3;
        const group = g.groups.find(x => at >= x.start && at < x.start + x.count);
        return group ? group.materialIndex : 0;
    };
    const order = g.groups.length ? tris.slice().sort((x, y) => slotOf(x) - slotOf(y)) : tris;
    const renumber = new Map();
    const used = [];
    const faces = [];
    order.forEach(t => {
        for (let k = 0; k < 3; k++) {
            const v = corner(t, k);
            if (!renumber.has(v)) {
                renumber.set(v, used.length);
                used.push(v);
            }
            faces.push(renumber.get(v));
        }
    });
    const out = new THREE.BufferGeometry();
    Object.keys(g.attributes).forEach(name => {
        const attr = g.attributes[name];
        const size = attr.itemSize;
        const list = new attr.array.constructor(used.length * size);
        used.forEach((v, i) => {
            for (let k = 0; k < size; k++) list[(i * size) + k] = attr.getComponent(v, k);
        });
        out.setAttribute(name, new THREE.BufferAttribute(list, size, attr.normalized));
    });
    out.setIndex(faces);
    if (g.groups.length) {
        let start = 0;
        order.forEach((t, i) => {
            const slot = slotOf(t);
            if (i === order.length - 1 || slotOf(order[i + 1]) !== slot) {
                out.addGroup(start * 3, ((i + 1) - start) * 3, slot);
                start = i + 1;
            }
        });
    }
    return out;
};

/** The loose parts of one mesh, as meshes of their own in the same place (null when it's all one piece). */
const looseMeshes = mesh => {
    const g = mesh.geometry;
    g.computeBoundingBox();
    const near = g.boundingBox.getSize(new THREE.Vector3()).length() * 1e-5;
    const islands = islandsOf(g, near);
    if (islands.length < 2) return null;
    return islands.map((tris, i) => {
        const geometry = pickTriangles(g, tris);
        const piece = mesh.isSkinnedMesh ? new THREE.SkinnedMesh(geometry, mesh.material) : new THREE.Mesh(geometry, mesh.material);
        piece.name = `${mesh.name || 'Mesh'} ${i + 1}`;
        piece.position.copy(mesh.position);
        piece.quaternion.copy(mesh.quaternion);
        piece.scale.copy(mesh.scale);
        if (mesh.isSkinnedMesh) piece.bind(mesh.skeleton, mesh.bindMatrix);
        return piece;
    });
};

/**
 * Change an imported model's file: what `change` does to a copy of it, saved as a new .glb.
 * @param {object} part an imported mesh part
 * @param {Function} change gets the copy; returns false to change nothing
 * @param {number} [pictures] biggest size of its pictures
 * @return {Promise<?string>} the new data, or null when nothing changed
 */
const repackPart = async (part, change, pictures = 2048) => {
    const scene = await loadMesh(part);
    const copy = isRigged(part) ? cloneRigged(scene) : scene.clone(true);
    if (change(copy) === false) return null;
    return toBase64(await (await exportGlb(copy, [], pictures)).arrayBuffer());
};

/** Loose parts inside a model with bones: each becomes a mesh of its own, still bending with the same bones. */
const splitInside = part => repackPart(part, copy => {
    let n = 0;
    subsOf(copy).forEach(({mesh}) => {
        const pieces = looseMeshes(mesh);
        if (!pieces) return;
        n += pieces.length;
        pieces.forEach(p => mesh.parent.add(p));
        mesh.removeFromParent();
    });
    return n > 0;
});

/**
 * Take an imported model apart: one part for each mesh in it (and with `loose`, for each loose part of those), each
 * where it was. Null when it's one piece. Throws when bones hold it together.
 * @param {object} part an imported mesh part
 * @param {object} [how] `loose`: split meshes into loose parts too; `center` (true): each piece turns around its own
 * middle, instead of the model's
 * @return {Promise<?object[]>} the new parts
 */
const separateMesh = async (part, {loose = false, center = true} = {}) => {
    if (part.kind !== 'mesh') return null;
    const scene = await loadMesh(part);
    if (isRigged(part)) throw new Error('A model with bones stays one part: its meshes are listed under it instead.');
    const meshes = [];
    scene.updateMatrixWorld(true);
    subsOf(scene).forEach(({mesh}) => {
        const pieces = loose && looseMeshes(mesh);
        if (!pieces) {
            meshes.push(mesh);
            return;
        }
        pieces.forEach(p => {
            p.matrixWorld.copy(mesh.matrixWorld);
            meshes.push(p);
        });
    });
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
        const box = new THREE.Box3().setFromObject(alone);
        const own = center ? box.getCenter(new THREE.Vector3()).toArray() : offset.slice();
        const shift = new THREE.Vector3(...own.map((v, i) => (v - offset[i]) * fit))
            .multiply(new THREE.Vector3(part.sx / 100, part.sy / 100, part.sz / 100))
            .applyEuler(new THREE.Euler(rad(part.pitch), -rad(part.yaw), -rad(part.roll), 'YXZ'));
        const tris = trianglesOf(alone, fit, own);
        const hull = fromTriangles(tris);
        if (tris.length / 9 > MAX_EDIT) hull.f = [];
        const called = (o.name || (o.parent && o.parent.name) || '').replace(/_\d+$/, '')
            .replace(/_/g, ' ')
            .trim()
            .slice(0, 40);
        const name = uniqueName(names, called || part.name);
        names.push({name});
        const {subs, ...rest} = part; // eslint-disable-line no-unused-vars
        made.push(Object.assign({}, rest, {id: partId(),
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

/** Split an imported mesh part by its loose parts: new parts, or (with bones) new meshes inside it. */
const separateLoose = async (part, center = true) => {
    await loadMesh(part);
    if (!isRigged(part)) return {parts: await separateMesh(part, {loose: true, center})};
    const data = await splitInside(part);
    return {data};
};

/** Name of the set a mesh would go in: "Eye_02_CloseEye" -> "Eye", "Mouth 3" -> "Mouth". */
const setNameOf = key => {
    // A word, then a number after a line or space ("Hero0045_Coat" is a name, not a numbered mesh)
    const m = key.replace(/#\d+$/, '').match(/^([A-Za-z]+(?:[_ ][A-Za-z]+)*?)[_ ]\d+(?:[_ ].*)?$/);
    return m ? m[1].replace(/_/g, ' ') : null;
};

/**
 * Expression sets found in an imported model's meshes: meshes named the same but numbered ("Eye_01_Default",
 * "Eye_02_CloseEye"...). The one called default (or the first) shows.
 * @param {object} part an imported mesh part (loaded)
 * @param {object[]} [have] sets the model has already (their meshes are left out)
 * @return {object[]} new sets
 */
const findSets = (part, have = []) => {
    const keys = subKeysOf(part) || [];
    const taken = new Set([].concat(...have.map(s => s.items.filter(i => i.part === part.id).map(i => i.sub))));
    const byName = new Map();
    keys.forEach(key => {
        const name = !taken.has(key) && setNameOf(key);
        if (!name) return;
        if (!byName.has(name)) byName.set(name, []);
        byName.get(name).push(key);
    });
    const sets = [];
    byName.forEach((list, name) => {
        if (list.length < 2) return;
        list.sort();
        const items = list.map(sub => ({part: part.id, sub, name: sub.replace(/^[A-Za-z]+[_ ]?/, '').replace(/_/g, ' ') || sub}));
        const def = list.findIndex(k => /default|normal|idle|base/i.test(k));
        sets.push({name: uniqueName(have.concat(sets), name), items, on: Math.max(0, def)});
    });
    return sets;
};

const SPLIT_KEY = 'cozier3d.splitLoose';
/** Whether imports split meshes by their loose parts too (a setting, kept in this browser). */
const splitsOnImport = () => {
    try {
        return localStorage.getItem(SPLIT_KEY) === '1';
    } catch (e) {
        return false;
    }
};
const setSplitsOnImport = on => {
    try {
        localStorage.setItem(SPLIT_KEY, on ? '1' : '0');
    } catch (e) {
        // private browsing: only for now
    }
};

/**
 * Imported models as they were made: every mesh a part of its own. Models with bones stay one part (the bones hold
 * them together), with their meshes listed under it and their expression sets found.
 * @param {object} model the model the parts were added to
 * @param {string[]} ids the new parts
 * @param {boolean} [loose] split meshes by their loose parts too
 * @return {Promise<{model: object, ids: string[]}>} the model, and the parts that are new now
 */
const asImported = async (model, ids, loose = splitsOnImport()) => {
    const parts = [];
    const made = [];
    let sets = (model.sets || []).slice();
    for (const p of model.parts) {
        if (!ids.includes(p.id) || p.kind !== 'mesh') {
            parts.push(p);
            if (ids.includes(p.id)) made.push(p.id);
            continue;
        }
        let pieces = null;
        try {
            await loadMesh(p);
            const tied = isRigged(p) || (model.bones || []).some(b => b.of === p.id);
            if (tied) {
                const data = loose && isRigged(p) ? await splitInside(p) : null;
                const part = data ? Object.assign({}, p, {data}) : p;
                if (data) await loadMesh(part);
                sets = sets.concat(findSets(part, sets));
                pieces = [part];
            } else {
                pieces = await separateMesh(p, {loose});
            }
        } catch (e) {
            pieces = null; // stays as it came
        }
        parts.push(...(pieces || [p]));
        made.push(...(pieces || [p]).map(x => x.id));
    }
    const next = Object.assign({}, model, {parts});
    if (sets.length) next.sets = sets;
    return {model: next, ids: made};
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
    asImported,
    findSets,
    islandsOf,
    isRigged,
    loadMesh,
    repackPart,
    separateLoose,
    setSplitsOnImport,
    setNameOf,
    showSets,
    splitsOnImport,
    subKeysOf,
    subsOf,
    boxOfParts,
    buildModel,
    buildPart,
    buildRig,
    copyPart,
    disposeModel,
    dressFaces,
    imageMesh,
    makeImagePart,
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
