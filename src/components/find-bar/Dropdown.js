import BlockInstance from '../../lib/find-bar/BlockInstance';
import {
    renderWorkspaceBlockPreview,
    renderBlockTypePreview,
    beginPreviewBatch
} from '../../lib/block-preview/previewRenderer.js';

import Carousel from './Carousel';
import {getReactInternalKey} from './dom-utils';

const SVG_NS = 'http://www.w3.org/2000/svg';

/**
 * Horizontal room a preview row keeps free for the row padding and the meta column, in CSS
 * pixels. Includes slack for a scrollbar appearing once the result list grows.
 * @type {number}
 */
const PREVIEW_HORIZONTAL_INSET = 36;

/**
 * Fallback dropdown width, used before the dropdown has been laid out.
 * @type {number}
 */
const FALLBACK_DROPDOWN_WIDTH = 340;

/**
 * Largest scale a row preview is drawn at. The find bar keeps previews compact on purpose: a
 * row should never be much taller than a text row, whatever the window size.
 * @type {number}
 */
const PREVIEW_MAX_SCALE = 0.64;

/**
 * Tallest a row preview may be, in CSS pixels. Wide blocks that would be taller get scaled
 * down to fit this, so every preview row stays about the same height.
 * @type {number}
 */
const PREVIEW_MAX_HEIGHT = 26;

/**
 * Fixed height of every result row, in CSS pixels. A virtual list needs to know row positions
 * without measuring them, so the stylesheet pins rows to this height (see find-bar.css).
 * @type {number}
 */
const ROW_HEIGHT = 30;

/**
 * Vertical space a section takes before its first row: the group header and its margins.
 * Must match the header height and margins in find-bar.css.
 * @type {number}
 */
const HEADER_SPACE = 30;

/**
 * How many pixels beyond the visible part of the list stay laid out around it, so a fast scroll
 * does not show blank space before the next frame renders the rows that came in.
 * @type {number}
 */
const OVERSCAN = 180;

/**
 * Options passed to the shared preview renderer. A find bar row stands for one block, so its
 * editable text and number inputs show the toolbox palette's defaults instead of the values in
 * the project, and blocks that grow extra inputs (the extendable operators such as `and`, `or`,
 * `+`) are drawn in their palette shape. That keeps previews compact no matter how long the
 * typed text is or how many slots a block was expanded to, and the change stays inside the
 * find bar.
 * @type {object}
 */
const PREVIEW_RENDER_OPTIONS = {paletteInputDefaults: true, simplifyExtendable: true};


// Opcode -> scratch-blocks message key remapping for blocks whose opcode has
// underscores that the message table does not.
const operatorMap = {
    'OPERATORS_LETTER_OF': 'OPERATORS_LETTEROF',
    'OPERATORS_LETTERS_OF': 'OPERATORS_LETTERSOF',
    'OPERATORS_INDEX_OF': 'OPERATORS_INDEXOF',
    'OPERATORS_CHANGE_CASE': 'OPERATORS_CHANGECASE'
};

const normalizeType = type => {
    const upper = type.toUpperCase();
    if (upper.startsWith('OPERATOR')) {
        const mapped = 'OPERATORS' + upper.slice(8);
        return operatorMap[mapped] || mapped;
    }
    if (upper === 'SOUND_SETEFFECTTO') return 'SOUND_SETEFFECTO';
    const controlMap = {
        'CONTROL_WAIT_UNTIL': 'CONTROL_WAITUNTIL',
        'CONTROL_REPEAT_UNTIL': 'CONTROL_REPEATUNTIL',
        'CONTROL_FOR_EACH': 'CONTROL_FOREACH',
        'CONTROL_START_AS_CLONE': 'CONTROL_STARTASCLONE',
        'CONTROL_CREATE_CLONE_OF': 'CONTROL_CREATECLONEOF',
        'CONTROL_DELETE_THIS_CLONE': 'CONTROL_DELETETHISCLONE',
        'CONTROL_INCR_COUNTER': 'CONTROL_INCRCOUNTER',
        'CONTROL_CLEAR_COUNTER': 'CONTROL_CLEARCOUNTER',
        'CONTROL_ALL_AT_ONCE': 'CONTROL_ALLATONCE',
        'CONTROL_GET_COUNTER': 'CONTROL_COUNTER'
    };
    if (controlMap[upper]) return controlMap[upper];
    return upper;
};

const normalizeMessagePlaceholders = text => String(text).replace(/%\d+|%[snb]/g, '()');

/**
 * Order in which result groups are listed. The find bar sorts its rows by the same order,
 * so rows of one group always sit together under one header.
 * @type {Array.<string>}
 */
const GROUP_ORDER = ['block', 'custom', 'event', 'variable', 'list', 'costume', 'sound'];

const GROUP_LABEL_KEYS = {
    event: 'group-event',
    custom: 'group-custom',
    block: 'group-block',
    variable: 'group-variable',
    list: 'group-list',
    costume: 'group-costume',
    sound: 'group-sound'
};

/**
 * Entries that stand for a structural thing (an event hat, a custom block, a variable, ...)
 * rather than for one concrete block type. They are drawn as compact text rows, which keeps the
 * match highlighting and lets the list stay dense. Real blocks keep their rendered preview.
 * @type {Set.<string>}
 */
