/**
 * The 3D editor. Laid out like a game engine around the usual Scratch tabs:
 * Scene tree and Add panel on the left, the Scene view (or Code / Looks / Sounds / Particles) in the
 * middle, the Inspector on the right and Output along the bottom. The game itself runs in the
 * floating Game window (the stage, with the world behind it and 2D sprites on top as the HUD).
 *
 * Every piece is a direct child of the editor grid, so the Scratch tabs (and the blocks
 * workspace inside them) stay mounted exactly where they were.
 */
import classNames from 'classnames';
import PropTypes from 'prop-types';
import React, {useEffect, useRef, useState} from 'react';
import {connect} from 'react-redux';

import Icon from './icons.jsx';
import {NumberField, Row, Slider, Toggle, Select, Section} from './fields.jsx';
import EditorView from './editor-view';
import {start as startRenderer} from './render';
import Tour, {shouldShowTour} from './tour.jsx';
import Splitters from './splitters.jsx';
import ModelView from './model-view.jsx';
import {importModelFile} from './model';
import downloadBlob from '../../lib/download-blob';
import {
    BODIES, CAMERA_MODES, MATERIALS, PREFABS, SHAPES, addHudSprite, addObject, addPrefab, clearLog, getLog,
    getSpace, getVersion, getWorld, isPlaying, makeObject, print, setSpace, subscribe, touch, updateObject,
    updateWorld
} from './state';

/* ---------- Object files ---------- */

/** Save one object (scripts, sounds and its 3D data) as a .sprite3 file. */
const exportObject = (vm, target) => vm.exportSprite(target.id)
    .then(blob => downloadBlob(`${target.sprite.name}.sprite3`, blob));

/**
 * Bring in a file: a .sprite3 (an object or a HUD sprite) or a 3D model (.glb, .gltf, .obj) as a new object.
 * @param {VirtualMachine} vm the VM
 * @param {File} file the file
 * @return {Promise} done
 */
const importFile = async (vm, file) => {
    const ext = file.name.split('.').pop()
        .toLowerCase();
    try {
        if (ext === 'sprite3' || ext === 'sprite2') {
            await vm.addSprite(await file.arrayBuffer());
            print(`Imported ${file.name}`);
            return;
        }
        const part = await importModelFile(file);
        const target = await addObject(vm, part.name, {y: 50});
        target.cozier3d.model = {rev: 1, parts: [part], size: [100, 100, 100], center: [0, 0, 0]};
        touch();
        print(`Imported ${file.name}. Open Model to change it.`);
    } catch (e) {
        print(`Couldn't import ${file.name}: ${e.message || e}`);
    }
};

const ImportButton = ({vm}) => {
    const ref = useRef(null);
    return (
        <React.Fragment>
            <button
                className={styles.headButton}
                title="Import an object (.sprite3) or a 3D model (.glb, .gltf, .obj)"
                onClick={() => ref.current.click()}
            >{'Import'}</button>
            <input
                ref={ref}
                type="file"
                accept=".sprite3,.sprite2,.glb,.gltf,.obj"
                multiple
                hidden
                onChange={e => {
                    Array.from(e.target.files).forEach(file => importFile(vm, file));
                    e.target.value = '';
                }}
            />
        </React.Fragment>
    );
};

ImportButton.propTypes = {
    vm: PropTypes.object.isRequired // eslint-disable-line react/forbid-prop-types
};
import {setState, usePlusState} from '../store';
import {activateTab} from '../../reducers/editor-tab';
import {openSpriteLibrary} from '../../reducers/modals';
import {setFullScreen} from '../../reducers/mode';
import styles from './engine.css';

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

const SHAPE_LABELS = {box: 'Cube', sphere: 'Sphere', cylinder: 'Cylinder', cone: 'Cone', capsule: 'Capsule',
    plane: 'Plane', torus: 'Ring', wedge: 'Ramp'};
const MATERIAL_LABELS = {soft: 'Soft', toon: 'Toon', shiny: 'Shiny', metal: 'Metal', glow: 'Glow', glass: 'Glass'};
const BODY_LABELS = {
    none: ['No physics', 'Just there to look at. Nothing touches it.'],
    solid: ['Solid', 'Stays put and blocks things: ground, walls, crates.'],
    dynamic: ['Dynamic', 'Falls, bounces and slides. Push it with blocks.'],
    character: ['Character', 'Falls and walks into walls. Move it with blocks.'],
    zone: ['Zone', 'Blocks nothing, but knows when things touch it.']
};
const CAMERA_LABELS = {'follow': 'Follow behind', 'top-down': 'Look down at', 'eyes': 'First person',
    'free': 'Free'};
