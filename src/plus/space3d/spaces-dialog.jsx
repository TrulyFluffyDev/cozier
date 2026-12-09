/**
 * Spaces: the "2D or 3D?" choice shown when a new project starts.
 */
import PropTypes from 'prop-types';
import React, {useEffect} from 'react';

import styles from '../plus.css';

const Flat = () => (
    <svg
        viewBox="0 0 120 80"
        className={styles.spaceArt}
        aria-hidden="true"
    >
        <rect
            x="6"
            y="6"
            width="108"
            height="68"
            rx="8"
            fill="#e9f3ff"
            stroke="#b9d3f0"
            strokeWidth="2"
        />
        <path
            d="M6 58h108v8a8 8 0 0 1-8 8H14a8 8 0 0 1-8-8z"
            fill="#9fd98a"
        />
        <circle
            cx="40"
            cy="44"
            r="11"
            fill="#ffab19"
        />
        <rect
            x="66"
            y="38"
            width="20"
            height="20"
            rx="4"
            fill="#4c97ff"
        />
        <circle
            cx="96"
            cy="20"
            r="6"
            fill="#ffd84d"
        />
    </svg>
);

const Deep = () => (
    <svg
        viewBox="0 0 120 80"
        className={styles.spaceArt}
        aria-hidden="true"
    >
        <rect
            x="6"
            y="6"
            width="108"
            height="68"
            rx="8"
            fill="#dcecff"
            stroke="#b9d3f0"
            strokeWidth="2"
        />
        <path
            d="M10 62l28-18h54l20 18z"
            fill="#9fd98a"
        />
        <path
            d="M26 58l14-9M46 58l8-9M66 58l2-9M86 58l-4-9"
            stroke="#86c472"
            strokeWidth="1.5"
        />
        <path
            d="M60 22l14 7v15l-14 7-14-7V29z"
            fill="#4c97ff"
        />
        <path
            d="M46 29l14 7 14-7M60 36v15"
            fill="none"
            stroke="#2f6fd0"
            strokeWidth="1.5"
            strokeLinejoin="round"
        />
        <ellipse
            cx="62"
            cy="53"
            rx="15"
            ry="3"
            fill="rgba(0,0,0,0.12)"
        />
        <circle
            cx="90"
            cy="40"
            r="6"
            fill="#ff7a8a"
        />
    </svg>
);

const SpacesDialog = ({onPick, onClose}) => {
    useEffect(() => {
        const onKey = e => {
            if (e.key === 'Escape') onClose();
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, []);
    return (
        <div
            className={styles.spacesOverlay}
            onClick={e => {
                if (e.target === e.currentTarget) onClose();
            }}
        >
            <div
                className={styles.spacesCard}
                role="dialog"
                aria-label="Choose a space"
            >
                <div className={styles.spacesTitle}>{'What are you making?'}</div>
                <div className={styles.spacesText}>
                    {'Pick a space for this project. You can switch later.'}
                </div>
                <div className={styles.spacesChoices}>
                    <button
                        className={styles.spaceChoice}
                        onClick={() => onPick('2d')}
                    >
                        <Flat />
                        <span className={styles.spaceName}>{'2D'}</span>
                        <span className={styles.spaceText}>
                            {'The stage you know: sprites, costumes and backdrops.'}
                        </span>
                    </button>
                    <button
                        className={styles.spaceChoice}
                        onClick={() => onPick('3d')}
                    >
                        <Deep />
                        <span className={styles.spaceName}>
                            {'3D'}
                            <span className={styles.spaceNew}>{'new'}</span>
                        </span>
                        <span className={styles.spaceText}>
                            {'A world with objects, physics and a camera. 2D sprites become your HUD.'}
                        </span>
                    </button>
                </div>
            </div>
        </div>
    );
};

SpacesDialog.propTypes = {
    onClose: PropTypes.func.isRequired,
    onPick: PropTypes.func.isRequired
};

export default SpacesDialog;
