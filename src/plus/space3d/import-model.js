/**
 * Bringing 3D models in, from one file or a whole folder (or .zip). From a folder comes everything we have a use for:
 * - pictures the model asks for, wherever they are in the folder, and pictures that belong to it by their name
 * - .mtl and .bin files
 * - animations, also from files that only hold an animation for the same skeleton
 * - sounds, and who made it (license and readme files)
 * The same model in several formats comes in once. Everything is kept as .glb inside the project.
 */
import * as THREE from 'three';
import {FBXLoader} from 'three/examples/jsm/loaders/FBXLoader.js';
import {MTLLoader} from 'three/examples/jsm/loaders/MTLLoader.js';
import {OBJLoader} from 'three/examples/jsm/loaders/OBJLoader.js';
import {STLLoader} from 'three/examples/jsm/loaders/STLLoader.js';
import {TGALoader} from 'three/examples/jsm/loaders/TGALoader.js';

import {fromTriangles} from './poly';
import {MAX_EDIT, exportGlb, makePart, parseGltf, placePart, toBase64, trianglesOf} from './model';
import {animId, ownPose, thinKeys, uniqueName} from './rig';
import {giveRoles, makeBone} from './bones';
import {chooseSet, describePicture, findFile, makeSets, stemOf} from './match-textures';
import {unpack} from './gather-files';

const MAX_READ = 150 * 1024 * 1024;
const MAX_KEEP = 12 * 1024 * 1024; // of one model, in the project

// Best first: when a folder has the same model more than once, this one is used
const FORMATS = ['glb', 'gltf', 'fbx', 'obj', 'stl'];
const ACCEPT = FORMATS.map(f => `.${f}`).concat('.zip')
    .join();
const PICTURE = /\.(png|jpe?g|webp|bmp|gif|tga)$/i;
const UNREADABLE = /\.(blend|max|ma|mb|c4d|dae|3ds|usdz?|usdc|skp|lwo|ply|unitypackage|uasset)$/i;
const SOUND = /\.(wav|mp3|ogg|flac|m4a)$/i;
const CREDIT = /(^|[\s_-])(licen[sc]e|credits?|attribution|copyright|read ?me)([\s_-]|$)/i;

const extOf = path => path.split('.').pop()
    .toLowerCase();
const isModel = path => FORMATS.includes(extOf(path));

/* ---------- Pictures ---------- */

const canvasOf = (w, h) => Object.assign(document.createElement('canvas'), {width: w, height: h});

const pixelsOf = (image, w, h) => {
    const ctx = canvasOf(w, h).getContext('2d', {willReadFrequently: true});
    ctx.drawImage(image, 0, 0, w, h);
    return ctx.getImageData(0, 0, w, h).data;
};

/** A new picture, every pixel worked out from the same place in some others. */
const blend = (images, make) => {
    const list = images.filter(Boolean);
    const w = Math.min(2048, Math.max(...list.map(i => i.width)));
    const h = Math.min(2048, Math.max(...list.map(i => i.height)));
    const data = images.map(i => i && pixelsOf(i, w, h));
    const canvas = canvasOf(w, h);
    const ctx = canvas.getContext('2d');
    const out = ctx.createImageData(w, h);
    for (let i = 0; i < out.data.length; i += 4) out.data.set(make(data.map(d => d && d.subarray(i, i + 4))), i);
    ctx.putImageData(out, 0, 0);
    return canvas;
};

const seeThrough = image => {
    const data = pixelsOf(image, 64, 64);
    for (let i = 3; i < data.length; i += 4) if (data[i] < 250) return true;
    return false;
};

const tgaToPicture = async file => {
    const {data, width, height} = new TGALoader().parse(await file.arrayBuffer());
    const canvas = canvasOf(width, height);
    canvas.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(data), width, height), 0, 0);
    return new Promise(resolve => canvas.toBlob(resolve));
};

/* ---------- The folder ---------- */

/** Gives loaders the files of a folder, instead of letting them look on the internet. */
class Folder {
    constructor (files) {
        this.files = new Map(files.map(f => [f.path, f.file]));
        this.paths = Array.from(this.files.keys());
        this.urls = new Map();
        this.used = new Set();
        this.missing = new Set();
    }

