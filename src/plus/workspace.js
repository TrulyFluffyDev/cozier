/**
 * Connects the plus features to the scratch-blocks workspace:
 * keeps references, adds right-click menu items and can jump to blocks.
 */

import {setState, registerActions, getAction} from './store';
import {blockStackToText, workspaceToText, insertTextAsBlocks, checkText} from './blocks-text';
import {queriesForBlock, describeQuery, findUses} from './find-uses';
import {installTextPaste} from './paste-text';

const refs = {
    ScratchBlocks: null,
    workspace: null,
    vm: null,
    getToolboxXML: () => ''
};

let contextMenuInstalled = false;

const copyText = text => {
    if (navigator.clipboard && navigator.clipboard.writeText) {
        return navigator.clipboard.writeText(text).catch(() => fallbackCopy(text)); // eslint-disable-line no-use-before-define
    }
    fallbackCopy(text); // eslint-disable-line no-use-before-define
    return Promise.resolve();
};

const fallbackCopy = text => {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    try {
        document.execCommand('copy');
    } catch (e) {
        // ignore
    }
    textarea.remove();
};

const openFindUses = query => setState({findUses: query, paletteOpen: false});

const installContextMenu = ScratchBlocks => {
    if (contextMenuInstalled) return;
    contextMenuInstalled = true;
    const oldShow = ScratchBlocks.ContextMenu.show;
    ScratchBlocks.ContextMenu.show = function (event, items, rtl) {
        try {
            const workspace = ScratchBlocks.mainWorkspace;
            const gesture = workspace && workspace.currentGesture_;
            const block = gesture && gesture.targetBlock_;
            const inFlyout = !!(gesture && gesture.flyout_);
            const onComment = !!(gesture && gesture.startBubble_);
            const extra = [];

            if (block && !onComment) {
                const queries = queriesForBlock(block, refs.vm);
                for (const query of queries) {
                    extra.push({
                        text: `Find all uses of ${describeQuery(query)}`,
                        enabled: true,
                        callback: () => openFindUses(query)
                    });
                }
                if (!inFlyout) {
                    extra.push({
                        text: block.getPreviousBlock() || block.getParent() ?
                            'Copy as text (this block and below)' :
                            'Copy script as text',
                        enabled: true,
                        callback: () => copyText(blockStackToText(block))
                    });
                }
            } else if (!block && !inFlyout && !onComment) {
                extra.push({
                    text: 'Add blocks from text…',
                    enabled: true,
                    callback: () => setState({textBlocks: {mode: 'import', text: ''}})
                });
                extra.push({
                    text: 'Copy all scripts as text',
                    enabled: workspace.getTopBlocks(false).length > 0,
                    callback: () => copyText(workspaceToText(workspace))
                });
            }

            if (extra.length) {
                extra[0].separator = true;
                items = items.concat(extra);
            }
        } catch (e) {
            // Never break the normal context menu
            console.error('plus context menu', e); // eslint-disable-line no-console
        }
        return oldShow.call(this, event, items, rtl);
    };
};

/**
 * Called by the Blocks container once the workspace exists.
 * @param {object} ScratchBlocks scratch-blocks
 * @param {object} workspace the main workspace
 * @param {object} vm the VM
 * @param {Function} getToolboxXML returns the current toolbox xml
 */
const attachWorkspace = (ScratchBlocks, workspace, vm, getToolboxXML) => {
    refs.ScratchBlocks = ScratchBlocks;
    refs.workspace = workspace;
    refs.vm = vm;
    refs.getToolboxXML = getToolboxXML;
    installContextMenu(ScratchBlocks);
    installTextPaste(refs);
    registerActions({
        cleanUpBlocks: () => workspace.cleanUp(),
        copyAllScriptsAsText: () => copyText(workspaceToText(workspace))
    });
    if (process.env.NODE_ENV !== 'production') {
        // Development-only hook used for automated testing
        window.__plus = {refs, workspaceToText, blockStackToText, insertTextAsBlocks, checkText, findUses, setState};
    }
};

const detachWorkspace = workspace => {
    if (refs.workspace === workspace) refs.workspace = null;
};

const flash = (workspace, block) => {
    block.select();
    let on = true;
    let count = 0;
    const id = block.id;
    const timer = setInterval(() => {
        try {
            workspace.glowStack(id, on);
        } catch (e) {
            // block might be gone
        }
        on = !on;
        if (++count >= 6) {
            clearInterval(timer);
            try {
                workspace.glowStack(id, false);
            } catch (e) {
                // ignore
            }
        }
    }, 220);
};

/**
 * Switch to a sprite and scroll its code to a block.
 * @param {string} targetId sprite id
 * @param {string} blockId block to show
 * @param {string} highlightId optional top block to flash (defaults to blockId)
 */
const jumpToBlock = (targetId, blockId, highlightId) => {
    const {vm} = refs;
    if (!vm) return;
    const go = () => {
        const workspace = refs.workspace;
        if (!workspace) return;
        const block = workspace.getBlockById(blockId);
        if (!block) return;
        workspace.centerOnBlock(blockId);
        const glowTarget = workspace.getBlockById(highlightId || blockId) || block;
        flash(workspace, glowTarget);
    };
    // Make sure the code tab is showing
    const showCode = getAction('showCodeTab');
    if (showCode) showCode();
    if (vm.editingTarget && vm.editingTarget.id === targetId) {
        // Give the Code tab a moment to become visible so scrolling is measured correctly
        setTimeout(go, showCode ? 60 : 0);
    } else {
        vm.setEditingTarget(targetId);
        // The workspace is rebuilt asynchronously after switching sprites.
        setTimeout(go, 120);
    }
};

export {
    refs,
    attachWorkspace,
    detachWorkspace,
    jumpToBlock,
    copyText
};
