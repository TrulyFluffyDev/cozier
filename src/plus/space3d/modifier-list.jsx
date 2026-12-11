/**
 * The Modifiers section of the Model workspace: live effects on the picked part, top to bottom.
 */
import classNames from 'classnames';
import PropTypes from 'prop-types';
import React from 'react';

import Icon from './icons.jsx';
import Menu from './menu.jsx';
import {NumberField, Row, Section, Select, Toggle} from './fields.jsx';
import {KINDS, addModifier, halve, makeModifier, meshWith} from './modifiers';
import {toPoly} from './model';
import styles from './engine.css';

const AXES = ['x', 'y', 'z'];
const AXIS_OPTIONS = AXES.map(a => [a, `Along ${a.toUpperCase()}`]);
const HINTS = {
    mirror: 'Model one half, get both',
    array: 'Repeat in a line or a circle',
    thickness: 'Turn a thin surface into a solid one',
    boolean: 'Use another part to cut a hole, or melt into one',
    bevel: 'Soften hard edges',
    deform: 'Bend, twist or taper',
    smooth: 'Round everything off'
};

/** Settings of one modifier. */
const Fields = ({mod, others, onChange}) => {
    const number = (key, label, opts = {}) => (
        <NumberField
            key={key}
            label={label}
            step={opts.step || 1}
            suffix={opts.suffix}
            value={mod[key]}
            onChange={v => onChange({[key]: Math.max(opts.min === undefined ? -Infinity : opts.min,
                Math.min(opts.max === undefined ? Infinity : opts.max, v))})}
        />
    );
    const select = (key, options, extra) => (
        <Select
            value={mod[key]}
            options={options}
            onChange={v => onChange(Object.assign({[key]: v}, extra && extra(v)))}
        />
    );
    switch (mod.type) {
    case 'mirror': return (
        <React.Fragment>
            <Row label="Across">
                {AXES.map(a => (
                    <button
                        key={a}
                        className={classNames(styles.textTool, {[styles.toolOn]: mod[a]})}
                        onClick={() => onChange({[a]: !mod[a]})}
                    >{a.toUpperCase()}</button>
                ))}
            </Row>
            <Row label="Other half">
                <Toggle
                    value={mod.other}
                    onChange={v => onChange({other: v})}
                />
            </Row>
        </React.Fragment>
    );
    case 'array': return (
        <React.Fragment>
            <Row label="Copies">
                {number('count', '#', {min: 1, max: 100})}
                {select('shape', [['line', 'Line'], ['circle', 'Circle']])}
            </Row>
            {mod.shape === 'circle' ? (
                <Row label="Radius">
                    {number('radius', 'R')}
                    {select('axis', AXES.map(a => [a, `Around ${a.toUpperCase()}`]))}
                </Row>
            ) : (
                <Row
                    label="Step %"
                    hint="Distance between copies, compared to the part's size"
                >
                    {AXES.map(a => (
                        <NumberField
                            key={a}
                            axis={a}
                            label={a.toUpperCase()}
                            value={mod[a]}
                            onChange={v => onChange({[a]: v})}
                        />
                    ))}
                </Row>
            )}
        </React.Fragment>
    );
    case 'thickness': return (
        <Row
            label="Amount"
            hint="Inward, or outward when negative"
        >{number('amount', '↔')}</Row>
    );
    case 'boolean': return (
        <React.Fragment>
            <Row label="Do">
                {select('op', [['cut', 'Cut away'], ['join', 'Join'], ['overlap', 'Keep overlap']])}
            </Row>
            <Row label="With">
                {select('with', [['', 'Pick a part']].concat(others.map(p => [p.id, p.name])))}
            </Row>
        </React.Fragment>
    );
    case 'bevel': return (
        <React.Fragment>
            <Row label="Width">
                {number('width', '↔', {min: 0})}
                {number('segments', '◠', {min: 1, max: 6})}
            </Row>
            <Row
                label="Edges over"
                hint="Only edges sharper than this"
            >{number('angle', '∠', {min: 1, max: 179, suffix: '°'})}</Row>
        </React.Fragment>
    );
    case 'deform': return (
        <React.Fragment>
            <Row label="Do">
                {select('kind', [['bend', 'Bend'], ['twist', 'Twist'], ['taper', 'Taper']], v =>
                    ((v === 'taper') === (mod.kind === 'taper') ? null : {amount: v === 'taper' ? 50 : 45}))}
                {select('axis', AXIS_OPTIONS)}
            </Row>
            <Row label="Amount">
                {number('amount', '↻', {suffix: mod.kind === 'taper' ? '%' : '°', min: mod.kind === 'taper' ? 0 : -720, max: 720})}
            </Row>
        </React.Fragment>
    );
    default: return (
        <React.Fragment>
            <Row label="Detail">{number('levels', '#', {min: 1, max: 3})}</Row>
            <Row
                label="Keep sharp"
                hint="Edges sharper than this stay hard"
            >
                <Toggle
                    value={mod.keep}
                    onChange={v => onChange({keep: v})}
                />
                {mod.keep ? number('angle', '∠', {min: 1, max: 179, suffix: '°'}) : null}
            </Row>
        </React.Fragment>
    );
    }
};

