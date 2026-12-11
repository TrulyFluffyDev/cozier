/**
 * Which picture in a model's folder is what, going by its name: "Robot_BaseColor.png" is the color of "Robot",
 * "T_Wall_N.png" the bumps of "Wall". Used for pictures the model file doesn't mention itself. Only names here.
 */

// What a picture is for -> how people name it
const WORDS = {
    base: ['basecolor', 'basecolour', 'albedo', 'albedotransparency', 'diffuse', 'diff', 'color', 'colour', 'col'],
    normal: ['normal', 'normals', 'normalgl', 'normalopengl', 'nrm', 'norm', 'nor'],
    normaldx: ['normaldx', 'normaldirectx'],
    rough: ['roughness', 'rough', 'rgh'],
    gloss: ['glossiness', 'gloss', 'smoothness'],
    metal: ['metallic', 'metalness', 'metal', 'mtl', 'met'],
    ao: ['ambientocclusion', 'occlusion', 'mixedao', 'ao'],
    glow: ['emissive', 'emission', 'emit', 'glow'],
    alpha: ['opacity', 'alpha', 'transparency'],
    orm: ['occlusionroughnessmetallic', 'orm', 'arm'],
    mr: ['metallicroughness', 'roughnessmetallic', 'metalroughness'],
    // Nothing here uses these, and they mustn't be mistaken for the color
    none: ['height', 'displacement', 'disp', 'bump', 'specular', 'spec', 'cavity', 'curvature', 'thickness', 'id',
        'preview', 'thumbnail', 'thumb', 'render', 'screenshot', 'wireframe', 'sample', 'hdri']
};
// Only at the very end of a name, like "wall_n"
const LETTERS = {d: 'base', bc: 'base', n: 'normal', r: 'rough', m: 'metal', e: 'glow'};
const SKIP = new Set(['map', 'tex', 'texture', 'textures', 't', 'mat', 'material', 'baked', 'lambert', 'png', 'jpg', 'jpeg', 'tga']);

const roles = new Map();
Object.keys(WORDS).forEach(role => WORDS[role].forEach(word => roles.set(word, role)));
const GLUED = Array.from(roles.keys()).filter(w => w.length >= 5)
    .sort((a, b) => b.length - a.length);

const stemOf = path => path.split(/[\\/]/).pop()
    .replace(/\.[^.]+$/, '');

/** The words in a name: "T_RobotArm-BaseColor_2K" -> robot, arm, base, color. */
const wordsOf = name => name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(w => w && !SKIP.has(w) && !/^(\d{3,4}|[1248]k|\d{3,4}x\d{3,4})$/.test(w));

/**
 * What a picture is for.
 * @param {string} path its name
 * @return {{role: string, set: string[], plain: boolean}} `set` is the rest of the name; `plain` when it doesn't say
 */
const describePicture = path => {
    const words = wordsOf(stemOf(path));
    for (let i = words.length - 1; i >= 0; i--) {
        for (let n = 3; n > 0; n--) {
            const role = i + n <= words.length && roles.get(words.slice(i, i + n).join(''));
            // "base color": take both words
            if (role) {
                const before = i > 0 && roles.get(words[i - 1] + words.slice(i, i + n).join(''));
                const from = before ? i - 1 : i;
                return {role: before || role, set: words.slice(0, from).concat(words.slice(i + n)), plain: false};
            }
        }
    }
    const last = words[words.length - 1];
    if (words.length > 1 && LETTERS[last]) return {role: LETTERS[last], set: words.slice(0, -1), plain: false};
    const glued = last && GLUED.find(w => last.endsWith(w));
    if (glued) {
        return {role: roles.get(glued), set: words.slice(0, -1).concat(last.slice(0, -glued.length) || []), plain: false};
    }
    return {role: 'base', set: words, plain: true};
};

