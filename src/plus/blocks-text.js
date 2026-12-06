/**
 * Text <-> Blocks.
 *
 * Converts scripts to a readable text format (close to the "scratchblocks" syntax used on the
 * Scratch forums) and parses that text back into real blocks.
 *
 *   when flag clicked
 *   forever
 *     move (10) steps
 *     if <touching [edge v]?> then
 *       turn right (15) degrees
 *     end
 *   end
 *
 * Syntax: (round) = number/text/reporter, [square] = text, [square v] = dropdown,
 * <angle> = boolean, "end" closes C-blocks, "else" splits if/else, "define ..." makes a custom block,
 * "(name :: list)" forces a list, "(name :: variables)" forces a variable, "//" starts a comment line.
 *
 * Block shapes and labels are read from scratch-blocks itself, so every block (including
 * extensions) is supported without a hand-written table.
 */

import LazyScratchBlocks from '../lib/tw-lazy-scratch-blocks';

const getSB = () => LazyScratchBlocks.get();

const INPUT_VALUE = 1;
const NEXT_STATEMENT = 3;

const NUMERIC = /^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$|^[-+]?(Infinity|0x[0-9a-f]+|0b[01]+|0o[0-7]+)$/i;

const NUMBER_SHADOWS = new Set([
    'math_number', 'math_whole_number', 'math_positive_number', 'math_integer', 'math_angle'
]);

const SPECIAL_TYPES = new Set([
    'procedures_definition', 'procedures_prototype', 'procedures_call', 'procedures_declaration',
    'argument_reporter_string_number', 'argument_reporter_boolean', 'argument_editor_string_number',
    'argument_editor_boolean', 'data_variable', 'data_listcontents'
]);

const WORD_ALIASES = {
    'cw': 'right',
    '↻': 'right',
    'clockwise': 'right',
    'ccw': 'left',
    '↺': 'left',
    'anticlockwise': 'left',
    'counterclockwise': 'left'
};

const normWord = w => {
    const lower = String(w).toLowerCase();
    return WORD_ALIASES[lower] || lower;
};

const imageWord = src => {
    src = String(src || '');
    if (/green-flag|flag/.test(src)) return 'flag';
    if (/rotate-right/.test(src)) return 'right';
    if (/rotate-left/.test(src)) return 'left';
    return null;
};

const escapeXml = s => String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const escapeSquare = s => String(s).replace(/\\/g, '\\\\')
    .replace(/\]/g, '\\]');

const escapeRound = s => String(s).replace(/\\/g, '\\\\')
    .replace(/\)/g, '\\)');

// ---------------------------------------------------------------------------
// Describing blocks
// ---------------------------------------------------------------------------

const fieldKind = (SB, field) => {
    if (field instanceof SB.FieldImage) return 'image';
    if (field instanceof SB.FieldVariable) return 'variable';
    if (field instanceof SB.FieldDropdown) return 'dropdown';
    if (field instanceof SB.FieldLabel) return 'label';
    if (field instanceof SB.FieldVariableGetter) return 'getter';
    if (SB.FieldVerticalSeparator && field instanceof SB.FieldVerticalSeparator) return 'skip';
    return 'text';
};

const isBooleanCheck = connection => {
    const check = connection && connection.check_;
    return !!(check && check.indexOf('Boolean') !== -1);
};

/**
 * Turn a scratch-blocks block into a flat list of parts.
 * @param {object} block a Blockly block (rendered or headless)
 * @returns {object} description
 */
const describeBlock = block => {
    const SB = getSB();
    const parts = [];
    for (const input of block.inputList) {
        for (const field of input.fieldRow) {
            const kind = fieldKind(SB, field);
            if (kind === 'image') {
                const word = imageWord(field.src_);
                if (word) parts.push({t: 'word', w: word});
            } else if (kind === 'label') {
                const text = field.getText();
                for (const w of text.split(/\s+/)) {
                    if (w) parts.push({t: 'word', w: normWord(w), d: w});
                }
            } else if (kind === 'variable') {
                parts.push({t: 'field', kind, name: field.name, varType: field.defaultType_ || ''});
            } else if (kind === 'dropdown' || kind === 'text') {
                parts.push({t: 'field', kind, name: field.name, field});
            }
        }
        if (input.type === INPUT_VALUE) {
            parts.push({t: 'input', name: input.name, bool: isBooleanCheck(input.connection)});
        } else if (input.type === NEXT_STATEMENT) {
            parts.push({t: 'stmt', name: input.name});
        }
    }

    const segments = [[]];
    const stmtNames = [];
    for (const part of parts) {
        if (part.t === 'stmt') {
            stmtNames.push(part.name);
            segments.push([]);
        } else {
            segments[segments.length - 1].push(part);
        }
    }

    let shape;
    if (block.outputConnection) {
        shape = isBooleanCheck(block.outputConnection) ? 'boolean' : 'reporter';
    } else if (!block.previousConnection) {
        shape = 'hat';
    } else if (block.nextConnection) {
        shape = 'stack';
    } else {
        shape = 'cap';
    }

    return {
        type: block.type,
        shape,
        segments,
        stmtNames,
        wordCount: parts.filter(p => p.t === 'word').length
    };
};

// ---------------------------------------------------------------------------
// Template catalog
// ---------------------------------------------------------------------------

let catalog = null;
let catalogKey = null;
let catalogWorkspace = null;
const menuCache = new Map();

const parseToolbox = toolboxXML => {
    const defaults = new Map();
    if (!toolboxXML) return defaults;
    try {
        const dom = new DOMParser().parseFromString(toolboxXML, 'text/xml');
        for (const el of dom.querySelectorAll('category > block')) {
            const type = el.getAttribute('type');
            if (type && !defaults.has(type)) defaults.set(type, el);
        }
    } catch (e) {
        // ignore
    }
    return defaults;
};

