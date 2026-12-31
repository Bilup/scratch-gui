import BlockItem from '../../lib/find-bar/BlockItem';
import {getItem as getStorageItem} from '../../lib/utils/safe-storage.js';
import {getCodeSearch, setFindBarApi} from '../../lib/find-bar/api';

import Dropdown, {GROUP_ORDER, getGroupOf} from './Dropdown';

// Opcode -> scratch-blocks message key remapping for blocks whose opcode has
// underscores that the message table does not.
const operatorMap = {
    'OPERATORS_LETTER_OF': 'OPERATORS_LETTEROF',
    'OPERATORS_LETTERS_OF': 'OPERATORS_LETTERSOF',
    'OPERATORS_INDEX_OF': 'OPERATORS_INDEXOF',
    'OPERATORS_CHANGE_CASE': 'OPERATORS_CHANGECASE'
};

/**
 * Custom-block blocks (definition, prototype, call) and argument reporters keep their name in
 * fields, but those fields are not user-typed values: the define/call rows already search the
 * procedure name, and listing "procedures_call: <name>" as an extra text entry only looked like
 * a broken duplicate.
 * @param {string} type The block opcode.
 * @returns {boolean} True for procedure/argument-reporter blocks.
 */
const isStructuralBlock = type => (
    typeof type === 'string' &&
    (type.startsWith('procedures_') || type.startsWith('argument_reporter'))
);

// Matches the .sa-find-panel exit animation in find-bar.css (0.12s); a little slack so the
// panel is only hidden again after the fade out has finished.
const PANEL_CLOSE_MS = 140;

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

const getMessages = (ScratchBlocks, blockJson) => [
    ScratchBlocks.Msg,
    Object.fromEntries(
        blockJson.flatMap(b => {
            if (!b || typeof b.type !== 'string') return [];
            const normalizedType = normalizeType(b.type);
            const messages = [];
            let i = 0;
            while (b[`message${i}`] !== undefined) {
                messages.push(b[`message${i}`]);
                i++;
            }
            if (messages.length === 0) return [];

            let text = messages.join(' ');

            // Extension blocks that render an icon (pen, music, ...) have their
            // message prefixed with "%1 %2" placeholders mapping to the icon and
            // a vertical separator. Strip them so the real translated text is
            // left over, otherwise the search results would show "() ()text".
            if (b.args0 && b.args0[0] && b.args0[0].type === 'field_image') {
                text = text.replace(/^\s*%\d+(?:\s*%\d+)*/, '').trim();
            }

            if (!text) return [];

            // Keyed by the raw opcode as well as by the name scratch-blocks messages use. An
            // extension block whose opcode only resembles a core one ("operator_..." would be
            // normalised to "OPERATORS_...") then still resolves to its own name instead of
            // being answered with the core block's.
            const entries = [];
            if (b.type !== normalizedType) entries.push([b.type, text]);
            entries.push([normalizedType, text]);
            return entries;
        })
    )
];

const getColours = blockJson => {
    const colours = {};
    for (const b of blockJson) {
        if (!b || typeof b.type !== 'string') continue;
        colours[b.type] = b.colour;
        colours[normalizeType(b.type)] = b.colour;
    }
    return colours;
};

/**
 * Builds a loose copy of a searchable text with placeholder markers "()" and
 * whitespace removed, so "移动步" still matches the displayed "移动 () 步"
 * (and "move steps" matches "move () steps"). `map` maps each character of the
 * loose copy back to its index in the original text, for highlighting.
 * @param {string} text The text to normalise.
 * @param {boolean} caseSensitive Whether to keep the original casing.
 * @returns {{loose: string, map: Array.<number>}} The loose text and index map.
 */
const buildLooseText = (text, caseSensitive) => {
    let loose = '';
    const map = [];
    for (let i = 0; i < text.length; i++) {
        const ch = text[i];
        if (ch === '(' && text[i + 1] === ')') {
            i++;
            continue;
        }
        if (/\s/.test(ch)) continue;
        loose += caseSensitive ? ch : ch.toLowerCase();
        map.push(i);
    }
    return {loose, map};
};

export default class FindBarController {
    constructor ({ScratchBlocks, utils, vm, msg, msgAny, inputClassName, activeTabIndexRef, isPlayerOnlyRef}) {
        this.ScratchBlocks = ScratchBlocks;
        this.utils = utils;
        this.vm = vm;
        this.msg = msg;
        this.msgAny = msgAny;
        this.inputClassName = inputClassName;
        this.activeTabIndexRef = activeTabIndexRef;
        this.isPlayerOnlyRef = isPlayerOnlyRef;

        this.prevValue = '';

        this.currentResults = [];
        this.currentResultIndex = -1;

        this.isRegexMode = false;
        this.isCaseSensitive = getStorageItem('sa-find-case-sensitive') === '1';
        this.isSearchAllSprites = getStorageItem('sa-find-all-sprites') === '1';

        this.findBarOuter = null;
        this.findWrapper = null;
        this.findInput = null;
        this.codeResults = [];
        this.codeIndex = 0;
        this.codeSearchToken = 0;
        this.dropdownOut = null;
        this.dropdown = new Dropdown({ScratchBlocks, utils, vm, msg});
        this.searchControls = null;

        this._onDocumentKeyDown = e => this.eventKeyDown(e);
        document.addEventListener('keydown', this._onDocumentKeyDown, true);

        this._onDocumentPointerDown = e => {
            if (!this.findBarOuter || !this.findBarOuter.classList.contains('mw-find-expanded')) return;
            if (this.findBarOuter.contains(e.target)) return;
            this.collapseMobileSearch();
        };
        document.addEventListener('pointerdown', this._onDocumentPointerDown, true);

        this._cachedScratchBlocks = null;
        this._cachedScratchCostumes = null;
        this._cachedScratchSounds = null;
        this._cachedColours = null;
        this._cachedMessages = null;
        this._debounceTimer = null;
        this._panelCloseTimer = null;
        this._searchChunkRaf = null;

        // Identifies which data the rows currently in the dropdown were built from. While it
        // stays the same the existing DOM is reused instead of rebuilding every row on focus.
        this._cacheGeneration = 0;
        this._builtSignature = null;
        // What the current rows show: 'all', 'search', 'focus' or 'code'.
        this._listView = null;

        this._invalidateOnVmChange = () => this._invalidateCache();
        this.vm.on('PROJECT_CHANGED', this._invalidateOnVmChange);
        this.vm.on('workspaceUpdate', this._invalidateOnVmChange);
    }

    get workspace () {
        return this.ScratchBlocks.getMainWorkspace();
    }

    _debounce (func, delay) {
        if (this._debounceTimer) {
            clearTimeout(this._debounceTimer);
        }
        this._debounceTimer = setTimeout(func, delay);
    }

    _invalidateCache () {
        this._cacheGeneration++;
        this._cachedScratchBlocks = null;
        this._cachedScratchCostumes = null;
        this._cachedScratchSounds = null;
        this._cachedColours = null;
        this._cachedMessages = null;
    }

