/**
 * Rig mode of the costume editor: a skeleton for the costume, which shapes follow which bone, and poses.
 * Bones: drag to draw a bone (from the picked bone's tip it joins on), drag a tip to aim it, a body to move it.
 * Bind: pick a bone, then click shapes to make them follow it (Bend makes a shape bend across the joint).
 * Pose: drag tips to turn bones (IK makes the bones before it follow), save poses, make costumes from them.
 */
import classNames from 'classnames';
import PropTypes from 'prop-types';
import React, {useEffect, useMemo, useRef, useState} from 'react';

import {
    apply, childrenOf, inv, isRestPose, lerpPose, normalizeRig, partsOf, posedSvgText, poseSvg, reach,
    viewBoxOf, withMove, worldOf, wrap
} from './rig-math';
import {rigOf, setRig, subscribe} from './rig-state';
import {setState as setPlusState} from '../store';
import styles from './rig-view.css';

const COLORS = ['#4c97ff', '#ff8c1a', '#40bf4a', '#ff6680', '#9966ff', '#e6b800', '#3cb4c8', '#cf63cf'];
const reloadEditor = () => setPlusState(s => ({costumeRevision: (s.costumeRevision || 0) + 1}));

/** Costume SVG made safe to show inside the page. */
const cleanSvg = text => {
    const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
    const svg = doc.documentElement;
    if (!svg || svg.nodeName.toLowerCase() !== 'svg') return null;
    svg.querySelectorAll('script, foreignObject').forEach(n => n.remove());
    svg.querySelectorAll('*').forEach(n => Array.from(n.attributes).forEach(a => {
        if (/^on/i.test(a.name) || /^\s*javascript:/i.test(a.value)) n.removeAttribute(a.name);
    }));
    return svg;
};

/** Give every shape you can bind an id, so the rig can find it again. Returns the new SVG text, or null. */
const withPartIds = text => {
    const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
    const svg = doc.documentElement;
    const used = new Set(Array.from(svg.querySelectorAll('[id]')).map(n => n.id));
    let n = 1;
    let changed = false;
    partsOf(svg).forEach(el => {
        if (el.id) return;
        while (used.has(`part-${n}`)) n++;
        el.setAttribute('id', `part-${n}`);
        used.add(`part-${n}`);
        changed = true;
    });
    return changed ? new XMLSerializer().serializeToString(doc) : null;
};

const partLabel = (el, i) => {
    const id = el.id || '';
    if (id && !/^part-\d+$/.test(id)) return id;
    const tag = (el.localName || 'shape').toLowerCase();
    return `${tag === 'g' ? 'Group' : (tag === 'text' ? 'Text' : 'Shape')} ${i + 1}`;
};

const segDist = (px, py, ax, ay, bx, by) => {
    const dx = bx - ax;
    const dy = by - ay;
    const len = (dx * dx) + (dy * dy);
    const t = len ? Math.max(0, Math.min(1, (((px - ax) * dx) + ((py - ay) * dy)) / len)) : 0;
    return Math.hypot(px - (ax + (t * dx)), py - (ay + (t * dy)));
};

/** Whether a bone is the given bone or comes after it (so it can't become its parent). */
const isInside = (rig, bone, id) => {
    let b = bone;
    for (let guard = 0; b && guard < 64; guard++) {
        if (b.id === id) return true;
        const parent = b.parent;
        b = parent && rig.bones.find(x => x.id === parent);
    }
    return false;
};

/** Bones listed as a tree: parents first, children indented under them. */
const boneTree = rig => {
    const out = [];
    const visit = (b, depth) => {
        out.push({bone: b, depth});
        childrenOf(rig, b.id).forEach(c => visit(c, depth + 1));
    };
    rig.bones.filter(b => !b.parent).forEach(b => visit(b, 0));
    return out;
};

const Num = ({label, value, onChange, step = 1, suffix}) => {
    const [text, setText] = useState(null);
    const shown = text === null ? String(Math.round(value * 10) / 10) : text;
    const commit = () => {
        const v = Number(text);
        if (text !== null && Number.isFinite(v)) onChange(v);
        setText(null);
    };
    return (
        <label className={styles.num}>
            <span>{label}</span>
            <input
                value={shown}
                onChange={e => setText(e.target.value)}
                onBlur={commit}
                onKeyDown={e => {
                    if (e.key === 'Enter') e.target.blur();
                    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
                        e.preventDefault();
                        onChange(value + ((e.key === 'ArrowUp' ? 1 : -1) * step * (e.shiftKey ? 10 : 1)));
                    }
                }}
            />
            {suffix ? <span className={styles.suffix}>{suffix}</span> : null}
        </label>
    );
};
Num.propTypes = {label: PropTypes.string, onChange: PropTypes.func, step: PropTypes.number, suffix: PropTypes.string,
    value: PropTypes.number};

// Kept outside the view: adding shape ids reloads the paint editor, which remounts this view
const kept = {target: null, mode: 'bones', picked: null, history: {past: [], future: []}, autoBind: false};

