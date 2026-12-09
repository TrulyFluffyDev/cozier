/**
 * Friendly empty state for an asset tab with nothing in it yet (e.g. a sprite with no sounds),
 * so the editor area never looks blank or broken.
 */
import PropTypes from 'prop-types';
import React from 'react';

import styles from '../plus.css';

const EmptyAssets = ({icon, title, text, actions}) => (
    <div className={styles.emptyAssets}>
        <div className={styles.emptyCard}>
            {icon ? (
                <img
                    className={styles.emptyIcon}
                    src={icon}
                    alt=""
                    draggable={false}
                />
            ) : null}
            <div className={styles.emptyTitle}>{title}</div>
            <div className={styles.emptyText}>{text}</div>
            <div className={styles.emptyActions}>
                {actions.map((a, i) => (
                    <button
                        key={a.label}
                        className={i === 0 ? styles.emptyPrimary : styles.emptyButton}
                        onClick={a.onClick} // eslint-disable-line react/jsx-handler-names
                    >
                        {a.img ? (
                            <img
                                src={a.img}
                                alt=""
                                draggable={false}
                            />
                        ) : null}
                        {a.label}
                    </button>
                ))}
            </div>
        </div>
    </div>
);

EmptyAssets.propTypes = {
    actions: PropTypes.arrayOf(PropTypes.shape({
        img: PropTypes.string,
        label: PropTypes.string.isRequired,
        onClick: PropTypes.func.isRequired
    })).isRequired,
    icon: PropTypes.string,
    text: PropTypes.string,
    title: PropTypes.string.isRequired
};

export default EmptyAssets;
