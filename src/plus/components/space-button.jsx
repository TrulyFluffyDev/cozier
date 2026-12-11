/**
 * Top bar button: is this project 2D or 3D? The pictures are files in assets/spaces, replace them to change the previews.
 */
import classNames from 'classnames';
import PropTypes from 'prop-types';
import React, {useEffect, useRef, useState} from 'react';
import {connect} from 'react-redux';

import {chooseSpace} from '../space3d/state';
import useSpace from '../space3d/use-space';
import flatPreview from '../assets/spaces/2d.jpg';
import deepPreview from '../assets/spaces/3d.jpg';
import styles from '../plus.css';

const SPACES = [
    {id: '2d', name: '2D', text: 'Sprites, costumes and backdrops', preview: flatPreview},
    {id: '3d', name: '3D', text: 'Objects, physics and a camera', preview: deepPreview}
];

// Loaded when it's used
const openShooter = (vm, untouched) => {
    // eslint-disable-next-line no-alert
    if (!untouched && !window.confirm('Replace this project with the extraction shooter? Anything not saved is lost.')) return;
    import(/* webpackChunkName: "cozier-3d-example" */ '../space3d/example-extraction')
        .then(({makeExtraction}) => makeExtraction(vm));
};

const SpaceButton = ({className, vm, untouched}) => {
    const space = useSpace();
    const [open, setOpen] = useState(false);
    const ref = useRef(null);

    useEffect(() => {
        if (!open) return;
        const close = e => {
            if (e.type === 'keydown' ? e.key === 'Escape' : !ref.current.contains(e.target)) setOpen(false);
        };
        document.addEventListener('pointerdown', close, true);
        document.addEventListener('keydown', close, true);
        return () => {
            document.removeEventListener('pointerdown', close, true);
            document.removeEventListener('keydown', close, true);
        };
    }, [open]);

    return (
        <div
            ref={ref}
            className={className}
        >
            <button
                aria-expanded={open}
                className={styles.menuCommandButton}
                title="Make this project 2D or 3D"
                onClick={() => setOpen(!open)}
            >
                {space === '3d' ? '3D' : '2D'}
                <span className={styles.menuCommandKbd}>{'▾'}</span>
            </button>
            {open ? (
                <div className={styles.spaceMenu}>
                    {SPACES.map(({id, name, text, preview}) => (
                        <button
                            key={id}
                            className={classNames(styles.spaceChoice, {[styles.spaceOn]: id === space})}
                            onClick={() => {
                                setOpen(false);
                                chooseSpace(vm, id, untouched);
                            }}
                        >
                            <img
                                alt=""
                                className={styles.spaceArt}
                                draggable={false}
                                src={preview}
                            />
                            <span className={styles.spaceName}>{name}</span>
                            <span className={styles.spaceText}>{text}</span>
                        </button>
                    ))}
                    <button
                        className={styles.spaceExample}
                        onClick={() => {
                            setOpen(false);
                            openShooter(vm, untouched);
                        }}
                    >
                        <span className={styles.spaceText}>{'Example'}</span>
                        <span>{'Extraction shooter'}</span>
                    </button>
                </div>
            ) : null}
        </div>
    );
};

SpaceButton.propTypes = {
    className: PropTypes.string,
    untouched: PropTypes.bool,
    vm: PropTypes.object.isRequired // eslint-disable-line react/forbid-prop-types
};

export default connect(state => ({
    untouched: state.scratchGui.projectState.projectId === '0' && !state.scratchGui.projectChanged
}))(SpaceButton);
