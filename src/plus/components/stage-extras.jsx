import PropTypes from 'prop-types';
import React from 'react';
import {connect} from 'react-redux';

import Button from '../../components/button/button.jsx';
import {getStageDimensions} from '../../lib/screen-utils';
import {setState, usePlusState} from '../store';
import styles from '../plus.css';

const DeviceIcon = () => (
    <svg
        className={styles.stageToolIcon}
        viewBox="0 0 20 20"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        aria-hidden="true"
    >
        <rect x="5.5" y="2.5" width="9" height="15" rx="2" />
        <line x1="9" y1="15" x2="11" y2="15" strokeLinecap="round" />
    </svg>
);

const PopoutIcon = () => (
    <svg
        className={styles.stageToolIcon}
        viewBox="0 0 20 20"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
    >
        <path d="M11 3.5h5.5V9" />
        <path d="M16.5 3.5L9.5 10.5" />
        <path d="M14 12v3.5a1 1 0 0 1-1 1H4.5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1H8" />
    </svg>
);

/**
 * Buttons shown in the stage header: device preview and pop-out.
 * @returns {React.ReactElement} buttons
 */
const PlusStageButtons = ({className}) => (
    <React.Fragment>
        <div>
            <Button
                className={className}
                title="Device preview (phone, tablet…)"
                onClick={() => setState({stageHost: 'device'})}
            >
                <DeviceIcon />
            </Button>
        </div>
        <div>
            <Button
                className={className}
                title="Pop out the stage into its own window"
                onClick={() => setState({stageHost: 'popout'})}
            >
                <PopoutIcon />
            </Button>
        </div>
    </React.Fragment>
);

PlusStageButtons.propTypes = {
    className: PropTypes.string
};

const PlaceholderComponent = ({stageSize, customStageSize, isFullScreen}) => {
    const {stageHost} = usePlusState();
    const dims = getStageDimensions(stageSize, customStageSize, isFullScreen);
    return (
        <div
            className={styles.stagePlaceholder}
            style={{width: dims.width + 2, height: dims.height + 2}}
        >
            <div>
                {stageHost === 'popout' ?
                    'The stage is open in its own window.' :
                    'The stage is open in device preview.'}
            </div>
            <button
                className={styles.button}
                onClick={() => setState({stageHost: 'main'})}
            >{'Bring it back here'}</button>
        </div>
    );
};

PlaceholderComponent.propTypes = {
    customStageSize: PropTypes.shape({
        width: PropTypes.number,
        height: PropTypes.number
    }),
    isFullScreen: PropTypes.bool,
    stageSize: PropTypes.string
};

const PlusStagePlaceholder = connect(state => ({
    customStageSize: state.scratchGui.customStageSize
}))(PlaceholderComponent);

/**
 * Hook: is the stage shown in its normal place?
 * @returns {boolean} true when the main stage should render
 */
const useStageIsHome = () => usePlusState().stageHost === 'main';

export {
    PlusStageButtons,
    PlusStagePlaceholder,
    useStageIsHome
};