const getDefaultShadows = el => {
    const result = {};
    if (!el) return result;
    for (const value of el.children) {
        if (value.tagName !== 'value') continue;
        const shadow = Array.from(value.children).find(c => c.tagName === 'shadow');
        if (shadow) result[value.getAttribute('name')] = shadow;
    }
    return result;
};

/**
 * Build (or reuse) the catalog of every block type scratch-blocks knows about.
 * @param {string} toolboxXML current toolbox (used for default inputs and to prefer usable blocks)
 * @returns {Map<string, object>} opcode -> description
 */
const getCatalog = toolboxXML => {
    const SB = getSB();
    const key = `${Object.keys(SB.Blocks).length}|${toolboxXML ? toolboxXML.length : 0}|${SB.ScratchMsgs.currentLocale_}`;
    if (catalog && catalogKey === key) return catalog;

    if (catalogWorkspace) catalogWorkspace.dispose();
    catalogWorkspace = new SB.Workspace();
    menuCache.clear();
    const defaults = parseToolbox(toolboxXML);
    const result = new Map();

    for (const type of Object.keys(SB.Blocks)) {
        if (SPECIAL_TYPES.has(type)) continue;
        try {
            const xmlEl = defaults.get(type);
            const dom = xmlEl ?
                xmlEl.cloneNode(true) :
                SB.Xml.textToDom(`<xml><block type="${escapeXml(type)}"></block></xml>`).firstChild;
            dom.removeAttribute('id');
            const block = SB.Xml.domToBlock(dom, catalogWorkspace);
            const desc = describeBlock(block);
            if (desc.wordCount === 0) continue;
            desc.inToolbox = defaults.has(type);
            desc.defaultShadows = getDefaultShadows(xmlEl);
            result.set(type, desc);
        } catch (e) {
            // Some blocks can't be created headless; they are simply not available as text.
        }
    }

    catalog = result;
    catalogKey = key;
    return catalog;
};

/**
 * Options of a menu shadow block type such as "motion_goto_menu".
 * @param {string} type shadow block type
 * @returns {Array|null} [[text, value], ...] or null when the shadow is not a dropdown
 */
const getShadowInfo = type => {
    if (menuCache.has(type)) return menuCache.get(type);
    const SB = getSB();
    const info = {fieldName: null, options: null, varType: null};
    try {
        const dom = SB.Xml.textToDom(`<xml><shadow type="${escapeXml(type)}"></shadow></xml>`).firstChild;
        const block = SB.Xml.domToBlock(dom, catalogWorkspace);
        for (const input of block.inputList) {
            for (const field of input.fieldRow) {
                if (!field.name) continue;
                if (!info.fieldName) info.fieldName = field.name;
                if (field instanceof SB.FieldVariable) {
                    info.fieldName = field.name;
                    info.varType = field.defaultType_ || '';
                } else if (field instanceof SB.FieldDropdown || field instanceof SB.FieldTextDropdown) {
                    info.fieldName = field.name;
                    info.options = (field.getOptions ? field.getOptions() : field.menuGenerator_) || null;
                }
            }
        }
        block.dispose();
    } catch (e) {
        // ignore
    }
    // Dynamic menus (costumes, sprites...) change, so don't cache them for long.
    menuCache.set(type, info);
    setTimeout(() => menuCache.delete(type), 2000);
    return info;
};

/**
 * Options of a menu shadow block type such as "motion_goto_menu".
 * @param {string} type shadow block type
 * @returns {Array|null} [[text, value], ...] or null when the shadow is not a dropdown
 */
const getMenuOptions = type => getShadowInfo(type).options;

const mapOptionText = (options, text) => {
    if (!Array.isArray(options)) return text;
    const lower = String(text).toLowerCase();
    for (const option of options) {
        if (!Array.isArray(option)) continue;
        const [optText, optValue] = option;
        if (typeof optText === 'string' && optText.toLowerCase() === lower) return optValue;
    }
    for (const option of options) {
        if (Array.isArray(option) && String(option[1]).toLowerCase() === lower) return option[1];
    }
    return text;
};

const optionTextForValue = (options, value) => {
    if (!Array.isArray(options)) return value;
    for (const option of options) {
        if (Array.isArray(option) && option[1] === value && typeof option[0] === 'string') return option[0];
    }
    return value;
};

// ---------------------------------------------------------------------------
// Blocks -> text (rendered workspace blocks)
// ---------------------------------------------------------------------------

const shadowToText = block => {
    const SB = getSB();
    const type = block.type;
    if (type === 'argument_reporter_string_number') return `(${block.getFieldValue('VALUE')})`;
    if (type === 'argument_reporter_boolean') return `<${block.getFieldValue('VALUE')}>`;
    let field = null;
    for (const input of block.inputList) {
        for (const f of input.fieldRow) {
            if (!(f instanceof SB.FieldLabel)) field = field || f;
        }
    }
    if (!field) return '[]';
    if (NUMBER_SHADOWS.has(type)) return `(${escapeRound(field.getText())})`;
    if (field instanceof SB.FieldDropdown) return `[${escapeSquare(field.getText())} v]`;
    return `[${escapeSquare(field.getText())}]`;
};

