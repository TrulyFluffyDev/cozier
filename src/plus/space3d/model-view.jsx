/**
 * Model workspace for a 3D object, laid out and controlled like Blender: Object Mode for whole parts, Edit Mode
 * (Tab) for points, edges and faces, tools on the left, the outliner and properties on the right, and the last
 * tool's numbers at the bottom left. Same keys and the same names wherever there's a match.
 * Why it works the way it does: docs/blender-notes.md.
 */
import classNames from 'classnames';
import PropTypes from 'prop-types';
import React, {useEffect, useRef, useState} from 'react';
import {unstable_batchedUpdates as batch} from 'react-dom';

import Icon from './icons.jsx';
import Menu, {MenuList} from './menu.jsx';
import ModelEditor from './model-editor';
import ModifierList from './modifier-list.jsx';
import {AdjustPanel, ColorRow, MATERIAL_NAMES, Outliner, PlacePanel, SHAPE_NAMES, TexturePanel,
    tileFor} from './model-panels.jsx';
import {NumberField, Row, Section, Select, Slider, Toggle} from './fields.jsx';
import {asImported, copyPart, exportModel, findSets, hasModel, loadMesh, makeImagePart, makePart, modelFromObject, repackPart,
    separateLoose, separateMesh, setSplitsOnImport, splitsOnImport, subKeysOf, subsOf, toPoly} from './model';
import ExpressionWheel from './expression-wheel.jsx';
import {ACCEPT, importModels, isModel} from './import-model';
import {droppedFiles, hasFiles, pickedFiles} from './gather-files';
import {addModels, sureAboutMany} from './place-models';
import {uniqueName} from './rig';
import {addModifier, halve, helpersOf, makeModifier} from './modifiers';
import {bakePart, combineParts, joinParts, mirrorPart, splitPart} from './model-ops';
import {BODY_PARTS, CHARACTERS, makeBodyPart, makeCharacter} from './characters';
import {isPictureFile, makeTexture, readPicture} from './textures';
import {BoneList, BonePanel, BrushPanel, SkinPanel} from './rig-panels.jsx';
import {RIGS, addBone, addRig, attachParts, followParts, mirrorBones, patchBones, removeBones, splitBone} from './bones';
import {keepPaint} from './skin';
import {bevelEdges} from './bevel';
import * as poly from './poly';
import * as tools from './poly-tools';
import {apply, normalize, rotation, sub} from './math';
import {MATERIALS, SHAPES, print, touch} from './state';
import downloadBlob from '../../lib/download-blob';
import styles from './engine.css';

const TOOLS = [
    ['select', 'select', 'Select Box (W)', 'w'],
    ['move', 'move', 'Move (G)', 'g'],
    ['rotate', 'rotate', 'Rotate (R)', 'r'],
    ['scale', 'scale', 'Scale (S)', 's']
];
const MODES = [['vertex', 'Vertex', '1', 'dot'], ['edge', 'Edge', '2', 'edge'], ['face', 'Face', '3', 'face']];
const PICTURE_NAMES = {front: 'Front picture', side: 'Side picture'};
const VIEW_KEYS = {Numpad1: ['front', 'back'], Numpad3: ['right', 'left'], Numpad7: ['top', 'bottom']};
const PROPERTY_TABS = [['item', 'Item'], ['modifiers', 'Modifiers'], ['material', 'Material']];
const ROUND_SHAPES = ['sphere', 'cylinder', 'cone', 'capsule', 'torus'];

const HISTORY = 60;
const round = v => Math.round(v * 100) / 100;
const isPicture = isPictureFile;
const PICTURE_ACCEPT = 'image/*,.tga,.svg,.ico,.avif';