    createDom (root) {
        if (this.findBarOuter) return;

        this.findBarContainer = document.createElement('li');
        this.findBarContainer.className = 'mw-native-find-bar-container';
        this.findBarContainer.setAttribute('role', 'presentation');
        root.appendChild(this.findBarContainer);

        this.findBarOuter = document.createElement('div');
        this.findBarOuter.className = 'sa-find-bar mw-native-find-bar';
        this.findBarContainer.appendChild(this.findBarOuter);

        this.findWrapper = this.findBarOuter.appendChild(document.createElement('span'));
        this.findWrapper.className = 'sa-find-wrapper';

        this.searchIcon = this.findWrapper.appendChild(document.createElement('span'));
        this.searchIcon.className = 'sa-find-icon';
        this.searchIcon.setAttribute('aria-hidden', 'true');
        this.searchIcon.innerHTML = `
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" focusable="false">
                <circle cx="11" cy="11" r="7" stroke="currentColor" stroke-width="2"/>
                <path d="M21 21l-4.3-4.3" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
            </svg>
        `;

        this.searchIcon.addEventListener('click', () => {
            if (this.findBarOuter.classList.contains('mw-find-expanded')) {
                this.collapseMobileSearch();
            } else {
                this.findBarOuter.classList.add('mw-find-expanded');
                if (this.findInput) this.findInput.focus();
            }
        });

        this.dropdownOut = this.findWrapper.appendChild(document.createElement('label'));
        this.dropdownOut.className = 'sa-find-dropdown-out';

        const inputWrap = this.dropdownOut.appendChild(document.createElement('span'));
        inputWrap.className = 'sa-find-input-wrap';

        this.findInput = inputWrap.appendChild(document.createElement('input'));
        this.findInput.className = `${this.inputClassName} sa-find-input`;
        this.findInput.id = 'sa-find-input';
        this.findInput.type = 'search';
        this.findInput.placeholder = this.msg('find-placeholder');
        this.findInput.autocomplete = 'off';
        this.findInput.setAttribute('role', 'combobox');
        this.findInput.setAttribute('aria-label', this.findInput.placeholder);
        this.findInput.setAttribute('aria-autocomplete', 'list');
        this.findInput.setAttribute('aria-expanded', 'false');
        this.findInput.setAttribute('aria-controls', 'sa-find-dropdown');

        // Everything the panel shows sits inside one surface: the result list, the empty state
        // and the slim footer. That keeps the panel as small as the results need it to be.
        this.panel = this.dropdownOut.appendChild(document.createElement('div'));
        this.panel.className = 'sa-find-panel';

        this.panel.appendChild(this.dropdown.createDom());

        this.emptyState = this.panel.appendChild(document.createElement('div'));
        this.emptyState.className = 'sa-find-empty';
        this.emptyState.hidden = true;
        this.emptyState.innerHTML = `
            <svg width="26" height="26" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" focusable="false" aria-hidden="true">
                <circle cx="11" cy="11" r="6.5" stroke="currentColor" stroke-width="1.6" stroke-dasharray="3 2.4"/>
                <path d="M20.5 20.5l-4-4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>
            </svg>
        `;
        this.emptyTitle = this.emptyState.appendChild(document.createElement('span'));
        this.emptyTitle.className = 'sa-find-empty-title';
        this.emptyTitle.textContent = this.msg('no-results');
        this.emptyHint = this.emptyState.appendChild(document.createElement('span'));
        this.emptyHint.className = 'sa-find-empty-hint';
        this.emptyHint.textContent = this.msg('no-results-hint');

        this.footer = this.panel.appendChild(document.createElement('div'));
        this.footer.className = 'sa-find-footer';
        this.footer.hidden = true;
        this.resultCount = this.footer.appendChild(document.createElement('span'));
        this.resultCount.className = 'sa-find-footer-count';
        const hints = this.footer.appendChild(document.createElement('span'));
        hints.className = 'sa-find-footer-hints';
        hints.textContent = this.msg('hints');

        this.searchControls = this.findBarOuter.appendChild(document.createElement('div'));
        this.searchControls.className = 'sa-hidden-modifiers';

        this.caseToggle = this.searchControls.appendChild(document.createElement('button'));
        this.caseToggle.className = `sa-find-toggle${this.isCaseSensitive ? ' sa-find-toggle-active' : ''}`;
        this.caseToggle.textContent = 'Aa';
        this.caseToggle.title = this.msg('case-sensitive');
        this.caseToggle.type = 'button';
        this.caseToggle.setAttribute('aria-pressed', `${this.isCaseSensitive}`);
        this.caseToggle.addEventListener('click', e => {
            e.preventDefault();
            this.toggleCaseSensitive();
            this.findInput.focus();
        });

        this.regexToggle = this.searchControls.appendChild(document.createElement('button'));
        this.regexToggle.className = `sa-find-toggle${this.isRegexMode ? ' sa-find-toggle-active' : ''}`;
        this.regexToggle.textContent = '.*';
        this.regexToggle.title = this.msg('regex-mode');
        this.regexToggle.type = 'button';
        this.regexToggle.setAttribute('aria-pressed', `${this.isRegexMode}`);
        this.regexToggle.addEventListener('click', e => {
            e.preventDefault();
            this.toggleRegexMode();
            this.findInput.focus();
        });

        this.allSpritesToggle = this.searchControls.appendChild(document.createElement('button'));
        this.allSpritesToggle.className = `sa-find-toggle${this.isSearchAllSprites ? ' sa-find-toggle-active' : ''}`;
        this.allSpritesToggle.title = this.msg('global-search');
        this.allSpritesToggle.type = 'button';
        this.allSpritesToggle.setAttribute('aria-pressed', `${this.isSearchAllSprites}`);
        this.allSpritesToggle.innerHTML = `
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" focusable="false" aria-hidden="true">
                <circle cx="12" cy="12" r="10" stroke="currentColor" stroke-width="2"/>
                <ellipse cx="12" cy="12" rx="4.5" ry="10" stroke="currentColor" stroke-width="2"/>
                <path d="M2 12h20" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
            </svg>
        `;
        this.allSpritesToggle.addEventListener('click', e => {
            e.preventDefault();
            this.toggleSearchAllSprites();
            this.findInput.focus();
        });

        this.bindEvents();
        this.tabChanged();

        setFindBarApi({
            expand: () => this.expandMobileSearch(),
            collapse: () => this.collapseMobileSearch()
        });
    }

    destroy () {
        setFindBarApi(null);
        document.removeEventListener('keydown', this._onDocumentKeyDown, true);
        document.removeEventListener('pointerdown', this._onDocumentPointerDown, true);
        this.vm.removeListener('PROJECT_CHANGED', this._invalidateOnVmChange);
        this.vm.removeListener('workspaceUpdate', this._invalidateOnVmChange);
        if (this._debounceTimer) {
            clearTimeout(this._debounceTimer);
            this._debounceTimer = null;
        }
        if (this._panelCloseTimer) {
            clearTimeout(this._panelCloseTimer);
            this._panelCloseTimer = null;
        }
        if (this._searchChunkRaf) {
            cancelAnimationFrame(this._searchChunkRaf);
            this._searchChunkRaf = null;
        }
        if (this.findBarOuter) {
            this.findBarOuter.remove();
            this.findBarOuter = null;
        }
        if (this.findBarContainer) {
            this.findBarContainer.remove();
            this.findBarContainer = null;
        }
    }

    bindEvents () {
        this.findInput.addEventListener('focus', () => {
            // The focus event means the input is focused; no need to re-read activeElement.
            this.searchControls.className = 'sa-find-controls';
            if (getCodeSearch()) {
                if (this.findInput.value) this.inputChange({skipDebounce: true});
                return;
            }
            this.showDropDown();
            if (this.findInput.value) {
                this.inputChange({skipDebounce: true});
            } else {
                this.showAllItems();
            }
        });

        this.findInput.addEventListener('blur', () => {
            setTimeout(() => this.updateModifierVisibility(), 0);
            this.hideDropDown();
        });

        this.findInput.addEventListener('keydown', e => this.inputKeyDown(e));

        // Search on the `input` event rather than `keyup`: it also fires for IME
        // commits, paste and the type=search clear button, none of which produce
        // a keyup. Composition events keep the in-progress pinyin/romaji out.
        this._isComposing = false;
        this.findInput.addEventListener('compositionstart', () => {
            this._isComposing = true;
        });
        this.findInput.addEventListener('compositionend', () => {
            this._isComposing = false;
            this.inputChange();
        });
        this.findInput.addEventListener('input', e => {
            if (this._isComposing || (e && e.isComposing)) return;
            this.inputChange();
        });

        this.findBarOuter.addEventListener('mousedown', e => {
            // Clicking any of the toggle buttons must not steal the focus
            // from the input, or the dropdown would collapse.
            if (this.searchControls.contains(e.target)) {
                e.preventDefault();
            }
        });
    }

