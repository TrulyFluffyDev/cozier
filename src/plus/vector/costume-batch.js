/**
 * Edit several vector costumes of the current sprite at once (a whole walk cycle, say), plus
 * batch rename and per-costume version history. Works on the SVG text through the VM, so no
 * costume is ever turned into a bitmap.
 */

import paper from '@turbowarp/paper';
import {setState} from '../store';

const costumesOf = vm => (vm.editingTarget ? vm.editingTarget.getCostumes() : []);
const isVectorCostume = c => c && c.dataFormat === 'svg';

const svgText = c => c.asset.decodeText();

// Reload the open costume editor after its costume changed underneath it
const reloadEditor = () => setState(s => ({costumeRevision: (s.costumeRevision || 0) + 1}));

const parse = text => {
    const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
    const svg = doc.documentElement;
    if (!svg || svg.nodeName.toLowerCase() !== 'svg') return null;
    let box = (svg.getAttribute('viewBox') || '').split(/[\s,]+/).map(Number);
    if (box.length !== 4 || box.some(isNaN)) {
        box = [0, 0, parseFloat(svg.getAttribute('width')) || 480, parseFloat(svg.getAttribute('height')) || 360];
    }
    return {doc, svg, box};
};

const serialize = doc => new XMLSerializer().serializeToString(doc);

// Wrap all content in <g transform="...">
const wrap = (parsed, transform) => {
    const {doc, svg} = parsed;
    const g = doc.createElementNS('http://www.w3.org/2000/svg', 'g');
    g.setAttribute('transform', transform);
    Array.from(svg.childNodes).forEach(n => {
        const name = n.nodeName && n.nodeName.toLowerCase();
        if (name !== 'defs' && name !== 'style' && name !== 'title') g.appendChild(n);
    });
    svg.appendChild(g);
};

const COLOR_ATTRS = ['fill', 'stroke', 'stop-color'];

const adjustColor = (value, mode) => {
    if (!value || value === 'none' || value.startsWith('url(') || value === 'currentColor' || value === 'transparent') return value;
    let c;
    try {
        c = new paper.Color(value);
    } catch (e) {
        return value;
    }
    if (!c || c.alpha === 0) return value;
    if (mode === 'hue+') c.hue += 30;
    if (mode === 'hue-') c.hue -= 30;
    if (mode === 'lighter') c.lightness = Math.min(1, c.lightness + 0.08);
    if (mode === 'darker') c.lightness = Math.max(0, c.lightness - 0.08);
    if (mode === 'saturate') c.saturation = Math.min(1, c.saturation + 0.12);
    if (mode === 'desaturate') c.saturation = Math.max(0, c.saturation - 0.12);
    if (mode === 'gray') c.saturation = 0;
    if (mode === 'invert') {
        c.red = 1 - c.red;
        c.green = 1 - c.green;
        c.blue = 1 - c.blue;
    }
    return c.toCSS(true);
};

const recolorDoc = (parsed, mode) => {
    parsed.svg.querySelectorAll('*').forEach(el => {
        COLOR_ATTRS.forEach(attr => {
            if (el.hasAttribute(attr)) el.setAttribute(attr, adjustColor(el.getAttribute(attr), mode));
        });
        const style = el.getAttribute('style');
        if (style) {
            el.setAttribute('style', style.replace(/(fill|stroke|stop-color)\s*:\s*([^;]+)/g,
                (m, prop, val) => `${prop}:${adjustColor(val.trim(), mode)}`));
        }
    });
};

// ---------------------------------------------------------------------------
// Version history (kept for this session, per costume)
// ---------------------------------------------------------------------------

const history = new WeakMap();

const snapshot = (vm, index, label) => {
    const c = costumesOf(vm)[index];
    if (!isVectorCostume(c)) return false;
    const list = history.get(c) || [];
    list.unshift({svg: svgText(c), cx: c.rotationCenterX, cy: c.rotationCenterY, time: new Date(), label: label || 'Snapshot'});
    history.set(c, list.slice(0, 30));
    return true;
};

