import PropTypes from 'prop-types';
import React from 'react';
import classNames from 'classnames';

import Box from '../box/box.jsx';
import Selector from './selector.jsx';
import styles from './asset-panel.css';

// plus: panelClassName lets a tab restyle its panel (the costumes tab uses a top strip)
const AssetPanel = ({panelClassName, ...props}) => (
    <Box className={classNames(styles.wrapper, panelClassName)}>
        <Selector
            className={styles.selector}
            {...props}
        />
        <Box className={styles.detailArea}>
            {props.children}
        </Box>
    </Box>
);

AssetPanel.propTypes = {
    ...Selector.propTypes,
    panelClassName: PropTypes.string
};

export default AssetPanel;