const TEXT_ROW_CLASSES = new Set([
    'costume', 'sound', 'var', 'VAR', 'list', 'LIST',
    'flag', 'receive', 'event'
]);

/**
 * Picks the group a row belongs to.
 * @param {object} proc The BlockItem behind the row.
 * @returns {string} One of {@link GROUP_ORDER}.
 */
const getGroupOf = proc => {
    if (!proc) return 'block';
    switch (proc.cls) {
    case 'flag':
    case 'receive':
    case 'event':
        return 'event';
    case 'define':
    case 'call':
    case 'procedures_return':
        return 'custom';
    case 'var':
    case 'VAR':
        return 'variable';
    case 'list':
    case 'LIST':
        return 'list';
    case 'costume':
        return 'costume';
    case 'sound':
        return 'sound';
    default:
        break;
    }
    return 'block';
};

/**
 * Appends highlighted text nodes for `length` characters starting at `matchIndex`.
 * @param {Node} container The element or fragment to append to.
 * @param {string} text The full text.
 * @param {number} matchIndex Where the match starts.
 * @param {number} matchLength How long the match is.
 */
const appendHighlight = (container, text, matchIndex, matchLength) => {
    if (matchIndex > 0) {
        container.appendChild(document.createTextNode(text.substring(0, matchIndex)));
    }
    const highlight = document.createElement('b');
    highlight.textContent = text.substr(matchIndex, matchLength);
    container.appendChild(highlight);
    if (matchIndex + matchLength < text.length) {
        container.appendChild(document.createTextNode(text.substr(matchIndex + matchLength)));
    }
};

export default class Dropdown {
    constructor ({ScratchBlocks, utils, vm, msg}) {
        this.ScratchBlocks = ScratchBlocks;
        this.utils = utils;
        this.vm = vm;
        this.msg = msg;

        this.el = null;
        this.items = [];
        this.selected = null;
        this.carousel = new Carousel(utils);
        this.sections = [];
        this.groupHeaders = [];
        this._renderedRows = [];
        this._visibleCount = 0;

        // Translated row labels, keyed by the message table they were produced with.
        this._nameCaches = new WeakMap();
        this._cachedVariableUses = new Map();
        this._cachedProcedureCalls = new Map();
        this._cachedEventCalls = new Map();
    }

    createDom () {
        this.el = document.createElement('ul');
        this.el.className = 'sa-find-dropdown';
        this.el.id = 'sa-find-dropdown';
        this.el.setAttribute('role', 'listbox');
        // Event delegation instead of one listener per item: big projects can
        // build hundreds of entries and individual listeners add up quickly.
        this.el.addEventListener('mousedown', e => {
            const li = e.target && e.target.closest ? e.target.closest('li.sa-find-item') : null;
            const row = li && li._findRow;
            if (row && row._owner === this) {
                this.onItemClick(row);
                e.preventDefault();
                return false;
            }
            return undefined;
        });
        // Rows are only materialised inside the viewport, so scrolling has to move the rendered
        // window. Throttled to one pass per frame.
        this.el.addEventListener('scroll', () => {
            if (this._scrollFrame) return;
            const run = () => {
                this._scrollFrame = null;
                this.renderWindow();
            };
            this._scrollFrame = typeof requestAnimationFrame === 'function' ?
                requestAnimationFrame(run) : null;
            if (!this._scrollFrame) run();
        }, {passive: true});
        return this.el;
    }

    inputKeyDown (e) {
        if (e.key === 'ArrowUp') {
            this.navigateFilter(-1);
            e.preventDefault();
            return;
        }

        if (e.key === 'ArrowDown') {
            this.navigateFilter(1);
            e.preventDefault();
            return;
        }

        if (e.key === 'Enter') {
            this.navigateFilter(e.shiftKey ? -1 : 1);
            e.preventDefault();
            return;
        }

        this.carousel.inputKeyDown(e);
    }

    navigateFilter (dir) {
        // Walk the model rows: off-screen rows have no DOM element and group headers are never
        // part of `items`.
        const visible = this.items.filter(row => row.visible);
        if (!visible.length) return;
        let index = visible.indexOf(this.selected);
        if (index === -1) {
            index = dir > 0 ? 0 : visible.length - 1;
        } else {
            index = (index + dir + visible.length) % visible.length;
        }
        const next = visible[index];
        this.ensureVisible(next);
        this.onItemClick(next);
    }

    /**
     * Scrolls the list just enough to bring a row into view, leaving room for the sticky group
     * header that would otherwise cover it.
     * @param {object} row The row to reveal.
     */
    ensureVisible (row) {
        if (!this.el || !row || !row.visible) return;
        const top = row._top || 0;
        const bottom = top + ROW_HEIGHT;
        const viewTop = this.el.scrollTop;
        const viewBottom = viewTop + this.el.clientHeight;
        if (top - HEADER_SPACE < viewTop) {
            this.el.scrollTop = Math.max(0, top - HEADER_SPACE);
        } else if (bottom > viewBottom) {
            this.el.scrollTop = bottom - this.el.clientHeight + 4;
        }
        // The row may just have entered the rendered window; make sure its element exists
        // before callers decorate it (selected state, carousel, ...).
        this.renderWindow();
    }

