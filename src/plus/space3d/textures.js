/**
 * Textures: ready-made patterns (drawn here, in light greys, so the part's own color tints them) or any
 * picture. They wrap around a part by themselves: each side gets the picture laid flat on it.
 *
 * Stored on a part (or a simple object) as `tex: {kind, src?, size, turn, fit, pixel}`:
 * `kind` is a pattern's name or 'picture', `size` is how big one tile is in units, `fit` is 'tile' or 'stretch'.
 */
import * as THREE from 'three';

const SIZE = 128;

/** The same "random" numbers every time, so patterns never change. */
const randomFrom = seed => {
    let s = seed;
    return () => {
        s = ((s * 1103515245) + 12345) % 2147483648;
        return s / 2147483648;
    };
};
const grey = v => `rgb(${Math.round(v)},${Math.round(v)},${Math.round(v)})`;

const speckle = (ctx, random, n, size, from, to, alpha = 1) => {
    ctx.globalAlpha = alpha;
    for (let i = 0; i < n; i++) {
        ctx.fillStyle = grey(from + (random() * (to - from)));
        const w = size * (0.5 + random());
        ctx.fillRect(Math.floor(random() * SIZE), Math.floor(random() * SIZE), w, w);
    }
    ctx.globalAlpha = 1;
};

const rows = (ctx, random, count, columns, gap, line, shades) => {
    const h = SIZE / count;
    ctx.fillStyle = grey(line);
    ctx.fillRect(0, 0, SIZE, SIZE);
    for (let y = 0; y < count; y++) {
        const w = SIZE / columns;
        const shift = y % 2 ? w / 2 : 0;
        for (let x = 0; x < columns; x++) {
            ctx.fillStyle = grey(shades[0] + (random() * (shades[1] - shades[0])));
            const at = (x * w) + shift;
            ctx.fillRect(at + (gap / 2), (y * h) + (gap / 2), w - gap, h - gap);
            // The brick that runs off the right side comes back on the left
            if (at + w > SIZE) ctx.fillRect(at - SIZE + (gap / 2), (y * h) + (gap / 2), w - gap, h - gap);
        }
    }
};

const PATTERNS = {
    grid: {name: 'Grid',
        draw: ctx => {
            ctx.fillStyle = grey(232);
            ctx.fillRect(0, 0, SIZE, SIZE);
            ctx.strokeStyle = grey(206);
            ctx.lineWidth = 1;
            for (let i = 1; i < 4; i++) {
                ctx.beginPath();
                ctx.moveTo(i * 32, 0);
                ctx.lineTo(i * 32, SIZE);
                ctx.moveTo(0, i * 32);
                ctx.lineTo(SIZE, i * 32);
                ctx.stroke();
            }
            ctx.strokeStyle = grey(160);
            ctx.lineWidth = 3;
            ctx.strokeRect(0, 0, SIZE, SIZE);
        }},
    checker: {name: 'Checker',
        draw: ctx => {
            ctx.fillStyle = grey(245);
            ctx.fillRect(0, 0, SIZE, SIZE);
            ctx.fillStyle = grey(170);
            ctx.fillRect(0, 0, 64, 64);
            ctx.fillRect(64, 64, 64, 64);
        }},
    bricks: {name: 'Bricks', draw: (ctx, random) => rows(ctx, random, 4, 2, 5, 235, [165, 205])},
    planks: {name: 'Wood planks',
        draw: (ctx, random) => {
            rows(ctx, random, 4, 1, 3, 95, [190, 225]);
            for (let i = 0; i < 60; i++) {
                ctx.fillStyle = `rgba(90,90,90,${0.08 + (random() * 0.12)})`;
                ctx.fillRect(random() * SIZE, Math.floor(random() * SIZE), 20 + (random() * 50), 1);
            }
        }},
    tiles: {name: 'Tiles',
        draw: (ctx, random) => {
            ctx.fillStyle = grey(150);
            ctx.fillRect(0, 0, SIZE, SIZE);
            for (let i = 0; i < 4; i++) {
                ctx.fillStyle = grey(222 + (random() * 24));
                ctx.fillRect(((i % 2) * 64) + 2, ((i >> 1) * 64) + 2, 60, 60);
            }
        }},
    stone: {name: 'Stone',
        draw: (ctx, random) => {
            rows(ctx, random, 3, 2, 7, 115, [170, 215]);
            speckle(ctx, random, 500, 3, 140, 235, 0.35);
        }},
    grass: {name: 'Grass',
        draw: (ctx, random) => {
            ctx.fillStyle = grey(205);
            ctx.fillRect(0, 0, SIZE, SIZE);
            for (let i = 0; i < 900; i++) {
                ctx.fillStyle = grey(160 + (random() * 95));
                ctx.fillRect(Math.floor(random() * SIZE), Math.floor(random() * SIZE), 2, 3 + (random() * 6));
            }
        }},
    sand: {name: 'Sand',
        draw: (ctx, random) => {
            ctx.fillStyle = grey(228);
            ctx.fillRect(0, 0, SIZE, SIZE);
            speckle(ctx, random, 1600, 2, 185, 255, 0.7);
        }},
    metal: {name: 'Metal plate',
        draw: (ctx, random) => {
            ctx.fillStyle = grey(205);
            ctx.fillRect(0, 0, SIZE, SIZE);
            for (let i = 0; i < 90; i++) {
                ctx.fillStyle = `rgba(255,255,255,${random() * 0.18})`;
                ctx.fillRect(0, random() * SIZE, SIZE, 1);
            }
            ctx.strokeStyle = grey(120);
            ctx.lineWidth = 4;
            ctx.strokeRect(0, 0, SIZE, SIZE);
            ctx.fillStyle = grey(135);
            [12, 116].forEach(x => [12, 116].forEach(y => {
                ctx.beginPath();
                ctx.arc(x, y, 4, 0, Math.PI * 2);
                ctx.fill();
            }));
        }},
    cloth: {name: 'Cloth',
        draw: ctx => {
            ctx.fillStyle = grey(225);
            ctx.fillRect(0, 0, SIZE, SIZE);
            for (let i = 0; i < SIZE; i += 4) {
                ctx.fillStyle = 'rgba(80,80,80,0.18)';
                ctx.fillRect(i, 0, 2, SIZE);
                ctx.fillStyle = 'rgba(255,255,255,0.3)';
                ctx.fillRect(0, i, SIZE, 2);
            }
        }},
    stripes: {name: 'Stripes',
        draw: ctx => {
            ctx.fillStyle = grey(250);
            ctx.fillRect(0, 0, SIZE, SIZE);
            ctx.fillStyle = grey(165);
            for (let i = 0; i < 4; i++) ctx.fillRect(i * 32, 0, 16, SIZE);
        }},
    dots: {name: 'Dots',
        draw: ctx => {
            ctx.fillStyle = grey(248);
            ctx.fillRect(0, 0, SIZE, SIZE);
            ctx.fillStyle = grey(165);
            [[32, 32], [96, 96]].forEach(([x, y]) => {
                ctx.beginPath();
                ctx.arc(x, y, 17, 0, Math.PI * 2);
                ctx.fill();
            });
        }}
};

