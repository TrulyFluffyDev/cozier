/**
 * Model workspace for a 3D object. Build it from parts (shapes and imported models), then press Tab on a
 * part to edit its points, edges and faces: extrude, inset, bevel, loop cut, bridge, merge, fill...
 * Modifiers (modifier-list.jsx) are live effects on top. Imports and exports .glb/.gltf/.obj.
 * Why it works the way it does: docs/blender-notes.md.
 */
import classNames from 'classnames';
import PropTypes from 'prop-types';
import React, {useEffect, useRef, useState} from 'react';
import {unstable_batchedUpdates as batch} from 'react-dom';

import Icon from './icons.jsx';
import Menu from './menu.jsx';
import ModelEditor from './model-editor';
import ModifierList from './modifier-list.jsx';
import {NumberField, Row, Section, Select, Slider, Toggle} from './fields.jsx';
import {copyPart, exportGlb, hasModel, importModelFile, makePart, modelFromObject, toPoly} from './model';
import {helpersOf, meshWith} from './modifiers';
import {bevelEdges} from './bevel';
import * as poly from './poly';
import {apply, normalize, rotation, sub} from './math';
import {MATERIALS, SHAPES, print, touch} from './state';
import downloadBlob from '../../lib/download-blob';
import styles from './engine.css';

const SHAPE_NAMES = {box: 'Cube',
    sphere: 'Sphere',
    cylinder: 'Cylinder',
    cone: 'Cone',
    capsule: 'Capsule',
    plane: 'Plane',
    torus: 'Ring',
    wedge: 'Ramp'};
const MATERIAL_NAMES = {soft: 'Soft', toon: 'Toon', shiny: 'Shiny', metal: 'Metal', glow: 'Glow', glass: 'Glass'};

const TOOLS = [
    ['select', 'select', 'Select (Q)', 'q'],
    ['move', 'move', 'Move (G)', 'g'],
    ['rotate', 'rotate', 'Rotate (R)', 'r'],
    ['scale', 'scale', 'Scale (S)', 's']
];
const MODES = [['vertex', 'Points', '1'], ['edge', 'Edges', '2'], ['face', 'Faces', '3']];
const COUNT_NAMES = {vertex: 'point', edge: 'edge', face: 'face'};

const PICTURE_NAMES = {front: 'Front picture', side: 'Side picture'};
const VIEW_KEYS = {Numpad1: 'front', Numpad3: 'side', Numpad7: 'top', Numpad5: null};

/** A picture small enough to keep in the project. */
const readPicture = async file => {
    const image = await createImageBitmap(file);
    const k = Math.min(1, 1024 / Math.max(image.width, image.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.width * k));
    canvas.height = Math.max(1, Math.round(image.height * k));
    canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
    return {src: canvas.toDataURL('image/webp', 0.85), ratio: canvas.width / canvas.height};
};

const HISTORY = 60;
const round = v => Math.round(v * 100) / 100;

