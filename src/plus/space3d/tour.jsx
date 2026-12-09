/**
 * First-time tour of the 3D editor: points at one part of the screen at a time.
 */
import PropTypes from 'prop-types';
import React, {useEffect, useState} from 'react';

import {setState} from '../store';
import styles from './engine.css';

const SEEN_KEY = 'cozier:3d-tour';

const STEPS = [
    {
        target: 'tree',
        title: 'Your world',
        text: 'Everything in the game is listed here. Objects are 3D sprites, each with its own code. ' +
            'HUD sprites are normal 2D sprites drawn on top of the game.'
    },
    {
        target: 'add',
        title: 'Add things',
        text: 'Click a shape to drop it in, or drag it to a spot. Player and Coin already have code.'
    },
    {
        target: 'main',
        title: 'Build the scene',
        text: 'Drag to look around, right-drag to pan, scroll to zoom. Click an object, then use ' +
            'W, E and R to move, rotate and scale it.'
    },
    {
        target: 'inspector',
        title: 'Inspector',
        text: 'Position, look and physics of what you picked. Click World or Camera in the list for ' +
            'sky, fog, screen size and camera.'
    },
    {
        target: 'views',
        title: 'Code and more',
        text: 'Code opens the scripts of the picked object. Look for the 3D, Physics 3D and ' +
            'Camera & World blocks.'
    },
    {
        target: 'run',
        title: 'Play',
        text: 'The green flag plays your game right here. Stop puts every object back where you placed it.'
    }
];

const shouldShowTour = () => {
    try {
        return !localStorage.getItem(SEEN_KEY);
    } catch (e) {
        return false;
    }
};

const close = () => {
    try {
        localStorage.setItem(SEEN_KEY, '1');
    } catch (e) {
        // private mode: the tour just shows again next time
    }
    setState({engineTour: null});
};

const findTarget = name => document.querySelector(name === 'main' ? '[data-engine-main]' : `[data-tour="${name}"]`);

const Tour = ({step}) => {
    const [rect, setRect] = useState(null);
    const current = STEPS[Math.min(step, STEPS.length - 1)];
    useEffect(() => {
        const measure = () => {
            const el = findTarget(current.target);
            setRect(el ? el.getBoundingClientRect() : null);
        };
        measure();
        window.addEventListener('resize', measure);
        return () => window.removeEventListener('resize', measure);
    }, [step]);
    useEffect(() => {
        const onKey = e => {
            if (e.key === 'Escape') close();
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, []);
    if (!rect) return null;

    // Card beside the highlighted area, kept on screen
    const cardWidth = 280;
    const gap = 12;
    let left = rect.right + gap;
    if (left + cardWidth > window.innerWidth - 8) left = rect.left - cardWidth - gap;
    if (left < 8) left = Math.max(8, Math.min(window.innerWidth - cardWidth - 8, rect.left + 16));
    let top = rect.top;
    if (current.target === 'main' || left === rect.left + 16) top = rect.top + 16;
    top = Math.max(8, Math.min(window.innerHeight - 190, top));
    const last = step >= STEPS.length - 1;

    return (
        <div className={styles.tour}>
            <div
                className={styles.tourSpot}
                style={{left: rect.left - 4, top: rect.top - 4, width: rect.width + 8, height: rect.height + 8}}
            />
            <div
                className={styles.tourCard}
                role="dialog"
                aria-label={current.title}
                style={{left, top, width: cardWidth}}
            >
                <div className={styles.tourCount}>{`${step + 1} / ${STEPS.length}`}</div>
                <div className={styles.tourTitle}>{current.title}</div>
                <div className={styles.tourText}>{current.text}</div>
                <div className={styles.tourActions}>
                    <button
                        className={styles.tourSkip}
                        onClick={close}
                    >{'Skip'}</button>
                    {step > 0 ? (
                        <button
                            className={styles.button}
                            onClick={() => setState({engineTour: step - 1})}
                        >{'Back'}</button>
                    ) : null}
                    <button
                        className={styles.tourNext}
                        onClick={() => (last ? close() : setState({engineTour: step + 1}))}
                    >{last ? 'Start building' : 'Next'}</button>
                </div>
            </div>
        </div>
    );
};

Tour.propTypes = {
    step: PropTypes.number.isRequired
};

export {shouldShowTour};
export default Tour;
