/**
 * @file Renders block previews by building real ScratchBlocks blocks and cloning their SVG,
 * instead of drawing simplified approximations. Doing it this way means C blocks, nested stacks,
 * fields, fonts and theme colours are identical to what the editor renders.
 *
 * Two features share this module:
 * - the middle click popup (spotlight), which previews block *types* from the palette;
 * - the find bar, which previews blocks that already exist in the project.
 *
 * Rendering a block the real way is not cheap, so two things keep it fast:
 * - {@link beginPreviewBatch} suspends the workspace resize for the whole batch of previews.
 *   Every created and disposed block would otherwise re-measure the bounding box of the entire
 *   project (O(blocks)), which costs far more than rendering the previews themselves.
 * - Finished previews are cached, so only the rows that actually changed are built again.
 */

import {BlockInstance} from '../spotlight/BlockTypeInfo.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

/**
 * Extra vertical padding, in block units, added above and below a rendered block.
 * @type {number}
 */
const BLOCK_ROW_INSET = 6;

/**
 * How many rendered previews to keep for reuse. The find bar builds one preview per row, and a
 * project can easily have more block types than the old limit held, which made every reopen of
 * the dropdown rebuild the whole list from scratch.
 * @type {number}
 */
const CACHE_LIMIT = 192;

/**
 * Rendered previews, keyed by {@link getPreviewKey} or {@link getWorkspacePreviewKey},
 * oldest entry first. Values are `{node, width, height, top, rowHeight}` where `node` is a
 * detached clone.
 * @type {Map<string, object>}
 */
const previewCache = new Map();

/**
 * Stable identity per block type. Block *ids* are not unique enough (every custom block call
 * is a `procedures_call`), so the key has to identify the type instead.
 * @type {WeakMap<object, number>}
 */
const typeKeys = new WeakMap();
let nextTypeKey = 0;

/**
 * The block colours the cache was rendered with, see {@link getThemeSignature}.
 * @type {string|null}
 */
let themeSignature = null;

let batchDepth = 0;
let batchWorkspace = null;

/**
 * Creates an SVG element.
 * @param {string} name The tag name.
 * @returns {SVGElement} The element.
 */
const createSvgElement = name => document.createElementNS(SVG_NS, name);

/**
 * Gets a stable key for a block type.
 * @param {object} typeInfo The block type info.
 * @returns {number} The key.
 */
const getTypeKey = typeInfo => {
    let key = typeKeys.get(typeInfo);
    if (typeof key !== 'number') {
        nextTypeKey++;
        key = nextTypeKey;
        typeKeys.set(typeInfo, key);
    }
    return key;
};

/**
 * Appends everything that changes how a block looks, apart from its type, to `parts`.
 * @param {BlockInstance} blockInstance The block to describe.
 * @param {Array<string|number>} parts The array to append to.
 */
const appendInstanceKey = (blockInstance, parts) => {
    parts.push(getTypeKey(blockInstance.typeInfo));
    const inputs = blockInstance.inputs || [];
    parts.push(inputs.length);
    for (let i = 0; i < inputs.length; i++) {
        const value = inputs[i];
        if (value instanceof BlockInstance) {
            appendInstanceKey(value, parts);
        } else if (value && typeof value === 'object' && 'value' in value) {
            // Dropdown values may be passed as `{value, string}` options or as the value itself.
            parts.push(String(value.value));
        } else if (value && typeof value === 'object') {
            parts.push(JSON.stringify(value));
        } else {
            parts.push(String(value));
        }
    }
};

/**
 * Gets a key describing exactly what a preview of a block type will look like.
 * @param {BlockInstance} blockInstance The block to describe.
 * @returns {string} The cache key.
 */
const getPreviewKey = blockInstance => {
    const parts = [themeSignature ?? ''];
    try {
        appendInstanceKey(blockInstance, parts);
    } catch (error) {
        // Anything that can not be described gets its own key, so it is never served stale.
        nextTypeKey++;
        parts.push(`unknown-${nextTypeKey}`);
    }
    return parts.join('\u0001');
};

/**
 * Appends the attributes of a block's mutation to a cache key, so two custom blocks whose
 * visible text is the same (same label, different arguments) do not share a preview.
 * @param {object} block The block to describe.
 * @param {Array<string|number>} parts The array to append to.
 */
const appendMutationKey = (block, parts) => {
    if (!block || typeof block.mutationToDom !== 'function') return;
    try {
        const mutation = block.mutationToDom();
        const attrs = mutation && mutation.attributes;
        if (!attrs) return;
        const values = [];
        for (let i = 0; i < attrs.length; i++) {
            values.push(`${attrs[i].name}=${attrs[i].value}`);
        }
        values.sort();
        parts.push(values.join('\u0002'));
    } catch (error) {
        // An unreadable mutation leaves the rest of the key intact; a stale match would need
        // identical visible fields anyway, which is rare enough.
    }
};

/**
 * Describes a block including the mutation of the procedure signature it carries. A define
 * block keeps its signature on the nested prototype block instead of on itself.
 * @param {object} block The block to describe.
 * @param {Array<string|number>} parts The array to append to.
 */
const appendBlockMutationKey = (block, parts) => {
    if (!block) return;
    appendMutationKey(block, parts);
    if (block.type !== 'procedures_definition') return;
    try {
        const input = typeof block.getInput === 'function' ? block.getInput('custom_block') : null;
        const proto = input && input.connection && typeof input.connection.targetBlock === 'function' ?
            input.connection.targetBlock() : null;
        if (proto) appendMutationKey(proto, parts);
    } catch (error) {
        // Same as above: the visible fields still take part in the key.
    }
};