    /**
     * Scrolls a plain element (used for code search results, which are not grouped) into view.
     * @param {HTMLElement} el The element to reveal.
     */
    ensureElementVisible (el) {
        if (!this.el || !el) return;
        const top = el.offsetTop;
        const bottom = top + el.offsetHeight;
        const viewTop = this.el.scrollTop;
        const viewBottom = viewTop + this.el.clientHeight;
        if (top < viewTop) {
            this.el.scrollTop = Math.max(0, top);
        } else if (bottom > viewBottom) {
            this.el.scrollTop = bottom - this.el.clientHeight + 4;
        }
        this.renderWindow();
    }

    addItem (proc, messagesList, colours) {
        // Translating a block name costs a regex pass and several table lookups per row. The
        // result only depends on the opcode text and the message table, so cache it per table:
        // rebuilding a list on a project with thousands of rows then only allocates row objects.
        let nameCache = null;
        if (messagesList && typeof messagesList === 'object') {
            nameCache = this._nameCaches.get(messagesList);
            if (!nameCache) {
                nameCache = new Map();
                this._nameCaches.set(messagesList, nameCache);
            }
        }
        // Text-input entries can share their opcode text with a real block, so keep them apart.
        const cacheKey = proc.isTextInputEntry ? `t\u0000${proc.procCode}` : proc.procCode;
        let displayName = nameCache ? nameCache.get(cacheKey) : null;
        if (typeof displayName !== 'string') {
            displayName = this.translateProcCode(proc, messagesList);
            if (nameCache) nameCache.set(cacheKey, displayName);
        }
        const hasSources = proc.sourceNames && proc.sourceNames.length > 1;
        const name = normalizeType(proc.procCode);
        const colour = colours && (colours[proc.procCode] || colours[name]);

        // A row is a plain model object. Its DOM element is created lazily when the row scrolls
        // into the rendered window (see ensureRowEl), so a project with thousands of rows costs
        // almost no DOM nodes, layout or style work.
        const row = {
            data: proc,
            displayName,
            visible: true,
            isTextInputEntry: Boolean(proc.isTextInputEntry),
            isBlockPreview: false,
            previewState: null,
            labelState: null,
            labelPlain: false,
            el: null,
            labelEl: null,
            metaEl: null,
            colorId: this.getColorId(proc),
            colour: typeof colour === 'string' && colour ? colour : null,
            metaText: hasSources ? proc.sourceNames.join(' · ') : '',
            title: `${displayName || proc.procCode}${hasSources ? ` · ${proc.sourceNames.join(', ')}` : ''}`,
            index: this.items.length,
            _top: 0,
            _searchLower: null,
            _looseCi: null,
            _looseCs: null,
            _owner: this
        };
        this.items.push(row);
        return row;
    }

    /**
     * Creates (or returns) the element of a row. The element is cached on the row, so scrolling
     * away and back only moves it in and out of the list instead of rebuilding it.
     * @param {object} row The row model.
     * @returns {HTMLLIElement} The row element.
     */
    ensureRowEl (row) {
        if (row.el) return row.el;
        const el = document.createElement('li');
        el.className = 'sa-find-item';
        if (row.colorId) el.classList.add('sa-block-color', `sa-block-color-${row.colorId}`);
        if (row.colour) el.style.setProperty('--sa-find-row-color', row.colour);
        el.setAttribute('role', 'option');
        el.setAttribute('aria-selected', this.selected === row ? 'true' : 'false');
        el.id = `sa-find-option-${row.index}`;
        el.title = row.title;
        el._findRow = row;

        const label = document.createElement('span');
        label.className = 'sa-find-row-label';
        const meta = document.createElement('span');
        meta.className = 'sa-find-row-meta';
        meta.textContent = row.metaText;
        el.appendChild(label);
        el.appendChild(meta);

        row.el = el;
        row.labelEl = label;
        row.metaEl = meta;
        this.renderRowLabel(row);
        if (this.selected === row) el.classList.add('sel');
        return el;
    }

    /**
     * Maps a row to the category colour class it should use.
     * @param {object} proc The BlockItem describing the row.
     * @returns {string} The category id.
     */
    getColorId (proc) {
        const colorIds = {
            flag: 'events',
            receive: 'events',
            event: 'events',
            define: 'more',
            call: 'more',
            var: 'data',
            VAR: 'data',
            list: 'data-lists',
            LIST: 'data-lists',
            costume: 'looks',
            sound: 'sounds',
            block: 'more'
        };
        if (colorIds[proc.cls]) return colorIds[proc.cls];

        const code = String(proc.procCode || '').split('_', 1)[0];
        if (['motion', 'control', 'looks', 'event', 'sound', 'sensing',
            'data', 'pen', 'extensions', 'other'].includes(code)) {
            return code === 'sound' ? 'sounds' : code;
        }
        if (code === 'operator') return 'operators';
        return 'more';
    }

