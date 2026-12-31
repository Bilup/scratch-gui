import FindBarController from '../../../src/components/find-bar/FindBarController';
import Dropdown, {GROUP_ORDER, getGroupOf} from '../../../src/components/find-bar/Dropdown';
import BlockItem from '../../../src/lib/find-bar/BlockItem';

const makeController = () => {
    const vm = {on: () => {}, removeListener: () => {}};
    const ScratchBlocks = {getMainWorkspace: () => null};
    const controller = new FindBarController({
        ScratchBlocks,
        utils: {},
        vm,
        msg: (key, args) => (args && args.name ? `${key}:${args.name}` : key),
        msgAny: key => key,
        inputClassName: 'input',
        activeTabIndexRef: {current: 0},
        isPlayerOnlyRef: {current: false}
    });
    controller.findInput = {value: ''};
    return controller;
};

describe('find-bar search state', () => {
    test('typing the same query again after clearing searches again', () => {
        const c = makeController();
        const searched = [];
        c._performSearch = (searchVal, originalVal) => {
            c.prevValue = searchVal;
            searched.push(searchVal);
            return [searchVal, originalVal];
        };
        c.showAllItems = () => {
            c.prevValue = '';
        };

        c.findInput.value = 'move';
        c.inputChange({skipDebounce: true});
        expect(searched).toEqual(['move']);

        // clear -> show all
        c.findInput.value = '';
        c.inputChange({skipDebounce: true});

        // same query as before clear
        c.findInput.value = 'move';
        c.inputChange({skipDebounce: true});
        expect(searched).toEqual(['move', 'move']);
    });

    test('query is trimmed, whitespace-only behaves as empty', () => {
        const c = makeController();
        const searched = [];
        let showedAll = 0;
        c._performSearch = searchVal => {
            searched.push(searchVal);
            c.prevValue = searchVal;
            return searchVal;
        };
        c.showAllItems = () => {
            c.prevValue = '';
            showedAll++;
        };

        c.findInput.value = '  移动  ';
        c.inputChange({skipDebounce: true});
        expect(searched).toEqual(['移动']);

        c.findInput.value = '   ';
        c.inputChange({skipDebounce: true});
        expect(showedAll).toBe(1);
    });

    test('loose match finds "移动步" in "移动 () 步"', () => {
        const c = makeController();
        const m = c.findMatch({
            displayName: '移动 () 步',
            procCode: 'motion_movesteps',
            opcode: 'motion_movesteps',
            searchNeedle: '移动步',
            regex: null
        });
        expect(m).toEqual({matchIndex: 0, matchLength: 7, matchInOpcode: false});
    });

    test('loose match finds "move steps" in "move () steps" via whitespace', () => {
        const c = makeController();
        const m = c.findMatch({
            displayName: 'move () steps',
            procCode: 'motion_movesteps',
            opcode: 'motion_movesteps',
            searchNeedle: 'movesteps',
            regex: null
        });
        expect(m && m.matchInOpcode).toBe(false);
        expect(m && m.matchIndex).toBe(0);
    });

    test('strict match is unchanged', () => {
        const c = makeController();
        const m = c.findMatch({
            displayName: '当 🏳 被点击',
            procCode: '当 🏳 被点击',
            opcode: 'event_whenflagclicked',
            searchNeedle: '被点击',
            regex: null
        });
        expect(m).toEqual({matchIndex: 5, matchLength: 3, matchInOpcode: false});
    });
});

describe('Dropdown keyboard', () => {
    test('Enter navigates even when nothing is selected yet', () => {
        const utils = {};
        const dropdown = new Dropdown({ScratchBlocks: {}, utils, vm: {}, msg: k => k});
        const calls = [];
        dropdown.navigateFilter = dir => calls.push(dir);
        const e = {key: 'Enter', shiftKey: false, preventDefault: () => {}};
        dropdown.inputKeyDown(e);
        expect(calls).toEqual([1]);

        dropdown.inputKeyDown({key: 'Enter', shiftKey: true, preventDefault: () => {}});
        expect(calls).toEqual([1, -1]);
    });
});

