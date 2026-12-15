import bindAll from 'lodash.bindall';
import PropTypes from 'prop-types';
import React from 'react';
import {connect} from 'react-redux';

import VM from 'scratch-vm';
import AudioEngine from 'scratch-audio';

import {setProjectUnchanged} from '../reducers/project-changed';
import {
    LoadingStates,
    getIsLoadingWithId,
    onLoadedProject,
    projectError
} from '../reducers/project-state';
import log from './log';
import {EXTENSION_ID as STAGE_SCREENSHOTS_ID, createStageScreenshots} from '../plus/extensions/stage-screenshots';
import {EXTENSION_ID as DEVICES_ID, createDevices} from '../plus/extensions/devices';
import {EXTENSION_ID as DATA_ID, createData} from '../plus/extensions/data';
import {EXTENSION_ID as ANIMATION_ID, createAnimation} from '../plus/extensions/animation';
import {EXTENSION_ID as PHYSICS_ID, createPhysics} from '../plus/extensions/physics';
import {EXTENSION_ID as SLEEPR_ID, createSleepr} from '../plus/extensions/sleepr';
import {getStatus as getSleeprStatus, subscribe as subscribeSleepr} from '../plus/sleepr/client';
import {EXTENSION_ID as PARTICLES_ID, createParticles} from '../plus/extensions/particles';
import {EXTENSION_ID as RIG_ID, createRig} from '../plus/extensions/rig';
import {installRig2D} from '../plus/rig2d/rig-state';
import {SPACE3D_EXTENSIONS} from '../plus/space3d/blocks';
import {install as installSpace3D} from '../plus/space3d/state';
import {install as installPhysics3D} from '../plus/space3d/physics';
import {install as installAnimator3D} from '../plus/space3d/animator';

/**
 * List of fonts that could be used by security prompts.
 */
const SECURITY_CRITICAL_FONTS = [
    'Helvetica Neue',
    'Helvetica',
    'Arial'
];

/*
 * Higher Order Component to manage events emitted by the VM
 * @param {React.Component} WrappedComponent component to manage VM events for
 * @returns {React.Component} connected component with vm events bound to redux
 */