    /**
     * Re-reads source names from the BlockItems. Global search merges later rows into an
     * existing item, so the meta column has to be refreshed once the whole list is built.
     */
    refreshRowMeta () {
        for (const row of this.items) {
            const proc = row.data;
            if (!proc) continue;
            const names = proc.sourceNames || [];
            // Rows that were not merged across sprites still carry exactly the meta/title
            // addItem computed for them, so skip the string building for most of a large list.
            if (names.length < 2) continue;
            const metaText = names.join(' · ');
            row.metaText = metaText;
            row.title = `${row.displayName || proc.procCode} · ${names.join(', ')}`;
            if (row.metaEl && row.metaEl.textContent !== metaText) row.metaEl.textContent = metaText;
            if (row.el) row.el.title = row.title;
        }
    }

    /**
     * Paints a row's label from its current label state: plain text when there is no match
     * descriptor, otherwise the matched part highlighted.
     * @param {object} row The row model.
     */
    renderRowLabel (row) {
        const label = row.labelEl;
        if (!label || row.isBlockPreview) return;
        const state = row.labelState;
        if (!state) {
            if (row.labelPlain) return;
            label.textContent = row.displayName;
            row.labelPlain = true;
            return;
        }
        row.labelPlain = false;
        while (label.firstChild) label.removeChild(label.firstChild);
        if (typeof state.opcode === 'string') {
            label.appendChild(document.createTextNode(state.text));
            label.appendChild(document.createTextNode(' ('));
            const opcodeSpan = document.createElement('span');
            opcodeSpan.className = 'sa-find-opcode';
            appendHighlight(opcodeSpan, state.opcode, state.opcodeMatchIndex, state.opcodeMatchLength);
            label.appendChild(opcodeSpan);
            label.appendChild(document.createTextNode(')'));
        } else {
            appendHighlight(label, state.text, state.matchIndex, state.matchLength);
        }
    }

    /**
     * Stores a new label state on a row and updates its element when it already exists.
     * @param {object} row The row model.
     * @param {?object} state Null for plain text, otherwise the highlight descriptor.
     */
    refreshRowLabel (row, state) {
        row.labelState = state;
        if (row.el && !row.isBlockPreview) this.renderRowLabel(row);
    }

    /**
     * Wraps the rows of every group in their own section with a header on top.
     *
     * A header is sticky inside its section, not inside the whole list: that way it only sticks
     * while its own group is on screen and the next section pushes it out. Sticky headers that
     * are direct children of the scroll container would all pile up at the top edge and overlap
     * each other. Rows stay in {@link items}, headers are kept apart so filtering and keyboard
     * navigation never touch them.
     */
    buildGroups () {
        this.clearGroups();
        if (!this.items.length) return;

        const sectionsByGroup = new Map();
        for (const row of this.items) {
            const group = getGroupOf(row.data);
            let section = sectionsByGroup.get(group);
            if (!section) {
                const el = document.createElement('li');
                el.className = 'sa-find-section';
                el.setAttribute('role', 'presentation');
                el.setAttribute('data-group', group);

                const headerEl = document.createElement('div');
                headerEl.className = 'sa-find-group';
                headerEl.setAttribute('role', 'presentation');
                headerEl.setAttribute('data-group', group);

                const label = document.createElement('span');
                label.className = 'sa-find-group-label';
                label.textContent = this.msg(GROUP_LABEL_KEYS[group] || GROUP_LABEL_KEYS.block);

                const count = document.createElement('span');
                count.className = 'sa-find-group-count';
                count.textContent = '0';

                headerEl.appendChild(label);
                headerEl.appendChild(count);

                const list = document.createElement('ul');
                list.className = 'sa-find-section-list';
                list.setAttribute('role', 'presentation');

                el.appendChild(headerEl);
                el.appendChild(list);
                this.el.appendChild(el);

                section = {
                    el,
                    list,
                    header: {el: headerEl, group, countEl: count, items: []},
                    rows: [],
                    visibleRows: [],
                    version: 0,
                    _a: -1,
                    _b: -1,
                    top: 0,
                    rowsTop: 0
                };
                sectionsByGroup.set(group, section);
                this.sections.push(section);
                this.groupHeaders.push(section.header);
            }
            section.rows.push(row);
            section.header.items.push(row);
        }
    }

    /**
     * Recomputes row positions and group headers from the rows' visibility, then renders the
     * visible window.
     * @returns {number} How many rows are visible.
     */
    updateGroups () {
        this.syncLayout();
        this.renderWindow();
        let count = 0;
        for (const row of this.items) {
            if (row.visible) count++;
        }
        this._visibleCount = count;
        return count;
    }

    /**
     * Recomputes the virtual layout: each section's offset and every visible row's top position.
     * Uses fixed row and header heights (see find-bar.css) so positions are known without
     * measuring the DOM.
     */
    syncLayout () {
        let cursor = 0;
        for (const sec of this.sections) {
            const visibleRows = [];
            for (const row of sec.rows) {
                if (row.visible) visibleRows.push(row);
            }
            sec.visibleRows = visibleRows;
            sec.version++;
            sec._a = -1;
            sec._b = -1;
            if (!visibleRows.length) {
                sec.el.style.display = 'none';
                sec.header.countEl.textContent = '0';
                if (sec.list.firstChild) sec.list.textContent = '';
                continue;
            }
            sec.el.style.display = '';
            sec.header.countEl.textContent = String(visibleRows.length);
            sec.top = cursor;
            sec.rowsTop = cursor + HEADER_SPACE;
            for (let i = 0; i < visibleRows.length; i++) {
                visibleRows[i]._top = sec.rowsTop + (i * ROW_HEIGHT);
            }
            cursor = sec.rowsTop + (visibleRows.length * ROW_HEIGHT);
        }
        this._totalHeight = cursor;
    }

