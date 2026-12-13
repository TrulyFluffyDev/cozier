/**
 * The expression wheel: every choice of an expression set around a circle. Hover to see it on the model, click to
 * keep it. Esc, a right click or a click outside closes it.
 */
import classNames from 'classnames';
import PropTypes from 'prop-types';
import React, {useEffect, useState} from 'react';
import ReactDOM from 'react-dom';

import styles from './engine.css';

const ExpressionWheel = ({set, onPick, onPreview, onClose}) => {
    const [over, setOver] = useState(set.on);
    useEffect(() => {
        const key = e => {
            if (e.key !== 'Escape') return;
            e.stopPropagation();
            onClose();
        };
        window.addEventListener('keydown', key, true);
        return () => window.removeEventListener('keydown', key, true);
    }, []);
    const n = set.items.length;
    const reach = Math.max(90, Math.min(260, n * 18));
    const item = set.items[over] || set.items[0];
    return ReactDOM.createPortal(
        <div
            className={styles.wheelBack}
            onPointerDown={e => e.target === e.currentTarget && onClose()}
            onContextMenu={e => {
                e.preventDefault();
                onClose();
            }}
        >
            <div
                className={styles.wheel}
                style={{width: (reach * 2) + 140, height: (reach * 2) + 60}}
            >
                <div className={styles.wheelMiddle}>
                    <span>{set.name}</span>
                    <b>{item ? item.name : ''}</b>
                </div>
                {set.items.map((it, i) => {
                    const a = ((i / n) * Math.PI * 2) - (Math.PI / 2);
                    return (
                        <button
                            key={`${it.part}|${it.sub || ''}|${i}`}
                            className={classNames(styles.wheelItem, {[styles.wheelOn]: i === set.on})}
                            style={{left: `calc(50% + ${Math.round(Math.cos(a) * reach)}px)`,
                                top: `calc(50% + ${Math.round(Math.sin(a) * reach)}px)`}}
                            onPointerEnter={() => {
                                setOver(i);
                                if (onPreview) onPreview(i);
                            }}
                            onClick={() => onPick(i)}
                        >{it.name}</button>
                    );
                })}
            </div>
        </div>,
        document.body
    );
};

ExpressionWheel.propTypes = {
    onClose: PropTypes.func.isRequired,
    onPick: PropTypes.func.isRequired,
    onPreview: PropTypes.func,
    set: PropTypes.shape({
        name: PropTypes.string,
        on: PropTypes.number,
        items: PropTypes.array // eslint-disable-line react/forbid-prop-types
    }).isRequired
};

export default ExpressionWheel;
