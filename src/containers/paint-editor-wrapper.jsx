import PropTypes from 'prop-types';
import React from 'react';
import bindAll from 'lodash.bindall';
import VM from 'scratch-vm';
import PaintEditor from '../lib/tw-scratch-paint';
import {inlineSvgFonts, sanitizeSvg} from '@turbowarp/scratch-svg-renderer';
import ErrorBoundaryHOC from '../lib/error-boundary-hoc.jsx';
import {openFontsModal} from '../reducers/modals';

import {connect} from 'react-redux';
import {Theme} from '../lib/themes/index.js';
// plus: loaded only when the costume editor opens (like scratch-paint itself)
const DesignBar = React.lazy(() => import(/* webpackChunkName: "cozier-design" */ '../plus/vector/design-bar.jsx'));
import {getState as getPlusState, subscribe as subscribePlus} from '../plus/store';
import plusStyles from '../plus/plus.css';
import {slideIn} from '../plus/motion';

class PaintEditorWrapper extends React.Component {
    constructor (props) {
        super(props);
        bindAll(this, [
            'handleUpdateImage',
            'handleUpdateName',
            'handleUpdateFonts',
            'fontInlineFn',
            'ensureDesignHost',
            'setPaintMain'
        ]);
        this.state = {
            fonts: this.props.vm.runtime.fontManager.getFonts(),
            revision: getPlusState().costumeRevision || 0,
            toolHost: null,
            canvasHost: null
        };
    }
    componentDidMount () {
        this.props.vm.runtime.fontManager.on('change', this.handleUpdateFonts);
        // plus: reload the paint editor when a costume Add-on changes the image
        // plus: keep the design bar mounted inside the paint editor's toolbar area
        this.designObserver = new MutationObserver(this.ensureDesignHost);
        if (this.paintMain) {
            this.observingPaintMain = true;
            this.designObserver.observe(this.paintMain, {childList: true, subtree: true});
        }
        this.ensureDesignHost();
        this.unsubscribePlus = subscribePlus(s => {
            if ((s.costumeRevision || 0) !== this.state.revision) {
                this.setState({revision: s.costumeRevision || 0});
            }
        });
    }
    shouldComponentUpdate (nextProps, nextState) {
        return this.state.revision !== nextState.revision ||
            this.state.toolHost !== nextState.toolHost ||
            this.state.canvasHost !== nextState.canvasHost ||
            this.props.imageId !== nextProps.imageId ||
            this.props.rtl !== nextProps.rtl ||
            this.props.name !== nextProps.name ||
            this.props.theme !== nextProps.theme ||
            this.props.customStageSize !== nextProps.customStageSize ||
            this.state.fonts !== nextState.fonts;
    }
    componentDidUpdate (prevProps) {
        // plus: slide the canvas in when switching costumes (Settings → Animate costume switching)
        if (prevProps.imageId !== this.props.imageId && getPlusState().costumeMotion && this.paintMain) {
            slideIn(this.paintMain.querySelector('[class*="paint-editor_canvas-container_"]'));
        }
        if (this.paintMain && !this.observingPaintMain) {
            this.observingPaintMain = true;
            this.designObserver.observe(this.paintMain, {childList: true, subtree: true});
        }
        this.ensureDesignHost();
    }
    componentWillUnmount () {
        this.props.vm.runtime.fontManager.off('change', this.handleUpdateFonts);
        if (this.unsubscribePlus) this.unsubscribePlus();
        if (this.designObserver) this.designObserver.disconnect();
        if (this.topObserver) this.topObserver.disconnect();
        cancelAnimationFrame(this.resizeFrame);
    }
    setPaintMain (el) {
        this.paintMain = el;
    }
    ensureDesignHost () {
        const main = this.paintMain;
        if (!main) return;
        const top = main.querySelector('[class*="paint-editor_editor-container-top_"]');
        const rail = main.querySelector('[class*="paint-editor_mode-selector_"]');
        const canvasArea = main.querySelector('[class*="paint-editor_controls-container_"]');
        if (!top || !rail || !canvasArea) return;
        // scratch-paint sizes its canvas only on window resize: re-measure whenever the toolbar
        // or canvas area changes size, so the canvas never stretches
        if (this.observedTop !== top && typeof ResizeObserver !== 'undefined') {
            if (this.topObserver) this.topObserver.disconnect();
            this.observedTop = top;
            this.topObserver = new ResizeObserver(() => {
                cancelAnimationFrame(this.resizeFrame);
                this.resizeFrame = requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
            });
            this.topObserver.observe(top);
            this.topObserver.observe(canvasArea);
        }
        // plus: the design tools live at the end of the tool rail and over the canvas
        const next = {};
        const place = (key, parent, attr) => {
            this.hosts = this.hosts || {};
            let host = this.hosts[key];
            if (!host || !parent.contains(host)) {
                if (host) host.remove();
                host = document.createElement('div');
                host.setAttribute(attr, 'true');
                this.hosts[key] = next[key] = host;
            }
            if (parent.lastElementChild !== host) parent.appendChild(host);
        };
        place('toolHost', rail, 'data-plus-rail');
        place('canvasHost', canvasArea, 'data-plus-canvas');
        if (Object.keys(next).length) this.setState(next);
    }
    handleUpdateFonts () {
        this.setState({
            fonts: this.props.vm.runtime.fontManager.getFonts()
        });
    }
    handleUpdateName (name) {
        this.props.vm.renameCostume(this.props.selectedCostumeIndex, name);
    }
    handleUpdateImage (isVector, image, rotationCenterX, rotationCenterY) {
        if (isVector) {
            this.props.vm.updateSvg(
                this.props.selectedCostumeIndex,
                image,
                rotationCenterX,
                rotationCenterY);
        } else {
            this.props.vm.updateBitmap(
                this.props.selectedCostumeIndex,
                image,
                rotationCenterX,
                rotationCenterY,
                2 /* bitmapResolution */);
        }
    }
    fontInlineFn (svgString) {
        return inlineSvgFonts(svgString, this.props.vm.renderer.customFonts);
    }
    render () {
        if (!this.props.imageId) return null;
        const {
            selectedCostumeIndex,
            vm,
            ...componentProps
        } = this.props;
        const costume = vm.getCostume(selectedCostumeIndex);
        // plus: read format/center straight from the VM so a reload after an Add-on change never uses stale data
        const live = vm.editingTarget && vm.editingTarget.getCostumes()[selectedCostumeIndex];
        const imageFormat = live ? live.dataFormat : this.props.imageFormat;
        return (
            <div className={plusStyles.paintHost}>
                <div
                    className={plusStyles.paintMain}
                    ref={this.setPaintMain}
                >
                    <PaintEditor
                        key={this.state.revision}
                        {...componentProps}
                        imageFormat={imageFormat}
                        rotationCenterX={live ? live.rotationCenterX : this.props.rotationCenterX}
                        rotationCenterY={live ? live.rotationCenterY : this.props.rotationCenterY}
                        image={imageFormat === 'svg' ? sanitizeSvg.sanitizeSvgText(costume) : costume}
                        onUpdateImage={this.handleUpdateImage}
                        onUpdateName={this.handleUpdateName}
                        fontInlineFn={this.fontInlineFn}
                        theme={this.props.theme.isDark() ? 'dark' : 'light'}
                        customFonts={this.state.fonts}
                        width={this.props.customStageSize.width}
                        height={this.props.customStageSize.height}
                    />
                </div>
                {this.state.toolHost && this.state.canvasHost ? (
                    <React.Suspense fallback={null}>
                        <DesignBar
                            canvasHost={this.state.canvasHost}
                            toolHost={this.state.toolHost}
                            vm={vm}
                        />
                    </React.Suspense>
                ) : null}
            </div>
        );
    }
}

