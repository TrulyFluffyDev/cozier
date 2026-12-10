/**
 * Inspector fields shared by the 3D editor panels.
 */
import classNames from 'classnames';
import PropTypes from 'prop-types';
import React, {useState} from 'react';

import Icon from './icons.jsx';
import styles from './engine.css';

const round = v => Math.round(v * 100) / 100;

/* ---------- Fields ---------- */

/** Number field: type a value, or drag the label sideways to scrub. */
const NumberField = ({label, value, step = 1, onChange, axis, suffix}) => {
    const [text, setText] = useState(null);
    const scrub = e => {
        e.preventDefault();
        const startX = e.clientX;
        const start = Number(value) || 0;
        const move = ev => {
            const fine = ev.shiftKey ? 0.1 : 1;
            onChange(round(start + (Math.round((ev.clientX - startX) / 2) * step * fine)));
        };
        const up = () => {
            window.removeEventListener('pointermove', move);
            window.removeEventListener('pointerup', up);
        };
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', up);
    };
    const commit = () => {
        if (text === null) return;
        const n = Number(text);
        if (Number.isFinite(n)) onChange(n);
        setText(null);
    };
    return (
        <label className={classNames(styles.num, axis && styles[`axis${axis.toUpperCase()}`])}>
            <span
                className={styles.numLabel}
                title="Drag to change (Shift for small steps)"
                onPointerDown={scrub}
            >{label}</span>
            <input
                value={text === null ? round(value) : text}
                onBlur={commit}
                onChange={e => setText(e.target.value)}
                onKeyDown={e => {
                    if (e.key === 'Enter') e.target.blur();
                    if (e.key === 'Escape') {
                        setText(null);
                        e.target.blur();
                    }
                }}
            />
            {suffix ? <span className={styles.numSuffix}>{suffix}</span> : null}
        </label>
    );
};

NumberField.propTypes = {
    axis: PropTypes.string,
    label: PropTypes.string,
    onChange: PropTypes.func.isRequired,
    step: PropTypes.number,
    suffix: PropTypes.string,
    value: PropTypes.number
};

const Row = ({label, children, hint}) => (
    <div className={styles.row}>
        <div
            className={styles.rowLabel}
            title={hint}
        >{label}</div>
        <div className={styles.rowBody}>{children}</div>
    </div>
);

Row.propTypes = {
    children: PropTypes.node,
    hint: PropTypes.string,
    label: PropTypes.node
};

const Slider = ({value, min, max, step = 1, onChange, format}) => (
    <div className={styles.slider}>
        <input
            type="range"
            min={min}
            max={max}
            step={step}
            value={value}
            onChange={e => onChange(Number(e.target.value))}
        />
        <span>{format ? format(value) : value}</span>
    </div>
);

Slider.propTypes = {
    format: PropTypes.func,
    max: PropTypes.number,
    min: PropTypes.number,
    onChange: PropTypes.func,
    step: PropTypes.number,
    value: PropTypes.number
};

const Toggle = ({value, onChange, label}) => (
    <button
        className={classNames(styles.toggle, {[styles.toggleOn]: value})}
        role="switch"
        aria-checked={value}
        onClick={() => onChange(!value)}
    >
        <i />
        {label ? <span>{label}</span> : null}
    </button>
);

Toggle.propTypes = {
    label: PropTypes.string,
    onChange: PropTypes.func,
    value: PropTypes.bool
};

const Select = ({value, options, onChange}) => (
    <select
        className={styles.select}
        value={value}
        onChange={e => onChange(e.target.value)}
    >
        {options.map(([v, text]) => (
            <option
                key={v}
                value={v}
            >{text}</option>
        ))}
    </select>
);

Select.propTypes = {
    onChange: PropTypes.func,
    options: PropTypes.arrayOf(PropTypes.array),
    value: PropTypes.string
};

const sections = new Map(); // what you open and close stays that way while you click around

const Section = ({title, children, defaultOpen = true}) => {
    const [open, setOpenState] = useState(sections.has(title) ? sections.get(title) : defaultOpen);
    const setOpen = v => {
        sections.set(title, v);
        setOpenState(v);
    };
    return (
        <section className={styles.section}>
            <button
                className={styles.sectionHead}
                onClick={() => setOpen(!open)}
            >
                <Icon
                    name="chevron"
                    size={10}
                    className={classNames(styles.chev, {[styles.chevOpen]: open})}
                />
                {title}
            </button>
            {open ? <div className={styles.sectionBody}>{children}</div> : null}
        </section>
    );
};

Section.propTypes = {
    children: PropTypes.node,
    defaultOpen: PropTypes.bool,
    title: PropTypes.string
};

export {NumberField, Row, Slider, Toggle, Select, Section};