/**
 * Shadow block types that read as an editable input box. Their content is whatever the user
 * typed into the block, which can be arbitrarily long, so find bar previews replace it with the
 * default the toolbox gives that input.
 * @type {Set<string>}
 */
const EDITABLE_SHADOW_TYPES = new Set([
    'text',
    'math_number',
    'math_whole_number',
    'math_integer',
    'math_positive_number',
    'math_angle'
]);

/**
 * Initial content of each editable shadow block type. Used when the block is not in the toolbox,
 * e.g. an argument slot of a custom block call.
 * @type {Object<string, {name: string, value: string}>}
 */
const INITIAL_EDITABLE_SHADOW_FIELDS = {
    text: {name: 'TEXT', value: ''},
    math_number: {name: 'NUM', value: '0'},
    math_whole_number: {name: 'NUM', value: '0'},
    math_integer: {name: 'NUM', value: '0'},
    math_positive_number: {name: 'NUM', value: '0'},
    math_angle: {name: 'NUM', value: '90'}
};

/**
 * Cache of parsed toolbox defaults, keyed by the toolbox's XML tree. Updating the toolbox
 * replaces that tree, so the cache invalidates itself.
 * @type {WeakMap<Element, {blocks: Map, signature: string}>}
 */
const paletteDefaultsCache = new WeakMap();

/**
 * @param {*} node The DOM node to test.
 * @returns {boolean} True when the node is an element.
 */
const isElementNode = node => Boolean(node) && node.nodeType === 1 && Boolean(node.tagName);

/**
 * @param {*} node The DOM node to describe.
 * @returns {string} The lower-case tag name, or an empty string.
 */
const tagNameOf = node => (node && node.tagName ? node.tagName.toLowerCase() : '');

/**
 * Reads the editable input defaults the toolbox gives each block, so a find bar preview can
 * show the same input content as the palette on the left. Only editable shadows (text and
 * number boxes) are collected; dropdown and colour shadows keep the value chosen in the block.
 *
 * The result is keyed by block type and input name. Its `signature` changes whenever a default
 * changes, which lets preview caches key on it.
 * @param {Element} tree The toolbox XML tree.
 * @returns {{blocks: Map<string, Map<string, Element>>, signature: string}} The defaults.
 */
const collectPaletteInputDefaults = tree => {
    const blocks = new Map();
    const signatureParts = [];
    if (!tree || typeof tree.getElementsByTagName !== 'function') {
        return {blocks, signature: ''};
    }

    const blockElements = tree.getElementsByTagName('block');
    for (let i = 0; i < blockElements.length; i++) {
        const blockElement = blockElements[i];
        const blockType = blockElement.getAttribute('type');
        if (!blockType) continue;

        const children = blockElement.childNodes;
        for (let j = 0; j < children.length; j++) {
            const valueElement = children[j];
            if (!isElementNode(valueElement) || tagNameOf(valueElement) !== 'value') continue;
            const inputName = valueElement.getAttribute('name');
            if (!inputName) continue;

            let shadow = null;
            for (let k = 0; k < valueElement.childNodes.length; k++) {
                const node = valueElement.childNodes[k];
                if (isElementNode(node) && tagNameOf(node) === 'shadow') {
                    shadow = node;
                    break;
                }
            }
            if (!shadow) continue;
            const shadowType = shadow.getAttribute('type');
            if (!EDITABLE_SHADOW_TYPES.has(shadowType)) continue;

            let entries = blocks.get(blockType);
            if (!entries) {
                entries = new Map();
                blocks.set(blockType, entries);
            }
            if (entries.has(inputName)) continue;
            const template = shadow.cloneNode(true);
            if (template.removeAttribute) template.removeAttribute('id');
            entries.set(inputName, template);
            signatureParts.push(`${blockType}\u0001${inputName}\u0001${shadowType}\u0001${shadow.textContent}`);
        }
    }
    return {blocks, signature: signatureParts.join('\u0002')};
};

/**
 * Gets the toolbox's editable input defaults, caching the parsed map per toolbox tree.
 * @param {*} Blockly The Blockly instance.
 * @returns {{blocks: Map, signature: string}} The defaults.
 */
const getPaletteInputDefaults = Blockly => {
    const workspace = Blockly && typeof Blockly.getMainWorkspace === 'function' ?
        Blockly.getMainWorkspace() : null;
    const tree = workspace && workspace.options ? workspace.options.languageTree : null;
    if (!tree) return {blocks: new Map(), signature: ''};

    let defaults = paletteDefaultsCache.get(tree);
    if (!defaults) {
        defaults = collectPaletteInputDefaults(tree);
        paletteDefaultsCache.set(tree, defaults);
    }
    return defaults;
};

/**
 * Resets an editable shadow that the toolbox says nothing about to its block type's initial
 * content.
 * @param {Element} shadow The shadow element.
 */
const resetEditableShadow = shadow => {
    const shadowType = shadow.getAttribute('type');
    const initial = INITIAL_EDITABLE_SHADOW_FIELDS[shadowType];
    if (!initial) return;
    const fields = shadow.getElementsByTagName('field');
    let matched = false;
    for (let i = 0; i < fields.length; i++) {
        if (fields[i].getAttribute('name') === initial.name) {
            fields[i].textContent = initial.value;
            matched = true;
        }
    }
    if (!matched && !fields.length && shadow.ownerDocument) {
        const field = shadow.ownerDocument.createElement('field');
        field.setAttribute('name', initial.name);
        field.textContent = initial.value;
        shadow.appendChild(field);
    }
};

/**
 * Applies the toolbox input defaults to one block's `<value>` children. Inputs with a toolbox
 * default get that shadow (replacing whatever text the block holds), other editable shadows are
 * reset to their initial content, and non-editable shadows (menus, colours) are left untouched.
 * @param {Element} blockElement The block element to update.
 * @param {{blocks: Map, signature: string}} defaults The toolbox defaults.
 */
