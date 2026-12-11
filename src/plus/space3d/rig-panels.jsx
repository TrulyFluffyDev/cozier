/**
 * Settings for bones and for what follows them: in the Model tab's Rig mode, and partly in the Animate tab.
 */
import classNames from 'classnames';
import PropTypes from 'prop-types';
import React, {useState} from 'react';

import Icon from './icons.jsx';
import {NumberField, Row, Section, Select, Slider, Toggle} from './fields.jsx';
import {bindPart, below, bonesOf, headOf, moveBone, patchBones, patchJoint, setReach} from './bones';
import {ROLES, jointsOf} from './rig';
import styles from './engine.css';

const AXES = ['x', 'y', 'z'];
const BENDS = [['', 'By itself'], ['forward', 'Forward'], ['back', 'Back'], ['left', 'Left'], ['right', 'Right'],
    ['up', 'Up'], ['down', 'Down']];
const LIMIT_NAMES = {x: 'Tilt X', y: 'Turn Y', z: 'Roll Z'};

/* ---------- List ---------- */

const BoneList = ({bones, picked, onPick, onRename}) => {
    const [naming, setNaming] = useState(null);
    const rows = [];
    const visit = (parent, depth) => bones.filter(b => b.joint.parent === parent).forEach(b => {
        if (rows.some(r => r[0] === b)) return;
        rows.push([b, depth]);
        visit(b.id, depth + 1);
    });
    visit('', 0);
    bones.forEach(b => rows.some(r => r[0] === b) || rows.push([b, 0]));
    return (
        <div className={styles.outliner}>
            {rows.map(([b, depth]) => (
                <div
                    key={b.id}
                    className={classNames(styles.item, {[styles.itemSelected]: picked.includes(b.id)})}
                    style={{paddingLeft: `${0.25 + (Math.min(depth, 12) * 0.5)}rem`}}
                    onClick={e => onPick(b.id, 'body', e.shiftKey || e.ctrlKey || e.metaKey)}
                    onDoubleClick={() => setNaming(b.id)}
                >
                    <span className={styles.itemTool}><Icon name="bone" /></span>
                    {naming === b.id ? (
                        <input
                            autoFocus
                            className={styles.itemInput}
                            defaultValue={b.name}
                            onBlur={e => {
                                const name = e.target.value.trim();
                                setNaming(null);
                                if (name && name !== b.name) onRename(b.id, name);
                            }}
                            onKeyDown={e => {
                                if (e.key === 'Enter') e.target.blur();
                                if (e.key === 'Escape') {
                                    e.target.value = b.name;
                                    e.target.blur();
                                }
                            }}
                        />
                    ) : <span className={styles.itemName}>{b.name}</span>}
                    {b.reach ? <span className={styles.itemTag}>{'IK'}</span> : null}
                </div>
            ))}
        </div>
    );
};

BoneList.propTypes = {
    bones: PropTypes.array, // eslint-disable-line react/forbid-prop-types
    onPick: PropTypes.func,
    onRename: PropTypes.func,
    picked: PropTypes.arrayOf(PropTypes.string)
};

/* ---------- One bone (or a part: those can reach and have limits too) ---------- */