const TEX_DEFAULTS = {size: 100, turn: 0, fit: 'tile', pixel: false};
const makeTexture = patch => Object.assign({}, TEX_DEFAULTS, patch);

const canvases = new Map();
const patternCanvas = kind => {
    if (!canvases.has(kind)) {
        const canvas = document.createElement('canvas');
        canvas.width = SIZE;
        canvas.height = SIZE;
        PATTERNS[kind].draw(canvas.getContext('2d'), randomFrom(kind.length * 7919));
        canvases.set(kind, canvas);
    }
    return canvases.get(kind);
};

const loaded = new Map(); // key -> THREE.Texture, shared by everything that uses the same picture
const listeners = new Set();
/** Run something whenever a picture finishes loading. */
const onTextureLoad = fn => {
    listeners.add(fn);
    return () => listeners.delete(fn);
};

const textureOf = (tex, ownUv = false) => {
    const pattern = PATTERNS[tex.kind];
    if (!pattern && !tex.src) return null;
    const key = `${pattern ? tex.kind : tex.src}|${!!tex.pixel}|${ownUv}`;
    if (!loaded.has(key)) {
        const map = pattern ? new THREE.CanvasTexture(patternCanvas(tex.kind)) :
            new THREE.TextureLoader().load(tex.src, () => listeners.forEach(fn => fn()));
        map.wrapS = THREE.RepeatWrapping;
        map.wrapT = THREE.RepeatWrapping;
        map.colorSpace = THREE.SRGBColorSpace;
        map.anisotropy = 4;
        if (ownUv) map.flipY = false; // laid out the way .glb files do
        if (tex.pixel) {
            map.magFilter = THREE.NearestFilter;
            map.minFilter = THREE.NearestMipmapLinearFilter;
        }
        loaded.set(key, map);
    }
    return loaded.get(key);
};

/**
 * Lay a picture flat on every side of a shape.
 * @param {number[]|Float32Array} position triangle corners (no index)
 * @param {object} tex texture settings
 * @param {number[]} size how much the shape is scaled along each axis (so tiles keep their size)
 * @return {number[]} u, v per corner
 */