    async prepare () {
        for (const path of this.paths.filter(p => /\.tga$/i.test(p))) {
            try {
                this.files.set(path, await tgaToPicture(this.files.get(path)));
            } catch (e) {
                // Left as it is: shows up as missing when a model asks for it
            }
        }
    }

    url (path) {
        if (!this.urls.has(path)) this.urls.set(path, URL.createObjectURL(this.files.get(path)));
        return this.urls.get(path);
    }

    find (name, from) {
        return findFile(this.paths, name, from, PICTURE);
    }

    /** A loading manager for one model file, and a promise for when all its pictures are there. */
    loading (from) {
        const manager = new THREE.LoadingManager();
        let busy = false;
        let done = null;
        manager.onStart = () => {
            busy = true;
        };
        manager.onLoad = () => {
            busy = false;
            if (done) done();
        };
        manager.setURLModifier(url => {
            if (/^(blob|data):/.test(url)) return url;
            const path = this.find(url, from);
            if (path) {
                this.used.add(path);
                return this.url(path);
            }
            this.missing.add(url.split(/[\\/]/).pop());
            return 'data:,';
        });
        // Loaders would give up on these endings, but the folder has (or made) a picture for them
        manager.addHandler(/\.(tga|psd|tiff?|exr|dds)$/i, new THREE.TextureLoader(manager));
        return {manager,
            ready: () => (busy ? new Promise(resolve => {
                done = resolve;
            }) : Promise.resolve())};
    }

    texture (path) {
        this.used.add(path);
        return new THREE.TextureLoader().loadAsync(this.url(path));
    }

    dispose () {
        this.urls.forEach(url => URL.revokeObjectURL(url));
    }
}

/* ---------- Reading one file ---------- */

const pictureOf = map => (map && map.image && map.image.width ? map : null);

/** Old-style materials (.obj, .fbx) can't be saved: the same look as a standard one. */
const standard = m => {
    if (m.isMeshStandardMaterial || (m.isMeshBasicMaterial && !m.isMeshLambertMaterial)) return m;
    const next = new THREE.MeshStandardMaterial({name: m.name,
        color: m.color,
        map: pictureOf(m.map),
        normalMap: pictureOf(m.normalMap),
        emissiveMap: pictureOf(m.emissiveMap),
        aoMap: pictureOf(m.aoMap),
        opacity: m.opacity,
        transparent: m.transparent,
        vertexColors: m.vertexColors,
        roughness: 0.8,
        side: m.side});
    if (m.emissive) next.emissive.copy(m.emissive).multiplyScalar(m.emissiveIntensity === undefined ? 1 : m.emissiveIntensity);
    if (next.emissiveMap && !next.emissive.getHex()) next.emissive.set('#ffffff');
    // The bumps are often a normal map under the wrong name
    const bump = pictureOf(m.bumpMap);
    if (bump && !next.normalMap && m.userData.bumpIsNormal) next.normalMap = bump;
    next.userData = {alpha: pictureOf(m.alphaMap)};
    return next;
};

const eachMaterial = (scene, change) => scene.traverse(o => {
    if (!o.isMesh || !o.material) return;
    if (Array.isArray(o.material)) o.material = o.material.map(m => change(m, o) || m);
    else o.material = change(o.material, o) || o.material;
});

const readers = {
    async glb (file, path, folder) {
        const load = folder.loading(path);
        const gltf = await parseGltf(await file.arrayBuffer(), load.manager);
        return {scene: gltf.scene, clips: gltf.animations, info: gltf.asset};
    },
    gltf (file, path, folder) {
        return readers.glb(file, path, folder);
    },
    async fbx (file, path, folder) {
        const load = folder.loading(path);
        const scene = new FBXLoader(load.manager).parse(await file.arrayBuffer(), '');
        await load.ready();
        return {scene, clips: scene.animations};
    },
    async obj (file, path, folder) {
        const load = folder.loading(path);
        const text = await file.text();
        const loader = new OBJLoader(load.manager);
        const named = (text.match(/^\s*mtllib\s+(.+?)\s*$/m) || [])[1];
        const all = folder.paths.filter(p => /\.mtl$/i.test(p));
        const mtl = (named && folder.find(named, path)) ||
            all.find(p => stemOf(p).toLowerCase() === stemOf(path).toLowerCase()) || (all.length === 1 ? all[0] : null);
        if (mtl && /\.mtl$/i.test(mtl)) {
            const list = await folder.files.get(mtl).text();
            const makers = new MTLLoader(load.manager).parse(list, '');
            makers.preload();
            const isNormal = (list.match(/^\s*(map_bump|bump|norm)\s+.+$/gim) || [])
                .some(line => /normal/.test(describePicture(line.trim().split(/\s+/)
                    .pop()).role));
            Object.values(makers.materials).forEach(m => {
                m.userData.bumpIsNormal = isNormal;
            });
            loader.setMaterials(makers);
        }
        const scene = loader.parse(text);
        await load.ready();
        return {scene, clips: []};
    },
    async stl (file) {
        const g = new STLLoader().parse(await file.arrayBuffer());
        g.deleteAttribute('color');
        const scene = new THREE.Group();
        const mesh = new THREE.Mesh(g, new THREE.MeshStandardMaterial({color: '#c8cdd6'}));
        mesh.rotation.x = -Math.PI / 2; // .stl files have Z up
        scene.add(mesh);
        return {scene, clips: []};
    }
};