describe('Dropdown layout and grouping', () => {
    const messagesList = [{}, {}];

    const makeDropdown = (height = 300) => {
        const dropdown = new Dropdown({
            ScratchBlocks: {getMainWorkspace: () => null, Blocks: {}},
            utils: {getWorkspace: () => null},
            vm: {},
            msg: (key, args) => (args && args.count !== undefined ? `${key}:${args.count}` : key)
        });
        document.body.appendChild(dropdown.createDom());
        // jsdom has no layout: give the list a fixed viewport height so the virtual window
        // (and scroll behaviour) can be exercised.
        Object.defineProperty(dropdown.el, 'clientHeight', {configurable: true, value: height});
        Object.defineProperty(dropdown.el, 'clientWidth', {configurable: true, value: 360});
        return dropdown;
    };

    const addMove = dropdown => dropdown.addItem(
        new BlockItem('motion_movesteps', 'motion_movesteps', 'b', 0, 'motion_movesteps'),
        messagesList,
        {motion_movesteps: '#4c97ff'}
    );

    afterEach(() => {
        document.body.innerHTML = '';
    });

    test('maps rows to groups in display order', () => {
        expect(GROUP_ORDER).toEqual(['block', 'custom', 'event', 'variable', 'list', 'costume', 'sound']);
        expect(getGroupOf(new BlockItem('flag', 'flag', 'a'))).toBe('event');
        expect(getGroupOf(new BlockItem('receive', 'event x', 'a'))).toBe('event');
        expect(getGroupOf(new BlockItem('define', 'define x', 'a'))).toBe('custom');
        expect(getGroupOf(new BlockItem('call', 'call x', 'a'))).toBe('custom');
        expect(getGroupOf(new BlockItem('motion_movesteps', 'motion_movesteps', 'a', 0, 'motion_movesteps')))
            .toBe('block');
        expect(getGroupOf(new BlockItem('var', 'var x', 'a'))).toBe('variable');
        expect(getGroupOf(new BlockItem('list', 'list x', 'a'))).toBe('list');
    });

    test('addItem builds a row model and creates its element lazily', () => {
        const dropdown = makeDropdown();
        const proc = new BlockItem('VAR', 'var score', 'v1', 0);
        proc.sourceNames = ['Sprite1', 'Sprite2'];
        const row = dropdown.addItem(proc, messagesList, {});

        // addItem only creates data; no DOM node is made until the row enters the window.
        expect(row.el).toBe(null);
        expect(row.visible).toBe(true);
        expect(row.displayName).toBe('var score');
        expect(row.metaText).toBe('Sprite1 · Sprite2');
        expect(row.title).toBe('var score · Sprite1, Sprite2');
        expect(row.colorId).toBe('data');

        const el = dropdown.ensureRowEl(row);
        expect(el.className).toContain('sa-find-item');
        expect(el.classList.contains('sa-block-color-data')).toBe(true);
        expect(el.getAttribute('aria-selected')).toBe('false');
        expect(el.title).toBe('var score · Sprite1, Sprite2');
        expect(row.labelEl.textContent).toBe('var score');
        expect(row.metaEl.textContent).toBe('Sprite1 · Sprite2');
        // The element is cached on the row, so re-entering the window reuses it.
        expect(dropdown.ensureRowEl(row)).toBe(el);
    });

    test('refreshRowMeta picks up sprites merged into a row after it was built', () => {
        const dropdown = makeDropdown();
        const proc = new BlockItem('motion_movesteps', 'motion_movesteps', 'b', 0, 'motion_movesteps');
        proc.sourceNames = ['Sprite1'];
        const row = dropdown.addItem(proc, messagesList, {});
        expect(row.metaText).toBe('');

        proc.sourceNames.push('Sprite2');
        dropdown.refreshRowMeta();
        expect(row.metaText).toBe('Sprite1 · Sprite2');
        expect(row.title).toBe('motion_movesteps · Sprite1, Sprite2');

        // Once an element exists, refreshRowMeta updates its meta column and title in place.
        const el = dropdown.ensureRowEl(row);
        expect(row.metaEl.textContent).toBe('Sprite1 · Sprite2');
        proc.sourceNames.push('Sprite3');
        dropdown.refreshRowMeta();
        expect(row.metaEl.textContent).toBe('Sprite1 · Sprite2 · Sprite3');
        expect(el.title).toBe('motion_movesteps · Sprite1, Sprite2, Sprite3');
    });

    test('refreshRowLabel updates highlighted text once a row has an element', () => {
        const dropdown = makeDropdown();
        const row = dropdown.addItem(new BlockItem('VAR', 'var score', 'v'), messagesList, {});
        const label = dropdown.ensureRowEl(row) && row.labelEl;
        expect(label.textContent).toBe('var score');

        dropdown.refreshRowLabel(row, {text: 'var score', matchIndex: 4, matchLength: 5});
        expect(label.textContent).toBe('var score');
        expect(label.querySelector('b').textContent).toBe('score');

        // Opcode hits render the opcode in a secondary span, still highlighted.
        dropdown.refreshRowLabel(row, {
            text: '移动 () 步',
            opcode: 'motion_movesteps',
            opcodeMatchIndex: 7,
            opcodeMatchLength: 4
        });
        expect(label.textContent).toBe('移动 () 步 (motion_movesteps)');
        expect(label.querySelector('.sa-find-opcode b').textContent).toBe('move');

        dropdown.refreshRowLabel(row, null);
        expect(label.textContent).toBe('var score');
        expect(label.querySelector('b')).toBe(null);
    });

    test('buildGroups wraps each group in its own section with a sticky header', () => {
        const dropdown = makeDropdown();
        const flag = dropdown.addItem(new BlockItem('flag', 'flag', 'a'), messagesList, {});
        const define = dropdown.addItem(new BlockItem('define', 'define jump', 'd'), messagesList, {});
        const move = addMove(dropdown);
        const score = dropdown.addItem(new BlockItem('VAR', 'var score', 'v'), messagesList, {});

        dropdown.buildGroups();

        expect(dropdown.items).toEqual([flag, define, move, score]);
        expect(dropdown.groupHeaders.map(header => header.group))
            .toEqual(['event', 'custom', 'block', 'variable']);

        // One section per group: header + inner list. Headers must live inside their section so
        // a sticky header is pushed out by the next group instead of piling up at the top edge.
        expect(dropdown.el.children.length).toBe(4);
        expect([...dropdown.el.children].every(el => el.className === 'sa-find-section')).toBe(true);
        const blockSection = dropdown.el.children[2];
        expect(blockSection.getAttribute('data-group')).toBe('block');
        expect(blockSection.children.length).toBe(2);
        expect(blockSection.children[0].className).toBe('sa-find-group');
        expect(blockSection.children[1].className).toBe('sa-find-section-list');

        // Nothing is rendered until the layout pass runs.
        expect(blockSection.children[1].children.length).toBe(0);

        expect(dropdown.updateGroups()).toBe(4);
        expect(dropdown.groupHeaders.map(header => header.countEl.textContent))
            .toEqual(['1', '1', '1', '1']);
        expect(Array.from(blockSection.children[1].children)).toEqual([move.el]);
        // Fixed row height (30) + header space (30) per section, so rows know their offsets.
        expect([flag._top, define._top, move._top, score._top]).toEqual([30, 90, 150, 210]);

        dropdown.clearGroups();
        expect(dropdown.el.children.length).toBe(0);
        expect(dropdown.groupHeaders.length).toBe(0);

        dropdown.buildGroups();
        dropdown.empty();
        expect(dropdown.el.children.length).toBe(0);
        expect(dropdown.groupHeaders.length).toBe(0);
        expect(dropdown.items.length).toBe(0);
        expect(document.body.contains(flag.el)).toBe(false);
    });

    test('virtual list only materialises rows near the viewport', () => {
        const dropdown = makeDropdown(300);
        const rows = [];
        for (let i = 0; i < 200; i++) {
            rows.push(dropdown.addItem(new BlockItem('VAR', `var v${i}`, `v${i}`), messagesList, {}));
        }
        dropdown.buildGroups();
        expect(dropdown.updateGroups()).toBe(200);
        const sec = dropdown.sections[0];
        expect(sec.visibleRows.length).toBe(200);

        // Viewport 300 + overscan 180 -> the first 15 rows are rendered, the rest is padding.
        expect(dropdown._renderedRows.length).toBe(15);
        expect(sec.list.children.length).toBe(15);
        expect(sec.list.style.paddingTop).toBe('0px');
        // b = ceil((300 + 180 - 30) / 30) = 15 -> (200 - 15) * 30
        expect(sec.list.style.paddingBottom).toBe('5550px');
        expect(rows[0].el).not.toBe(null);
        expect(rows[199].el).toBe(null);

        // Scroll to the bottom: the window moves and the padding keeps the scroll height exact.
        dropdown.el.scrollTop = 4500;
        dropdown.renderWindow();
        // rowsTop 30, windowTop 4500-180=4320 -> a = floor(4290/30) = 143
        // windowBottom 4500+300+180=4980 -> b = ceil(4950/30) = 165
        expect(sec.list.style.paddingTop).toBe(`${143 * 30}px`);
        expect(sec.list.style.paddingBottom).toBe(`${(200 - 165) * 30}px`);
        expect(dropdown._renderedRows.length).toBe(165 - 143);
        expect(sec.list.children.length).toBe(165 - 143);
        expect(rows[164].el).not.toBe(null);
        expect(rows[150].el.parentNode).toBe(sec.list);

        // Same window again is a no-op (cached window bounds), scrolling back reuses elements.
        const el150 = rows[150].el;
        dropdown.el.scrollTop = 0;
        dropdown.renderWindow();
        expect(dropdown._renderedRows.length).toBe(15);
        expect(rows[150].el).toBe(el150);
        expect(el150.parentNode).toBe(null);
    });

    test('group headers follow row visibility and keyboard navigation skips hidden rows', () => {
        const dropdown = makeDropdown(90);
        const flag = dropdown.addItem(new BlockItem('flag', 'flag', 'a'), messagesList, {});
        const define = dropdown.addItem(new BlockItem('define', 'define jump', 'd'), messagesList, {});
        const move = addMove(dropdown);
        const score = dropdown.addItem(new BlockItem('VAR', 'var score', 'v'), messagesList, {});
        dropdown.buildGroups();

        flag.visible = false;
        expect(dropdown.updateGroups()).toBe(3);
        // A group without visible rows is hidden as a whole section.
        expect(dropdown.sections[0].el.style.display).toBe('none');
        expect(dropdown.groupHeaders[0].countEl.textContent).toBe('0');
        expect(dropdown.sections[1].el.style.display).toBe('');
        expect(dropdown.groupHeaders[1].countEl.textContent).toBe('1');
        // Hidden rows are excluded from the layout, so the next group moves up.
        expect(define._top).toBe(30);
        expect(move._top).toBe(90);

        const visited = [];
        dropdown.onItemClick = item => {
            dropdown.selected = item;
            visited.push(item);
        };
        dropdown.navigateFilter(1);
        dropdown.navigateFilter(1);
        dropdown.navigateFilter(1);
        dropdown.navigateFilter(1);
        // Hidden flag is skipped, headers are never selectable, and navigation wraps around.
        expect(visited).toEqual([define, move, score, define]);
    });

    test('keyboard navigation scrolls the target row into the rendered window', () => {
        const dropdown = makeDropdown(90);
        const rows = [];
        for (let i = 0; i < 40; i++) {
            rows.push(dropdown.addItem(new BlockItem('VAR', `var v${i}`, `v${i}`), messagesList, {}));
        }
        dropdown.buildGroups();
        dropdown.updateGroups();

        dropdown.onItemClick = item => {
            dropdown.selected = item;
        };
        dropdown.selected = rows[30];
        dropdown.navigateFilter(1);
        expect(dropdown.selected).toBe(rows[31]);
        // top = 30 + 31 * 30 = 960, bottom = 990, viewport = 90 -> scrollTop = 990 - 90 + 4
        expect(dropdown.el.scrollTop).toBe(904);
        expect(rows[31].el).not.toBe(null);
        expect(rows[31].el.parentNode).toBe(dropdown.sections[0].list);
    });

    test('clicking a row with several places mounts the carousel into the row element', () => {
        const dropdown = makeDropdown();
        const target = {
            id: 't1',
            blocks: {
                _blocks: {
                    def: {
                        id: 'def',
                        opcode: 'procedures_definition',
                        inputs: {custom_block: {block: 'proto', shadow: 'proto'}}
                    },
                    proto: {id: 'proto', opcode: 'procedures_prototype', mutation: {proccode: 'jump'}},
                    call1: {id: 'call1', opcode: 'procedures_call', mutation: {proccode: 'jump'}},
                    call2: {id: 'call2', opcode: 'procedures_call', mutation: {proccode: 'jump'}}
                }
            }
        };
        dropdown.vm.runtime = {
            targets: [target],
            getTargetById: id => (id === 't1' ? target : null)
        };
        dropdown.utils.getEditingTarget = () => target;
        dropdown.utils.scrollBlockIntoView = () => {};
        const row = dropdown.addItem(
            new BlockItem('define', 'define jump', 'def', 0, 'procedures_definition'),
            messagesList,
            {}
        );
        dropdown.buildGroups();
        dropdown.updateGroups();

        // Rows are plain models in the virtual list: the carousel has to be mounted into the
        // row's element (row.el), otherwise item.appendChild throws.
        expect(() => dropdown.onItemClick(row)).not.toThrow();
        expect(row.el.querySelector('.sa-find-carousel')).not.toBeNull();
        expect(row.el.querySelector('.sa-find-carousel-count').textContent).toBe('1/3');

        // Clicking again advances the same carousel rather than stacking another one.
        dropdown.onItemClick(row);
        expect(row.el.querySelectorAll('.sa-find-carousel').length).toBe(1);
        expect(row.el.querySelector('.sa-find-carousel-count').textContent).toBe('2/3');
    });
});


