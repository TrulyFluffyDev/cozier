/**
 * The side panels of the Model workspace: the list of parts, their place, how they look, and the little
 * panel that changes the last tool's numbers.
 */
import classNames from 'classnames';
import PropTypes from 'prop-types';
import React, {useRef, useState} from 'react';

import Icon from './icons.jsx';
import {NumberField, Row, Select, Slider, Toggle} from './fields.jsx';
import {PATTERNS, makeTexture, patternPreview, readPicture} from './textures';
import {SHAPES} from './state';
import styles from './engine.css';

const SHAPE_NAMES = {box: 'Cube',
    sphere: 'Sphere',
    cylinder: 'Cylinder',
    cone: 'Cone',
    capsule: 'Capsule',
    plane: 'Plane',
    torus: 'Torus',
    wedge: 'Ramp'};
const MATERIAL_NAMES = {soft: 'Soft', toon: 'Toon', shiny: 'Shiny', metal: 'Metal', glow: 'Glow', glass: 'Glass'};

/** Colors that look good together on low-poly models. */
const PALETTE = ['#f3f1ea', '#b9bec9', '#6d7585', '#2b303b', '#f6cfa8', '#d99a6c', '#9a5f3f', '#5a3a2a',
    '#e5484d', '#f2793d', '#f7c945', '#9ccc4f', '#3f9d5a', '#3fb8b0', '#4a86d8', '#7b61d1'];

const iconOf = p => ({mesh: 'library', poly: 'mesh', image: 'image'}[p.kind] || p.shape);

/* ---------- Outliner ---------- */

const Outliner = ({parts, picked, ghosts, subs, sub, onPick, onPatch, onEdit, onRenameGroup, onSub, onMenu}) => {
    const [naming, setNaming] = useState(null);
    const [closed, setClosed] = useState([]); // folded groups
    const nameInput = (name, rename) => (
        <input
            autoFocus
            className={styles.itemInput}
            defaultValue={name}
            onBlur={e => {
                const next = e.target.value.trim();
                setNaming(null);
                if (next && next !== name) rename(next);
            }}
            onKeyDown={e => {
                if (e.key === 'Enter') e.target.blur();
                if (e.key === 'Escape') {
                    e.target.value = name;
                    setNaming(null);
                }
            }}
        />
    );
    const adds = e => e.shiftKey || e.ctrlKey || e.metaKey;
    const partRow = p => (
        <div
            key={p.id}
            className={classNames(styles.item, {[styles.itemInside]: p.group,
                [styles.itemSelected]: picked.includes(p.id),
                [styles.itemOff]: (p.hidden || (ghosts && ghosts.has(p.id))) && !picked.includes(p.id)})}
            title={ghosts && ghosts.has(p.id) ? 'Only used by a Boolean modifier' : null}
            onClick={e => onPick([p.id], adds(e))}
            onContextMenu={e => {
                e.preventDefault();
                if (onMenu) onMenu(p.id, e);
            }}
            onDoubleClick={() => setNaming(p.id)}
        >
            {onEdit ? (
                <button
                    className={styles.itemTool}
                    title="Edit this mesh (Tab)"
                    onClick={e => {
                        e.stopPropagation();
                        onEdit(p.id);
                    }}
                ><Icon name={iconOf(p)} /></button>
            ) : <span className={styles.itemTool}><Icon name={iconOf(p)} /></span>}
            {naming === p.id ? nameInput(p.name, name => onPatch([p.id], {name})) : (
                <span className={styles.itemName}>{p.name}</span>
            )}
            {p.color ? (
                <i
                    className={styles.swatch}
                    style={{background: p.color}}
                />
            ) : null}
            <button
                className={styles.itemTool}
                title={p.hidden ? 'Show' : 'Hide (H)'}
                onClick={e => {
                    e.stopPropagation();
                    onPatch([p.id], {hidden: !p.hidden});
                }}
            ><Icon name={p.hidden ? 'eyeOff' : 'eye'} /></button>
        </div>
    );
    // The meshes inside an imported model, as they came in the file
    const subRows = p => ((subs && subs[p.id]) || []).map(key => {
        const own = (p.subs && p.subs[key]) || {};
        const act = what => e => {
            e.stopPropagation();
            onSub(p, key, what, e);
        };
        return (
            <div
                key={`${p.id}|${key}`}
                className={classNames(styles.item, styles.itemInside, {
                    [styles.itemSelected]: sub && sub.part === p.id && sub.key === key,
                    [styles.itemOff]: own.hidden})}
                title={key}
                onClick={act('pick')}
                onContextMenu={e => {
                    e.preventDefault();
                    act('menu')(e);
                }}
            >
                <span className={styles.itemTool}><Icon name="mesh" /></span>
                <span className={styles.itemName}>{key.replace(/_/g, ' ')}</span>
                <button
                    className={styles.itemTool}
                    title="Delete this mesh"
                    onClick={act('delete')}
                ><Icon name="trash" /></button>
                <button
                    className={styles.itemTool}
                    title={own.hidden ? 'Show' : 'Hide'}
                    onClick={act('hide')}
                ><Icon name={own.hidden ? 'eyeOff' : 'eye'} /></button>
            </div>
        );
    });
    const groupRow = (name, members) => {
        const ids = members.map(p => p.id);
        const hidden = members.every(p => p.hidden);
        const open = !closed.includes(name);
        return (
            <div
                key={`group ${name}`}
                className={classNames(styles.item, {[styles.itemSelected]: ids.every(id => picked.includes(id)),
                    [styles.itemOff]: hidden})}
                onClick={e => onPick(ids, adds(e))}
                onDoubleClick={() => setNaming(`group ${name}`)}
            >
                <button
                    className={styles.itemTool}
                    title={open ? 'Fold' : 'Unfold'}
                    onClick={e => {
                        e.stopPropagation();
                        setClosed(open ? closed.concat(name) : closed.filter(n => n !== name));
                    }}
                ><Icon name={open ? 'folderOpen' : 'folder'} /></button>
                {naming === `group ${name}` ? nameInput(name, next => onRenameGroup(name, next)) : (
                    <span className={styles.itemName}>{name}</span>
                )}
                <button
                    className={styles.itemTool}
                    title={hidden ? 'Show' : 'Hide (H)'}
                    onClick={e => {
                        e.stopPropagation();
                        onPatch(ids, {hidden: !hidden});
                    }}
                ><Icon name={hidden ? 'eyeOff' : 'eye'} /></button>
            </div>
        );
    };
    const rows = [];
    const groups = new Set();
    parts.forEach(p => {
        if (!p.group) {
            rows.push(partRow(p), ...subRows(p));
        } else if (!groups.has(p.group)) {
            groups.add(p.group);
            const members = parts.filter(x => x.group === p.group);
            rows.push(groupRow(p.group, members));
            if (!closed.includes(p.group)) members.forEach(m => rows.push(partRow(m), ...subRows(m)));
        }
    });
    return <div className={styles.outliner}>{rows}</div>;
};

