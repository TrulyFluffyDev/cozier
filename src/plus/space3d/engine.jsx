/**
 * The 3D editor: Scene tree on the left, the Scene view (or Game / Code / Model / Sounds / Particles) in the
 * middle, the selected thing's settings on the right and a one-line Output at the bottom. The Game view is
 * the stage itself, with the world behind it and 2D sprites on top as the HUD.
 *
 * Every piece is a direct child of the editor grid, so the Scratch tabs (and the blocks
 * workspace inside them) stay mounted exactly where they were.
 */
import classNames from 'classnames';
import PropTypes from 'prop-types';
import React, {useEffect, useRef, useState} from 'react';
import {connect} from 'react-redux';

import Icon from './icons.jsx';
import Menu, {MenuList} from './menu.jsx';
import {NumberField, Row, Slider, Toggle, Select, Section} from './fields.jsx';
import EditorView from './editor-view';
import {start as startRenderer} from './render';
import Splitters from './splitters.jsx';
import ModelView from './model-view.jsx';
import AnimateView from './animate-view.jsx';
import LightingView from './lighting-view.jsx';
import PanelGuard from './panel-guard.jsx';
import SpriteBar, {is2D, isFlat} from './sprite-bar.jsx';
import {TexturePanel} from './model-panels.jsx';
import {hasModel} from './model';
import {ACCEPT, FORMATS} from './import-model';
import {droppedFiles, hasFiles, pickedFiles} from './gather-files';
import {importFiles} from './place-models';
import {FACES} from './flat';
import {colliderOf} from './collide';
import {PINS, editHud, isPinned, pinTo} from './hud';
import {AnchorGrid} from '../components/anchor-picker.jsx';
import downloadBlob from '../../lib/download-blob';
import DragConstants from '../../lib/drag-constants';
import DropAreaHOC from '../../lib/drop-area-hoc.jsx';
import {fetchSprite} from '../../lib/backpack-api';
import {
    BODIES, CAMERA_MODES, HITBOX_SHAPES, MATERIALS, PREFABS, SHAPES, addFolder, addHudSprite, addObject, addPrefab,
    clearLog, getFolders, getLog, getShowHitboxes, getSpace, getVersion, getWorld, isPlaying, makeFlat, makeObject,
    normalizeHitbox, print, putInFolder, removeFolder, renameFolder, setLibrarySprites, setShowHitboxes, chooseSpace,
    subscribe, touch, updateObject, updateWorld
} from './state';
import {setState, usePlusState} from '../store';
import {activateTab} from '../../reducers/editor-tab';
import {openSpriteLibrary} from '../../reducers/modals';
import {setFullScreen} from '../../reducers/mode';
import styles from './engine.css';

/* ---------- Object files ---------- */

/** Save one object (scripts, sounds and its 3D data) as a .sprite3 file. */
const exportObject = (vm, target) => vm.exportSprite(target.id)
    .then(blob => downloadBlob(`${target.sprite.name}.sprite3`, blob));

const useStore = () => {
    const [, set] = useState(0);
    useEffect(() => subscribe(() => set(getVersion())), []);
};

/** Re-render on an interval (live values while the game runs). */
const useTick = ms => {
    const [, set] = useState(0);
    useEffect(() => {
        if (!ms) return;
        const id = setInterval(() => set(n => n + 1), ms);
        return () => clearInterval(id);
    }, [ms]);
};

const SHAPE_LABELS = {box: 'Cube',
    sphere: 'Sphere',
    cylinder: 'Cylinder',
    cone: 'Cone',
    capsule: 'Capsule',
    plane: 'Plane',
    torus: 'Ring',
    wedge: 'Ramp'};
const MATERIAL_LABELS = {soft: 'Soft', toon: 'Toon', shiny: 'Shiny', metal: 'Metal', glow: 'Glow', glass: 'Glass'};
const BODY_LABELS = {
    none: ['No physics', 'Just there to look at. Nothing touches it.'],
    solid: ['Solid', 'Stays put and blocks things: ground, walls, crates.'],
    dynamic: ['Dynamic', 'Falls, bounces and slides. Push it with blocks.'],
    character: ['Character', 'Falls and walks into walls. Move it with blocks.'],
    zone: ['Zone', 'Blocks nothing, but knows when things touch it.']
};
const CAMERA_LABELS = {'follow': 'Follow behind',
    'top-down': 'Look down at',
    'eyes': 'First person',
    'free': 'Free'};
const PREFAB_ICONS = {player: 'person',
    coin: 'coin',
    wall: 'wall',
    platform: 'platform',
    ramp: 'wedge',
    zone: 'zone'};

const VIEWS = [
    {id: 'scene', label: 'Scene'},
    {id: 'game', label: 'Game'},
    {id: 0, label: 'Code'},
    {id: 'model', label: 'Model'},
    {id: 'animate', label: 'Animate'},
    {id: 'lighting', label: 'Lighting'},
    {id: 1, label: '2D Sprites'},
    {id: 2, label: 'Sounds'},
    {id: 3, label: 'Particles'}
];

const round = v => Math.round(v * 100) / 100;

/* ---------- Scene tree ---------- */

const DRAGGED = 'text/x-cozier-item'; // a sprite dragged to a folder or the backpack
const PackDrop = DropAreaHOC([DragConstants.BACKPACK_SPRITE])(({containerRef}) => (
    <div
        className={styles.packDrop}
        ref={containerRef}
    />
));

const TreeItem = ({icon, name, selected, visible, onSelect, onRename, onToggle, onCode, onDelete,
    hasCode, inside, dragId, onDropItem, startNamed}) => {
    const [editing, setEditing] = useState(!!startNamed);
    const [over, setOver] = useState(false);
    return (
        <div
            className={classNames(styles.item, {[styles.itemSelected]: selected,
                [styles.itemInside]: inside,
                [styles.itemOver]: over})}
            draggable={!!dragId && !editing}
            onClick={onSelect}
            onDoubleClick={() => onRename && setEditing(true)}
            onDragStart={e => e.dataTransfer.setData(DRAGGED, dragId)}
            onDragOver={e => {
                if (!onDropItem || !Array.from(e.dataTransfer.types).includes(DRAGGED)) return;
                e.preventDefault();
                setOver(true);
            }}
            onDragLeave={() => setOver(false)}
            onDrop={e => {
                setOver(false);
                const id = onDropItem && e.dataTransfer.getData(DRAGGED);
                if (!id) return;
                e.preventDefault();
                e.stopPropagation();
                onDropItem(id);
            }}
        >
            <Icon
                name={icon}
                className={styles.itemIcon}
            />
            {editing ? (
                <input
                    className={styles.itemInput}
                    autoFocus
                    defaultValue={name}
                    onBlur={e => {
                        setEditing(false);
                        if (e.target.value.trim() && e.target.value !== name) onRename(e.target.value.trim());
                    }}
                    onKeyDown={e => {
                        if (e.key === 'Enter') e.target.blur();
                        if (e.key === 'Escape') setEditing(false);
                    }}
                />
            ) : <span className={styles.itemName}>{name}</span>}
            <span className={styles.itemTools}>
                {hasCode ? (
                    <button
                        className={styles.itemTool}
                        title="Open its code"
                        onClick={e => {
                            e.stopPropagation();
                            onCode();
                        }}
                    ><Icon name="code" /></button>
                ) : null}
                {onDelete ? (
                    <button
                        className={classNames(styles.itemTool, styles.itemHover)}
                        title="Delete"
                        onClick={e => {
                            e.stopPropagation();
                            onDelete();
                        }}
                    ><Icon name="trash" /></button>
                ) : null}
                {onToggle ? (
                    <button
                        className={classNames(styles.itemTool, {[styles.itemOff]: !visible})}
                        title={visible ? 'Hide' : 'Show'}
                        onClick={e => {
                            e.stopPropagation();
                            onToggle();
                        }}
                    ><Icon name={visible ? 'eye' : 'eyeOff'} /></button>
                ) : null}
            </span>
        </div>
    );
};

