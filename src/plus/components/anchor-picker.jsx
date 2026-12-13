import classNames from 'classnames';
import PropTypes from 'prop-types';
import React, {useEffect, useState} from 'react';

import {ANCHORS, ANCHOR_NAMES, anchorOf, canAnchor, getAnchorVm, setAnchor, subscribe} from '../anchors';
import styles from './anchor-picker.css';

/** Follow anchor changes. */
const useAnchors = () => {
    const [, setTick] = useState(0);
    useEffect(() => subscribe(() => setTick(t => t + 1)), []);
};

/** A 3x3 grid of the screen: click where this sprite and its clones stay when the screen changes shape. */
const AnchorGrid = ({target, disabled}) => {
    useAnchors();
    const off = disabled || !canAnchor(target);
    const value = off ? null : anchorOf(target);
    return (
        <div
            className={classNames(styles.grid, {[styles.disabled]: off})}
            role="radiogroup"
            aria-label="Screen anchor"
            title={off ? 'Screen anchor' : `Screen anchor: ${ANCHOR_NAMES[value]}`}
        >
            {ANCHORS.map(a => (
                <button
                    key={a}
                    role="radio"
                    aria-checked={value === a}
                    aria-label={ANCHOR_NAMES[a]}
                    title={ANCHOR_NAMES[a]}
                    className={classNames(styles.cell, {[styles.on]: value === a})}
                    disabled={off}
                    onClick={() => setAnchor(target, a)}
                />
            ))}
        </div>
    );
};

AnchorGrid.propTypes = {
    disabled: PropTypes.bool,
    target: PropTypes.object // eslint-disable-line react/forbid-prop-types
};

/** For the sprite info panel: the sprite being edited (`name` changes when another one is picked). */
// eslint-disable-next-line no-unused-vars
const SpriteAnchor = ({name, disabled}) => {
    const vm = getAnchorVm();
    const target = vm && vm.editingTarget;
    return (
        <AnchorGrid
            target={target && target.isOriginal ? target : null}
            disabled={disabled || !target || target.isStage}
        />
    );
};

SpriteAnchor.propTypes = {
    disabled: PropTypes.bool,
    name: PropTypes.string
};

export {AnchorGrid, SpriteAnchor};