const applyPaletteInputDefaults = (blockElement, defaults) => {
    if (!blockElement || !defaults || !defaults.blocks) return;
    const entries = defaults.blocks.get(blockElement.getAttribute('type'));
    const children = blockElement.childNodes;
    for (let i = 0; i < children.length; i++) {
        const child = children[i];
        if (!isElementNode(child)) continue;
        const tag = tagNameOf(child);
        if (tag === 'value') {
            const inputName = child.getAttribute('name');
            const template = entries && entries.get(inputName);
            const oldShadows = [];
            for (let j = 0; j < child.childNodes.length; j++) {
                const node = child.childNodes[j];
                if (isElementNode(node) && tagNameOf(node) === 'shadow') oldShadows.push(node);
            }
            if (template) {
                for (let j = 0; j < oldShadows.length; j++) {
                    child.removeChild(oldShadows[j]);
                }
                const shadow = template.cloneNode(true);
                if (shadow.removeAttribute) shadow.removeAttribute('id');
                child.insertBefore(shadow, child.firstChild);
            } else {
                for (let j = 0; j < oldShadows.length; j++) {
                    resetEditableShadow(oldShadows[j]);
                }
            }
        } else if (tag === 'statement' || tag === 'next') {
            for (let j = 0; j < child.childNodes.length; j++) {
                const node = child.childNodes[j];
                if (!isElementNode(node)) continue;
                const nestedTag = tagNameOf(node);
                if (nestedTag === 'block' || nestedTag === 'shadow') {
                    applyPaletteInputDefaults(node, defaults);
                }
            }
        }
    }
};

/**
 * Appends what a block looks like in a preview: its type, the fields it reads and its mutation.
 * @param {object} block The block to describe.
 * @param {Array<string|number>} parts The array to append to.
 * @param {boolean} normalizeInputs True when editable input shadows are normalized.
 */
const appendBlockPreviewKey = (block, parts, normalizeInputs) => {
    try {
        parts.push(block.type);
        const inputList = block.inputList || [];
        for (let j = 0; j < inputList.length; j++) {
            const input = inputList[j];
            const fieldRow = input.fieldRow || [];
            for (let k = 0; k < fieldRow.length; k++) {
                const field = fieldRow[k];
                parts.push(typeof field.getText === 'function' ? String(field.getText()) : '');
            }
            const child = input.connection && typeof input.connection.targetBlock === 'function' ?
                input.connection.targetBlock() : null;
            if (!child || typeof child.isShadow !== 'function' || !child.isShadow()) continue;
            // Editable shadows are replaced by the palette default, so their current text does
            // not change how the preview looks. Menus and colours are kept and do.
            if (normalizeInputs && EDITABLE_SHADOW_TYPES.has(child.type)) continue;
            appendBlockPreviewKey(child, parts, normalizeInputs);
        }
        appendBlockMutationKey(block, parts);
    } catch (error) {
        // Anything that can not be described gets its own key, so it is never served stale.
        nextTypeKey++;
        parts.push(`unknown-${nextTypeKey}`);
    }
};

/**
 * Gets a key describing exactly what a preview of an existing block will look like. Unlike
 * {@link getPreviewKey} this describes the text the block currently reads as, which is all that
 * changes its appearance once the block itself exists.
 * @param {Array<object>} blocks The blocks that go into the preview, the block itself first.
 * @param {string} theme The theme the preview was rendered with.
 * @param {string} [suffix] Extra key part, e.g. the palette defaults signature.
 * @param {boolean} [normalizeInputs] True when editable inputs were replaced by palette
 *   defaults and their actual text therefore does not change the preview.
 * @returns {string} The cache key.
 */
const getWorkspacePreviewKey = (blocks, theme, suffix, normalizeInputs) => {
    const parts = [theme || ''];
    if (suffix) parts.push(suffix);
    for (let i = 0; i < blocks.length; i++) {
        appendBlockPreviewKey(blocks[i], parts, normalizeInputs);
    }
    return parts.join('\u0001');
};

/**
 * Describes the block colours currently in use. The theme is applied by overwriting
 * `Blockly.Colours` in place, so the values have to be compared instead of the object.
 * @param {*} Blockly The Blockly instance.
 * @returns {string} A signature of the current block colours.
 */
const getThemeSignature = Blockly => {
    const colours = Blockly && Blockly.Colours;
    if (!colours) return '';
    const parts = [];
    for (const name of Object.keys(colours)) {
        const value = colours[name];
        if (value && typeof value === 'object') {
            const keys = Object.keys(value);
            const values = [];
            for (let i = 0; i < keys.length; i++) {
                values.push(value[keys[i]]);
            }
            parts.push(`${name}=${values.join(',')}`);
        } else {
            parts.push(`${name}=${value}`);
        }
    }
    return parts.join(';');
};

/**
 * Drops every cached preview. Called when the block colours change and once the fonts the
 * editor uses have finished loading, as both change how big the rendered blocks are.
 */
const clearPreviewCache = () => {
    previewCache.clear();
};

/**
 * Refreshes {@link themeSignature} and drops the cached previews when the block colours changed
 * since the last render. Called by every entry point so that a cache consumer never serves
 * previews rendered with the previous theme. Inside a batch the signature was already checked
 * when the batch started, and a batch builds many previews.
 * @param {*} Blockly The Blockly instance.
 */
const refreshPreviewTheme = Blockly => {
    if (batchDepth > 0) return;
    const signature = getThemeSignature(Blockly);
    if (signature !== themeSignature) {
        themeSignature = signature;
        clearPreviewCache();
    }
};

