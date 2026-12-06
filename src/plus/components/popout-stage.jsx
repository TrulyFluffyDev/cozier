import PropTypes from 'prop-types';
import React, {useEffect, useRef, useState} from 'react';
import ReactDOM from 'react-dom';
import {connect} from 'react-redux';

import Stage from '../../containers/stage.jsx';
import {setState} from '../store';
import styles from '../plus.css';
import greenFlagIcon from '../../components/green-flag/icon--green-flag.svg';
import stopIcon from '../../components/stop-all/icon--stop-all.svg';

const TOOLBAR_HEIGHT = 40;

// Copy the editor's styles (CSS modules, theme variables) into the new window and keep them in sync.
const mirrorStyles = (source, target) => {
    const copy = node => {
        if (node.nodeType !== 1) return;
        if (node.tagName === 'STYLE' || (node.tagName === 'LINK' && node.rel === 'stylesheet')) {
            target.head.appendChild(node.cloneNode(true));
        }
    };
    source.head.childNodes.forEach(copy);
    target.documentElement.style.cssText = source.documentElement.style.cssText;
    target.documentElement.className = source.documentElement.className;
    target.body.className = source.body.className;
    target.body.style.margin = '0';

    const observer = new MutationObserver(mutations => {
        for (const mutation of mutations) {
            if (mutation.type === 'childList') {
                mutation.addedNodes.forEach(copy);
            } else if (mutation.type === 'attributes' && mutation.target === source.documentElement) {
                target.documentElement.style.cssText = source.documentElement.style.cssText;
                target.documentElement.className = source.documentElement.className;
            }
        }
    });
    observer.observe(source.head, {childList: true});
    observer.observe(source.documentElement, {attributes: true, attributeFilter: ['style', 'class']});
    return () => observer.disconnect();
};

const PopoutStage = ({vm, customStageSize, projectTitle}) => {
    const [win, setWin] = useState(null);
    const [size, setSize] = useState(null);
    const containerRef = useRef(null);

    useEffect(() => {
        const ratio = customStageSize.width / customStageSize.height;
        const width = Math.round(Math.min(window.screen.availWidth * 0.6, customStageSize.width * 1.6));
        const height = Math.round((width / ratio) + TOOLBAR_HEIGHT);
        const popup = window.open('', 'plus-stage-popout', `width=${width},height=${height}`);
        if (!popup) {
            // eslint-disable-next-line no-alert
            alert('The pop-out window was blocked. Allow pop-ups for this site and try again.');
            setState({stageHost: 'main'});
            return;
        }
        popup.document.title = `${projectTitle || 'Project'} — Stage`;
        // Re-using a window that is still open from before: clear it out
        popup.document.body.innerHTML = '';
        const stopMirroring = mirrorStyles(document, popup.document);
        const container = popup.document.createElement('div');
        popup.document.body.appendChild(container);
        containerRef.current = container;

        const measure = () => setSize({w: popup.innerWidth, h: popup.innerHeight});
        measure();
        popup.addEventListener('resize', measure);

        // Keyboard input in the pop-out window goes to the project
        const keyHandler = isDown => e => {
            const tag = e.target && e.target.tagName;
            if (isDown && (tag === 'INPUT' || tag === 'TEXTAREA')) return;
            const key = (!e.key || e.key === 'Dead') ? e.keyCode : e.key;
            vm.postIOData('keyboard', {key, keyCode: e.keyCode, isDown});
            if (isDown && (e.keyCode === 32 || (e.keyCode >= 37 && e.keyCode <= 40) || e.keyCode === 8)) {
                e.preventDefault();
            }
        };
        const onKeyDown = keyHandler(true);
        const onKeyUp = keyHandler(false);
        popup.document.addEventListener('keydown', onKeyDown);
        popup.document.addEventListener('keyup', onKeyUp);

        const dock = () => setState({stageHost: 'main'});
        popup.addEventListener('pagehide', dock);
        const closeWithEditor = () => popup.close();
        window.addEventListener('beforeunload', closeWithEditor);

        setWin(popup);
        popup.focus();

        return () => {
            popup.removeEventListener('pagehide', dock);
            popup.removeEventListener('resize', measure);
            popup.document.removeEventListener('keydown', onKeyDown);
            popup.document.removeEventListener('keyup', onKeyUp);
            window.removeEventListener('beforeunload', closeWithEditor);
            stopMirroring();
            popup.close();
        };
    }, []);

    if (!win || !size || !containerRef.current) return null;

    const ratio = customStageSize.width / customStageSize.height;
    const availW = size.w;
    const availH = Math.max(50, size.h - TOOLBAR_HEIGHT);
    const dims = availW / availH > ratio ?
        {width: Math.floor(availH * ratio), height: Math.floor(availH)} :
        {width: Math.floor(availW), height: Math.floor(availW / ratio)};

    return ReactDOM.createPortal(
        <div className={styles.popoutRoot}>
            <div className={styles.popoutToolbar}>
                <button
                    className={styles.iconButton}
                    title="Green flag"
                    aria-label="Green flag"
                    onClick={() => vm.greenFlag()}
                ><img src={greenFlagIcon} alt="" width={20} height={20} draggable={false} /></button>
                <button
                    className={styles.iconButton}
                    title="Stop"
                    aria-label="Stop"
                    onClick={() => vm.stopAll()}
                ><img src={stopIcon} alt="" width={20} height={20} draggable={false} /></button>
                <span className={styles.spacer} />
                <span className={styles.deviceSize}>{`${dims.width} × ${dims.height}`}</span>
                <button
                    className={styles.button}
                    onClick={() => setState({stageHost: 'main'})}
                >{'Put stage back in editor'}</button>
            </div>
            <div className={styles.popoutStageArea}>
                <Stage
                    vm={vm}
                    stageSize="large"
                    forcedDimensions={dims}
                />
            </div>
        </div>,
        containerRef.current
    );
};

PopoutStage.propTypes = {
    customStageSize: PropTypes.shape({
        width: PropTypes.number,
        height: PropTypes.number
    }),
    projectTitle: PropTypes.string,
    vm: PropTypes.object.isRequired // eslint-disable-line react/forbid-prop-types
};

const mapStateToProps = state => ({
    customStageSize: state.scratchGui.customStageSize,
    projectTitle: state.scratchGui.projectTitle
});

export default connect(mapStateToProps)(PopoutStage);
