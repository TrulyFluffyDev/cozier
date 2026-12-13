/**
 * The Animate tab: bring any 3D object of the project to life. Pick a part, turn it, and a key appears on the
 * timeline; or start from a ready-made move. The animations are saved in the model and played by blocks.
 */
import classNames from 'classnames';
import PropTypes from 'prop-types';
import React, {useEffect, useRef, useState} from 'react';

import Icon from './icons.jsx';
import Menu from './menu.jsx';
import PoseEditor from './pose-editor';
import Timeline, {times} from './timeline.jsx';
import {NumberField, Row, Section, Select, Toggle} from './fields.jsx';
import {hasModel, modelFromObject} from './model';
import {ACCEPT, importAnimations} from './import-model';
import {pickedFiles} from './gather-files';
import {
    EASING_NAMES, PRESETS, REST, ROLES, ROOT, changeKeys, connect, copyPose, emptyAnim, jointOf, jointsOf, makePreset,
    mirrorPose, retarget, sample, setKey, stretch, uniqueName
} from './rig';
import {attachParts, patchJoint} from './bones';
import {BonePanel, ControlPanel} from './rig-panels.jsx';
import {objectTargets, print, touch} from './state';
import styles from './engine.css';

const TOOLS = [
    ['rotate', 'rotate', 'Rotate (R)', 'r'],
    ['move', 'move', 'Move (G)', 'g'],
    ['scale', 'scale', 'Scale (S)', 's'],
    ['joint', 'bone', 'Move the joint: the place the part turns around (J)', 'j']
];
const HISTORY = 60;
const FRAME = 1 / 30;
const round = v => Math.round(v * 100) / 100;

let copied = null; // a pose, kept while you go to another animation