Outliner.propTypes = {
    ghosts: PropTypes.instanceOf(Set),
    onEdit: PropTypes.func,
    onMenu: PropTypes.func,
    onPatch: PropTypes.func,
    onSub: PropTypes.func,
    onPick: PropTypes.func,
    onRenameGroup: PropTypes.func,
    parts: PropTypes.array, // eslint-disable-line react/forbid-prop-types
    sub: PropTypes.shape({part: PropTypes.string, key: PropTypes.string}),
    subs: PropTypes.object, // eslint-disable-line react/forbid-prop-types
    picked: PropTypes.arrayOf(PropTypes.string)
};

/* ---------- Place and size ---------- */

const PlacePanel = ({part, set}) => (
    <React.Fragment>
        <Row label="Location">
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
        <Row label="Scale %">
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
        {part.kind === 'shape' ? (
            <Row label="Shape">
                <Select
                    value={part.shape}
                    options={SHAPES.map(s => [s, SHAPE_NAMES[s]])}
                    onChange={v => set({shape: v})}
                />
            </Row>
        ) : null}
        {part.kind === 'poly' ? (
            <Row label="Smooth">
                <Toggle
                    value={!!part.smooth}
                    onChange={v => set({smooth: v})}
                />
            </Row>
        ) : null}
    </React.Fragment>
);

PlacePanel.propTypes = {
    part: PropTypes.object.isRequired, // eslint-disable-line react/forbid-prop-types
    set: PropTypes.func.isRequired
};

/* ---------- Color and texture ---------- */

const ColorRow = ({value, onChange, children}) => (
    <React.Fragment>
        <Row label="Color">
            <input
                className={styles.color}
                type="color"
                value={value}
                onChange={e => onChange(e.target.value)}
            />
            {children}
        </Row>
        <div className={styles.swatches}>
            {PALETTE.map(c => (
                <button
                    key={c}
                    className={classNames({[styles.swatchOn]: c === value})}
                    style={{background: c}}
                    title={c}
                    onClick={() => onChange(c)}
                />
            ))}
        </div>
    </React.Fragment>
);

ColorRow.propTypes = {
    children: PropTypes.node,
    onChange: PropTypes.func,
    value: PropTypes.string
};