    /**
     * Keeps only the rows inside (or just around) the viewport in the document. Rows outside
     * the window are represented by padding on the section list, so scrolling height stays
     * exact while the number of laid-out rows stays small however long the list is.
     */
    renderWindow () {
        if (!this.el) return;
        const viewTop = this.el.scrollTop || 0;
        const viewHeight = this.el.clientHeight || 0;
        const windowTop = viewTop - OVERSCAN;
        const windowBottom = viewTop + viewHeight + OVERSCAN;
        const rendered = [];

        for (const sec of this.sections) {
            const rows = sec.visibleRows;
            if (!rows || !rows.length) continue;
            const n = rows.length;
            const rowsTop = sec.rowsTop;
            let a = Math.floor((windowTop - rowsTop) / ROW_HEIGHT);
            if (a < 0) a = 0;
            if (a > n) a = n;
            let b = Math.ceil((windowBottom - rowsTop) / ROW_HEIGHT);
            if (b < a) b = a;
            if (b > n) b = n;

            if (sec._a === a && sec._b === b && sec._version === sec.version) {
                for (let i = a; i < b; i++) rendered.push(rows[i]);
                continue;
            }
            sec._a = a;
            sec._b = b;
            sec._version = sec.version;

            const list = sec.list;
            while (list.firstChild) list.removeChild(list.firstChild);
            list.style.paddingTop = `${a * ROW_HEIGHT}px`;
            list.style.paddingBottom = `${(n - b) * ROW_HEIGHT}px`;
            if (b > a) {
                const fragment = document.createDocumentFragment();
                for (let i = a; i < b; i++) {
                    const row = rows[i];
                    rendered.push(row);
                    fragment.appendChild(this.ensureRowEl(row));
                }
                list.appendChild(fragment);
            }
        }
        this._renderedRows = rendered;
        this.renderPreviewsForVisible();
    }

    /**
     * Turns one row into the block it refers to, if it can be. Rows that can not be drawn as a
     * block keep their text; each row is only ever attempted once.
     * @param {object} row The row model.
     * @returns {boolean} True when the row now shows a rendered block.
     */
    renderPreview (row) {
        if (!row || row.previewState) return Boolean(row && row.isBlockPreview);
        const proc = row.data;
        if (!proc || proc.isTextInputEntry) {
            row.previewState = 'text';
            return false;
        }
        // Structural entries (events, custom blocks, variables, lists, assets) read better and
        // stay searchable as compact text rows.
        if (TEXT_ROW_CLASSES.has(proc.cls)) {
            row.previewState = 'text';
            return false;
        }

        row.previewState = 'rendering';
        row.isBlockPreview = this.buildBlockPreview(row, proc);
        row.previewState = row.isBlockPreview ? 'block' : 'text';
        return row.isBlockPreview;
    }

    /**
     * Builds the previews of the rows that are actually visible. `renderWindow` already attached
     * only a small window, so this is bounded no matter how many rows the list holds.
     */
    renderPreviewsForVisible () {
        if (!this.el || !this._renderedRows.length) return;
        const viewTop = this.el.scrollTop || 0;
        const viewHeight = this.el.clientHeight || 0;
        const pending = [];
        for (const row of this._renderedRows) {
            if (row.previewState || !row.visible) continue;
            if (row._top + ROW_HEIGHT < viewTop - 40 || row._top > viewTop + viewHeight + 40) continue;
            pending.push(row);
        }
        if (!pending.length) return;

        this._previewWidth = this.el.clientWidth || 0;
        const endBatch = beginPreviewBatch(this.ScratchBlocks);
        try {
            for (const row of pending) {
                this.renderPreview(row);
            }
        } finally {
            endBatch();
            this._previewWidth = 0;
        }
    }