const lineOfBlock = (block, untilStatement) => {
    const SB = getSB();
    const out = [];
    for (const input of block.inputList) {
        for (const field of input.fieldRow) {
            const kind = fieldKind(SB, field);
            if (kind === 'image') {
                const word = imageWord(field.src_);
                if (word) out.push(word);
            } else if (kind === 'label') {
                if (field.getText()) out.push(field.getText());
            } else if (kind === 'variable' || kind === 'dropdown') {
                out.push(`[${escapeSquare(field.getText())} v]`);
            } else if (kind === 'getter') {
                out.push(field.getText());
            } else if (kind === 'text') {
                out.push(`[${escapeSquare(field.getText())}]`);
            }
        }
        if (input.type === INPUT_VALUE) {
            // eslint-disable-next-line no-use-before-define
            out.push(valueToText(input.connection && input.connection.targetBlock(), isBooleanCheck(input.connection)));
        } else if (input.type === NEXT_STATEMENT && untilStatement) {
            break;
        }
    }
    return out.join(' ');
};

const reporterToText = block => {
    if (block.type === 'data_variable') return `(${block.getField('VARIABLE').getText()})`;
    if (block.type === 'data_listcontents') return `(${block.getField('LIST').getText()} :: list)`;
    if (block.type === 'argument_reporter_string_number') return `(${block.getFieldValue('VALUE')})`;
    if (block.type === 'argument_reporter_boolean') return `<${block.getFieldValue('VALUE')}>`;
    const body = lineOfBlock(block, true);
    return isBooleanCheck(block.outputConnection) ? `<${body}>` : `(${body})`;
};

const valueToText = (block, isBool) => {
    if (!block) return isBool ? '<>' : '()';
    if (block.isShadow()) return shadowToText(block);
    return reporterToText(block);
};

const blockToLines = (block, indent, out) => {
    const pad = '    '.repeat(indent);
    if (block.type === 'procedures_definition') {
        const proto = block.getInput('custom_block').connection.targetBlock();
        out.push(`${pad}define ${proto ? lineOfBlock(proto, false) : ''}`);
        return;
    }
    if (block.outputConnection) {
        out.push(pad + reporterToText(block));
        return;
    }
    const SB = getSB();
    let segment = [];
    let hasStatements = false;
    for (const input of block.inputList) {
        for (const field of input.fieldRow) {
            const kind = fieldKind(SB, field);
            if (kind === 'image') {
                const word = imageWord(field.src_);
                if (word) segment.push(word);
            } else if (kind === 'label') {
                if (field.getText()) segment.push(field.getText());
            } else if (kind === 'variable' || kind === 'dropdown') {
                segment.push(`[${escapeSquare(field.getText())} v]`);
            } else if (kind === 'text') {
                segment.push(`[${escapeSquare(field.getText())}]`);
            }
        }
        if (input.type === INPUT_VALUE) {
            segment.push(valueToText(input.connection && input.connection.targetBlock(), isBooleanCheck(input.connection)));
        } else if (input.type === NEXT_STATEMENT) {
            out.push(pad + segment.join(' '));
            segment = [];
            hasStatements = true;
            // eslint-disable-next-line no-use-before-define
            stackToLines(input.connection.targetBlock(), indent + 1, out);
        }
    }
    if (segment.length) out.push(pad + segment.join(' '));
    if (hasStatements) out.push(`${pad}end`);
};

const stackToLines = (block, indent, out) => {
    for (let b = block; b; b = b.getNextBlock()) {
        blockToLines(b, indent, out);
    }
};

/**
 * @param {object} block a rendered block; the block and everything below it are converted
 * @returns {string} text
 */
const blockStackToText = block => {
    const out = [];
    stackToLines(block, 0, out);
    return out.join('\n');
};

/**
 * @param {object} workspace a WorkspaceSvg
 * @returns {string} all scripts in the workspace as text, separated by blank lines
 */
const workspaceToText = workspace => workspace.getTopBlocks(true)
    .filter(b => !b.isShadow())
    .map(blockStackToText)
    .join('\n\n');

// ---------------------------------------------------------------------------
// VM blocks -> one line of text (for search results of any sprite)
// ---------------------------------------------------------------------------

const vmShadowText = (blocks, block) => {
    if (!block) return '()';
    const fieldNames = Object.keys(block.fields || {});
    const value = fieldNames.length ? block.fields[fieldNames[0]].value : '';
    if (block.opcode === 'argument_reporter_string_number') return `(${value})`;
    if (block.opcode === 'argument_reporter_boolean') return `<${value}>`;
    if (NUMBER_SHADOWS.has(block.opcode)) return `(${value})`;
    if (block.opcode === 'text' || block.opcode === 'colour_picker') return `[${value}]`;
    const options = getMenuOptions(block.opcode);
    return `[${optionTextForValue(options, value)} v]`;
};

/**
 * Render one VM block (without its substacks) as a single line of text.
 * @param {object} blocks the target's block map (target.blocks._blocks)
 * @param {string} id block id
 * @param {string} toolboxXML current toolbox xml
 * @returns {string} text
 */
