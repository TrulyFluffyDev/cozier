/**
 * Small popover menu for the 3D editor. Keeps the panels down to one button each.
 */
import classNames from 'classnames';
import PropTypes from 'prop-types';
import React, {useEffect, useLayoutEffect, useRef, useState} from 'react';
import ReactDOM from 'react-dom';

import Icon from './icons.jsx';
import styles from './engine.css';

/**
 * The list itself, at a place on screen.
 * Items are `{label, icon, onClick, on, hint, drag, disabled, key}`, `{title}` for a heading or `'-'` for a line.
 */
const MenuList = ({items, columns, at, onClose, keep}) => {
    const menuRef = useRef(null);
    useEffect(() => {
        const close = e => {
            if (e.type === 'keydown' && e.key !== 'Escape') return;
            if (e.type !== 'keydown' && (menuRef.current.contains(e.target) ||
                (keep && keep.current && keep.current.contains(e.target)))) return;
            if (e.type === 'keydown') e.stopPropagation();
            onClose();
        };
        document.addEventListener('pointerdown', close, true);
        document.addEventListener('keydown', close, true);
        return () => {
            document.removeEventListener('pointerdown', close, true);
            document.removeEventListener('keydown', close, true);
        };
    }, []);
    useLayoutEffect(() => { // keep it on screen
        const m = menuRef.current;
        const r = m.getBoundingClientRect();
        m.style.left = `${Math.max(4, Math.min(at.x, window.innerWidth - r.width - 4))}px`;
        m.style.top = `${Math.max(4, Math.min(at.y, window.innerHeight - r.height - 4))}px`;
    }, [at.x, at.y]);
    return ReactDOM.createPortal(
        <div
            ref={menuRef}
            className={classNames(styles.menu, {[styles.menuWide]: columns})}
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
                            if (typeof item.on !== 'boolean') onClose();
                            item.onClick();
                        }}
                        onDragEnd={onClose}
                        onDragStart={e => item.drag(e)}
                    >
                        {item.icon ? <Icon name={item.icon} /> : null}
                        {item.swatch ? (
                            <i
                                className={styles.menuSwatch}
                                style={{background: item.swatch}}
                            />
                        ) : null}
                        <span>{item.label}</span>
                        {typeof item.on === 'boolean' ? <b>{item.on ? '✓' : ''}</b> : null}
                        {item.key ? <kbd>{item.key}</kbd> : null}
                    </button>
                );
            })}
        </div>, document.body);
};

MenuList.propTypes = {
    at: PropTypes.shape({x: PropTypes.number, y: PropTypes.number}).isRequired,
    columns: PropTypes.bool,
    items: PropTypes.array.isRequired, // eslint-disable-line react/forbid-prop-types
    keep: PropTypes.object, // eslint-disable-line react/forbid-prop-types
    onClose: PropTypes.func.isRequired
};

/** A button that opens a list. */
const Menu = ({items, icon, label, title, className, columns}) => {
    const [at, setAt] = useState(null);
    const buttonRef = useRef(null);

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
            {at ? (
                <MenuList
                    at={at}
                    columns={columns}
                    items={items}
                    keep={buttonRef}
                    onClose={() => setAt(null)}
                />
            ) : null}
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

export {MenuList};
export default Menu;