const ControlPanel = ({model, joint, onChange}) => {
    const {reach, limit} = joint;
    const patch = p => onChange(patchJoint(model, joint.id, p));
    const changeReach = p => onChange(setReach(model, joint.id, Object.assign({}, reach, p)));
    const setLimit = (axis, range) => {
        const next = Object.assign({}, limit, {[axis]: range});
        patch({limit: AXES.some(a => next[a]) ? next : null});
    };
    return (
        <React.Fragment>
            <Section
                title="Reach (IK)"
                defaultOpen={!!reach}
            >
                <Row
                    label="Reach"
                    hint="Move it, and the bones above it bend so it gets there. For hands and feet."
                >
                    <Toggle
                        value={!!reach}
                        onChange={on => onChange(setReach(model, joint.id, on ? {n: 2, bend: '', k: 100} : null))}
                    />
                </Row>
                {reach ? (
                    <React.Fragment>
                        <Row
                            label="Bones"
                            hint="How many above it bend"
                        >
                            <NumberField
                                label="↑"
                                value={reach.n || 2}
                                onChange={n => changeReach({n: Math.max(1, Math.min(20, Math.round(n)))})}
                            />
                        </Row>
                        <Row
                            label="Bends"
                            hint="Which way the knee or elbow points"
                        >
                            <Select
                                value={reach.bend || ''}
                                options={BENDS}
                                onChange={bend => changeReach({bend})}
                            />
                        </Row>
                        <Row label="Strength">
                            <Slider
                                min={0}
                                max={100}
                                value={reach.k === undefined ? 100 : reach.k}
                                format={v => `${v}%`}
                                onChange={k => changeReach({k})}
                            />
                        </Row>
                    </React.Fragment>
                ) : null}
            </Section>
            <Section
                title="Limits"
                defaultOpen={!!limit}
            >
                {AXES.map((a, i) => {
                    const range = limit && limit[a];
                    return (
                        <Row
                            key={a}
                            label={LIMIT_NAMES[a]}
                        >
                            <Toggle
                                value={!!range}
                                onChange={on => setLimit(a, on ? [-45, 45] : null)}
                            />
                            {range ? (
                                <React.Fragment>
                                    <NumberField
                                        axis={AXES[i]}
                                        label="from"
                                        step={5}
                                        value={range[0]}
                                        onChange={v => setLimit(a, [Math.min(v, range[1]), range[1]])}
                                    />
                                    <NumberField
                                        axis={AXES[i]}
                                        label="to"
                                        step={5}
                                        value={range[1]}
                                        onChange={v => setLimit(a, [range[0], Math.max(v, range[0])])}
                                    />
                                </React.Fragment>
                            ) : null}
                        </Row>
                    );
                })}
            </Section>
        </React.Fragment>
    );
};

ControlPanel.propTypes = {
    joint: PropTypes.object.isRequired, // eslint-disable-line react/forbid-prop-types
    model: PropTypes.object.isRequired, // eslint-disable-line react/forbid-prop-types
    onChange: PropTypes.func.isRequired
};

const BonePanel = ({model, bone, onChange}) => {
    const patch = p => onChange(patchBones(model, {[bone.id]: p}));
    const under = below(bonesOf(model), bone.id);
    const parents = bonesOf(model).filter(b => b.id !== bone.id && !under.includes(b.id));
    const ends = [['Start', 'head', headOf(bone)], ['End', 'tip', bone.tip]];
    return (
        <React.Fragment>
            <Section title="Bone">
                {ends.map(([label, end, at]) => (
                    <Row
                        key={end}
                        label={label}
                    >
                        {AXES.map((a, i) => (
                            <NumberField
                                key={a}
                                axis={a}
                                label={a.toUpperCase()}
                                value={at[i]}
                                onChange={v => onChange(moveBone(model, bone.id, end, AXES.map((b, k) => (k === i ? v - at[i] : 0))))}
                            />
                        ))}
                    </Row>
                ))}
                <Row
                    label="Is the"
                    hint="Ready-made moves use this to know what to do with it"
                >
                    <Select
                        value={bone.role || ''}
                        options={Object.keys(ROLES).map(k => [k, ROLES[k]])}
                        onChange={role => patch({role})}
                    />
                </Row>
                <Row label="Hangs from">
                    <Select
                        value={bone.joint.parent}
                        options={[['', 'Nothing']].concat(parents.map(b => [b.id, b.name]))}
                        onChange={parent => patch({joint: Object.assign({}, bone.joint, {parent}), joined: false})}
                    />
                </Row>
                {bone.joint.parent ? (
                    <Row
                        label="Joined"
                        hint="Starts where the one it hangs from ends"
                    >
                        <Toggle
                            value={!!bone.joined}
                            onChange={joined => patch({joined})}
                        />
                    </Row>
                ) : null}
                {bone.of ? null : (
                    <Row
                        label="Bends skin"
                        hint="Off: only to control other bones with"
                    >
                        <Toggle
                            value={!bone.still}
                            onChange={on => patch({still: !on})}
                        />
                    </Row>
                )}
            </Section>
            <ControlPanel
                joint={bone}
                model={model}
                onChange={onChange}
            />
        </React.Fragment>
    );
};