Fields.propTypes = {
    mod: PropTypes.object.isRequired, // eslint-disable-line react/forbid-prop-types
    onChange: PropTypes.func.isRequired,
    others: PropTypes.array.isRequired // eslint-disable-line react/forbid-prop-types
};

/**
 * `onChange(patch)` gets the new part settings; when they include a mesh, what was picked on it is gone.
 */
const ModifierList = ({part, model, onChange, onNote}) => {
    const mods = part.mods || [];
    const others = model.parts.filter(p => p.id !== part.id);

    const add = type => {
        if (type === 'boolean' && !others.length) {
            onNote('Add a second part first: that\'s what cuts.');
            return;
        }
        try {
            const p = toPoly(part);
            const mod = makeModifier(type);
            const patch = Object.assign({}, p, {mods: addModifier(p.mods, mod)});
            if (type === 'mirror') patch.mesh = halve(p.mesh, 0);
            if (type === 'smooth') patch.smooth = true;
            if (type === 'boolean') mod.with = others[others.length - 1].id;
            onChange(patch);
        } catch (e) {
            onNote(e.message);
        }
    };

    const change = (mod, patch) => {
        const next = {mods: mods.map(m => (m === mod ? Object.assign({}, m, patch) : m))};
        // One half is all you need to edit
        const axis = mod.type === 'mirror' ? AXES.findIndex(a => patch[a]) : -1;
        if (axis >= 0) next.mesh = halve(part.mesh, axis, mod.other);
        if (mod.type === 'mirror' && typeof patch.other === 'boolean') {
            // Switch sides: keep the whole shape, then keep its other half
            next.mesh = AXES.reduce((mesh, a, i) => (mod[a] ? halve(mesh, i, patch.other) : mesh),
                meshWith(Object.assign({}, part, {mods: [Object.assign({}, mod, {on: true})]}), model));
        }
        onChange(next);
    };
    const move = (i, by) => {
        const list = mods.slice();
        list.splice(i + by, 0, list.splice(i, 1)[0]);
        onChange({mods: list});
    };
    const applyUpTo = i => {
        const mesh = meshWith(Object.assign({}, part, {mods: mods.slice(0, i + 1)}), model);
        if (mesh.f.length) onChange({mesh, mods: mods.slice(i + 1)});
        else onNote('Nothing would be left.');
    };

    return (
        <Section title="Modifiers">
            {mods.map((mod, i) => (
                <div
                    key={mod.id}
                    className={classNames(styles.modifier, {[styles.modifierOff]: !mod.on})}
                >
                    <div className={styles.modifierHead}>
                        <button
                            className={styles.iconButton}
                            title={mod.on ? 'Switch off' : 'Switch on'}
                            onClick={() => change(mod, {on: !mod.on})}
                        ><Icon name="eye" /></button>
                        <span className={styles.itemName}>{KINDS[mod.type].name}</span>
                        <Menu
                            icon="more"
                            title="Modifier"
                            items={[
                                {label: 'Apply', hint: 'Make this and everything above it permanent', onClick: () => applyUpTo(i)},
                                {label: 'Move up', onClick: () => move(i, -1), disabled: i === 0},
                                {label: 'Move down', onClick: () => move(i, 1), disabled: i === mods.length - 1},
                                '-',
                                {label: 'Remove', onClick: () => onChange({mods: mods.filter(m => m !== mod)})}
                            ]}
                        />
                    </div>
                    {mod.on ? (
                        <Fields
                            mod={mod}
                            others={others}
                            onChange={patch => change(mod, patch)}
                        />
                    ) : null}
                </div>
            ))}
            <Menu
                className={styles.textTool}
                icon="plus"
                label="Add modifier"
                title="Live effects you can change or remove any time"
                items={Object.keys(KINDS).map(type => ({label: KINDS[type].name,
                    hint: HINTS[type],
                    onClick: () => add(type)}))}
            />
        </Section>
    );
};

ModifierList.propTypes = {
    model: PropTypes.object.isRequired, // eslint-disable-line react/forbid-prop-types
    onChange: PropTypes.func.isRequired,
    onNote: PropTypes.func.isRequired,
    part: PropTypes.object.isRequired // eslint-disable-line react/forbid-prop-types
};

export default ModifierList;
