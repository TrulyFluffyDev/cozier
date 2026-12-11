/**
 * The timeline of the Animate tab: one row for every part that moves, a diamond for every key, and a row on top
 * that holds all keys at once. Drag a diamond to move it in time, drag anywhere else to look at that moment.
 */
import classNames from 'classnames';
import PropTypes from 'prop-types';
import React, {useRef} from 'react';

import {ROOT, jointsOf} from './rig';
import styles from './engine.css';

const NEAR = 0.012;
const same = (a, b) => Math.abs(a - b) < NEAR;

/** Every moment with a key in some tracks. */
const times = lists => {
    const all = [];
    [].concat(...lists).map(k => k.t)
        .sort((a, b) => a - b)
        .forEach(t => {
            if (!all.length || !same(all[all.length - 1], t)) all.push(t);
        });
    return all;
};

const stepFor = len => [0.1, 0.25, 0.5, 1, 2, 5, 10].find(s => len / s <= 12) || 30;

const Timeline = ({anim, model, time, picked, selected, onTime, onPick, onSelect, onMove}) => {
    const areaRef = useRef(null);
    const timeAt = (e, free) => {
        const r = areaRef.current.getBoundingClientRect();
        const t = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * anim.len;
        return free ? Math.round(t * 100) / 100 : Math.min(anim.len, Math.round(t * 20) / 20);
    };
    /** Follow the mouse until it's let go. */
    const follow = (e, move, done = () => {}) => {
        if (e.button) return;
        e.preventDefault();
        e.stopPropagation();
        const go = ev => move(timeAt(ev, ev.shiftKey), ev);
        const end = () => {
            window.removeEventListener('pointermove', go);
            window.removeEventListener('pointerup', end);
            done();
        };
        window.addEventListener('pointermove', go);
        window.addEventListener('pointerup', end);
    };
    const scrub = e => {
        onPick(null);
        onTime(timeAt(e, e.shiftKey));
        follow(e, t => onTime(t));
    };
    const grab = (e, ids, t) => {
        onPick({ids, t});
        if (ids.length === 1) onSelect(ids[0]);
        const from = e.clientX;
        let at = t;
        let moved = false;
        // Always moves the key from where it was, so keys it passes on the way stay
        follow(e, (next, ev) => {
            if ((Math.abs(ev.clientX - from) < 4 && !moved) || same(next, at)) return;
            onMove(ids, t, next, !moved);
            moved = true;
            at = next;
        }, () => !moved && onTime(t));
    };

    const joints = jointsOf(model);
    const ids = [ROOT].concat(joints.map(p => p.id)).filter(id => anim.keys[id]);
    const name = id => (id === ROOT ? 'Whole model' : joints.find(p => p.id === id).name);
    const percent = t => `${t / anim.len * 100}%`;
    const keyRow = (rowIds, all) => times(rowIds.map(id => anim.keys[id])).filter(t => t <= anim.len + NEAR)
        .map(t => {
            const on = picked && same(picked.t, t) && (picked.ids.length > 1 ? true : !all && picked.ids[0] === rowIds[0]);
            return (
                <button
                    key={t.toFixed(3)}
                    className={classNames(styles.key, {[styles.keyOn]: on, [styles.keyAll]: all})}
                    style={{left: percent(t)}}
                    title={`${Math.round(t * 100) / 100} s`}
                    onPointerDown={e => grab(e, rowIds, t)}
                />
            );
        });
    const step = stepFor(anim.len);
    const marks = [];
    for (let i = 0; i * step <= anim.len + 1e-6; i++) marks.push(Math.round(i * step * 100) / 100);

    return (
        <div className={styles.timeline}>
            <div className={styles.lineNames}>
                <div className={styles.lineName} />
                <div className={styles.lineName}>{'All'}</div>
                {ids.map(id => (
                    <div
                        key={id}
                        className={classNames(styles.lineName, styles.item, {[styles.itemSelected]: id === selected})}
                        onClick={() => onSelect(id)}
                    >{name(id)}</div>
                ))}
            </div>
            <div
                className={styles.lines}
                onPointerDown={scrub}
            >
                <div
                    ref={areaRef}
                    className={styles.lineArea}
                >
                    <div className={classNames(styles.line, styles.ruler)}>
                        {marks.map(t => (
                            <span
                                key={t}
                                style={{left: percent(t)}}
                            >{t}</span>
                        ))}
                    </div>
                    <div className={styles.line}>{ids.length ? keyRow(ids, true) : null}</div>
                    {ids.map(id => (
                        <div
                            key={id}
                            className={classNames(styles.line, {[styles.lineOn]: id === selected})}
                        >{keyRow([id], false)}</div>
                    ))}
                    <i
                        className={styles.playhead}
                        style={{left: percent(Math.min(time, anim.len))}}
                    />
                </div>
            </div>
        </div>
    );
};

Timeline.propTypes = {
    anim: PropTypes.object.isRequired, // eslint-disable-line react/forbid-prop-types
    model: PropTypes.object.isRequired, // eslint-disable-line react/forbid-prop-types
    onMove: PropTypes.func,
    onPick: PropTypes.func,
    onSelect: PropTypes.func,
    onTime: PropTypes.func,
    picked: PropTypes.shape({ids: PropTypes.arrayOf(PropTypes.string), t: PropTypes.number}),
    selected: PropTypes.string,
    time: PropTypes.number
};

export {times};
export default Timeline;