const AnimateView = ({target, vm, onImport}) => {
    const hostRef = useRef(null);
    const viewRef = useRef(null);
    const fileRef = useRef(null);
    const folderRef = useRef(null);
    const animFileRef = useRef(null);
    const undoRef = useRef([]);
    const redoRef = useRef([]);
    const overRef = useRef(false);
    const liveRef = useRef({});
    const draggingRef = useRef(false);
    const [, setRev] = useState(0);
    const [animId, setAnimId] = useState(null);
    const [part, setPart] = useState(null); // picked part, or ROOT
    const [time, setTime] = useState(0);
    const [playing, setPlaying] = useState(false);
    const [picked, setPicked] = useState(null); // picked keys: {ids, t}
    const [tool, setTool] = useState('rotate');
    const [bones, setBones] = useState(true);
    const [naming, setNaming] = useState(null);
    const o = target.cozier3d;
    const plain = useRef(null);
    if (!hasModel(o) && !plain.current) plain.current = modelFromObject(o);
    const model = hasModel(o) ? o.model : plain.current;
    const anims = model.anims || [];
    const anim = anims.find(a => a.id === animId) || anims[0] || null;
    const joints = jointsOf(model);
    const rigged = !!model.bones;
    const selected = part === ROOT || joints.some(p => p.id === part) ? part : null;
    const chosen = joints.find(p => p.id === selected) || null;
    const pose = anim ? sample(anim, time) : {};
    const own = (selected && pose[selected]) || REST;

    const save = next => {
        o.model = Object.assign({size: [100, 100, 100], center: [0, 0, 0]}, next);
        delete o.tex; // it's on the part now
        setRev(r => r + 1);
        touch();
    };
    /** Save a changed model (they are never changed in place, so undo just keeps the old one). */
    const commit = (next, remember = true) => {
        if (remember) {
            undoRef.current.push(hasModel(o) ? o.model : null);
            redoRef.current = [];
            if (undoRef.current.length > HISTORY) undoRef.current.shift();
        }
        save(next);
    };
    const travel = (from, to) => {
        if (!from.current.length) return;
        to.current.push(o.model || null);
        const before = from.current.pop();
        setPicked(null);
        if (before) save(before);
        else {
            delete o.model;
            setRev(r => r + 1);
            touch();
        }
    };
    const undo = () => travel(undoRef, redoRef);
    const redo = () => travel(redoRef, undoRef);

    const withAnims = (list, remember) => commit(Object.assign({}, model, {anims: list}), remember);
    const changeAnim = (next, remember) => withAnims(anims.map(a => (a.id === next.id ? next : a)), remember);
    const addAnim = made => {
        withAnims(anims.concat(made));
        setAnimId(made.id);
        setTime(0);
        setPicked(null);
        return made;
    };
    const addPreset = kind => {
        addAnim(makePreset(model, kind));
        setPlaying(true);
    };

    /** Set parts' poses at the current moment. A part that didn't move yet also gets a key at the start. */
    const keyed = (from, values) => {
        let next = from;
        Object.keys(values).forEach(id => {
            if (!next.keys[id] && time > 0.02) next = setKey(next, id, 0, copyPose(REST));
            next = setKey(next, id, time, values[id]);
        });
        return next;
    };
    const putPose = (values, remember) => {
        if (anim) {
            changeAnim(keyed(anim, values), remember);
        } else {
            const made = emptyAnim(model);
            withAnims([keyed(made, values)], remember);
            setAnimId(made.id);
        }
    };
    const patchPart = (id, patch, remember) => commit(patchJoint(model, id, patch), remember);
    const moveJoint = (patch, remember) => patchPart(selected,
        {joint: Object.assign({}, jointOf(chosen), patch)}, remember);
    const connectAll = () => commit(rigged ? attachParts(model, model.parts.map(p => p.id)) :
        Object.assign({}, model, {parts: connect(model, viewRef.current.boxes())}));

    const removeKeys = () => {
        if (!anim) return;
        if (picked) changeAnim(changeKeys(anim, picked.ids, picked.t, null));
        else if (selected && anim.keys[selected]) changeAnim(changeKeys(anim, [selected], time, null));
        setPicked(null);
    };
    const copy = () => {
        copied = {pose, model};
    };
    const paste = mirrored => {
        if (!copied) return;
        const values = {};
        const got = mirrored ? mirrorPose(copied.model, copied.pose) : copied.pose;
        // Parts that moved here but not in the copy go back to rest
        Object.keys(pose).forEach(id => {
            values[id] = copyPose(REST);
        });
        Object.keys(got).forEach(id => {
            if (id === ROOT || joints.some(p => p.id === id)) values[id] = copyPose(got[id]);
        });
        putPose(values);
    };
    const keyEverything = () => {
        const values = {};
        joints.filter(p => p.role || joints.length < 2 || p.tip || pose[p.id]).forEach(p => {
            values[p.id] = copyPose(pose[p.id] || REST);
        });
        if (pose[ROOT]) values[ROOT] = copyPose(pose[ROOT]);
        putPose(values);
    };
    const look = t => {
        setPlaying(false);
        setTime(t);
    };
    const playOrPause = () => {
        if (playing) look(round(time));
        else if (anim) setPlaying(true);
    };
    const step = by => anim && look(round(Math.max(0, Math.min(anim.len, time + by))));
    const nextKey = way => {
        if (!anim) return;
        const all = times(Object.values(anim.keys));
        const found = way > 0 ? all.find(t => t > time + 0.02) : all.reverse().find(t => t < time - 0.02);
        if (found !== undefined) look(found);
    };

    // Clicking hair or eyes means the head they're on; pick them in the list to move them alone
    const pickInView = id => {
        if (rigged) {
            setPart(id);
            return;
        }
        let p = model.parts.find(x => x.id === id);
        while (p && !p.role && jointOf(p).parent && model.parts.some(x => x.role)) {
            const parent = jointOf(p).parent;
            p = model.parts.find(x => x.id === parent);
        }
        setPart(p ? p.id : null);
    };

    liveRef.current = {anim,
        time,
        playing,
        pickInView,
        setTime,
        setPlaying,
        // Everything you do in one drag is one step to undo
        drag: values => {
            const first = !draggingRef.current;
            draggingRef.current = true;
            putPose(values, first);
        },
        joint: (id, [x, y, z]) => {
            const first = !draggingRef.current;
            draggingRef.current = true;
            patchPart(id, {joint: Object.assign({}, jointOf(joints.find(p => p.id === id)), {x, y, z})}, first);
        }};

    useEffect(() => {
        const view = new PoseEditor(hostRef.current, {
            pick: id => liveRef.current.pickInView(id),
            pose: (id, value) => liveRef.current.drag({[id]: value}),
            joint: (id, at) => liveRef.current.joint(id, at),
            done: () => {
                draggingRef.current = false;
            },
            frame: dt => {
                const l = liveRef.current;
                if (!l.playing || !l.anim) return;
                const t = l.time + dt;
                if (t < l.anim.len) l.setTime(t);
                else if (l.anim.loop) l.setTime(t % l.anim.len);
                else {
                    l.setTime(l.anim.len);
                    l.setPlaying(false);
                }
            }
        });
        viewRef.current = view;
        view.setModel(model);
        view.frame();
        // New parts find out by themselves what they hang from
        if (hasModel(o) && !model.bones && model.parts.length > 1 && model.parts.some(p => !p.joint)) {
            const all = connect(model, view.boxes());
            save(Object.assign({}, model, {parts: model.parts.map((p, i) => (p.joint ? p : all[i]))}));
        }
        return () => {
            view.dispose();
            viewRef.current = null;
        };
    }, [target.id]);
    useEffect(() => viewRef.current && viewRef.current.setModel(model), [model]);
    useEffect(() => viewRef.current && viewRef.current.setPose(tool === 'joint' && !playing ? {} : pose),
        [model, anim, time, tool, playing]);
    useEffect(() => viewRef.current && viewRef.current.select(selected), [selected]);
    // Expression keys show where the playhead is
    const facesAt = t => {
        const out = {};
        ((anim && anim.faces) || []).forEach(k => {
            if (k.t <= t + 1e-6) out[k.set] = k.item;
        });
        return out;
    };
    useEffect(() => viewRef.current && viewRef.current.setFaces(facesAt(time)), [time, anim, model]);
    const keyFace = (set, item) => {
        const t = Math.round(time * 1000) / 1000;
        const faces = ((anim && anim.faces) || []).filter(k => !(k.set === set && Math.abs(k.t - t) < 1e-3));
        if (item !== null) faces.push({t, set, item});
        changeAnim(Object.assign({}, anim, {faces: faces.sort((a, b) => a.t - b.t)}));
    };
    const importAnims = async files => {
        try {
            const {anims: found, notes} = await importAnimations(files, model);
            notes.forEach(print);
            if (!found.length) return;
            withAnims(anims.concat(found));
            setAnimId(found[0].id);
            print(`Imported ${found.length} animation${found.length > 1 ? 's' : ''}: ${found.map(a => a.name).join(', ')}`);
        } catch (e) {
            print(`Couldn't import animations: ${e.message || e}`);
        }
    };
    useEffect(() => viewRef.current && viewRef.current.setMode(tool), [tool]);
    useEffect(() => viewRef.current && viewRef.current.setBones(bones && !playing), [bones, playing]);

    const keyRef = useRef(null);
    keyRef.current = e => {
        const tag = e.target && e.target.tagName;
        if (!overRef.current || ['INPUT', 'SELECT', 'TEXTAREA'].includes(tag)) return;
        const key = e.key.toLowerCase();
        const ctrl = e.ctrlKey || e.metaKey;
        const way = TOOLS.find(t => t[3] === key);
        const action = ctrl ? {z: e.shiftKey ? redo : undo, y: redo, c: copy, v: () => paste(e.shiftKey)}[key] :
            (way && (() => setTool(way[0]))) || {' ': playOrPause,
                'i': () => selected && putPose({[selected]: copyPose(own)}),
                'x': removeKeys,
                'delete': removeKeys,
                'arrowleft': () => step(-FRAME),
                'arrowright': () => step(FRAME),
                'arrowup': () => nextKey(1),
                'arrowdown': () => nextKey(-1),
                'home': () => viewRef.current.frame(),
                '.': () => viewRef.current.frame(),
                'escape': () => setPart(null)}[key];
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

    const others = objectTargets(vm.runtime, false).filter(t => t.cozier3d.shape !== 'sprite');
    const withMoves = others.filter(t => t !== target && hasModel(t.cozier3d) && (t.cozier3d.model.anims || []).length);
    const presetItems = group => Object.keys(PRESETS).filter(k => PRESETS[k].group === group)
        .map(k => ({label: PRESETS[k].name, onClick: () => addPreset(k)}));
    const addItems = [
        {label: 'Empty', icon: 'plus', onClick: () => addAnim(emptyAnim(model))},
        {title: 'Character'},
        ...presetItems('Character'),
        {title: 'Anything'},
        ...presetItems('Anything'),
        ...(withMoves.length ? [{title: 'From another object'}] : []),
        ...withMoves.map(t => ({label: t.sprite.name,
            icon: t.cozier3d.shape,
            onClick: () => {
                let made = anims;
                t.cozier3d.model.anims.forEach(a => {
                    const moved = retarget(a, t.cozier3d.model, model);
                    made = made.concat(Object.assign(moved, {name: uniqueName(made, a.name)}));
                });
                withAnims(made);
                setAnimId(made[made.length - 1].id);
            }}))
    ];
    const iconTool = (icon, title, on, onClick, disabled) => (
        <button
            key={title}
            className={classNames(styles.tool, {[styles.toolOn]: on})}
            disabled={disabled}
            title={title}
            onClick={onClick}
        ><Icon name={icon} /></button>
    );
    const textTool = (label, title, onClick, disabled) => (
        <button
            className={styles.textTool}
            disabled={disabled}
            title={title}
            onClick={onClick}
        >{label}</button>
    );
    const setOwn = (what, i, v) => {
        const next = copyPose(own);
        next[what][i] = v;
        putPose({[selected]: next});
    };
    // The key that decides how the part moves on from here
    const keyNow = anim && selected && (anim.keys[selected] || []).filter(k => k.t <= time + 0.012).pop();
    const partNames = joints.map(p => [p.id, p.name]);

    return (
        <div
            className={styles.model}
            onPointerMove={() => {
                overRef.current = true;
            }}
            onPointerLeave={() => {
                overRef.current = false;
            }}
        >
            <div className={styles.modelBar}>
                <select
                    className={styles.modeSelect}
                    title="The object to animate"
                    value={target.id}
                    onChange={e => {
                        if (e.target.value === 'import') fileRef.current.click();
                        else if (e.target.value === 'anims') animFileRef.current.click();
                        else if (e.target.value === 'folder') folderRef.current.click();
                        else vm.setEditingTarget(e.target.value);
                    }}
                >
                    {others.map(t => (
                        <option
                            key={t.id}
                            value={t.id}
                        >{t.sprite.name}</option>
                    ))}
                    <option value="import">{'Import a model…'}</option>
                    <option value="folder">{'Import a folder…'}</option>
                    <option value="anims">{'Import animations for this model…'}</option>
                </select>
                <input
                    ref={animFileRef}
                    type="file"
                    accept={ACCEPT}
                    multiple
                    hidden
                    onChange={e => {
                        importAnims(pickedFiles(e.target.files));
                        e.target.value = '';
                    }}
                />
                <input
                    ref={fileRef}
                    type="file"
                    accept={`${ACCEPT},.mtl,.bin,image/*`}
                    multiple
                    hidden
                    onChange={e => {
                        onImport(pickedFiles(e.target.files));
                        e.target.value = '';
                    }}
                />
                <input
                    ref={folderRef}
                    type="file"
                    webkitdirectory=""
                    hidden
                    onChange={e => {
                        onImport(pickedFiles(e.target.files));
                        e.target.value = '';
                    }}
                />
                <span className={styles.sep} />
                {textTool('Copy', 'Copy this pose (Ctrl+C)', copy, !anim)}
                {textTool('Paste', 'Paste the pose here (Ctrl+V)', () => paste(false), !copied)}
                {textTool('Mirror', 'Paste it with left and right swapped (Ctrl+Shift+V)', () => paste(true), !copied)}
                {textTool('Key all', 'Make a key for every part at this moment', keyEverything)}
                <span className={styles.grow} />
                {model.parts.length > 1 ? textTool('Connect parts',
                    'Work out from the names and places of the parts what hangs from what', connectAll) : null}
                {iconTool('bone', 'Show joints', bones, () => setBones(!bones))}
                <span className={styles.sep} />
                {iconTool('undo', 'Undo (Ctrl+Z)', false, undo, !undoRef.current.length)}
                {iconTool('redo', 'Redo (Ctrl+Shift+Z)', false, redo, !redoRef.current.length)}
            </div>
            <div className={styles.modelBody}>
                <div className={styles.animMain}>
                    <div className={styles.modelViewport}>
                        <div
                            ref={hostRef}
                            className={styles.canvasHost}
                        />
                        <div className={styles.shelf}>
                            {TOOLS.map(([id, icon, title]) => iconTool(icon, title, tool === id, () => setTool(id)))}
                        </div>
                    </div>
                    <div className={styles.transport}>
                        {iconTool('first', 'To the start', false, () => setTime(0), !anim)}
                        {iconTool(playing ? 'pause' : 'play', 'Play (Space)', playing, playOrPause, !anim)}
                        <span className={styles.clock}>{`${time.toFixed(2)} s`}</span>
                        {iconTool('key', 'Key the picked part here (I)', false,
                            () => putPose({[selected]: copyPose(own)}), !selected)}
                        {iconTool('trash', 'Delete the picked keys (X)', false, removeKeys, !anim || (!picked && !keyNow))}
                        <span className={styles.grow} />
                        {anim && keyNow ? (
                            <Select
                                value={keyNow.e || 'smooth'}
                                options={Object.keys(EASING_NAMES).map(k => [k, EASING_NAMES[k]])}
                                onChange={e => changeAnim(changeKeys(anim, [selected], keyNow.t, {e}))}
                            />
                        ) : null}
                    </div>
                    {anim ? (
                        <Timeline
                            anim={anim}
                            model={model}
                            picked={picked}
                            selected={selected}
                            time={time}
                            onMove={(ids, from, to, first) => {
                                changeAnim(changeKeys(anim, ids, from, {t: to}), first);
                                setPicked({ids, t: to});
                                look(to);
                            }}
                            onPick={setPicked}
                            onSelect={setPart}
                            onTime={look}
                        />
                    ) : null}
                </div>
                <div className={styles.partProps}>
                    <div className={styles.dockHead}>
                        <span className={styles.inspectTitle}>{'Animations'}</span>
                        <Menu
                            columns
                            icon="plus"
                            title="Add an animation"
                            items={addItems}
                        />
                    </div>
                    <div className={styles.outliner}>
                        {anims.map(a => (
                            <div
                                key={a.id}
                                className={classNames(styles.item, {[styles.itemSelected]: a === anim})}
                                onClick={() => {
                                    if (a === anim) return;
                                    setAnimId(a.id);
                                    setTime(0);
                                    setPicked(null);
                                }}
                                onDoubleClick={() => setNaming(a.id)}
                            >
                                {naming === a.id ? (
                                    <input
                                        autoFocus
                                        className={styles.itemInput}
                                        defaultValue={a.name}
                                        onBlur={e => {
                                            const name = e.target.value.trim();
                                            setNaming(null);
                                            if (name && name !== a.name) {
                                                changeAnim(Object.assign({}, a,
                                                    {name: uniqueName(anims.filter(x => x !== a), name)}));
                                            }
                                        }}
                                        onKeyDown={e => {
                                            if (e.key === 'Enter') e.target.blur();
                                            if (e.key === 'Escape') setNaming(null);
                                        }}
                                    />
                                ) : <span className={styles.itemName}>{a.name}</span>}
                                <button
                                    className={classNames(styles.itemTool, styles.itemHover)}
                                    title="Duplicate"
                                    onClick={e => {
                                        e.stopPropagation();
                                        addAnim(Object.assign({}, a, {id: emptyAnim(model).id, name: uniqueName(anims, a.name)}));
                                    }}
                                ><Icon name="copy" /></button>
                                <button
                                    className={classNames(styles.itemTool, styles.itemHover)}
                                    title="Delete"
                                    onClick={e => {
                                        e.stopPropagation();
                                        withAnims(anims.filter(x => x !== a));
                                    }}
                                ><Icon name="trash" /></button>
                            </div>
                        ))}
                    </div>
                    <div className={styles.animProps}>
                        {anim ? (
                            <Section title="Timing">
                                <Row label="Length">
                                    <NumberField
                                        label="s"
                                        step={0.05}
                                        value={anim.len}
                                        onChange={v => {
                                            const all = times(Object.values(anim.keys));
                                            const least = Math.max(0.1, all.length ? all[all.length - 1] : 0);
                                            changeAnim(Object.assign({}, anim, {len: Math.max(least, Math.min(60, v))}));
                                        }}
                                    />
                                    {textTool('½', 'Twice as fast', () => changeAnim(stretch(anim, Math.max(0.1, anim.len / 2))))}
                                    {textTool('2×', 'Twice as slow', () => changeAnim(stretch(anim, Math.min(60, anim.len * 2))))}
                                </Row>
                                <Row label="Loop">
                                    <Toggle
                                        value={!!anim.loop}
                                        onChange={loop => changeAnim(Object.assign({}, anim, {loop}))}
                                    />
                                </Row>
                            </Section>
                        ) : null}
                        {anim && (model.sets || []).length ? (
                            <Section title="Expressions">
                                {model.sets.map(set => {
                                    const now = facesAt(time)[set.name];
                                    const here = ((anim.faces) || []).some(k => k.set === set.name && Math.abs(k.t - time) < 1e-3);
                                    return (
                                        <Row
                                            key={set.name}
                                            label={set.name}
                                        >
                                            <Select
                                                value={String(now === undefined ? set.on : now)}
                                                options={set.items.map((it, i) => [String(i), it.name])}
                                                onChange={v => keyFace(set.name, Number(v))}
                                            />
                                            {here ? textTool('×', 'Remove this expression key', () => keyFace(set.name, null)) : null}
                                        </Row>
                                    );
                                })}
                            </Section>
                        ) : null}
                        <Section title="Pose">
                            <Row label="Part">
                                <Select
                                    value={selected || ''}
                                    options={[['', '(nothing)'], [ROOT, 'Whole model']].concat(partNames)}
                                    onChange={v => setPart(v || null)}
                                />
                            </Row>
                            {selected ? [['r', 'Rotation', 5], ['p', 'Move', 1], ['s', 'Size %', 1]].map(([k, label, by]) => (
                                <Row
                                    key={k}
                                    label={label}
                                >
                                    {['x', 'y', 'z'].map((a, i) => (
                                        <NumberField
                                            key={a}
                                            axis={a}
                                            label={a.toUpperCase()}
                                            step={by}
                                            value={own[k][i]}
                                            onChange={v => setOwn(k, i, v)}
                                        />
                                    ))}
                                </Row>
                            )) : null}
                        </Section>
                        {chosen && chosen.tip ? (
                            <BonePanel
                                bone={chosen}
                                model={model}
                                onChange={next => commit(next)}
                            />
                        ) : null}
                        {chosen && !chosen.tip ? (
                            <Section
                                title="Joint"
                                defaultOpen={false}
                            >
                                <Row
                                    label="Is the"
                                    hint="Ready-made moves use this to know what to do with the part"
                                >
                                    <Select
                                        value={chosen.role || ''}
                                        options={Object.keys(ROLES).map(k => [k, ROLES[k]])}
                                        onChange={role => patchPart(chosen.id, {role})}
                                    />
                                </Row>
                                <Row label="Hangs from">
                                    <Select
                                        value={jointOf(chosen).parent || ''}
                                        options={[['', 'Whole model']].concat(partNames.filter(([id]) => id !== chosen.id))}
                                        onChange={parent => moveJoint({parent})}
                                    />
                                </Row>
                                <Row label="Turns at">
                                    {['x', 'y', 'z'].map(a => (
                                        <NumberField
                                            key={a}
                                            axis={a}
                                            label={a.toUpperCase()}
                                            value={jointOf(chosen)[a]}
                                            onChange={v => moveJoint({[a]: v})}
                                        />
                                    ))}
                                </Row>
                            </Section>
                        ) : null}
                        {chosen && !chosen.tip ? (
                            <ControlPanel
                                joint={chosen}
                                model={model}
                                onChange={next => commit(next)}
                            />
                        ) : null}
                    </div>
                </div>
            </div>
        </div>
    );
};

AnimateView.propTypes = {
    onImport: PropTypes.func,
    target: PropTypes.object.isRequired, // eslint-disable-line react/forbid-prop-types
    vm: PropTypes.object.isRequired // eslint-disable-line react/forbid-prop-types
};

export default AnimateView;
