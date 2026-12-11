import React from 'react';

import {MenuItem, MenuSection} from '../../components/menu/menu.jsx';
import {usePlusState} from '../store';
import {toggleLook} from '../look';
import {toggleCostumeMotion} from '../motion';
import {PRESETS, setCameraPreset} from '../space3d/camera-preset';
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
 * Settings of the 3D editor: which mouse button turns the camera. Only there in 3D.
 * @returns {?React.ReactElement} menu section
 */
const CameraPresetItems = () => {
    const {cameraPreset} = usePlusState();
    if (useSpace() !== '3d') return null;
    return (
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
    );
};

export {CameraPresetItems, CostumeMotionMenuItem};
