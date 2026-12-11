/**
 * 2D sprites standing in the 3D world (2.5D). An object whose shape is 'sprite' shows its current costume on a
 * flat card: the costumes, the paint editor and the costume blocks all work on it like on any sprite.
 *
 * Settings on the object: `face` ('up': turns to the camera but stays upright, 'camera': turns all the way,
 * 'fixed': looks where the object looks), `flip` (mirrored) and `pixel` (sharp pixels).
 */
import * as THREE from 'three';

const FACES = ['up', 'camera', 'fixed'];
const isFlat = o => o.shape === 'sprite';

const pictures = new Map(); // costume picture -> {map, size, center}, shared by everything that shows it
let arrived = 0; // bumps when a picture has loaded
const getArrived = () => arrived;

const LARGEST = 1024;

const costumeOf = target => {
    const list = target.getCostumes();
    return list[target.currentCostume] || list[0];
};

const load = (costume, entry) => {
    const asset = costume.asset;
    if (!asset || !asset.data) return;
    const image = new Image();
    const url = URL.createObjectURL(new Blob([asset.data], {type: asset.assetType.contentType}));
    image.onload = () => {
        const dots = costume.bitmapResolution || 1;
        // Vector costumes are drawn larger than they are, so they stay sharp up close
        const k = costume.dataFormat === 'svg' ? Math.min(4, LARGEST / Math.max(image.width, image.height, 1)) : 1;
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(image.width * k));
        canvas.height = Math.max(1, Math.round(image.height * k));
        canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
        URL.revokeObjectURL(url);
        entry.image = canvas;
        entry.size = [Math.max(1, image.width / dots), Math.max(1, image.height / dots)];
        arrived++;
    };
    image.onerror = () => URL.revokeObjectURL(url);
    image.src = url;
};

/** The picture of a target's costume, or null while it loads. */
const pictureOf = target => {
    const costume = costumeOf(target);
    if (!costume) return null;
    let entry = pictures.get(costume.assetId);
    if (!entry) {
        entry = {image: null, size: [1, 1], maps: {}};
        pictures.set(costume.assetId, entry);
        load(costume, entry);
    }
    return entry.image ? entry : null;
};

const mapOf = (entry, pixel) => {
    const kind = pixel ? 'sharp' : 'smooth';
    if (!entry.maps[kind]) {
        const map = new THREE.CanvasTexture(entry.image);
        map.colorSpace = THREE.SRGBColorSpace;
        map.anisotropy = 4;
        if (pixel) {
            map.magFilter = THREE.NearestFilter;
            map.minFilter = THREE.NearestFilter;
            map.generateMipmaps = false;
        }
        entry.maps[kind] = map;
    }
    return entry.maps[kind];
};

const flatKey = (target, o) => {
    const c = costumeOf(target);
    return c ? `flat|${c.assetId}|${c.rotationCenterX}|${c.rotationCenterY}|${!!o.pixel}|${o.material}|${o.opacity}|${
        o.color}|${pictures.has(c.assetId) && pictures.get(c.assetId).image ? 'ready' : arrived}` : 'flat';
};

/**
 * The card that shows a target's costume.
 * @param {RenderedTarget} target the sprite
 * @param {object} o its 3D data (gets the size of the costume, which physics uses)
 * @return {THREE.Mesh} the card
 */
const buildFlat = (target, o) => {
    const entry = pictureOf(target);
    const costume = costumeOf(target);
    const [w, h] = entry ? entry.size : [1, 1];
    const geometry = new THREE.PlaneGeometry(w, h);
    if (entry) {
        const dots = costume.bitmapResolution || 1;
        // The costume's own middle is where the object is
        geometry.translate((w / 2) - (costume.rotationCenterX / dots), (costume.rotationCenterY / dots) - (h / 2), 0);
        o.flatSize = [w, h];
    }
    geometry.userData.own = true;
    const settings = {map: entry ? mapOf(entry, o.pixel) : null,
        side: THREE.DoubleSide,
        transparent: o.opacity < 100,
        opacity: entry ? o.opacity / 100 : 0,
        // Cut out, not blended: cards can stand behind and in front of each other, and cast the right shadow
        alphaTest: 0.5 * Math.max(0.02, o.opacity / 100)};
    if (!entry) settings.transparent = true;
    const material = o.material === 'glow' ? new THREE.MeshBasicMaterial(Object.assign(settings, {toneMapped: false})) :
        new THREE.MeshStandardMaterial(Object.assign(settings, {roughness: 1, metalness: 0}));
    const mesh = new THREE.Mesh(geometry, material);
    mesh.userData.target = target;
    mesh.userData.flat = true;
    return mesh;
};

const euler = new THREE.Euler(0, 0, 0, 'YXZ');

/** Turn a card to whoever is looking at it. */
const faceCamera = (mesh, o, camera) => {
    const rad = THREE.MathUtils.degToRad;
    const way = o.flip ? -1 : 1;
    if (mesh.scale.x * way < 0) mesh.scale.x *= -1;
    if (o.face === 'fixed') return;
    if (o.face === 'camera') {
        mesh.quaternion.copy(camera.quaternion);
    } else {
        euler.setFromQuaternion(camera.quaternion, 'YXZ');
        euler.x = 0;
        euler.z = 0;
        mesh.quaternion.setFromEuler(euler);
    }
    if (o.roll) mesh.rotateZ(-rad(o.roll));
};

export {FACES, buildFlat, costumeOf, faceCamera, flatKey, getArrived, isFlat};