TreeItem.propTypes = {
    dragId: PropTypes.string,
    hasCode: PropTypes.bool,
    icon: PropTypes.string,
    inside: PropTypes.bool,
    name: PropTypes.string,
    onCode: PropTypes.func,
    onDelete: PropTypes.func,
    onDropItem: PropTypes.func,
    onRename: PropTypes.func,
    onSelect: PropTypes.func,
    onToggle: PropTypes.func,
    selected: PropTypes.bool,
    startNamed: PropTypes.bool,
    visible: PropTypes.bool
};

const hasScripts = t => Object.values(t.blocks._blocks).some(b => b.topLevel && !b.shadow);

/** Pick something. 2D sprites only show in the Game view and objects in the Scene view, so go there. */
const selectTarget = (vm, t, view, focus = null) => {
    vm.setEditingTarget(t.id);
    const next = {engineFocus: focus};
    if (!isPlaying()) {
        if (!t.isStage && !t.cozier3d && (view === 'scene' || view === 'model' || view === 'animate')) next.engineView = 'game';
        if ((t.isStage || t.cozier3d) && view === 'game') next.engineView = 'scene';
    }
    setState(next);
};

const FILTER_FROM = 12; // show the search box once there are this many sprites

const closed = new Set(); // folders that are closed, until the page reloads

const SceneDock = ({vm, focus, view, onOpenCode, onOpenLibrary, onOpenLooks, viewRef}) => {
    const [filter, setFilter] = useState('');
    const [newFolder, setNewFolder] = useState(null);
    const [, setOpened] = useState(0);
    const fileRef = useRef(null);
    const folderRef = useRef(null);
    const stage = vm.runtime.getTargetForStage();
    const editing = vm.editingTarget;
    const sprites = vm.runtime.targets.filter(t => t.isOriginal && !t.isStage);
    const searching = sprites.length >= FILTER_FROM;
    const match = t => !searching || t.sprite.name.toLowerCase().includes(filter.toLowerCase());
    const folders = getFolders();
    const loose = t => match(t) && (!t.cozierFolder || (searching && filter));
    const objects = sprites.filter(t => t.cozier3d && loose(t));
    const hud = sprites.filter(t => !t.cozier3d && loose(t));
    const moveTo = folder => id => putInFolder(vm.runtime.getTargetById(id), folder);
    const item = t => (
        <TreeItem
            key={t.id}
            dragId={t.id}
            inside={!!t.cozierFolder}
            onDropItem={folders.length ? moveTo(t.cozierFolder) : null}
            hasCode={hasScripts(t)}
            icon={t.cozier3d ? t.cozier3d.shape : 'hud'}
            name={t.sprite.name}
            selected={editing === t && !focus}
            visible={t.visible}
            onCode={() => {
                selectTarget(vm, t, view);
                onOpenCode();
            }}
            onDelete={() => vm.deleteSprite(t.id)}
            onRename={name => vm.renameSprite(t.id, name)}
            onSelect={() => selectTarget(vm, t, view)}
            onToggle={() => {
                t.setVisible(!t.visible);
                touch();
            }}
        />
    );
    const showAll = (list, on) => {
        list.forEach(t => t.setVisible(on));
        touch();
    };
    const folder = name => {
        const inside = sprites.filter(t => t.cozierFolder === name);
        const shown = inside.some(t => t.visible);
        const isClosed = closed.has(name);
        return (
            <React.Fragment key={name}>
                <TreeItem
                    icon={isClosed ? 'folder' : 'open'}
                    name={name}
                    startNamed={name === newFolder}
                    visible={shown || !inside.length}
                    onDelete={() => removeFolder(vm.runtime, name)}
                    onDropItem={moveTo(name)}
                    onRename={to => renameFolder(vm.runtime, name, to)}
                    onSelect={() => {
                        if (!closed.delete(name)) closed.add(name);
                        setOpened(n => n + 1);
                    }}
                    onToggle={() => showAll(inside, !shown)}
                />
                {isClosed ? null : inside.map(item)}
            </React.Fragment>
        );
    };
    const add = kind => {
        const p = viewRef.current ? viewRef.current.dropPoint() : [0, 0, 0];
        if (PREFABS[kind]) {
            addPrefab(vm, kind, {x: p[0], z: p[2]});
        } else {
            addObject(vm, SHAPE_LABELS[kind], {shape: kind, x: p[0], y: 50, z: p[2]});
        }
        if (view !== 'scene') setState({engineView: 'scene', engineFocus: null});
    };
    const addHud = kind => addHudSprite(vm, kind).then(() => {
        setState({engineView: 'game', engineFocus: null});
        if (kind === 'paint') onOpenLooks();
    });
    const openLibrary = where => () => {
        setLibrarySprites(where);
        onOpenLibrary();
    };
    const draggable = kind => e => {
        e.dataTransfer.setData('text/x-cozier3d', kind);
        e.dataTransfer.effectAllowed = 'copy';
    };
    return (
        <div
            className={classNames(styles.dock, styles.left)}
            data-engine-left
        >
            <div className={styles.dockHead}>
                {searching ? (
                    <input
                        className={styles.filter}
                        placeholder="Find"
                        value={filter}
                        onChange={e => setFilter(e.target.value)}
                    />
                ) : <span className={styles.grow} />}
                <Menu
                    columns
                    icon="plus"
                    title="Add something (click, or drag into the scene)"
                    items={[
                        {title: 'Shapes'},
                        ...SHAPES.map(k => ({label: SHAPE_LABELS[k],
                            icon: k,
                            onClick: () => add(k),
                            drag: draggable(k)})),
                        {title: 'Ready-made'},
                        ...Object.keys(PREFABS).map(k => ({label: PREFABS[k].name,
                            icon: PREFAB_ICONS[k],
                            hint: PREFABS[k].scripts ? 'Comes with starter code' : '',
                            onClick: () => add(k),
                            drag: draggable(k)})),
                        {title: '2D'},
                        {label: 'Paint a sprite',
                            icon: 'sprite',
                            hint: 'Stands in the world like a paper cutout (2.5D)',
                            onClick: () => addHudSprite(vm, 'paint').then(() => {
                                makeFlat(vm.editingTarget);
                                onOpenLooks();
                            })},
                        {label: 'Library', icon: 'library', onClick: openLibrary('world')},
                        {title: 'HUD (on top of the game)'},
                        {label: 'Text', icon: 'text', onClick: () => addHud('text')},
                        {label: 'Button', icon: 'button', onClick: () => addHud('button')},
                        {label: 'Bar', icon: 'bar', onClick: () => addHud('bar')},
                        {label: 'Paint one', icon: 'sprite', onClick: () => addHud('paint')},
                        {label: 'Library', icon: 'library', onClick: openLibrary('screen')},
                        '-',
                        {label: 'Folder', icon: 'folder', onClick: () => setNewFolder(addFolder('Folder'))},
                        {label: 'Import file…',
                            icon: 'open',
                            hint: `An object (.sprite3) or a 3D model (${FORMATS.map(f => `.${f}`).join(', ')}, .zip)`,
                            onClick: () => fileRef.current.click()},
                        {label: 'Import folder…',
                            icon: 'folder',
                            hint: '3D models with their textures, animations, sounds and credits',
                            onClick: () => folderRef.current.click()}
                    ]}
                />
                <input
                    ref={fileRef}
                    type="file"
                    accept={`.sprite3,.sprite2,${ACCEPT},.mtl,.bin,image/*`}
                    multiple
                    hidden
                    onChange={e => {
                        importFiles(vm, pickedFiles(e.target.files));
                        e.target.value = '';
                    }}
                />
                <input
                    ref={folderRef}
                    type="file"
                    webkitdirectory=""
                    hidden
                    onChange={e => {
                        importFiles(vm, pickedFiles(e.target.files));
                        e.target.value = '';
                    }}
                />
            </div>
            <div
                className={styles.tree}
                onDragOver={e => {
                    if (hasFiles(e.dataTransfer) ||
                        (folders.length && Array.from(e.dataTransfer.types).includes(DRAGGED))) e.preventDefault();
                }}
                onDrop={e => {
                    if (hasFiles(e.dataTransfer)) {
                        e.preventDefault();
                        droppedFiles(e.dataTransfer).then(files => importFiles(vm, files));
                        return;
                    }
                    const id = e.dataTransfer.getData(DRAGGED);
                    if (id) moveTo(null)(id);
                }}
            >
                {stage ? (
                    <React.Fragment>
                        <TreeItem
                            icon="world"
                            name="World"
                            hasCode={hasScripts(stage)}
                            selected={editing === stage && !focus}
                            onCode={() => {
                                selectTarget(vm, stage, view);
                                onOpenCode();
                            }}
                            onSelect={() => selectTarget(vm, stage, view)}
                        />
                        <TreeItem
                            icon="camera"
                            name="Camera"
                            selected={focus === 'camera'}
                            onSelect={() => selectTarget(vm, stage, view, 'camera')}
                        />
                    </React.Fragment>
                ) : null}
                {objects.length || folders.length ? <i className={styles.menuLine} /> : null}
                {searching && filter ? null : folders.map(folder)}
                {objects.map(item)}
                {hud.length ? <i className={styles.menuLine} /> : null}
                {hud.map(item)}
            </div>
        </div>
    );
};