    /**
     * Draws the row as the real block it refers to.
     * @param {object} row The row being built.
     * @param {object} proc The BlockItem describing the row.
     * @returns {boolean} True when the row now shows a rendered block.
     */
    buildBlockPreview (row, proc) {
        const workspace = this.utils.getWorkspace() || this.ScratchBlocks.getMainWorkspace();

        // The block this row stands for, when the editor still has it rendered. Variables and
        // lists are indexed by their own id, which never belongs to a block, so they have none
        // and are built from their data instead.
        let block = null;
        if (typeof proc.labelID === 'string' && proc.labelID &&
            workspace && typeof workspace.getBlockById === 'function') {
            block = workspace.getBlockById(proc.labelID);
            if (block && typeof block.isShadow === 'function' && block.isShadow()) block = null;
        }

        // Nothing to clone: either a script the editor has unloaded because it sits off screen,
        // or an entry that stands for a variable or a list. Both are still drawn as the block
        // they refer to, built from the block's own data.
        const data = block ? null : this.getBlockDataForPreview(proc);
        if (!block && !data) return false;

        const label = row.labelEl;
        if (!label) return false;

        const svg = document.createElementNS(SVG_NS, 'svg');
        svg.setAttribute('class', 'sa-find-block-preview');
        svg.setAttribute('aria-hidden', 'true');
        svg.setAttribute('focusable', 'false');

        // The row is already in the dropdown, so the preview can be measured as soon as it is
        // attached. The text row it was built from stays until the block is known to work, so a
        // preview that can not be rendered simply leaves the row as it was.
        label.appendChild(svg);

        const rendered = block ?
            renderWorkspaceBlockPreview(block, svg, this.ScratchBlocks, PREVIEW_RENDER_OPTIONS) :
            renderBlockTypePreview(
                data.type, data.fields, svg, this.ScratchBlocks, data.mutation, PREVIEW_RENDER_OPTIONS
            );

        if (!rendered) {
            label.removeChild(svg);
            return false;
        }

        // The block replaces the text the row showed until now.
        while (label.firstChild) label.removeChild(label.firstChild);
        label.appendChild(svg);

        const scale = this.getBlockPreviewScale(rendered.width, rendered.height);
        // The viewBox is what scales the block. It also keeps a block intact when a narrow row
        // shrinks it, because the contents are scaled to fit instead of being clipped.
        svg.setAttribute('viewBox', `0 0 ${rendered.width} ${rendered.height}`);
        svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
        svg.setAttribute('width', `${Math.ceil(rendered.width * scale)}`);
        svg.setAttribute('height', `${Math.ceil(rendered.height * scale)}`);

        row.isBlockPreview = true;
        row.labelPlain = false;
        if (row.el) row.el.classList.add('sa-find-block-row');
        // The block already reads as its own name, but screen readers still need the text the
        // row used to show; the visible title was set when the row was built.
        return true;
    }

    /**
     * Removes every group section from the list.
     */
    clearGroups () {
        for (const sec of this.sections) {
            if (sec.el.parentNode) sec.el.parentNode.removeChild(sec.el);
        }
        this.sections = [];
        this.groupHeaders = [];
        this._renderedRows = [];
    }

    /**
     * Describes the block a row should be drawn as, for the rows that have no rendered block to
     * clone: scripts the editor has unloaded, and the entries that stand for a variable or a
     * list rather than for one block in a script.
     * @param {object} proc The BlockItem describing the row.
     * @returns {?{type: string, fields: ?object}} The block type and the field values to write
     *   onto it, or null when the row has no block to draw.
     */
    getBlockDataForPreview (proc) {
        if (proc.cls === 'var' || proc.cls === 'VAR') {
            if (!proc.variableName) return null;
            return {type: 'data_variable', fields: {VARIABLE: proc.variableName}};
        }
        if (proc.cls === 'list' || proc.cls === 'LIST') {
            if (!proc.variableName) return null;
            return {type: 'data_listcontents', fields: {LIST: proc.variableName}};
        }
        // Custom blocks (define / call) need their mutation to draw the signature and argument
        // slots. It is kept from the VM block when the workspace has not rendered the script.
        if (proc.cls === 'define' || proc.cls === 'call') {
            if (!proc.procMutation) return null;
            return {
                type: proc.cls === 'define' ? 'procedures_definition' : 'procedures_call',
                fields: null,
                mutation: proc.procMutation
            };
        }
        if (!proc.opcode || typeof proc.opcode !== 'string') return null;
        return {type: proc.opcode, fields: proc.vmFields || null};
    }

    /**
     * The scale previews are drawn at: compact and bounded by both the row height and the list
     * width, so every preview row stays roughly the same height.
     * @param {number} width The width of the block in unscaled block units.
     * @param {number} height The height of the block in unscaled block units.
     * @returns {number} The scale to apply.
     */
    getBlockPreviewScale (width, height) {
        let scale = PREVIEW_MAX_SCALE;
        if (height > 0) {
            scale = Math.min(scale, PREVIEW_MAX_HEIGHT / height);
        }

        // Reading the list's width here would force a layout for every row that is built, so the
        // batch that builds them reads it once and leaves it on the instance.
        const listWidth = this._previewWidth || (this.el && this.el.clientWidth) || 0;
        let available = listWidth > 0 ? listWidth - PREVIEW_HORIZONTAL_INSET : FALLBACK_DROPDOWN_WIDTH;
        if (!(available > 0)) available = FALLBACK_DROPDOWN_WIDTH;

        if (width > 0 && (width * scale) > available) {
            scale = available / width;
        }
        return scale;
    }

    /**
     * Resolve the translated name shown for a search result.
     * The translated block JSON is looked up by the raw opcode first and only then by the name
     * scratch-blocks messages use, so an extension block whose opcode merely looks like a core
     * one (anything starting with "operator", for instance) keeps its own name instead of being
     * answered with the core block's. ScratchBlocks.Msg is the fallback for the core blocks,
     * whose message names differ from their opcodes.
     * @param {string} name An opcode, raw or as a scratch-blocks message key.
     * @param {Array} messagesList - [ScratchBlocks.Msg, translatedBlockJson].
     * @returns {?string} The translated name, or null when there is none.
     */
    translateBlockName (name, messagesList) {
        if (!name) return null;
        const normalized = normalizeType(name);
        return messagesList[1][name] ||
            messagesList[1][normalized] ||
            messagesList[0][name] ||
            messagesList[0][normalized] ||
            null;
    }

