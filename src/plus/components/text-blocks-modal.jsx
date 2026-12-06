import React, {useEffect, useMemo, useRef, useState} from 'react';

import {setState, usePlusState} from '../store';
import {checkText, insertTextAsBlocks, workspaceToText} from '../blocks-text';
import {refs, copyText} from '../workspace';
import styles from '../plus.css';

const EXAMPLE = `when flag clicked
go to x: (0) y: (0)
forever
    move (10) steps
    if <touching [edge v]?> then
        turn right (180) degrees
    end
end`;

const TextBlocksModal = () => {
    const {textBlocks} = usePlusState();
    const [mode, setMode] = useState(textBlocks.mode || 'import');
    const [text, setText] = useState(textBlocks.text || '');
    const [result, setResult] = useState(null);
    const [copied, setCopied] = useState(false);
    const textareaRef = useRef(null);

    const exported = useMemo(() => {
        if (mode !== 'export' || !refs.workspace) return '';
        try {
            return workspaceToText(refs.workspace);
        } catch (e) {
            return `// Could not convert: ${e.message}`;
        }
    }, [mode]);

    const check = useMemo(() => {
        if (mode !== 'import' || !text.trim() || !refs.workspace) return null;
        try {
            return checkText(text, refs.workspace, refs.getToolboxXML());
        } catch (e) {
            return {scripts: 0, errors: [{line: 0, message: e.message}]};
        }
    }, [mode, text]);

    useEffect(() => {
        if (textareaRef.current) textareaRef.current.focus();
    }, [mode]);

    const close = () => setState({textBlocks: null});

    const add = () => {
        if (!refs.workspace) return;
        const res = insertTextAsBlocks(text, refs.workspace, refs.getToolboxXML());
        setResult(res);
        if (res.added > 0 && res.errors.length === 0) close();
    };

    const copy = () => {
        copyText(exported).then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
        });
    };

    const onKeyDown = e => {
        e.stopPropagation();
        if (e.key === 'Escape') {
            e.preventDefault();
            close();
        } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && mode === 'import') {
            e.preventDefault();
            add();
        } else if (e.key === 'Tab' && mode === 'import') {
            // Insert indentation instead of leaving the box
            e.preventDefault();
            const el = e.target;
            const start = el.selectionStart;
            const end = el.selectionEnd;
            const next = `${text.slice(0, start)}    ${text.slice(end)}`;
            setText(next);
            requestAnimationFrame(() => {
                el.selectionStart = el.selectionEnd = start + 4;
            });
        }
    };

    const errors = (result && result.errors.length ? result.errors : (check ? check.errors : []));
    const editingName = refs.vm && refs.vm.editingTarget ?
        (refs.vm.editingTarget.isStage ? 'the Stage' : refs.vm.editingTarget.getName()) : 'this sprite';

    return (
        <div
            className={styles.overlay}
            onMouseDown={e => {
                if (e.target === e.currentTarget) close();
            }}
        >
            <div
                className={styles.dialog}
                role="dialog"
                aria-label="Text and blocks"
                onKeyDown={onKeyDown}
            >
                <div className={styles.dialogHeader}>
                    <span className={styles.dialogTitle}>{'Text ↔ Blocks'}</span>
                    <div className={styles.tabs}>
                        <button
                            className={`${styles.tab} ${mode === 'import' ? styles.active : ''}`}
                            onClick={() => setMode('import')}
                        >{'Text → Blocks'}</button>
                        <button
                            className={`${styles.tab} ${mode === 'export' ? styles.active : ''}`}
                            onClick={() => setMode('export')}
                        >{'Blocks → Text'}</button>
                    </div>
                    <button
                        className={styles.iconButton}
                        aria-label="Close"
                        onClick={close}
                    >{'✕'}</button>
                </div>
                <div className={styles.dialogBody}>
                    {mode === 'import' ? (
                        <React.Fragment>
                            <div className={styles.hint}>
                                {'Type or paste scripts and they become real blocks in '}<b>{editingName}</b>{'. '}
                                <code>{'(round)'}</code>{' = number or reporter, '}
                                <code>{'[square]'}</code>{' = text, '}
                                <code>{'[option v]'}</code>{' = dropdown, '}
                                <code>{'<angle>'}</code>{' = condition, '}
                                <code>{'end'}</code>{' closes loops and ifs, '}
                                <code>{'define my block (x)'}</code>{' makes a custom block. Leave a blank line between scripts.'}
                            </div>
                            <textarea
                                ref={textareaRef}
                                className={styles.textarea}
                                value={text}
                                placeholder={EXAMPLE}
                                spellCheck={false}
                                onChange={e => {
                                    setText(e.target.value);
                                    setResult(null);
                                }}
                            />
                            {text.trim() ? (
                                errors.length ? (
                                    <div className={styles.statusError}>
                                        <b>{`${errors.length} problem${errors.length === 1 ? '' : 's'}:`}</b>
                                        <ul className={styles.errorList}>
                                            {errors.slice(0, 20).map((err, i) => (
                                                <li key={i}>{err.line ? `Line ${err.line}: ` : ''}{err.message}</li>
                                            ))}
                                        </ul>
                                    </div>
                                ) : (
                                    <div className={styles.statusOk}>
                                        {check ? `Looks good: ${check.scripts} script${check.scripts === 1 ? '' : 's'} ready to add.` : ''}
                                        {check && check.newVariables && check.newVariables.length ?
                                            ` Will also create: ${check.newVariables.join(', ')}.` : ''}
                                    </div>
                                )
                            ) : (
                                <div className={styles.statusOk}>
                                    <button
                                        className={styles.button}
                                        onClick={() => setText(EXAMPLE)}
                                    >{'Insert an example'}</button>
                                </div>
                            )}
                        </React.Fragment>
                    ) : (
                        <React.Fragment>
                            <div className={styles.hint}>
                                {'All scripts in '}<b>{editingName}</b>{' as text. Right-click any script and choose '}
                                <b>{'Copy script as text'}</b>{' to copy just one.'}
                            </div>
                            <textarea
                                ref={textareaRef}
                                className={styles.textarea}
                                value={exported || '// This sprite has no scripts yet.'}
                                readOnly
                                spellCheck={false}
                            />
                        </React.Fragment>
                    )}
                </div>
                <div className={styles.dialogFooter}>
                    <span className={styles.hint}>
                        {mode === 'import' ? 'Ctrl+Enter to add · Tab indents' : ''}
                    </span>
                    <span className={styles.spacer} />
                    <button
                        className={styles.button}
                        onClick={close}
                    >{'Close'}</button>
                    {mode === 'import' ? (
                        <button
                            className={`${styles.button} ${styles.primary}`}
                            disabled={!text.trim()}
                            onClick={add}
                        >{'Add to code'}</button>
                    ) : (
                        <button
                            className={`${styles.button} ${styles.primary}`}
                            disabled={!exported}
                            onClick={copy}
                        >{copied ? 'Copied!' : 'Copy text'}</button>
                    )}
                </div>
            </div>
        </div>
    );
};

export default TextBlocksModal;