/**
 * Suspends the workspace resize for a batch of previews and re-measures it once at the end.
 * Creating or disposing a block normally makes ScratchBlocks recompute the bounding box of
 * every top level block in the project, which is much more expensive than the preview itself.
 * This is the same trick the block insert path uses in selectionUtils.js, applied to the whole
 * batch instead of a single block.
 * @param {*} Blockly The Blockly instance.
 * @returns {function(): void} Call once every preview of the batch has been rendered.
 */
const beginPreviewBatch = Blockly => {
    const workspace = Blockly && Blockly.getMainWorkspace && Blockly.getMainWorkspace();
    if (!workspace || typeof workspace.setResizesEnabled !== 'function') {
        return () => {};
    }

    const resume = () => {
        batchDepth--;
        if (batchDepth > 0 || !batchWorkspace) return;
        batchDepth = 0;
        const ended = batchWorkspace;
        batchWorkspace = null;
        ended.setResizesEnabled(true);
    };

    refreshPreviewTheme(Blockly);

    if (batchDepth === 0) {
        batchWorkspace = workspace;
        workspace.setResizesEnabled(false);
    }
    batchDepth++;
    return resume;
};

/**
 * Removes the Blockly block ids from a cloned SVG subtree. Without this the preview could be
 * picked up by code that looks blocks up in the DOM by their id (e.g. the debugger
 * highlighting), even though the block it refers to no longer exists. Selection and drag state
 * is cleared too, so a preview never shows the glow of a block that happens to be selected in
 * the editor.
 * @param {SVGElement} element The cloned element to clean up.
 */
const stripBlockIds = element => {
    if (element.hasAttribute('data-id')) {
        element.removeAttribute('data-id');
    }
    if (element.classList) {
        element.classList.remove('blocklySelected', 'blocklyDragging');
    }
    const dirty = element.querySelectorAll('[data-id], .blocklySelected, .blocklyDragging');
    for (let i = 0; i < dirty.length; i++) {
        dirty[i].removeAttribute('data-id');
        dirty[i].classList.remove('blocklySelected', 'blocklyDragging');
    }
};

/**
 * The input a "define" block keeps its signature in. It is a statement input, but unlike a loop
 * body it reads as part of the define block instead of as a script of its own.
 * @type {string}
 */
const SIGNATURE_INPUT = 'custom_block';

/**
 * Clamps a block's XML to the smallest shape an extendable block has. Extendable blocks
 * (`operator_and`, `operator_or`, `operator_add`, ...) grow extra input slots when the user
 * clicks their plus button; a row in the find bar stands for the block type, not for how far
 * one occurrence happened to be expanded, so it shows the block as the palette does. Only the
 * block itself is affected: blocks without `minItems_` are left untouched.
 * @param {object} block The block the XML was built from.
 * @param {Element} dom The `<block>` element to clamp in place.
 */
const clampExtendableBlockDom = (block, dom) => {
    const max = block && typeof block.minItems_ === 'number' ? block.minItems_ : null;
    if (max === null || !isElementNode(dom)) return;

    const children = dom.childNodes;
    for (let i = 0; i < children.length; i++) {
        const child = children[i];
        if (!isElementNode(child) || tagNameOf(child) !== 'mutation') continue;
        const count = parseInt(child.getAttribute('itemcount'), 10);
        if (count > max) child.setAttribute('itemcount', String(max));
    }

    const prefix = block && typeof block.inputPrefix_ === 'string' ? block.inputPrefix_ : '';
    if (!prefix) return;
    // The extra slots no longer exist once the mutation is clamped, so their `<value>` entries
    // would only make the XML importer warn about inputs that cannot be found.
    for (let i = dom.childNodes.length - 1; i >= 0; i--) {
        const child = dom.childNodes[i];
        if (!isElementNode(child) || tagNameOf(child) !== 'value') continue;
        const name = child.getAttribute('name') || '';
        if (!name.startsWith(prefix)) continue;
        const index = parseInt(name.slice(prefix.length), 10);
        if (index > max) dom.removeChild(child);
    }
};

/**
 * Clamps a mutation record (as carried by a VM block) to the minimum shape of an extendable
 * block. Returns the original object when nothing has to change.
 * @param {object} mutation The mutation record.
 * @param {number} minItems The minimum number of inputs.
 * @returns {object} The clamped mutation record.
 */
const clampExtendableMutation = (mutation, minItems) => {
    if (!mutation || typeof mutation !== 'object' || typeof minItems !== 'number') return mutation;
    const count = parseInt(mutation.itemcount, 10);
    if (!(count > minItems)) return mutation;
    return Object.assign({}, mutation, {itemcount: String(minItems)});
};

/**
 * Removes the parts of a block's XML that do not belong to the block itself: everything stacked
 * above or below it, the bodies of its loops and conditions, and the blocks plugged into its
 * inputs. What is left is the block as it reads on its own — its dropdowns and its signature
 * intact, every input slot empty.
 *
 * A row stands for one block, so it shows that block rather than whatever expression a user
 * happened to type into it. The filled-in values are still searchable through the value rows the
 * find bar indexes separately, and keeping the preview flat keeps it narrow enough to read.
 * @param {Element} element The block element to trim.
 */
const stripScriptElements = element => {
    for (let i = element.childNodes.length - 1; i >= 0; i--) {
        const child = element.childNodes[i];
        if (!child || child.nodeType !== 1) continue;
        const tag = child.tagName ? child.tagName.toLowerCase() : '';

        if (tag === 'next') {
            element.removeChild(child);
            continue;
        }
        if (tag === 'statement' && child.getAttribute('name') !== SIGNATURE_INPUT) {
            element.removeChild(child);
            continue;
        }
        if (tag === 'value') {
            // The empty slot stays, the block that was plugged into it does not. Shadows are kept
            // so an input the palette fills in still reads the way it does there.
            for (let j = child.childNodes.length - 1; j >= 0; j--) {
                const inner = child.childNodes[j];
                if (inner.nodeType === 1 && inner.tagName &&
                    inner.tagName.toLowerCase() === 'block') {
                    child.removeChild(inner);
                }
            }
            continue;
        }

        stripScriptElements(child);
    }
};