    updateModifierVisibility () {
        const inputFocused = document.activeElement === this.findInput;
        this.searchControls.className = inputFocused ? 'sa-find-controls' : 'sa-hidden-modifiers';
    }

    tabChanged () {
        if (!this.findBarOuter) return;
        const tab = this.activeTabIndexRef.current;
        const visible = tab === 0 || tab === 1 || tab === 2;
        this.findBarOuter.hidden = !visible;
        // The result list belongs to the tab it was built for: drop it so the next
        // open rebuilds for the new tab instead of showing the previous tab's rows.
        this._invalidateCache();
        this.prevValue = null;
        this.dropdown.empty();
        this._builtSignature = null;
        this._listView = null;
        this.hideDropDown();
    }

    /**
     * Shows or hides the message that replaces the result list.
     * @param {boolean} show Whether to show the empty state.
     * @param {string} [kind] 'no-results' when a query matched nothing, 'nothing' when the
     *   tab has no searchable content at all. The second case gets its own wording so an
     *   empty project does not look like a failed search (or like a broken panel).
     */
    setEmptyState (show, kind = 'no-results') {
        if (this.emptyState) this.emptyState.hidden = !show;
        if (show) {
            // Each tab searches a different kind of content, so both empty states (the tab has
            // nothing to search / the query matched nothing) need their own wording: telling
            // someone to add blocks on the sounds tab, or "no matching blocks" for a sound
            // query, is simply wrong.
            const tab = this.activeTabIndexRef && this.activeTabIndexRef.current;
            const tabSuffix = tab === 1 ? '-costume' : (tab === 2 ? '-sound' : '');
            const nothing = kind === 'nothing';
            let titleKey;
            let hintKey;
            if (tabSuffix) {
                titleKey = `${nothing ? 'nothing' : 'no-match'}${tabSuffix}`;
                hintKey = `${titleKey}-hint`;
            } else {
                // Code tab keeps its original keys for the "no match" case.
                titleKey = nothing ? 'nothing-to-search' : 'no-results';
                hintKey = `${titleKey}-hint`;
            }
            if (this.emptyTitle) this.emptyTitle.textContent = this.msg(titleKey);
            if (this.emptyHint) this.emptyHint.textContent = this.msg(hintKey);
        }
        if (this.dropdownOut) {
            this.dropdownOut.classList.toggle('sa-find-no-results', Boolean(show));
        }
    }

    /**
     * Keeps the group headers and the footer in step with the rows' current visibility.
     */
    refreshListMeta () {
        if (!this.dropdown || !this.dropdown.el) return;
        const visible = this.dropdown.updateGroups();
        this.setResultCount(visible);
    }

    /**
     * Updates the result count in the footer.
     * @param {number} count How many rows are currently visible.
     */
    setResultCount (count) {
        if (this.resultCount) {
            this.resultCount.textContent = count > 0 ? this.msg('result-count', {count}) : '';
        }
        if (this.footer) this.footer.hidden = !(count > 0);
    }

    getSearchRegex (pattern) {
        if (!this.isRegexMode) return null;
        try {
            return new RegExp(pattern, this.isCaseSensitive ? 'g' : 'gi');
        } catch (e) {
            return null;
        }
    }

    findLooseMatch (text, needle, options = {}) {
        if (!text || !needle) return null;
        const hay = options.hay || buildLooseText(text, this.isCaseSensitive);
        const query = typeof options.query === 'string' ?
            options.query : buildLooseText(needle, this.isCaseSensitive).loose;
        if (!query) return null;
        const at = hay.loose.indexOf(query);
        if (at === -1) return null;
        const start = hay.map[at];
        const end = hay.map[at + query.length - 1] + 1;
        return {matchIndex: start, matchLength: end - start};
    }

    findMatch ({displayName, displayNameLower, procCode, opcode, searchNeedle, regex, needleLoose, looseCache}) {
        const primaryText = displayName || procCode;

        if (regex) {
            let match = regex.exec(primaryText);
            if (match) {
                regex.lastIndex = 0;
                return {matchIndex: match.index, matchLength: match[0].length, matchInOpcode: false};
            }

            if (procCode && procCode !== primaryText) {
                regex.lastIndex = 0;
                match = regex.exec(procCode);
                regex.lastIndex = 0;
                if (match) {
                    return {matchIndex: match.index, matchLength: match[0].length, matchInOpcode: true};
                }
            }

            if (opcode) {
                regex.lastIndex = 0;
                match = regex.exec(opcode);
                regex.lastIndex = 0;
                if (match) {
                    return {matchIndex: match.index, matchLength: match[0].length, matchInOpcode: true};
                }
            }

            return null;
        }

        const primarySearchText = this.isCaseSensitive ?
            primaryText :
            (typeof displayNameLower === 'string' ? displayNameLower : primaryText.toLowerCase());
        let matchIndex = primarySearchText.indexOf(searchNeedle);
        if (matchIndex >= 0) {
            return {matchIndex, matchLength: searchNeedle.length, matchInOpcode: false};
        }

        const looseHay = () => {
            if (!looseCache) return buildLooseText(primaryText, this.isCaseSensitive);
            const key = this.isCaseSensitive ? '_looseCs' : '_looseCi';
            if (!looseCache[key]) looseCache[key] = buildLooseText(primaryText, this.isCaseSensitive);
            return looseCache[key];
        };
        const looseQuery = typeof needleLoose === 'string' ?
            needleLoose : buildLooseText(searchNeedle, this.isCaseSensitive).loose;

        // Placeholder markers "()" and whitespace split words apart in the shown
        // name ("移动 () 步"), so a contiguous query like "移动步" only matches loosely.
        const loosePrimary = this.findLooseMatch(primaryText, searchNeedle, {
            hay: looseHay(),
            query: looseQuery
        });
        if (loosePrimary) {
            return {...loosePrimary, matchInOpcode: false};
        }

        if (procCode && procCode !== primaryText) {
            const procSearchText = this.isCaseSensitive ? procCode : procCode.toLowerCase();
            matchIndex = procSearchText.indexOf(searchNeedle);
            if (matchIndex >= 0) {
                return {matchIndex, matchLength: searchNeedle.length, matchInOpcode: true};
            }
        }

        if (opcode) {
            const opcodeSearchText = this.isCaseSensitive ? opcode : opcode.toLowerCase();
            matchIndex = opcodeSearchText.indexOf(searchNeedle);
            if (matchIndex >= 0) {
                return {matchIndex, matchLength: searchNeedle.length, matchInOpcode: true};
            }
            const looseOpcode = this.findLooseMatch(opcode, searchNeedle, {query: looseQuery});
            if (looseOpcode) {
                return {...looseOpcode, matchInOpcode: true};
            }
        }

        return null;
    }

    inputChange (options = {}) {
        const codeSearch = getCodeSearch();
        if (codeSearch) {
            const query = this.findInput.value;
            codeSearch.search(query, this.isCaseSensitive);
            if (!query) {
                this.showCodeResults([]);
                return;
            }
            const token = ++this.codeSearchToken;
            codeSearch.searchAll(query, this.isCaseSensitive).then(results => {
                if (token === this.codeSearchToken) this.showCodeResults(results);
            });
            return;
        }

        const val = this.findInput.value.trim();
        if (!val) {
            this.showAllItems();
            return;
        }
        const searchVal = this.isCaseSensitive ? val : val.toLowerCase();

        const performSearch = () => {
            if (searchVal === this.prevValue) {
                return;
            }
            this._performSearch(searchVal, val);
        };

        if (options.skipDebounce) {
            performSearch();
        } else {
            this._debounce(performSearch, 20);
        }
    }