    /**
     * Compute the display name of a search result.
     * @param {object} proc - the BlockItem being rendered.
     * @param {Array} messagesList - [ScratchBlocks.Msg, translatedBlockJson].
     * @returns {string} the translated (or fallback) display text.
     */
    translateProcCode (proc, messagesList) {
        const procCode = proc.procCode;

        if (proc.isTextInputEntry) {
            // Entries look like "motion_movesteps: 10". Translate the opcode
            // prefix and keep the user-entered value, so the row shows the
            // localized block name instead of the raw English opcode.
            const colonIndex = procCode.indexOf(':');
            if (colonIndex !== -1) {
                const opcodePart = procCode.substring(0, colonIndex).trim();
                const valuePart = procCode.substring(colonIndex + 1).trim();
                const translated = this.translateBlockName(opcodePart, messagesList);
                if (translated) {
                    return normalizeMessagePlaceholders(`${translated}: ${valuePart}`);
                }
            }
        }

        if (normalizeType(procCode) === 'CONTROL_IF_ELSE') {
            return normalizeMessagePlaceholders(
                normalizeMessagePlaceholders(this.translateBlockName('control_if', messagesList)) + ' %2 ' +
                normalizeMessagePlaceholders(this.translateBlockName('control_else', messagesList)) + ' %3 '
            );
        }

        return normalizeMessagePlaceholders(this.translateBlockName(procCode, messagesList) || procCode);
    }

    onItemClick (row, instanceBlock) {
        if (this.selected && this.selected !== row) {
            if (this.selected.el) {
                this.selected.el.classList.remove('sel');
                this.selected.el.setAttribute('aria-selected', 'false');
            }
            this.selected = null;
        }
        if (this.selected !== row) {
            if (row.el) {
                row.el.classList.add('sel');
                row.el.setAttribute('aria-selected', 'true');
            }
            this.selected = row;
        }

        this.navigateToBlock(row, instanceBlock);
    }

    navigateToBlock (row, instanceBlock) {
        // The carousel is a DOM widget that lives inside the row's list item. Rows are plain
        // model objects in the virtual list, so resolve the element (materialising the row if
        // needed) instead of handing the model to Carousel.
        const item = row.el || this.ensureRowEl(row);
        const cls = row.data.cls;
        if (cls === 'costume' || cls === 'sound') {
            const assetPanel = document.querySelector('[class^=asset-panel_wrapper]');
            if (assetPanel) {
                const reactKey = getReactInternalKey(assetPanel);
                const reactInstance = reactKey ? assetPanel[reactKey] : null;
                const reactProps = reactInstance?.child?.stateNode?.props;
                if (reactProps && typeof reactProps.onItemClick === 'function') {
                    const assetIndex = row.data.y;
                    reactProps.onItemClick(assetIndex);
                    const selectorList = assetPanel.firstChild?.firstChild;
                    const assetRow = selectorList?.children?.[assetIndex];
                    if (assetRow && typeof assetRow.scrollIntoView === 'function') {
                        assetRow.scrollIntoView({behavior: 'auto', block: 'center', inline: 'start'});
                    }
                    const wrapper = assetPanel.closest('div[class*=gui_flex-wrapper]');
                    if (wrapper) wrapper.scrollTop = 0;
                }
            }
            return;
        }

        if (cls === 'var' || cls === 'VAR' || cls === 'list' || cls === 'LIST') {
            // Global variables are searched across every target; local ones in
            // the target they belong to.
            const searchAll = cls === 'VAR' || cls === 'LIST';
            const blocks = this.getVariableUsesById(
                row.data.labelID, searchAll ? null : row.data.targetId, searchAll
            );
            this.carousel.build(item, blocks, instanceBlock);
            return;
        }

        if (cls === 'define') {
            const blocks = this.getCallsToProcedureById(row.data.labelID, row.data.targetId);
            this.carousel.build(item, blocks, instanceBlock);
            return;
        }

        if (cls === 'receive') {
            const blocks = this.getCallsToEventsByName(row.data.eventName);
            if (!instanceBlock) {
                const currentTargetID = this.utils.getEditingTarget().id;
                for (const block of blocks) {
                    if (block.targetId === currentTargetID) {
                        instanceBlock = block;
                        break;
                    }
                }
            }
            this.carousel.build(item, blocks, instanceBlock);
            return;
        }

        if (row.data.clones) {
            // The first entry stands for the row's own target; clones carry
            // {targetId, id} — global search merges the same block across sprites
            // into one row, and the carousel cycles through the sprites.
            const blocks = [row.data.labelID, ...row.data.clones].map(entry => {
                const targetId = typeof entry === 'object' && entry !== null ? entry.targetId : null;
                const blockId = typeof entry === 'object' && entry !== null ? entry.id : entry;
                return targetId ?
                    new BlockInstance({id: targetId}, {id: blockId}) :
                    {id: blockId};
            });
            this.carousel.build(item, blocks, instanceBlock);
            return;
        }

        // A result from another target: switch to it first, then scroll. The
        // switch re-renders the workspace asynchronously, so wait for it to
        // settle before looking the block up.
        if (row.data.targetId && row.data.targetId !== this.utils.getEditingTarget().id) {
            this.scrollToTargetBlock(row.data.targetId, row.data.labelID);
            this.carousel.remove();
            return;
        }

        this.utils.scrollBlockIntoView(row.data.labelID);
        this.carousel.remove();
    }