/**
 * True when a block's group already sits inside another block's group of the same list.
 * ScratchBlocks appends a connected block's group into the group of the block it is attached to
 * (see Blockly.BlockSvg.prototype.setParent in scratch-blocks/core/block_svg.js), so a parent and
 * its descendants are not independent things to clone.
 * @param {SVGElement} svgRoot The group to test.
 * @param {Array<object>} blocks The blocks being cloned.
 * @param {object} self The block `svgRoot` belongs to.
 * @returns {boolean} True when cloning `self` would draw it a second time.
 */
const isNestedInOtherBlock = (svgRoot, blocks, self) => {
    for (let i = 0; i < blocks.length; i++) {
        const other = blocks[i];
        if (!other || other === self) continue;
        const otherRoot = typeof other.getSvgRoot === 'function' ? other.getSvgRoot() : null;
        if (otherRoot && otherRoot !== svgRoot &&
            typeof otherRoot.contains === 'function' && otherRoot.contains(svgRoot)) {
            return true;
        }
    }
    return false;
};

/**
 * Clones each of the given blocks into a fresh group inside `container`. Used for the block types
 * the popup previews, which do not exist in the project yet. The caller owns the group until
 * {@link finishPreview} has measured it.
 *
 * Only the outermost blocks of the list are cloned: a connected block is already drawn inside the
 * group of the block it is attached to, so cloning it as well would draw it twice — once in place
 * and once wherever its own, now meaningless, transform happens to put it.
 * @param {Array<object>} blocks The blocks to clone.
 * @param {SVGElement} container The SVG element to render into.
 * @returns {{holder: SVGElement, content: SVGElement}} The unmeasured preview.
 */
const startPreviewClone = (blocks, container) => {
    const holder = container.appendChild(createSvgElement('g'));
    const content = holder.appendChild(createSvgElement('g'));

    let drawn = false;
    for (let i = 0; i < blocks.length; i++) {
        const block = blocks[i];
        const svgRoot = block && typeof block.getSvgRoot === 'function' ? block.getSvgRoot() : null;
        if (!svgRoot) continue;
        if (isNestedInOtherBlock(svgRoot, blocks, block)) continue;
        // Only the first of the outermost blocks is drawn. Anything after it is a block that is
        // not part of that one's drawing, so it would land wherever its own transform points and
        // show up as a second block in a row that stands for one. A preview is always built from
        // a single block, so there is nothing to lose by stopping here.
        if (drawn) continue;
        drawn = true;
        const clone = svgRoot.cloneNode(true);
        stripBlockIds(clone);
        content.appendChild(clone);
    }

    return {holder, content};
};

/**
 * Builds a copy of a block with the script around it and the expressions inside its inputs
 * removed, into `container`. The copy is a real block made from the block's own XML, so its
 * outline is drawn for exactly the inputs it ended up with instead of whatever the original
 * happened to carry.
 * @param {*} workspaceBlock The block to copy.
 * @param {SVGElement} container The SVG element to render into.
 * @param {*} Blockly The Blockly instance.
 * @param {object} [paletteDefaults] Toolbox input defaults, when editable inputs should read
 *   the same as in the palette.
 * @param {boolean} [simplifyExtendable] When true, extendable blocks are shown in their
 *   smallest shape instead of however many inputs the project expanded them to.
 * @returns {{holder: SVGElement, content: SVGElement}|null} The unmeasured preview.
 */
const startScriptFreeCopy = (workspaceBlock, container, Blockly, paletteDefaults, simplifyExtendable) => {
    const xml = Blockly.Xml;
    if (!xml || typeof xml.blockToDom !== 'function' || typeof xml.domToBlock !== 'function') {
        return null;
    }
    const workspace = workspaceBlock.workspace;
    if (!workspace) return null;

    let copy = null;
    let draft = null;

    Blockly.Events.disable();
    try {
        const dom = xml.blockToDom(workspaceBlock, true);
        if (!dom) return null;
        if (simplifyExtendable) clampExtendableBlockDom(workspaceBlock, dom);
        stripScriptElements(dom);
        if (paletteDefaults) applyPaletteInputDefaults(dom, paletteDefaults);
        copy = xml.domToBlock(dom, workspace);
        if (!copy) return null;
        if (typeof copy.initSvg === 'function' && !copy.getSvgRoot()) copy.initSvg();
        if (typeof copy.render === 'function') copy.render();
        // The copy holds the block with its inputs emptied out, so cloning it whole is right.
        draft = startPreviewClone([copy], container);
    } catch (error) {
        if (draft) container.removeChild(draft.holder);
        return null;
    } finally {
        if (copy && copy.workspace) copy.dispose(false, false);
        Blockly.Events.enable();
    }

    return draft;
};

/**
 * Measures a cloned preview and moves the block's own origin to (0, 0), so the caller only has to
 * position the group it got back.
 * @param {{holder: SVGElement, content: SVGElement}|null} draft The preview to measure.
 * @param {SVGElement} container The SVG element the preview was rendered into.
 * @returns {{dom: SVGElement, width: number, height: number, top: number, rowHeight: number}|null}
 *   The rendered block, or null if it could not be measured. `width`, `height`, `top` and
 *   `rowHeight` are in unscaled block units.
 */
