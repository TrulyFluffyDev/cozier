import React from 'react';

import {MenuItem, MenuSection} from '../../components/menu/menu.jsx';
import {usePlusState} from '../store';
import {toggleLook} from '../look';
import {toggleCostumeMotion} from '../motion';
import {BONE_LOOKS, PRESETS, setBoneLook, setCameraPreset} from '../space3d/camera-preset';
import useSpace from '../space3d/use-space';

/**
 * Settings menu switch for the refreshed "Cozier look".
 * @returns {React.ReactElement} menu item
 */
const LookMenuItem = () => {
    const {look} = usePlusState();
    return (
        <MenuItem onClick={toggleLook}>
            <span style={{display: 'inline-flex', alignItems: 'center', gap: '0.5rem'}}>
                <span style={{width: '0.75rem', opacity: look ? 1 : 0}}>{'✓'}</span>
                {'Cozier look (refreshed UI)'}
            </span>
        </MenuItem>
    );
};

export default LookMenuItem;

/**
 * Settings menu switch for the costume-switch animation.
 * @returns {React.ReactElement} menu item
 */
const CostumeMotionMenuItem = () => {
    const {costumeMotion} = usePlusState();
    return (
        <MenuItem onClick={toggleCostumeMotion}>
            <span style={{display: 'inline-flex', alignItems: 'center', gap: '0.5rem'}}>
                <span style={{width: '0.75rem', opacity: costumeMotion ? 1 : 0}}>{'✓'}</span>
                {'Animate costume switching'}
            </span>
        </MenuItem>
    );
};

/**
 * Settings of the 3D editor: which mouse button turns the camera, and how bones look. Only there in 3D.
 * @returns {?React.ReactElement} menu sections
 */
const CameraPresetItems = () => {
    const {cameraPreset, boneLook} = usePlusState();
    if (useSpace() !== '3d') return null;
    return (
        <React.Fragment>
            <MenuSection>
                {PRESETS.map(([id, label]) => (
                    <MenuItem
                        key={id}
                        onClick={() => setCameraPreset(id)}
                    >
                        <span style={{display: 'inline-flex', alignItems: 'center', gap: '0.5rem'}}>
                            <span style={{width: '0.75rem', opacity: cameraPreset === id ? 1 : 0}}>{'✓'}</span>
                            {label}
                        </span>
                    </MenuItem>
                ))}
            </MenuSection>
            <MenuSection>
                {BONE_LOOKS.map(([id, label]) => (
                    <MenuItem
                        key={id}
                        onClick={() => setBoneLook(id)}
                    >
                        <span style={{display: 'inline-flex', alignItems: 'center', gap: '0.5rem'}}>
                            <span style={{width: '0.75rem', opacity: boneLook === id ? 1 : 0}}>{'✓'}</span>
                            {label}
                        </span>
                    </MenuItem>
                ))}
            </MenuSection>
        </React.Fragment>
    );
};

export {CameraPresetItems, CostumeMotionMenuItem};