const vmBlockToText = (blocks, id, toolboxXML) => {
    const block = blocks[id];
    if (!block) return '';
    const cat = getCatalog(toolboxXML);

    const inputText = (input, isBool) => {
        if (!input) return isBool ? '<>' : '()';
        if (input.block && input.block !== input.shadow) {
            // eslint-disable-next-line no-use-before-define
            return reporter(input.block);
        }
        if (!input.shadow) return isBool ? '<>' : '()';
        return vmShadowText(blocks, blocks[input.shadow]);
    };

    const line = b => {
        if (b.opcode === 'procedures_definition') {
            const proto = b.inputs.custom_block && blocks[b.inputs.custom_block.block];
            return `define ${proto ? line(proto) : ''}`;
        }
        if (b.opcode === 'procedures_prototype' || b.opcode === 'procedures_call') {
            const mutation = b.mutation || {};
            const ids = JSON.parse(mutation.argumentids || '[]');
            let argIndex = 0;
            return String(mutation.proccode || '').split(/(%[snb])/)
                .map(piece => {
                    if (/^%[snb]$/.test(piece)) {
                        const argId = ids[argIndex++];
                        return inputText(b.inputs[argId], piece === '%b');
                    }
                    return piece.trim();
                })
                .filter(Boolean)
                .join(' ');
        }
        if (b.opcode === 'data_variable') return b.fields.VARIABLE.value;
        if (b.opcode === 'data_listcontents') return `${b.fields.LIST.value} :: list`;
        const desc = cat.get(b.opcode);
        if (!desc) return b.opcode;
        const out = [];
        for (const part of desc.segments[0]) {
            if (part.t === 'word') {
                out.push(part.d || part.w);
            } else if (part.t === 'field') {
                const field = b.fields[part.name];
                const value = field ? field.value : '';
                if (part.kind === 'text') {
                    out.push(`[${value}]`);
                } else {
                    let display = value;
                    if (part.kind === 'dropdown' && part.field) {
                        try {
                            display = optionTextForValue(part.field.getOptions(), value);
                        } catch (e) {
                            // ignore
                        }
                    }
                    out.push(`[${display} v]`);
                }
            } else if (part.t === 'input') {
                out.push(inputText(b.inputs[part.name], part.bool));
            }
        }
        return out.join(' ');
    };

    const reporter = reporterId => {
        const b = blocks[reporterId];
        if (!b) return '()';
        const desc = cat.get(b.opcode);
        const text = line(b);
        if (b.opcode === 'argument_reporter_boolean') return `<${b.fields.VALUE.value}>`;
        if (b.opcode === 'argument_reporter_string_number') return `(${b.fields.VALUE.value})`;
        return desc && desc.shape === 'boolean' ? `<${text}>` : `(${text})`;
    };

    const desc = cat.get(block.opcode);
    const isReporter = (desc && (desc.shape === 'reporter' || desc.shape === 'boolean')) ||
        /^(data_variable|data_listcontents|argument_reporter_)/.test(block.opcode);
    if (isReporter) return reporter(id);
    return line(block);
};

// ---------------------------------------------------------------------------
// Text -> tokens
// ---------------------------------------------------------------------------

const isSpace = c => c === undefined || /\s/.test(c);

/**
 * Read a bracketed group starting at index i (which is an opening bracket).
 * @returns {{inner: string, end: number}} content and the index just after the closing bracket
 */
const readGroup = (str, i) => {
    const open = str[i];
    const stack = [open === '(' ? ')' : (open === '[' ? ']' : '>')];
    let j = i + 1;
    while (j < str.length && stack.length) {
        const c = str[j];
        if (c === '\\') {
            j += 2;
            continue;
        }
        const top = stack[stack.length - 1];
        if (top === ']') {
            if (c === ']') stack.pop();
            j++;
            continue;
        }
        if (c === '(') {
            stack.push(')');
        } else if (c === '[') {
            stack.push(']');
        } else if (c === ')') {
            if (top === ')') stack.pop();
        } else if (c === '<') {
            if (str[j + 1] === '>') {
                j++;
            } else if (!(isSpace(str[j - 1]) && isSpace(str[j + 1]))) {
                stack.push('>');
            }
        } else if (c === '>') {
            if (top === '>' && !(isSpace(str[j - 1]) && isSpace(str[j + 1]))) stack.pop();
        }
        j++;
    }
    return {inner: str.slice(i + 1, j - 1), end: j};
};

const unescape = s => s.replace(/\\(.)/g, '$1');

/**
 * @param {string} str one line (or the inside of a bracket)
 * @returns {{tokens: Array, hint: string}} tokens and an optional ":: hint"
 */
const tokenize = str => {
    const tokens = [];
    let i = 0;
    while (i < str.length) {
        const c = str[i];
        if (/\s/.test(c)) {
            i++;
            continue;
        }
        if (c === '(') {
            const {inner, end} = readGroup(str, i);
            tokens.push({t: 'round', inner: inner.trim()});
            i = end;
        } else if (c === '[') {
            const {inner, end} = readGroup(str, i);
            // Text inputs keep their spaces exactly ("[Hello ]"); dropdowns end in " v"
            let text = inner;
            let dropdown = false;
            const trimmed = inner.trim();
            if (/\sv$/.test(trimmed) || trimmed === 'v') {
                dropdown = true;
                text = trimmed === 'v' ? '' : trimmed.slice(0, -2).trim();
            }
            tokens.push({t: 'square', inner: unescape(text), dropdown});
            i = end;
        } else if (c === '<' && str[i + 1] === '>') {
            tokens.push({t: 'angle', inner: ''});
            i += 2;
        } else if (c === '<' && !(isSpace(str[i - 1]) && isSpace(str[i + 1]))) {
            const {inner, end} = readGroup(str, i);
            tokens.push({t: 'angle', inner: inner.trim()});
            i = end;
        } else {
            let j = i;
            while (j < str.length && !/\s/.test(str[j]) && str[j] !== '(' && str[j] !== '[' &&
                !(j > i && str[j] === '<')) {
                j++;
            }
            if (j === i) j++;
            tokens.push({t: 'word', w: str.slice(i, j)});
            i = j;
        }
    }
    let hint = '';
    const hintIndex = tokens.findIndex(tok => tok.t === 'word' && tok.w === '::');
    if (hintIndex !== -1) {
        hint = tokens.slice(hintIndex + 1).map(tok => tok.w || '')
            .join(' ')
            .trim()
            .toLowerCase();
        tokens.length = hintIndex;
    }
    // "when green flag clicked" -> "when flag clicked"
    for (let k = 0; k < tokens.length - 1; k++) {
        if (tokens[k].t === 'word' && tokens[k].w.toLowerCase() === 'green' &&
            tokens[k + 1].t === 'word' && tokens[k + 1].w.toLowerCase() === 'flag') {
            tokens.splice(k, 1);
        }
    }
    return {tokens, hint};
};