const finishPreview = (draft, container) => {
    if (!draft) return null;
    const {holder, content} = draft;

    let bounds = null;
    try {
        bounds = holder.getBBox();
    } catch (error) {
        // getBBox throws when the container is not rendered, for example when the popup was
        // closed while the search was still running.
        container.removeChild(holder);
        return null;
    }

    if (!bounds.width || !bounds.height) {
        container.removeChild(holder);
        return null;
    }

    // The caller positions `holder`, so counter the block's own origin here.
    content.setAttribute('transform', `translate(${-bounds.x}, ${-bounds.y})`);

    return {
        dom: holder,
        width: bounds.width,
        height: bounds.height,
        top: BLOCK_ROW_INSET,
        rowHeight: bounds.height + (BLOCK_ROW_INSET * 2)
    };
};

/**
 * Stores a measured preview in the cache, evicting the oldest entry when it is full.
 * @param {string} key The cache key.
 * @param {object} rendered The measured preview.
 */
const cachePreview = (key, rendered) => {
    previewCache.set(key, {
        node: rendered.dom.cloneNode(true),
        width: rendered.width,
        height: rendered.height,
        top: rendered.top,
        rowHeight: rendered.rowHeight
    });
    if (previewCache.size > CACHE_LIMIT) {
        previewCache.delete(previewCache.keys().next().value);
    }
};

/**
 * Clones a cached preview out of the cache, marking it as recently used.
 * @param {string} key The cache key.
 * @param {SVGElement} container The SVG element to render into.
 * @returns {object|null} The rendered block, or null when it is not cached.
 */
const takeCachedPreview = (key, container) => {
    const cached = previewCache.get(key);
    if (!cached) return null;
    // Move the entry to the end of the cache so it is the last one to be evicted.
    previewCache.delete(key);
    previewCache.set(key, cached);
    const node = cached.node.cloneNode(true);
    container.appendChild(node);
    return {
        dom: node,
        width: cached.width,
        height: cached.height,
        top: cached.top,
        rowHeight: cached.rowHeight
    };
};

/**
 * Renders a block type, including everything nested inside it, as real ScratchBlocks SVG.
 * @param {BlockInstance} blockInstance The block to render.
 * @param {SVGElement} container The SVG element to render the block into.
 * @param {*} Blockly The Blockly instance.
 * @returns {object|null} The rendered block, or null if it could not be rendered.
 */
const createPreview = (blockInstance, container, Blockly) => {
    let block = null;
    let draft = null;

    // A preview is not part of the project, so it must never produce workspace events.
    // `createWorkspaceForm` builds the same block that clicking the result would insert.
    Blockly.Events.disable();
    try {
        block = blockInstance.createWorkspaceForm();
        draft = startPreviewClone(block.getDescendants(false), container);
    } catch (error) {
        console.warn(`Spotlight: Could not render a preview of "${blockInstance.typeInfo.id}"`, error);
        if (draft) container.removeChild(draft.holder);
        return null;
    } finally {
        // Takes the block (and its children) back out of the workspace.
        if (block && block.workspace) block.dispose(false, false);
        Blockly.Events.enable();
    }

    return finishPreview(draft, container);
};

/**
 * Renders a block for the popup preview, reusing a cached copy when the same block was already
 * rendered (with the same inputs and the same theme) during an earlier search.
 * @param {BlockInstance} blockInstance The block to render.
 * @param {SVGElement} container The SVG element to render the block into.
 * @param {*} Blockly The Blockly instance.
 * @returns {object|null} The rendered block, or null if it could not be rendered.
 */
const renderPreviewBlock = (blockInstance, container, Blockly) => {
    if (!Blockly || !blockInstance || !blockInstance.typeInfo) return null;

    const key = getPreviewKey(blockInstance);
    const cached = takeCachedPreview(key, container);
    if (cached) return cached;

    const rendered = createPreview(blockInstance, container, Blockly);
    if (!rendered) return null;

    cachePreview(key, rendered);
    return rendered;
};

/**
 * Renders a block that already exists in a workspace, reusing a cached copy when an identical
 * looking block was rendered before. The block is rebuilt from its own XML with the script around
 * it and the expressions plugged into its inputs removed, so a row shows the block itself and
 * nothing that happens to surround it.
 * @param {object} workspaceBlock The Blockly block to render.
 * @param {SVGElement} container The SVG element to render the block into.
 * @param {*} Blockly The Blockly instance.
 * @param {object} [options] Preview options.
 * @param {boolean} [options.paletteInputDefaults] When true, editable input boxes show the
 *   defaults the toolbox palette gives the block instead of the project's own values.
 * @param {boolean} [options.simplifyExtendable] When true, extendable blocks are drawn in
 *   their smallest shape (the number of inputs the palette gives them).
 * @returns {object|null} The rendered block, or null when the block is not rendered (deferred
 *   scripts), has no size, or the container is not visible.
 */
const renderWorkspaceBlockPreview = (workspaceBlock, container, Blockly, options) => {
    if (!Blockly || !workspaceBlock || !container || typeof container.appendChild !== 'function') {
        return null;
    }
    // Blocks the workspace has not rendered yet (virtualized scripts) have no SVG to clone.
    if (typeof workspaceBlock.getSvgRoot !== 'function' || !workspaceBlock.getSvgRoot()) return null;

    refreshPreviewTheme(Blockly);

    const paletteDefaults = options && options.paletteInputDefaults ?
        getPaletteInputDefaults(Blockly) : null;
    const simplifyExtendable = Boolean(options && options.simplifyExtendable);
    const suffix = `${paletteDefaults ? `palette:${paletteDefaults.signature}` : ''}` +
        `${simplifyExtendable ? '|minimal' : ''}`;

    // The preview is always rebuilt from the block's own XML instead of cloned out of the editor,
    // for two reasons. A loop or condition outline is drawn around the body it had, so a clone
    // with the body removed would leave an empty shape the size of the original script. And a
    // clone brings along the expressions plugged into the block's inputs, which a row that stands
    // for a single block should not show. Only the block's own fields decide how it looks, so
    // only those go into the cache key.
    const key = getWorkspacePreviewKey([workspaceBlock], themeSignature, suffix, Boolean(paletteDefaults));

    const cached = takeCachedPreview(key, container);
    if (cached) return cached;

    const draft = startScriptFreeCopy(
        workspaceBlock, container, Blockly, paletteDefaults, simplifyExtendable
    );
    const rendered = finishPreview(draft, container);
    if (!rendered) return null;

    cachePreview(key, rendered);
    return rendered;
};

