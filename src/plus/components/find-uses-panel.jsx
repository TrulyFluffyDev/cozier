import PropTypes from 'prop-types';
import React, {useCallback, useEffect, useRef, useState} from 'react';

import {setState, usePlusState} from '../store';
import {findUses, describeQuery} from '../find-uses';
import {jumpToBlock, refs} from '../workspace';
import styles from '../plus.css';

const FindUsesPanel = ({vm}) => {
    const {findUses: query} = usePlusState();
    const [groups, setGroups] = useState([]);

    const refresh = useCallback(() => {
        try {
            setGroups(findUses(vm, query, refs.getToolboxXML()));
        } catch (e) {
            console.error(e); // eslint-disable-line no-console
            setGroups([]);
        }
    }, [vm, query]);

    useEffect(() => {
        refresh();
        let timeout = null;
        const onChange = () => {
            clearTimeout(timeout);
            timeout = setTimeout(refresh, 300);
        };
        vm.on('PROJECT_CHANGED', onChange);
        return () => {
            clearTimeout(timeout);
            vm.off('PROJECT_CHANGED', onChange);
        };
    }, [refresh]);

    useEffect(() => {
        const onKey = e => {
            if (e.key === 'Escape' && !document.querySelector('[role="dialog"]')) setState({findUses: null});
        };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
    }, []);

    const total = groups.reduce((n, g) => n + g.uses.length, 0);

    // Drag the panel by its header
    const [pos, setPos] = useState(null);
    const panelRef = useRef(null);
    const startDrag = e => {
        if (e.button !== 0 || e.target.closest('button')) return;
        const rect = panelRef.current.getBoundingClientRect();
        const offsetX = e.clientX - rect.left;
        const offsetY = e.clientY - rect.top;
        const move = ev => setPos({
            left: Math.max(0, Math.min(window.innerWidth - rect.width, ev.clientX - offsetX)),
            top: Math.max(0, Math.min(window.innerHeight - 40, ev.clientY - offsetY))
        });
        const up = () => {
            document.removeEventListener('mousemove', move);
            document.removeEventListener('mouseup', up);
        };
        document.addEventListener('mousemove', move);
        document.addEventListener('mouseup', up);
        e.preventDefault();
    };

    return (
        <div
            className={styles.findPanel}
            aria-label="Find all uses"
            ref={panelRef}
            style={pos ? {left: pos.left, top: pos.top, right: 'auto', bottom: 'auto'} : null}
        >
            <div
                className={styles.dialogHeader}
                style={{cursor: 'move'}}
                title="Drag to move"
                onMouseDown={startDrag}
            >
                <span className={styles.dialogTitle}>{`Uses of ${describeQuery(query)}`}</span>
                <button
                    className={styles.iconButton}
                    title="Refresh"
                    aria-label="Refresh"
                    onClick={refresh}
                >{'↻'}</button>
                <button
                    className={styles.iconButton}
                    title="Close"
                    aria-label="Close"
                    onClick={() => setState({findUses: null})}
                >{'✕'}</button>
            </div>
            <div className={styles.findSummary}>
                {total === 0 ?
                    'Not used anywhere in the project.' :
                    `${total} use${total === 1 ? '' : 's'} in ${groups.length} ${groups.length === 1 ? 'place' : 'sprites'}. Click one to jump to it.`}
            </div>
            <div className={styles.findList}>
                {groups.map(group => (
                    <div key={group.targetId}>
                        <div className={styles.findGroupTitle}>
                            <span>{group.isStage ? '▣' : '●'}</span>
                            <span>{group.targetName}</span>
                            <span className={styles.paletteItemDetail}>{`(${group.uses.length})`}</span>
                        </div>
                        {group.uses.map(use => (
                            <div
                                key={use.blockId}
                                className={styles.findItem}
                                title={use.scriptText ? `In script: ${use.scriptText}` : use.text}
                                onClick={() => jumpToBlock(group.targetId, use.blockId)}
                            >
                                <span className={styles.role}>{use.role}</span>
                                <span className={styles.findCode}>{use.text}</span>
                                {use.scriptText ? (
                                    <span className={`${styles.findCode} ${styles.findScript}`}>{`in: ${use.scriptText}`}</span>
                                ) : null}
                            </div>
                        ))}
                    </div>
                ))}
            </div>
        </div>
    );
};

FindUsesPanel.propTypes = {
    vm: PropTypes.shape({
        on: PropTypes.func,
        off: PropTypes.func
    }).isRequired
};

export default FindUsesPanel;