const ONCE = /attack|jump|die|death|dead|hit|hurt|shoot|fire|punch|kick|reload|open|close|throw|land|fall/i;
const NO_NAME = /^(mixamo\.com|take ?\d*|animation ?\d*|armature|scene|action|baselayer|default|untitled)?$/i;

/** Animations with names you'd want to see in a menu, without the ones where nothing moves. */
const cleanClips = (clips, path) => clips.filter(clip => clip.duration > 0.02 && clip.tracks.some(track => {
    const size = track.getValueSize();
    return track.values.some((v, i) => Math.abs(v - track.values[i % size]) > 1e-4);
})).map((clip, i, all) => {
    // "Armature|Walk" is the walk
    const name = clip.name.split('|').pop()
        .trim();
    clip.name = NO_NAME.test(name) ? stemOf(path) + (all.length > 1 ? ` ${i + 1}` : '') : name;
    return clip;
});

const readModel = async ({path, file}, folder) => {
    const {scene, clips, info} = await readers[extOf(path)](file, path, folder);
    const extra = [];
    const bones = new Set();
    let meshes = 0;
    let points = 0;
    scene.updateMatrixWorld(true);
    scene.traverse(o => {
        if (o.isLight || o.isCamera || o.isLine || o.isPoints) extra.push(o);
        if (o.isMesh && o.geometry.attributes.position) {
            meshes++;
            points += o.geometry.attributes.position.count;
        }
        if (o.isBone) bones.add(o.name);
    });
    extra.forEach(o => !o.children.length && o.parent && o.parent.remove(o));
    eachMaterial(scene, standard);
    return {path, scene, clips: cleanClips(clips || [], path), info, meshes, points, bones};
};

/* ---------- Pictures no file asked for ---------- */

/** The pictures of a set, ready to use: {role: texture}. Roughness, metal and shadow are put together in `packed`. */
const loadSet = async ({maps}, folder, flipY) => {
    const found = {};
    await Promise.all(Object.keys(maps).map(async role => {
        try {
            found[role] = await folder.texture(maps[role]);
        } catch (e) {
            return; // a picture that can't be read
        }
        Object.assign(found[role], {flipY,
            wrapS: THREE.RepeatWrapping,
            wrapT: THREE.RepeatWrapping,
            colorSpace: role === 'base' || role === 'glow' ? THREE.SRGBColorSpace : THREE.NoColorSpace});
    }));
    const made = image => Object.assign(new THREE.CanvasTexture(image), {flipY,
        wrapS: THREE.RepeatWrapping,
        wrapT: THREE.RepeatWrapping});
    // DirectX counts green the other way round
    if (!found.normal && found.normaldx) {
        found.normal = made(blend([found.normaldx.image], ([p]) => [p[0], 255 - p[1], p[2], 255]));
    }
    const {ao, rough, gloss, metal} = found;
    found.packed = found.orm || found.mr;
    if (!found.packed && (ao || rough || gloss || metal)) {
        // One picture for all three: that's how .glb files keep them
        const shine = rough ? r => r[0] : r => 255 - r[0];
        found.packed = made(blend([ao, rough || gloss, metal].map(t => t && t.image),
            ([a, r, m]) => [a ? a[0] : 255, r ? shine(r) : 255, m ? m[0] : 255, 255]));
    }
    return found;
};