// ---------------------------------------------------------------------------
// Text -> blocks
// ---------------------------------------------------------------------------

const matchParts = (parts, tokens) => {
    if (parts.length !== tokens.length) return null;
    let score = 0;
    for (let i = 0; i < parts.length; i++) {
        const part = parts[i];
        const token = tokens[i];
        if (part.t === 'word') {
            if (token.t !== 'word' || normWord(token.w) !== part.w) return null;
            score += 3;
        } else if (part.t === 'field') {
            if (token.t === 'square') {
                score += (token.dropdown === (part.kind !== 'text')) ? 2 : 1;
            } else if (token.t === 'round' && part.kind === 'text') {
                score += 1;
            } else {
                return null;
            }
        } else if (part.t === 'input') {
            if (part.bool) {
                if (token.t !== 'angle') return null;
                score += 2;
            } else if (token.t === 'word') {
                return null;
            } else {
                score += token.t === 'angle' ? 0 : 1;
            }
        }
    }
    return score;
};

const genId = () => getSB().utils.genUid();

const serializeXml = el => new XMLSerializer().serializeToString(el)
    .replace(/ xmlns="[^"]*"/g, '');

const nodeToXml = node => {
    if (node.raw) return node.raw;
    const tag = node.shadow ? 'shadow' : 'block';
    let xml = `<${tag} type="${escapeXml(node.type)}" id="${genId()}">`;
    if (node.mutation) xml += node.mutation;
    for (const field of node.fields || []) {
        const idAttr = field.id ? ` id="${escapeXml(field.id)}"` : '';
        const typeAttr = typeof field.variabletype === 'string' ?
            ` variabletype="${escapeXml(field.variabletype)}"` : '';
        xml += `<field name="${escapeXml(field.name)}"${idAttr}${typeAttr}>${escapeXml(field.value)}</field>`;
    }
    for (const value of node.values || []) {
        xml += `<value name="${escapeXml(value.name)}">${value.shadowXml || ''}` +
            `${value.block ? nodeToXml(value.block) : ''}</value>`;
    }
    for (const statement of node.statements || []) {
        if (statement.block) {
            xml += `<statement name="${escapeXml(statement.name)}">${nodeToXml(statement.block)}</statement>`;
        }
    }
    if (node.next) xml += `<next>${nodeToXml(node.next)}</next>`;
    xml += `</${tag}>`;
    return xml;
};

class Parser {
    constructor ({workspace, toolboxXML}) {
        this.SB = getSB();
        this.workspace = workspace;
        this.catalog = getCatalog(toolboxXML);
        this.errors = [];
        this.args = null; // arguments of the custom block being defined
        this.createdVariables = [];

        this.statementTemplates = [];
        this.reporterTemplates = [];
        for (const desc of this.catalog.values()) {
            if (desc.shape === 'reporter' || desc.shape === 'boolean') {
                this.reporterTemplates.push(desc);
            } else {
                this.statementTemplates.push(desc);
            }
        }
        this.procedures = [];
        for (const mutation of this.SB.Procedures.allProcedureMutations(workspace)) {
            this.addProcedure(
                mutation.getAttribute('proccode'),
                JSON.parse(mutation.getAttribute('argumentids') || '[]'),
                mutation.getAttribute('warp') === 'true'
            );
        }
    }

    addProcedure (proccode, argumentIds, warp) {
        if (this.procedures.some(p => p.proccode === proccode)) return;
        const parts = [];
        let argIndex = 0;
        for (const piece of proccode.split(/(%[snb])/)) {
            if (/^%[snb]$/.test(piece)) {
                parts.push({t: 'input', name: argumentIds[argIndex++], bool: piece === '%b'});
            } else {
                for (const w of piece.split(/\s+/)) {
                    if (w) parts.push({t: 'word', w: normWord(w)});
                }
            }
        }
        this.procedures.push({proccode, argumentIds, warp, parts});
    }

    error (lineNumber, message) {
        this.errors.push({line: lineNumber, message});
    }

    // ---- variables ----

    findVariable (name, type) {
        const variable = this.workspace.getVariable(name, type);
        if (variable) return variable;
        const lower = name.toLowerCase();
        return this.workspace.getVariablesOfType(type).find(v => v.name.toLowerCase() === lower) || null;
    }

    resolveVariable (name, type) {
        let variable = this.findVariable(name, type);
        if (!variable) {
            variable = this.workspace.createVariable(name, type, null, false, false);
            this.createdVariables.push(variable);
        }
        return variable;
    }

    // ---- inputs ----

    shadowWithValue (shadowEl, text) {
        if (!shadowEl) {
            return `<shadow type="text"><field name="TEXT">${escapeXml(text)}</field></shadow>`;
        }
        const clone = shadowEl.cloneNode(true);
        let field = clone.querySelector('field');
        if (!field) {
            // Toolbox menus like "touching (mouse-pointer)" don't list their default value
            const {fieldName, varType} = getShadowInfo(clone.getAttribute('type'));
            if (fieldName) {
                field = clone.ownerDocument.createElement('field');
                field.setAttribute('name', fieldName);
                if (varType !== null) field.setAttribute('variabletype', varType);
                clone.appendChild(field);
            }
        }
        if (field) {
            const type = clone.getAttribute('type');
            let variableType = field.getAttribute('variabletype');
            if (variableType === null && getShadowInfo(type).varType !== null) {
                variableType = getShadowInfo(type).varType;
            }
            if (variableType !== null) {
                const variable = this.resolveVariable(text, variableType);
                field.setAttribute('variabletype', variableType);
                field.setAttribute('id', variable.getId());
                field.textContent = variable.name;
            } else if (NUMBER_SHADOWS.has(type) || type === 'text' || type === 'colour_picker') {
                field.textContent = text;
            } else {
                const options = getMenuOptions(type);
                field.textContent = options ? mapOptionText(options, text) : text;
            }
        }
        clone.removeAttribute('id');
        return serializeXml(clone);
    }