if (typeof document !== 'undefined' && document.fonts && document.fonts.ready) {
    // Block previews are sized from measured text, so anything rendered before the editor
    // fonts are ready is not trustworthy.
    document.fonts.ready.then(clearPreviewCache).catch(() => {});
}

/**
 * Gets a key describing what a preview built from a block's own data will look like.
 * @param {string} blockType The block opcode.
 * @param {object} fields The field values the block carries.
 * @param {string} theme The theme the preview was rendered with.
 * @param {object} [mutation] Mutation data for custom blocks.
 * @param {string} [suffix] Extra key part, e.g. the palette defaults signature.
 * @returns {string} The cache key.
 */
const getBlockTypePreviewKey = (blockType, fields, theme, mutation, suffix) => {
    const parts = [theme || '', 'type', blockType];
    if (fields && typeof fields === 'object') {
        const names = Object.keys(fields).sort();
        for (let i = 0; i < names.length; i++) {
            const value = fields[names[i]];
            parts.push(names[i]);
            if (value && typeof value === 'object' && 'value' in value) {
                parts.push(String(value.value));
            } else {
                parts.push(String(value));
            }
        }
    }
    if (mutation && typeof mutation === 'object') {
        const names = Object.keys(mutation)
            .filter(name => name !== 'tagName' && name !== 'children')
            .sort();
        for (let i = 0; i < names.length; i++) {
            parts.push(`${names[i]}=${String(mutation[names[i]])}`);
        }
    }
    if (suffix) parts.push(suffix);
    return parts.join('\u0001');
};

/**
 * Writes a VM/workspace mutation record onto a freshly created block, so custom blocks read as
 * their signature (name and argument slots) rather than as an empty shell.
 * @param {*} block The block to configure.
 * @param {object} mutation The mutation record (attributes of the `<mutation>` element).
 * @returns {boolean} True when the block accepted the mutation.
 */
const applyMutationValues = (block, mutation) => {
    if (!block || !mutation || typeof mutation !== 'object') return false;
    if (typeof block.domToMutation !== 'function' || typeof document === 'undefined') return false;
    try {
        const element = document.createElement('mutation');
        const names = Object.keys(mutation);
        for (let i = 0; i < names.length; i++) {
            const name = names[i];
            if (name === 'tagName' || name === 'children') continue;
            const value = mutation[name];
            if (value === null || typeof value === 'undefined') continue;
            element.setAttribute(name, String(value));
        }
        block.domToMutation(element);
        return true;
    } catch (error) {
        return false;
    }
};

/**
 * Writes field values onto a freshly created block. Values are given either bare or as the
 * `{value, id}` records the VM stores blocks in, and a field that refuses its value keeps its
 * default rather than costing the whole preview.
 * @param {*} block The block to fill in.
 * @param {object} fields The field values, keyed by field name.
 */
const applyFieldValues = (block, fields) => {
    if (!block || !fields || typeof fields !== 'object') return;
    const names = Object.keys(fields);
    for (let i = 0; i < names.length; i++) {
        const name = names[i];
        const field = fields[name];
        if (field === null || typeof field === 'undefined') continue;

        let value = field;
        if (typeof field === 'object') {
            value = 'value' in field ? field.value : field.name;
        }
        if (value === null || typeof value === 'undefined') continue;

        try {
            block.setFieldValue(String(value), name);
        } catch (error) {
            // Unknown field, or a value the field does not accept; keep the default.
        }
    }
};

/**
 * Attaches the toolbox's editable input defaults to a block that was just created in code. Each
 * shadow block is created, given the palette value and connected like the toolbox does it, so
 * the preview reads the same as the palette entry. Inputs already holding a block are left alone.
 * @param {*} block The block to give input shadows to.
 * @param {{blocks: Map, signature: string}} defaults The toolbox defaults.
 * @param {*} workspace The workspace to create the shadow blocks in.
 * @returns {Array<*>} The shadow blocks that were created.
 */
const attachPaletteShadows = (block, defaults, workspace) => {
    const added = [];
    const entries = defaults && defaults.blocks ? defaults.blocks.get(block.type) : null;
    if (!entries || !workspace || typeof workspace.newBlock !== 'function') return added;

    entries.forEach((template, inputName) => {
        const input = typeof block.getInput === 'function' ? block.getInput(inputName) : null;
        if (!input || !input.connection) return;
        const existing = typeof input.connection.targetBlock === 'function' ?
            input.connection.targetBlock() : null;
        if (existing) return;
        const shadowType = template.getAttribute('type');
        if (!shadowType) return;

        let shadow = null;
        try {
            shadow = workspace.newBlock(shadowType);
            const fields = template.getElementsByTagName('field');
            for (let i = 0; i < fields.length; i++) {
                const fieldName = fields[i].getAttribute('name');
                if (!fieldName) continue;
                try {
                    shadow.setFieldValue(fields[i].textContent, fieldName);
                } catch (error) {
                    // A field the shadow block does not have keeps its default.
                }
            }
            if (typeof shadow.setShadow === 'function') shadow.setShadow(true);
            if (typeof input.connection.setShadowDom === 'function') {
                const shadowDom = template.cloneNode(true);
                if (shadowDom.removeAttribute) shadowDom.removeAttribute('id');
                input.connection.setShadowDom(shadowDom);
            }
            if (shadow.outputConnection) input.connection.connect(shadow.outputConnection);
            added.push(shadow);
        } catch (error) {
            if (shadow && shadow.workspace) shadow.dispose(false, false);
        }
    });
    return added;
};