const ModelView = ({target}) => {
    const hostRef = useRef(null);
    const editorRef = useRef(null);
    const fileRef = useRef(null);
    const pictureRef = useRef(null);
    const pictureViewRef = useRef('front');
    const undoRef = useRef([]);
    const redoRef = useRef([]);
    const overRef = useRef(false);
    const derivedRef = useRef(null);
    const api = useRef({});
    const [selected, setSelected] = useState(null);
    const [edit, setEditState] = useState(null); // {id, mode, picked} while editing a mesh
    const [tool, setTool] = useState('move');
    const [snap, setSnap] = useState(false);
    const [xray, setXray] = useState(false);
    const [soft, setSoft] = useState(false);
    const [, setRev] = useState(0);
    const [note, setNote] = useState('');
    const o = target.cozier3d;
    // A plain shape shows as a one-part model (kept stable so it can be picked) until you change it
    const plainKey = [target.id, o.shape, o.color, o.material].join('|');
    if (!hasModel(o) && (!derivedRef.current || derivedRef.current.key !== plainKey)) {
        derivedRef.current = {key: plainKey, model: modelFromObject(o)};
    }
    const model = hasModel(o) ? o.model : derivedRef.current.model;
    const part = model.parts.find(p => p.id === selected) || null;
    const mesh = edit && part && part.kind === 'poly' ? part.mesh : null;

    const redraw = () => {
        setRev(r => r + 1);
        touch();
    };
    const now = () => ({model: hasModel(o) ? JSON.stringify(o.model) : null, at: [o.x, o.y, o.z]});

    /** Change what is being edited (and tell the viewport). */
    const setEdit = next => {
        setEditState(next);
        if (editorRef.current) editorRef.current.setEdit(next);
    };

    /** Save a new model on the object: re-center it, bump the revision, redraw everywhere. */
    const commit = (next, {remember = true} = {}) => {
        if (remember) {
            undoRef.current.push(now());
            redoRef.current = [];
            if (undoRef.current.length > HISTORY) undoRef.current.shift();
        }
        const before = hasModel(o) ? o.model.center || [0, 0, 0] : [0, 0, 0];
        const draft = Object.assign({}, next, {rev: (model.rev || 0) + 1});
        o.model = draft;
        const editor = editorRef.current;
        if (editor) {
            editor.setModel(draft, selected);
            const b = editor.bounds();
            draft.size = b.size;
            draft.center = b.center;
            // An object's position is the middle of its model: move it along, so the rest stays where it was
            const shift = sub(b.center, before);
            const d = apply(rotation(o.yaw, o.pitch, o.roll),
                [shift[0] * o.sx / 100, shift[1] * o.sy / 100, shift[2] * o.sz / 100]);
            o.x = round(o.x + d[0]);
            o.y = round(o.y + d[1]);
            o.z = round(o.z + d[2]);
        }
        redraw();
    };

    const updatePart = (id, patch, opts) => {
        commit(Object.assign({}, model, {parts: model.parts.map(p => (p.id === id ? Object.assign({}, p, patch) : p))}),
            opts);
    };

    /** Save an edited mesh and what is picked on it. */
    const commitMesh = (next, picked, mode) => {
        const e = Object.assign({}, api.current.edit, {picked: picked || new Set()}, mode ? {mode} : null);
        if (editorRef.current) editorRef.current.edit = e;
        // In one go: the new selection only makes sense on the new mesh
        batch(() => {
            setEditState(e);
            api.current.updatePart(e.id, {mesh: next});
        });
    };

    api.current = {updatePart, commitMesh, model, edit, setEdit};

    // Viewport
    useEffect(() => {
        const editor = new ModelEditor(hostRef.current, {
            onSelect: id => setSelected(id),
            onChange: (id, patch, final) => {
                // While dragging: only the picture moves; on release: save it
                if (final && api.current.model.parts.some(p => p.id === id)) api.current.updatePart(id, patch);
            },
            onPick: (key, adding) => {
                const e = api.current.edit;
                if (!e) return;
                const picked = adding ? new Set(e.picked) : new Set();
                if (key !== null) {
                    if (adding && picked.has(key)) picked.delete(key);
                    else picked.add(key);
                }
                api.current.setEdit(Object.assign({}, e, {picked}));
            },
            onLoop: (key, adding) => {
                const {edit: e, model: m} = api.current;
                const p = e && m.parts.find(x => x.id === e.id);
                if (!p) return;
                let found;
                if (e.mode === 'face') found = poly.strip(p.mesh, key).faces;
                else found = poly.loopOf(p.mesh, key);
                if (e.mode === 'vertex') found = poly.pointsOf(p.mesh, 'edge', found);
                api.current.setEdit(Object.assign({}, e, {picked: new Set(adding ? [...e.picked, ...found] : found)}));
            },
            onBox: (found, adding) => {
                const e = api.current.edit;
                if (!e) return;
                api.current.setEdit(Object.assign({}, e, {picked: new Set(adding ? [...e.picked, ...found] : found)}));
            },
            onMesh: next => api.current.commitMesh(next, api.current.edit.picked)
        });
        editorRef.current = editor;
        editor.setModel(model, selected);
        editor.setTool(tool);
        editor.frame();
        if (model.parts.length === 1) setSelected(model.parts[0].id);
        return () => {
            editor.dispose();
            editorRef.current = null;
        };
    }, [target.id]);

    useEffect(() => {
        if (editorRef.current) editorRef.current.select(selected);
        if (edit && edit.id !== selected) setEdit(null);
    }, [selected]);

    useEffect(() => {
        if (editorRef.current) editorRef.current.setTool(tool);
    }, [tool]);

    useEffect(() => {
        if (editorRef.current) editorRef.current.setSnap(snap);
    }, [snap]);

    useEffect(() => {
        if (editorRef.current) editorRef.current.setXray(xray);
    }, [xray]);

    useEffect(() => {
        if (editorRef.current) editorRef.current.soft = soft;
    }, [soft]);

    useEffect(() => {
        if (editorRef.current) editorRef.current.setPictures(o.refs);
    }, [target.id, o.refs]);

    useEffect(() => {
        if (!note) return;
        const id = setTimeout(() => setNote(''), 4000);
        return () => clearTimeout(id);
    }, [note]);

    /* ---------- Parts ---------- */

    const addShape = shape => {
        const p = makePart(shape, {x: 0, y: 0, z: 0, color: part && part.color ? part.color : o.color});
        if (part) p.y = part.y + (part.sy / 2) + 50;
        setEdit(null);
        commit(Object.assign({}, model, {parts: model.parts.concat(p)}));
        setSelected(p.id);
    };

    const addCopy = patch => {
        if (!part) return;
        const p = copyPart(part, patch);
        commit(Object.assign({}, model, {parts: model.parts.concat(p)}));
        setSelected(p.id);
    };
    const duplicate = () => addCopy({name: `${part.name} copy`, x: part.x + 25});
    const mirror = () => {
        const patch = {name: `${part.name} mirror`, x: -part.x, yaw: -part.yaw, roll: -part.roll};
        if (part.kind === 'poly') {
            const mesh3d = meshWith(part, model);
            const v = mesh3d.v.map((n, i) => (i % 3 === 0 ? -n : n));
            patch.mesh = poly.flip(poly.withColors({v, f: mesh3d.f}, mesh3d));
            patch.mods = [];
        }
        addCopy(patch);
    };

    const remove = () => {
        if (!part) return;
        commit(Object.assign({}, model, {parts: model.parts.filter(p => p.id !== part.id)}));
        setSelected(null);
    };

    const restore = entry => batch(() => {
        const rev = (model.rev || 0) + 1;
        [o.x, o.y, o.z] = entry.at;
        if (entry.model) o.model = Object.assign(JSON.parse(entry.model), {rev});
        else delete o.model;
        const shown = hasModel(o) ? o.model : modelFromObject(o);
        if (!hasModel(o)) derivedRef.current = {key: plainKey, model: shown};
        if (edit) {
            const p = shown.parts.find(x => x.id === edit.id);
            const next = p && p.kind === 'poly' ? Object.assign({}, edit, {picked: new Set()}) : null;
            setEditState(next);
            if (editorRef.current) editorRef.current.edit = next;
        }
        if (editorRef.current) editorRef.current.setModel(shown, selected);
        redraw();
    });
    const undo = () => {
        const prev = undoRef.current.pop();
        if (!prev) return;
        redoRef.current.push(now());
        restore(prev);
    };
    const redo = () => {
        const next = redoRef.current.pop();
        if (!next) return;
        undoRef.current.push(now());
        restore(next);
    };

    const backToShape = () => {
        undoRef.current.push(now());
        delete o.model;
        derivedRef.current = null;
        setEdit(null);
        setSelected(null);
        if (editorRef.current) editorRef.current.setModel(modelFromObject(o), null);
        redraw();
    };

    /* ---------- Editing points, edges and faces ---------- */

    const toggleEdit = () => {
        if (edit) {
            setEdit(null);
            return;
        }
        const p = part || (model.parts.length === 1 ? model.parts[0] : null);
        if (!p) {
            setNote('Pick a part first.');
            return;
        }
        try {
            const next = {id: p.id, mode: 'face', picked: new Set()};
            if (p.kind !== 'poly') {
                const made = toPoly(p);
                commit(Object.assign({}, model, {parts: model.parts.map(x => (x.id === p.id ? made : x))}));
            }
            setSelected(p.id);
            setEdit(next);
        } catch (e) {
            setNote(e.message);
        }
    };

    const setMode = mode => {
        if (!edit || !mesh) return;
        setEdit(Object.assign({}, edit, {
            mode,
            picked: poly.convertSelection(mesh, poly.pointsOf(mesh, edit.mode, edit.picked), mode)
        }));
    };

    const pickAll = () => {
        const all = {vertex: () => new Set(Array.from({length: poly.count(mesh)}, (_, i) => i)),
            edge: () => new Set(poly.edgesOf(mesh)),
            face: () => new Set(mesh.f.map((f, k) => k))}[edit.mode]();
        setEdit(Object.assign({}, edit, {picked: edit.picked.size === all.size ? new Set() : all}));
    };

    /** Put the view back after a cancelled tool. */
    const back = before => {
        setEditState(before);
        editorRef.current.edit = before;
        editorRef.current.setModel(model, selected);
    };

    /** A tool with an amount: follows the mouse when started by key, or takes one standard step. */
    const withAmount = (live, step, action) => {
        if (!live) {
            const r = action.apply(step, action.max ? 2 : 1);
            commitMesh(r.mesh, r.picked);
            return;
        }
        const before = edit;
        editorRef.current.startLive(Object.assign({
            done: result => (result ? commitMesh(result.mesh, result.picked) : back(before))
        }, action));
    };

    const extrude = live => {
        if (!edit.picked.size || edit.mode === 'vertex') {
            setNote('Pick faces or edges to extrude.');
            return;
        }
        if (edit.mode === 'face') {
            withAmount(live, 25, {name: 'Extrude',
                along: poly.extrudeFaces(mesh, edit.picked, 0).normal,
                apply: d => {
                    const r = poly.extrudeFaces(mesh, edit.picked, d);
                    return {mesh: r.mesh, picked: r.faces};
                }});
            return;
        }
        // Edges go outward: away from the middle of the faces they belong to
        const out = normalize(poly.average(Array.from(edit.picked).map(k => {
            const [a, b] = poly.edgeOf(k);
            const mid = poly.average([poly.point(mesh, a), poly.point(mesh, b)]);
            const faces = mesh.f.filter(f => f.includes(a) && f.includes(b));
            return faces.length ? sub(mid, poly.average(faces.map(f => poly.centerOf(mesh, f)))) : [0, 1, 0];
        })));
        withAmount(live, 25, {name: 'Extrude',
            along: out,
            apply: d => {
                const r = poly.extrudeEdges(mesh, edit.picked, out.map(v => v * d));
                return {mesh: r.mesh, picked: r.edges};
            }});
    };

    const inset = live => {
        if (edit.mode !== 'face' || !edit.picked.size) {
            setNote('Pick faces to inset.');
            return;
        }
        withAmount(live, 0.25, {name: 'Inset',
            part: 100,
            apply: d => {
                const r = poly.insetFaces(mesh, edit.picked, d);
                return {mesh: r.mesh, picked: r.faces};
            }});
    };

    const bevel = live => {
        const edges = edit.mode === 'edge' ? edit.picked :
            poly.convertSelection(mesh, poly.pointsOf(mesh, edit.mode, edit.picked), 'edge');
        if (!edges.size) {
            setNote('Pick edges to bevel.');
            return;
        }
        if (edit.mode !== 'edge') setEdit(Object.assign({}, edit, {mode: 'edge', picked: edges}));
        const bevelBy = (d, steps) => {
            const r = bevelEdges(mesh, edges, d, steps);
            return {mesh: r.mesh, picked: r.edges};
        };
        if (live) {
            withAmount(true, 0, {name: 'Bevel', max: 6, hint: 'rounder', apply: bevelBy});
            return;
        }
        const r = bevelBy(8, 1);
        commitMesh(r.mesh, r.picked, 'edge');
    };

    const loopCut = () => {
        const before = edit;
        editorRef.current.startPointing({name: 'Loop cut',
            max: 20,
            hint: 'more cuts',
            apply: (key, at, cuts) => {
                const r = poly.loopCut(mesh, key, at, cuts);
                return r && r.edges.size ? {mesh: r.mesh, picked: r.edges} : null;
            },
            done: result => (result ? commitMesh(result.mesh, result.picked, 'edge') : back(before))});
    };

    const bridge = () => {
        const r = poly.bridge(mesh, edit.mode, edit.picked);
        if (r) commitMesh(r.mesh, r.faces, 'face');
        else setNote('Pick two faces (or the rims of two holes) to connect.');
    };

    const subdivide = () => {
        const r = poly.subdivide(mesh, edit.mode === 'face' ? edit.picked :
            poly.convertSelection(mesh, poly.pointsOf(mesh, edit.mode, edit.picked), 'face'));
        if (r.mesh.f.length > 8000) setNote('That would be too much detail.');
        else commitMesh(r.mesh, r.faces, 'face');
    };

    const merge = () => {
        const r = poly.mergePoints(mesh, poly.pointsOf(mesh, edit.mode, edit.picked));
        if (r) commitMesh(r.mesh, r.points, 'vertex');
        else setNote('Pick at least two points to merge.');
    };

    const fill = () => {
        const r = poly.fill(mesh, poly.pointsOf(mesh, edit.mode, edit.picked));
        if (r) commitMesh(r.mesh, r.faces, 'face');
        else setNote('Pick three or more points around a hole.');
    };

    const smoothPoints = () => commitMesh(poly.smooth(mesh, poly.pointsOf(mesh, edit.mode, edit.picked)), edit.picked);
    const flip = () => commitMesh(poly.flip(mesh, edit.mode === 'face' ? edit.picked : null), edit.picked);
    const weld = () => {
        const next = poly.weld(mesh, 0.5);
        setNote(`Joined ${poly.count(mesh) - poly.count(next)} points.`);
        commitMesh(next, new Set());
    };
    const removePicked = () => {
        if (!edit.picked.size) return;
        const next = poly.remove(mesh, edit.mode, edit.picked);
        if (next.f.length) commitMesh(next, new Set());
        else setNote('A part needs at least one face. Delete the part instead.');
    };

    const pickedColor = mesh && edit.mode === 'face' && Array.from(edit.picked).map(k => poly.colorOf(mesh, k))
        .find(Boolean);
    const points = mesh ? poly.pointsOf(mesh, edit.mode, edit.picked) : new Set();
    const middle = points.size ? poly.average(Array.from(points).map(i => poly.point(mesh, i))) : null;
    const moveMiddle = (axis, v) => {
        const d = [0, 0, 0];
        d[axis] = v - middle[axis];
        commitMesh(poly.transform(mesh, points, p => [p[0] + d[0], p[1] + d[1], p[2] + d[2]]), edit.picked);
    };

    const paint = color => commitMesh(poly.paint(mesh, edit.picked, color), edit.picked);

    /** The modifier list changed the part (a new mesh means the old selection is gone). */
    const changePart = patch => {
        if (edit && patch.mesh) setEdit(Object.assign({}, edit, {picked: new Set()}));
        updatePart(part.id, patch);
    };

    /* ---------- Files ---------- */

    const setPicture = (view, patch) => {
        const refs = Object.assign({}, o.refs);
        if (patch) refs[view] = Object.assign({}, refs[view], patch);
        else delete refs[view];
        if (Object.keys(refs).length) o.refs = refs;
        else delete o.refs;
        redraw();
    };
    const addPicture = async file => {
        if (!file) return;
        const view = pictureViewRef.current;
        try {
            const picture = await readPicture(file);
            const b = editorRef.current.bounds();
            setPicture(view, Object.assign({x: 0, y: b.center[1], size: Math.max(100, b.size[1]), opacity: 0.6}, picture));
            editorRef.current.viewFrom(view);
        } catch (e) {
            setNote('That picture can\'t be read.');
        }
    };
    const askPicture = view => {
        pictureViewRef.current = view;
        pictureRef.current.click();
    };

    const importFile = async file => {
        if (!file) return;
        setNote(`Importing ${file.name}…`);
        try {
            const p = await importModelFile(file);
            setEdit(null);
            commit(Object.assign({}, model, {parts: model.parts.concat(p)}));
            setSelected(p.id);
            setTimeout(() => editorRef.current && editorRef.current.frame(), 50);
            print(`Imported ${file.name}`);
            setNote('');
        } catch (e) {
            setNote(`Couldn't import ${file.name}: ${e.message || e}`);
        }
    };

    const exportFile = async () => {
        try {
            downloadBlob(`${target.sprite.name}.glb`, await exportGlb(editorRef.current.exportable()));
        } catch (e) {
            setNote(`Couldn't export: ${e.message || e}`);
        }
    };

    /* ---------- Keyboard (while the mouse is over the workspace) ---------- */

    const frame = () => editorRef.current && editorRef.current.frame();
    const onKey = e => {
        const tag = e.target && e.target.tagName;
        if (!overRef.current || tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
        const key = e.key.toLowerCase();
        const editor = editorRef.current;
        let action = null;
        if (editor && editor.live) {
            action = () => editor.liveKey(key);
        } else if (e.code in VIEW_KEYS) {
            action = () => editor.viewFrom(VIEW_KEYS[e.code]);
        } else if (e.ctrlKey || e.metaKey) {
            action = {z: e.shiftKey ? redo : undo, y: redo, d: edit ? null : duplicate, b: edit && mesh ? () => bevel(true) : null}[key];
        } else {
            const anyMode = {'tab': toggleEdit, '.': frame, 'z': () => setXray(!xray)};
            const t = TOOLS.find(x => x[3] === key);
            if (t) {
                // With something picked, it follows the mouse right away
                anyMode[key] = () => {
                    setTool(t[0]);
                    if (t[0] !== 'select') editor.startGrab(t[0]);
                };
            }
            const m = MODES.find(x => x[2] === key);
            action = anyMode[key] || (edit && mesh ? {
                e: () => extrude(true),
                i: () => inset(true),
                k: loopCut,
                m: merge,
                f: fill,
                a: pickAll,
                b: () => editor.startBox(),
                n: flip,
                o: () => setSoft(!soft),
                x: removePicked,
                delete: removePicked,
                escape: toggleEdit
            }[key] || (m && (() => setMode(m[0]))) : {f: frame, x: remove, delete: remove}[key]);
        }
        if (!action) return;
        e.preventDefault();
        e.stopPropagation();
        action();
    };
    const keyRef = useRef(onKey);
    keyRef.current = onKey;
    useEffect(() => {
        const listen = e => keyRef.current(e);
        window.addEventListener('keydown', listen, true);
        return () => window.removeEventListener('keydown', listen, true);
    }, []);

    const helpers = helpersOf(model);
    const set = patch => {
        if (part) updatePart(part.id, patch);
    };
    const textTool = (label, title, onClick, disabled) => (
        <button
            className={styles.textTool}
            disabled={disabled}
            title={title}
            onClick={onClick}
        >{label}</button>
    );

    return (
        <div
            className={styles.model}
            onPointerEnter={() => {
                overRef.current = true;
            }}
            onPointerMove={() => { // opened under the mouse: there's no "enter" then
                overRef.current = true;
            }}
            onPointerLeave={() => {
                overRef.current = false;
            }}
        >
            <div className={styles.modelBar}>
                <button
                    className={classNames(styles.textTool, styles.editToggle, {[styles.toolOn]: edit})}
                    title="Edit points, edges and faces (Tab)"
                    onClick={toggleEdit}
                >{'Edit mesh'}</button>
                <span className={styles.sep} />
                {TOOLS.map(([id, icon, title]) => (
                    <button
                        key={id}
                        className={classNames(styles.tool, {[styles.toolOn]: tool === id})}
                        title={title}
                        onClick={() => setTool(id)}
                    ><Icon name={icon} /></button>
                ))}
                <button
                    className={classNames(styles.tool, {[styles.toolOn]: snap})}
                    title="Snap (5 units, 15°)"
                    onClick={() => setSnap(!snap)}
                ><Icon name="magnet" /></button>
                {mesh ? (
                    <button
                        className={classNames(styles.textTool, {[styles.toolOn]: soft})}
                        title="Nearby points come along (O). The wheel changes how far it reaches."
                        onClick={() => setSoft(!soft)}
                    >{'Soft'}</button>
                ) : null}
                <span className={styles.sep} />
                {mesh ? (
                    <React.Fragment>
                        {MODES.map(([id, label, key]) => (
                            <button
                                key={id}
                                className={classNames(styles.textTool, {[styles.toolOn]: edit.mode === id})}
                                title={`${label} (${key})`}
                                onClick={() => setMode(id)}
                            >{label}</button>
                        ))}
                        <span className={styles.sep} />
                        {textTool('Extrude', 'Pull out (E, then move the mouse and click)', () => extrude(false))}
                        {textTool('Inset', 'Shrink inside the face (I)', () => inset(false))}
                        {textTool('Bevel', 'Soften edges (Ctrl+B)', () => bevel(false))}
                        {textTool('Loop cut', 'Cut a ring around the mesh: point at an edge (K)', loopCut)}
                        <Menu
                            className={styles.textTool}
                            label="More"
                            title="More mesh tools"
                            items={[
                                {label: 'Subdivide', onClick: subdivide},
                                {label: 'Bridge', hint: 'Connect two faces or holes', onClick: bridge},
                                {label: 'Merge points', key: 'M', onClick: merge},
                                {label: 'Fill a face', key: 'F', onClick: fill},
                                {label: 'Smooth', onClick: smoothPoints},
                                {label: 'Flip faces', key: 'N', onClick: flip},
                                {label: 'Join doubles', onClick: weld},
                                '-',
                                {label: 'Select all', key: 'A', onClick: pickAll},
                                {title: 'Alt+click picks a ring'},
                                {label: 'Box select', key: 'B', onClick: () => editorRef.current.startBox()},
                                {label: 'See through', key: 'Z', on: xray, onClick: () => setXray(!xray)},
                                '-',
                                {label: 'Delete', key: 'X', onClick: removePicked}
                            ]}
                        />
                    </React.Fragment>
                ) : (
                    <React.Fragment>
                        <Menu
                            className={styles.textTool}
                            icon="plus"
                            label="Add"
                            title="Add a part"
                            items={SHAPES.map(s => ({label: SHAPE_NAMES[s], icon: s, onClick: () => addShape(s)}))}
                        />
                        {textTool('Duplicate', 'Duplicate (Ctrl+D)', duplicate, !part)}
                        {textTool('Mirror copy', 'Mirror a copy across X', mirror, !part)}
                        {textTool('Delete', 'Delete (X)', remove, !part)}
                    </React.Fragment>
                )}
                <span className={styles.grow} />
                {note ? <span className={styles.busy}>{note}</span> : null}
                {textTool('Undo', 'Undo (Ctrl+Z)', undo, !undoRef.current.length)}
                <Menu
                    icon="more"
                    title="File and view"
                    items={[
                        {label: 'Import .glb, .gltf, .obj', onClick: () => fileRef.current.click()},
                        {label: 'Export .glb', onClick: exportFile},
                        '-',
                        {label: 'Redo', key: 'Ctrl+Y', onClick: redo, disabled: !redoRef.current.length},
                        {label: 'Frame', key: '.', onClick: frame},
                        '-',
                        {label: 'Front view', key: 'Num 1', onClick: () => editorRef.current.viewFrom('front')},
                        {label: 'Side view', key: 'Num 3', onClick: () => editorRef.current.viewFrom('side')},
                        {label: 'Top view', key: 'Num 7', onClick: () => editorRef.current.viewFrom('top')},
                        {label: 'Perspective', key: 'Num 5', onClick: () => editorRef.current.viewFrom(null)},
                        '-',
                        {label: 'Front picture…',
                            hint: 'A drawing to model from. Only you see it.',
                            onClick: () => askPicture('front')},
                        {label: 'Side picture…',
                            hint: 'A drawing to model from. Only you see it.',
                            onClick: () => askPicture('side')},
                        hasModel(o) ? '-' : null,
                        hasModel(o) ? {label: 'Back to a simple shape', onClick: backToShape} : null
                    ]}
                />
                <input
                    ref={fileRef}
                    type="file"
                    accept=".glb,.gltf,.obj"
                    hidden
                    onChange={e => {
                        importFile(e.target.files[0]);
                        e.target.value = '';
                    }}
                />
                <input
                    ref={pictureRef}
                    type="file"
                    accept="image/*"
                    hidden
                    onChange={e => {
                        addPicture(e.target.files[0]);
                        e.target.value = '';
                    }}
                />
            </div>
            <div className={styles.modelBody}>
                <div className={styles.parts}>
                    {model.parts.map(p => (
                        <div
                            key={p.id}
                            className={classNames(styles.item, {[styles.itemSelected]: p.id === selected,
                                [styles.itemOff]: helpers.has(p.id) && p.id !== selected})}
                            title={helpers.has(p.id) ? 'Only used to cut or join another part' : null}
                            onClick={() => setSelected(p.id)}
                            onDoubleClick={() => p.id === selected && toggleEdit()}
                        >
                            <span className={styles.itemIcon}>
                                <Icon name={{mesh: 'library', poly: 'mesh'}[p.kind] || p.shape} />
                            </span>
                            <span className={styles.itemName}>{p.name}</span>
                            {p.color ? (
                                <i
                                    className={styles.swatch}
                                    style={{background: p.color}}
                                />
                            ) : null}
                        </div>
                    ))}
                </div>
                <div
                    ref={hostRef}
                    className={styles.modelViewport}
                />
                <div className={styles.partProps}>
                    {mesh ? (
                        <Section title="Selection">
                            {middle ? (
                                <Row label="Middle">
                                    {['x', 'y', 'z'].map((k, i) => (
                                        <NumberField
                                            key={k}
                                            axis={k}
                                            label={k.toUpperCase()}
                                            value={middle[i]}
                                            onChange={v => moveMiddle(i, v)}
                                        />
                                    ))}
                                </Row>
                            ) : (
                                <div className={styles.note}>
                                    {'Click to pick. Shift adds, Alt picks a ring, B draws a box.'}
                                </div>
                            )}
                            {edit.mode === 'face' && edit.picked.size ? (
                                <Row label="Color">
                                    <input
                                        className={styles.color}
                                        type="color"
                                        value={pickedColor || part.color}
                                        onChange={e => paint(e.target.value)}
                                    />
                                    {pickedColor ? textTool('Same as part', 'Remove this color', () => paint(null)) : null}
                                </Row>
                            ) : null}
                            <Row label="Picked">
                                <span className={styles.quiet}>
                                    {`${edit.picked.size} ${COUNT_NAMES[edit.mode]}${edit.picked.size === 1 ? '' : 's'}`}
                                </span>
                            </Row>
                            <Row label="Total">
                                <span className={styles.quiet}>
                                    {`${poly.count(mesh)} points · ${mesh.f.length} faces`}
                                </span>
                            </Row>
                        </Section>
                    ) : null}
                    {part ? (
                        <React.Fragment>
                            <Section title="Part">
                                <Row label="Name">
                                    <input
                                        key={part.id}
                                        className={styles.textInput}
                                        defaultValue={part.name}
                                        onBlur={e => e.target.value !== part.name && set({name: e.target.value})}
                                    />
                                </Row>
                                {edit ? null : (
                                    <React.Fragment>
                                        <Row label="Position">
                                            {['x', 'y', 'z'].map(k => (
                                                <NumberField
                                                    key={k}
                                                    axis={k}
                                                    label={k.toUpperCase()}
                                                    value={part[k]}
                                                    onChange={v => set({[k]: v})}
                                                />
                                            ))}
                                        </Row>
                                        <Row label="Rotation">
                                            {[['pitch', 'x'], ['yaw', 'y'], ['roll', 'z']].map(([k, a]) => (
                                                <NumberField
                                                    key={k}
                                                    axis={a}
                                                    label={a.toUpperCase()}
                                                    step={5}
                                                    value={part[k]}
                                                    onChange={v => set({[k]: v})}
                                                />
                                            ))}
                                        </Row>
                                        <Row label="Size %">
                                            {['x', 'y', 'z'].map(a => (
                                                <NumberField
                                                    key={a}
                                                    axis={a}
                                                    label={a.toUpperCase()}
                                                    value={part[`s${a}`]}
                                                    onChange={v => set({[`s${a}`]: Math.max(1, v)})}
                                                />
                                            ))}
                                        </Row>
                                    </React.Fragment>
                                )}
                                {part.kind === 'shape' ? (
                                    <Row label="Shape">
                                        <Select
                                            value={part.shape}
                                            options={SHAPES.map(s => [s, SHAPE_NAMES[s]])}
                                            onChange={v => set({shape: v})}
                                        />
                                    </Row>
                                ) : null}
                                {part.kind === 'mesh' ? null : (
                                    <Row label="Color">
                                        <input
                                            className={styles.color}
                                            type="color"
                                            value={part.color}
                                            onChange={e => set({color: e.target.value})}
                                        />
                                        <Select
                                            value={part.material}
                                            options={MATERIALS.map(m => [m, MATERIAL_NAMES[m]])}
                                            onChange={v => set({material: v})}
                                        />
                                    </Row>
                                )}
                                {part.kind === 'poly' ? (
                                    <Row label="Rounded">
                                        <Toggle
                                            value={!!part.smooth}
                                            onChange={v => set({smooth: v})}
                                        />
                                    </Row>
                                ) : null}
                            </Section>
                            <ModifierList
                                part={part}
                                model={model}
                                onChange={changePart}
                                onNote={setNote}
                            />
                        </React.Fragment>
                    ) : <div className={styles.note}>{'Pick a part, or add one.'}</div>}
                    {Object.keys(o.refs || {}).map(view => (
                        <Section
                            key={view}
                            title={PICTURE_NAMES[view]}
                        >
                            <Row label="Place">
                                <NumberField
                                    label="X"
                                    value={o.refs[view].x}
                                    onChange={v => setPicture(view, {x: v})}
                                />
                                <NumberField
                                    label="Y"
                                    value={o.refs[view].y}
                                    onChange={v => setPicture(view, {y: v})}
                                />
                            </Row>
                            <Row label="Height">
                                <NumberField
                                    label="↕"
                                    value={o.refs[view].size}
                                    onChange={v => setPicture(view, {size: Math.max(1, v)})}
                                />
                            </Row>
                            <Row label="Opacity">
                                <Slider
                                    min={0.05}
                                    max={1}
                                    step={0.05}
                                    value={o.refs[view].opacity}
                                    format={v => `${Math.round(v * 100)}%`}
                                    onChange={v => setPicture(view, {opacity: v})}
                                />
                            </Row>
                            {textTool('Remove picture', 'Remove this picture', () => setPicture(view, null))}
                        </Section>
                    ))}
                </div>
            </div>
        </div>
    );
};

ModelView.propTypes = {
    target: PropTypes.object.isRequired // eslint-disable-line react/forbid-prop-types
};

export default ModelView;