    buildInput (desc, part, token, lineNumber) {
        const shadowEl = desc && desc.defaultShadows ? desc.defaultShadows[part.name] : null;
        const defaultShadowXml = shadowEl ? (() => {
            const clone = shadowEl.cloneNode(true);
            clone.removeAttribute('id');
            return serializeXml(clone);
        })() : '';
        if (token.t === 'square') {
            return {name: part.name, shadowXml: this.shadowWithValue(shadowEl, token.inner)};
        }
        if (token.t === 'angle') {
            if (!token.inner) return {name: part.name, shadowXml: defaultShadowXml};
            const block = this.parseReporter(token.inner, true, lineNumber);
            return {name: part.name, shadowXml: defaultShadowXml, block};
        }
        // round
        if (token.inner === '') {
            return {name: part.name, shadowXml: part.bool ? '' : this.shadowWithValue(shadowEl, '')};
        }
        // "(random position v)" is a round dropdown menu
        if (/\sv$/.test(token.inner)) {
            return {
                name: part.name,
                shadowXml: this.shadowWithValue(shadowEl, unescape(token.inner.slice(0, -2).trim()))
            };
        }
        const block = this.parseReporter(token.inner, false, lineNumber, true);
        if (block) return {name: part.name, shadowXml: defaultShadowXml || this.shadowWithValue(null, ''), block};
        const literal = unescape(token.inner);
        if (!NUMERIC.test(literal.trim())) {
            // Like scratchblocks: a non-number in round brackets is a variable
            const variable = this.resolveVariable(literal.trim(), '');
            return {
                name: part.name,
                shadowXml: defaultShadowXml || this.shadowWithValue(null, ''),
                block: {
                    type: 'data_variable',
                    fields: [{name: 'VARIABLE', value: variable.name, id: variable.getId(), variabletype: ''}]
                }
            };
        }
        return {name: part.name, shadowXml: this.shadowWithValue(shadowEl, literal)};
    }

    buildFromParts (type, desc, parts, tokens, lineNumber) {
        const node = {type, fields: [], values: [], statements: []};
        for (let i = 0; i < parts.length; i++) {
            const part = parts[i];
            const token = tokens[i];
            if (part.t === 'field') {
                const text = token.t === 'square' ? token.inner : unescape(token.inner);
                if (part.kind === 'variable') {
                    const variable = this.resolveVariable(text, part.varType);
                    node.fields.push({
                        name: part.name,
                        value: variable.name,
                        id: variable.getId(),
                        variabletype: part.varType
                    });
                } else if (part.kind === 'dropdown') {
                    let value = text;
                    try {
                        value = mapOptionText(part.field.getOptions(), text);
                    } catch (e) {
                        // keep raw text
                    }
                    node.fields.push({name: part.name, value});
                } else {
                    node.fields.push({name: part.name, value: text});
                }
            } else if (part.t === 'input') {
                const value = this.buildInput(desc, part, token, lineNumber);
                if (value.shadowXml || value.block) node.values.push(value);
            }
        }
        return node;
    }

    // ---- reporters ----

    parseReporter (text, isBool, lineNumber, allowLiteral) {
        const {tokens, hint} = tokenize(text);
        const whole = unescape(text.replace(/\s*::.*$/, '')).trim();

        if (hint === 'list') {
            const list = this.resolveVariable(whole, 'list');
            return {type: 'data_listcontents', fields: [{name: 'LIST', value: list.name, id: list.getId(), variabletype: 'list'}]};
        }
        if (hint === 'variables' || hint === 'variable') {
            const variable = this.resolveVariable(whole, '');
            return {type: 'data_variable', fields: [{name: 'VARIABLE', value: variable.name, id: variable.getId(), variabletype: ''}]};
        }

        let best = null;
        for (const desc of this.reporterTemplates) {
            if ((desc.shape === 'boolean') !== isBool && isBool) continue;
            const score = matchParts(desc.segments[0], tokens);
            if (score === null) continue;
            const total = score + (desc.inToolbox ? 5 : 0) + ((desc.shape === 'boolean') === isBool ? 2 : 0);
            if (!best || total > best.total) best = {desc, total};
        }
        if (best) return this.buildFromParts(best.desc.type, best.desc, best.desc.segments[0], tokens, lineNumber);

        if (this.args && this.args.has(whole)) {
            const argBool = this.args.get(whole);
            return {
                type: argBool ? 'argument_reporter_boolean' : 'argument_reporter_string_number',
                fields: [{name: 'VALUE', value: whole}]
            };
        }
        if (!isBool) {
            const variable = this.findVariable(whole, '');
            if (variable) {
                return {type: 'data_variable', fields: [{name: 'VARIABLE', value: variable.name, id: variable.getId(), variabletype: ''}]};
            }
            const list = this.findVariable(whole, 'list');
            if (list) {
                return {type: 'data_listcontents', fields: [{name: 'LIST', value: list.name, id: list.getId(), variabletype: 'list'}]};
            }
        }
        if (allowLiteral) return null;
        this.error(lineNumber, `Unknown ${isBool ? 'condition' : 'reporter'}: ${isBool ? `<${text}>` : `(${text})`}`);
        return null;
    }

    // ---- statements ----

