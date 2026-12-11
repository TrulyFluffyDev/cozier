/**
 * The bar above the costume editor in the 3D editor's "2D Sprites" tab: pick or add a sprite, and choose whether
 * it stands in the world (2.5D) or is drawn on the screen (the HUD).
 */
import classNames from 'classnames';
import PropTypes from 'prop-types';
import React, {useRef} from 'react';

import Icon from './icons.jsx';
import Menu from './menu.jsx';
import {addHudSprite, addObject, FLAT, makeFlat, makeObject, print, setLibrarySprites, touch} from './state';
import {costumeUpload} from '../../lib/file-uploader';
import styles from './engine.css';

const isFlat = t => !!(t && t.cozier3d && t.cozier3d.shape === 'sprite');
/** Whether the costume editor is the place to change how this looks. */
const is2D = t => !!t && !t.isStage && (!t.cozier3d || isFlat(t));

const toCostumes = (vm, file) => file.arrayBuffer().then(data => new Promise((resolve, reject) =>
    costumeUpload(data, file.type, vm, resolve, reject)));

/** A new sprite that stands in the world, with one costume for every picture. */
const addPictures = async (vm, files) => {
    const pictures = files.filter(f => /^image\//.test(f.type));
    if (!pictures.length) return;
    const nameOf = file => file.name.replace(/\.[^.]*$/, '') || 'Sprite';
    try {
        const target = await addObject(vm, nameOf(pictures[0]), FLAT);
        for (const file of pictures) {
            for (const costume of await toCostumes(vm, file)) {
                costume.name = nameOf(file);
                await vm.addCostume(costume.md5, costume, target.id);
            }
        }
        target.deleteCostume(0);
        target.setCostume(0);
        // Feet on the floor
        const skin = target.getCostumes()[0].skinId;
        const size = vm.renderer && vm.renderer.getSkinSize(skin);
        if (size) target.cozier3d.y = Math.round(size[1] / 2);
        touch();
        vm.emitTargetsUpdate();
    } catch (e) {
        print(`Couldn't read that picture: ${e.message || e}`);
    }
};

const SpriteBar = ({vm, onOpenLibrary}) => {
    const fileRef = useRef(null);
    const editing = vm.editingTarget;
    const sprites = vm.runtime.targets.filter(t => t.isOriginal && is2D(t));
    const current = is2D(editing) ? editing : null;
    const add = [
        {title: 'In the world'},
        {label: 'Paint one', icon: 'sprite', onClick: () => addObject(vm, 'Sprite', FLAT)},
        {label: 'Pictures…', icon: 'open', hint: 'Several pictures become its costumes', onClick: () => fileRef.current.click()},
        {label: 'Library',
            icon: 'library',
            onClick: () => {
                setLibrarySprites('world');
                onOpenLibrary();
            }},
        {title: 'On the screen'},
        {label: 'Paint one', icon: 'hud', onClick: () => addHudSprite(vm, 'paint')}
    ];
    const place = on => {
        if (on === isFlat(current)) return;
        if (on) makeFlat(current);
        else makeObject(current, false);
    };
    const input = (
        <input
            ref={fileRef}
            type="file"
            accept="image/*"
            multiple
            hidden
            onChange={e => {
                addPictures(vm, Array.from(e.target.files));
                e.target.value = '';
            }}
        />
    );
    if (!current) {
        return (
            <div
                className={styles.noSprite}
                onDragOver={e => e.preventDefault()}
                onDrop={e => {
                    e.preventDefault();
                    addPictures(vm, Array.from(e.dataTransfer.files));
                }}
            >
                {sprites.map(t => (
                    <button
                        key={t.id}
                        className={styles.menuItem}
                        onClick={() => vm.setEditingTarget(t.id)}
                    >
                        <Icon name={isFlat(t) ? 'sprite' : 'hud'} />
                        <span>{t.sprite.name}</span>
                    </button>
                ))}
                {sprites.length ? <i className={styles.menuLine} /> : null}
                {add.slice(1, 4).map(item => (
                    <button
                        key={item.label}
                        className={styles.menuItem}
                        title={item.hint}
                        onClick={() => item.onClick()}
                    >
                        <Icon name={item.icon} />
                        <span>{item.label}</span>
                    </button>
                ))}
                {input}
            </div>
        );
    }
    return (
        <div className={classNames(styles.modelBar, styles.spriteBar)}>
            <select
                className={styles.modeSelect}
                title="The sprite to draw"
                value={current.id}
                onChange={e => vm.setEditingTarget(e.target.value)}
            >
                {sprites.map(t => (
                    <option
                        key={t.id}
                        value={t.id}
                    >{t.sprite.name}</option>
                ))}
            </select>
            <Menu
                icon="plus"
                title="New 2D sprite"
                items={add}
            />
            {input}
            <span className={styles.sep} />
            <button
                className={classNames(styles.viewTab, {[styles.viewOn]: isFlat(current)})}
                title="Stands in the 3D world (2.5D)"
                onClick={() => place(true)}
            >{'In the world'}</button>
            <button
                className={classNames(styles.viewTab, {[styles.viewOn]: !isFlat(current)})}
                title="Drawn on top of the game (HUD)"
                onClick={() => place(false)}
            >{'On the screen'}</button>
        </div>
    );
};

SpriteBar.propTypes = {
    onOpenLibrary: PropTypes.func,
    vm: PropTypes.object.isRequired // eslint-disable-line react/forbid-prop-types
};

export {is2D, isFlat};
export default SpriteBar;
