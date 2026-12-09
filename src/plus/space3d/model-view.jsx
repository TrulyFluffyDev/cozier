/**
 * Model workspace for a 3D object: build it from parts (shapes and imported meshes), place them
 * with handles or numbers, color them, and import/export .glb/.gltf/.obj.
 */
import classNames from 'classnames';
import PropTypes from 'prop-types';
import React, {useEffect, useRef, useState} from 'react';

import Icon from './icons.jsx';
import ModelEditor from './model-editor';
import {NumberField, Row, Section, Select} from './fields.jsx';
import {copyPart, exportGlb, hasModel, importModelFile, makePart, modelFromObject} from './model';
import {MATERIALS, SHAPES, print, touch} from './state';
import downloadBlob from '../../lib/download-blob';
import styles from './engine.css';

const SHAPE_NAMES = {box: 'Cube', sphere: 'Sphere', cylinder: 'Cylinder', cone: 'Cone', capsule: 'Capsule',
    plane: 'Plane', torus: 'Ring', wedge: 'Ramp'};
const MATERIAL_NAMES = {soft: 'Soft', toon: 'Toon', shiny: 'Shiny', metal: 'Metal', glow: 'Glow', glass: 'Glass'};

const TOOLS = [
    ['select', 'select', 'Pick (Q)', 'q'],
    ['move', 'move', 'Move (W)', 'w'],
    ['rotate', 'rotate', 'Rotate (E)', 'e'],
    ['scale', 'scale', 'Scale (R)', 'r']
];

const HISTORY = 60;