describe('find-bar empty project', () => {
    const messagesList = [{}, {}];

    const makeBar = (scratchBlocks = []) => {
        const controller = makeController();
        const root = document.createElement('div');
        document.body.appendChild(root);
        controller.createDom(root);
        // createDom() invalidates the caches, so seed them afterwards.
        controller._cachedScratchBlocks = scratchBlocks;
        controller._cachedColours = {};
        controller._cachedMessages = messagesList;
        controller.utils = {
            getEditingTarget: () => ({getCostumes: () => [], getSounds: () => []})
        };
        return controller;
    };

    afterEach(() => {
        jest.useRealTimers();
        document.documentElement.classList.remove('no-window-animation');
        document.body.innerHTML = '';
    });

    test('focusing the input with nothing to search explains the empty list', () => {
        const c = makeBar([]);
        c.findInput.dispatchEvent(new FocusEvent('focus'));
        expect(c.dropdownOut.classList.contains('visible')).toBe(true);
        expect(c.findInput.getAttribute('aria-expanded')).toBe('true');
        expect(c.emptyState.hidden).toBe(false);
        expect(c.emptyTitle.textContent).toBe('nothing-to-search');
        expect(c.emptyHint.textContent).toBe('nothing-to-search-hint');
        expect(c.footer.hidden).toBe(true);

        // Typing a query has nothing to match either: the same explanation stays, not a
        // "no results" message or an empty box.
        c.findInput.value = 'move';
        c.inputChange({skipDebounce: true});
        expect(c.dropdownOut.classList.contains('visible')).toBe(true);
        expect(c.emptyState.hidden).toBe(false);
        expect(c.emptyTitle.textContent).toBe('nothing-to-search');

        // Clearing back to the full list keeps the explanation too.
        c.findInput.value = '';
        c.inputChange({skipDebounce: true});
        expect(c.dropdownOut.classList.contains('visible')).toBe(true);
        expect(c.emptyState.hidden).toBe(false);
        expect(c.emptyTitle.textContent).toBe('nothing-to-search');

        // Blur closes the panel: the exit animation keeps the DOM mounted for a beat, so the
        // empty state is only cleared once the animation has finished.
        jest.useFakeTimers();
        c.findInput.dispatchEvent(new FocusEvent('blur'));
        expect(c.dropdownOut.classList.contains('visible')).toBe(false);
        expect(c.findInput.getAttribute('aria-expanded')).toBe('false');
        expect(c.dropdownOut.classList.contains('sa-find-closing')).toBe(true);
        expect(c.emptyState.hidden).toBe(false);
        jest.runAllTimers();
        expect(c.dropdownOut.classList.contains('sa-find-closing')).toBe(false);
        expect(c.emptyState.hidden).toBe(true);
    });

    test('panel open/close animation follows the editor animation setting', () => {
        const c = makeBar([]);
        c.findInput.dispatchEvent(new FocusEvent('focus'));
        expect(c.dropdownOut.classList.contains('visible')).toBe(true);

        jest.useFakeTimers();
        c.findInput.dispatchEvent(new FocusEvent('blur'));
        expect(c.dropdownOut.classList.contains('sa-find-closing')).toBe(true);
        // Reopening during the exit cancels it instead of letting the timer hide the panel.
        c.findInput.dispatchEvent(new FocusEvent('focus'));
        expect(c.dropdownOut.classList.contains('sa-find-closing')).toBe(false);
        expect(c.dropdownOut.classList.contains('visible')).toBe(true);
        jest.runAllTimers();
        expect(c.dropdownOut.classList.contains('visible')).toBe(true);

        // A second blur plays the exit again and cleans up after itself.
        c.findInput.dispatchEvent(new FocusEvent('blur'));
        expect(c.dropdownOut.classList.contains('sa-find-closing')).toBe(true);
        jest.runAllTimers();
        expect(c.dropdownOut.classList.contains('sa-find-closing')).toBe(false);
        expect(c.emptyState.hidden).toBe(true);

        // With 「编辑器内动画」 off (html.no-window-animation) no exit class is used and the
        // panel closes at once, exactly as before the animation existed.
        document.documentElement.classList.add('no-window-animation');
        c.findInput.dispatchEvent(new FocusEvent('focus'));
        expect(c.dropdownOut.classList.contains('visible')).toBe(true);
        c.findInput.dispatchEvent(new FocusEvent('blur'));
        expect(c.dropdownOut.classList.contains('visible')).toBe(false);
        expect(c.dropdownOut.classList.contains('sa-find-closing')).toBe(false);
        expect(c.emptyState.hidden).toBe(true);
    });

    test('the empty message follows the active tab (code / costumes / sounds)', () => {
        const c1 = makeBar([]);
        c1.activeTabIndexRef.current = 1;
        c1.findInput.dispatchEvent(new FocusEvent('focus'));
        expect(c1.emptyTitle.textContent).toBe('nothing-costume');
        expect(c1.emptyHint.textContent).toBe('nothing-costume-hint');

        document.body.innerHTML = '';
        const c2 = makeBar([]);
        c2.activeTabIndexRef.current = 2;
        c2.findInput.dispatchEvent(new FocusEvent('focus'));
        expect(c2.emptyTitle.textContent).toBe('nothing-sound');
        expect(c2.emptyHint.textContent).toBe('nothing-sound-hint');

        // Switching back to the code tab restores the blocks wording.
        document.body.innerHTML = '';
        const c0 = makeBar([]);
        c0.activeTabIndexRef.current = 0;
        c0.findInput.dispatchEvent(new FocusEvent('focus'));
        expect(c0.emptyTitle.textContent).toBe('nothing-to-search');
        expect(c0.emptyHint.textContent).toBe('nothing-to-search-hint');
    });

    test('the no-match message also follows the active tab', () => {
        const makeBarWithRow = tab => {
            const c = makeBar([new BlockItem('VAR', 'var score', 'v1')]);
            c.activeTabIndexRef.current = tab;
            // Costume / sound tabs build their own lists from the editing target.
            c.utils = {
                getEditingTarget: () => ({
                    getCostumes: () => [{name: 'costume1', assetId: 'a1'}],
                    getSounds: () => [{name: 'pop', assetId: 's1'}]
                })
            };
            return c;
        };

        const c1 = makeBarWithRow(1);
        c1.findInput.dispatchEvent(new FocusEvent('focus'));
        c1.findInput.value = 'zzz';
        c1.inputChange({skipDebounce: true});
        expect(c1.emptyState.hidden).toBe(false);
        expect(c1.emptyTitle.textContent).toBe('no-match-costume');
        expect(c1.emptyHint.textContent).toBe('no-match-costume-hint');

        document.body.innerHTML = '';
        const c2 = makeBarWithRow(2);
        c2.findInput.dispatchEvent(new FocusEvent('focus'));
        c2.findInput.value = 'zzz';
        c2.inputChange({skipDebounce: true});
        expect(c2.emptyState.hidden).toBe(false);
        expect(c2.emptyTitle.textContent).toBe('no-match-sound');
        expect(c2.emptyHint.textContent).toBe('no-match-sound-hint');

        document.body.innerHTML = '';
        const c0 = makeBarWithRow(0);
        c0.findInput.dispatchEvent(new FocusEvent('focus'));
        c0.findInput.value = 'zzz';
        c0.inputChange({skipDebounce: true});
        expect(c0.emptyState.hidden).toBe(false);
        expect(c0.emptyTitle.textContent).toBe('no-results');
        expect(c0.emptyHint.textContent).toBe('no-results-hint');
    });

    test('a query with no match on a non-empty list shows the no-results message', () => {
        const c = makeBar([new BlockItem('VAR', 'var score', 'v1')]);
        c.findInput.dispatchEvent(new FocusEvent('focus'));
        expect(c.emptyState.hidden).toBe(true);

        c.findInput.value = 'zzz';
        c.inputChange({skipDebounce: true});
        expect(c.dropdownOut.classList.contains('visible')).toBe(true);
        expect(c.emptyState.hidden).toBe(false);
        expect(c.emptyTitle.textContent).toBe('no-results');
        expect(c.emptyHint.textContent).toBe('no-results-hint');

        // Clearing restores the rows and hides the empty state again.
        c.findInput.value = '';
        c.inputChange({skipDebounce: true});
        expect(c.emptyState.hidden).toBe(true);
    });

    test('focusing the input with rows opens the panel and footer count', () => {
        const c = makeBar([
            new BlockItem('VAR', 'var score', 'v1'),
            new BlockItem('VAR', 'var lives', 'v2')
        ]);
        c.findInput.dispatchEvent(new FocusEvent('focus'));
        expect(c.dropdownOut.classList.contains('visible')).toBe(true);
        expect(c.findInput.getAttribute('aria-expanded')).toBe('true');
        expect(c.footer.hidden).toBe(false);
        expect(c.resultCount.textContent).toBe('result-count');
    });
});