    /**
     * Switches to another target and scrolls to one of its blocks once the
     * switch has settled.
     * @param {string} targetId The target to switch to.
     * @param {string} blockId The block to scroll to.
     */
    scrollToTargetBlock (targetId, blockId) {
        this.utils.setEditingTarget(targetId);
        const attempt = tries => {
            const current = this.utils.getEditingTarget();
            if ((current && current.id === targetId) || tries <= 0) {
                this.utils.scrollBlockIntoView(new BlockInstance({id: targetId}, {id: blockId}));
                return;
            }
            setTimeout(() => attempt(tries - 1), 50);
        };
        attempt(10);
    }

    getVariableUsesById (id, targetId = null, searchAll = false) {
        const scope = searchAll ? 'all' : (targetId || 'current');
        const key = `${scope}:${id}`;
        if (this._cachedVariableUses.has(key)) {
            return this._cachedVariableUses.get(key);
        }

        const uses = [];
        const targets = searchAll ?
            this.vm.runtime.targets.filter(t => t.isOriginal) :
            [targetId ? this.vm.runtime.getTargetById(targetId) : this.utils.getEditingTarget()];
        for (const target of targets) {
            if (!target) continue;
            const blocks = target.blocks && target.blocks._blocks;
            if (!blocks) continue;
            for (const blockId of Object.keys(blocks)) {
                const block = blocks[blockId];
                const fields = block.fields;
                if (!fields) continue;
                for (const name of Object.keys(fields)) {
                    if (fields[name].id === id) {
                        uses.push(new BlockInstance(target, block));
                        break;
                    }
                }
            }
        }

        this._cachedVariableUses.set(key, uses);
        return uses;
    }

    getCallsToProcedureById (id, targetId = null) {
        const key = `${targetId || 'current'}:${id}`;
        if (this._cachedProcedureCalls.has(key)) {
            return this._cachedProcedureCalls.get(key);
        }

        const uses = [];
        const target = (targetId && this.vm.runtime.getTargetById(targetId)) ||
            this.utils.getEditingTarget();
        const blocks = target && target.blocks && target.blocks._blocks;
        const def = blocks && blocks[id];
        if (def) {
            uses.push(new BlockInstance(target, def));
            const protoId = def.inputs && def.inputs.custom_block && def.inputs.custom_block.block;
            const proto = protoId && blocks[protoId];
            const procCode = proto && proto.mutation && proto.mutation.proccode;
            if (procCode) {
                for (const blockId of Object.keys(blocks)) {
                    const block = blocks[blockId];
                    if (
                        block.opcode === 'procedures_call' &&
                        block.mutation && block.mutation.proccode === procCode
                    ) {
                        uses.push(new BlockInstance(target, block));
                    }
                }
            }
        }

        this._cachedProcedureCalls.set(key, uses);
        return uses;
    }

    getCallsToEventsByName (name) {
        if (this._cachedEventCalls.has(name)) {
            return this._cachedEventCalls.get(name);
        }

        const uses = [];
        const targets = this.vm.runtime.targets;

        for (const target of targets) {
            if (!target.isOriginal) continue;
            const blocks = target.blocks;
            if (!blocks._blocks) continue;

            for (const id of Object.keys(blocks._blocks)) {
                const block = blocks._blocks[id];
                if (
                    block.opcode === 'event_whenbroadcastreceived' &&
                    block.fields.BROADCAST_OPTION.value === name
                ) {
                    uses.push(new BlockInstance(target, block));
                } else if (block.opcode === 'event_broadcast' || block.opcode === 'event_broadcastandwait') {
                    const broadcastInputBlockId = block.inputs.BROADCAST_INPUT.block;
                    const broadcastInputBlock = blocks._blocks[broadcastInputBlockId];
                    if (broadcastInputBlock) {
                        const eventName = broadcastInputBlock.opcode === 'event_broadcast_menu' ?
                            broadcastInputBlock.fields.BROADCAST_OPTION.value :
                            this.msg('complex-broadcast');
                        if (eventName === name) {
                            uses.push(new BlockInstance(target, block));
                        }
                    }
                }
            }
        }

        this._cachedEventCalls.set(name, uses);
        return uses;
    }

    empty () {
        this.clearGroups();
        if (this.el) this.el.textContent = '';
        this.items = [];
        this.selected = null;
        this._renderedRows = [];
        this._visibleCount = 0;
        this._cachedVariableUses.clear();
        this._cachedProcedureCalls.clear();
        this._cachedEventCalls.clear();
    }
}

export {GROUP_ORDER, getGroupOf};
