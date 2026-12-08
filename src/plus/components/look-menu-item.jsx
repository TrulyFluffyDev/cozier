import React from 'react';

import {MenuItem} from '../../components/menu/menu.jsx';
import {usePlusState} from '../store';
import {toggleLook} from '../look';
import {toggleCostumeMotion} from '../motion';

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

export {CostumeMotionMenuItem};