const snapshotsOf = (vm, index) => history.get(costumesOf(vm)[index]) || [];

const restore = (vm, index, snap) => {
    snapshot(vm, index, 'Before restore');
    vm.updateSvg(index, snap.svg, snap.cx, snap.cy);
    reloadEditor();
};

// ---------------------------------------------------------------------------
// Batch operations
// ---------------------------------------------------------------------------

/**
 * Apply an operation to several costumes of the editing sprite.
 * @param {VM} vm the VM
 * @param {number[]} indexes costume indexes
 * @param {string} op recolor | flipH | flipV | scale | nudge | pivotCenter
 * @param {*} arg op argument (recolor mode, scale factor, [dx, dy])
 * @returns {number} how many costumes changed
 */
const apply = (vm, indexes, op, arg) => {
    const list = costumesOf(vm);
    let changed = 0;
    indexes.forEach(index => {
        const c = list[index];
        if (!isVectorCostume(c)) return;
        const parsed = parse(svgText(c));
        if (!parsed) return;
        const [vx, vy, w, h] = parsed.box;
        let cx = c.rotationCenterX;
        let cy = c.rotationCenterY;
        let touched = true;
        if (op === 'recolor') {
            recolorDoc(parsed, arg);
        } else if (op === 'flipH') {
            wrap(parsed, `translate(${(2 * vx) + w} 0) scale(-1 1)`);
            cx = w - cx;
        } else if (op === 'flipV') {
            wrap(parsed, `translate(0 ${(2 * vy) + h}) scale(1 -1)`);
            cy = h - cy;
        } else if (op === 'scale') {
            const s = Number(arg) || 1;
            wrap(parsed, `translate(${vx} ${vy}) scale(${s}) translate(${-vx} ${-vy})`);
            parsed.svg.setAttribute('viewBox', `${vx} ${vy} ${w * s} ${h * s}`);
            parsed.svg.setAttribute('width', w * s);
            parsed.svg.setAttribute('height', h * s);
            cx *= s;
            cy *= s;
        } else if (op === 'nudge') {
            // moving the art right/up = moving the pivot left/down
            cx -= arg[0];
            cy += arg[1];
        } else if (op === 'pivotCenter') {
            cx = w / 2;
            cy = h / 2;
        } else {
            touched = false;
        }
        if (!touched) return;
        snapshot(vm, index, `Before ${op}`);
        vm.updateSvg(index, serialize(parsed.doc), cx, cy);
        changed++;
    });
    if (changed) reloadEditor();
    return changed;
};

/**
 * Rename costumes from a pattern: # is replaced by the number (## = 2 digits, etc.).
 * @param {VM} vm the VM
 * @param {number[]} indexes costume indexes, in order
 * @param {string} pattern e.g. "walk_##"
 * @param {number} start first number
 */
const rename = (vm, indexes, pattern, start = 1) => {
    indexes.forEach((index, n) => {
        const num = String(start + n);
        const name = /#+/.test(pattern) ?
            pattern.replace(/#+/, m => num.padStart(m.length, '0')) :
            `${pattern}${num}`;
        vm.renameCostume(index, name);
    });
};

const tagOf = name => {
    const m = /^(.*?)[\s_\-.]*\d+$/.exec(name);
    return m && m[1] ? m[1] : null;
};

// Groups by name prefix ("walk_01".."walk_12" -> "walk"): costume tags without extra data
const tags = vm => {
    const map = {};
    costumesOf(vm).forEach((c, i) => {
        const t = tagOf(c.name);
        if (t) (map[t] = map[t] || []).push(i);
    });
    return map;
};

export {
    costumesOf,
    isVectorCostume,
    apply,
    rename,
    tags,
    tagOf,
    snapshot,
    snapshotsOf,
    restore
};