/**
 * Put pictures that belong together in sets.
 * @param {string[]} paths pictures
 * @return {Array<{words: string[], maps: object, plain: boolean}>} `maps` is {role: path}
 */
const makeSets = paths => {
    const sets = new Map();
    paths.forEach(path => {
        const {role, set, plain} = describePicture(path);
        if (role === 'none') return;
        const key = set.join(' ');
        if (!sets.has(key)) sets.set(key, {words: set, maps: {}, plain: true});
        const found = sets.get(key);
        // A picture that says it's the color wins from one that only has the name
        if (!found.maps[role] || (role === 'base' && found.plain && !plain)) found.maps[role] = path;
        if (!plain) found.plain = false;
    });
    return Array.from(sets.values());
};

/** How well two names fit: 0 when they share nothing. */
const likeness = (a, b) => {
    const [x, y] = [a.join(''), b.join('')];
    if (!x || !y) return 0;
    if (x === y) return 100;
    const shared = a.filter(w => b.includes(w)).length;
    if (shared) return 20 + (60 * shared / Math.max(a.length, b.length));
    return Math.min(x.length, y.length) > 2 && (x.includes(y) || y.includes(x)) ? 30 : 0;
};

/**
 * The set that belongs to a material.
 * @param {Array} sets from makeSets
 * @param {string[]} names the material's name, then the mesh's, then the file's: earlier ones count more
 * @return {?object} the set, or null when it isn't clear
 */
const chooseSet = (sets, names) => {
    if (sets.length < 2) return sets[0] || null;
    const wanted = names.map(n => wordsOf(n || ''));
    let best = null;
    let most = 0;
    sets.forEach(set => wanted.forEach((words, i) => {
        const score = likeness(words, set.words) * (1 - (i * 0.2)) * (set.plain ? 0.9 : 1);
        if (score > most) [most, best] = [score, set];
    }));
    if (best) return best;
    // "basecolor.png", "normal.png": for everything. Or the only one that is clearly a texture
    const clear = sets.filter(s => !s.plain);
    return sets.find(s => !s.words.length) || (clear.length === 1 ? clear[0] : null);
};

/**
 * Find a file another file talks about. Paths in model files are often from someone else's computer.
 * @param {string[]} paths all files there are
 * @param {string} url what the model file calls it
 * @param {string} from the model file
 * @param {RegExp} [sameKind] files that may have another ending (a .png where the model says .psd)
 * @return {?string} the path
 */
const findFile = (paths, url, from, sameKind) => {
    let wanted = url.replace(/\\/g, '/').replace(/[?#].*$/, '');
    try {
        wanted = decodeURIComponent(wanted);
    } catch (e) {
        // a name with a % in it
    }
    wanted = wanted.toLowerCase();
    const parts = [];
    from.toLowerCase().split('/')
        .slice(0, -1)
        .concat(wanted.split('/'))
        .forEach(p => {
            if (p === '..') parts.pop();
            else if (p && p !== '.') parts.push(p);
        });
    const exact = parts.join('/');
    const low = paths.map(p => p.toLowerCase());
    let i = low.indexOf(exact);
    if (i >= 0) return paths[i];
    // The one whose path agrees the longest, from the end
    const closest = (tail, change) => {
        let most = 0;
        let found = -1;
        low.forEach((p, k) => {
            const a = change(p).split('/')
                .reverse();
            let n = 0;
            while (n < a.length && n < tail.length && a[n] === tail[n]) n++;
            if (n > most) [most, found] = [n, k];
        });
        return found;
    };
    const tail = wanted.split('/').reverse();
    i = closest(tail, p => p);
    if (i < 0 && sameKind) {
        const bare = p => p.replace(/\.[^./]+$/, '');
        i = closest([bare(tail[0])].concat(tail.slice(1)), p => (sameKind.test(p) ? bare(p) : ''));
    }
    return i < 0 ? null : paths[i];
};

export {chooseSet, describePicture, findFile, makeSets, stemOf, wordsOf};