SceneDock.propTypes = {
    focus: PropTypes.string,
    onOpenCode: PropTypes.func,
    onOpenLibrary: PropTypes.func,
    onOpenLooks: PropTypes.func,
    view: PropTypes.oneOfType([PropTypes.string, PropTypes.number]),
    viewRef: PropTypes.object, // eslint-disable-line react/forbid-prop-types
    vm: PropTypes.object.isRequired // eslint-disable-line react/forbid-prop-types
};

/* ---------- Inspector ---------- */

const FACE_LABELS = {up: 'The camera, standing up', camera: 'The camera, fully', fixed: 'Where it points'};
const HITBOX_LABELS = {box: 'Box', sphere: 'Ball', capsule: 'Capsule', cylinder: 'Cylinder'};

/** A hitbox that wraps the object as it is now. */
const wrapHitbox = (o, shape) => {
    const {min, max} = colliderOf(Object.assign({}, o, {hitbox: null, yaw: 0, pitch: 0, roll: 0}));
    return normalizeHitbox({shape,
        w: round(max[0] - min[0]),
        h: round(max[1] - min[1]),
        d: round(max[2] - min[2]),
        x: round((max[0] + min[0]) / 2),
        y: round((max[1] + min[1]) / 2),
        z: round(-(max[2] + min[2]) / 2)});
};

const ObjectInspector = ({target}) => {
    const o = target.cozier3d;
    const [linked, setLinked] = useState(false);
    const set = patch => updateObject(target, patch);
    const setScale = (axis, v) => {
        if (!linked) return set({[axis]: v});
        const k = o[axis] ? v / o[axis] : 1;
        set({sx: round(o.sx * k), sy: round(o.sy * k), sz: round(o.sz * k)});
    };
    const body = BODY_LABELS[o.body] || BODY_LABELS.solid;
    const box = o.hitbox;
    const setBox = patch => set({hitbox: normalizeHitbox(Object.assign({}, box, patch))});
    const moving = o.body === 'dynamic' || o.body === 'character';
    const flat = o.shape === 'sprite';
    return (
        <React.Fragment>
            <Section title="Transform">
                <Row label="Position">
                    {['x', 'y', 'z'].map(a => (
                        <NumberField
                            key={a}
                            axis={a}
                            label={a.toUpperCase()}
                            value={o[a]}
                            onChange={v => set({[a]: v})}
                        />
                    ))}
                </Row>
                <Row label="Rotation">
                    <NumberField
                        axis="y"
                        label="Dir"
                        value={o.yaw}
                        onChange={v => set({yaw: v})}
                    />
                    <NumberField
                        axis="x"
                        label="Tilt"
                        value={o.pitch}
                        onChange={v => set({pitch: v})}
                    />
                    <NumberField
                        axis="z"
                        label="Roll"
                        value={o.roll}
                        onChange={v => set({roll: v})}
                    />
                </Row>
                <Row
                    label={(
                        <button
                            className={classNames(styles.link, {[styles.linkOn]: linked})}
                            title={linked ? 'Sizes change together' : 'Change sizes separately'}
                            onClick={() => setLinked(!linked)}
                        >
                            {'Size %'}
                            <Icon
                                name="link"
                                size={12}
                            />
                        </button>
                    )}
                >
                    {['x', 'y', 'z'].map(a => (
                        <NumberField
                            key={a}
                            axis={a}
                            label={a.toUpperCase()}
                            value={o[`s${a}`]}
                            onChange={v => setScale(`s${a}`, v)}
                        />
                    ))}
                </Row>
            </Section>
            <Section title="Look">
                {hasModel(o) || flat ? null : (<Row label="Shape">
                    <Select
                        value={o.shape}
                        options={SHAPES.map(s => [s, SHAPE_LABELS[s]])}
                        onChange={v => set({shape: v})}
                    />
                </Row>)}
                {flat ? (
                    <React.Fragment>
                        <Row label="Faces">
                            <Select
                                value={o.face || 'up'}
                                options={FACES.map(f => [f, FACE_LABELS[f]])}
                                onChange={v => set({face: v})}
                            />
                        </Row>
                        <Row label="Flip">
                            <Toggle
                                value={!!o.flip}
                                onChange={v => set({flip: v})}
                            />
                        </Row>
                        <Row label="Pixel art">
                            <Toggle
                                value={!!o.pixel}
                                onChange={v => set({pixel: v})}
                            />
                        </Row>
                    </React.Fragment>
                ) : null}
                {hasModel(o) || flat ? null : (<Row label="Color">
                    <input
                        className={styles.color}
                        type="color"
                        value={o.color}
                        onChange={e => set({color: e.target.value})}
                    />
                    <Select
                        value={o.material}
                        options={MATERIALS.map(m => [m, MATERIAL_LABELS[m]])}
                        onChange={v => set({material: v})}
                    />
                </Row>)}
                <Row label="Opacity">
                    <Slider
                        min={0}
                        max={100}
                        value={o.opacity}
                        format={v => `${v}%`}
                        onChange={v => set({opacity: v})}
                    />
                </Row>
                <Row label="Shadow">
                    <Toggle
                        value={o.shadow}
                        onChange={v => set({shadow: v})}
                    />
                </Row>
            </Section>
            {hasModel(o) || flat ? null : (
                <Section
                    title="Texture"
                    defaultOpen={!!o.tex}
                >
                    <TexturePanel
                        tex={o.tex}
                        onChange={tex => set({tex})}
                        onError={print}
                    />
                </Section>
            )}
            <Section title="Physics">
                <Row
                    label="Body"
                    hint={body[1]}
                >
                    <Select
                        value={o.body}
                        options={BODIES.map(b => [b, BODY_LABELS[b][0]])}
                        onChange={v => set({body: v})}
                    />
                </Row>
                {moving || o.body === 'solid' ? (
                    <Row
                        label="Bounce"
                        hint={moving ? 'How much it bounces off things' : 'Works like a trampoline'}
                    >
                        <Slider
                            min={0}
                            max={100}
                            value={o.bounce}
                            format={v => `${v}%`}
                            onChange={v => set({bounce: v})}
                        />
                    </Row>
                ) : null}
                {moving || o.body === 'solid' ? (
                    <Row label="Friction">
                        <Slider
                            min={0}
                            max={100}
                            value={o.friction}
                            format={v => `${v}%`}
                            onChange={v => set({friction: v})}
                        />
                    </Row>
                ) : null}
                {o.body === 'none' ? null : (
                    <Row
                        label="Hitbox"
                        hint="What physics bumps into. 'Exact' follows the shape or model you see."
                    >
                        <Select
                            value={box ? box.shape : ''}
                            options={[['', 'Exact']].concat(HITBOX_SHAPES.map(k => [k, HITBOX_LABELS[k]]))}
                            onChange={v => {
                                if (!v) set({hitbox: null});
                                else if (box) setBox({shape: v});
                                else set({hitbox: wrapHitbox(o, v)});
                            }}
                        />
                    </Row>
                )}
                {box && o.body !== 'none' ? (
                    <React.Fragment>
                        <Row label="Box size">
                            {[['w', 'x'], ['h', 'y'], ['d', 'z']].map(([k, a]) => (
                                <NumberField
                                    key={k}
                                    axis={a}
                                    label={k.toUpperCase()}
                                    value={box[k]}
                                    onChange={v => setBox({[k]: v})}
                                />
                            ))}
                        </Row>
                        <Row
                            label="Box offset"
                            hint="Right, up and forward from the object's middle"
                        >
                            {['x', 'y', 'z'].map(a => (
                                <NumberField
                                    key={a}
                                    axis={a}
                                    label={a.toUpperCase()}
                                    value={box[a]}
                                    onChange={v => setBox({[a]: v})}
                                />
                            ))}
                        </Row>
                    </React.Fragment>
                ) : null}
            </Section>
        </React.Fragment>
    );
};