/**
 * Renders a block type without needing an instance of it in the workspace. This covers the rows
 * that have no block to clone: scripts the editor has unloaded because they are off screen, and
 * entries that stand for a variable or a list rather than for one block in a script.
 *
 * The block is created through the same path the toolbox uses, so the preview matches what the
 * palette shows, and it is disposed again as soon as its SVG has been cloned.
 * @param {string} blockType The block opcode to render.
 * @param {object} fields Field values to write onto the block, keyed by field name.
 * @param {SVGElement} container The SVG element to render the block into.
 * @param {*} Blockly The Blockly instance.
 * @param {object} [mutation] Mutation data for custom blocks (procedures_definition /
 *   procedures_call), so their signature and argument slots are drawn.
 * @param {object} [options] Preview options.
 * @param {boolean} [options.paletteInputDefaults] When true, editable input boxes show the
 *   defaults the toolbox palette gives the block instead of the project's own values.
 * @param {boolean} [options.simplifyExtendable] When true, extendable blocks are drawn in
 *   their smallest shape instead of the expanded shape the mutation describes.
 * @returns {object|null} The rendered block, or null when the type can not be rendered.
 */
const renderBlockTypePreview = (blockType, fields, container, Blockly, mutation, options) => {
    if (!Blockly || !blockType || !container || typeof container.appendChild !== 'function') {
        return null;
    }
    if (typeof blockType !== 'string') return null;
    if (!Blockly.Blocks || !Object.prototype.hasOwnProperty.call(Blockly.Blocks, blockType)) {
        return null;
    }

    const workspace = Blockly.getMainWorkspace && Blockly.getMainWorkspace();
    if (!workspace || typeof workspace.newBlock !== 'function') return null;

    refreshPreviewTheme(Blockly);

    const paletteDefaults = options && options.paletteInputDefaults ?
        getPaletteInputDefaults(Blockly) : null;
    const simplifyExtendable = Boolean(options && options.simplifyExtendable);
    const suffix = `${paletteDefaults ? `palette:${paletteDefaults.signature}` : ''}` +
        `${simplifyExtendable ? '|minimal' : ''}`;

    let effectiveMutation = mutation;
    if (simplifyExtendable && mutation) {
        const definition = Blockly.Blocks[blockType];
        const minItems = definition && typeof definition.minItems_ === 'number' ?
            definition.minItems_ : null;
        if (minItems !== null) effectiveMutation = clampExtendableMutation(mutation, minItems);
    }

    const key = getBlockTypePreviewKey(
        blockType, fields, themeSignature, effectiveMutation, suffix
    );
    const cached = takeCachedPreview(key, container);
    if (cached) return cached;

    let block = null;
    let prototypeBlock = null;
    let shadowBlocks = [];
    let draft = null;

    // Building a preview must never reach the project or its undo history.
    Blockly.Events.disable();
    try {
        block = workspace.newBlock(blockType);
        applyFieldValues(block, fields);
        if (effectiveMutation) {
            if (blockType === 'procedures_definition') {
                // A define block carries its signature in a nested prototype block: the
                // procedure name and argument slots live there, not in fields of the hat.
                prototypeBlock = workspace.newBlock('procedures_prototype');
                applyMutationValues(prototypeBlock, effectiveMutation);
                if (typeof prototypeBlock.initSvg === 'function') prototypeBlock.initSvg();
                if (typeof prototypeBlock.render === 'function') prototypeBlock.render();
                const input = typeof block.getInput === 'function' ?
                    block.getInput('custom_block') : null;
                if (input && input.connection && prototypeBlock.previousConnection) {
                    input.connection.connect(prototypeBlock.previousConnection);
                }
            } else {
                applyMutationValues(block, effectiveMutation);
            }
        }
        if (paletteDefaults) {
            shadowBlocks = attachPaletteShadows(block, paletteDefaults, workspace);
            for (let i = 0; i < shadowBlocks.length; i++) {
                const shadow = shadowBlocks[i];
                if (typeof shadow.initSvg === 'function') shadow.initSvg();
                if (typeof shadow.render === 'function') shadow.render();
            }
        }
        if (typeof block.initSvg === 'function') block.initSvg();
        if (typeof block.render === 'function') block.render();
        // A block created this way only ever carries its own inputs, never a script, so every
        // descendant belongs to the preview.
        const parts = typeof block.getDescendants === 'function' ? block.getDescendants(false) : [block];
        draft = startPreviewClone(parts, container);
    } catch (error) {
        if (draft) container.removeChild(draft.holder);
        return null;
    } finally {
        if (block && block.workspace) block.dispose(false, false);
        for (let i = 0; i < shadowBlocks.length; i++) {
            const shadow = shadowBlocks[i];
            if (shadow && shadow.workspace) shadow.dispose(false, false);
        }
        if (prototypeBlock && prototypeBlock.workspace) prototypeBlock.dispose(false, false);
        Blockly.Events.enable();
    }

    const rendered = finishPreview(draft, container);
    if (!rendered) return null;

    cachePreview(key, rendered);
    return rendered;
};

export {
    renderPreviewBlock,
    renderWorkspaceBlockPreview,
    renderBlockTypePreview,
    beginPreviewBatch,
    clearPreviewCache,
    collectPaletteInputDefaults,
    applyPaletteInputDefaults,
    clampExtendableBlockDom,
    BLOCK_ROW_INSET
};