    parseDefine (rest, lineNumber) {
        const {tokens} = tokenize(rest);
        const labels = [];
        const argumentIds = [];
        const argumentNames = [];
        const argumentDefaults = [];
        const values = [];
        const args = new Map();
        for (const token of tokens) {
            if (token.t === 'word') {
                labels.push(token.w);
            } else {
                const isBool = token.t === 'angle';
                const name = unescape(token.inner) || (isBool ? 'boolean' : 'number or text');
                const id = genId();
                labels.push(isBool ? '%b' : '%s');
                argumentIds.push(id);
                argumentNames.push(name);
                argumentDefaults.push(isBool ? 'false' : '');
                args.set(name, isBool);
                values.push(`<value name="${escapeXml(id)}"><shadow type="${isBool ? 'argument_reporter_boolean' : 'argument_reporter_string_number'}">` +
                    `<field name="VALUE">${escapeXml(name)}</field></shadow></value>`);
            }
        }
        const proccode = labels.join(' ');
        if (!proccode) {
            this.error(lineNumber, 'A custom block needs a name after "define"');
            return null;
        }
        const existing = this.procedures.find(p => p.proccode === proccode && p.defined);
        if (existing) {
            this.error(lineNumber, `The custom block "${proccode}" is defined twice`);
        }
        const json = arr => escapeXml(JSON.stringify(arr));
        const mutation = `<mutation proccode="${escapeXml(proccode)}" argumentids="${json(argumentIds)}" ` +
            `argumentnames="${json(argumentNames)}" argumentdefaults="${json(argumentDefaults)}" warp="false"></mutation>`;
        const protoXml = `<shadow type="procedures_prototype">${mutation}${values.join('')}</shadow>`;
        this.args = args;
        return {
            type: 'procedures_definition',
            hat: true,
            values: [],
            fields: [],
            statements: [],
            // custom_block is a statement-like input holding the prototype shadow
            raw: null,
            protoXml
        };
    }

    matchStatement (tokens) {
        const matches = [];
        for (const desc of this.statementTemplates) {
            const score = matchParts(desc.segments[0], tokens);
            if (score === null) continue;
            matches.push({desc, total: score + (desc.inToolbox ? 5 : 0)});
        }
        for (const proc of this.procedures) {
            const score = matchParts(proc.parts, tokens);
            if (score === null) continue;
            matches.push({proc, total: score + 4});
        }
        matches.sort((a, b) => b.total - a.total);
        return matches;
    }

    /**
     * @param {Array} lines all lines
     * @param {{i: number}} cursor current position (mutated)
     * @param {Array<string>} terminators lower-case lines that end this stack
     * @param {boolean} topLevel whether this is a whole script
     * @returns {{head: object, terminator: string|null}} first block and the terminator that ended it
     */
    parseStack (lines, cursor, terminators, topLevel) {
        let head = null;
        let tail = null;
        let capped = false;
        while (cursor.i < lines.length) {
            const line = lines[cursor.i];
            const text = line.text;
            const lower = text.toLowerCase();
            if (text === '') {
                if (topLevel) return {head, terminator: null};
                cursor.i++;
                continue;
            }
            if (text.startsWith('//')) {
                cursor.i++;
                continue;
            }
            if (!topLevel && terminators.indexOf(lower) !== -1) {
                return {head, terminator: lower};
            }
            if (topLevel && lower === 'end') {
                this.error(line.n, '"end" without a matching C-block');
                cursor.i++;
                continue;
            }
            // A hat block in the middle of a script starts a new script.
            if (topLevel && head && /^(when|define)\b/i.test(text)) {
                const peek = this.peekIsHat(text);
                if (peek) return {head, terminator: null};
            }
            const node = this.parseStatement(lines, cursor);
            if (!node) continue;
            if (capped) {
                this.error(line.n, 'Nothing can be attached below a cap block (like "forever")');
                continue;
            }
            if (node.hat && head) {
                this.error(line.n, 'A hat block can only be at the top of a script');
                continue;
            }
            if (head) {
                tail.next = node;
            } else {
                head = node;
            }
            tail = node;
            if (node.cap) {
                capped = true;
                if (topLevel) return {head, terminator: null};
            }
        }
        return {head, terminator: null};
    }

    peekIsHat (text) {
        if (/^define\b/i.test(text)) return true;
        const {tokens} = tokenize(text);
        const matches = this.matchStatement(tokens);
        return matches.length > 0 && matches[0].desc && matches[0].desc.shape === 'hat';
    }