ObjectInspector.propTypes = {
    target: PropTypes.object.isRequired // eslint-disable-line react/forbid-prop-types
};

const clock = v => {
    const h = Math.floor(v);
    const m = Math.round((v - h) * 60);
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
};

const SCREENS = [
    {label: '4:3', width: 480, height: 360},
    {label: '16:9', width: 640, height: 360},
    {label: 'Wide HD', width: 960, height: 540},
    {label: 'Phone', width: 360, height: 640}
];

const clampScreen = v => Math.max(100, Math.min(2000, Math.round(v) || 0));

const ScreenSize = ({vm}) => {
    const [, set] = useState(0);
    useEffect(() => {
        const update = () => set(n => n + 1);
        vm.on('STAGE_SIZE_CHANGED', update);
        return () => vm.off('STAGE_SIZE_CHANGED', update);
    }, []);
    const width = vm.runtime.stageWidth;
    const height = vm.runtime.stageHeight;
    const resize = (w, h) => {
        const pinned = vm.runtime.targets.filter(t => isPinned(vm.runtime, t));
        vm.setStageSize(clampScreen(w), clampScreen(h));
        pinned.forEach(t => pinTo(vm.runtime, t, t.cozierHud.pin));
        if (vm.storeProjectOptions) vm.storeProjectOptions();
    };
    return (
        <Section
            title="Game screen"
            defaultOpen={false}
        >
            <Row label="Size">
                <NumberField
                    label="W"
                    value={width}
                    step={10}
                    onChange={v => resize(v, height)}
                />
                <NumberField
                    label="H"
                    value={height}
                    step={10}
                    onChange={v => resize(width, v)}
                />
            </Row>
            <Row
                label="Presets"
                hint="The size of your game's screen. 2D HUD sprites use the same size."
            >
                <div className={styles.chips}>
                    {SCREENS.map(p => (
                        <button
                            key={p.label}
                            className={classNames(styles.chip, {
                                [styles.chipOn]: p.width === width && p.height === height
                            })}
                            onClick={() => resize(p.width, p.height)}
                        >{p.label}</button>
                    ))}
                </div>
            </Row>
        </Section>
    );
};

ScreenSize.propTypes = {
    vm: PropTypes.object.isRequired // eslint-disable-line react/forbid-prop-types
};

const WorldInspector = ({vm}) => {
    const w = getWorld();
    return (
        <React.Fragment>
            <Section title="Sky">
                <Row label="Sky">
                    <input
                        className={styles.color}
                        type="color"
                        value={w.sky}
                        onChange={e => updateWorld({sky: e.target.value})}
                    />
                    <span className={styles.rowNote}>{'Horizon'}</span>
                    <input
                        className={styles.color}
                        type="color"
                        value={w.horizon}
                        onChange={e => updateWorld({horizon: e.target.value})}
                    />
                </Row>
                <Row label="Time">
                    <Slider
                        min={0}
                        max={24}
                        step={0.25}
                        value={w.time}
                        format={clock}
                        onChange={v => updateWorld({time: v})}
                    />
                </Row>
                <Row label="Sun">
                    <Slider
                        min={0}
                        max={200}
                        value={w.sun}
                        format={v => `${v}%`}
                        onChange={v => updateWorld({sun: v})}
                    />
                </Row>
                <Row label="Fill light">
                    <Slider
                        min={0}
                        max={200}
                        value={w.ambient}
                        format={v => `${v}%`}
                        onChange={v => updateWorld({ambient: v})}
                    />
                </Row>
                <Row label="Shadows">
                    <Toggle
                        value={w.shadows}
                        onChange={v => updateWorld({shadows: v})}
                    />
                </Row>
            </Section>
            <Section
                title="Fog"
                defaultOpen={false}
            >
                <Row label="Fog">
                    <Toggle
                        value={w.fog}
                        onChange={v => updateWorld({fog: v})}
                    />
                </Row>
                {w.fog ? (
                    <Row label="Distance">
                        <Slider
                            min={500}
                            max={20000}
                            step={100}
                            value={w.fogDistance}
                            onChange={v => updateWorld({fogDistance: v})}
                        />
                    </Row>
                ) : null}
            </Section>
            <Section title="Play">
                <Row label="Gravity">
                    <Slider
                        min={0}
                        max={300}
                        value={w.gravity}
                        format={v => `${v}%`}
                        onChange={v => updateWorld({gravity: v})}
                    />
                </Row>
                <Row
                    label="On stop"
                    hint="Objects go back to where you placed them when you press stop."
                >
                    <Toggle
                        value={w.resetOnStop}
                        label="Reset the scene"
                        onChange={v => updateWorld({resetOnStop: v})}
                    />
                </Row>
            </Section>
            <ScreenSize vm={vm} />
        </React.Fragment>
    );
};

WorldInspector.propTypes = {
    vm: PropTypes.object.isRequired // eslint-disable-line react/forbid-prop-types
};