const RigView = ({vm, onClose}) => {
    const target = vm.editingTarget;
    if (target && kept.target !== target.id) {
        Object.assign(kept, {target: target.id, mode: 'bones', picked: null, history: {past: [], future: []},
            autoBind: false});
    }
    const [, setTick] = useState(0);
    const [mode, setMode] = useState(kept.mode);
    const [picked, setPicked] = useState(kept.picked); // bone id
    const [pickedPart, setPickedPart] = useState(null);
    const [hoverPart, setHoverPart] = useState(null);
    const [pose, setPose] = useState({});
    const [ik, setIk] = useState(true);
    const [draft, setDraft] = useState(null); // rig while dragging
    const [poseName, setPoseName] = useState('');
    const [frames, setFrames] = useState({from: '', to: '', count: 6});
    const [view, setView] = useState({k: 1, x: 0, y: 0});
    const [costumeKey, setCostumeKey] = useState(0);
    const viewportRef = useRef(null);
    const artRef = useRef(null);
    const overlayRef = useRef(null);
    const memo = useRef(new Map());
    const history = useRef(kept.history);
    const drag = useRef(null);

    const stored = rigOf(target);
    const rig = draft || stored;
    const index = target ? target.currentCostume : 0;
    const costume = target && target.getCostumes()[index];
    const isVector = costume && costume.dataFormat === 'svg';
    // The drawing and its rotation center are read together, so they always belong to the same version
    const assetKey = costume ? `${costume.assetId}:${costume.rotationCenterX}:${costume.rotationCenterY}` : '';
    const [text, origin] = useMemo(() => [isVector ? costume.asset.decodeText() : '',
        costume ? [costume.rotationCenterX, costume.rotationCenterY] : [0, 0]], [assetKey, costumeKey]);
    const binding = (costume && rig.costumes[costume.name]) || {parts: {}};
    const showPose = mode === 'pose' ? pose : null;
    const world = worldOf(rig, showPose);
    const colorOf = id => COLORS[Math.max(0, rig.bones.findIndex(b => b.id === id)) % COLORS.length];

    // The drawing, with room around it for bones and turned parts
    const box = useMemo(() => {
        const svg = text && cleanSvg(text);
        if (!svg) return null;
        const [x, y, w, h] = viewBoxOf(svg);
        const m = Math.max(120, Math.max(w, h) * 0.6);
        return {svg, art: [x, y, w, h], area: [x - m, y - m, w + (2 * m), h + (2 * m)]};
    }, [text]);

    useEffect(() => subscribe(() => setTick(t => t + 1)), []);
    useEffect(() => {
        const onUpdate = () => setCostumeKey(k => k + 1);
        vm.on('targetsUpdate', onUpdate);
        return () => vm.off('targetsUpdate', onUpdate);
    }, []);

    // Show the costume
    useEffect(() => {
        const host = artRef.current;
        if (!host) return;
        host.textContent = '';
        memo.current = new Map();
        if (!box) return;
        const svg = document.importNode(box.svg, true);
        svg.setAttribute('viewBox', box.area.join(' '));
        svg.setAttribute('width', box.area[2]);
        svg.setAttribute('height', box.area[3]);
        svg.removeAttribute('style');
        host.appendChild(svg);
    }, [box]);

    // Pose the costume (rest pose except in Pose mode)
    const artSvg = () => artRef.current && artRef.current.querySelector('svg');
    useEffect(() => {
        const svg = artSvg();
        if (svg) poseSvg(svg, rig, binding, showPose, origin, memo.current);
    });

    const fit = () => {
        const el = viewportRef.current;
        if (!el || !box) return;
        const [, , w, h] = box.art;
        const pad = 80;
        const k = Math.max(0.05, Math.min((el.clientWidth - pad) / Math.max(1, w), (el.clientHeight - pad) / Math.max(1, h), 4));
        // the art's corner sits at (art - area) inside the drawing
        const ax = (box.art[0] - box.area[0]) * k;
        const ay = (box.art[1] - box.area[1]) * k;
        setView({k, x: ((el.clientWidth - (w * k)) / 2) - ax, y: ((el.clientHeight - (h * k)) / 2) - ay});
    };
    useEffect(fit, [box && box.art.join(',')]);

    /* ---------- Changing the rig, with undo ---------- */

    const commit = next => {
        history.current.past.push(JSON.stringify(stored));
        if (history.current.past.length > 100) history.current.past.shift();
        history.current.future = [];
        setDraft(null);
        setRig(target, normalizeRig(next));
    };
    const undo = redo => {
        const from = redo ? history.current.future : history.current.past;
        const to = redo ? history.current.past : history.current.future;
        if (!from.length) return;
        to.push(JSON.stringify(stored));
        setRig(target, normalizeRig(JSON.parse(from.pop())));
    };
    const editBone = (id, patch, live) => {
        const next = Object.assign({}, rig, {bones: rig.bones.map(b => (b.id === id ? Object.assign({}, b, patch) : b))});
        if (live) setDraft(next);
        else commit(next);
    };
    const removeBone = id => {
        const bone = rig.bones.find(b => b.id === id);
        if (!bone) return;
        // children join the bone's parent, staying where they are
        const rest = worldOf(rig);
        const parentM = bone.parent ? rest[bone.parent].m : null;
        const bones = rig.bones.filter(b => b.id !== id).map(b => {
            if (b.parent !== id) return b;
            const w = rest[b.id];
            const [x, y] = parentM ? apply(inv(parentM), w.x, w.y) : [w.x, w.y];
            const base = parentM ? Math.atan2(parentM[1], parentM[0]) * 180 / Math.PI : 0;
            return Object.assign({}, b, {parent: bone.parent, x, y, angle: wrap(w.angle - base)});
        });
        const costumes = {};
        Object.entries(rig.costumes).forEach(([name, c]) => {
            const parts = {};
            Object.entries(c.parts).forEach(([pid, p]) => {
                if (p.bone !== id) parts[pid] = p;
            });
            costumes[name] = {parts};
        });
        commit(Object.assign({}, rig, {bones, costumes}));
        setPicked(bone.parent);
    };
    const setBinding = parts => {
        if (!costume) return;
        commit(Object.assign({}, rig, {costumes: Object.assign({}, rig.costumes, {[costume.name]: {parts}})}));
    };

    /** Shapes need ids to be bound: add them to the costume once. */
    const ensureIds = () => {
        const next = withPartIds(text);
        if (!next) return true;
        vm.updateSvg(index, next, costume.rotationCenterX, costume.rotationCenterY);
        reloadEditor();
        setCostumeKey(k => k + 1);
        return false;
    };

    /* ---------- Parts of the drawing ---------- */

    const parts = () => {
        const svg = artSvg();
        return svg ? partsOf(svg) : [];
    };
    /** A part's outline, in drawing coordinates. */
    const outlineOf = el => {
        const svg = artSvg();
        try {
            const b = el.getBBox();
            if (!b.width && !b.height) return null; // not laid out (yet)
            const m = svg.getScreenCTM().inverse()
                .multiply(el.getScreenCTM());
            const corner = (x, y) => [(m.a * x) + (m.c * y) + m.e, (m.b * x) + (m.d * y) + m.f];
            return [corner(b.x, b.y), corner(b.x + b.width, b.y), corner(b.x + b.width, b.y + b.height),
                corner(b.x, b.y + b.height)];
        } catch (e) {
            return null;
        }
    };
    const partAt = node => {
        const list = parts();
        for (let n = node; n && n !== viewportRef.current; n = n.parentNode) {
            if (list.includes(n)) return n;
        }
        return null;
    };
    const autoBind = () => {
        if (!ensureIds()) {
            // ids were added: the drawing reloads first, then this runs again
            kept.autoBind = true;
            return;
        }
        const rest = worldOf(rig);
        const next = Object.assign({}, binding.parts);
        parts().forEach(el => {
            if (!el.id || next[el.id]) return;
            const o = outlineOf(el);
            if (!o) return;
            const cx = ((o[0][0] + o[2][0]) / 2) - origin[0];
            const cy = ((o[0][1] + o[2][1]) / 2) - origin[1];
            let best = null;
            let bestD = Infinity;
            rig.bones.forEach(b => {
                const w = rest[b.id];
                const d = segDist(cx, cy, w.x, w.y, w.tipX, w.tipY);
                if (d < bestD) {
                    bestD = d;
                    best = b.id;
                }
            });
            if (best) next[el.id] = {bone: best, bend: false};
        });
        setBinding(next);
    };

    useEffect(() => {
        kept.mode = mode;
        kept.picked = picked;
    }, [mode, picked]);
    useEffect(() => {
        if (!kept.autoBind || !box) return;
        // wait for the reloaded drawing to be laid out
        let tries = 0;
        let frame;
        const run = () => {
            const list = parts();
            if (list.length && list.every(el => el.id) && list.some(el => outlineOf(el))) {
                kept.autoBind = false;
                autoBind();
            } else if (tries++ < 30) {
                frame = requestAnimationFrame(run);
            }
        };
        frame = requestAnimationFrame(run);
        return () => cancelAnimationFrame(frame);
    }, [box]);

    /* ---------- Pointer ---------- */

    const toCostume = e => {
        const svg = overlayRef.current;
        const m = svg.getScreenCTM().inverse();
        return [(m.a * e.clientX) + (m.c * e.clientY) + m.e - origin[0], (m.b * e.clientX) + (m.d * e.clientY) + m.f - origin[1]];
    };
    /** A point in costume coordinates, in the frame of a bone's parent (as bones store x/y/angle). */
    const inParent = (bone, x, y, r = rig, p = null) => {
        if (!bone || !bone.parent) return [x, y];
        return apply(inv(worldOf(r, p)[bone.parent].m), x, y);
    };
    const parentAngle = (bone, r = rig, p = null) => (bone && bone.parent ? worldOf(r, p)[bone.parent].angle : 0);

    const capture = e => {
        try {
            e.currentTarget.setPointerCapture(e.pointerId);
        } catch (err) {
            // not a real pointer (or already gone): dragging still works while over the viewport
        }
    };

    const onPointerDown = e => {
        if (!box || !overlayRef.current) return;
        if (e.button === 1 || e.button === 2) {
            e.preventDefault();
            drag.current = {kind: 'pan', sx: e.clientX, sy: e.clientY, view};
            capture(e);
            return;
        }
        if (e.button !== 0) return;
        const hit = e.target.closest && e.target.closest('[data-bone]');
        const [x, y] = toCostume(e);
        const boneId = hit && hit.getAttribute('data-bone');
        const handle = hit && hit.getAttribute('data-handle');
        capture(e);
        if (boneId && mode === 'bones' && handle === 'tip' && boneId === picked && !e.altKey) {
            // Pull a new bone out of the picked bone's tip
            const w = world[boneId];
            drag.current = {kind: 'new', parent: boneId, sx: w.tipX, sy: w.tipY, moved: false};
            return;
        }
        if (boneId) {
            setPicked(boneId);
            const w = world[boneId];
            drag.current = {kind: handle === 'tip' ? 'tip' : 'body', id: boneId, sx: x, sy: y, ox: w.x - x, oy: w.y - y,
                moved: false, pose};
            return;
        }
        if (mode === 'bind') {
            const part = partAt(e.target);
            if (part) {
                setPickedPart(part.id || null);
                if (!part.id) {
                    ensureIds();
                    return;
                }
                const current = binding.parts[part.id];
                if (picked) {
                    const next = Object.assign({}, binding.parts);
                    if (current && current.bone === picked) delete next[part.id];
                    else next[part.id] = {bone: picked, bend: current ? current.bend : false};
                    setBinding(next);
                } else if (current) {
                    setPicked(current.bone);
                }
                return;
            }
        }
        if (mode === 'bones') {
            // Start a new bone; from the picked bone's tip it joins on there
            const parent = picked && rig.bones.find(b => b.id === picked);
            let sx = x;
            let sy = y;
            if (parent) {
                const w = world[parent.id];
                if (Math.hypot(w.tipX - x, w.tipY - y) < 10 / view.k) {
                    sx = w.tipX;
                    sy = w.tipY;
                }
            }
            drag.current = {kind: 'new', parent: parent ? parent.id : null, sx, sy, moved: false};
            return;
        }
        drag.current = {kind: 'none', moved: false};
    };

    const onPointerMove = e => {
        const d = drag.current;
        if (!d) {
            if (mode === 'bind') {
                const part = partAt(e.target);
                setHoverPart(part ? part.id || part : null);
            }
            return;
        }
        if (d.kind === 'pan') {
            setView(Object.assign({}, d.view, {x: d.view.x + e.clientX - d.sx, y: d.view.y + e.clientY - d.sy}));
            return;
        }
        const [x, y] = toCostume(e);
        if (!d.moved && Math.hypot(x - (d.sx || 0), y - (d.sy || 0)) * view.k < 3) return;
        d.moved = true;
        const snap = a => (e.shiftKey ? Math.round(a / 15) * 15 : a);
        if (d.kind === 'new') {
            const parent = d.parent && rig.bones.find(b => b.id === d.parent);
            // the new bone lives in the frame of the bone it joins
            const pw = parent && worldOf(stored)[parent.id];
            const angle = snap((Math.atan2(y - d.sy, x - d.sx) * 180 / Math.PI) - (pw ? pw.angle : 0));
            const [lx, ly] = pw ? apply(inv(pw.m), d.sx, d.sy) : [d.sx, d.sy];
            const bone = {id: d.id || `b${Date.now().toString(36)}`, name: d.name, parent: d.parent, x: lx, y: ly,
                angle: wrap(angle), length: Math.max(1, Math.hypot(x - d.sx, y - d.sy))};
            if (!d.id) {
                d.id = bone.id;
                const names = new Set(stored.bones.map(b => b.name));
                let n = stored.bones.length + 1;
                while (names.has(`bone ${n}`)) n++;
                d.name = bone.name = `bone ${n}`;
            }
            setDraft(Object.assign({}, stored, {bones: stored.bones.concat(bone)}));
            return;
        }
        if (d.kind === 'none') return;
        const bone = stored.bones.find(b => b.id === d.id);
        if (!bone) return;
        if (mode === 'pose') {
            if (d.kind === 'tip') {
                if (ik) {
                    setPose(reach(stored, d.pose, d.id, x, y, 2));
                } else {
                    const w = worldOf(stored, d.pose)[d.id];
                    const want = Math.atan2(y - w.y, x - w.x) * 180 / Math.PI;
                    const r = ((d.pose[d.id] && d.pose[d.id].r) || 0) + wrap(want - w.angle);
                    setPose(withMove(d.pose, d.id, {r: wrap(snap(r))}));
                }
            } else {
                // move the bone (in its parent's frame)
                const [lx, ly] = inParent(bone, x + d.ox, y + d.oy, stored, d.pose);
                setPose(withMove(d.pose, d.id, {x: lx - bone.x, y: ly - bone.y}));
            }
            return;
        }
        if (d.kind === 'tip') {
            const w = worldOf(stored)[d.id];
            const angle = snap((Math.atan2(y - w.y, x - w.x) * 180 / Math.PI) - parentAngle(bone, stored));
            editBone(d.id, {angle: wrap(angle), length: Math.max(1, Math.hypot(x - w.x, y - w.y) /
                (Math.hypot(w.m[0], w.m[1]) || 1))}, true);
        } else {
            const [lx, ly] = inParent(bone, x + d.ox, y + d.oy, stored);
            editBone(d.id, {x: lx, y: ly}, true);
        }
    };

    const onPointerUp = () => {
        const d = drag.current;
        drag.current = null;
        if (!d) return;
        if (d.kind === 'new') {
            if (d.moved && draft) {
                commit(draft);
                setPicked(d.id);
            } else {
                setPicked(null);
            }
            return;
        }
        if (d.kind === 'none' && !d.moved) {
            setPicked(null);
            setPickedPart(null);
            return;
        }
        if (draft) commit(draft);
    };

    const onWheel = e => {
        e.preventDefault();
        const el = viewportRef.current;
        const r = el.getBoundingClientRect();
        const mx = e.clientX - r.left;
        const my = e.clientY - r.top;
        const k = Math.max(0.05, Math.min(16, view.k * Math.pow(1.0015, -e.deltaY)));
        setView({k, x: mx - ((mx - view.x) * (k / view.k)), y: my - ((my - view.y) * (k / view.k))});
    };
    useEffect(() => {
        const el = viewportRef.current;
        if (!el) return;
        el.addEventListener('wheel', onWheel, {passive: false});
        return () => el.removeEventListener('wheel', onWheel);
    });

    // Keys: undo/redo of the rig, Delete removes the picked bone, Escape lets go. The paint editor doesn't see them.
    useEffect(() => {
        const onKey = e => {
            if (e.target.closest && e.target.closest('input, textarea, select')) return;
            const k = e.key.toLowerCase();
            const mod = e.ctrlKey || e.metaKey;
            let used = true;
            if (mod && k === 'z') undo(e.shiftKey);
            else if (mod && k === 'y') undo(true);
            else if ((k === 'delete' || k === 'backspace') && picked && mode === 'bones') removeBone(picked);
            else if (k === 'escape') {
                setPicked(null);
                setPickedPart(null);
            } else used = false;
            if (used) {
                e.preventDefault();
                e.stopImmediatePropagation();
            }
        };
        window.addEventListener('keydown', onKey, true);
        return () => window.removeEventListener('keydown', onKey, true);
    });

    /* ---------- Costumes from poses ---------- */

    const bakeCostumes = (list, label) => {
        if (!costume) return;
        const base = costume.name;
        const center = [costume.rotationCenterX, costume.rotationCenterY];
        let at = index;
        const next = i => {
            if (i >= list.length) return Promise.resolve();
            return vm.duplicateCostume(at).then(() => {
                at++;
                const svg = posedSvgText(text, rig, binding, list[i], center);
                vm.updateSvg(at, svg, center[0], center[1]);
                vm.renameCostume(at, list.length > 1 ? `${base} ${label} ${i + 1}` : `${base} ${label}`);
                return next(i + 1);
            });
        };
        const keep = index;
        next(0).then(() => {
            target.setCostume(keep);
            vm.emitTargetsUpdate();
        });
    };

    /* ---------- Drawing the overlay ---------- */

    if (!isVector || !box) {
        return (
            <div className={styles.rig}>
                <div className={styles.bar}>
                    <span className={styles.title}>{'Rig'}</span>
                    <span className={styles.grow} />
                    <button
                        className={styles.button}
                        onClick={onClose}
                    >{'Done'}</button>
                </div>
                <div className={styles.empty}>{'Rigs work on vector costumes.'}</div>
            </div>
        );
    }

    const k = view.k;
    const userOf = (x, y) => [x + origin[0], y + origin[1]];
    const bones = rig.bones.map(b => {
        const w = world[b.id];
        const [ax, ay] = userOf(w.x, w.y);
        const [bx, by] = userOf(w.tipX, w.tipY);
        const len = Math.hypot(bx - ax, by - ay) || 1;
        const ux = (bx - ax) / len;
        const uy = (by - ay) / len;
        const wide = Math.min(len * 0.14, 10 / k) + (2 / k);
        const mx = ax + (ux * len * 0.18);
        const my = ay + (uy * len * 0.18);
        const pts = [[ax, ay], [mx - (uy * wide), my + (ux * wide)], [bx, by], [mx + (uy * wide), my - (ux * wide)]];
        const parent = b.parent && world[b.parent];
        const link = parent && Math.hypot(parent.tipX - w.x, parent.tipY - w.y) > 0.5 ?
            [userOf(parent.tipX, parent.tipY), [ax, ay]] : null;
        return {b, pts, ax, ay, bx, by, link, color: colorOf(b.id)};
    });
    const partList = mode === 'bind' ? parts() : [];
    const outlines = mode === 'bind' ? partList.map(el => ({el, o: outlineOf(el)})).filter(p => p.o) : [];
    const pickedBone = rig.bones.find(b => b.id === picked) || null;
    const poseNames = Object.keys(rig.poses);

    return (
        <div className={styles.rig}>
            <div className={styles.bar}>
                <span className={styles.title}>{'Rig'}</span>
                <div className={styles.segment}>
                    {[['bones', 'Bones'], ['bind', 'Bind'], ['pose', 'Pose']].map(([id, label]) => (
                        <button
                            key={id}
                            className={classNames(styles.seg, {[styles.segOn]: mode === id})}
                            onClick={() => setMode(id)}
                        >{label}</button>
                    ))}
                </div>
                {mode === 'pose' ? (
                    <button
                        className={classNames(styles.button, {[styles.on]: ik})}
                        title="Reach: dragging a tip turns the bones before it too"
                        onClick={() => setIk(!ik)}
                    >{'IK'}</button>
                ) : null}
                <span className={styles.grow} />
                <button
                    className={styles.button}
                    title="Undo (Ctrl+Z)"
                    disabled={!history.current.past.length}
                    onClick={() => undo(false)}
                >{'Undo'}</button>
                <button
                    className={styles.button}
                    title="Redo (Ctrl+Shift+Z)"
                    disabled={!history.current.future.length}
                    onClick={() => undo(true)}
                >{'Redo'}</button>
                <button
                    className={styles.button}
                    onClick={fit}
                >{'Fit'}</button>
                <button
                    className={classNames(styles.button, styles.primary)}
                    onClick={onClose}
                >{'Done'}</button>
            </div>
            <div className={styles.body}>
                <div
                    ref={viewportRef}
                    className={classNames(styles.viewport, styles[`mode-${mode}`])}
                    onPointerDown={onPointerDown}
                    onPointerMove={onPointerMove}
                    onPointerUp={onPointerUp}
                    onPointerCancel={onPointerUp}
                    onPointerLeave={() => setHoverPart(null)}
                    onContextMenu={e => e.preventDefault()}
                >
                    <div
                        className={styles.paper}
                        style={{transform: `translate(${view.x}px, ${view.y}px) scale(${k})`,
                            width: box.area[2], height: box.area[3]}}
                    >
                        <div
                            ref={artRef}
                            className={classNames(styles.art, {[styles.faded]: mode === 'bones'})}
                        />
                        <svg
                            ref={overlayRef}
                            className={styles.overlay}
                            viewBox={box.area.join(' ')}
                            width={box.area[2]}
                            height={box.area[3]}
                        >
                            <rect
                                x={box.art[0]}
                                y={box.art[1]}
                                width={box.art[2]}
                                height={box.art[3]}
                                className={styles.artBox}
                                vectorEffect="non-scaling-stroke"
                            />
                            {outlines.map(({el, o}) => {
                                const bound = el.id && binding.parts[el.id];
                                const on = (el.id && el.id === pickedPart) || hoverPart === (el.id || el);
                                return (
                                    <polygon
                                        key={el.id || o.join()}
                                        points={o.map(p => p.join(',')).join(' ')}
                                        className={classNames(styles.part, {[styles.partOn]: on, [styles.partFree]: !bound})}
                                        style={bound ? {stroke: colorOf(bound.bone)} : null}
                                        vectorEffect="non-scaling-stroke"
                                    />
                                );
                            })}
                            <circle
                                cx={origin[0]}
                                cy={origin[1]}
                                r={4 / k}
                                className={styles.center}
                                vectorEffect="non-scaling-stroke"
                            />
                            {bones.map(({b, link}) => (link ? (
                                <line
                                    key={`l${b.id}`}
                                    x1={link[0][0]}
                                    y1={link[0][1]}
                                    x2={link[1][0]}
                                    y2={link[1][1]}
                                    className={styles.link}
                                    vectorEffect="non-scaling-stroke"
                                />
                            ) : null))}
                            {bones.map(({b, pts, ax, ay, bx, by, color}) => (
                                <g
                                    key={b.id}
                                    className={classNames(styles.bone, {[styles.boneOn]: b.id === picked})}
                                >
                                    <polygon
                                        data-bone={b.id}
                                        data-handle="body"
                                        points={pts.map(p => p.join(',')).join(' ')}
                                        style={{fill: color}}
                                        vectorEffect="non-scaling-stroke"
                                    />
                                    <circle
                                        data-bone={b.id}
                                        data-handle="body"
                                        cx={ax}
                                        cy={ay}
                                        r={3.5 / k}
                                        className={styles.joint}
                                        vectorEffect="non-scaling-stroke"
                                    />
                                    <circle
                                        data-bone={b.id}
                                        data-handle="tip"
                                        cx={bx}
                                        cy={by}
                                        r={5 / k}
                                        className={styles.tip}
                                        style={{stroke: color}}
                                        vectorEffect="non-scaling-stroke"
                                    >
                                        <title>
                                            {mode === 'pose' ? 'Drag to turn' : (b.id === picked ?
                                                'Drag to add a bone here · Alt-drag to aim' : 'Drag to aim')}
                                        </title>
                                    </circle>
                                </g>
                            ))}
                        </svg>
                    </div>
                </div>
                <div className={styles.side}>
                    {mode === 'bones' ? (
                        <React.Fragment>
                            <div className={styles.heading}>{'Bones'}</div>
                            <div className={styles.list}>
                                {boneTree(rig).map(({bone, depth}) => (
                                    <button
                                        key={bone.id}
                                        className={classNames(styles.row, {[styles.rowOn]: bone.id === picked})}
                                        style={{paddingLeft: `${0.5 + (depth * 0.75)}rem`}}
                                        onClick={() => setPicked(bone.id)}
                                    >
                                        <span
                                            className={styles.dot}
                                            style={{background: colorOf(bone.id)}}
                                        />
                                        {bone.name}
                                    </button>
                                ))}
                            </div>
                            {pickedBone ? (
                                <div className={styles.props}>
                                    <label className={styles.field}>
                                        <span>{'Name'}</span>
                                        <input
                                            value={pickedBone.name}
                                            onChange={e => editBone(pickedBone.id, {name: e.target.value}, true)}
                                            onBlur={() => draft && commit(draft)}
                                        />
                                    </label>
                                    <label className={styles.field}>
                                        <span>{'Joined to'}</span>
                                        <select
                                            value={pickedBone.parent || ''}
                                            onChange={e => {
                                                const parent = e.target.value || null;
                                                // keep the bone where it is
                                                const w = worldOf(rig)[pickedBone.id];
                                                const pm = parent ? worldOf(rig)[parent] : null;
                                                const [x, y] = pm ? apply(inv(pm.m), w.x, w.y) : [w.x, w.y];
                                                editBone(pickedBone.id, {parent, x, y,
                                                    angle: wrap(w.angle - (pm ? pm.angle : 0))});
                                            }}
                                        >
                                            <option value="">{'Nothing'}</option>
                                            {rig.bones.filter(b => !isInside(rig, b, pickedBone.id))
                                                .map(b => (
                                                    <option
                                                        key={b.id}
                                                        value={b.id}
                                                    >{b.name}</option>
                                                ))}
                                        </select>
                                    </label>
                                    <div className={styles.nums}>
                                        <Num
                                            label="Length"
                                            value={pickedBone.length}
                                            onChange={v => editBone(pickedBone.id, {length: Math.max(1, v)})}
                                        />
                                        <Num
                                            label="Angle"
                                            suffix="°"
                                            value={pickedBone.angle}
                                            onChange={v => editBone(pickedBone.id, {angle: wrap(v)})}
                                        />
                                    </div>
                                    <button
                                        className={styles.button}
                                        onClick={() => removeBone(pickedBone.id)}
                                    >{'Delete bone'}</button>
                                </div>
                            ) : null}
                        </React.Fragment>
                    ) : null}
                    {mode === 'bind' ? (
                        <React.Fragment>
                            <div className={styles.heading}>
                                {'Shapes'}
                                <span className={styles.grow} />
                                <button
                                    className={styles.button}
                                    title="Bind every free shape to the nearest bone"
                                    disabled={!rig.bones.length}
                                    onClick={autoBind}
                                >{'Auto'}</button>
                            </div>
                            <div className={styles.list}>
                                {partList.map((el, i) => {
                                    const bound = el.id && binding.parts[el.id];
                                    return (
                                        <div
                                            key={el.id || i}
                                            className={classNames(styles.partRow, {[styles.rowOn]: el.id && el.id === pickedPart})}
                                            onMouseEnter={() => setHoverPart(el.id || el)}
                                            onMouseLeave={() => setHoverPart(null)}
                                        >
                                            <span className={styles.partName}>{partLabel(el, i)}</span>
                                            <select
                                                value={bound ? bound.bone : ''}
                                                onChange={e => {
                                                    if (!el.id) {
                                                        ensureIds();
                                                        return;
                                                    }
                                                    const next = Object.assign({}, binding.parts);
                                                    if (e.target.value) {
                                                        next[el.id] = {bone: e.target.value, bend: bound ? bound.bend : false};
                                                    } else {
                                                        delete next[el.id];
                                                    }
                                                    setBinding(next);
                                                }}
                                            >
                                                <option value="">{'—'}</option>
                                                {rig.bones.map(b => (
                                                    <option
                                                        key={b.id}
                                                        value={b.id}
                                                    >{b.name}</option>
                                                ))}
                                            </select>
                                            <button
                                                className={classNames(styles.mini, {[styles.on]: bound && bound.bend})}
                                                title="Bend: the shape bends smoothly across the joint instead of moving stiffly"
                                                disabled={!bound}
                                                onClick={() => setBinding(Object.assign({}, binding.parts,
                                                    {[el.id]: Object.assign({}, bound, {bend: !bound.bend})}))}
                                            >{'Bend'}</button>
                                        </div>
                                    );
                                })}
                            </div>
                        </React.Fragment>
                    ) : null}
                    {mode === 'pose' ? (
                        <React.Fragment>
                            {pickedBone ? (
                                <div className={styles.props}>
                                    <div className={styles.heading}>{pickedBone.name}</div>
                                    <label className={styles.slider}>
                                        <span>{'Turn'}</span>
                                        <input
                                            type="range"
                                            min={-180}
                                            max={180}
                                            value={Math.round((pose[pickedBone.id] && pose[pickedBone.id].r) || 0)}
                                            onChange={e => setPose(withMove(pose, pickedBone.id, {r: Number(e.target.value)}))}
                                        />
                                        <span className={styles.value}>
                                            {`${Math.round((pose[pickedBone.id] && pose[pickedBone.id].r) || 0)}°`}
                                        </span>
                                    </label>
                                    <label className={styles.slider}>
                                        <span>{'Size'}</span>
                                        <input
                                            type="range"
                                            min={10}
                                            max={300}
                                            value={Math.round(((pose[pickedBone.id] && pose[pickedBone.id].s) || 1) * 100)}
                                            onChange={e => setPose(withMove(pose, pickedBone.id,
                                                {s: Number(e.target.value) / 100}))}
                                        />
                                        <span className={styles.value}>
                                            {`${Math.round(((pose[pickedBone.id] && pose[pickedBone.id].s) || 1) * 100)}%`}
                                        </span>
                                    </label>
                                </div>
                            ) : null}
                            <div className={styles.heading}>
                                {'Poses'}
                                <span className={styles.grow} />
                                <button
                                    className={styles.button}
                                    disabled={isRestPose(pose)}
                                    onClick={() => setPose({})}
                                >{'Reset'}</button>
                            </div>
                            <div className={styles.saveRow}>
                                <input
                                    className={styles.text}
                                    placeholder="Pose name"
                                    value={poseName}
                                    onChange={e => setPoseName(e.target.value)}
                                    onKeyDown={e => e.key === 'Enter' && e.target.nextSibling.click()}
                                />
                                <button
                                    className={styles.button}
                                    disabled={!poseName.trim()}
                                    onClick={() => {
                                        commit(Object.assign({}, rig, {poses: Object.assign({}, rig.poses,
                                            {[poseName.trim()]: pose})}));
                                        setPoseName('');
                                    }}
                                >{'Save'}</button>
                            </div>
                            <div className={styles.list}>
                                {poseNames.map(name => (
                                    <div
                                        key={name}
                                        className={styles.poseRow}
                                    >
                                        <button
                                            className={styles.row}
                                            onClick={() => setPose(rig.poses[name])}
                                        >{name}</button>
                                        <button
                                            className={styles.mini}
                                            title="Save the current pose over this one"
                                            onClick={() => commit(Object.assign({}, rig, {poses: Object.assign({}, rig.poses,
                                                {[name]: pose})}))}
                                        >{'Update'}</button>
                                        <button
                                            className={styles.mini}
                                            title="Delete pose"
                                            onClick={() => {
                                                const poses = Object.assign({}, rig.poses);
                                                delete poses[name];
                                                commit(Object.assign({}, rig, {poses}));
                                            }}
                                        >{'×'}</button>
                                    </div>
                                ))}
                            </div>
                            <div className={styles.heading}>{'Costumes'}</div>
                            <div className={styles.props}>
                                <button
                                    className={styles.button}
                                    disabled={isRestPose(pose)}
                                    onClick={() => bakeCostumes([pose], 'posed')}
                                >{'Make costume from this pose'}</button>
                                <div className={styles.framesRow}>
                                    <select
                                        value={frames.from}
                                        onChange={e => setFrames(Object.assign({}, frames, {from: e.target.value}))}
                                    >
                                        <option value="">{'Rest'}</option>
                                        {poseNames.map(n => <option key={n}>{n}</option>)}
                                    </select>
                                    <span>{'to'}</span>
                                    <select
                                        value={frames.to}
                                        onChange={e => setFrames(Object.assign({}, frames, {to: e.target.value}))}
                                    >
                                        <option value="">{'Rest'}</option>
                                        {poseNames.map(n => <option key={n}>{n}</option>)}
                                    </select>
                                    <Num
                                        label=""
                                        value={frames.count}
                                        onChange={v => setFrames(Object.assign({}, frames,
                                            {count: Math.max(2, Math.min(60, Math.round(v)))}))}
                                    />
                                </div>
                                <button
                                    className={styles.button}
                                    disabled={frames.from === frames.to}
                                    onClick={() => {
                                        const a = rig.poses[frames.from] || {};
                                        const b = rig.poses[frames.to] || {};
                                        const list = [];
                                        for (let i = 0; i < frames.count; i++) list.push(lerpPose(a, b, i / (frames.count - 1)));
                                        bakeCostumes(list, `${frames.from || 'rest'}-${frames.to || 'rest'}`);
                                    }}
                                >{`Make ${frames.count} frames`}</button>
                            </div>
                        </React.Fragment>
                    ) : null}
                </div>
            </div>
        </div>
    );
};

RigView.propTypes = {
    onClose: PropTypes.func,
    vm: PropTypes.object.isRequired // eslint-disable-line react/forbid-prop-types
};

export default RigView;