/** Give a material the pictures it doesn't have yet. */
const dressMaterial = (material, found, withColor) => {
    if (found.base && !material.map && withColor) {
        material.map = found.base;
        material.color.set('#ffffff');
    }
    if (!material.isMeshStandardMaterial) return;
    if (found.normal && !material.normalMap) material.normalMap = found.normal;
    if (found.glow && !material.emissiveMap) {
        material.emissiveMap = found.glow;
        material.emissive.set('#ffffff');
    }
    if (found.alpha && !material.userData.alpha) material.userData.alpha = found.alpha;
    const {packed, orm, mr, ao, rough, gloss, metal} = found;
    if (!packed || material.roughnessMap || material.metalnessMap) return;
    if ((orm || ao) && !material.aoMap) material.aoMap = packed;
    if (orm || mr || rough || gloss) Object.assign(material, {roughnessMap: packed, roughness: 1});
    if (orm || mr || metal) Object.assign(material, {metalnessMap: packed, metalness: 1});
};

const dress = async (models, folder) => {
    const spare = folder.paths.filter(p => PICTURE.test(p) && !folder.used.has(p));
    const sets = makeSets(spare);
    const loaded = new Map();
    const done = new Set();
    for (const model of models) {
        const todo = [];
        eachMaterial(model.scene, (m, mesh) => {
            if (done.has(m) || !mesh.geometry.attributes.uv) return;
            done.add(m);
            todo.push([m, mesh.name]);
        });
        const isGltf = /^gl/.test(extOf(model.path));
        for (const [material, meshName] of todo) {
            const set = sets.length && chooseSet(sets, [material.name, meshName, stemOf(model.path)]);
            if (set) {
                const key = `${sets.indexOf(set)} ${isGltf}`;
                if (!loaded.has(key)) loaded.set(key, await loadSet(set, folder, !isGltf));
                // A .glb says what it wants: there, only a picture that says it's the color is one
                dressMaterial(material, loaded.get(key), !isGltf || !set.plain);
            }
            const {alpha} = material.userData;
            delete material.userData.alpha;
            if (alpha && alpha.image) {
                // .glb files keep see-through in the color picture
                const {map} = material;
                const image = blend([map && map.image, alpha.image], ([c, a]) => (c ? [c[0], c[1], c[2], a[0]] : [255, 255, 255, a[0]]));
                const texture = new THREE.CanvasTexture(image);
                Object.assign(texture, {colorSpace: THREE.SRGBColorSpace, flipY: (map || alpha).flipY});
                material.map = texture;
                material.alphaTest = 0.5;
            }
            if (material.map && material.map.image && !material.transparent && !material.alphaTest &&
                seeThrough(material.map.image)) material.alphaTest = 0.5;
        }
    }
};

/* ---------- Keeping it ---------- */

const MAPS = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap'];

/** As .glb. Big pictures that nothing shines through are kept as .jpg, and made smaller until it fits. */
const pack = async scene => {
    const textures = new Set();
    eachMaterial(scene, m => MAPS.forEach(k => pictureOf(m[k]) && textures.add(m[k])));
    textures.forEach(t => {
        const big = t.image.width * t.image.height > 256 * 256;
        t.userData = {mimeType: big && !seeThrough(t.image) ? 'image/jpeg' : 'image/png'};
    });
    for (const size of [textures.size > 4 ? 1024 : 2048, 512, 256]) {
        const blob = await exportGlb(scene, [], size);
        if (blob.size <= MAX_KEEP) return toBase64(await blob.arrayBuffer());
        if (!textures.size) break;
    }
    throw new Error('it has too much detail to keep in a project (over 12 MB). Make a lighter copy first, like with Decimate in Blender.');
};

const boundsOf = scene => {
    scene.updateMatrixWorld(true);
    const box = new THREE.Box3();
    const p = new THREE.Vector3();
    scene.traverse(o => {
        if (!o.isMesh || !o.geometry.attributes.position) return;
        for (let i = 0; i < o.geometry.attributes.position.count; i++) {
            box.expandByPoint(o.getVertexPosition(i, p).applyMatrix4(o.matrixWorld));
        }
    });
    if (box.isEmpty()) box.set(new THREE.Vector3(), new THREE.Vector3(1, 1, 1));
    const size = box.getSize(new THREE.Vector3());
    return {size: size.toArray(), center: box.getCenter(new THREE.Vector3()).toArray(), biggest: Math.max(size.x, size.y, size.z) || 1};
};