const CameraInspector = ({vm, viewRef}) => {
    const cam = getWorld().camera;
    const set = patch => updateWorld({camera: patch});
    const names = vm.runtime.targets.filter(t => t.isOriginal && t.cozier3d).map(t => t.sprite.name);
    return (
        <React.Fragment>
            <Section title="Game camera">
                <Row label="Mode">
                    <Select
                        value={cam.mode}
                        options={CAMERA_MODES.map(m => [m, CAMERA_LABELS[m]])}
                        onChange={v => set({mode: v})}
                    />
                </Row>
                {cam.mode === 'free' ? null : (
                    <Row label="Target">
                        <Select
                            value={cam.target}
                            options={[['', '(nothing)']].concat(names.map(n => [n, n]))}
                            onChange={v => set({target: v})}
                        />
                    </Row>
                )}
                {cam.mode === 'follow' || cam.mode === 'top-down' ? (
                    <React.Fragment>
                        <Row label="Distance">
                            <Slider
                                min={100}
                                max={3000}
                                step={10}
                                value={cam.distance}
                                onChange={v => set({distance: v})}
                            />
                        </Row>
                        <Row label="Angle">
                            <Slider
                                min={-30}
                                max={89}
                                value={cam.angle}
                                format={v => `${v}°`}
                                onChange={v => set({angle: v})}
                            />
                        </Row>
                        <Row label="Direction">
                            <Slider
                                min={-180}
                                max={180}
                                value={cam.yaw}
                                format={v => `${v}°`}
                                onChange={v => set({yaw: v})}
                            />
                        </Row>
                        <Row label="Smooth">
                            <Slider
                                min={0}
                                max={95}
                                value={cam.smooth}
                                format={v => `${v}%`}
                                onChange={v => set({smooth: v})}
                            />
                        </Row>
                    </React.Fragment>
                ) : null}
                {cam.mode === 'free' ? (
                    <React.Fragment>
                        <Row label="Position">
                            {['x', 'y', 'z'].map(a => (
                                <NumberField
                                    key={a}
                                    axis={a}
                                    label={a.toUpperCase()}
                                    value={cam[a]}
                                    onChange={v => set({[a]: v})}
                                />
                            ))}
                        </Row>
                        <Row label="Rotation">
                            <NumberField
                                axis="y"
                                label="Dir"
                                value={cam.yaw}
                                onChange={v => set({yaw: v})}
                            />
                            <NumberField
                                axis="x"
                                label="Tilt"
                                value={cam.pitch}
                                onChange={v => set({pitch: v})}
                            />
                        </Row>
                    </React.Fragment>
                ) : null}
                <Row label="Field of view">
                    <Slider
                        min={20}
                        max={120}
                        value={cam.fov}
                        format={v => `${v}°`}
                        onChange={v => set({fov: v})}
                    />
                </Row>
            </Section>
            <div className={styles.actions}>
                <button
                    className={styles.button}
                    title="Put the game camera where the Scene view is looking from"
                    onClick={() => viewRef.current && set(Object.assign({mode: 'free'}, viewRef.current.pose()))}
                ><Icon name="camera" />{'Use this view'}</button>
            </div>
        </React.Fragment>
    );
};

CameraInspector.propTypes = {
    viewRef: PropTypes.object, // eslint-disable-line react/forbid-prop-types
    vm: PropTypes.object.isRequired // eslint-disable-line react/forbid-prop-types
};

/** Text that applies as you type. */
const TextField = ({value, onChange}) => {
    const [text, setText] = useState(value);
    return (
        <textarea
            className={styles.textArea}
            rows={2}
            value={text}
            onChange={e => {
                setText(e.target.value);
                onChange(e.target.value);
            }}
        />
    );
};

TextField.propTypes = {
    onChange: PropTypes.func,
    value: PropTypes.string
};

const HudInspector = ({vm, target}) => {
    const hud = target.cozierHud;
    const set = fn => {
        fn();
        touch();
    };
    const look = patch => set(() => editHud(vm, target, patch));
    const num = (k, label) => (
        <NumberField
            label={label}
            value={hud[k]}
            onChange={v => look({[k]: v})}
        />
    );
    return (
        <React.Fragment>
            {hud ? (
                <Section title={{text: 'Text', button: 'Button', bar: 'Bar'}[hud.kind] || 'Look'}>
                    {hud.kind === 'bar' ? (
                        <React.Fragment>
                            <Row label="Value">
                                {num('value', 'Now')}
                                {num('max', 'Max')}
                            </Row>
                            <Row label="Size">
                                {num('width', 'W')}
                                {num('size', 'H')}
                            </Row>
                        </React.Fragment>
                    ) : (
                        <React.Fragment>
                            <Row label="Text">
                                <TextField
                                    value={hud.text}
                                    onChange={v => look({text: v})}
                                />
                            </Row>
                            <Row label="Text size">{num('size', 'px')}</Row>
                        </React.Fragment>
                    )}
                    <Row label="Color">
                        <input
                            className={styles.color}
                            type="color"
                            value={hud.color}
                            onChange={e => look({color: e.target.value})}
                        />
                        <Toggle
                            label="Back"
                            value={!!hud.back}
                            onChange={v => look({back: v ? '#10131a' : ''})}
                        />
                        {hud.back ? (
                            <input
                                className={styles.color}
                                type="color"
                                value={hud.back}
                                onChange={e => look({back: e.target.value})}
                            />
                        ) : null}
                    </Row>
                    <Row
                        label="Pin to"
                        hint="Stays at this edge of the game screen when its size changes"
                    >
                        <Select
                            value={isPinned(vm.runtime, target) ? hud.pin : 'none'}
                            options={PINS.map(v => [v, v === 'none' ? 'Nowhere' : v[0].toUpperCase() + v.slice(1)])}
                            onChange={v => look({pin: v})}
                        />
                    </Row>
                </Section>
            ) : null}
            <Section title="Place">
                <Row label="Position">
                    <NumberField
                        axis="x"
                        label="X"
                        value={target.x}
                        onChange={v => set(() => target.setXY(v, target.y))}
                    />
                    <NumberField
                        axis="y"
                        label="Y"
                        value={target.y}
                        onChange={v => set(() => target.setXY(target.x, v))}
                    />
                </Row>
                <Row label="Size">
                    <NumberField
                        label="%"
                        value={target.size}
                        onChange={v => set(() => target.setSize(v))}
                    />
                    <NumberField
                        label="Dir"
                        value={target.direction}
                        onChange={v => set(() => target.setDirection(v))}
                    />
                </Row>
                <Row
                    label="Anchor"
                    hint="Stays this far from that edge or corner when the game screen is another shape. Clones too."
                >
                    <AnchorGrid target={target.isOriginal ? target : target.sprite.clones[0]} />
                </Row>
            </Section>
        </React.Fragment>
    );
};

HudInspector.propTypes = {
    target: PropTypes.object.isRequired, // eslint-disable-line react/forbid-prop-types
    vm: PropTypes.object.isRequired // eslint-disable-line react/forbid-prop-types
};