const PREFAB_ICONS = {player: 'person', coin: 'coin', wall: 'wall', platform: 'platform', ramp: 'wedge',
    zone: 'zone'};

const VIEWS = [
    {id: 'scene', label: 'Scene', icon: 'box'},
    {id: 'game', label: 'Game', icon: 'play'},
    {id: 0, label: 'Code', icon: 'code'},
    {id: 1, label: 'Looks', icon: 'sprite'},
    {id: 2, label: 'Sounds', icon: 'sound'},
    {id: 3, label: 'Particles', icon: 'sparkle'}
];

const round = v => Math.round(v * 100) / 100;

/* ---------- Scene tree ---------- */

const TreeItem = ({icon, name, selected, depth = 0, visible, onSelect, onRename, onToggle, onCode, onDelete,
    hasCode}) => {
    const [editing, setEditing] = useState(false);
    return (
        <div
            className={classNames(styles.item, {[styles.itemSelected]: selected})}
            style={{paddingLeft: `${0.5 + (depth * 0.875)}rem`}}
            onClick={onSelect}
            onDoubleClick={() => onRename && setEditing(true)}
        >
            <Icon
                name={icon}
                className={styles.itemIcon}
            />
            {editing ? (
                <input
                    className={styles.itemInput}
                    autoFocus // eslint-disable-line jsx-a11y/no-autofocus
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
    depth: PropTypes.number,
    hasCode: PropTypes.bool,
    icon: PropTypes.string,
    name: PropTypes.string,
    onCode: PropTypes.func,
    onDelete: PropTypes.func,
    onRename: PropTypes.func,
    onSelect: PropTypes.func,
    onToggle: PropTypes.func,
    selected: PropTypes.bool,
    visible: PropTypes.bool
};

const hasScripts = t => Object.values(t.blocks._blocks).some(b => b.topLevel && !b.shadow);

const SceneDock = ({vm, focus, onOpenCode, onOpenLibrary, viewRef}) => {
    const [filter, setFilter] = useState('');
    const stage = vm.runtime.getTargetForStage();
    const editing = vm.editingTarget;
    const sprites = vm.runtime.targets.filter(t => t.isOriginal && !t.isStage);
    const match = t => !filter || t.sprite.name.toLowerCase().includes(filter.toLowerCase());
    const objects = sprites.filter(t => t.cozier3d && match(t));
    const hud = sprites.filter(t => !t.cozier3d && match(t));
    const select = (t, f = null) => {
        vm.setEditingTarget(t.id);
        setState({engineFocus: f});
    };
    const item = t => (
        <TreeItem
            key={t.id}
            depth={1}
            hasCode={hasScripts(t)}
            icon={t.cozier3d ? t.cozier3d.shape : 'sprite'}
            name={t.sprite.name}
            selected={editing === t && !focus}
            visible={t.visible}
            onCode={() => {
                select(t);
                onOpenCode();
            }}
            onDelete={() => vm.deleteSprite(t.id)}
            onRename={name => vm.renameSprite(t.id, name)}
            onSelect={() => select(t)}
            onToggle={() => {
                t.setVisible(!t.visible);
                touch();
            }}
        />
    );
    const add = kind => {
        const p = viewRef.current ? viewRef.current.dropPoint() : [0, 0, 0];
        if (PREFABS[kind]) {
            addPrefab(vm, kind, {x: p[0], z: p[2]});
        } else {
            addObject(vm, SHAPE_LABELS[kind], {shape: kind, x: p[0], y: 50, z: p[2]});
        }
    };
    const dragStart = kind => e => {
        e.dataTransfer.setData('text/x-cozier3d', kind);
        e.dataTransfer.effectAllowed = 'copy';
    };
    return (
        <div className={styles.left}>
            <div
                className={classNames(styles.dock, styles.treeDock)}
                data-tour="tree"
            >
                <div className={styles.dockHead}>
                    <span className={styles.dockTitle}>{'Scene'}</span>
                    <input
                        className={styles.filter}
                        placeholder="Filter"
                        value={filter}
                        onChange={e => setFilter(e.target.value)}
                    />
                    <ImportButton vm={vm} />
                </div>
                <div className={styles.tree}>
                    {stage ? (
                        <TreeItem
                            icon="world"
                            name="World"
                            hasCode={hasScripts(stage)}
                            selected={editing === stage && !focus}
                            onCode={() => {
                                select(stage);
                                onOpenCode();
                            }}
                            onSelect={() => select(stage)}
                        />
                    ) : null}
                    {stage ? (
                        <TreeItem
                            depth={1}
                            icon="camera"
                            name="Camera"
                            selected={focus === 'camera'}
                            onSelect={() => select(stage, 'camera')}
                        />
                    ) : null}
                    <div className={styles.group}>
                        <span>{'Objects'}</span>
                        <span className={styles.count}>{objects.length}</span>
                    </div>
                    {objects.map(item)}
                    <div className={styles.group}>
                        <span>{'HUD (2D)'}</span>
                        <span className={styles.count}>{hud.length}</span>
                    </div>
                    {hud.map(item)}
                    {!hud.length ? <div className={styles.empty}>{'2D sprites draw on top of the game.'}</div> : null}
                </div>
            </div>
            <div
                className={classNames(styles.dock, styles.addDock)}
                data-tour="add"
            >
                <div className={styles.dockHead}>
                    <span className={styles.dockTitle}>{'Add'}</span>
                    <span className={styles.dockHint}>{'click or drag in'}</span>
                </div>
                <div className={styles.addBody}>
                    <div className={styles.addLabel}>{'Shapes'}</div>
                    <div className={styles.tiles}>
                        {SHAPES.map(s => (
                            <button
                                key={s}
                                className={styles.tile}
                                draggable
                                title={`Add a ${SHAPE_LABELS[s].toLowerCase()}`}
                                onClick={() => add(s)}
                                onDragStart={dragStart(s)}
                            >
                                <Icon
                                    name={s}
                                    size={20}
                                />
                                <span>{SHAPE_LABELS[s]}</span>
                            </button>
                        ))}
                    </div>
                    <div className={styles.addLabel}>{'Ready-made'}</div>
                    <div className={styles.tiles}>
                        {Object.keys(PREFABS).map(k => (
                            <button
                                key={k}
                                className={styles.tile}
                                draggable
                                title={PREFABS[k].scripts ? `${PREFABS[k].name}, with starter code` : PREFABS[k].name}
                                onClick={() => add(k)}
                                onDragStart={dragStart(k)}
                            >
                                <Icon
                                    name={PREFAB_ICONS[k]}
                                    size={20}
                                />
                                <span>{PREFABS[k].name}</span>
                                {PREFABS[k].scripts ? <i className={styles.tileDot} /> : null}
                            </button>
                        ))}
                    </div>
                    <div className={styles.addLabel}>{'HUD'}</div>
                    <div className={styles.addRow}>
                        <button
                            className={styles.button}
                            onClick={() => addHudSprite(vm)}
                        >
                            <Icon name="hud" />
                            {'Paint a 2D sprite'}
                        </button>
                        <button
                            className={styles.button}
                            onClick={onOpenLibrary}
                        >
                            <Icon name="library" />
                            {'Library'}
                        </button>
                    </div>
                </div>
            </div>
        </div>
    );
};

SceneDock.propTypes = {
    focus: PropTypes.string,
    onOpenCode: PropTypes.func,
    onOpenLibrary: PropTypes.func,
    viewRef: PropTypes.object, // eslint-disable-line react/forbid-prop-types
    vm: PropTypes.object.isRequired // eslint-disable-line react/forbid-prop-types
};

/* ---------- Inspector ---------- */

const ObjectInspector = ({vm, target, onOpenCode, onOpenLooks, onOpenModel}) => {
    const o = target.cozier3d;
    const [linked, setLinked] = useState(false);
    const set = patch => updateObject(target, patch);
    const setScale = (axis, v) => {
        if (!linked) return set({[axis]: v});
        const k = o[axis] ? v / o[axis] : 1;
        set({sx: round(o.sx * k), sy: round(o.sy * k), sz: round(o.sz * k)});
    };
    const body = BODY_LABELS[o.body] || BODY_LABELS.solid;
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
                <Row label="Size %">
                    {['x', 'y', 'z'].map(a => (
                        <NumberField
                            key={a}
                            axis={a}
                            label={a.toUpperCase()}
                            value={o[`s${a}`]}
                            onChange={v => setScale(`s${a}`, v)}
                        />
                    ))}
                    <button
                        className={classNames(styles.link, {[styles.linkOn]: linked})}
                        title={linked ? 'Sizes change together' : 'Change sizes separately'}
                        onClick={() => setLinked(!linked)}
                    ><Icon name="link" /></button>
                </Row>
            </Section>
            <Section title="Look">
                <Row label="Shape">
                    <Select
                        value={o.shape}
                        options={SHAPES.map(s => [s, SHAPE_LABELS[s]])}
                        onChange={v => set({shape: v})}
                    />
                </Row>
                <Row label="Color">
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
                </Row>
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
                        label={o.shadow ? 'Casts a shadow' : 'No shadow'}
                        onChange={v => set({shadow: v})}
                    />
                </Row>
            </Section>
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
                {o.body === 'dynamic' || o.body === 'character' ? (
                    <React.Fragment>
                        <Row label="Bounce">
                            <Slider
                                min={0}
                                max={100}
                                value={o.bounce}
                                format={v => `${v}%`}
                                onChange={v => set({bounce: v})}
                            />
                        </Row>
                        <Row label="Friction">
                            <Slider
                                min={0}
                                max={100}
                                value={o.friction}
                                format={v => `${v}%`}
                                onChange={v => set({friction: v})}
                            />
                        </Row>
                    </React.Fragment>
                ) : null}
            </Section>
            <div className={styles.actions}>
                <button
                    className={styles.button}
                    onClick={onOpenCode}
                ><Icon name="code" />{hasScripts(target) ? 'Edit code' : 'Add code'}</button>
                <button
                    className={styles.button}
                    onClick={onOpenModel}
                ><Icon name={o.shape} />{'Edit model'}</button>
                <button
                    className={styles.button}
                    onClick={() => vm.duplicateSprite(target.id)}
                ><Icon name="copy" />{'Duplicate'}</button>
                <button
                    className={styles.button}
                    title="Save this object with its code, sounds and model as a .sprite3 file"
                    onClick={() => exportObject(vm, target)}
                >{'Export'}</button>
                <button
                    className={classNames(styles.button, styles.quiet)}
                    title="Use it as a 2D HUD sprite instead"
                    onClick={() => {
                        makeObject(target, false);
                        onOpenLooks();
                    }}
                ><Icon name="hud" />{'Make 2D'}</button>
            </div>
        </React.Fragment>
    );
};

ObjectInspector.propTypes = {
    onOpenCode: PropTypes.func,
    onOpenLooks: PropTypes.func,
    onOpenModel: PropTypes.func,
    target: PropTypes.object.isRequired, // eslint-disable-line react/forbid-prop-types
    vm: PropTypes.object.isRequired // eslint-disable-line react/forbid-prop-types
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
        vm.setStageSize(clampScreen(w), clampScreen(h));
        if (vm.storeProjectOptions) vm.storeProjectOptions();
    };
    return (
        <Section title="Game screen">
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
            <ScreenSize vm={vm} />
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
            <Section title="Fog">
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
            <Section
                title="Project"
                defaultOpen={false}
            >
                <Row
                    label="Space"
                    hint="Switching to 2D hides the world. Your objects are kept, so you can switch back."
                >
                    <button
                        className={styles.button}
                        onClick={() => setSpace('2d')}
                    >{'Switch to 2D'}</button>
                </Row>
            </Section>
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
                {cam.mode !== 'free' ? (
                    <Row label="Target">
                        <Select
                            value={cam.target}
                            options={[['', '(nothing)']].concat(names.map(n => [n, n]))}
                            onChange={v => set({target: v})}
                        />
                    </Row>
                ) : null}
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

const HudInspector = ({target, onOpenLooks}) => {
    const set = fn => {
        fn();
        touch();
    };
    return (
        <React.Fragment>
            <Section title="2D sprite">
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
                    label="Layer"
                    hint="HUD sprites draw on top of the 3D world, like a screen overlay."
                >
                    <Toggle
                        value={target.visible}
                        label={target.visible ? 'Shown' : 'Hidden'}
                        onChange={v => set(() => target.setVisible(v))}
                    />
                </Row>
            </Section>
            <div className={styles.actions}>
                <button
                    className={styles.button}
                    onClick={onOpenLooks}
                ><Icon name="sprite" />{'Edit looks'}</button>
                <button
                    className={classNames(styles.button, styles.quiet)}
                    onClick={() => makeObject(target, true)}
                ><Icon name="box" />{'Make 3D'}</button>
            </div>
        </React.Fragment>
    );
};

HudInspector.propTypes = {
    onOpenLooks: PropTypes.func,
    target: PropTypes.object.isRequired // eslint-disable-line react/forbid-prop-types
};

const Inspector = ({vm, focus, viewRef, onOpenCode, onOpenLooks, onOpenModel}) => {
    useTick(isPlaying() ? 150 : 1000);
    const t = vm.editingTarget;
    let icon = 'world';
    let title = 'World';
    let body = null;
    if (focus === 'camera') {
        icon = 'camera';
        title = 'Camera';
        body = (<CameraInspector
            vm={vm}
            viewRef={viewRef}
        />);
    } else if (!t || t.isStage) {
        body = <WorldInspector vm={vm} />;
    } else if (t.cozier3d) {
        icon = t.cozier3d.shape;
        title = t.sprite.name;
        body = (<ObjectInspector
            key={t.id}
            target={t}
            vm={vm}
            onOpenCode={onOpenCode}
            onOpenLooks={onOpenLooks}
            onOpenModel={onOpenModel}
        />);
    } else {
        icon = 'sprite';
        title = t.sprite.name;
        body = (<HudInspector
            target={t}
            onOpenLooks={onOpenLooks}
        />);
    }
    return (
        <div
            className={classNames(styles.dock, styles.right)}
            data-tour="inspector"
        >
            <div className={styles.dockHead}>
                <span className={styles.dockTitle}>{'Inspector'}</span>
            </div>
            <div className={styles.inspectHead}>
                <Icon
                    name={icon}
                    size={18}
                />
                {t && !t.isStage && focus !== 'camera' ? (
                    <input
                        key={`${t.id}-${t.sprite.name}`}
                        className={styles.nameInput}
                        defaultValue={title}
                        onBlur={e => {
                            const v = e.target.value.trim();
                            if (v && v !== t.sprite.name) vm.renameSprite(t.id, v);
                        }}
                        onKeyDown={e => {
                            if (e.key === 'Enter') e.target.blur();
                        }}
                    />
                ) : <span className={styles.inspectTitle}>{title}</span>}
                {isPlaying() ? <span className={styles.livePill}>{'live'}</span> : null}
            </div>
            <div className={styles.inspectBody}>{body}</div>
        </div>
    );
};

Inspector.propTypes = {
    focus: PropTypes.string,
    onOpenModel: PropTypes.func,
    onOpenCode: PropTypes.func,
    onOpenLooks: PropTypes.func,
    viewRef: PropTypes.object, // eslint-disable-line react/forbid-prop-types
    vm: PropTypes.object.isRequired // eslint-disable-line react/forbid-prop-types
};

/* ---------- Scene view ---------- */

const TOOLS = [
    {id: 'select', icon: 'select', key: 'Q', label: 'Select'},
    {id: 'move', icon: 'move', key: 'W', label: 'Move'},
    {id: 'rotate', icon: 'rotate', key: 'E', label: 'Rotate'},
    {id: 'scale', icon: 'scale', key: 'R', label: 'Scale'}
];

const SceneView = ({vm, visible, viewRef}) => {
    const hostRef = useRef(null);
    const [tool, setTool] = useState('move');
    const [snap, setSnap] = useState(false);
    const [local, setLocal] = useState(false);
    const [grid, setGrid] = useState(true);
    const [viewMenu, setViewMenu] = useState(false);
    const [over, setOver] = useState(false);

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
            else if (k === 'f' && viewRef.current) viewRef.current.focusSelected();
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
        const kind = e.dataTransfer.getData('text/x-cozier3d');
        if (!kind || !viewRef.current) return;
        e.preventDefault();
        const p = viewRef.current.dropPoint(e.clientX, e.clientY);
        if (PREFABS[kind]) {
            addPrefab(vm, kind, {x: Math.round(p[0]), z: Math.round(p[2])});
        } else {
            addObject(vm, SHAPE_LABELS[kind], {shape: kind, x: Math.round(p[0]), y: Math.round(p[1] + 50),
                z: Math.round(p[2])});
        }
    };

    return (
        <div
            className={classNames(styles.scene, {[styles.hidden]: !visible})}
            onDragOver={e => {
                if (Array.from(e.dataTransfer.types).includes('text/x-cozier3d')) e.preventDefault();
            }}
            onDrop={onDrop}
            onMouseEnter={() => setOver(true)}
            onMouseLeave={() => setOver(false)}
        >
            <div
                className={styles.canvasHost}
                ref={hostRef}
            />
            <div className={styles.toolbar}>
                {TOOLS.map(t => (
                    <button
                        key={t.id}
                        className={classNames(styles.tool, {[styles.toolOn]: tool === t.id})}
                        title={`${t.label} (${t.key})`}
                        onClick={() => setTool(t.id)}
                    ><Icon name={t.icon} /></button>
                ))}
                <span className={styles.sep} />
                <button
                    className={classNames(styles.tool, {[styles.toolOn]: local})}
                    title={local ? 'Handles follow the object' : 'Handles follow the world'}
                    onClick={() => setLocal(!local)}
                ><Icon name={local ? 'local' : 'world'} /></button>
                <button
                    className={classNames(styles.tool, {[styles.toolOn]: snap})}
                    title="Snap (25 units, 15°)"
                    onClick={() => setSnap(!snap)}
                ><Icon name="magnet" /></button>
                <button
                    className={classNames(styles.tool, {[styles.toolOn]: grid})}
                    title="Grid"
                    onClick={() => setGrid(!grid)}
                ><Icon name="grid" /></button>
                <span className={styles.sep} />
                <button
                    className={styles.tool}
                    title="Focus on the selection (F)"
                    onClick={() => viewRef.current && viewRef.current.focusSelected()}
                ><Icon name="focus" /></button>
                <div className={styles.viewMenuWrap}>
                    <button
                        className={styles.textTool}
                        onClick={() => setViewMenu(!viewMenu)}
                    >{'View'}</button>
                    {viewMenu ? (
                        <div
                            className={styles.menu}
                            onMouseLeave={() => setViewMenu(false)}
                        >
                            {['perspective', 'top', 'front', 'side'].map(p => (
                                <button
                                    key={p}
                                    className={styles.menuItem}
                                    onClick={() => {
                                        if (viewRef.current) viewRef.current.viewFrom(p);
                                        setViewMenu(false);
                                    }}
                                >{p[0].toUpperCase() + p.slice(1)}</button>
                            ))}
                        </div>
                    ) : null}
                </div>
            </div>
            <div className={styles.hint}>
                {'Drag to orbit · right-drag to pan · scroll to zoom · double-click to focus'}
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

const CenterBar = ({vm, view, onView, targetIsStage, isObject, onFullScreen}) => {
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
            <div
                className={styles.views}
                data-tour="views"
            >
                {VIEWS.map(v => {
                    // A 3D object's looks are its model
                    const id = v.id === 1 && isObject ? 'model' : v.id;
                    let label = v.label;
                    if (v.id === 1 && targetIsStage) label = 'Backdrops';
                    if (id === 'model') label = 'Model';
                    return (
                        <button
                            key={v.id}
                            className={classNames(styles.viewTab, {[styles.viewOn]: view === id})}
                            onClick={() => onView(id)}
                        >
                            <Icon name={id === 'model' ? 'box' : v.icon} />
                            {label}
                        </button>
                    );
                })}
            </div>
            <div
                className={styles.runBar}
                data-tour="run"
            >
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
                <button
                    className={classNames(styles.run, styles.helpButton)}
                    title="Show the tour"
                    onClick={() => setState({engineTour: 0})}
                >{'?'}</button>
            </div>
        </div>
    );
};

CenterBar.propTypes = {
    isObject: PropTypes.bool,
    onFullScreen: PropTypes.func,
    onView: PropTypes.func,
    targetIsStage: PropTypes.bool,
    view: PropTypes.oneOfType([PropTypes.string, PropTypes.number]),
    vm: PropTypes.object.isRequired // eslint-disable-line react/forbid-prop-types
};

const Output = ({vm}) => {
    const [open, setOpen] = useState(true);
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
    const objects = vm.runtime.targets.filter(t => t.cozier3d).length;
    return (
        <div
            className={classNames(styles.dock, styles.bottom, {[styles.bottomOpen]: open})}
            data-engine-output
        >
            <div className={styles.dockHead}>
                <button
                    className={styles.outTab}
                    onClick={() => setOpen(!open)}
                >
                    <Icon
                        name="chevron"
                        size={12}
                        className={classNames(styles.chev, {[styles.chevOpen]: open})}
                    />
                    {'Output'}
                    {lines.length ? <span className={styles.count}>{lines.length}</span> : null}
                </button>
                <span className={styles.status}>{`${objects} objects · ${fps} fps`}</span>
                {open ? (
                    <button
                        className={styles.textTool}
                        onClick={clearLog}
                    >{'Clear'}</button>
                ) : null}
            </div>
            {open ? (
                <div
                    className={styles.outList}
                    ref={listRef}
                >
                    {lines.length ? lines.map((l, i) => (
                        <div
                            key={i}
                            className={styles.outLine}
                        >
                            <span>{l.time.toLocaleTimeString([], {hour: '2-digit', minute: '2-digit',
                                second: '2-digit'})}</span>
                            {l.text}
                        </div>
                    )) : (
                        <div className={styles.outEmpty}>
                            {'Use the "print" block (Camera & World) to write messages here while your game runs.'}
                        </div>
                    )}
                </div>
            ) : null}
        </div>
    );
};

Output.propTypes = {
    vm: PropTypes.object.isRequired // eslint-disable-line react/forbid-prop-types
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

const Engine = ({vm, activeTabIndex, targetIsStage, onActivateTab, onOpenLibrary, onFullScreen}) => {
    useStore();
    const plus = usePlusState();
    const viewRef = useRef(null);
    const editing = vm.editingTarget;
    const editingObject = editing && editing.cozier3d ? (editing.isOriginal ? editing : editing.sprite.clones[0]) : null;
    let view = plus.engineView === undefined ? 'scene' : plus.engineView;
    if (view === 'model' && !editingObject) view = 'scene';
    const OWN_VIEWS = ['scene', 'game', 'model'];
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
        return () => {
            root.classList.remove('cozier-engine-scene');
            root.classList.remove('cozier-game-view');
        };
    }, [view]);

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

    // First visit: show the tour
    useEffect(() => {
        if (shouldShowTour()) setState({engineTour: 0});
    }, []);

    const showView = id => {
        if (OWN_VIEWS.includes(id)) {
            setState({engineView: id});
        } else {
            setState({engineView: 'tabs'});
            onActivateTab(id);
        }
    };
    if (getSpace() !== '3d') return null;
    return (
        <React.Fragment>
            <div
                className={styles.anchor}
                data-engine-main
            />
            <SceneDock
                focus={plus.engineFocus || null}
                viewRef={viewRef}
                vm={vm}
                onOpenCode={() => showView(0)}
                onOpenLibrary={onOpenLibrary}
            />
            <CenterBar
                isObject={!!editingObject}
                targetIsStage={targetIsStage}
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
            <Output vm={vm} />
            <Splitters />
            {typeof plus.engineTour === 'number' ? <Tour step={plus.engineTour} /> : null}
            <Inspector
                focus={plus.engineFocus || null}
                viewRef={viewRef}
                vm={vm}
                onOpenCode={() => showView(0)}
                onOpenLooks={() => showView(1)}
                onOpenModel={() => showView('model')}
            />
            {view === 'model' && editingObject ? (
                <ModelView
                    key={editingObject.id}
                    target={editingObject}
                />
            ) : null}
        </React.Fragment>
    );
};

Engine.propTypes = {
    activeTabIndex: PropTypes.number,
    onActivateTab: PropTypes.func,
    onFullScreen: PropTypes.func,
    onOpenLibrary: PropTypes.func,
    targetIsStage: PropTypes.bool,
    vm: PropTypes.object.isRequired // eslint-disable-line react/forbid-prop-types
};

export default connect(
    state => ({
        activeTabIndex: state.scratchGui.editorTab.activeTabIndex,
        targetIsStage: !!(state.scratchGui.targets.stage &&
            state.scratchGui.targets.stage.id === state.scratchGui.targets.editingTarget)
    }),
    dispatch => ({
        onActivateTab: tab => dispatch(activateTab(tab)),
        onOpenLibrary: () => dispatch(openSpriteLibrary()),
        onFullScreen: () => dispatch(setFullScreen(true))
    })
)(Engine);