/** Pick a pattern or your own picture: one click, and it wraps around by itself. */
const TexturePanel = ({tex, size, onChange, onError}) => {
    const fileRef = useRef(null);
    const patch = p => onChange(Object.assign({}, tex, p));
    const keep = tex ? {size: tex.size, turn: tex.turn} : {size: size || 100};
    const addPicture = async file => {
        if (!file) return;
        try {
            const {src, small} = await readPicture(file);
            onChange(makeTexture(Object.assign({}, keep, {kind: 'picture', src, pixel: small, fit: 'stretch'})));
        } catch (e) {
            onError('That picture can\'t be read.');
        }
    };
    return (
        <React.Fragment>
            <div className={styles.texGrid}>
                <button
                    className={classNames(styles.texNone, {[styles.swatchOn]: !tex})}
                    title="No texture"
                    onClick={() => onChange(null)}
                />
                {Object.keys(PATTERNS).map(kind => (
                    <button
                        key={kind}
                        className={classNames({[styles.swatchOn]: tex && tex.kind === kind})}
                        style={{backgroundImage: `url(${patternPreview(kind)})`}}
                        title={PATTERNS[kind].name}
                        onClick={() => onChange(makeTexture(Object.assign({}, keep, {kind})))}
                    />
                ))}
                <button
                    className={classNames({[styles.swatchOn]: tex && tex.kind === 'picture'})}
                    style={tex && tex.src ? {backgroundImage: `url(${tex.src})`} : null}
                    title="Your own picture (or drop one on the model)"
                    onClick={() => fileRef.current.click()}
                >{tex && tex.src ? null : <Icon name="plus" />}</button>
            </div>
            <input
                ref={fileRef}
                type="file"
                accept="image/*"
                hidden
                onChange={e => {
                    addPicture(e.target.files[0]);
                    e.target.value = '';
                }}
            />
            {tex ? (
                <React.Fragment>
                    <Row label="Fit">
                        <Select
                            value={tex.fit}
                            options={[['tile', 'Repeat'], ['stretch', 'Fill each side']]}
                            onChange={v => patch({fit: v})}
                        />
                    </Row>
                    {tex.fit === 'tile' ? (
                        <Row label="Size">
                            <Slider
                                min={10}
                                max={400}
                                step={5}
                                value={tex.size}
                                onChange={v => patch({size: v})}
                            />
                        </Row>
                    ) : null}
                    <Row label="Turn">
                        <Slider
                            min={0}
                            max={345}
                            step={15}
                            value={tex.turn}
                            format={v => `${v}°`}
                            onChange={v => patch({turn: v})}
                        />
                    </Row>
                    <Row label="Pixel art">
                        <Toggle
                            value={!!tex.pixel}
                            onChange={v => patch({pixel: v})}
                        />
                    </Row>
                </React.Fragment>
            ) : null}
        </React.Fragment>
    );
};

TexturePanel.propTypes = {
    onChange: PropTypes.func.isRequired,
    onError: PropTypes.func,
    size: PropTypes.number, // how big a tile starts out
    tex: PropTypes.object // eslint-disable-line react/forbid-prop-types
};

/* ---------- "Adjust last operation" ---------- */

const AdjustPanel = ({op, values, onChange, onClose}) => (
    <div className={styles.adjust}>
        <div className={styles.adjustHead}>
            <span className={styles.itemName}>{op.name}</span>
            <button
                className={styles.iconButton}
                title="Close"
                onClick={onClose}
            >{'×'}</button>
        </div>
        {op.fields.map(([key, label, min, max, step]) => (
            <Row
                key={key}
                label={label}
            >
                <Slider
                    min={Math.min(min, values[key])}
                    max={Math.max(max, values[key])}
                    step={step}
                    value={values[key]}
                    format={v => Math.round(v * 100) / 100}
                    onChange={v => onChange(Object.assign({}, values, {[key]: v}))}
                />
            </Row>
        ))}
    </div>
);

AdjustPanel.propTypes = {
    onChange: PropTypes.func,
    onClose: PropTypes.func,
    op: PropTypes.object, // eslint-disable-line react/forbid-prop-types
    values: PropTypes.object // eslint-disable-line react/forbid-prop-types
};

/** A tile size that shows a pattern a couple of times on a part. */
const tileFor = part => {
    const [min, max] = [[0, 0, 0], [0, 0, 0]];
    if (part.mesh) {
        part.mesh.v.forEach((v, i) => {
            min[i % 3] = Math.min(min[i % 3], v);
            max[i % 3] = Math.max(max[i % 3], v);
        });
    }
    const big = Math.max(...['sx', 'sy', 'sz'].map((k, i) => (part.mesh ? max[i] - min[i] : 100) * part[k] / 100));
    return Math.max(10, Math.min(400, Math.round(big / 10) * 5));
};

export {AdjustPanel, ColorRow, MATERIAL_NAMES, Outliner, PlacePanel, SHAPE_NAMES, TexturePanel, iconOf, tileFor};