const Inspector = ({vm, focus, viewRef, onOpenLooks}) => {
    useTick(isPlaying() ? 150 : 1000);
    const t = vm.editingTarget;
    let title = 'World';
    let body = null;
    let items = null;
    const shared = t && !t.isStage ? [
        {label: 'Duplicate', key: 'Ctrl+D', onClick: () => vm.duplicateSprite(t.id)},
        {label: 'Export .sprite3', hint: 'With its code, sounds and model', onClick: () => exportObject(vm, t)}
    ] : [];
    const folderItems = t && !t.isStage && getFolders().length ? [
        {title: 'Folder'},
        ...getFolders().map(f => ({label: f, on: t.cozierFolder === f, onClick: () => putInFolder(t, f)})),
        {label: '(none)', on: !t.cozierFolder, onClick: () => putInFolder(t, null)}
    ] : [];
    const remove = [...folderItems, '-', {label: 'Delete', key: 'Del', onClick: () => vm.deleteSprite(t.id)}];
    if (focus === 'camera') {
        title = 'Camera';
        body = (<CameraInspector
            vm={vm}
            viewRef={viewRef}
        />);
    } else if (!t || t.isStage) {
        body = <WorldInspector vm={vm} />;
        items = [{label: 'Switch to a 2D project',
            hint: 'Hides the world. Your objects are kept, so you can switch back.',
            onClick: () => chooseSpace(vm, '2d')}];
    } else if (t.cozier3d) {
        title = t.sprite.name;
        items = shared.concat({label: 'Make it a HUD sprite',
            hint: 'Draws in 2D, on top of the game',
            onClick: () => {
                makeObject(t, false);
                onOpenLooks();
            }}, ...remove);
        body = (<ObjectInspector
            key={t.id}
            target={t}
        />);
    } else {
        title = t.sprite.name;
        items = shared.concat({label: 'Stand it in the world', hint: 'Like a paper cutout (2.5D)', onClick: () => makeFlat(t)},
            {label: 'Make it a 3D object', onClick: () => makeObject(t, true)}, ...remove);
        body = (<HudInspector
            key={t.id}
            target={t}
            vm={vm}
        />);
    }
    return (
        <div
            className={classNames(styles.dock, styles.right)}
            data-engine-right
        >
            <div className={styles.dockHead}>
                {t && !t.isStage && focus !== 'camera' ? (
                    <input
                        key={`${t.id}-${t.sprite.name}`}
                        className={styles.nameInput}
                        defaultValue={title}
                        title="Name"
                        onBlur={e => {
                            const v = e.target.value.trim();
                            if (v && v !== t.sprite.name) vm.renameSprite(t.id, v);
                        }}
                        onKeyDown={e => {
                            if (e.key === 'Enter') e.target.blur();
                        }}
                    />
                ) : <span className={styles.inspectTitle}>{title}</span>}
                {items ? (
                    <Menu
                        icon="more"
                        title="More"
                        items={items}
                    />
                ) : null}
            </div>
            <div className={styles.inspectBody}>{body}</div>
        </div>
    );
};

Inspector.propTypes = {
    focus: PropTypes.string,
    onOpenLooks: PropTypes.func,
    viewRef: PropTypes.object, // eslint-disable-line react/forbid-prop-types
    vm: PropTypes.object.isRequired // eslint-disable-line react/forbid-prop-types
};

/* ---------- Scene view ---------- */

// Same keys as the Model workspace
const TOOLS = [
    {id: 'select', icon: 'select', key: 'Q', label: 'Select'},
    {id: 'move', icon: 'move', key: 'G', label: 'Move'},
    {id: 'rotate', icon: 'rotate', key: 'R', label: 'Rotate'},
    {id: 'scale', icon: 'scale', key: 'S', label: 'Scale'}
];

/** What a right click in the Scene offers, for the object under the mouse (or the world). */
const sceneMenu = (vm, viewRef) => {
    const t = vm.editingTarget;
    const thing = t && !t.isStage && t.cozier3d;
    const views = ['perspective', 'top', 'front', 'right'].map(k => ({
        label: `${k[0].toUpperCase()}${k.slice(1)}`,
        onClick: () => viewRef.current.viewFrom(k)
    }));
    if (!thing) return [{title: 'View'}].concat(views);
    return [
        {title: t.sprite.name},
        {label: 'Focus', key: 'F', onClick: () => viewRef.current.focusSelected()},
        {label: 'Duplicate', key: 'Ctrl+D', onClick: () => vm.duplicateSprite(t.id)},
        {label: 'Export .sprite3', onClick: () => exportObject(vm, t)},
        '-',
        {label: 'Delete', key: 'Del', onClick: () => vm.deleteSprite(t.id)},
        {title: 'View'}
    ].concat(views);
};

const SceneView = ({vm, visible, viewRef}) => {
    const hostRef = useRef(null);
    const [tool, setTool] = useState('move');
    const [snap, setSnap] = useState(false);
    const [local, setLocal] = useState(false);
    const [grid, setGrid] = useState(true);
    const [over, setOver] = useState(false);
    const [menu, setMenu] = useState(null); // right click: {x, y}
    const rightRef = useRef(null);

    useEffect(() => {
        const view = new EditorView(hostRef.current, vm);
        viewRef.current = view;
        return () => {
            view.dispose();
            viewRef.current = null;
        };
    }, []);

    useEffect(() => {
        if (!viewRef.current) return;
        viewRef.current.setTool(tool);
        viewRef.current.setSnap(snap);
        viewRef.current.setLocal(local);
        viewRef.current.setGrid(grid);
    }, [tool, snap, local, grid]);

    useEffect(() => {
        if (!visible) return;
        const onKey = e => {
            if (!over || e.ctrlKey || e.metaKey || e.altKey) {
                if (over && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd' && vm.editingTarget &&
                    vm.editingTarget.cozier3d) {
                    e.preventDefault();
                    vm.duplicateSprite(vm.editingTarget.id);
                }
                return;
            }
            const tag = e.target && e.target.tagName;
            if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
            const k = e.key.toLowerCase();
            const t = TOOLS.find(x => x.key.toLowerCase() === k);
            if (t) setTool(t.id);
            else if ((k === 'f' || k === '.') && viewRef.current) viewRef.current.focusSelected();
            else if (k === 'delete' && vm.editingTarget && !vm.editingTarget.isStage) {
                vm.deleteSprite(vm.editingTarget.id);
            } else return;
            e.preventDefault();
            e.stopPropagation();
        };
        window.addEventListener('keydown', onKey, true);
        return () => window.removeEventListener('keydown', onKey, true);
    }, [visible, over]);

    const onDrop = e => {
        if (hasFiles(e.dataTransfer) && viewRef.current) {
            e.preventDefault();
            const at = viewRef.current.dropPoint(e.clientX, e.clientY);
            droppedFiles(e.dataTransfer).then(files => importFiles(vm, files, at));
            return;
        }
        const kind = e.dataTransfer.getData('text/x-cozier3d');
        if (!kind || !viewRef.current) return;
        e.preventDefault();
        const p = viewRef.current.dropPoint(e.clientX, e.clientY);
        if (PREFABS[kind]) {
            addPrefab(vm, kind, {x: Math.round(p[0]), z: Math.round(p[2])});
        } else {
            addObject(vm, SHAPE_LABELS[kind], {shape: kind,
                x: Math.round(p[0]),
                y: Math.round(p[1] + 50),
                z: Math.round(p[2])});
        }
    };

    return (
        <div
            className={classNames(styles.scene, {[styles.hidden]: !visible})}
            onDragOver={e => {
                if (hasFiles(e.dataTransfer) || Array.from(e.dataTransfer.types).includes('text/x-cozier3d')) e.preventDefault();
            }}
            onDrop={onDrop}
            onMouseEnter={() => setOver(true)}
            onMouseLeave={() => setOver(false)}
        >
            <div
                className={styles.canvasHost}
                ref={hostRef}
                onPointerDown={e => {
                    if (e.button === 2) rightRef.current = {x: e.clientX, y: e.clientY};
                }}
                onContextMenu={e => {
                    e.preventDefault();
                    const d = rightRef.current;
                    rightRef.current = null;
                    // A right drag moves the camera
                    if (!viewRef.current || (d && Math.hypot(e.clientX - d.x, e.clientY - d.y) > 4)) return;
                    viewRef.current.selectAt(e.clientX, e.clientY);
                    setMenu({x: e.clientX, y: e.clientY});
                }}
            />
            {menu ? (
                <MenuList
                    at={menu}
                    items={sceneMenu(vm, viewRef)}
                    onClose={() => setMenu(null)}
                />
            ) : null}
            <div className={styles.toolbar}>
                {TOOLS.map(t => (
                    <button
                        key={t.id}
                        className={classNames(styles.tool, {[styles.toolOn]: tool === t.id})}
                        title={`${t.label} (${t.key})`}
                        onClick={() => setTool(t.id)}
                    ><Icon name={t.icon} /></button>
                ))}
                <Menu
                    icon="chevronDown"
                    title="View options"
                    items={[
                        {label: 'Snap', on: snap, hint: '25 units, 15°', onClick: () => setSnap(!snap)},
                        {label: 'Handles follow the object', on: local, onClick: () => setLocal(!local)},
                        {label: 'Grid', on: grid, onClick: () => setGrid(!grid)},
                        {label: 'Hitboxes', on: getShowHitboxes(), onClick: () => setShowHitboxes(!getShowHitboxes())},
                        '-',
                        {label: 'Focus', key: 'F', onClick: () => viewRef.current.focusSelected()},
                        ...['perspective', 'top', 'front', 'right'].map(k => ({
                            label: `${k[0].toUpperCase()}${k.slice(1)}`,
                            onClick: () => viewRef.current.viewFrom(k)
                        }))
                    ]}
                />
            </div>
        </div>
    );
};