const round = v => Math.round(v * 100) / 100;

/** What moves in an imported model: its bones, and anything else its animations move. */
const jointNodes = (scene, clips) => {
    const animated = new Set();
    clips.forEach(c => c.tracks.forEach(t => animated.add(t.name.replace(/\.[^.]+$/, ''))));
    const found = [];
    scene.traverse(o => {
        if (o === scene) return;
        if (o.isBone ? o.children.length || !/(_end|nub)$/i.test(o.name) : animated.has(o.name)) found.push(o);
    });
    return found;
};

const listOf = matrix => {
    const e = matrix.elements;
    return {m: [e[0], e[4], e[8], e[1], e[5], e[9], e[2], e[6], e[10]], t: [e[12], e[13], e[14]]};
};

/** Its bones and animations, in our own way: then you can pose it, change its animations and hang things on it. */
const readRig = (scene, part, nodes, names, clips) => {
    if (!nodes.length) return {bones: [], anims: []};
    const obj = new THREE.Group();
    const inner = new THREE.Group();
    inner.scale.setScalar(part.fit);
    inner.position.set(...part.offset.map(v => -v * part.fit));
    placePart(obj, part);
    obj.add(inner);
    inner.add(scene);
    obj.updateMatrixWorld(true);
    const rest = nodes.map(o => o.matrixWorld.clone());
    const backs = rest.map(m => m.clone().invert());
    const heads = rest.map(m => new THREE.Vector3().setFromMatrixPosition(m));
    const ups = nodes.map(o => {
        let up = o.parent;
        while (up && !nodes.includes(up)) up = up.parent;
        return nodes.indexOf(up);
    });
    const bones = [];
    nodes.forEach((o, i) => {
        const next = ups.findIndex(u => u === i);
        const head = heads[i];
        let tip = next >= 0 ? heads[next].clone() : null;
        if (!tip || tip.distanceTo(head) < 0.1) {
            // The last one: goes on the way its parent went
            const way = ups[i] >= 0 ? head.clone().sub(heads[ups[i]]) : new THREE.Vector3(0, 10, 0);
            tip = head.clone().add(way.lengthSq() > 0.01 ? way.multiplyScalar(0.6) : way.set(0, 5, 0));
        }
        const called = names[i].replace(/^mixamorig\d*:?/, '').replace(/_/g, ' ')
            .trim();
        bones.push(makeBone(called || `Bone ${i + 1}`, ups[i] >= 0 ? bones[ups[i]].id : '', head.toArray(), tip.toArray(),
            {of: part.id, node: o.name}));
    });
    const mixer = new THREE.AnimationMixer(scene);
    const anims = clips.map(clip => {
        // Tracks look for their node by name, and those are new
        const tracks = clip.tracks.map(t => {
            const copy = t.clone();
            const [, name, what] = t.name.match(/^(.*)(\.[^.]+)$/) || [];
            const i = names.indexOf(name);
            if (i >= 0) copy.name = nodes[i].name + what;
            return copy;
        });
        const action = mixer.clipAction(new THREE.AnimationClip(clip.name, clip.duration, tracks));
        action.setLoop(THREE.LoopOnce);
        action.clampWhenFinished = true;
        action.play();
        const steps = Math.max(2, Math.min(600, Math.ceil(clip.duration * 20)));
        const lists = nodes.map(() => []);
        for (let s = 0; s <= steps; s++) {
            const t = clip.duration * s / steps;
            action.time = t;
            mixer.update(0);
            obj.updateMatrixWorld(true);
            const moves = nodes.map((o, i) => listOf(o.matrixWorld.clone().multiply(backs[i])));
            nodes.forEach((o, i) => {
                const list = lists[i];
                list.push(Object.assign({t: Math.round(t * 1000) / 1000, e: 'linear'}, ownPose(moves[i],
                    moves[ups[i]] || {m: [1, 0, 0, 0, 1, 0, 0, 0, 1], t: [0, 0, 0]}, heads[i].toArray(), list[list.length - 1])));
            });
        }
        action.stop();
        const keys = {};
        lists.forEach((list, i) => {
            const thin = thinKeys(list);
            const [k] = thin;
            if (thin.length > 1 || k.r.concat(k.p, k.s.map(v => v - 100)).some(v => Math.abs(v) > 0.2)) keys[bones[i].id] = thin;
        });
        return {id: animId(),
            name: clip.name,
            len: Math.max(0.1, Math.round(clip.duration * 1000) / 1000),
            loop: !ONCE.test(clip.name),
            keys};
    });
    inner.remove(scene);
    return {bones: giveRoles(bones), anims};
};