    _performSearch (searchVal, originalVal) {
        this.setEmptyState(false);
        this.showDropDown();
        // Nothing in this tab to search (no blocks, variables or assets at all): keep the
        // panel open and state that clearly, otherwise an empty box looks like a bug.
        if (this.dropdown.items.length === 0) {
            this.prevValue = searchVal;
            this._listView = 'search';
            this.setResultCount(0);
            this.setEmptyState(true, 'nothing');
            return;
        }
        // Reusing the built list keeps its scroll position, so a new query has to start at
        // the top by itself (a fresh rebuild used to reset it).
        if (this.dropdown.el) this.dropdown.el.scrollTop = 0;
        this.prevValue = searchVal;

        const regex = this.getSearchRegex(originalVal);

        const listLI = this.dropdown.items;

        // Cancel any in-flight chunked search so a stale query never keeps
        // touching the DOM after the user has typed something else.
        if (this._searchChunkRaf) {
            cancelAnimationFrame(this._searchChunkRaf);
            this._searchChunkRaf = null;
        }

        this._listView = 'search';
        const needleLoose = regex ? null : buildLooseText(searchVal, this.isCaseSensitive).loose;

        // On big projects the result list can hold hundreds of <li> entries.
        // Rebuilding every match synchronously can freeze the page, so spread
        // the work across animation frames once the list is large enough.
        // Layout reads (previews, group counts) are only done once all chunks are
        // finished, otherwise every chunk would force a synchronous reflow.
        const SEARCH_CHUNK_SIZE = 250;
        let index = 0;
        let matchedTotal = 0;
        const finish = () => {
            this._searchChunkRaf = null;
            this.setEmptyState(matchedTotal === 0);
        };
        const processChunk = () => {
            const end = Math.min(index + SEARCH_CHUNK_SIZE, listLI.length);
            for (; index < end; index++) {
                const row = listLI[index];
                const data = row.data;
                const procCode = data.procCode;
                const opcode = data.opcode;
                const displayName = row.displayName || procCode;
                if (row._searchLower === null) {
                    row._searchLower = displayName.toLowerCase();
                }
                const match = this.findMatch({
                    displayName,
                    displayNameLower: row._searchLower,
                    procCode,
                    opcode,
                    searchNeedle: searchVal,
                    regex,
                    needleLoose,
                    looseCache: row
                });

                if (match) {
                    matchedTotal++;
                    row.visible = true;

                    // Rows drawn as real blocks keep their rendering; only the text rows get their
                    // content rebuilt with the matched part highlighted.
                    if (row.isBlockPreview) continue;

                    if (match.matchInOpcode && opcode) {
                        this.dropdown.refreshRowLabel(row, {
                            text: displayName,
                            opcode,
                            opcodeMatchIndex: match.matchIndex,
                            opcodeMatchLength: match.matchLength
                        });
                    } else {
                        this.dropdown.refreshRowLabel(row, {
                            text: displayName,
                            matchIndex: match.matchIndex,
                            matchLength: match.matchLength
                        });
                    }
                } else {
                    row.visible = false;
                }
            }
            // Rendering the visible window after each chunk keeps the list responsive while
            // only touching the small set of rows that are actually on screen.
            this.refreshListMeta();

            if (index < listLI.length) {
                this._searchChunkRaf = requestAnimationFrame(processChunk);
            } else {
                finish();
            }
        };

        if (listLI.length > SEARCH_CHUNK_SIZE) {
            this._searchChunkRaf = requestAnimationFrame(processChunk);
        } else {
            processChunk();
        }
    }

    showAllItems () {
        this.setEmptyState(false);
        this.showDropDown();
        // Resetting the remembered query is what lets typing the same query again
        // after clearing (or switching scope) actually filter the list again.
        this.prevValue = '';
        // A freshly built (or already unfiltered) list needs no per-row work. An empty list
        // still has to tell the user why the panel shows no rows.
        if (this._listView === 'all') {
            if (!this.dropdown._visibleCount) this.setEmptyState(true, 'nothing');
            return;
        }

        const listLI = this.dropdown.items;

        for (const row of listLI) {
            if (row.data && row.data.isTextInputEntry) {
                row.visible = false;
                continue;
            }
            row.visible = true;

            // Rows drawn as real blocks keep their rendering instead of being replaced by text.
            if (row.isBlockPreview) continue;

            // Plain text, not a highlight: this runs for every row of the list, but only the
            // rows that actually show a highlight need their label element rewritten.
            this.dropdown.refreshRowLabel(row, null);
        }

        this._listView = 'all';
        // Clearing a query returns to the top of the full list, like the old rebuild did.
        if (this.dropdown.el) this.dropdown.el.scrollTop = 0;
        // Only the rows on screen are built into elements/blocks.
        this.refreshListMeta();
        if (!this.dropdown._visibleCount) this.setEmptyState(true, 'nothing');
    }

    showCodeResults (results) {
        this.dropdown.empty();
        this._builtSignature = null;
        this._listView = 'code';
        this.setEmptyState(false);
        this.codeResults = results;
        this.codeIndex = 0;
        this.codeItems = [];
        this.setResultCount(results.length);
        if (!results.length) {
            this.hideDropDown();
            return;
        }
        for (const result of results) {
            const item = document.createElement('li');
            item.className = 'sa-find-item sa-find-code-result';
            item.setAttribute('role', 'option');

            const where = document.createElement('span');
            where.className = 'sa-find-code-where';
            where.textContent = `${result.filepath}:${result.line}`;

            const preview = document.createElement('span');
            preview.className = 'sa-find-code-preview';
            preview.textContent = result.preview;

            item.appendChild(where);
            item.appendChild(preview);
            item.addEventListener('mousedown', e => {
                e.preventDefault();
                const codeSearch = getCodeSearch();
                if (codeSearch) codeSearch.open(result);
                this.findInput.blur();
            });

            this.codeItems.push(item);
            this.dropdown.el.appendChild(item);
        }
        this.dropdown.el.scrollTop = 0;
        this.selectCodeResult(0);
        // Open the panel directly: rebuilding the block list here would wipe these rows.
        this.openPanel();
    }

    selectCodeResult (index) {
        const items = this.codeItems || [];
        if (!items.length) return;
        const wrapped = ((index % items.length) + items.length) % items.length;
        this.codeIndex = wrapped;
        items.forEach((item, i) => {
            item.classList.toggle('sel', i === wrapped);
            item.setAttribute('aria-selected', i === wrapped ? 'true' : 'false');
        });
        this.dropdown.ensureElementVisible(items[wrapped]);
    }

    inputKeyDown (e) {
        const codeSearch = getCodeSearch();
        if (codeSearch) {
            const results = this.codeResults || [];
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                if (results.length) {
                    this.selectCodeResult(this.codeIndex + (e.key === 'ArrowDown' ? 1 : -1));
                    e.preventDefault();
                }
            } else if (e.key === 'Enter') {
                if (results[this.codeIndex]) {
                    codeSearch.open(results[this.codeIndex]);
                    this.findInput.blur();
                } else {
                    codeSearch.step(e.shiftKey ? -1 : 1);
                }
                e.preventDefault();
            } else if (e.key === 'F3') {
                codeSearch.step(e.shiftKey ? -1 : 1);
                e.preventDefault();
            } else if (e.key === 'Escape') {
                this.findInput.value = '';
                codeSearch.search('', this.isCaseSensitive);
                this.showCodeResults([]);
                this.findInput.blur();
                e.preventDefault();
            }
            return;
        }

        this.dropdown.inputKeyDown(e);

        if (e.key === 'F3') {
            this.navigateResults(e.shiftKey ? -1 : 1);
            e.preventDefault();
            return;
        }

