/**
 * Small popover menu for the 3D editor. Keeps the panels down to one button each.
 */
import classNames from 'classnames';
import PropTypes from 'prop-types';
import React, {useEffect, useRef, useState} from 'react';
import ReactDOM from 'react-dom';

import Icon from './icons.jsx';
import styles from './engine.css';

/**
 * Items are `{label, icon, onClick, on, hint, drag, disabled}`, `{title}` for a heading or `'-'` for a line.
 */
const Menu = ({items, icon, label, title, className, columns}) => {
    const [at, setAt] = useState(null);
    const buttonRef = useRef(null);
    const menuRef = useRef(null);

    useEffect(() => {
        if (!at) return;
        const close = e => {
            if (e.type === 'keydown' && e.key !== 'Escape') return;
            if (e.type !== 'keydown' && (menuRef.current.contains(e.target) || buttonRef.current.contains(e.target))) return;
            setAt(null);
        };
        document.addEventListener('pointerdown', close, true);
        document.addEventListener('keydown', close, true);
        // Keep it on screen
        const r = menuRef.current.getBoundingClientRect();
        const x = Math.max(4, Math.min(at.x, window.innerWidth - r.width - 4));
        const y = Math.max(4, Math.min(at.y, window.innerHeight - r.height - 4));
        if (x !== at.x || y !== at.y) setAt({x, y});
        return () => {
            document.removeEventListener('pointerdown', close, true);
            document.removeEventListener('keydown', close, true);
        };
    }, [at]);

    const toggle = () => {
        const r = buttonRef.current.getBoundingClientRect();
        setAt(at ? null : {x: r.left, y: r.bottom + 4});
    };

    return (
        <React.Fragment>
            <button
                ref={buttonRef}
                className={classNames(className || styles.iconButton, {[styles.menuOpen]: at})}
                title={title}
                onClick={toggle}
            >
                {icon ? <Icon name={icon} /> : null}
                {label}
            </button>
            {at ? ReactDOM.createPortal(
                <div
                    ref={menuRef}
                    className={classNames(styles.menu, {[styles.menuWide]: columns})}
                    style={{left: at.x, top: at.y}}
                >
                    {items.filter(Boolean).map((item, i) => {
                        if (item === '-') {
                            return (<i
                                key={i}
                                className={styles.menuLine}
                            />);
                        }
                        if (item.title) {
                            return (<div
                                key={i}
                                className={styles.menuTitle}
                            >{item.title}</div>);
                        }
                        return (
                            <button
                                key={i}
                                className={styles.menuItem}
                                disabled={item.disabled}
                                draggable={!!item.drag}
                                title={item.hint}
                                onClick={() => {
                                    if (typeof item.on !== 'boolean') setAt(null);
                                    item.onClick();
                                }}
                                onDragEnd={() => setAt(null)}
                                onDragStart={e => item.drag(e)}
                            >
                                {item.icon ? <Icon name={item.icon} /> : null}
                                <span>{item.label}</span>
                                {typeof item.on === 'boolean' ? <b>{item.on ? '✓' : ''}</b> : null}
                                {item.key ? <kbd>{item.key}</kbd> : null}
                            </button>
                        );
                    })}
                </div>, document.body) : null}
        </React.Fragment>
    );
};

Menu.propTypes = {
    className: PropTypes.string,
    columns: PropTypes.bool,
    icon: PropTypes.string,
    items: PropTypes.array.isRequired, // eslint-disable-line react/forbid-prop-types
    label: PropTypes.string,
    title: PropTypes.string
};

export default Menu;