    parseStatement (lines, cursor) {
        const line = lines[cursor.i];
        const text = line.text;

        const defineMatch = /^define\s+(.*)$/i.exec(text);
        if (defineMatch) {
            cursor.i++;
            return this.parseDefine(defineMatch[1], line.n);
        }

        const {tokens} = tokenize(text);
        const matches = this.matchStatement(tokens);
        cursor.i++;
        if (matches.length === 0) {
            this.error(line.n, `Unknown block: ${text}`);
            return null;
        }

        const best = matches[0];
        if (best.proc) {
            const proc = best.proc;
            const node = this.buildFromParts('procedures_call', null, proc.parts, tokens, line.n);
            node.values.forEach(v => {
                if (!v.shadowXml && !v.block) v.shadowXml = '';
            });
            // Inputs of custom blocks use plain text shadows
            for (let i = 0; i < proc.parts.length; i++) {
                const part = proc.parts[i];
                if (part.t !== 'input' || part.bool) continue;
                const value = node.values.find(v => v.name === part.name);
                if (value && !value.shadowXml) value.shadowXml = '<shadow type="text"><field name="TEXT"></field></shadow>';
            }
            node.mutation = `<mutation proccode="${escapeXml(proc.proccode)}" ` +
                `argumentids="${escapeXml(JSON.stringify(proc.argumentIds))}" warp="${proc.warp}"></mutation>`;
            return node;
        }

        // Candidates sharing the best header (e.g. "if <> then" with and without "else")
        const candidates = matches.filter(m => m.desc && m.total === best.total)
            .map(m => m.desc);
        const desc = candidates[0];
        const node = this.buildFromParts(desc.type, desc, desc.segments[0], tokens, line.n);
        node.hat = desc.shape === 'hat';
        node.cap = desc.shape === 'cap';

        if (desc.stmtNames.length === 0) return node;

        // C-block: parse substacks
        let possible = candidates.filter(c => c.stmtNames.length > 0);
        let chosen = null;
        for (let k = 0; k < 4 && possible.length; k++) {
            const middles = possible
                .filter(c => c.segments.length > k + 2)
                .map(c => c.segments[k + 1].filter(p => p.t === 'word').map(p => p.w)
                    .join(' '))
                .filter(Boolean);
            const sub = this.parseStack(lines, cursor, ['end', ...middles], false);
            const stmtName = possible[0].stmtNames[k];
            node.statements.push({name: stmtName, block: sub.head});
            if (sub.terminator && sub.terminator !== 'end') {
                cursor.i++;
                possible = possible.filter(c => c.segments.length > k + 2 &&
                    c.segments[k + 1].filter(p => p.t === 'word').map(p => p.w)
                        .join(' ') === sub.terminator);
                continue;
            }
            if (sub.terminator === 'end') cursor.i++;
            chosen = possible.find(c => c.stmtNames.length === k + 1) || possible[0];
            break;
        }
        if (chosen && chosen.type !== node.type) {
            node.type = chosen.type;
            node.cap = chosen.shape === 'cap';
        }
        return node;
    }

    parse (text) {
        const lines = text.split(/\r?\n/).map((raw, index) => ({text: raw.trim(), n: index + 1}));

        // Pre-register custom blocks defined in the text so calls above their definition work.
        for (const line of lines) {
            const m = /^define\s+(.*)$/i.exec(line.text);
            if (!m) continue;
            const {tokens} = tokenize(m[1]);
            const ids = [];
            const code = tokens.map(t => {
                if (t.t === 'word') return t.w;
                ids.push(genId());
                return t.t === 'angle' ? '%b' : '%s';
            }).join(' ');
            if (code) this.addProcedure(code, ids, false);
        }

        const scripts = [];
        const cursor = {i: 0};
        while (cursor.i < lines.length) {
            if (lines[cursor.i].text === '') {
                cursor.i++;
                continue;
            }
            this.args = null;
            const start = cursor.i;
            const {head} = this.parseStack(lines, cursor, [], true);
            if (head) scripts.push(head);
            if (cursor.i === start) cursor.i++;
        }
        return scripts;
    }
}

const scriptToXml = node => {
    if (node.type === 'procedures_definition') {
        let xml = `<block type="procedures_definition" id="${genId()}">` +
            `<statement name="custom_block">${node.protoXml}</statement>`;
        if (node.next) xml += `<next>${nodeToXml(node.next)}</next>`;
        xml += '</block>';
        return xml;
    }
    return nodeToXml(node);
};

/**
 * Parse text and add the resulting scripts to the workspace.
 * @param {string} text script text
 * @param {object} workspace main WorkspaceSvg
 * @param {string} toolboxXML current toolbox
 * @returns {{added: number, errors: Array}} result
 */
const insertTextAsBlocks = (text, workspace, toolboxXML) => {
    const SB = getSB();
    const parser = new Parser({workspace, toolboxXML});
    let scripts;
    try {
        scripts = parser.parse(text);
    } catch (e) {
        return {added: 0, errors: [{line: 0, message: String((e && e.message) || e)}]};
    }

    const metrics = workspace.getMetrics();
    const scale = workspace.scale || 1;
    const x = (metrics.viewLeft + 48) / scale;
    let y = (metrics.viewTop + 48) / scale;

    let added = 0;
    const created = [];
    SB.Events.setGroup(true);
    try {
        for (const script of scripts) {
            const dom = SB.Xml.textToDom(`<xml>${scriptToXml(script)}</xml>`);
            try {
                const block = SB.Xml.domToBlock(dom.firstChild, workspace);
                block.moveBy(x, y);
                y += block.getHeightWidth().height + 32;
                created.push(block);
                added++;
            } catch (e) {
                parser.error(0, `Could not create a script: ${e.message}`);
            }
        }
    } finally {
        SB.Events.setGroup(false);
    }
    if (created.length) {
        created[0].select();
        workspace.centerOnBlock(created[0].id);
    }
    return {added, errors: parser.errors};
};

/**
 * Parse text without adding anything (for live error checking).
 * @param {string} text script text
 * @param {object} workspace main workspace
 * @param {string} toolboxXML toolbox
 * @returns {{scripts: number, errors: Array}} summary
 */
const checkText = (text, workspace, toolboxXML) => {
    // Use a throwaway variable creator so checking never creates variables.
    const parser = new Parser({workspace, toolboxXML});
    const newVariables = new Map();
    parser.resolveVariable = (name, type) => {
        const existing = parser.findVariable(name, type);
        if (existing) return existing;
        const label = {'': 'variable', 'list': 'list', 'broadcast_msg': 'message'}[type] || 'variable';
        newVariables.set(`${type}:${name}`, `${label} "${name}"`);
        return {name, getId: () => 'preview'};
    };
    try {
        const scripts = parser.parse(text);
        return {scripts: scripts.length, errors: parser.errors, newVariables: Array.from(newVariables.values())};
    } catch (e) {
        return {scripts: 0, errors: [{line: 0, message: String((e && e.message) || e)}], newVariables: []};
    }
};

export {
    blockStackToText,
    workspaceToText,
    vmBlockToText,
    insertTextAsBlocks,
    checkText,
    getCatalog,
    tokenize
};