const vmManagerHOC = function (WrappedComponent) {
    class VMManager extends React.Component {
        constructor (props) {
            super(props);
            bindAll(this, [
                'loadProject'
            ]);
        }
        componentDidMount () {
            if (!this.props.vm.initialized) {
                window.vm = this.props.vm;
                try {
                    this.audioEngine = new AudioEngine();
                    this.props.vm.attachAudioEngine(this.audioEngine);
                } catch (e) {
                    log.error('could not create scratch-audio', e);
                }
                for (const font of SECURITY_CRITICAL_FONTS) {
                    this.props.vm.runtime.fontManager.restrictFont(font);
                }
                // plus: built-in extensions that ship with this editor
                this.props.vm.extensionManager.addBuiltinExtension(
                    STAGE_SCREENSHOTS_ID,
                    createStageScreenshots(this.props.vm)
                );
                this.props.vm.extensionManager.addBuiltinExtension(
                    DEVICES_ID,
                    createDevices(this.props.vm)
                );
                [[DATA_ID, createData], [ANIMATION_ID, createAnimation],
                    [PHYSICS_ID, createPhysics], [SLEEPR_ID, createSleepr],
                    [PARTICLES_ID, () => createParticles(this.props.vm)], [RIG_ID, createRig]]
                    .forEach(([id, create]) => this.props.vm.extensionManager.addBuiltinExtension(id, create()));
                // plus: 3D space (its blocks only show in 3D projects)
                installSpace3D(this.props.vm);
                installPhysics3D(this.props.vm.runtime);
                installAnimator3D(this.props.vm.runtime);
                // plus: 2D rigs (bones and poses for costumes)
                installRig2D(this.props.vm);
                SPACE3D_EXTENSIONS.forEach(([id, create]) =>
                    this.props.vm.extensionManager.addBuiltinExtension(id, create()));
                // plus: Cozier features are part of the editor, not add-ons: their blocks are always there
                // (SLEEPR joins once an account is connected)
                [ANIMATION_ID, RIG_ID, PARTICLES_ID, PHYSICS_ID, DATA_ID, DEVICES_ID, STAGE_SCREENSHOTS_ID]
                    .concat(SPACE3D_EXTENSIONS.map(([id]) => id))
                    .forEach(id => this.props.vm.extensionManager.loadExtensionIdSync(id));
                const loadSleepr = () => {
                    const em = this.props.vm.extensionManager;
                    if (getSleeprStatus().signedIn && !em.isExtensionLoaded(SLEEPR_ID)) {
                        em.loadExtensionIdSync(SLEEPR_ID);
                    }
                };
                loadSleepr();
                subscribeSleepr(loadSleepr);
                this.props.vm.initialized = true;
                this.props.vm.setLocale(this.props.locale, this.props.messages);
            }
            if (!this.props.isPlayerOnly && !this.props.isStarted) {
                this.props.vm.start();
            }
        }
        componentDidUpdate (prevProps) {
            // if project is in loading state, AND fonts are loaded,
            // and they weren't both that way until now... load project!
            if (this.props.isLoadingWithId && this.props.fontsLoaded &&
                (!prevProps.isLoadingWithId || !prevProps.fontsLoaded)) {
                this.loadProject();
            }
            // Start the VM if entering editor mode with an unstarted vm
            if (!this.props.isPlayerOnly && !this.props.isStarted) {
                this.props.vm.start();
            }
        }
        loadProject () {
            // tw: stop when loading new project
            this.props.vm.quit();
            return this.props.vm.loadProject(this.props.projectData)
                .then(() => {
                    this.props.onLoadedProject(this.props.loadingState, this.props.canSave);
                    // Wrap in a setTimeout because skin loading in
                    // the renderer can be async.
                    setTimeout(() => this.props.onSetProjectUnchanged());

                    // If the vm is not running, call draw on the renderer manually
                    // This draws the state of the loaded project with no blocks running
                    // which closely matches the 2.0 behavior, except for monitors–
                    // 2.0 runs monitors and shows updates (e.g. timer monitor)
                    // before the VM starts running other hat blocks.
                    if (!this.props.isStarted) {
                        // Wrap in a setTimeout because skin loading in
                        // the renderer can be async.
                        setTimeout(() => this.props.vm.renderer.draw());
                    }
                })
                .catch(e => {
                    this.props.onError(e);
                });
        }
        render () {
            const {
                /* eslint-disable no-unused-vars */
                fontsLoaded,
                loadingState,
                locale,
                messages,
                isStarted,
                onError: onErrorProp,
                onLoadedProject: onLoadedProjectProp,
                onSetProjectUnchanged,
                projectData,
                /* eslint-enable no-unused-vars */
                isLoadingWithId: isLoadingWithIdProp,
                vm,
                ...componentProps
            } = this.props;
            return (
                <WrappedComponent
                    isLoading={isLoadingWithIdProp}
                    vm={vm}
                    {...componentProps}
                />
            );
        }
    }

    VMManager.propTypes = {
        canSave: PropTypes.bool,
        cloudHost: PropTypes.string,
        fontsLoaded: PropTypes.bool,
        isLoadingWithId: PropTypes.bool,
        isPlayerOnly: PropTypes.bool,
        isStarted: PropTypes.bool,
        loadingState: PropTypes.oneOf(LoadingStates),
        locale: PropTypes.string,
        messages: PropTypes.objectOf(PropTypes.string),
        onError: PropTypes.func,
        onLoadedProject: PropTypes.func,
        onSetProjectUnchanged: PropTypes.func,
        projectData: PropTypes.oneOfType([PropTypes.object, PropTypes.string]),
        projectId: PropTypes.oneOfType([PropTypes.string, PropTypes.number]),
        username: PropTypes.string,
        vm: PropTypes.instanceOf(VM).isRequired
    };

    const mapStateToProps = state => {
        const loadingState = state.scratchGui.projectState.loadingState;
        return {
            fontsLoaded: state.scratchGui.fontsLoaded,
            isLoadingWithId: getIsLoadingWithId(loadingState),
            locale: state.locales.locale,
            messages: state.locales.messages,
            projectData: state.scratchGui.projectState.projectData,
            projectId: state.scratchGui.projectState.projectId,
            loadingState: loadingState,
            isPlayerOnly: state.scratchGui.mode.isPlayerOnly,
            isStarted: state.scratchGui.vmStatus.started
        };
    };

    const mapDispatchToProps = dispatch => ({
        onError: error => dispatch(projectError(error)),
        onLoadedProject: (loadingState, canSave) =>
            dispatch(onLoadedProject(loadingState, canSave, true)),
        onSetProjectUnchanged: () => dispatch(setProjectUnchanged())
    });

    // Allow incoming props to override redux-provided props. Used to mock in tests.
    const mergeProps = (stateProps, dispatchProps, ownProps) => Object.assign(
        {}, stateProps, dispatchProps, ownProps
    );

    return connect(
        mapStateToProps,
        mapDispatchToProps,
        mergeProps
    )(VMManager);
};

export default vmManagerHOC;