const boxUv = (position, tex, size) => {
    const uv = [];
    const turn = (tex.turn || 0) * Math.PI / 180;
    const [c, s] = [Math.cos(turn), Math.sin(turn)];
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < position.length; i++) {
        const v = position[i] * size[i % 3];
        min[i % 3] = Math.min(min[i % 3], v);
        max[i % 3] = Math.max(max[i % 3], v);
    }
    for (let i = 0; i < position.length; i += 9) {
        const p = [0, 3, 6].map(k => [0, 1, 2].map(a => position[i + k + a] * size[a]));
        const e = [0, 1, 2].map(a => p[1][a] - p[0][a]);
        const f = [0, 1, 2].map(a => p[2][a] - p[0][a]);
        const n = [(e[1] * f[2]) - (e[2] * f[1]), (e[2] * f[0]) - (e[0] * f[2]), (e[0] * f[1]) - (e[1] * f[0])];
        const big = n.map(Math.abs);
        // Which way this triangle looks: [axis to the right, axis up, direction to the right]
        let side = [0, 1, n[2] < 0 ? -1 : 1, 1];
        if (big[1] >= big[0] && big[1] >= big[2]) side = [0, 2, 1, n[1] < 0 ? 1 : -1];
        else if (big[0] >= big[2]) side = [2, 1, n[0] < 0 ? 1 : -1, 1];
        p.forEach(q => {
            let u;
            let v;
            if (tex.fit === 'stretch') {
                const part = a => (q[a] - min[a]) / ((max[a] - min[a]) || 1);
                u = part(side[0]);
                v = part(side[1]);
                if (side[2] < 0) u = 1 - u;
                if (side[3] < 0) v = 1 - v;
                u -= 0.5;
                v -= 0.5;
                uv.push((u * c) - (v * s) + 0.5, (u * s) + (v * c) + 0.5);
                return;
            }
            const k = 1 / Math.max(1, tex.size || 100);
            u = q[side[0]] * side[2] * k;
            v = q[side[1]] * side[3] * k;
            uv.push((u * c) - (v * s), (u * s) + (v * c));
        });
    }
    return uv;
};

/**
 * Put a texture on a mesh: gives it its own geometry, and its material the picture.
 * @param {THREE.Mesh} mesh the mesh
 * @param {?object} tex texture settings
 * @param {number[]} size how much the mesh is scaled along each axis
 */
const applyTexture = (mesh, tex, size) => {
    const map = tex && textureOf(tex);
    if (!map) return;
    const shared = !mesh.geometry.userData.face;
    const g = mesh.geometry.index ? mesh.geometry.toNonIndexed() : (shared ? mesh.geometry.clone() : mesh.geometry);
    if (shared) g.userData = {own: true};
    g.setAttribute('uv', new THREE.Float32BufferAttribute(boxUv(g.attributes.position.array, tex, size), 2));
    mesh.geometry = g;
    mesh.material.map = map;
    // Pictures show their own colors; patterns take the part's color
    if (!PATTERNS[tex.kind] && !tex.tint && mesh.material.color) mesh.material.color.set('#ffffff');
};

const textureKey = tex => (tex ? [tex.kind, tex.src ? tex.src.length + tex.src.slice(-24) : '', tex.size, tex.turn,
    tex.fit, tex.pixel, tex.tint].join() : '');

/** A small picture of a pattern (for buttons). */
const patternPreview = kind => patternCanvas(kind).toDataURL();

/** Pictures the browser shows, and .tga which games use. */
const PICTURE_FILES = /\.(png|jpe?g|jfif|pjpeg|pjp|gif|webp|avif|bmp|ico|cur|svg|apng|tga)$/i;
const isPictureFile = file => /^image\//.test(file.type) || PICTURE_FILES.test(file.name || '');

/** Anything that can be drawn on a canvas, from a picture file. */
const decode = async file => {
    if (/\.tga$/i.test(file.name || '')) {
        const {TGALoader} = await import(/* webpackChunkName: "cozier-3d" */ 'three/examples/jsm/loaders/TGALoader.js');
        const {data, width, height} = new TGALoader().parse(await file.arrayBuffer());
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        canvas.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(data.buffer, data.byteOffset,
            width * height * 4), width, height), 0, 0);
        return canvas;
    }
    try {
        return await createImageBitmap(file);
    } catch (e) {
        // SVG and a few others only load as an <img>
        const url = URL.createObjectURL(file);
        try {
            const img = new Image();
            img.src = url;
            await img.decode();
            if (!img.naturalWidth) {
                img.width = 512;
                img.height = 512;
            }
            return img;
        } finally {
            URL.revokeObjectURL(url);
        }
    }
};

/** Read a picture, small enough to keep in the project. */
const readPicture = async (file, most = 512) => {
    const found = await decode(file);
    const image = {width: found.naturalWidth || found.width, height: found.naturalHeight || found.height};
    if (!image.width || !image.height) throw new Error('empty picture');
    const k = Math.min(1, most / Math.max(image.width, image.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.width * k));
    canvas.height = Math.max(1, Math.round(image.height * k));
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = k < 1;
    ctx.drawImage(found, 0, 0, canvas.width, canvas.height);
    // Small pixel art stays exact
    const small = Math.max(canvas.width, canvas.height) <= 128;
    return {src: small ? canvas.toDataURL('image/png') : canvas.toDataURL('image/webp', 0.88),
        ratio: canvas.width / canvas.height,
        small};
};

export {PATTERNS, PICTURE_FILES, applyTexture, isPictureFile,
    boxUv, makeTexture, onTextureLoad, patternPreview, readPicture, textureKey, textureOf};