        if (e.key === 'Enter') {
            // Enter walks through the results like F3; focus stays in the input so
            // repeated Enter presses and F3 keep navigating.
            e.preventDefault();
            return;
        }

        if (e.key === 'Escape') {
            if (this.findInput.value.length > 0) {
                this.findInput.value = '';
                this.inputChange();
            } else {
                this.findInput.blur();
                this.collapseMobileSearch();
            }
            e.preventDefault();
            return;
        }
    }

    collapseMobileSearch () {
        if (!this.findBarOuter) return;
        this.findBarOuter.classList.remove('mw-find-expanded');
    }

    expandMobileSearch () {
        if (!this.findBarOuter) return;
        this.findBarOuter.classList.add('mw-find-expanded');
        if (this.findInput) this.findInput.focus();
    }

    toggleCaseSensitive () {
        this.isCaseSensitive = !this.isCaseSensitive;
        localStorage.setItem('sa-find-case-sensitive', this.isCaseSensitive ? '1' : '0');
        this.caseToggle.classList.toggle('sa-find-toggle-active', this.isCaseSensitive);
        this.caseToggle.setAttribute('aria-pressed', `${this.isCaseSensitive}`);
        this.prevValue = null;
        this.inputChange();
    }

    toggleRegexMode () {
        this.isRegexMode = !this.isRegexMode;
        this.regexToggle.classList.toggle('sa-find-toggle-active', this.isRegexMode);
        this.regexToggle.setAttribute('aria-pressed', `${this.isRegexMode}`);
        this.prevValue = null;
        this.inputChange();
    }

    toggleSearchAllSprites () {
        this.isSearchAllSprites = !this.isSearchAllSprites;
        localStorage.setItem('sa-find-all-sprites', this.isSearchAllSprites ? '1' : '0');
        this.allSpritesToggle.classList.toggle('sa-find-toggle-active', this.isSearchAllSprites);
        this.allSpritesToggle.setAttribute('aria-pressed', `${this.isSearchAllSprites}`);
        // The scope change replaces the whole result list, not just the
        // filtering, so the dropdown has to be rebuilt before searching runs.
        this._invalidateCache();
        this.dropdown.empty();
        this._builtSignature = null;
        this._listView = null;
        if (this.dropdownOut.classList.contains('visible')) {
            this.showDropDown();
            if (this.findInput.value) {
                this.inputChange({skipDebounce: true});
            } else {
                this.showAllItems();
            }
        }
    }

    navigateResults (direction) {
        const visibleItems = this.dropdown.items.filter(row => row.visible);
        if (visibleItems.length === 0) return;

        let currentIndex = visibleItems.indexOf(this.dropdown.selected);
        if (currentIndex === -1) {
            currentIndex = direction > 0 ? -1 : 0;
        }

        const newIndex = (currentIndex + direction + visibleItems.length) % visibleItems.length;
        const next = visibleItems[newIndex];
        this.dropdown.ensureVisible(next);
        this.dropdown.onItemClick(next);
    }

    eventKeyDown (e) {
        if (this.isPlayerOnlyRef.current || !this.findBarOuter) return;

        const ctrlKey = e.ctrlKey || e.metaKey;
        const active = document.activeElement;
        const tag = active && active.tagName;
        const isEditable = Boolean(active) &&
            (tag === 'INPUT' || tag === 'TEXTAREA' || active.isContentEditable === true);
        // The code editor is a textarea too, but the find bar is its search entry,
        // so Ctrl+F is still taken there.
        const inCodeEditor = Boolean(active) && typeof active.closest === 'function' &&
            Boolean(active.closest('.monaco-editor'));

        if (e.key.toLowerCase() === 'f' && ctrlKey && !e.shiftKey) {
            if (isEditable && active !== this.findInput && !inCodeEditor) {
                return;
            }
            // On narrow layouts the bar is hidden until expanded, and a hidden
            // input cannot take focus.
            this.findBarOuter.classList.add('mw-find-expanded');
            this.findInput.focus();
            this.findInput.select();
            e.cancelBubble = true;
            e.preventDefault();
            return true;
        }

        if (e.key === 'ArrowLeft' && ctrlKey) {
            if (isEditable) return;

            if (this.activeTabIndexRef.current === 0) {
                this.utils.navigationHistory.goBack();
                e.cancelBubble = true;
                e.preventDefault();
                return true;
            }
        }

        if (e.key === 'ArrowRight' && ctrlKey) {
            if (isEditable) return;

            if (this.activeTabIndexRef.current === 0) {
                this.utils.navigationHistory.goForward();
                e.cancelBubble = true;
                e.preventDefault();
                return true;
            }
        }
    }

    /**
     * Whether the editor's animation setting is on. gui.jsx mirrors 「设置 → 编辑器内动画」 onto
     * <html> as the .no-window-animation class, so reading the class follows the setting live.
     * @returns {boolean} True when panel animations should play.
     */
    animationsEnabled () {
        return !(
            typeof document !== 'undefined' &&
            document.documentElement &&
            document.documentElement.classList.contains('no-window-animation')
        );
    }

    /**
     * Shows the result panel. Cancels a close animation that may still be running, so quickly
     * refocusing the input reopens the panel instead of letting it disappear underneath.
     */
    openPanel () {
        this.cancelPanelClose();
        this.dropdownOut.classList.add('visible');
        this.findInput.setAttribute('aria-expanded', 'true');
    }

    /**
     * Aborts a running close animation (if any) and finishes the cleanup hideDropDown deferred:
     * the empty state is cleared as soon as the panel is logically closed again.
     */
    cancelPanelClose () {
        if (this._panelCloseTimer) {
            clearTimeout(this._panelCloseTimer);
            this._panelCloseTimer = null;
        }
        if (this.dropdownOut && this.dropdownOut.classList.contains('sa-find-closing')) {
            this.dropdownOut.classList.remove('sa-find-closing');
            this.setEmptyState(false);
        }
    }

    showDropDown (focusID, instanceBlock) {
        const tabIndex = this.activeTabIndexRef.current;
        const signature = `${tabIndex}:${this.isSearchAllSprites ? 1 : 0}:${this._cacheGeneration}`;

        // The rows are still the ones this project and tab produce, so reuse the existing DOM
        // instead of rebuilding every row (which is the expensive part on big projects).
        if (!focusID && this._builtSignature === signature && this._listView !== 'code') {
            this.openPanel();
            return;
        }

        this.prevValue = focusID ? '' : null;
        this._builtSignature = null;
        this._listView = null;

        this.openPanel();
        if (focusID) this.setEmptyState(false);

        let scratchBlocks;

        switch (tabIndex) {
        case 0:
            if (this._cachedScratchBlocks) {
                scratchBlocks = this._cachedScratchBlocks;
            } else {
                scratchBlocks = this.getScratchBlocks();
                this._cachedScratchBlocks = scratchBlocks;
            }
            break;
        case 1:
            if (this._cachedScratchCostumes && this._cachedScratchCostumes.length > 0) {
                scratchBlocks = this._cachedScratchCostumes;
            } else {
                scratchBlocks = this.getScratchCostumes();
                this._cachedScratchCostumes = scratchBlocks;
            }
            break;
        case 2:
            if (this._cachedScratchSounds && this._cachedScratchSounds.length > 0) {
                scratchBlocks = this._cachedScratchSounds;
            } else {
                scratchBlocks = this.getScratchSounds();
                this._cachedScratchSounds = scratchBlocks;
            }
            break;
        default:
            scratchBlocks = [];
            break;
        }

        this.dropdown.empty();

        let blockJson;
        let colours;
        let messagesList;
        if (this._cachedColours && this._cachedMessages) {
            colours = this._cachedColours;
            messagesList = this._cachedMessages;
        } else {
            blockJson = this.vm.runtime.getBlocksJSON();
            colours = getColours(blockJson);
            messagesList = getMessages(this.ScratchBlocks, blockJson);
            this._cachedColours = colours;
            this._cachedMessages = messagesList;
        }

        let focusRow = null;
        for (const proc of scratchBlocks) {
            const row = this.dropdown.addItem(proc, messagesList, colours);
            if (focusID) {
                if (!focusRow && proc.matchesID(focusID)) {
                    focusRow = row;
                } else {
                    row.visible = false;
                }
            }
        }

        this.dropdown.refreshRowMeta();
        this.dropdown.buildGroups();
        this.dropdown.el.scrollTop = 0;

        if (focusID) {
            // Focus builds show one row; render it first so the row can be selected and centred.
            this._listView = 'focus';
            this.dropdown.updateGroups();
            if (focusRow) {
                this.dropdown.ensureVisible(focusRow);
                this.dropdown.onItemClick(focusRow, instanceBlock);
            }
        } else {
            // The caller (showAllItems / _performSearch) sets row visibility and renders the
            // window once, so the list is not laid out twice per open.
            this._listView = null;
        }

        // A focus-only build filters the rows down to one block, so it must not be reused as the
        // normal unfiltered list.
        this._builtSignature = focusID ? null : signature;

        this.utils.offsetX = this.dropdownOut.getBoundingClientRect().width + 32;
        this.utils.offsetY = 32;
    }

    hideDropDown () {
        if (!this.dropdownOut) return;
        if (this.dropdownOut.classList.contains('sa-find-closing')) {
            // Already playing the exit animation; let it finish rather than restarting it.
            this.findInput.setAttribute('aria-expanded', 'false');
            return;
        }
        const wasVisible = this.dropdownOut.classList.contains('visible');
        this.dropdownOut.classList.remove('visible');
        this.findInput.setAttribute('aria-expanded', 'false');
        if (wasVisible && this.animationsEnabled()) {
            // Keep the panel on screen while it fades out. The CSS rule only exists when the
            // editor animation setting is on, and reopening cancels this timer.
            this.dropdownOut.classList.add('sa-find-closing');
            this._panelCloseTimer = setTimeout(() => {
                this._panelCloseTimer = null;
                if (!this.dropdownOut) return;
                this.dropdownOut.classList.remove('sa-find-closing');
                if (!this.dropdownOut.classList.contains('visible')) this.setEmptyState(false);
            }, PANEL_CLOSE_MS);
            return;
        }
        this.setEmptyState(false);
    }

    getScratchBlocks () {
        const myBlocks = [];
        const myBlocksByProcCode = {};

        const target = this.utils.getEditingTarget();
        const vmBlocks = target && target.blocks && target.blocks._blocks;
        if (!vmBlocks) return myBlocks;

        const workspace = this.workspace;
        if (!workspace) return myBlocks;

        /**
         * Adds one row. `spriteName` is the target the row was collected from.
         * `mergeDuplicates` collapses the same block across sprites into one row
         * (clones then carry {targetId, id} and the carousel cycles through them,
         * switching sprites), instead of listing one row per sprite — that is
         * what makes global search stay readable on projects with many sprites.
         * Variable and list rows never merge: same-named locals in different
         * sprites are different variables.
         */
        const makeAddBlock = (spriteName, isCurrentSprite, targetId, mergeDuplicates) =>
            (cls, txt, idOrBlock, opcode = null, y = null) => {
                const id = (typeof idOrBlock === 'object' && idOrBlock !== null) ?
                    (idOrBlock.id || (typeof idOrBlock.getId === 'function' ? idOrBlock.getId() : null)) :
                    idOrBlock;
                const displayText = !mergeDuplicates && !isCurrentSprite && spriteName ?
                    `[${spriteName}] ${txt}` : txt;
                const dedupKey = mergeDuplicates ? txt : displayText;
                const clone = myBlocksByProcCode[dedupKey];
                if (clone) {
                    if (!clone.clones) clone.clones = [];
                    clone.clones.push({targetId: targetId, id: id});
                    if (spriteName && clone.sourceNames && clone.sourceNames.indexOf(spriteName) === -1) {
                        clone.sourceNames.push(spriteName);
                    }
                    return clone;
                }

                const items = new BlockItem(cls, displayText, id, 0, opcode);
                if (typeof idOrBlock === 'object' && idOrBlock !== null &&
                    typeof idOrBlock.getRelativeToSurfaceXY === 'function') {
                    items.y = idOrBlock.getRelativeToSurfaceXY().y;
                } else {
                    items.y = y;
                }
                items.spriteName = spriteName;
                items.isCurrentSprite = isCurrentSprite;
                items.targetId = targetId;
                items.sourceNames = spriteName ? [spriteName] : [];
                myBlocks.push(items);
                myBlocksByProcCode[dedupKey] = items;
                return items;
            };

        const targetName = target.isStage ? this.msg('stage-name') :
            (target.sprite ? target.sprite.name : null);
        const addBlock = makeAddBlock(
            targetName, true, target.id, false
        );

        const getDescFromField = root => {
            const fields = root.inputList[0];
            const parts = [];
            for (const fieldRow of fields.fieldRow) {
                // The green flag icon's src is pathToMedia + "green-flag.svg"
                // (e.g. "static/blocks-media/green-flag.svg"), so match on the
                // filename instead of a hard-coded full path.
                if (fieldRow.src_ && fieldRow.src_.endsWith('green-flag.svg')) {
                    parts.push(this.msgAny('/_general/blocks/green-flag'));
                } else {
                    const text = String(fieldRow.getText()).trim();
                    if (text) parts.push(text);
                }
            }
            return parts.join(' ');
        };

        const topBlocks = workspace.getTopBlocks();

        for (const root of topBlocks) {
            if (root.type === 'procedures_definition') {
                const label = root.getChildren()[0];
                const procCode = label.getProcCode();
                if (!procCode) continue;
                const indexOfLabel = root.inputList.findIndex(i => i.fieldRow.length > 0);
                if (indexOfLabel === -1) continue;
                const translatedDefine = root.inputList[indexOfLabel].fieldRow[0].getText();
                const message = indexOfLabel === 0 ?
                    `${translatedDefine} ${procCode}` :
                    `${procCode} ${translatedDefine}`;
                addBlock('define', message, root);
                continue;
            }

            if (root.type === 'event_whenflagclicked') {
                addBlock('flag', getDescFromField(root), root, root.type);
                continue;
            }

            if (root.type === 'event_whenbroadcastreceived') {
                const fieldRow = root.inputList[0].fieldRow;
                const eventName = fieldRow.find(input => input.name === 'BROADCAST_OPTION').getText();
                addBlock('receive', this.msg('event', {name: eventName}), root, root.type).eventName = eventName;
                continue;
            }

            if (root.type.substr(0, 10) === 'event_when') {
                addBlock('event', getDescFromField(root), root, root.type);
                continue;
            }

            if (root.type === 'control_start_as_clone') {
                addBlock('event', getDescFromField(root), root, root.type);
                continue;
            }
        }

        const allBlocks = this.workspace.getAllBlocks();
        const nonShadowBlocks = new Set();
        const textInputsByBlockId = new Map();

        const isTextInputField = field => {
            if (!field || typeof field.getText !== 'function') return false;
            if (this.ScratchBlocks.FieldTextInput && field instanceof this.ScratchBlocks.FieldTextInput) return true;
            if (this.ScratchBlocks.FieldNumber && field instanceof this.ScratchBlocks.FieldNumber) return true;
            const ctorName = field.constructor && field.constructor.name;
            return ctorName === 'FieldTextInput' || ctorName === 'FieldNumber' || ctorName === 'FieldAngle';
        };

        const collectTextInputsFromBlock = block => {
            const inputList = block.inputList;
            if (!inputList) return [];

            const values = [];
            for (const input of inputList) {
                const fieldRow = input.fieldRow;
                if (!fieldRow) continue;
                for (const field of fieldRow) {
                    // Only editable values are searchable text inputs. Labels, dropdowns and the
                    // plus/minus buttons of extendable operators are part of the block's own
                    // drawing, not text anyone typed: collecting them produced rows like
                    // "() 与 (): 与, +" that stand for no block and cannot be drawn as one.
                    if (!isTextInputField(field)) continue;
                    const text = String(field.getText()).trim();
                    if (text) values.push(text);
                }
            }
            return values;
        };

        for (const block of allBlocks) {
            if (!block) continue;
            if (!block.isShadow_) {
                nonShadowBlocks.add(block);
            }

            if (block.id && !isStructuralBlock(block.type)) {
                const values = collectTextInputsFromBlock(block);
                if (values.length > 0) {
                    let entry = textInputsByBlockId.get(block.id);
                    if (!entry) {
                        entry = {block, values: new Set()};
                        textInputsByBlockId.set(block.id, entry);
                    }
                    for (const value of values) entry.values.add(value);
                }
            }
        }

        for (const block of nonShadowBlocks) {
            const blockType = block.type;
            if (blockType === 'procedures_call') {
                const procName = typeof block.getProcCode === 'function' ? block.getProcCode() : '';
                if (procName) {
                    addBlock('call', this.msg('procedure-call', {name: procName}), block, blockType);
                }
                continue;
            }
            if (blockType.startsWith('argument_reporter')) {
                // An argument reporter reads as the argument name (its VALUE field), not as its
                // long internal opcode, and searching its name has to find the pill block.
                const argName = typeof block.getFieldValue === 'function' ?
                    block.getFieldValue('VALUE') : '';
                if (argName) addBlock(blockType, argName, block, blockType);
                continue;
            }
            if (blockType === 'procedures_return') {
                // The return block of a custom block sits inside the definition like any other
                // block in the script, so it is indexed the same way and shown as "return ()".
                addBlock(blockType, blockType, block, blockType);
                continue;
            }
            if (
                !blockType.startsWith('data_') &&
                !blockType.startsWith('event_') &&
                !blockType.startsWith('procedures_') &&
                blockType !== 'control_start_as_clone' &&
                blockType !== 'event_broadcast' &&
                blockType !== 'event_broadcastandwait'
            ) {
                addBlock(blockType, blockType, block, blockType);
            }
        }

        const map = this.workspace.getVariableMap();

        const vars = map.getVariablesOfType('');
        for (const row of vars) {
            const item = addBlock(
                row.isLocal ? 'var' : 'VAR',
                row.isLocal ? this.msg('var-local', {name: row.name}) : this.msg('var-global', {name: row.name}),
                row
            );
            // Carried so the row can be drawn as the variable block itself.
            item.variableName = row.name;
        }

        const lists = map.getVariablesOfType('list');
        for (const row of lists) {
            const item = addBlock(
                row.isLocal ? 'list' : 'LIST',
                row.isLocal ? this.msg('list-local', {name: row.name}) : this.msg('list-global', {name: row.name}),
                row
            );
            item.variableName = row.name;
        }

        const events = this.getCallsToEvents(allBlocks);
        for (const event of events) {
            addBlock('receive', this.msg('event', {name: event.eventName}), event.block).eventName = event.eventName;
        }

        for (const {block, values} of textInputsByBlockId.values()) {
            const inputsText = Array.from(values).join(', ');
            if (!inputsText) continue;

            const displayText = `${block.type}: ${inputsText}`;
            const item = addBlock(block.type, displayText, block, block.type);
            item.isTextInputEntry = true;
        }

        // The workspace only renders the scripts you are near, but searching has
        // to cover the whole sprite, so pick up whatever is not rendered from the
        // VM, which holds all of it either way.
        this.addUnrenderedBlocks(workspace, addBlock);

        // Global search: index every other original target straight from the
        // VM as well. Block entries merge into one row per block type (the
        // clones then cycle through the sprites); variable and list rows keep
        // their [Sprite] prefix so same-named locals stay apart.
        if (this.isSearchAllSprites) {
            for (const other of this.vm.runtime.targets) {
                if (!other.isOriginal || other === target) continue;
                if (!other.blocks || !other.blocks._blocks) continue;
                const otherName = other.isStage ? this.msg('stage-name') :
                    (other.sprite ? other.sprite.name : '');
                const otherAddBlocks = makeAddBlock(otherName, false, other.id, true);
                const otherAddVars = makeAddBlock(otherName, false, other.id, false);
                this.addUnrenderedBlocks(workspace, otherAddBlocks, other, false);
                this.addVariablesFrom(other, otherAddVars);
            }
        }

        const clsOrder = {
            flag: 0,
            receive: 1,
            event: 2,
            define: 3,
            call: 4,
            procedures_return: 4.5,
            var: 5,
            VAR: 6,
            list: 7,
            LIST: 8,
            costume: 9,
            sound: 10
        };
        const rank = cls => (cls in clsOrder ? clsOrder[cls] : 11);
        const groupRank = group => {
            const index = GROUP_ORDER.indexOf(group);
            return index === -1 ? GROUP_ORDER.length : index;
        };

        // Decorate once; running indexOf/getGroupOf inside the comparator repeated the same work
        // O(n log n) times on big projects.
        for (const item of myBlocks) {
            item._groupRank = groupRank(getGroupOf(item));
            item._clsRank = rank(item.cls);
        }
        myBlocks.sort((a, b) => {
            const g = a._groupRank - b._groupRank;
            if (g !== 0) return g;
            const t = a._clsRank - b._clsRank;
            if (t !== 0) return t;
            if (a.lower < b.lower) return -1;
            if (a.lower > b.lower) return 1;
            return (a.y || 0) - (b.y || 0);
        });

        return myBlocks;
    }

    /**
     * Index the blocks the workspace has not rendered, straight from the VM.
     * @param {object} workspace The Blockly workspace.
     * @param {Function} addBlock Adds an entry, as used by getScratchBlocks.
     * @param {?object} target The target whose VM blocks to index; defaults to
     * the current editing target.
     * @param {boolean} includeVariables Whether to also index the target's
     * variables — only the current target's pass does that, so global search
     * does not list the stage's variables once per sprite.
     */
    addUnrenderedBlocks (workspace, addBlock, target = null, includeVariables = true) {
        target = target || this.utils.getEditingTarget();
        const vmBlocks = target && target.blocks && target.blocks._blocks;
        if (!vmBlocks) return;

        const scriptY = new Map();
        if (typeof workspace.getDeferredScripts === 'function') {
            for (const script of workspace.getDeferredScripts()) {
                scriptY.set(script.id, script.y);
            }
        }

        const textOf = value => (
            value === null || typeof value === 'undefined' ? '' : String(value).trim()
        );
        const fieldValuesOf = block => {
            const values = [];
            for (const name of Object.keys(block.fields || {})) {
                const text = textOf(block.fields[name].value);
                if (text) values.push(text);
            }
            for (const name of Object.keys(block.inputs || {})) {
                const shadow = vmBlocks[block.inputs[name].shadow];
                if (!shadow || !shadow.fields) continue;
                for (const fieldName of Object.keys(shadow.fields)) {
                    const text = textOf(shadow.fields[fieldName].value);
                    if (text) values.push(text);
                }
            }
            return values;
        };
        const hatLabel = block => {
            const template = this.ScratchBlocks.Msg[normalizeType(block.opcode)];
            if (typeof template === 'string') {
                const values = fieldValuesOf(block);
                let i = 0;
                return template.replace(/%\d+/g, () => {
                    const value = values[i++];
                    return typeof value === 'undefined' ? '()' : value;
                }).trim();
            }
            return block.opcode.replace('event_when', 'when ').replace(/_/g, ' ');
        };
        /**
         * Keeps the field values on the first entry of a block type. That entry is the one a row
         * points at, and the values are what let the row still be drawn as a block even though
         * the editor has unloaded the script it came from.
         * @param {object} item The BlockItem that was added.
         * @param {object} block The VM block record.
         * @returns {object} The same item.
         */
        const setVmFields = (item, block) => {
            if (item && !item.vmFields) {
                item.vmFields = (block && block.fields) || null;
            }
            return item;
        };

        for (const blockId of Object.keys(vmBlocks)) {
            const block = vmBlocks[blockId];
            if (!block || block.shadow || !block.opcode) continue;
            // Blocks that are already rendered on the workspace were indexed by
            // getScratchBlocks() above. Only pick up blocks the workspace has
            // NOT rendered (e.g. deferred/virtualized scripts off-screen);
            // otherwise every visible hat gets listed twice.
            if (typeof workspace.getBlockById === 'function' && workspace.getBlockById(blockId)) {
                continue;
            }
            const opcode = block.opcode;
            const y = block.topLevel && typeof block.y === 'number' ? block.y : null;

            if (block.topLevel) {
                if (opcode === 'procedures_definition') {
                    const protoId = block.inputs && block.inputs.custom_block &&
                        block.inputs.custom_block.block;
                    const proto = protoId && vmBlocks[protoId];
                    const procCode = (proto && proto.mutation && proto.mutation.proccode) ||
                        this.msg('custom-block');
                    const defItem = addBlock(
                        'define', this.msg('define-block', {name: procCode}), blockId, opcode, y
                    );
                    // The mutation lives on the prototype block; the preview needs it to draw
                    // the definition with its signature and arguments.
                    if (proto && proto.mutation) defItem.procMutation = proto.mutation;
                } else if (opcode === 'event_whenflagclicked') {
                    const flag = this.msgAny('/_general/blocks/green-flag');
                    const template = this.ScratchBlocks.Msg.EVENT_WHENFLAGCLICKED;
                    const text = typeof template === 'string' ?
                        template.replace('%1', flag) :
                        `when ${flag} clicked`;
                    setVmFields(addBlock('flag', text, blockId, opcode, y), block);
                } else if (opcode === 'event_whenbroadcastreceived') {
                    const eventName = (block.fields && block.fields.BROADCAST_OPTION &&
                        block.fields.BROADCAST_OPTION.value) || 'message';
                    setVmFields(addBlock('receive', this.msg('event', {name: eventName}), blockId, opcode, y), block)
                        .eventName = eventName;
                } else if (opcode.startsWith('event_when') || opcode === 'control_start_as_clone') {
                    setVmFields(addBlock('event', hatLabel(block), blockId, opcode, y), block);
                }
            }

            if (opcode === 'procedures_call') {
                const procName = block.mutation && block.mutation.proccode;
                if (procName) {
                    const callItem = addBlock(
                        'call', this.msg('procedure-call', {name: procName}), blockId, opcode
                    );
                    // Lets the row still be drawn as the call block with its argument slots.
                    if (block.mutation) callItem.procMutation = block.mutation;
                }
            } else if (opcode.startsWith('argument_reporter')) {
                const argName = block.fields && block.fields.VALUE ?
                    textOf(block.fields.VALUE.value) : '';
                if (argName) setVmFields(addBlock(opcode, argName, blockId, opcode), block);
            } else if (opcode === 'procedures_return') {
                // Same as the workspace path: the return block is a real placed block, not part
                // of the custom-block definition bookkeeping, so it stays searchable from the VM.
                setVmFields(addBlock(opcode, opcode, blockId, opcode), block);
            } else if (
                !opcode.startsWith('data_') &&
                !opcode.startsWith('event_') &&
                !opcode.startsWith('procedures_') &&
                opcode !== 'control_start_as_clone'
            ) {
                setVmFields(addBlock(opcode, opcode, blockId, opcode), block);
            }

            if (opcode === 'event_broadcast' || opcode === 'event_broadcastandwait') {
                const menuId = block.inputs && block.inputs.BROADCAST_INPUT &&
                    (block.inputs.BROADCAST_INPUT.block || block.inputs.BROADCAST_INPUT.shadow);
                const menu = menuId && vmBlocks[menuId];
                const eventName = menu && menu.fields && menu.fields.BROADCAST_OPTION ?
                    menu.fields.BROADCAST_OPTION.value :
                    this.msg('complex-broadcast');
                addBlock('receive', this.msg('event', {name: eventName}), blockId, opcode)
                    .eventName = eventName;
            }

            const values = isStructuralBlock(opcode) ? [] : fieldValuesOf(block);
            if (values.length) {
                addBlock(opcode, `${opcode}: ${values.join(', ')}`, blockId, opcode)
                    .isTextInputEntry = true;
            }
        }

        const addVars = (variables, isLocal) => {
            if (!variables) return;
            for (const varId of Object.keys(variables)) {
                const variable = variables[varId];
                if (variable.type === '') {
                    const item = addBlock(
                        isLocal ? 'var' : 'VAR',
                        isLocal ?
                            this.msg('var-local', {name: variable.name}) :
                            this.msg('var-global', {name: variable.name}),
                        varId
                    );
                    item.variableName = variable.name;
                } else if (variable.type === 'list') {
                    const item = addBlock(
                        isLocal ? 'list' : 'LIST',
                        isLocal ?
                            this.msg('list-local', {name: variable.name}) :
                            this.msg('list-global', {name: variable.name}),
                        varId
                    );
                    item.variableName = variable.name;
                }
            }
        };
        if (includeVariables) {
            const stage = this.vm.runtime.getTargetForStage();
            if (stage) addVars(stage.variables, false);
            if (target !== stage) addVars(target.variables, true);
        }
    }

    /**
     * Index one target's local variables and lists, for targets other than the
     * one being edited (whose variables the workspace pass already covers).
     * @param {object} target The target whose variables to index.
     * @param {Function} addBlock Adds an entry, as used by getScratchBlocks.
     */
    addVariablesFrom (target, addBlock) {
        if (!target || !target.variables) return;
        for (const id of Object.keys(target.variables)) {
            const variable = target.variables[id];
            if (variable.type === '') {
                addBlock('var', this.msg('var-local', {name: variable.name}), id)
                    .variableName = variable.name;
            } else if (variable.type === 'list') {
                addBlock('list', this.msg('list-local', {name: variable.name}), id)
                    .variableName = variable.name;
            }
        }
    }

    getScratchCostumes () {
        const costumes = this.utils.getEditingTarget().getCostumes();
        const items = [];
        let i = 0;
        for (const costume of costumes) {
            items.push(new BlockItem('costume', costume.name, costume.assetId, i));
            i++;
        }
        return items;
    }

    getScratchSounds () {
        const sounds = this.utils.getEditingTarget().getSounds();
        const items = [];
        let i = 0;
        for (const sound of sounds) {
            items.push(new BlockItem('sound', sound.name, sound.assetId, i));
            i++;
        }
        return items;
    }
    getCallsToEvents (allBlocks = null) {
        const uses = [];
        const alreadyFound = new Set();
        const blocks = allBlocks || this.workspace.getAllBlocks();

        for (const block of blocks) {
            if (block.type !== 'event_broadcast' && block.type !== 'event_broadcastandwait') {
                continue;
            }

            const broadcastInput = block.getChildren()[0];
            if (!broadcastInput) continue;

            let eventName = '';
            if (broadcastInput.type === 'event_broadcast_menu') {
                eventName = broadcastInput.inputList[0].fieldRow[0].getText();
            } else {
                eventName = this.msg('complex-broadcast');
            }

            if (!alreadyFound.has(eventName)) {
                alreadyFound.add(eventName);
                uses.push({eventName, block});
            }
        }

        return uses;
    }
}