const ModelView = ({target}) => {
    const hostRef = useRef(null);
    const editorRef = useRef(null);
    const fileRef = useRef(null);
    const folderRef = useRef(null);
    const clickRef = useRef({}); // the last part clicked on, to notice double clicks
    const pictureRef = useRef(null);
    const pictureViewRef = useRef('front');
    const imageRef = useRef(null);
    const replaceRef = useRef(null);
    const undoRef = useRef([]);
    const redoRef = useRef([]);
    const overRef = useRef(false);
    const derivedRef = useRef(null);
    const settlingRef = useRef(false); // while commit measures the model itself
    const mouseRef = useRef({x: 0, y: 0});
    const api = useRef({});
    const [sel, setSelState] = useState([]); // ids of picked parts, the active one last
    const [edit, setEditState] = useState(null); // {id, mode, picked} while editing a mesh
    const [rig, setRig] = useState(null); // {picked, end, paint} in rig mode
    const [brush, setBrush] = useState({mode: 'add', size: 40, strength: 60, mirror: true});
    const [tool, setTool] = useState('move');
    const [snap, setSnap] = useState(false);
    const [xray, setXray] = useState(false);
    const [wire, setWire] = useState(false);
    const [plain, setPlain] = useState(false);
    const [soft, setSoft] = useState(false);
    const [tab, setTab] = useState('item');
    const [popup, setPopup] = useState(null); // a menu at the mouse: {x, y, kind}
    const [adjust, setAdjust] = useState(null); // {op, values, rev}: the last tool, still changeable
    const [, setRev] = useState(0);
    const [note, setNote] = useState('');
    const [meshPick, setMeshPick] = useState(null); // {part, key}: one mesh inside an imported model
    const [wheel, setWheel] = useState(null); // index of the expression set on the wheel
    const o = target.cozier3d;
    // A plain shape shows as a one-part model (kept stable so it can be picked) until you change it
    const plainKey = [target.id, o.shape, o.color, o.material, o.tex ? JSON.stringify(o.tex).length : 0].join('|');
    if (!hasModel(o) && (!derivedRef.current || derivedRef.current.key !== plainKey)) {
        derivedRef.current = {key: plainKey, model: modelFromObject(o)};
    }
    const model = hasModel(o) ? o.model : derivedRef.current.model;
    const part = model.parts.find(p => p.id === sel[sel.length - 1]) || null;
    const picks = sel.map(id => model.parts.find(p => p.id === id)).filter(Boolean);
    const mesh = edit && part && part.kind === 'poly' ? part.mesh : null;

    const redraw = () => {
        setRev(r => r + 1);
        touch();
    };
    const now = () => ({model: hasModel(o) ? JSON.stringify(o.model) : null, tex: o.tex, at: [o.x, o.y, o.z]});

    /** Change what is being edited (and tell the viewport). */
    const setEdit = next => {
        setEditState(next);
        if (editorRef.current) editorRef.current.setEdit(next);
    };
    const pick = ids => {
        if (edit && edit.id !== ids[ids.length - 1]) setEdit(null);
        setSelState(ids);
        if (editorRef.current) editorRef.current.select(ids);
    };

    /**
     * Save a new model on the object: re-center it, bump the revision, redraw everywhere.
     * `remember: false` changes the last step instead of making a new one; `ids` picks these parts.
     */
    /** Keep the model's size and middle on it, and move the object along, so the rest stays where it was. */
    const fitTo = (draft, b, before) => {
        draft.size = b.size;
        draft.center = b.center;
        // An object's position is the middle of its model
        const shift = sub(b.center, before);
        const d = apply(rotation(o.yaw, o.pitch, o.roll),
            [shift[0] * o.sx / 100, shift[1] * o.sy / 100, shift[2] * o.sz / 100]);
        o.x = round(o.x + d[0]);
        o.y = round(o.y + d[1]);
        o.z = round(o.z + d[2]);
    };
    /** Once its files have loaded: a model measured wrong before (or while loading) gets its real size. */
    const settle = b => {
        if (settlingRef.current || !hasModel(o)) return;
        const off = (a, c) => !a || a.some((v, i) => Math.abs(v - c[i]) > 0.5);
        if (!off(o.model.center, b.center) && !off(o.model.size, b.size)) return;
        const draft = Object.assign({}, o.model);
        fitTo(draft, b, o.model.center || [0, 0, 0]);
        o.model = draft;
        redraw();
    };

    const commit = (next, {remember = true, ids = sel} = {}) => {
        if (remember) {
            undoRef.current.push(now());
            redoRef.current = [];
            if (undoRef.current.length > HISTORY) undoRef.current.shift();
        }
        const before = hasModel(o) ? o.model.center || [0, 0, 0] : [0, 0, 0];
        const draft = Object.assign({}, next, {rev: (model.rev || 0) + 1});
        // The place a part turns around (for animations) goes where the part goes
        const was = new Map(model.parts.map(p => [p.id, p]));
        draft.parts = next.parts.map(p => {
            const old = was.get(p.id);
            if (!old || old.kind !== 'poly' || !old.skin || old.skin !== p.skin || old.mesh === p.mesh) return p;
            const skin = keepPaint(old, p.mesh);
            return skin === p.skin ? p : Object.assign({}, p, {skin});
        }).map(p => {
            const old = was.get(p.id);
            if (!old || !p.joint || p.joint !== old.joint) return p;
            const by = [p.x - old.x, p.y - old.y, p.z - old.z];
            if (!by.some(Boolean)) return p;
            return Object.assign({}, p, {joint: Object.assign({}, p.joint,
                {x: p.joint.x + by[0], y: p.joint.y + by[1], z: p.joint.z + by[2]})});
        });
        if (next.bones) draft.bones = followParts(next.bones, model.parts, draft.parts);
        o.model = draft;
        delete o.tex; // it's on the part now
        const editor = editorRef.current;
        if (editor) {
            settlingRef.current = true;
            editor.setModel(draft, ids);
            settlingRef.current = false;
            fitTo(draft, editor.bounds(), before);
        }
        batch(() => {
            setSelState(ids);
            redraw();
        });
    };
    const withParts = (parts, opts) => commit(Object.assign({}, model, {parts}), opts);

    /** Change some parts: `{id: patch}` (a patch with an id is a whole new part). */
    const patchParts = (patches, opts) => withParts(model.parts.map(p => {
        const patch = patches[p.id];
        if (!patch) return p;
        return patch.id ? patch : Object.assign({}, p, patch);
    }), opts);
    /** The same change for everything that's picked. */
    const eachPicked = fn => {
        const patches = {};
        try {
            picks.forEach(p => {
                patches[p.id] = fn(p);
            });
            patchParts(patches);
        } catch (e) {
            setNote(e.message);
        }
    };

    /** Save an edited mesh and what is picked on it. */
    const commitMesh = (next, picked, mode, opts) => {
        const e = Object.assign({}, api.current.edit, {picked: picked || new Set()}, mode ? {mode} : null);
        if (editorRef.current) editorRef.current.edit = e;
        // In one go: the new selection only makes sense on the new mesh
        batch(() => {
            setEditState(e);
            api.current.patchParts({[e.id]: {mesh: next}}, opts);
        });
    };

    /** A part and everything in its group that shows, itself last. */
    const groupOf = id => {
        const {group} = model.parts.find(p => p.id === id) || {};
        return model.parts.filter(p => group && p.group === group && p.id !== id && !p.hidden).map(p => p.id)
            .concat(id);
    };
    api.current = {groupOf,
        commit,
        commitMesh,
        edit,
        model,
        patchParts,
        pick,
        sel,
        setEdit};

    /**
     * Do something with numbers you can still change afterwards.
     * @param {object} op `{name, fields: [[key, label, min, max, step]], run(values, opts)}`
     * @param {object} values the numbers
     * @param {boolean} again change the last step instead of adding one
     */
    const perform = (op, values, again = false) => {
        try {
            if (op.run(values, {remember: !again}) === false) return;
            setAdjust(op.fields.length ? {op, values, rev: o.model && o.model.rev} : null);
        } catch (e) {
            setNote(e.message);
        }
    };

    // Viewport
    useEffect(() => {
        const withPicked = (found, adding) => {
            const e = api.current.edit;
            api.current.setEdit(Object.assign({}, e, {picked: new Set(adding ? [...e.picked, ...found] : found)}));
        };
        const editor = new ModelEditor(hostRef.current, {
            onSelect: (id, adding) => {
                const {sel: before, pick: choose} = api.current;
                // A click takes the whole group, a double click the part itself
                const again = clickRef.current.id === id && performance.now() - clickRef.current.at < 350;
                clickRef.current = {id, at: performance.now()};
                const ids = id && (again ? [id] : api.current.groupOf(id));
                const rest = ids ? before.filter(x => !ids.includes(x)) : [];
                if (!adding) choose(ids || []);
                else if (ids) choose(before.includes(id) ? rest : rest.concat(ids));
            },
            onChange: patches => api.current.patchParts(patches),
            onMeasured: b => api.current.settle(b),
            onPick: (key, adding) => {
                const e = api.current.edit;
                const picked = adding ? new Set(e.picked) : new Set();
                if (key !== null) {
                    if (adding && picked.has(key)) picked.delete(key);
                    else picked.add(key);
                }
                api.current.setEdit(Object.assign({}, e, {picked}));
            },
            onLoop: (key, adding) => {
                const {edit: e, model: m} = api.current;
                const p = m.parts.find(x => x.id === e.id);
                let found;
                if (e.mode === 'face') found = poly.strip(p.mesh, key).faces;
                else found = poly.loopOf(p.mesh, key);
                if (e.mode === 'vertex') found = poly.pointsOf(p.mesh, 'edge', found);
                withPicked(found, adding);
            },
            onBox: (found, adding) => {
                if (api.current.edit) withPicked(found, adding);
                else {
                    const all = [].concat(...found.map(api.current.groupOf));
                    api.current.pick(Array.from(new Set(adding ? api.current.sel.concat(all) : all)));
                }
            },
            onMesh: next => api.current.commitMesh(next, api.current.edit.picked),
            onMenu: (x, y, id) => api.current.openMenu(x, y, id),
            onRig: {pick: (id, end, adding) => api.current.pickBone(id, end, adding),
                change: next => api.current.commit(next),
                paint: (id, w) => api.current.patchParts({[id]:
                    {skin: Object.assign({}, api.current.model.parts.find(p => p.id === id).skin, {w})}}),
                note: setNote}
        });
        editorRef.current = editor;
        const first = model.parts.length === 1 ? [model.parts[0].id] : [];
        editor.setModel(model, first);
        editor.setTool(tool);
        editor.frame();
        setSelState(first);
        return () => {
            editor.dispose();
            editorRef.current = null;
        };
    }, [target.id]);

    const tell = (fn, deps) => useEffect(() => {
        if (editorRef.current) fn(editorRef.current);
    }, deps);
    tell(e => e.setTool(tool), [tool]);
    tell(e => e.setSnap(snap), [snap]);
    tell(e => e.setXray(xray), [xray]);
    tell(e => e.setWire(wire), [wire]);
    tell(e => e.setPlain(plain), [plain]);
    tell(e => {
        e.soft = soft;
    }, [soft]);
    tell(e => e.setPictures(o.refs), [target.id, o.refs]);
    tell(e => e.setRig(rig && {picked: rig.picked, end: rig.end, brush: rig.paint ? brush : null}), [target.id, rig, brush, model]);
    useEffect(() => () => setRig(null), [target.id]);

    // Changed somewhere else (an import in the Scene, undo there, a loaded file): show that
    useEffect(() => {
        const editor = editorRef.current;
        if (editor && editor.model !== model) editor.setModel(model, sel.filter(id => model.parts.some(p => p.id === id)));
    }, [model]);

    useEffect(() => {
        if (!note) return;
        const id = setTimeout(() => setNote(''), 4000);
        return () => clearTimeout(id);
    }, [note]);

    /* ---------- Rig mode: bones ---------- */

    const bones = model.bones || [];
    const pickedBones = rig ? rig.picked.filter(id => bones.some(b => b.id === id)) : [];
    const bone = bones.find(b => b.id === pickedBones[pickedBones.length - 1]) || null;
    const pickBone = (id, end, adding) => {
        if (!rig) return;
        let picked = id ? [id] : [];
        if (adding) picked = pickedBones.filter(x => x !== id).concat(pickedBones.includes(id) || !id ? [] : id);
        setRig(Object.assign({}, rig, {picked, end: end || 'body'}));
    };
    Object.assign(api.current, {pickBone, commit, model, patchParts, settle});
    const openRig = () => {
        setEdit(null);
        setTool('move');
        setRig({picked: [], end: 'body', paint: false});
    };
    /** Save changed bones, and pick these. */
    const commitRig = (next, picked = pickedBones, end = 'body') => batch(() => {
        commit(next);
        setRig(Object.assign({}, rig, {picked, end}));
    });
    const extrudeBone = () => {
        const made = addBone(model, bone && bone.id);
        commitRig(made.model, [made.id], 'tip');
        if (bone) setTimeout(() => editorRef.current && editorRef.current.startGrab('move'), 0);
    };
    const makeRig = (kind, more) => {
        try {
            const made = addRig(model, kind, kind === 'chain' ? sel : [], more);
            commitRig(made.model, []);
        } catch (e) {
            setNote(e.message);
        }
    };
    const toMesh = id => {
        try {
            return Object.assign({}, model, {parts: model.parts.map(p => (p.id === id && p.kind === 'shape' ? toPoly(p) : p))});
        } catch (e) {
            setNote(e.message);
            return model;
        }
    };
    const boneItems = [
        {label: bone ? 'Add from the end' : 'Add bone', key: 'E', onClick: extrudeBone},
        {label: 'Cut in two', onClick: () => commitRig(splitBone(model, bone.id, 2)), disabled: !bone},
        {label: 'Symmetrize', hint: 'Copy to the other side, with its settings', onClick: () => commitRig(mirrorBones(model, pickedBones)), disabled: !bone},
        '-',
        {label: 'Delete', key: 'X', onClick: () => commitRig(removeBones(model, pickedBones), []), disabled: !bone},
        {label: 'Remove all bones', onClick: () => commitRig(removeBones(model, bones.map(b => b.id)), []), disabled: !bones.length}
    ];
    const rigItems = [
        {title: 'Fits itself to the model'},
        ...Object.keys(RIGS).map(k => ({label: RIGS[k][0], icon: k === 'person' ? 'person' : 'bone', onClick: () => makeRig(k)}))
    ];

    /* ---------- Object Mode: whole parts ---------- */

    const addParts = parts => {
        setEdit(null);
        withParts(model.parts.concat(parts), {ids: [parts[parts.length - 1].id]});
    };

    const addShape = shape => {
        const p = makePart(shape, {name: SHAPE_NAMES[shape], color: (part && part.color) || o.color});
        if (part) p.y = part.y + (part.sy / 2) + 50;
        const isRound = ROUND_SHAPES.includes(shape);
        const before = model.parts;
        setEdit(null);
        perform({name: `Add ${SHAPE_NAMES[shape]}`,
            fields: [['size', 'Size', 10, 400, 5]].concat(isRound ? [['sides', 'Sides', 3, 32, 1]] : []),
            run: (v, opts) => {
                let made = Object.assign({}, p, {sx: v.size, sy: v.size, sz: v.size});
                // Fewer (or more) sides than usual need a mesh of their own
                if (isRound && v.sides !== 16) {
                    made = Object.assign(toPoly(made), {mesh: poly.primitive(shape, v.sides), smooth: v.sides > 16});
                }
                api.current.commit(Object.assign({}, api.current.model, {parts: before.concat(made)}),
                    Object.assign({ids: [p.id]}, opts));
            }}, {size: 100, sides: 16});
    };
    /** Pictures as parts of their own, standing side by side in front of the model. */
    const addImages = async files => {
        const made = [];
        // Facing the front view, in a row to the right of what's there (the front view sees +x on its left)
        const parts = api.current.model.parts;
        let edge = parts.length ? Math.min(...parts.map(p => p.x - (Math.abs(p.sx) / 2))) - 40 : 0;
        for (const file of files) {
            try {
                const {src, ratio, small} = await readPicture(file, 2048);
                const name = (file.name || 'Image').replace(/\.[^.]+$/, '');
                const p = makeImagePart(src, ratio, {name, pixel: small, yaw: 180});
                Object.assign(p, {x: Math.round(edge - (p.sx / 2)), y: Math.round(p.sy / 2), z: 0});
                edge -= p.sx + 40;
                made.push(p);
            } catch (e) {
                setNote(`${file.name || 'That picture'} can't be read.`);
            }
        }
        if (!made.length) return;
        setEdit(null);
        const latest = api.current.model;
        api.current.commit(Object.assign({}, latest, {parts: latest.parts.concat(made)}), {ids: made.map(p => p.id)});
    };
    const replaceImage = async file => {
        if (!file || !part || part.kind !== 'image') return;
        try {
            const {src, ratio, small} = await readPicture(file, 2048);
            patchParts({[part.id]: {src, ratio, pixel: small, sy: Math.round(part.sx / ratio)}});
        } catch (e) {
            setNote('That picture can\'t be read.');
        }
    };
    const addCharacter = kind => {
        const made = makeCharacter(kind);
        // The cube every object starts with makes room
        if (!hasModel(o) || !model.parts.length) commit(made, {ids: []});
        else withParts(model.parts.concat(made.parts), {ids: []});
        setTimeout(() => editorRef.current && editorRef.current.frame(), 0);
    };
    const groupNames = () => Array.from(new Set(model.parts.map(p => p.group).filter(Boolean))).map(name => ({name}));
    const duplicate = () => {
        if (edit) {
            if (edit.mode !== 'face' || !edit.picked.size) {
                setNote('Pick faces to duplicate.');
                return;
            }
            const r = tools.duplicateFaces(mesh, edit.picked);
            commitMesh(r.mesh, r.faces);
        } else {
            if (!picks.length) return;
            // A copied group is a group of its own. One part out of a group stays in it
            const names = groupNames();
            const renamed = new Map();
            names.slice().forEach(({name}) => {
                if (model.parts.some(p => p.group === name && !sel.includes(p.id))) return;
                renamed.set(name, uniqueName(names, name));
                names.push({name: renamed.get(name)});
            });
            const copies = picks.map(p => copyPart(p, Object.assign({name: `${p.name} copy`},
                renamed.has(p.group) ? {group: renamed.get(p.group)} : null)));
            withParts(model.parts.concat(copies), {ids: copies.map(p => p.id)});
        }
        editorRef.current.startGrab('move');
    };
    const group = () => {
        if (picks.length < 2) {
            setNote('Pick two or more parts to group (Shift+click).');
            return;
        }
        const name = uniqueName(groupNames(), 'Group');
        eachPicked(() => ({group: name}));
    };
    /** Undo a group, or take an imported model apart into its pieces. */
    const ungroup = async () => {
        const names = new Set(picks.map(p => p.group).filter(Boolean));
        if (names.size) {
            withParts(model.parts.map(p => {
                if (!names.has(p.group)) return p;
                const {group: was, ...rest} = p; // eslint-disable-line no-unused-vars
                return rest;
            }));
            return;
        }
        const whole = picks.filter(p => p.kind === 'mesh');
        if (!whole.length) {
            setNote('Pick a group, or an imported model to take apart.');
            return;
        }
        try {
            const pieces = new Map();
            for (const p of whole) {
                const made = await separateMesh(p);
                if (made) pieces.set(p.id, made);
            }
            if (!pieces.size) {
                setNote('That model is already one piece.');
                return;
            }
            const latest = api.current.model;
            const parts = [].concat(...latest.parts.map(p => pieces.get(p.id) || [p]));
            api.current.commit(Object.assign({}, latest, {parts}), {ids: [].concat(...Array.from(pieces.values())).map(p => p.id)});
            const n = Array.from(pieces.values()).reduce((sum, list) => sum + list.length, 0);
            print(`Took it apart into ${n} parts`);
        } catch (e) {
            setNote(e.message || String(e));
        }
    };
    const renameGroup = (from, to) => {
        const name = uniqueName(groupNames().filter(g => g.name !== from), to);
        withParts(model.parts.map(p => (p.group === from ? Object.assign({}, p, {group: name}) : p)));
    };
    const symmetrize = () => {
        const made = picks.map(p => mirrorPart(p, model));
        const names = new Set(made.map(p => p.name));
        // Mirroring "Left arm" again replaces the "Right arm" it made before
        withParts(model.parts.filter(p => !names.has(p.name) || sel.includes(p.id)).concat(made),
            {ids: made.map(p => p.id)});
    };
    const removeParts = () => {
        if (picks.length) withParts(model.parts.filter(p => !sel.includes(p.id)), {ids: []});
    };
    const mergeParts = make => {
        if (picks.length < 2) {
            setNote('Pick two or more parts (Shift+click). The last one is the one that stays.');
            return;
        }
        try {
            const made = make(part, picks.slice(0, -1), model);
            withParts(model.parts.filter(p => !sel.includes(p.id) || p.id === part.id)
                .map(p => (p.id === part.id ? made : p)), {ids: [part.id]});
        } catch (e) {
            setNote(e.message);
        }
    };
    const boolean = op => mergeParts((a, others, m) => combineParts(a, others, m, op));
    const bake = () => eachPicked(bakePart);
    const shade = smooth => eachPicked(p => Object.assign({}, toPoly(p), {smooth}));
    const decimate = () => {
        try {
            const p = toPoly(part);
            perform({name: 'Decimate',
                fields: [['keep', 'Keep %', 5, 100, 5]],
                run: (v, opts) => api.current.patchParts({[p.id]: Object.assign({}, p,
                    {mesh: v.keep >= 100 ? p.mesh : tools.decimate(p.mesh, v.keep / 100)})}, opts)}, {keep: 50});
        } catch (e) {
            setNote(e.message);
        }
    };
    const setHidden = (test, hidden) => {
        const patches = {};
        model.parts.forEach(p => {
            if (test(p)) patches[p.id] = {hidden};
        });
        if (Object.keys(patches).length) patchParts(patches);
    };
    const hide = others => setHidden(p => sel.includes(p.id) !== others, true);
    const showAll = () => setHidden(p => p.hidden, false);

    const restore = entry => batch(() => {
        const rev = (model.rev || 0) + 1;
        [o.x, o.y, o.z] = entry.at;
        if (entry.model) o.model = Object.assign(JSON.parse(entry.model), {rev});
        else delete o.model;
        if (entry.tex) o.tex = entry.tex;
        else delete o.tex;
        const shown = hasModel(o) ? o.model : modelFromObject(o);
        if (!hasModel(o)) derivedRef.current = {key: plainKey, model: shown};
        const ids = sel.filter(id => shown.parts.some(p => p.id === id));
        if (edit) {
            const p = shown.parts.find(x => x.id === edit.id);
            const next = p && p.kind === 'poly' ? Object.assign({}, edit, {picked: new Set()}) : null;
            setEditState(next);
            if (editorRef.current) editorRef.current.edit = next;
        }
        setSelState(ids);
        setAdjust(null);
        if (editorRef.current) editorRef.current.setModel(shown, ids);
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
        derivedRef.current = {key: plainKey, model: modelFromObject(o)};
        setEdit(null);
        setSelState([]);
        editorRef.current.setModel(derivedRef.current.model, []);
        redraw();
    };

    /* ---------- Edit Mode: points, edges and faces ---------- */

    const toggleEdit = id => {
        if (edit && (typeof id !== 'string' || id === edit.id)) {
            setEdit(null);
            return;
        }
        const p = (typeof id === 'string' && model.parts.find(x => x.id === id)) || part ||
            (model.parts.length === 1 ? model.parts[0] : null);
        if (!p) {
            setNote('Pick a part first.');
            return;
        }
        try {
            const next = {id: p.id, mode: edit ? edit.mode : 'face', picked: new Set()};
            if (p.kind === 'poly') pick([p.id]);
            else patchParts({[p.id]: toPoly(p)}, {ids: [p.id]});
            setEdit(next);
        } catch (e) {
            setNote(e.message);
        }
    };

    const pointsNow = () => poly.pointsOf(mesh, edit.mode, edit.picked);
    const setPickedIn = picked => setEdit(Object.assign({}, edit, {picked}));
    const setMode = mode => setEdit(Object.assign({}, edit, {mode, picked: poly.convertSelection(mesh, pointsNow(), mode)}));
    const everything = () => ({vertex: () => new Set(Array.from({length: poly.count(mesh)}, (_, i) => i)),
        edge: () => new Set(poly.edgesOf(mesh)),
        face: () => new Set(mesh.f.map((f, k) => k))}[edit.mode]());
    const fromPoints = points => setPickedIn(poly.convertSelection(mesh, points, edit.mode));
    const shown = model.parts.filter(p => !p.hidden).map(p => p.id);
    const selecting = mesh ? {
        all: () => setPickedIn(everything()),
        none: () => setPickedIn(new Set()),
        invert: () => setPickedIn(new Set(Array.from(everything()).filter(k => !edit.picked.has(k)))),
        linked: () => fromPoints(tools.reach(mesh, pointsNow())),
        more: () => fromPoints(tools.reach(mesh, pointsNow(), 1)),
        less: () => setPickedIn(tools.shrink(mesh, edit.mode, edit.picked))
    } : {
        all: () => pick(shown),
        none: () => pick([]),
        invert: () => pick(shown.filter(id => !sel.includes(id)))
    };

    /** Put the view back after a cancelled tool. */
    const back = before => {
        setEditState(before);
        editorRef.current.edit = before;
        editorRef.current.setModel(model);
    };

    /** An Edit Mode tool: `make(values)` gives `{mesh, picked}` (or null when it can't be done). */
    const meshOp = (name, fields, make, {mode, fail} = {}) => ({name,
        fields,
        make,
        run: (values, opts) => {
            const r = make(values);
            if (!r || !r.mesh.f.length) {
                setNote(fail || 'That can\'t be done here.');
                return false;
            }
            commitMesh(r.mesh, r.picked, mode, opts);
            return true;
        }});

    /** Run a tool: one step right away (its numbers show below), or with the mouse when started by key. */
    const start = (op, values, live) => {
        if (!live) {
            perform(op, values);
            return;
        }
        const before = edit;
        const times = live.part || 1;
        editorRef.current.startLive(Object.assign({name: op.name,
            apply: (amount, steps) => op.make({amount: amount * times, steps}),
            done: r => (r ? perform(op, {amount: round(r.amount * times), steps: r.steps}) : back(before))}, live));
    };

    const extrude = live => {
        if (!edit.picked.size || edit.mode === 'vertex') {
            setNote('Pick faces or edges to extrude.');
            return;
        }
        const fields = [['amount', 'Distance', -200, 200, 1]];
        if (edit.mode === 'face') {
            start(meshOp('Extrude', fields, v => {
                const r = poly.extrudeFaces(mesh, edit.picked, v.amount);
                return {mesh: r.mesh, picked: r.faces};
            }), {amount: 25}, live && {along: poly.extrudeFaces(mesh, edit.picked, 0).normal});
            return;
        }
        // Edges go outward: away from the middle of the faces they belong to
        const out = normalize(poly.average(Array.from(edit.picked).map(k => {
            const [a, b] = poly.edgeOf(k);
            const mid = poly.average([poly.point(mesh, a), poly.point(mesh, b)]);
            const faces = mesh.f.filter(f => f.includes(a) && f.includes(b));
            return faces.length ? sub(mid, poly.average(faces.map(f => poly.centerOf(mesh, f)))) : [0, 1, 0];
        })));
        start(meshOp('Extrude', fields, v => {
            const r = poly.extrudeEdges(mesh, edit.picked, out.map(n => n * v.amount));
            return {mesh: r.mesh, picked: r.edges};
        }), {amount: 25}, live && {along: out});
    };

    const inset = live => {
        if (edit.mode !== 'face' || !edit.picked.size) {
            setNote('Pick faces to inset.');
            return;
        }
        start(meshOp('Inset', [['amount', 'Amount %', 1, 99, 1]], v => {
            const r = poly.insetFaces(mesh, edit.picked, v.amount / 100);
            return {mesh: r.mesh, picked: r.faces};
        }), {amount: 25}, live && {part: 100});
    };

    const bevel = live => {
        const edges = edit.mode === 'edge' ? edit.picked : poly.convertSelection(mesh, pointsNow(), 'edge');
        if (!edges.size) {
            setNote('Pick edges to bevel.');
            return;
        }
        if (live && edit.mode !== 'edge') setEdit(Object.assign({}, edit, {mode: 'edge', picked: edges}));
        start(meshOp('Bevel', [['amount', 'Width', 0, 50, 0.5], ['steps', 'Segments', 1, 6, 1]], v => {
            const r = bevelEdges(mesh, edges, v.amount, v.steps);
            return {mesh: r.mesh, picked: r.edges};
        }, {mode: 'edge'}), {amount: 8, steps: 1}, live && {max: 6, hint: 'segments'});
    };

    const loopCut = () => {
        const before = edit;
        const opFor = key => meshOp('Loop Cut', [['steps', 'Cuts', 1, 20, 1], ['at', 'Slide', 0.02, 0.98, 0.01]], v => {
            const r = poly.loopCut(mesh, key, v.at, v.steps);
            return r && r.edges.size ? {mesh: r.mesh, picked: r.edges} : null;
        }, {mode: 'edge'});
        editorRef.current.startPointing({name: 'Loop Cut',
            max: 20,
            hint: 'more cuts',
            apply: (key, at, steps) => opFor(key).make({at, steps}),
            done: r => (r ? perform(opFor(r.key), {at: round(r.at), steps: r.steps}) : back(before))});
    };

    const facesNow = () => (edit.mode === 'face' ? edit.picked : poly.convertSelection(mesh, pointsNow(), 'face'));
    const oneStep = (name, make, fail, mode) => () => perform(meshOp(name, [], make, {fail, mode}), {});
    /** Same result under the name this file uses (`picked`). */
    const picking = (r, key) => r && {mesh: r.mesh, picked: r[key]};
    const meshTools = mesh ? {
        bridge: oneStep('Bridge', () => picking(poly.bridge(mesh, edit.mode, edit.picked), 'faces'),
            'Pick two faces (or the rims of two holes) to connect.', 'face'),
        subdivide: () => perform(meshOp('Subdivide', [['cuts', 'Times', 1, 3, 1]], v => {
            let r = {mesh, faces: facesNow()};
            for (let i = 0; i < v.cuts && r.mesh.f.length < 4000; i++) r = poly.subdivide(r.mesh, r.faces);
            return picking(r, 'faces');
        }, {mode: 'face'}), {cuts: 1}),
        merge: oneStep('Merge', () => picking(poly.mergePoints(mesh, pointsNow()), 'points'),
            'Pick at least two points to merge.', 'vertex'),
        weld: () => perform(meshOp('Merge by Distance', [['near', 'Distance', 0.1, 20, 0.1]], v => {
            const next = poly.weld(mesh, v.near);
            setNote(`Removed ${poly.count(mesh) - poly.count(next)} points.`);
            return {mesh: next};
        }), {near: 0.5}),
        fill: oneStep('Fill', () => picking(poly.fill(mesh, pointsNow()), 'faces'),
            'Pick three or more points around a hole.', 'face'),
        connect: oneStep('Connect', () => picking(tools.connect(mesh, pointsNow()), 'edges'),
            'Pick two points across a face.', 'edge'),
        smooth: () => perform(meshOp('Smooth', [['times', 'Repeat', 1, 10, 1]], v => {
            let m = mesh;
            for (let i = 0; i < v.times; i++) m = poly.smooth(m, pointsNow());
            return {mesh: m, picked: edit.picked};
        }), {times: 1}),
        dissolve: oneStep('Dissolve', () => picking(tools.dissolve(mesh, edit.mode, edit.picked), 'faces'), null, 'face'),
        separate: () => {
            const faces = facesNow();
            if (!faces.size || faces.size === mesh.f.length) {
                setNote('Pick the faces that become a new part.');
                return;
            }
            const [rest, piece] = splitPart(part, faces);
            setEdit(null);
            withParts(model.parts.map(p => (p.id === part.id ? rest : p)).concat(piece), {ids: [piece.id]});
        },
        flip: oneStep('Flip', () => ({mesh: poly.flip(mesh, edit.mode === 'face' ? edit.picked : null), picked: edit.picked})),
        outside: oneStep('Recalculate', () => ({mesh: tools.outward(mesh), picked: edit.picked})),
        remove: () => edit.picked.size && oneStep('Delete', () => ({mesh: poly.remove(mesh, edit.mode, edit.picked)}),
            'A part needs at least one face. Delete the part instead.')()
    } : {};

    // In Edit Mode, colors, materials and textures go on the highlighted faces only (none highlighted: nothing changes)
    const sides = mesh ? (edit.mode === 'face' ? edit.picked : poly.convertSelection(mesh, poly.pointsOf(mesh, edit.mode,
        edit.picked), 'face')) : new Set();
    const sideLook = mesh ? poly.lookOf(Array.from(sides).map(k => poly.colorOf(mesh, k))
        .find(Boolean)) : {};
    const pickedColor = sideLook.c || null;
    const dressSides = patch => {
        if (!sides.size) return;
        commitMesh(poly.dress(mesh, sides, patch), edit.picked);
    };
    const points = mesh ? pointsNow() : new Set();
    const middle = points.size ? poly.average(Array.from(points).map(i => poly.point(mesh, i))) : null;
    const moveMiddle = (axis, v) => {
        const d = [0, 0, 0];
        d[axis] = v - middle[axis];
        commitMesh(poly.transform(mesh, points, p => [p[0] + d[0], p[1] + d[1], p[2] + d[2]]), edit.picked);
    };
    const paint = color => dressSides({c: color});

    /** The modifier list changed the part (a new mesh means the old selection is gone). */
    const changePart = patch => {
        if (edit && patch.mesh) setEdit(Object.assign({}, edit, {picked: new Set()}));
        patchParts({[part.id]: patch});
    };
    const symmetry = part && (part.mods || []).find(m => m.type === 'mirror');
    /** Model one side and the other follows. */
    const toggleSymmetry = () => {
        if (symmetry) {
            changePart({mods: part.mods.map(m => (m === symmetry ? Object.assign({}, m, {on: !m.on}) : m))});
            return;
        }
        try {
            const p = toPoly(part);
            changePart(Object.assign({}, p, {mesh: halve(p.mesh, 0), mods: addModifier(p.mods, makeModifier('mirror'))}));
        } catch (e) {
            setNote(e.message);
        }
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
            const {src, ratio} = await readPicture(file, 1024);
            const b = editorRef.current.bounds();
            setPicture(view, {x: 0, y: b.center[1], size: Math.max(100, b.size[1]), opacity: 0.6, src, ratio});
            editorRef.current.viewFrom({front: 'front', side: 'right'}[view]);
        } catch (e) {
            setNote('That picture can\'t be read.');
        }
    };
    const askPicture = view => {
        pictureViewRef.current = view;
        pictureRef.current.click();
    };

    const importFiles = async files => {
        if (!files.length) return;
        setNote('Importing…');
        try {
            const found = await importModels(files, sureAboutMany);
            if (found.models.length && editorRef.current) {
                const {commit: save, model: m} = api.current;
                const added = addModels(m, found);
                // As they were made: each mesh a part, unless bones hold them together
                const {model: next, ids} = await asImported(added.model, added.ids);
                setEdit(null);
                save(next, {ids});
                print(`Imported ${found.models.map(x => x.name).join(', ')}`);
            }
            found.notes.forEach(print);
            setNote(found.notes[0] || '');
        } catch (e) {
            setNote(`Couldn't import: ${e.message || e}`);
        }
        setTimeout(() => editorRef.current && editorRef.current.frame(), 80);
    };
    const exportFile = async format => {
        try {
            downloadBlob(`${target.sprite.name}.${format}`, await exportModel(editorRef.current.exportable(), format, model));
        } catch (e) {
            setNote(`Couldn't export: ${e.message || e}`);
        }
    };

    const setTexture = tex => eachPicked(() => ({tex}));
    const onDrop = async e => {
        if (!hasFiles(e.dataTransfer)) return;
        e.preventDefault();
        const under = editorRef.current.pick(e.clientX, e.clientY);
        const id = under || (part && part.id);
        const files = await droppedFiles(e.dataTransfer);
        // With a model in it, the pictures are that model's
        if (files.some(f => isModel(f.path) || /\.zip$/i.test(f.path)) || files.some(f => f.path.includes('/'))) {
            importFiles(files);
            return;
        }
        const picture = files.map(f => f.file).find(isPicture);
        if (picture && api.current.edit) {
            const {src, small} = await readPicture(picture);
            api.current.dressSides({t: makeTexture({kind: 'picture', src, pixel: small, fit: 'stretch'})});
            return;
        }
        const pictures = files.map(f => f.file).filter(isPicture);
        if (pictures.length && (!under || pictures.length > 1)) {
            addImages(pictures);
            return;
        }
        if (picture && id) {
            const {src, small} = await readPicture(picture);
            const hit = api.current.model.parts.find(x => x.id === id);
            const tex = makeTexture({kind: 'picture', src, pixel: small, fit: 'stretch'});
            if (hit.kind === 'mesh' && meshPick && meshPick.part === id) {
                api.current.subPatch(hit, meshPick.key, {tex});
            } else {
                api.current.patchParts({[id]: {tex: makeTexture({kind: 'picture', src, pixel: small, fit: 'stretch'})}}, {ids: [id]});
            }
        }
    };

    /* ---------- Meshes inside imported models, and expression sets ---------- */

    const subPatch = (p, key, patch) => {
        const own = Object.assign({}, (p.subs || {})[key], patch);
        Object.keys(own).forEach(k => {
            if (own[k] === null || own[k] === false || own[k] === undefined) delete own[k];
        });
        const subs = Object.assign({}, p.subs);
        if (Object.keys(own).length) subs[key] = own;
        else delete subs[key];
        patchParts({[p.id]: {subs}}, {ids: sel});
    };
    api.current.subPatch = subPatch;
    api.current.dressSides = dressSides;
    const dropFromSets = (sets, gone) => (sets || []).map(set => {
        const items = set.items.filter(i => !gone(i));
        if (items.length === set.items.length) return set;
        return Object.assign({}, set, {items, on: Math.max(0, items.indexOf(set.items[set.on]))});
    })
        .filter(set => set.items.length);
    const removeSub = async (p, key) => {
        try {
            const data = await repackPart(p, copy => {
                const found = subsOf(copy).find(x => x.key === key);
                if (!found) return false;
                found.mesh.removeFromParent();
            });
            if (!data) return;
            const latest = api.current.model;
            const subs = Object.assign({}, p.subs);
            delete subs[key];
            const sets = dropFromSets(latest.sets, i => i.part === p.id && i.sub === key);
            api.current.commit(Object.assign({}, latest, {
                parts: latest.parts.map(x => (x.id === p.id ? Object.assign({}, x, {data, subs}) : x)),
                sets}), {ids: [p.id]});
            setMeshPick(null);
            print(`Deleted ${key}`);
        } catch (e) {
            setNote(e.message || String(e));
        }
    };
    const commitSets = sets => api.current.commit(Object.assign({}, api.current.model, {sets}), {ids: sel});
    const setChoice = (i, on) => commitSets((api.current.model.sets || []).map((s, k) => (k === i ? Object.assign({}, s, {on}) : s)));
    const addToSet = (item, i) => {
        const sets = (api.current.model.sets || []).slice();
        if (i === undefined) {
            const base = item.name.replace(/[\s_#]*\d.*$/, '').trim() || 'Expression';
            sets.push({name: uniqueName(sets, base), items: [item], on: 0});
        } else {
            sets[i] = Object.assign({}, sets[i], {items: sets[i].items.concat(item)});
        }
        commitSets(sets);
    };
    const findAllSets = () => {
        let sets = (model.sets || []).slice();
        const before = sets.length;
        picks.concat(picks.length ? [] : model.parts).filter(p => p.kind === 'mesh')
            .forEach(p => {
                sets = sets.concat(findSets(p, sets));
            });
        if (sets.length === before) setNote('No numbered meshes (like Eye_01, Eye_02) to make sets from.');
        else commitSets(sets);
    };
    const wheelFor = () => {
        const sets = model.sets || [];
        if (!sets.length) return null;
        const isOn = i => (meshPick ? i.part === meshPick.part && i.sub === meshPick.key : sel.includes(i.part));
        const at = sets.findIndex(s => s.items.some(isOn));
        return Math.max(0, at);
    };
    const onSub = (p, key, what, e) => {
        if (what === 'pick') {
            setMeshPick({part: p.id, key});
            if (!sel.includes(p.id)) pick([p.id]);
        } else if (what === 'hide') {
            subPatch(p, key, {hidden: !((p.subs || {})[key] || {}).hidden});
        } else if (what === 'delete') {
            removeSub(p, key);
        } else if (what === 'menu') {
            setMeshPick({part: p.id, key});
            if (!sel.includes(p.id)) pick([p.id]);
            setPopup({x: e.clientX, y: e.clientY, kind: 'sub', p, key});
        }
    };
    // The list of meshes shows once a changed model has loaded again
    useEffect(() => {
        let live = true;
        model.parts.forEach(p => {
            if (p.kind === 'mesh' && !subKeysOf(p)) loadMesh(p).then(() => live && setRev(r => r + 1), () => null);
        });
        return () => {
            live = false;
        };
    }, [model.parts]);
    const subLists = {};
    model.parts.forEach(p => {
        const keys = p.kind === 'mesh' ? subKeysOf(p) : null;
        if (keys && keys.length > 1) subLists[p.id] = keys;
    });
    const subOn = meshPick && part && meshPick.part === part.id && (subLists[part.id] || []).includes(meshPick.key) ? meshPick.key : null;
    const subItems = () => {
        if (!popup || popup.kind !== 'sub') return [];
        const {p, key} = popup;
        const item = {part: p.id, sub: key, name: key.replace(/_/g, ' ')};
        const sets = model.sets || [];
        const inSet = sets.findIndex(s => s.items.some(i => i.part === p.id && i.sub === key));
        const hidden = ((p.subs || {})[key] || {}).hidden;
        return [
            {label: hidden ? 'Show' : 'Hide', onClick: () => subPatch(p, key, {hidden: !hidden})},
            {label: 'Texture', onClick: () => setTab('material')},
            {title: 'Expression set'},
            ...sets.map((s, i) => ({label: s.name,
                on: i === inSet,
                onClick: () => (i === inSet ? commitSets(dropFromSets(sets, x => x.part === p.id && x.sub === key)) : addToSet(item, i))})),
            {label: 'New set', onClick: () => addToSet(item)},
            '-',
            {label: 'Delete', onClick: () => removeSub(p, key)}
        ];
    };
    const splitLoose = async center => {
        const whole = picks.filter(p => p.kind === 'mesh');
        if (!whole.length) {
            setNote('Pick an imported model. In Edit Mode, Separate (P) splits picked faces.');
            return;
        }
        setNote('Looking for loose parts…');
        try {
            const out = new Map();
            let n = 0;
            for (const p of whole) {
                const r = await separateLoose(p, center);
                if (r.parts) {
                    out.set(p.id, r.parts);
                    n += r.parts.length;
                } else if (r.data) {
                    out.set(p.id, [Object.assign({}, p, {data: r.data})]);
                    n += 1;
                }
            }
            setNote(out.size ? '' : 'It\'s all one piece already.');
            if (!out.size) return;
            const latest = api.current.model;
            const parts = [].concat(...latest.parts.map(p => out.get(p.id) || [p]));
            api.current.commit(Object.assign({}, latest, {parts}), {ids: [].concat(...Array.from(out.values())).map(p => p.id)});
            print(`Separated by loose parts (${n} ${n === 1 ? 'model with meshes inside' : 'parts'})`);
        } catch (e) {
            setNote(e.message || String(e));
        }
    };
    const separateItems = [
        {label: 'By loose parts', onClick: () => splitLoose(true)},
        {label: 'By loose parts, same origin', onClick: () => splitLoose(false)},
        {label: 'Each mesh', onClick: ungroup},
        '-',
        {label: 'Split loose parts when importing', on: splitsOnImport(), onClick: () => setSplitsOnImport(!splitsOnImport())}
    ];

    /* ---------- Menus ---------- */

    const popAt = kind => setPopup(Object.assign({kind}, mouseRef.current));

    const grab = kind => () => editorRef.current.startGrab(kind);
    const addItems = [
        {title: 'Mesh'},
        ...SHAPES.map(s => ({label: SHAPE_NAMES[s], icon: s, onClick: () => addShape(s)})),
        {title: 'Low-poly characters'},
        ...Object.keys(CHARACTERS).map(k => ({label: CHARACTERS[k].name, icon: 'person', onClick: () => addCharacter(k)})),
        {title: 'Body parts'},
        ...Object.keys(BODY_PARTS).map(k => ({label: k, icon: 'capsule', onClick: () => addParts(makeBodyPart(k))})),
        '-',
        {label: 'Image…', icon: 'image', onClick: () => imageRef.current.click()},
        {label: 'Import file…', icon: 'open', onClick: () => fileRef.current.click()},
        {label: 'Import folder…', icon: 'folder', onClick: () => folderRef.current.click()}
    ];
    const none = !picks.length;
    const few = picks.length < 2;
    const objectItems = [
        {label: 'Move', key: 'G', onClick: grab('move'), disabled: none},
        {label: 'Rotate', key: 'R', onClick: grab('rotate'), disabled: none},
        {label: 'Scale', key: 'S', onClick: grab('scale'), disabled: none},
        {label: 'Apply rotation & scale', key: 'Ctrl+A', onClick: bake, disabled: none},
        '-',
        {label: 'Duplicate', key: 'Shift+D', onClick: duplicate, disabled: none},
        {label: 'Symmetrize', hint: 'Copy to the other side. "Left arm" becomes "Right arm".', onClick: symmetrize, disabled: none},
        {label: 'Group', key: 'Ctrl+G', onClick: group, disabled: few},
        {label: 'Ungroup', key: 'Ctrl+Shift+G', onClick: ungroup, disabled: !picks.some(p => p.group || p.kind === 'mesh')},
        {label: 'Separate', key: 'P', onClick: () => popAt('separate'), disabled: !picks.some(p => p.kind === 'mesh')},
        {label: 'Join', key: 'Ctrl+J', onClick: () => mergeParts(joinParts), disabled: few},
        '-',
        {label: 'Union', hint: 'Melt the picked parts into one', onClick: () => boolean('join'), disabled: few},
        {label: 'Difference', hint: 'Cut the first parts out of the last one', onClick: () => boolean('cut'), disabled: few},
        {label: 'Intersect', hint: 'Keep only where they overlap', onClick: () => boolean('overlap'), disabled: few},
        '-',
        {label: 'Shade smooth', onClick: () => shade(true), disabled: none},
        {label: 'Shade flat', onClick: () => shade(false), disabled: none},
        {label: 'Decimate', hint: 'Fewer faces: makes detailed models low-poly', onClick: decimate, disabled: none},
        '-',
        {label: 'Expression wheel', key: 'Q', onClick: () => setWheel(wheelFor()), disabled: !(model.sets || []).length},
        {label: 'Find expression sets', onClick: findAllSets},
        '-',
        {label: 'Hide', key: 'H', onClick: () => hide(false), disabled: none},
        {label: 'Show hidden', key: 'Alt+H', onClick: showAll},
        {label: 'Delete', key: 'X', onClick: removeParts, disabled: none}
    ];
    const deleteItems = [
        {label: 'Delete', onClick: meshTools.remove},
        {label: 'Dissolve', hint: 'Remove it but keep the surface', onClick: meshTools.dissolve}
    ];
    const meshItems = {
        vertex: [
            {label: 'Merge at center', key: 'M', onClick: meshTools.merge},
            {label: 'Merge by distance', onClick: meshTools.weld},
            {label: 'Connect', key: 'J', onClick: meshTools.connect},
            {label: 'Smooth', onClick: meshTools.smooth},
            '-'
        ].concat(deleteItems),
        edge: [
            {label: 'Extrude', key: 'E', onClick: () => extrude(true)},
            {label: 'Bevel', key: 'Ctrl+B', onClick: () => bevel(true)},
            {label: 'Loop cut', key: 'Ctrl+R', onClick: loopCut},
            {label: 'Bridge', onClick: meshTools.bridge},
            '-'
        ].concat(deleteItems),
        face: [
            {label: 'Extrude', key: 'E', onClick: () => extrude(true)},
            {label: 'Inset', key: 'I', onClick: () => inset(true)},
            {label: 'Fill', key: 'F', onClick: meshTools.fill},
            {label: 'Subdivide', onClick: meshTools.subdivide},
            '-'
        ].concat(deleteItems),
        mesh: [
            {label: 'Duplicate', key: 'Shift+D', onClick: duplicate},
            {label: 'Separate', key: 'P', onClick: meshTools.separate},
            '-',
            {label: 'Flip normals', onClick: meshTools.flip},
            {label: 'Recalculate outside', key: 'Shift+N', onClick: meshTools.outside},
            '-'
        ].concat(deleteItems)
    };
    const viewItems = [
        {label: 'Frame selected', key: '.', onClick: () => editorRef.current.frame()},
        {label: 'Perspective / flat', key: 'Num 5', onClick: () => editorRef.current.toggleFlat()},
        '-',
        ...[['front', 'Num 1'], ['back', 'Ctrl+Num 1'], ['right', 'Num 3'], ['left', 'Ctrl+Num 3'], ['top', 'Num 7'],
            ['bottom', 'Ctrl+Num 7']].map(([v, key]) => ({label: v[0].toUpperCase() + v.slice(1),
            key,
            onClick: () => editorRef.current.viewFrom(v)})),
        '-',
        {label: 'Front reference picture…', onClick: () => askPicture('front')},
        {label: 'Side reference picture…', onClick: () => askPicture('side')},
        hasModel(o) ? '-' : null,
        hasModel(o) ? {label: 'Back to a simple shape', onClick: backToShape} : null
    ];
    const selectItems = [
        {label: 'All', key: 'A', onClick: selecting.all},
        {label: 'None', key: 'Alt+A', onClick: selecting.none},
        {label: 'Invert', key: 'Ctrl+I', onClick: selecting.invert},
        {label: 'Box select', key: 'B', onClick: () => editorRef.current.startBox()}
    ].concat(mesh ? [
        {label: 'Linked', key: 'L', onClick: selecting.linked},
        {label: 'More', key: 'Ctrl +', onClick: selecting.more},
        {label: 'Less', key: 'Ctrl -', onClick: selecting.less},
        {title: 'Alt+click picks a loop'}
    ] : []);

    const popupItems = {add: addItems,
        delete: deleteItems,
        sub: subItems(),
        separate: separateItems,
        context: rig ? boneItems : mesh ? meshItems[edit.mode] : objectItems}; // eslint-disable-line no-nested-ternary
    api.current.openMenu = (x, y, id) => {
        if (id && !sel.includes(id)) pick(groupOf(id));
        setPopup({x, y, kind: 'context'});
    };

    /* ---------- Keyboard (while the mouse is over the workspace) ---------- */

    const clear = patch => (none || edit ? null : () => eachPicked(() => patch));
    const actionFor = e => {
        const key = e.key.toLowerCase();
        const editor = editorRef.current;
        const code = e.code.replace(/^Key/, '').toLowerCase(); // with Alt, some keyboards type other letters
        const ctrl = e.ctrlKey || e.metaKey;
        if (editor.live) return () => editor.liveKey(key);
        if (rig && !ctrl && !e.altKey && !e.shiftKey) {
            const own = {tab: () => setRig(null),
                e: extrudeBone,
                x: () => bone && commitRig(removeBones(model, pickedBones), []),
                delete: () => bone && commitRig(removeBones(model, pickedBones), []),
                p: () => setRig(Object.assign({}, rig, {paint: !rig.paint})),
                a: () => setRig(Object.assign({}, rig, {picked: bones.map(b => b.id)})),
                escape: () => setRig(Object.assign({}, rig, {picked: []})),
                f: () => editor.frame()}[key];
            if (own) return own;
            if (['b', 'h', 'i', 'k', 'o', 'n', '1', '2', '3'].includes(key)) return null;
        } else if (rig && !(ctrl && ['z', 'y'].includes(key)) && !(e.altKey && code === 'z')) {
            return ctrl && key === 'd' ? () => {} : null;
        }
        if (VIEW_KEYS[e.code]) return () => editor.viewFrom(VIEW_KEYS[e.code][ctrl ? 1 : 0]);
        if (e.code === 'Numpad5') return () => editor.toggleFlat();
        if (ctrl) {
            return {'z': e.shiftKey ? redo : undo,
                'y': redo,
                'j': mesh ? null : () => mergeParts(joinParts),
                'a': mesh ? null : bake,
                'd': duplicate,
                'g': mesh ? null : e.shiftKey ? ungroup : group, // eslint-disable-line no-nested-ternary
                'i': selecting.invert,
                'b': mesh ? () => bevel(true) : null,
                'r': mesh ? loopCut : null,
                '+': selecting.more,
                '=': selecting.more,
                '-': selecting.less}[key];
        }
        if (e.altKey) {
            return {a: selecting.none,
                h: mesh ? null : showAll,
                z: () => setXray(!xray),
                g: clear({x: 0, y: 0, z: 0}),
                r: clear({yaw: 0, pitch: 0, roll: 0}),
                s: clear({sx: 100, sy: 100, sz: 100})}[code];
        }
        if (e.shiftKey) {
            return {a: mesh ? null : () => popAt('add'),
                d: duplicate,
                h: mesh ? null : () => hide(true),
                n: meshTools.outside,
                t: () => setPlain(!plain),
                z: () => setWire(!wire)}[key];
        }
        const t = TOOLS.find(x => x[3] === key);
        if (t) {
            // With something picked, it follows the mouse right away
            return () => {
                setTool(t[0]);
                if (t[0] !== 'select') editor.startGrab(t[0]);
            };
        }
        const any = {'tab': toggleEdit,
            '.': () => editor.frame(),
            'home': () => editor.frame(),
            'z': () => setWire(!wire),
            'a': selecting.all,
            'b': () => editor.startBox(),
            'n': () => setTab('item'),
            'escape': selecting.none}[key];
        if (any) return any;
        if (!mesh) {
            return {f: () => editor.frame(),
                h: () => hide(false),
                x: removeParts,
                delete: removeParts,
                p: picks.some(p => p.kind === 'mesh') ? () => popAt('separate') : null,
                q: (model.sets || []).length ? () => setWheel(wheelFor()) : null}[key];
        }
        const m = MODES.find(x => x[2] === key);
        if (m) return () => setMode(m[0]);
        return {e: () => extrude(true),
            i: () => inset(true),
            k: loopCut,
            m: meshTools.merge,
            f: meshTools.fill,
            j: meshTools.connect,
            p: meshTools.separate,
            l: selecting.linked,
            o: () => setSoft(!soft),
            x: () => popAt('delete'),
            delete: meshTools.remove}[key];
    };
    const keyRef = useRef(null);
    keyRef.current = e => {
        const tag = e.target && e.target.tagName;
        if (!overRef.current || !editorRef.current || popup || tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
        if (['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) return;
        const action = actionFor(e);
        if (!action) return;
        e.preventDefault();
        e.stopPropagation();
        action();
    };
    useEffect(() => {
        const listen = e => keyRef.current(e);
        window.addEventListener('keydown', listen, true);
        return () => window.removeEventListener('keydown', listen, true);
    }, []);

    const textTool = (label, title, onClick, disabled, on) => (
        <button
            key={label}
            className={classNames(styles.textTool, {[styles.toolOn]: on})}
            disabled={disabled}
            title={title}
            onClick={onClick}
        >{label}</button>
    );
    const iconTool = (icon, title, on, onClick, disabled) => (
        <button
            key={title}
            className={classNames(styles.tool, {[styles.toolOn]: on})}
            disabled={disabled}
            title={title}
            onClick={onClick}
        ><Icon name={icon} /></button>
    );
    const menu = (label, items, columns) => (
        <Menu
            key={label}
            className={styles.textTool}
            columns={columns}
            items={items}
            label={label}
        />
    );

    return (
        <div
            className={styles.model}
            onPointerEnter={() => {
                overRef.current = true;
            }}
            onPointerMove={e => { // opened under the mouse: there's no "enter" then
                overRef.current = true;
                mouseRef.current = {x: e.clientX, y: e.clientY};
            }}
            onPointerLeave={() => {
                overRef.current = false;
            }}
        >
            <div className={styles.modelBar}>
                <select
                    className={styles.modeSelect}
                    title="Object Mode: whole parts. Edit Mode: points, edges and faces (Tab). Rig Mode: bones"
                    value={rig ? 'rig' : edit ? 'edit' : 'object'} // eslint-disable-line no-nested-ternary
                    onChange={e => {
                        const mode = e.target.value;
                        e.target.blur();
                        if (mode === 'rig') {
                            openRig();
                            return;
                        }
                        setRig(null);
                        if ((mode === 'edit') !== !!edit) toggleEdit();
                    }}
                >
                    <option value="object">{'Object Mode'}</option>
                    <option value="edit">{'Edit Mode'}</option>
                    <option value="rig">{'Rig Mode'}</option>
                </select>
                {mesh ? MODES.map(([id, label, key, icon]) =>
                    iconTool(icon, `${label} select (${key})`, edit.mode === id, () => setMode(id))) : null}
                <span className={styles.sep} />
                {menu('View', viewItems)}
                {rig ? null : menu('Select', selectItems)}
                {rig ? [menu('Ready-made', rigItems), menu('Bone', boneItems)] : null}
                {rig && bones.length ? textTool('Paint', 'Paint how much the picked bone bends the model (P)',
                    () => setRig(Object.assign({}, rig, {paint: !rig.paint})), false, rig.paint) : null}
                {rig ? null : mesh ? [ // eslint-disable-line no-nested-ternary
                    ['Mesh', 'mesh'], ['Vertex', 'vertex'], ['Edge', 'edge'], ['Face', 'face']]
                    .map(([label, k]) => menu(label, meshItems[k])) : [menu('Add', addItems, true), menu('Object', objectItems)]}
                <span className={styles.grow} />
                {note ? <span className={styles.busy}>{note}</span> : null}
                {iconTool('magnet', 'Snap (5 units, 15°)', snap, () => setSnap(!snap))}
                {rig ? null : iconTool('soft', 'Proportional editing: nearby points come along (O). The wheel changes how far.', soft,
                    () => setSoft(!soft))}
                {rig ? null : iconTool('mirror', 'Symmetry: model one side, the other follows', !!(symmetry && symmetry.on),
                    toggleSymmetry, !part)}
                <span className={styles.sep} />
                {iconTool('xray', 'X-ray (Alt+Z)', xray, () => setXray(!xray))}
                {iconTool('world', 'Wireframe (Z)', wire, () => setWire(!wire))}
                {iconTool('texture', 'Textures (Shift+T)', !plain, () => setPlain(!plain))}
                <span className={styles.sep} />
                {iconTool('undo', 'Undo (Ctrl+Z)', false, undo, !undoRef.current.length)}
                {iconTool('redo', 'Redo (Ctrl+Shift+Z)', false, redo, !redoRef.current.length)}
                <span className={styles.sep} />
                <Menu
                    className={styles.textTool}
                    label="Import"
                    title="Add a 3D model (or drop it here)"
                    items={[
                        {label: 'File…', hint: '.glb, .gltf, .fbx, .obj, .stl or .zip', onClick: () => fileRef.current.click()},
                        {label: 'Folder…',
                            hint: 'The model with its textures, animations, sounds and credits',
                            onClick: () => folderRef.current.click()}
                    ]}
                />
                <Menu
                    className={styles.textTool}
                    label="Export"
                    title="Save this model as a file"
                    items={[
                        {label: '.glb', hint: 'For Blender, game engines and Cozier. Keeps colors, textures, bones and animations.', onClick: () => exportFile('glb')},
                        {label: '.obj', onClick: () => exportFile('obj')},
                        {label: '.stl', hint: 'For 3D printing', onClick: () => exportFile('stl')}
                    ]}
                />
                <input
                    ref={fileRef}
                    type="file"
                    accept={`${ACCEPT},.mtl,.bin,image/*`}
                    multiple
                    hidden
                    onChange={e => {
                        importFiles(pickedFiles(e.target.files));
                        e.target.value = '';
                    }}
                />
                <input
                    ref={folderRef}
                    type="file"
                    webkitdirectory=""
                    hidden
                    onChange={e => {
                        importFiles(pickedFiles(e.target.files));
                        e.target.value = '';
                    }}
                />
                <input
                    ref={imageRef}
                    type="file"
                    accept={PICTURE_ACCEPT}
                    multiple
                    hidden
                    onChange={e => {
                        addImages(Array.from(e.target.files));
                        e.target.value = '';
                    }}
                />
                <input
                    ref={replaceRef}
                    type="file"
                    accept={PICTURE_ACCEPT}
                    hidden
                    onChange={e => {
                        replaceImage(e.target.files[0]);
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
                <div
                    className={styles.modelViewport}
                    onDragOver={e => {
                        if (Array.from(e.dataTransfer.types).includes('Files')) e.preventDefault();
                    }}
                    onDrop={onDrop}
                >
                    <div
                        ref={hostRef}
                        className={styles.canvasHost}
                    />
                    <div className={styles.shelf}>
                        {TOOLS.map(([id, icon, title]) => iconTool(icon, title, tool === id, () => setTool(id)))}
                        {mesh ? (
                            <React.Fragment>
                                <i className={styles.menuLine} />
                                {iconTool('extrude', 'Extrude (E)', false, () => extrude(false))}
                                {iconTool('inset', 'Inset (I)', false, () => inset(false))}
                                {iconTool('bevel', 'Bevel (Ctrl+B)', false, () => bevel(false))}
                                {iconTool('loopcut', 'Loop Cut (Ctrl+R)', false, loopCut)}
                            </React.Fragment>
                        ) : null}
                    </div>
                    {adjust && adjust.rev === model.rev ? (
                        <AdjustPanel
                            op={adjust.op}
                            values={adjust.values}
                            onChange={v => perform(adjust.op, v, true)}
                            onClose={() => setAdjust(null)}
                        />
                    ) : null}
                </div>
                {rig ? (
                    <div className={styles.partProps}>
                        {bones.length ? (
                            <BoneList
                                bones={bones}
                                picked={pickedBones}
                                onPick={pickBone}
                                onRename={(id, name) => commitRig(patchBones(model, {[id]: {name}}))}
                            />
                        ) : null}
                        <div className={styles.propBody}>
                            {bones.length ? null : (
                                <div className={styles.rigStart}>
                                    {rigItems.slice(1).map(item => textTool(item.label, 'Add these bones, sized to fit', item.onClick))}
                                    {textTool('One bone', 'Start with one and build on (E)', extrudeBone)}
                                </div>
                            )}
                            {rig.paint ? (
                                <BrushPanel
                                    brush={brush}
                                    onChange={setBrush}
                                />
                            ) : null}
                            {bone && !rig.paint ? (
                                <BonePanel
                                    bone={bone}
                                    model={model}
                                    onChange={next => commitRig(next)}
                                />
                            ) : null}
                            <SkinPanel
                                model={model}
                                toMesh={toMesh}
                                onAttach={() => commitRig(attachParts(model, model.parts.map(p => p.id)))}
                                onChange={next => commitRig(next)}
                            />
                        </div>
                    </div>
                ) : null}
                <div
                    className={styles.partProps}
                    hidden={!!rig}
                >
                    <Outliner
                        ghosts={helpersOf(model)}
                        parts={model.parts}
                        picked={sel}
                        sub={subOn ? meshPick : null}
                        subs={subLists}
                        onEdit={toggleEdit}
                        onMenu={(id, e) => api.current.openMenu(e.clientX, e.clientY, id)}
                        onSub={onSub}
                        onPatch={(ids, patch) => patchParts(Object.assign({}, ...ids.map(id => ({[id]: patch}))))}
                        onPick={(ids, adding) => pick(adding ? sel.filter(x => !ids.includes(x))
                            .concat(ids.every(id => sel.includes(id)) ? [] : ids) : ids)}
                        onRenameGroup={renameGroup}
                    />
                    <div className={styles.propTabs}>
                        {PROPERTY_TABS.map(([id, label]) => (
                            <button
                                key={id}
                                className={classNames(styles.viewTab, {[styles.viewOn]: tab === id})}
                                onClick={() => setTab(id)}
                            >{label}</button>
                        ))}
                    </div>
                    <div className={styles.propBody}>
                        {part ? null : <div className={styles.quiet}>{'Nothing picked'}</div>}
                        {!part && model.credit ? (
                            <Section title="Credits">
                                <div className={styles.credit}>{model.credit}</div>
                            </Section>
                        ) : null}
                        {part && tab === 'item' ? (
                            <React.Fragment>
                                {middle ? (
                                    <Row label="Median">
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
                                ) : null}
                                {edit ? null : (
                                    <PlacePanel
                                        part={part}
                                        set={patch => patchParts({[part.id]: patch})}
                                    />
                                )}
                                {mesh ? (
                                    <div className={styles.quiet}>
                                        {`${poly.count(mesh)} vertices · ${mesh.f.length} faces · ${edit.picked.size} picked`}
                                    </div>
                                ) : null}
                            </React.Fragment>
                        ) : null}
                        {tab === 'item' && (model.sets || []).length ? (
                            <Section title="Expressions">
                                {model.sets.map((s, i) => (
                                    <Row
                                        key={s.name}
                                        label={s.name}
                                    >
                                        <Select
                                            value={String(s.on)}
                                            options={s.items.map((it, k) => [String(k), it.name])}
                                            onChange={v => setChoice(i, Number(v))}
                                        />
                                        {textTool('Wheel', 'Expression wheel (Q)', () => setWheel(i))}
                                    </Row>
                                ))}
                            </Section>
                        ) : null}
                        {part && tab === 'modifiers' ? (
                            <ModifierList
                                part={part}
                                model={model}
                                onChange={changePart}
                                onNote={setNote}
                            />
                        ) : null}
                        {part && tab === 'material' && part.kind === 'mesh' ? (
                            <React.Fragment>
                                <div className={styles.propTitle}>
                                    {subOn ? `Texture: ${subOn.replace(/_/g, ' ')}` : 'Texture: every mesh'}
                                    {subOn ? textTool('Every mesh', 'Texture the whole model', () => setMeshPick(null)) : null}
                                </div>
                                <TexturePanel
                                    size={100}
                                    tex={subOn ? ((part.subs || {})[subOn] || {}).tex : part.tex}
                                    onChange={tex => (subOn ? subPatch(part, subOn, {tex}) : patchParts({[part.id]: {tex}}))}
                                    onError={setNote}
                                />
                            </React.Fragment>
                        ) : null}
                        {part && tab === 'material' && part.kind === 'image' ? (
                            <Section title="Image">
                                <Row label="Picture">
                                    <button
                                        className={styles.imageThumb}
                                        style={{backgroundImage: `url(${part.src})`}}
                                        title="Another picture"
                                        onClick={() => replaceRef.current.click()}
                                    />
                                    {textTool('Fit', 'Make it as tall as the picture is for its width',
                                        () => patchParts({[part.id]: {sy: Math.round(part.sx / (part.ratio || 1))}}))}
                                </Row>
                                <Row label="Opacity">
                                    <Slider
                                        min={5}
                                        max={100}
                                        step={5}
                                        value={part.opacity === undefined ? 100 : part.opacity}
                                        format={v => `${v}%`}
                                        onChange={v => eachPicked(() => ({opacity: v}))}
                                    />
                                </Row>
                                <Row label="Flip">
                                    {textTool('↔', 'Flip left and right', () => eachPicked(p => ({flipX: !p.flipX})))}
                                    {textTool('↕', 'Flip upside down', () => eachPicked(p => ({flipY: !p.flipY})))}
                                </Row>
                                <Row label="Lit">
                                    <Toggle
                                        value={!!part.lit}
                                        onChange={v => eachPicked(() => ({lit: v}))}
                                    />
                                </Row>
                                <Row label="In game">
                                    <Toggle
                                        value={part.inGame !== false}
                                        onChange={v => eachPicked(() => ({inGame: v}))}
                                    />
                                </Row>
                                <Row label="Pixel art">
                                    <Toggle
                                        value={!!part.pixel}
                                        onChange={v => eachPicked(() => ({pixel: v}))}
                                    />
                                </Row>
                            </Section>
                        ) : null}
                        {part && tab === 'material' && part.kind !== 'mesh' && part.kind !== 'image' ? (
                            <React.Fragment>
                                {mesh ? (
                                    <React.Fragment>
                                        <div className={styles.propTitle}>
                                            {sides.size ? `${sides.size} picked ${sides.size === 1 ? 'face' : 'faces'}` :
                                                'No faces picked'}
                                        </div>
                                        <ColorRow
                                            value={pickedColor || part.color}
                                            onChange={paint}
                                        >
                                            <Select
                                                value={sideLook.m || part.material}
                                                options={MATERIALS.map(m => [m, MATERIAL_NAMES[m]])}
                                                onChange={m => dressSides({m: m === part.material ? null : m})}
                                            />
                                            {pickedColor || sideLook.m ? textTool('Clear', 'Same color and material as the part',
                                                () => dressSides({c: null, m: null})) : null}
                                        </ColorRow>
                                    </React.Fragment>
                                ) : (
                                    <ColorRow
                                        value={part.color}
                                        onChange={color => eachPicked(() => ({color}))}
                                    >
                                        <Select
                                            value={part.material}
                                            options={MATERIALS.map(m => [m, MATERIAL_NAMES[m]])}
                                            onChange={material => eachPicked(() => ({material}))}
                                        />
                                    </ColorRow>
                                )}
                                <div className={styles.propTitle}>{mesh ? 'Texture of the picked faces' : 'Texture'}</div>
                                <TexturePanel
                                    size={tileFor(part)}
                                    tex={mesh ? sideLook.t : part.tex}
                                    onChange={tex => (mesh ? dressSides({t: tex}) : setTexture(tex))}
                                    onError={setNote}
                                />
                            </React.Fragment>
                        ) : null}
                        {tab === 'item' ? Object.keys(o.refs || {}).map(view => (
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
                        )) : null}
                    </div>
                </div>
            </div>
            {wheel !== null && (model.sets || [])[wheel] ? (
                <ExpressionWheel
                    set={model.sets[wheel]}
                    onClose={() => {
                        setWheel(null);
                        editorRef.current.previewSets(null);
                    }}
                    onPick={i => {
                        setChoice(wheel, i);
                        setWheel(null);
                    }}
                    onPreview={i => editorRef.current.previewSets({[model.sets[wheel].name]: i})}
                />
            ) : null}
            {popup ? (
                <MenuList
                    at={popup}
                    columns={popup.kind === 'add'}
                    items={popupItems[popup.kind]}
                    onClose={() => setPopup(null)}
                />
            ) : null}
        </div>
    );
};

ModelView.propTypes = {
    target: PropTypes.object.isRequired // eslint-disable-line react/forbid-prop-types
};

export default ModelView;
