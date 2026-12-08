/**
 * Paste text as blocks: Ctrl+V on the code area turns script text from the clipboard
 * (e.g. "when flag clicked / move (10) steps") into real blocks.
 *
 * Blockly also pastes its own block clipboard on Ctrl+V, so the keydown holds that back until
 * the browser's paste event says what is on the system clipboard:
 * - text that parses as scripts (and wasn't just copied from these blocks) → new blocks;
 * - anything else → Blockly's normal block paste.
 * Copying blocks (Ctrl+C / Ctrl+X) also puts them on the clipboard as text, to share anywhere.
 */
import {blockStackToText, checkText, insertTextAsBlocks} from './blocks-text';

let installed = false;
let lastCopiedText = '';
let pending = null;

const isEditable = el => !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable);

const writeClipboard = text => {
    if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).catch(() => {});
    }
};

/**
 * @param {object} refs workspace refs ({ScratchBlocks, workspace, getToolboxXML})
 */
const installTextPaste = refs => {
    if (installed) return;
    installed = true;

    const codeAreaActive = () => {
        const ws = refs.workspace;
        if (!ws || !refs.ScratchBlocks) return false;
        const svg = ws.getParentSvg && ws.getParentSvg();
        return !!svg && svg.getBoundingClientRect().width > 0;
    };

    const finish = text => {
        const p = pending;
        pending = null;
        if (!p) return;
        clearTimeout(p.timer);
        const SB = refs.ScratchBlocks;
        SB.clipboardXml_ = p.xml;
        SB.clipboardSource_ = p.source;
        const clean = String(text || '').trim();
        if (clean && clean !== lastCopiedText.trim() && refs.workspace) {
            const toolbox = refs.getToolboxXML();
            const check = checkText(clean, refs.workspace, toolbox);
            if (check.scripts > 0 && !check.errors.length) {
                insertTextAsBlocks(clean, refs.workspace, toolbox);
                return;
            }
        }
        // Not script text: do Blockly's own block paste
        if (p.xml && p.source) {
            const ws = p.source.isFlyout ? p.source.targetWorkspace : p.source;
            SB.Events.setGroup(true);
            ws.paste(p.xml);
            SB.Events.setGroup(false);
        }
    };

    window.addEventListener('keydown', e => {
        if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
        const key = String(e.key).toLowerCase();
        if ((key !== 'c' && key !== 'x' && key !== 'v') || isEditable(e.target) || !codeAreaActive()) return;
        const SB = refs.ScratchBlocks;
        if (key === 'v') {
            if (pending) return;
            pending = {xml: SB.clipboardXml_, source: SB.clipboardSource_};
            SB.clipboardXml_ = null; // Blockly's handler runs next; we paste once we know the clipboard
            pending.timer = setTimeout(() => finish(''), 200);
            return;
        }
        const selected = SB.selected;
        if (selected && !selected.isShadow() && !selected.isComment) {
            try {
                lastCopiedText = blockStackToText(selected);
                if (lastCopiedText) writeClipboard(lastCopiedText);
            } catch (err) {
                lastCopiedText = '';
            }
        }
    }, true);

    window.addEventListener('paste', e => {
        if (!pending) return;
        e.preventDefault();
        finish(e.clipboardData ? e.clipboardData.getData('text/plain') : '');
    }, true);
};

export {installTextPaste};
