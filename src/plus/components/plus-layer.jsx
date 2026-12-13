import PropTypes from 'prop-types';
import React, {useEffect} from 'react';
import {connect} from 'react-redux';

import CommandPalette from './command-palette.jsx';
import TextBlocksModal from './text-blocks-modal.jsx';
import FindUsesPanel from './find-uses-panel.jsx';
import DevicePreview from './device-preview.jsx';
import PopoutStage from './popout-stage.jsx';
import {SleeprDialog} from '../sleepr/sleepr-dialog.jsx';
import {getSpace, subscribe as subscribeSpace} from '../space3d/state';
import {getAction, getState, registerActions, setState, usePlusState} from '../store';
import {getProfiles, detectCategory, clampSize} from '../devices';
import {installAnchors} from '../anchors';
import {applyLookClasses, toggleFocus, toggleLook} from '../look';
import {watchSpriteSwitch} from '../motion';
import '../look.css';

import {activateTab, BLOCKS_TAB_INDEX, COSTUMES_TAB_INDEX, SOUNDS_TAB_INDEX} from '../../reducers/editor-tab';
import {openExtensionLibrary, openSpriteLibrary, openSettingsModal} from '../../reducers/modals';
import {setFullScreen} from '../../reducers/mode';
import {setStageSize} from '../../reducers/stage-size';
import {setTheme} from '../../reducers/theme';
import {STAGE_SIZE_MODES} from '../../lib/layout-constants';
import {persistTheme} from '../../lib/themes/themePersistance';

/**
 * Root of the plus features. Rendered once inside the GUI.
 * @returns {React.ReactElement} layer
 */
const PlusLayer = props => {
    const {vm, isPlayerOnly, dispatch, theme} = props;
    const plus = usePlusState();

    // 3D projects draw their world behind the stage, in the editor and in the player
    useEffect(() => {
        const check = () => {
            if (getSpace() !== '3d') return;
            import(/* webpackChunkName: "cozier-3d" */ '../space3d/render').then(m => m.start(vm, subscribeSpace));
        };
        check();
        return subscribeSpace(check);
    }, []);

    // Actions the command palette can run
    useEffect(() => {
        registerActions({
            showCodeTab: () => dispatch(activateTab(BLOCKS_TAB_INDEX)),
            showCostumesTab: () => dispatch(activateTab(COSTUMES_TAB_INDEX)),
            showSoundsTab: () => dispatch(activateTab(SOUNDS_TAB_INDEX)),
            showParticlesTab: () => dispatch(activateTab(3)),
            openSpriteLibrary: () => dispatch(openSpriteLibrary()),
            openExtensionLibrary: () => dispatch(openExtensionLibrary()),
            advancedSettings: () => dispatch(openSettingsModal()),
            fullScreen: () => dispatch(setFullScreen(true)),
            smallStage: () => dispatch(setStageSize(STAGE_SIZE_MODES.small)),
            normalStage: () => dispatch(setStageSize(STAGE_SIZE_MODES.large))
        });
    }, []);

    useEffect(() => {
        registerActions({
            toggleDarkMode: () => {
                const next = theme.set('gui', theme.gui === 'dark' ? 'light' : 'dark');
                dispatch(setTheme(next));
                persistTheme(next);
            }
        });
    }, [theme]);

    // Slide the code area in when switching sprites
    // (an effect may only return a cleanup function or nothing: returning null crashes the page)
    useEffect(() => {
        if (isPlayerOnly) return;
        return watchSpriteSwitch(vm);
    }, [vm, isPlayerOnly]);

    // Workspace look (optional refresh) and Focus mode
    useEffect(() => {
        applyLookClasses(plus, theme.isDark());
    }, [plus.look, plus.focus, theme]);

    useEffect(() => {
        registerActions({toggleFocus, toggleLook});
    }, []);

    // Screen anchors: UI sprites stay at their edge or corner when the screen changes shape
    useEffect(() => {
        installAnchors(vm, {isPlayerOnly, isPreviewing: () => getState().stageHost === 'device'});
    }, [vm]);

    // In the player, use the stage size saved for this kind of device (phone, tablet...)
    useEffect(() => {
        if (!isPlayerOnly) return;
        const applyDeviceSize = () => {
            const profile = getProfiles(vm)[detectCategory()];
            if (profile) vm.setStageSize(clampSize(profile.width), clampSize(profile.height));
        };
        vm.runtime.on('PROJECT_LOADED', applyDeviceSize);
        return () => vm.runtime.off('PROJECT_LOADED', applyDeviceSize);
    }, [isPlayerOnly]);

    // Global shortcut: Ctrl/Cmd+K or Ctrl/Cmd+Shift+P opens the command palette
    useEffect(() => {
        if (isPlayerOnly) return;
        const onKeyDown = e => {
            const mod = e.ctrlKey || e.metaKey;
            const key = e.key && e.key.toLowerCase();
            if (mod && e.shiftKey && !e.altKey && key === 'f') {
                e.preventDefault();
                toggleFocus();
                return;
            }
            if (mod && !e.altKey && (key === 'k' || (e.shiftKey && key === 'p'))) {
                e.preventDefault();
                e.stopPropagation();
                setState(s => ({paletteOpen: !s.paletteOpen}));
            }
        };
        document.addEventListener('keydown', onKeyDown, true);
        return () => document.removeEventListener('keydown', onKeyDown, true);
    }, [isPlayerOnly]);

    const run = name => {
        const action = getAction(name);
        if (action) action();
    };

    return (
        <React.Fragment>
            {plus.paletteOpen && !isPlayerOnly ? <CommandPalette vm={vm} run={run} /> : null}
            {plus.textBlocks && !isPlayerOnly ? <TextBlocksModal /> : null}
            {plus.findUses && !isPlayerOnly ? <FindUsesPanel vm={vm} /> : null}
            {plus.stageHost === 'device' ? <DevicePreview vm={vm} /> : null}
            {plus.stageHost === 'popout' ? <PopoutStage vm={vm} /> : null}
            {plus.sleeprDialog && !isPlayerOnly ? (
                <SleeprDialog onClose={() => setState({sleeprDialog: false})} />
            ) : null}
        </React.Fragment>
    );
};

PlusLayer.propTypes = {
    dispatch: PropTypes.func,
    isPlayerOnly: PropTypes.bool,
    theme: PropTypes.object, // eslint-disable-line react/forbid-prop-types
    vm: PropTypes.object.isRequired // eslint-disable-line react/forbid-prop-types
};

export default connect(state => ({
    theme: state.scratchGui.theme.theme
}))(PlusLayer);