const ModelView = ({target}) => {
    const hostRef = useRef(null);
    const editorRef = useRef(null);
    const fileRef = useRef(null);
    const undoRef = useRef([]);
    const [selected, setSelected] = useState(null);
    const [tool, setTool] = useState('move');
    const [snap, setSnap] = useState(false);
    const [, setRev] = useState(0);
    const [busy, setBusy] = useState('');
    const derivedRef = useRef(null);
    const api = useRef({});
    const o = target.cozier3d;
    // A plain shape shows as a one-part model (kept stable so it can be picked) until you change it
    const plainKey = [target.id, o.shape, o.color, o.material].join('|');
    if (!hasModel(o) && (!derivedRef.current || derivedRef.current.key !== plainKey)) {
        derivedRef.current = {key: plainKey, model: modelFromObject(o)};
    }
    const model = hasModel(o) ? o.model : derivedRef.current.model;
    const part = model.parts.find(p => p.id === selected) || null;

    /** Save a new model on the object: re-measure, bump the revision, redraw everywhere. */
    const commit = (next, {remember = true} = {}) => {
        if (remember) {
            undoRef.current.push(JSON.stringify(hasModel(o) ? o.model : null));
            if (undoRef.current.length > HISTORY) undoRef.current.shift();
        }
        const editor = editorRef.current;
        const draft = Object.assign({}, next, {rev: (model.rev || 0) + 1});
        o.model = draft;
        if (editor) {
            editor.setModel(draft, selected);
            const b = editor.bounds();
            draft.size = b.size;
            draft.center = b.center;
        }
        setRev(r => r + 1);
        touch();
    };

    const updatePart = (id, patch, opts) => {
        commit(Object.assign({}, model, {parts: model.parts.map(p => (p.id === id ? Object.assign({}, p, patch) : p))}),
            opts);
    };

    api.current = {updatePart, model};

    // Viewport
    useEffect(() => {
        const editor = new ModelEditor(hostRef.current, {
            onSelect: id => setSelected(id),
            onChange: (id, patch, final) => {
                // While dragging: show the numbers live; on release: save it
                const now = api.current;
                const p = now.model.parts.find(x => x.id === id);
                if (!p) return;
                if (final) now.updatePart(id, patch);
                else setRev(r => r + 1);
            }
        });
        editorRef.current = editor;
        editor.setModel(model, selected);
        editor.setTool(tool);
        editor.frame();
        return () => {
            editor.dispose();
            editorRef.current = null;
        };
    }, [target.id]);

    useEffect(() => {
        setSelected(null);
        undoRef.current = [];
    }, [target.id]);

    useEffect(() => {
        if (editorRef.current) editorRef.current.select(selected);
    }, [selected]);

    useEffect(() => {
        if (editorRef.current) editorRef.current.setTool(tool);
    }, [tool]);

    useEffect(() => {
        if (editorRef.current) editorRef.current.setSnap(snap);
    }, [snap]);

    const addShape = shape => {
        const p = makePart(shape, {x: 0, y: 0, z: 0, color: part ? part.color : o.color});
        if (part) p.y = part.y + (part.sy / 2) + 50;
        commit(Object.assign({}, model, {parts: model.parts.concat(p)}));
        setSelected(p.id);
    };

    const duplicate = () => {
        if (!part) return;
        const p = copyPart(part, {name: `${part.name} copy`, x: part.x + 25});
        commit(Object.assign({}, model, {parts: model.parts.concat(p)}));
        setSelected(p.id);
    };

    const mirror = () => {
        if (!part) return;
        const p = copyPart(part, {name: `${part.name} mirror`, x: -part.x, yaw: -part.yaw, roll: -part.roll});
        commit(Object.assign({}, model, {parts: model.parts.concat(p)}));
        setSelected(p.id);
    };

    const remove = () => {
        if (!part) return;
        commit(Object.assign({}, model, {parts: model.parts.filter(p => p.id !== part.id)}));
        setSelected(null);
    };

    const undo = () => {
        const prev = undoRef.current.pop();
        if (prev === undefined) return;
        const restored = JSON.parse(prev);
        if (restored) {
            commit(restored, {remember: false});
        } else {
            delete o.model;
            if (editorRef.current) editorRef.current.setModel(modelFromObject(o), null);
            setRev(r => r + 1);
            touch();
        }
    };

    const backToShape = () => {
        undoRef.current.push(JSON.stringify(o.model));
        delete o.model;
        setSelected(null);
        derivedRef.current = null;
        if (editorRef.current) editorRef.current.setModel(modelFromObject(o), null);
        setRev(r => r + 1);
        touch();
    };

    const importFile = async file => {
        if (!file) return;
        setBusy(`Importing ${file.name}…`);
        try {
            const p = await importModelFile(file);
            commit(Object.assign({}, model, {parts: model.parts.concat(p)}));
            setSelected(p.id);
            setTimeout(() => editorRef.current && editorRef.current.frame(), 50);
            print(`Imported ${file.name}`);
        } catch (e) {
            print(`Couldn't import ${file.name}: ${e.message || e}`);
        }
        setBusy('');
    };

    const exportFile = async () => {
        const editor = editorRef.current;
        if (!editor) return;
        setBusy('Exporting…');
        try {
            downloadBlob(`${target.sprite.name}.glb`, await exportGlb(editor.exportable()));
        } catch (e) {
            print(`Couldn't export: ${e.message || e}`);
        }
        setBusy('');
    };

    // Shortcuts while the pointer is over the workspace
    const onKeyDown = e => {
        if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
        const key = e.key.toLowerCase();
        const mod = e.ctrlKey || e.metaKey;
        if (mod && key === 'z') {
            e.preventDefault();
            undo();
        } else if (mod && key === 'd') {
            e.preventDefault();
            duplicate();
        } else if (key === 'delete' || key === 'backspace') {
            e.preventDefault();
            remove();
        } else if (key === 'f') {
            if (editorRef.current) editorRef.current.frame();
        } else if (key === 'm') {
            mirror();
        } else {
            const t = TOOLS.find(x => x[3] === key);
            if (t && !mod) setTool(t[0]);
        }
    };

    const set = patch => {
        if (!part) return;
        updatePart(part.id, patch);
        if (editorRef.current) editorRef.current.movePart(Object.assign({}, part, patch));
    };

    return (
        <div
            className={styles.model}
            tabIndex={-1}
            onKeyDown={onKeyDown}
        >
            <div className={styles.modelBar}>
                <div className={styles.barGroup}>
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
                </div>
                <div className={styles.barGroup}>
                    {SHAPES.map(shape => (
                        <button
                            key={shape}
                            className={styles.tool}
                            title={`Add ${SHAPE_NAMES[shape].toLowerCase()}`}
                            onClick={() => addShape(shape)}
                        ><Icon name={shape} /></button>
                    ))}
                </div>
                <div className={styles.barGroup}>
                    <button
                        className={styles.tool}
                        title="Duplicate (Ctrl+D)"
                        disabled={!part}
                        onClick={duplicate}
                    ><Icon name="copy" /></button>
                    <button
                        className={styles.textTool}
                        title="Mirror a copy across X (M)"
                        disabled={!part}
                        onClick={mirror}
                    >{'Mirror'}</button>
                    <button
                        className={styles.tool}
                        title="Delete (Del)"
                        disabled={!part}
                        onClick={remove}
                    ><Icon name="trash" /></button>
                    <button
                        className={styles.textTool}
                        title="Undo (Ctrl+Z)"
                        disabled={!undoRef.current.length}
                        onClick={undo}
                    >{'Undo'}</button>
                </div>
                <div className={classNames(styles.barGroup, styles.barGroupEnd)}>
                    {busy ? <span className={styles.busy}>{busy}</span> : null}
                    <button
                        className={styles.textTool}
                        title="Add a .glb, .gltf or .obj model as a part"
                        onClick={() => fileRef.current.click()}
                    >{'Import'}</button>
                    <button
                        className={styles.textTool}
                        title="Save this model as a .glb file"
                        onClick={exportFile}
                    >{'Export .glb'}</button>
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
            </div>
            <div className={styles.modelBody}>
                <div className={styles.parts}>
                    <div className={styles.partsHead}>
                        <span className={styles.dockTitle}>{'Parts'}</span>
                        <span className={styles.count}>{model.parts.length}</span>
                    </div>
                    <div className={styles.partList}>
                        {model.parts.map(p => (
                            <div
                                key={p.id}
                                className={classNames(styles.item, {[styles.itemSelected]: p.id === selected})}
                                onClick={() => setSelected(p.id)}
                            >
                                <span className={styles.itemIcon}>
                                    <Icon name={p.kind === 'mesh' ? 'library' : p.shape} />
                                </span>
                                <span className={styles.itemName}>{p.name}</span>
                                {p.kind === 'mesh' ? null : (
                                    <i
                                        className={styles.swatch}
                                        style={{background: p.color}}
                                    />
                                )}
                            </div>
                        ))}
                    </div>
                    {hasModel(o) ? (
                        <button
                            className={styles.partsReset}
                            title="Drop the model and go back to one simple shape"
                            onClick={backToShape}
                        >{'Back to a simple shape'}</button>
                    ) : null}
                </div>
                <div
                    ref={hostRef}
                    className={styles.modelViewport}
                >
                    <div className={styles.hint}>
                        {'Click a part to pick it · W E R move, rotate, scale · F frame · M mirror · Ctrl+Z undo'}
                    </div>
                </div>
                <div className={styles.partProps}>
                    {part ? (
                        <React.Fragment>
                            <div className={styles.partsHead}>
                                <input
                                    className={styles.nameInput}
                                    value={part.name}
                                    onChange={e => updatePart(part.id, {name: e.target.value}, {remember: false})}
                                />
                            </div>
                            <Section title="Transform">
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
                                    {[['pitch', 'x', 'X'], ['yaw', 'y', 'Y'], ['roll', 'z', 'Z']].map(([k, a, l]) => (
                                        <NumberField
                                            key={k}
                                            axis={a}
                                            label={l}
                                            step={5}
                                            value={part[k]}
                                            onChange={v => set({[k]: v})}
                                        />
                                    ))}
                                </Row>
                                <Row label="Size %">
                                    {['sx', 'sy', 'sz'].map((k, i) => (
                                        <NumberField
                                            key={k}
                                            axis={['x', 'y', 'z'][i]}
                                            label={['X', 'Y', 'Z'][i]}
                                            value={part[k]}
                                            onChange={v => set({[k]: Math.max(1, v)})}
                                        />
                                    ))}
                                </Row>
                            </Section>
                            {part.kind === 'mesh' ? (
                                <Section title="Imported model">
                                    <div className={styles.note}>
                                        {'Keeps the colors and materials from its file.'}
                                    </div>
                                </Section>
                            ) : (
                                <Section title="Look">
                                    <Row label="Shape">
                                        <Select
                                            value={part.shape}
                                            options={SHAPES.map(s => [s, SHAPE_NAMES[s]])}
                                            onChange={v => updatePart(part.id, {shape: v})}
                                        />
                                    </Row>
                                    <Row label="Color">
                                        <input
                                            className={styles.color}
                                            type="color"
                                            value={part.color}
                                            onChange={e => updatePart(part.id, {color: e.target.value})}
                                        />
                                        <Select
                                            value={part.material}
                                            options={MATERIALS.map(m => [m, MATERIAL_NAMES[m]])}
                                            onChange={v => updatePart(part.id, {material: v})}
                                        />
                                    </Row>
                                </Section>
                            )}
                        </React.Fragment>
                    ) : (
                        <div className={styles.note}>
                            {'Pick a part to change it, or add shapes from the bar above. ' +
                                'Import .glb, .gltf or .obj models to use them as parts.'}
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
};

ModelView.propTypes = {
    target: PropTypes.object.isRequired // eslint-disable-line react/forbid-prop-types
};

export default ModelView;
