/**
 * Model workspace for a 3D object. Build it from parts (shapes and imported models), then press Tab on a
 * part to edit its points, edges and faces: extrude, inset, loop cut, subdivide, merge, fill...
 * Imports and exports .glb/.gltf/.obj.
 */
import classNames from 'classnames';
import PropTypes from 'prop-types';
import React, {useEffect, useRef, useState} from 'react';
import {unstable_batchedUpdates as batch} from 'react-dom';

import Icon from './icons.jsx';
import Menu from './menu.jsx';
import ModelEditor from './model-editor';
import {NumberField, Row, Section, Select, Toggle} from './fields.jsx';
import {copyPart, exportGlb, hasModel, importModelFile, makePart, modelFromObject, toPoly} from './model';
import * as poly from './poly';
import {apply, normalize, rotation, sub} from './collide';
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

const HISTORY = 60;
const round = v => Math.round(v * 100) / 100;

const ModelView = ({target}) => {
    const hostRef = useRef(null);
    const editorRef = useRef(null);
    const fileRef = useRef(null);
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
            const v = part.mesh.v.map((n, i) => (i % 3 === 0 ? -n : n));
            patch.mesh = poly.flip({v, f: part.mesh.f});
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

    /** A tool with an amount: follows the mouse when started by key, or takes one standard step. */
    const withAmount = (live, step, make, along) => {
        if (!live) {
            const r = make(step);
            commitMesh(r.mesh, r.picked);
            return;
        }
        const before = edit;
        editorRef.current.startLive({apply: make,
            along,
            done: result => {
                if (result) {
                    commitMesh(result.mesh, result.picked);
                } else {
                    setEditState(before);
                    editorRef.current.edit = before;
                    editorRef.current.setModel(model, selected);
                }
            }});
    };

    const extrude = live => {
        if (!edit.picked.size || edit.mode === 'vertex') {
            setNote('Pick faces or edges to extrude.');
            return;
        }
        if (edit.mode === 'face') {
            const {normal} = poly.extrudeFaces(mesh, edit.picked, 0);
            withAmount(live, 25, d => {
                const r = poly.extrudeFaces(mesh, edit.picked, d);
                return {mesh: r.mesh, picked: r.faces};
            }, normal);
            return;
        }
        // Edges go outward: away from the middle of the faces they belong to
        const out = normalize(poly.average(Array.from(edit.picked).map(k => {
            const [a, b] = poly.edgeOf(k);
            const mid = poly.average([poly.point(mesh, a), poly.point(mesh, b)]);
            const faces = mesh.f.filter(f => f.includes(a) && f.includes(b));
            return faces.length ? sub(mid, poly.average(faces.map(f => poly.centerOf(mesh, f)))) : [0, 1, 0];
        })));
        withAmount(live, 25, d => {
            const r = poly.extrudeEdges(mesh, edit.picked, out.map(v => v * d));
            return {mesh: r.mesh, picked: r.edges};
        }, out);
    };

    const inset = live => {
        if (edit.mode !== 'face' || !edit.picked.size) {
            setNote('Pick faces to inset.');
            return;
        }
        withAmount(live, 0.25, d => {
            const r = poly.insetFaces(mesh, edit.picked, d);
            return {mesh: r.mesh, picked: r.faces};
        });
    };

    const loopCut = () => {
        if (edit.mode !== 'edge' || edit.picked.size !== 1) {
            setNote('Pick one edge: the cut goes around through its middle.');
            return;
        }
        const r = poly.loopCut(mesh, Array.from(edit.picked)[0]);
        if (r) commitMesh(r.mesh, r.edges);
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

    const points = mesh ? poly.pointsOf(mesh, edit.mode, edit.picked) : new Set();
    const middle = points.size ? poly.average(Array.from(points).map(i => poly.point(mesh, i))) : null;
    const moveMiddle = (axis, v) => {
        const d = [0, 0, 0];
        d[axis] = v - middle[axis];
        commitMesh(poly.transform(mesh, points, p => [p[0] + d[0], p[1] + d[1], p[2] + d[2]]), edit.picked);
    };

    /* ---------- Files ---------- */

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
            if (key === 'escape') action = () => editor.endLive(false);
            if (key === 'enter') action = () => editor.endLive(true);
        } else if (e.ctrlKey || e.metaKey) {
            action = {z: e.shiftKey ? redo : undo, y: redo, d: edit ? null : duplicate}[key];
        } else {
            const anyMode = {'tab': toggleEdit, '.': frame, 'z': () => setXray(!xray)};
            const t = TOOLS.find(x => x[3] === key);
            if (t) anyMode[key] = () => setTool(t[0]);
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
                        {textTool('Loop cut', 'Cut a ring around the mesh (K)', loopCut)}
                        {textTool('Subdivide', 'Split into smaller faces', subdivide)}
                        <Menu
                            className={styles.textTool}
                            label="More"
                            title="More mesh tools"
                            items={[
                                {label: 'Merge points', key: 'M', onClick: merge},
                                {label: 'Fill a face', key: 'F', onClick: fill},
                                {label: 'Smooth', onClick: smoothPoints},
                                {label: 'Flip faces', key: 'N', onClick: flip},
                                {label: 'Join doubles', onClick: weld},
                                '-',
                                {label: 'Select all', key: 'A', onClick: pickAll},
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
                        {textTool('Mirror', 'Mirror a copy across X', mirror, !part)}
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
                        {label: 'Top view', onClick: () => editorRef.current.viewFrom('top')},
                        {label: 'Front view', onClick: () => editorRef.current.viewFrom('front')},
                        {label: 'Side view', onClick: () => editorRef.current.viewFrom('side')},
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
            </div>
            <div className={styles.modelBody}>
                <div className={styles.parts}>
                    {model.parts.map(p => (
                        <div
                            key={p.id}
                            className={classNames(styles.item, {[styles.itemSelected]: p.id === selected})}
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
                            ) : <div className={styles.note}>{'Click to pick. Shift adds. B draws a box.'}</div>}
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
                        </React.Fragment>
                    ) : <div className={styles.note}>{'Pick a part, or add one.'}</div>}
                </div>
            </div>
        </div>
    );
};

ModelView.propTypes = {
    target: PropTypes.object.isRequired // eslint-disable-line react/forbid-prop-types
};

export default ModelView;