PaintEditorWrapper.propTypes = {
    customStageSize: PropTypes.shape({
        width: PropTypes.number,
        height: PropTypes.number
    }),
    onManageFonts: PropTypes.func.isRequired,
    imageFormat: PropTypes.string.isRequired,
    imageId: PropTypes.string.isRequired,
    theme: PropTypes.instanceOf(Theme),
    name: PropTypes.string,
    rotationCenterX: PropTypes.number,
    rotationCenterY: PropTypes.number,
    rtl: PropTypes.bool,
    selectedCostumeIndex: PropTypes.number.isRequired,
    vm: PropTypes.instanceOf(VM)
};

const mapStateToProps = (state, {selectedCostumeIndex}) => {
    const targetId = state.scratchGui.vm.editingTarget.id;
    const sprite = state.scratchGui.vm.editingTarget.sprite;
    // Make sure the costume index doesn't go out of range.
    const index = selectedCostumeIndex < sprite.costumes.length ?
        selectedCostumeIndex : sprite.costumes.length - 1;
    const costume = state.scratchGui.vm.editingTarget.sprite.costumes[index];
    return {
        customStageSize: state.scratchGui.customStageSize,
        name: costume && costume.name,
        rotationCenterX: costume && costume.rotationCenterX,
        rotationCenterY: costume && costume.rotationCenterY,
        imageFormat: costume && costume.dataFormat,
        imageId: targetId && `${targetId}${costume.skinId}`,
        rtl: state.locales.isRtl,
        selectedCostumeIndex: index,
        theme: state.scratchGui.theme.theme,
        vm: state.scratchGui.vm,
        zoomLevelId: targetId
    };
};

const mapDispatchToProps = dispatch => ({
    onManageFonts: () => dispatch(openFontsModal())
});

export default ErrorBoundaryHOC('paint')(connect(
    mapStateToProps,
    mapDispatchToProps
)(PaintEditorWrapper));
