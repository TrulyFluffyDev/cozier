/**
 * One panel failing shouldn't take the whole editor (and the unsaved project) down with it: the panel shows a
 * Reopen button in its place, the rest keeps working, and a restore point is made just in case.
 */
import PropTypes from 'prop-types';
import React from 'react';

import {backUp} from '../crash-guard';
import log from '../../lib/log';
import styles from './engine.css';

class PanelGuard extends React.Component {
    static getDerivedStateFromError (error) {
        return {error};
    }

    constructor (props) {
        super(props);
        this.state = {error: null};
        this.handleReopen = () => this.setState({error: null});
    }

    componentDidCatch (error, info) {
        log.error(`${this.props.name} panel failed: ${error && error.stack}\n${info && info.componentStack}`);
        backUp();
    }

    render () {
        if (!this.state.error) return this.props.children;
        return (
            <div
                className={styles.panelFailed}
                style={{gridArea: this.props.area}}
            >
                <span>{`${this.props.name} stopped: ${this.state.error.message || this.state.error}`}</span>
                <button
                    className={styles.panelFailedButton}
                    onClick={this.handleReopen}
                >{'Reopen'}</button>
            </div>
        );
    }
}

PanelGuard.propTypes = {
    area: PropTypes.string,
    children: PropTypes.node,
    name: PropTypes.string
};

PanelGuard.defaultProps = {area: 'main'};

export default PanelGuard;