const toModel = async (read, name, fit) => {
    const {scene, box} = read;
    const clips = [];
    read.clips.forEach(clip => clips.push(Object.assign(clip, {name: uniqueName(clips, clip.name.slice(0, 40))})));
    // What physics collides with: the model's own surface, or just its outside when it's very detailed
    const tris = trianglesOf(scene, fit, box.center);
    const hull = fromTriangles(tris);
    if (tris.length / 9 > MAX_EDIT) hull.f = [];
    // Bones get names that stay the same in the .glb
    const nodes = jointNodes(scene, clips);
    const names = nodes.map(o => o.name);
    nodes.forEach((o, i) => {
        o.name = `cozier_${i}`;
    });
    const data = await pack(scene);
    const part = Object.assign(makePart('box'), {kind: 'mesh', name, data, hull, fit, offset: box.center});
    ['shape', 'color', 'material'].forEach(k => delete part[k]);
    // People and animals in these files look at you. Here, forward is away from you
    if (read.bones.size) part.yaw = 180;
    return Object.assign({name, part, size: box.size.map(v => Math.max(1, round(v * fit)))},
        readRig(scene, part, nodes, names, clips));
};

/* ---------- Choosing what to read ---------- */

/** One file for every model: the best format, and only the most detailed version. */
const chooseModels = files => {
    const best = new Map();
    files.forEach(f => {
        const name = stemOf(f.path).toLowerCase();
        const known = best.get(name);
        if (!known || FORMATS.indexOf(extOf(f.path)) < FORMATS.indexOf(extOf(known.path))) best.set(name, f);
    });
    return Array.from(best.keys()).filter(name => {
        const lod = name.match(/^(.*?)[_\-. ]?lod[_-]?([1-9])$/);
        return !lod || !(best.has(lod[1]) || Array.from(best.keys()).some(n => n.startsWith(lod[1]) && /lod[_-]?0$/.test(n)));
    })
        .map(name => best.get(name));
};

/** Give animations from files of their own to the model they were made for. */
const shareClips = reads => {
    const models = [];
    const loose = [];
    const skeletons = new Map();
    reads.forEach(r => {
        const skeleton = r.bones.size && r.meshes ? `${Array.from(r.bones).sort()
            .join()}|${r.points}` : '';
        // The same character once more, with another animation
        if (!r.meshes || (skeleton && r.clips.length && skeletons.has(skeleton))) {
            loose.push([r, skeletons.get(skeleton)]);
            return;
        }
        if (skeleton) skeletons.set(skeleton, r);
        models.push(r);
    });
    const lost = [];
    loose.forEach(([r, owner]) => {
        const moved = new Set([].concat(...r.clips.map(c => c.tracks.map(t => t.name.split('.')[0]))));
        const fits = owner ? [owner] : models.filter(m => {
            let n = 0;
            moved.forEach(name => {
                if (m.scene.getObjectByName(name)) n++;
            });
            return moved.size && n >= moved.size / 2;
        });
        if (!fits.length) lost.push(r);
        fits.forEach(m => m.clips.push(...r.clips.map(c => c.clone())));
    });
    return {models, lost};
};

const creditOf = async (files, reads) => {
    const lines = [];
    const add = text => {
        const t = String(text || '').trim();
        if (t && !lines.includes(t)) lines.push(t);
    };
    reads.forEach(({info}) => {
        if (!info) return;
        const {title, author, license, source} = info.extras || {};
        if (author) add(`${title ? `"${title}" ` : ''}by ${author}`);
        add(license);
        add(source);
        add(info.copyright);
    });
    for (const {path, file} of files) {
        if (!/\.(txt|md)$/i.test(path) || !CREDIT.test(stemOf(path)) || file.size > 20000) continue;
        add((await file.text()).slice(0, 2000));
    }
    return lines.join('\n').slice(0, 4000);
};