BonePanel.propTypes = {
    bone: PropTypes.object.isRequired, // eslint-disable-line react/forbid-prop-types
    model: PropTypes.object.isRequired, // eslint-disable-line react/forbid-prop-types
    onChange: PropTypes.func.isRequired
};

/* ---------- What the parts do ---------- */

const SkinPanel = ({model, onChange, onAttach, toMesh}) => {
    const bones = bonesOf(model);
    if (!bones.length) return null;
    const patchSkin = (p, patch) => onChange(Object.assign({}, model, {
        parts: model.parts.map(x => (x === p ? Object.assign({}, p, {skin: Object.assign({}, p.skin, patch)}) : x))}));
    const names = jointsOf(model);
    return (
        <Section title="Skin">
            {model.parts.map(p => {
                if (bones.some(b => b.of === p.id)) {
                    return (
                        <Row
                            key={p.id}
                            label={p.name}
                        ><span className={styles.quiet}>{'Came with its bones'}</span></Row>
                    );
                }
                const up = p.joint && p.joint.parent;
                return (
                    <React.Fragment key={p.id}>
                        <Row label={p.name}>
                            <Select
                                value={p.skin ? 'skin' : up || ''}
                                options={[['', 'Nothing'], ['skin', 'Bends with all bones']]
                                    .concat(up && !bones.some(b => b.id === up) ?
                                        [[up, `Follows ${(names.find(j => j.id === up) || {name: '?'}).name}`]] : [],
                                    bones.map(b => [b.id, `Follows ${b.name}`]))}
                                onChange={to => onChange(bindPart(to === 'skin' ? toMesh(p.id) : model, p.id, to))}
                            />
                        </Row>
                        {p.skin ? (
                            <Row
                                label="Softness"
                                hint="How wide the bend around a joint is"
                            >
                                {p.skin.w ? (
                                    <button
                                        className={styles.textTool}
                                        title="Forget what was painted on this part"
                                        onClick={() => patchSkin(p, {w: null})}
                                    >{'Painted: reset'}</button>
                                ) : (
                                    <Slider
                                        min={0}
                                        max={100}
                                        value={p.skin.soft}
                                        onChange={soft => patchSkin(p, {soft})}
                                    />
                                )}
                            </Row>
                        ) : null}
                    </React.Fragment>
                );
            })}
            <Row label="">
                <button
                    className={styles.textTool}
                    title="Works out for every part which bones move it"
                    onClick={onAttach}
                >{'Attach all parts'}</button>
            </Row>
        </Section>
    );
};

SkinPanel.propTypes = {
    model: PropTypes.object.isRequired, // eslint-disable-line react/forbid-prop-types
    onAttach: PropTypes.func,
    onChange: PropTypes.func.isRequired,
    toMesh: PropTypes.func
};

const BrushPanel = ({brush, onChange}) => {
    const set = p => onChange(Object.assign({}, brush, p));
    return (
        <Section title="Brush">
            <Row
                label="Paints"
                hint="Hold Ctrl for the opposite"
            >
                <Select
                    value={brush.mode}
                    options={[['add', 'More'], ['remove', 'Less'], ['smooth', 'Smoother']]}
                    onChange={mode => set({mode})}
                />
            </Row>
            <Row label="Size">
                <Slider
                    min={5}
                    max={150}
                    value={brush.size}
                    onChange={size => set({size})}
                />
            </Row>
            <Row label="Strength">
                <Slider
                    min={5}
                    max={100}
                    value={brush.strength}
                    format={v => `${v}%`}
                    onChange={strength => set({strength})}
                />
            </Row>
            <Row label="Both sides">
                <Toggle
                    value={brush.mirror}
                    onChange={mirror => set({mirror})}
                />
            </Row>
        </Section>
    );
};

BrushPanel.propTypes = {
    brush: PropTypes.object.isRequired, // eslint-disable-line react/forbid-prop-types
    onChange: PropTypes.func.isRequired
};

export {BoneList, BonePanel, BrushPanel, ControlPanel, SkinPanel};