SceneView.propTypes = {
    viewRef: PropTypes.object, // eslint-disable-line react/forbid-prop-types
    visible: PropTypes.bool,
    vm: PropTypes.object.isRequired // eslint-disable-line react/forbid-prop-types
};

/* ---------- Top bar and Output ---------- */

const CenterBar = ({vm, view, onView, onFullScreen}) => {
    const [running, setRunning] = useState(false);
    useEffect(() => {
        const on = () => setRunning(true);
        const off = () => setRunning(false);
        vm.runtime.on('PROJECT_RUN_START', on);
        vm.runtime.on('PROJECT_RUN_STOP', off);
        return () => {
            vm.runtime.off('PROJECT_RUN_START', on);
            vm.runtime.off('PROJECT_RUN_STOP', off);
        };
    }, []);
    const playing = running || isPlaying();
    return (
        <div className={styles.head}>
            <div className={styles.views}>
                {VIEWS.map(({id, label}) => (
                    <button
                        key={id}
                        className={classNames(styles.viewTab, {[styles.viewOn]: view === id})}
                        onClick={() => onView(id)}
                    >{label}</button>
                ))}
            </div>
            <div className={styles.runBar}>
                <button
                    className={classNames(styles.run, {[styles.runOn]: playing})}
                    title="Play (green flag)"
                    onClick={() => vm.greenFlag()}
                ><Icon name="play" /></button>
                <button
                    className={styles.run}
                    title="Stop"
                    onClick={() => vm.stopAll()}
                ><Icon name="stop" /></button>
                <button
                    className={styles.run}
                    title="Play full screen"
                    onClick={onFullScreen}
                ><Icon name="full" /></button>
            </div>
        </div>
    );
};

CenterBar.propTypes = {
    onFullScreen: PropTypes.func,
    onView: PropTypes.func,
    view: PropTypes.oneOfType([PropTypes.string, PropTypes.number]),
    vm: PropTypes.object.isRequired // eslint-disable-line react/forbid-prop-types
};