const PLAIN_NAME = /^(scene|model|source|untitled|mesh|object|export|final|base)\d*$/i;

/**
 * Read 3D models and what comes with them.
 * @param {Array<{path: string, file: Blob}>} list files, with their place in the folder
 * @param {Function} [sure] asked with the number of models when there are a lot: whether to go on
 * @return {Promise<{name: string, models: object[], sounds: object[], credit: string, notes: string[]}>} every model is
 * {name, part, size, bones, anims}; `notes` says what couldn't be used
 */
const importModels = async (list, sure) => {
    const files = await unpack(list);
    const chosen = chooseModels(files.filter(f => isModel(f.path)));
    const top = files.length ? files[0].path.split('/') : [];
    const name = (top.length > 1 && files.every(f => f.path.startsWith(`${top[0]}/`)) ? top[0] : '').slice(0, 40);
    if (!chosen.length) {
        const other = files.find(f => UNREADABLE.test(f.path));
        throw new Error(other ? `.${extOf(other.path)} files can't be read here. Save it as .glb in the program it's from.` :
            `there's no 3D model in it (${FORMATS.map(f => `.${f}`).join(', ')})`);
    }
    if (chosen.reduce((n, f) => n + f.file.size, 0) > MAX_READ) throw new Error('it\'s too big');
    if (chosen.length > 24 && sure && !sure(chosen.length)) return {name, models: [], sounds: [], credit: '', notes: []};

    const folder = new Folder(files);
    const notes = [];
    const reads = [];
    const why = e => String((e && e.message) || e);
    try {
        await folder.prepare();
        for (const f of chosen) {
            try {
                reads.push(await readModel(f, folder));
            } catch (e) {
                const bin = Array.from(folder.missing).find(m => /\.bin$/i.test(m));
                let reason = why(e);
                if (bin) reason = `${bin} is missing. Import the whole folder it's in.`;
                else if (/draco|meshopt|ktx2/i.test(reason)) reason = 'it\'s compressed. Save it again without compression.';
                else if (!f.file.size) reason = 'the file is empty.';
                else if (/JSON|typed array|magic|version|Unexpected|Invalid|out of bounds|not a|undefined|null/i.test(reason)) {
                    reason = `it's damaged, or not really a .${extOf(f.path)} file. Try saving it again.`;
                }
                notes.push(`Couldn't read ${stemOf(f.path)}.${extOf(f.path)}: ${reason}`);
            }
        }
        const {models: found, lost} = shareClips(reads);
        lost.forEach(r => notes.push(`${stemOf(r.path)} has ${r.clips.length ? 'an animation for another model' : 'nothing to show'}.`));
        await dress(found, folder);
        // Things from one kit keep their sizes next to each other: the middle one is as big as a cube
        found.forEach(r => {
            r.box = boundsOf(r.scene);
        });
        const sizes = found.map(r => r.box.biggest).sort((a, b) => a - b);
        const together = new Set(found.map(r => extOf(r.path))).size === 1 && sizes[sizes.length >> 1]; // eslint-disable-line no-bitwise
        const models = [];
        for (const r of found) {
            const own = stemOf(r.path);
            const title = r.info && r.info.extras && r.info.extras.title;
            const better = PLAIN_NAME.test(own) && (title || (found.length === 1 && name));
            const called = (better || own).slice(0, 40);
            try {
                models.push(await toModel(r, called || 'Model', 100 / (together || r.box.biggest)));
            } catch (e) {
                notes.push(`Couldn't import ${own}: ${why(e)}`);
            }
        }
        const missing = Array.from(folder.missing).filter(m => m && !/\.mtl$/i.test(m));
        if (missing.length && models.length) {
            notes.push(`Not in the folder: ${missing.slice(0, 5).join(', ')}${missing.length > 5 ? ` and ${missing.length - 5} more` : ''}`);
        }
        return {name,
            models,
            sounds: files.filter(f => SOUND.test(f.path)).map(f => ({name: stemOf(f.path), ext: extOf(f.path), file: f.file})),
            credit: await creditOf(files, reads),
            notes};
    } finally {
        folder.dispose();
    }
};

export {ACCEPT, FORMATS, importModels, isModel};
