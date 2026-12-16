/**
 * Mini stage: while editing costumes or particles the stage floats over the bottom-right corner of
 * the work area (the sprite column is hidden), with its own small bar.
 */
import PropTypes from 'prop-types';
import React, {useEffect} from 'react';

import {setState} from '../store';
import greenFlagIcon from '../../components/green-flag/icon--green-flag.svg';
import stopIcon from '../../components/stop-all/icon--stop-all.svg';
import styles from '../plus.css';

/**
 * Keep CSS variables pointing at the bottom-right corner of the element the mini stage floats over.
 * @param {?string} selector element to follow (null = off)
 */
const useMiniStageAnchor = selector => {
    useEffect(() => {
        if (!selector) return;
        const root = document.documentElement;
        let last = '';
        const measure = () => {
            const el = selector.split('|').map(q => document.querySelector(q))
                .find(Boolean);
            if (!el) return;
            const r = el.getBoundingClientRect();
            if (!r.width) return;
            const bottom = Math.round(window.innerHeight - r.bottom);
            const right = Math.round(window.innerWidth - r.right);
            const key = `${bottom}|${right}`;
            if (key === last) return;
            last = key;
            root.style.setProperty('--cozier-anchor-bottom', `${bottom}px`);
            root.style.setProperty('--cozier-anchor-right', `${right}px`);
        };
        measure();
        const timer = setInterval(measure, 250);
        window.addEventListener('resize', measure);
        return () => {
            clearInterval(timer);
            window.removeEventListener('resize', measure);
        };
    }, [selector]);
};

const MiniStageBar = ({vm, mode, title}) => (
    <div className={styles.miniBar}>
        <button
            className={styles.miniButton}
            title="Green flag"
            onClick={() => vm.greenFlag()}
        >
            <img
                src={greenFlagIcon}
                alt=""
                draggable={false}
            />
        </button>
        <button
            className={styles.miniButton}
            title="Stop"
            onClick={() => vm.stopAll()}
        >
            <img
                src={stopIcon}
                alt=""
                draggable={false}
            />
        </button>
        <span className={styles.miniTitle}>{title || 'Stage'}</span>
        {mode === 'min' ? (
            <button
                className={styles.miniButton}
                title="Show the stage"
                onClick={() => setState({miniStage: 'small'})}
            >{'▾'}</button>
        ) : (
            <React.Fragment>
                <button
                    className={styles.miniButton}
                    title={mode === 'large' ? 'Smaller' : 'Larger'}
                    onClick={() => setState({miniStage: mode === 'large' ? 'small' : 'large'})}
                >{mode === 'large' ? '⤡' : '⤢'}</button>
                <button
                    className={styles.miniButton}
                    title="Minimize"
                    onClick={() => setState({miniStage: 'min'})}
                >{'—'}</button>
            </React.Fragment>
        )}
    </div>
);

MiniStageBar.propTypes = {
    mode: PropTypes.string,
    title: PropTypes.string,
    vm: PropTypes.object.isRequired // eslint-disable-line react/forbid-prop-types
};

export {MiniStageBar, useMiniStageAnchor};