const Output = () => {
    const [open, setOpen] = useState(false);
    const [fps, setFps] = useState(0);
    const listRef = useRef(null);
    const lines = getLog();
    useEffect(() => {
        let frames = 0;
        let last = performance.now();
        let id = 0;
        const loop = () => {
            frames++;
            const now = performance.now();
            if (now - last >= 1000) {
                setFps(frames);
                frames = 0;
                last = now;
            }
            id = requestAnimationFrame(loop);
        };
        id = requestAnimationFrame(loop);
        return () => cancelAnimationFrame(id);
    }, []);
    useEffect(() => {
        if (listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight;
    }, [lines.length, open]);
    const last = lines[lines.length - 1];
    return (
        <div
            className={classNames(styles.dock, styles.bottom, {[styles.bottomOpen]: open})}
            data-engine-output
        >
            <div className={styles.outHead}>
                <button
                    className={styles.outTab}
                    title={open ? 'Close Output' : 'Open Output. Write to it with the "print" block.'}
                    onClick={() => setOpen(!open)}
                >
                    <Icon
                        name="chevron"
                        size={10}
                        className={classNames(styles.chev, {[styles.chevOpen]: open})}
                    />
                    <span className={styles.outLast}>{open || !last ? 'Output' : last.text}</span>
                </button>
                {open && lines.length ? (
                    <button
                        className={styles.textTool}
                        onClick={clearLog}
                    >{'Clear'}</button>
                ) : null}
                <span className={styles.status}>{`${fps} fps`}</span>
            </div>
            {open ? (
                <div
                    className={styles.outList}
                    ref={listRef}
                >
                    {lines.map((l, i) => (
                        <div
                            key={i}
                            className={styles.outLine}
                        >
                            <span>{l.time.toLocaleTimeString([], {hour: '2-digit',
                                minute: '2-digit',
                                second: '2-digit'})}</span>
                            {l.text}
                        </div>
                    ))}
                </div>
            ) : null}
        </div>
    );
};

/* ---------- Game screen: the stage, scaled to fit the main area ---------- */

const useGameScreen = vm => {
    useEffect(() => {
        const root = document.documentElement;
        let last = '';
        const fit = () => {
            const main = document.querySelector('[data-engine-main]');
            const stage = document.querySelector('[data-game-slot] [class*="stage_stage_"]');
            if (!main || !stage || !stage.offsetWidth) return;
            const r = main.getBoundingClientRect();
            const pad = 12;
            const scale = Math.max(0.1, Math.min((r.width - (pad * 2)) / stage.offsetWidth,
                (r.height - (pad * 2)) / stage.offsetHeight));
            const editor = document.querySelector('[class*="gui_editor-wrapper_"]');
            const er = editor ? editor.getBoundingClientRect() : r;
            const key = [r.left, r.top, r.width, r.height, scale, er.top, er.height]
                .map(v => Math.round(v * 1000)).join('|');
            if (key === last) return;
            last = key;
            root.style.setProperty('--cozier-game-left', `${r.left}px`);
            root.style.setProperty('--cozier-game-top', `${r.top}px`);
            root.style.setProperty('--cozier-game-width', `${r.width}px`);
            root.style.setProperty('--cozier-game-height', `${r.height}px`);
            root.style.setProperty('--cozier-game-scale', scale.toFixed(4));
            root.style.setProperty('--cozier-editor-top', `${er.top}px`);
            root.style.setProperty('--cozier-editor-height', `${er.height}px`);
            // The stage reads its on-screen size for the mouse and for sharp drawing
            requestAnimationFrame(() => {
                window.dispatchEvent(new Event('resize'));
                const c = vm.renderer && vm.renderer.canvas;
                if (c) {
                    const cr = c.getBoundingClientRect();
                    if (cr.width) vm.renderer.resize(cr.width, cr.height);
                }
            });
        };
        fit();
        const main = document.querySelector('[data-engine-main]');
        const observer = new ResizeObserver(fit);
        if (main) observer.observe(main);
        const timer = setInterval(fit, 500);
        vm.on('STAGE_SIZE_CHANGED', fit);
        return () => {
            observer.disconnect();
            clearInterval(timer);
            vm.off('STAGE_SIZE_CHANGED', fit);
        };
    }, []);
};

/* ---------- Engine ---------- */

const OWN_VIEWS = ['scene', 'game', 'model', 'animate', 'lighting'];
const MODEL_VIEWS = ['model', 'animate'];
/** Objects with a shape of their own, so not the 2D ones. */
const isSolid = t => !!(t && t.cozier3d && !isFlat(t));

const Engine = ({vm, activeTabIndex, onActivateTab, onOpenLibrary, onFullScreen}) => {
    useStore();
    const plus = usePlusState();
    const viewRef = useRef(null);
    const editing = vm.editingTarget;
    const editingObject = isSolid(editing) ? (editing.isOriginal ? editing : editing.sprite.clones[0]) : null;
    let view = plus.engineView === undefined ? 'scene' : plus.engineView;
    if (MODEL_VIEWS.includes(view) && !editingObject) view = 'scene';
    const shownView = OWN_VIEWS.includes(view) ? view : activeTabIndex;
    const viewNow = useRef(view);
    viewNow.current = view;
    useGameScreen(vm);

    useEffect(() => {
        startRenderer(vm, subscribe);
        document.documentElement.classList.add('cozier-engine');
        return () => document.documentElement.classList.remove('cozier-engine');
    }, []);

    // The Scene and Game views cover the Code/Looks/Sounds area, so hide that while they're shown
    useEffect(() => {
        const root = document.documentElement;
        root.classList.toggle('cozier-engine-scene', OWN_VIEWS.includes(view));
        root.classList.toggle('cozier-game-view', view === 'game');
        // Animations, models and particles have settings of their own on the right
        root.classList.toggle('cozier-model-view', MODEL_VIEWS.includes(view) || view === 'lighting' || shownView === 3);
        root.classList.toggle('cozier-sprites-view', shownView === 1);
        return () => {
            root.classList.remove('cozier-engine-scene');
            root.classList.remove('cozier-game-view');
            root.classList.remove('cozier-model-view');
            root.classList.remove('cozier-sprites-view');
        };
    }, [view, shownView]);

    // Green flag shows the game; stop goes back to where you were
    useEffect(() => {
        let back = null;
        const onStart = () => {
            if (viewNow.current === 'game') return;
            back = viewNow.current;
            setState({engineView: 'game'});
        };
        const onStop = () => {
            if (back !== null && viewNow.current === 'game') setState({engineView: back});
            back = null;
        };
        vm.runtime.on('PROJECT_START', onStart);
        vm.runtime.on('PROJECT_STOP_ALL', onStop);
        return () => {
            vm.runtime.off('PROJECT_START', onStart);
            vm.runtime.off('PROJECT_STOP_ALL', onStop);
        };
    }, []);

    const showView = id => {
        const all = vm.runtime.targets.filter(t => t.isOriginal);
        const go = found => found && vm.setEditingTarget(found.id);
        if (MODEL_VIEWS.includes(id) && !editingObject) {
            const found = all.find(isSolid);
            if (!found) {
                addObject(vm, 'Model', {}).then(() => setState({engineView: id, engineFocus: null}));
                return;
            }
            go(found);
        }
        if (id === 1 && !is2D(editing)) go(all.find(isFlat) || all.find(is2D));
        if (OWN_VIEWS.includes(id)) {
            setState({engineView: id});
        } else {
            setState({engineView: 'tabs'});
            onActivateTab(id);
        }
    };
    useEffect(() => {
        // Things dragged from the list onto the backpack
        const id = e => e.dataTransfer && Array.from(e.dataTransfer.types).includes(DRAGGED) &&
            e.target.closest && e.target.closest('[class*="backpack_backpack-container_"]');
        const onOver = e => id(e) && e.preventDefault();
        const onDrop = e => {
            if (!id(e)) return;
            e.preventDefault();
            const target = vm.runtime.getTargetById(e.dataTransfer.getData(DRAGGED));
            if (!target) return;
            vm.emit('COZIER_TO_BACKPACK', {dragType: DragConstants.SPRITE, payload: target.id});
            print(`Put ${target.sprite.name} in the backpack`);
        };
        document.addEventListener('dragover', onOver);
        document.addEventListener('drop', onDrop);
        return () => {
            document.removeEventListener('dragover', onOver);
            document.removeEventListener('drop', onDrop);
        };
    }, []);
    if (getSpace() !== '3d') return null;
    return (
        <React.Fragment>
            <PackDrop
                onDrop={({payload}) => fetchSprite(payload.bodyUrl)
                    .then(zip => vm.addSprite(zip))
                    .catch(e => print(`Couldn't take that out of the backpack: ${e.message || e}`))}
            />
            <div
                className={styles.anchor}
                data-engine-main
            />
            <SceneDock
                focus={plus.engineFocus || null}
                view={view}
                viewRef={viewRef}
                vm={vm}
                onOpenCode={() => showView(0)}
                onOpenLibrary={onOpenLibrary}
                onOpenLooks={() => showView(1)}
            />
            <CenterBar
                view={shownView}
                vm={vm}
                onFullScreen={onFullScreen}
                onView={showView}
            />
            <SceneView
                viewRef={viewRef}
                visible={view === 'scene'}
                vm={vm}
            />
            <Output />
            <Splitters />
            <PanelGuard
                name="Inspector"
                area="right"
            >
                <Inspector
                    focus={plus.engineFocus || null}
                    viewRef={viewRef}
                    vm={vm}
                    onOpenLooks={() => showView(1)}
                />
            </PanelGuard>
            {shownView === 1 ? (
                <SpriteBar
                    vm={vm}
                    onOpenLibrary={onOpenLibrary}
                />
            ) : null}
            {view === 'animate' && editingObject ? (
                <PanelGuard
                    key={`animate-${editingObject.id}`}
                    name="Animate"
                >
                    <AnimateView
                        target={editingObject}
                        vm={vm}
                        onImport={files => importFiles(vm, files)
                            .then(made => made.length && vm.setEditingTarget(made[0].id))}
                    />
                </PanelGuard>
            ) : null}
            {view === 'lighting' ? <PanelGuard name="Lighting"><LightingView vm={vm} /></PanelGuard> : null}
            {view === 'model' && editingObject ? (
                <PanelGuard
                    key={editingObject.id}
                    name="Model"
                >
                    <ModelView target={editingObject} />
                </PanelGuard>
            ) : null}
        </React.Fragment>
    );
};

Engine.propTypes = {
    activeTabIndex: PropTypes.number,
    onActivateTab: PropTypes.func,
    onFullScreen: PropTypes.func,
    onOpenLibrary: PropTypes.func,
    vm: PropTypes.object.isRequired // eslint-disable-line react/forbid-prop-types
};

export default connect(
    state => ({
        activeTabIndex: state.scratchGui.editorTab.activeTabIndex
    }),
    dispatch => ({
        onActivateTab: tab => dispatch(activateTab(tab)),
        onOpenLibrary: () => dispatch(openSpriteLibrary()),
        onFullScreen: () => dispatch(setFullScreen(true))
    })
)(Engine);