describe('custom blocks in find-bar', () => {
    const messagesList = [{}, {}];

    test('define and call rows keep their mutation so they can be previewed as blocks', () => {
        const dropdown = new Dropdown({ScratchBlocks: {}, utils: {}, vm: {}, msg: k => k});
        const defMutation = {
            tagName: 'mutation', children: [], proccode: '跳跃 %s',
            argumentids: '["arg1"]', argumentnames: '["高度"]', argumentdefaults: '["10"]', warp: 'false'
        };
        const define = new BlockItem('define', '定义 跳跃 ()', 'def1', 0, 'procedures_definition');
        define.procMutation = defMutation;
        expect(dropdown.getBlockDataForPreview(define)).toEqual({
            type: 'procedures_definition', fields: null, mutation: defMutation
        });

        const callMutation = {tagName: 'mutation', children: [], proccode: '跳跃 %s',
            argumentids: '["arg1"]', warp: 'false'};
        const call = new BlockItem('call', '调用 跳跃 ()', 'call1', 0, 'procedures_call');
        call.procMutation = callMutation;
        expect(dropdown.getBlockDataForPreview(call)).toEqual({
            type: 'procedures_call', fields: null, mutation: callMutation
        });

        // Without mutation data there is nothing to draw: fall back to the text row.
        expect(dropdown.getBlockDataForPreview(
            new BlockItem('define', '定义 跳跃 ()', 'def2', 0, 'procedures_definition')
        )).toBe(null);
    });

    const field = text => ({getText: () => text, src_: null});
    const position = () => ({y: 100});

    const makeWorkspace = (blocks, rendered = true) => {
        const byId = new Map();
        for (const block of blocks) byId.set(block.id, block);
        return {
            getTopBlocks: () => (rendered ? blocks.filter(b => b.topLevel) : []),
            getAllBlocks: () => (rendered ? blocks : []),
            getBlockById: id => (rendered ? (byId.get(id) || null) : null),
            getVariableMap: () => ({getVariablesOfType: () => []})
        };
    };

    const makeBarWithWorkspace = (workspace, target) => {
        const c = makeController();
        c.ScratchBlocks = {getMainWorkspace: () => workspace};
        c.utils = {getEditingTarget: () => target};
        c.vm = {runtime: {getTargetForStage: () => null, targets: []}, on: () => {}, removeListener: () => {}};
        c.isSearchAllSprites = false;
        return c;
    };

    test('indexes custom blocks once and names argument reporters by their argument', () => {
        const protoLabel = {getProcCode: () => '跳跃 %s'};
        const define = {
            id: 'def1', type: 'procedures_definition', topLevel: true, isShadow_: false,
            inputList: [{fieldRow: [field('定义')]}],
            getChildren: () => [protoLabel],
            getRelativeToSurfaceXY: position
        };
        const call = {
            id: 'call1', type: 'procedures_call', isShadow_: false,
            inputList: [{fieldRow: [field('跳跃')]}],
            getProcCode: () => '跳跃 %s',
            getRelativeToSurfaceXY: position
        };
        const reporter = {
            id: 'rep1', type: 'argument_reporter_string_number', isShadow_: false,
            inputList: [{fieldRow: [field('高度')]}],
            getFieldValue: name => (name === 'VALUE' ? '高度' : ''),
            getRelativeToSurfaceXY: position
        };
        const target = {id: 't1', isStage: false, sprite: {name: 'Sprite1'}, blocks: {_blocks: {}}, variables: {}};
        const c = makeBarWithWorkspace(makeWorkspace([define, call, reporter]), target);

        const items = c.getScratchBlocks();
        const defineRow = items.find(i => i.cls === 'define');
        const callRow = items.find(i => i.cls === 'call');
        const reporterRow = items.find(i => i.cls === 'argument_reporter_string_number');

        expect(defineRow.procCode).toBe('定义 跳跃 %s');
        expect(defineRow.labelID).toBe('def1');
        expect(callRow.procCode).toBe('procedure-call:跳跃 %s');
        expect(callRow.labelID).toBe('call1');
        expect(reporterRow.procCode).toBe('高度');

        // The procedure name fields must not show up again as "procedures_call: ..." rows.
        const opcodes = items.map(i => i.procCode);
        expect(opcodes.some(text => text.startsWith('procedures_'))).toBe(false);
        expect(opcodes.some(text => text.startsWith('argument_reporter'))).toBe(false);
        expect(items.length).toBe(3);
    });

    test('unrendered custom blocks from the VM keep their mutation for previews', () => {
        const protoMutation = {
            tagName: 'mutation', children: [], proccode: '回转 %s',
            argumentids: '["arg1"]', argumentnames: '["角度"]', argumentdefaults: '["15"]', warp: 'false'
        };
        const callMutation = {
            tagName: 'mutation', children: [], proccode: '回转 %s',
            argumentids: '["arg1"]', argumentnames: '["角度"]', argumentdefaults: '["15"]', warp: 'false'
        };
        const vmBlocks = {
            def1: {
                opcode: 'procedures_definition', topLevel: true, y: 20, shadow: false, fields: {},
                inputs: {custom_block: {block: 'proto1', shadow: true}}
            },
            proto1: {opcode: 'procedures_prototype', shadow: true, mutation: protoMutation},
            call1: {
                opcode: 'procedures_call', topLevel: true, shadow: false, fields: {},
                mutation: callMutation, inputs: {arg1: {block: 'sh1', shadow: true}}
            },
            sh1: {opcode: 'text', shadow: true, fields: {TEXT: {value: '30'}}},
            rep1: {
                opcode: 'argument_reporter_string_number', shadow: false,
                fields: {VALUE: {value: '角度'}}, inputs: {}
            }
        };
        const target = {id: 't1', isStage: false, sprite: {name: 'Sprite1'}, blocks: {_blocks: vmBlocks}, variables: {}};
        const c = makeBarWithWorkspace(makeWorkspace([], false), target);

        const items = c.getScratchBlocks();
        const defineRow = items.find(i => i.cls === 'define');
        const callRow = items.find(i => i.cls === 'call');
        const reporterRow = items.find(i => i.cls === 'argument_reporter_string_number');

        expect(defineRow.procMutation).toBe(protoMutation);
        expect(defineRow.procCode).toBe('define-block:回转 %s');
        expect(callRow.procMutation).toBe(callMutation);
        expect(callRow.procCode).toBe('procedure-call:回转 %s');
        expect(reporterRow.procCode).toBe('角度');
        expect(reporterRow.vmFields).toEqual({VALUE: {value: '角度'}});

        // No "procedures_call: 回转" / "argument_reporter...: 角度" text duplicates.
        expect(items.some(i => i.isTextInputEntry)).toBe(false);
        expect(items.length).toBe(3);
    });

    test('indexes the return block of a custom block', () => {
        const returnBlock = {
            id: 'ret1', type: 'procedures_return', isShadow_: false,
            inputList: [{fieldRow: [field('返回')], connection: null}],
            getRelativeToSurfaceXY: position
        };
        const target = {id: 't1', isStage: false, sprite: {name: 'Sprite1'}, blocks: {_blocks: {}}, variables: {}};
        const rendered = makeBarWithWorkspace(makeWorkspace([returnBlock]), target).getScratchBlocks();
        const row = rendered.find(i => i.cls === 'procedures_return');
        expect(row).toBeTruthy();
        expect(row.procCode).toBe('procedures_return');
        expect(row.labelID).toBe('ret1');
        expect(row.isTextInputEntry).toBeUndefined();
        expect(rendered.length).toBe(1);
        // It belongs to the custom-blocks group, next to define and call rows.
        expect(getGroupOf(row)).toBe('custom');

        const vmBlocks = {
            ret1: {
                opcode: 'procedures_return', shadow: false, fields: {},
                inputs: {VALUE: {block: 'sh1', shadow: 'sh1'}}
            },
            sh1: {opcode: 'text', shadow: true, fields: {TEXT: {value: '结果'}}}
        };
        const vmTarget = {id: 't1', isStage: false, sprite: {name: 'Sprite1'}, blocks: {_blocks: vmBlocks}, variables: {}};
        const fromVm = makeBarWithWorkspace(makeWorkspace([], false), vmTarget).getScratchBlocks();
        const vmRow = fromVm.find(i => i.cls === 'procedures_return');
        expect(vmRow).toBeTruthy();
        expect(vmRow.labelID).toBe('ret1');
        expect(vmRow.vmFields).toEqual({});
        // No "procedures_return: 结果" duplicate text entry.
        expect(fromVm.some(i => i.isTextInputEntry)).toBe(false);
        expect(fromVm.length).toBe(1);
    });

    test('text input entries come from editable fields only, not labels or operator buttons', () => {
        class FieldLabel {
            constructor (text) {
                this.text = text;
            }
            getText () {
                return this.text;
            }
        }
        class FieldTextInput {
            constructor (text) {
                this.text = text;
            }
            getText () {
                return this.text;
            }
        }
        class FieldOperatorButton {
            constructor (text) {
                this.text = text;
            }
            getText () {
                return this.text;
            }
        }
        const andBlock = {
            id: 'and1', type: 'operator_and', isShadow_: false,
            inputList: [
                {fieldRow: []},
                {fieldRow: [new FieldLabel('与')]},
                {fieldRow: [new FieldOperatorButton('+')]}
            ],
            getRelativeToSurfaceXY: position
        };
        const textShadow = {
            id: 'txt1', type: 'text', isShadow_: true,
            inputList: [{fieldRow: [new FieldTextInput('跳跃高度')]}],
            getRelativeToSurfaceXY: position
        };
        const target = {id: 't1', isStage: false, sprite: {name: 'Sprite1'}, blocks: {_blocks: {}}, variables: {}};
        const items = makeBarWithWorkspace(makeWorkspace([andBlock, textShadow]), target).getScratchBlocks();
        const entries = items.filter(i => i.isTextInputEntry);

        // The typed value stays searchable as its own entry...
        expect(entries.length).toBe(1);
        expect(entries[0].procCode).toBe('text: 跳跃高度');
        // ...while the label and the +/- button must not turn into text-only rows.
        expect(entries.some(i => i.procCode.includes('+'))).toBe(false);
        expect(entries.some(i => i.procCode.includes('与'))).toBe(false);
    });
});
