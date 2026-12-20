import classNames from 'classnames';
import {getItem as getStorageItem} from '../../lib/utils/safe-storage.js';
import bindAll from 'lodash.bindall';
import PropTypes from 'prop-types';
import React from 'react';
import {defineMessages, injectIntl, intlShape} from 'react-intl';
import {Check, CheckSquare, Search, SearchX, X} from 'lucide-react';

import LibraryItem from '../../containers/library-item.jsx';
import Modal from '../../containers/windowed-modal.jsx';
import TagButton from '../../containers/tag-button.jsx';
import Spinner from '../spinner/spinner.jsx';
import Separator from '../tw-extension-separator/separator.jsx';
import RemovedTrademarks from '../tw-removed-trademarks/removed-trademarks.jsx';
import {
    ModalSidebar,
    ModalSidebarGroup,
    ModalSidebarGroupHeader,
    ModalSidebarItem,
    ModalSidebarLayout
} from '../modal-sidebar/modal-sidebar.jsx';
import {APP_NAME} from '../../lib/constants/brand.js';

import styles from './library.css';

const PAGE_SIZE = 40;

const messages = defineMessages({
    filterPlaceholder: {
        id: 'gui.library.filterPlaceholder',
        defaultMessage: 'Search',
        description: 'Placeholder text for library search field'
    },
    allTag: {
        id: 'gui.library.allTag',
        defaultMessage: 'All',
        description: 'Label for library tag to revert to all items after filtering by tag.'
    },
    clearSearch: {
        id: 'mw.library.clearSearch',
        defaultMessage: 'Clear search',
        description: 'Button that clears the library search field'
    },
    resultCount: {
        id: 'mw.library.resultCount',
        defaultMessage: '{count, plural, one {# item} other {# items}}',
        description: 'Number of matching items shown above a library grid'
    },
    batchSelect: {
        id: 'mw.library.batchSelect',
        defaultMessage: 'Batch select',
        description: 'Button that enables selecting multiple library items'
    },
    batchDone: {
        id: 'mw.library.batchDone',
        defaultMessage: 'Done',
        description: 'Button that exits library batch selection mode'
    },
    selectedCount: {
        id: 'mw.library.selectedCount',
        defaultMessage: '{count, plural, one {# selected} other {# selected}}',
        description: 'Number of selected items in batch selection mode'
    },
    selectAll: {
        id: 'mw.library.selectAll',
        defaultMessage: 'Select all',
        description: 'Button that selects all currently filtered library results'
    },
    deselectAll: {
        id: 'mw.library.deselectAll',
        defaultMessage: 'Deselect all',
        description: 'Button that deselects all currently filtered library results'
    },
    cancel: {
        id: 'mw.library.cancel',
        defaultMessage: 'Cancel',
        description: 'Button that cancels library batch selection'
    },
    addSelected: {
        id: 'mw.library.addSelected',
        defaultMessage: 'Add {count}',
        description: 'Button that adds the selected library items'
    },
    addSelectedNone: {
        id: 'mw.library.addSelectedNone',
        defaultMessage: 'Add selected',
        description: 'Disabled button that adds the selected library items'
    },
    emptyTitle: {
        id: 'mw.library.emptyTitle',
        defaultMessage: 'No matching items',
        description: 'Heading shown when a library search returns no results'
    },
    emptyHint: {
        id: 'mw.library.emptyHint',
        defaultMessage: 'Try a different keyword or category.',
        description: 'Hint shown when a library search returns no results'
    },
    showAll: {
        id: 'mw.library.showAll',
        defaultMessage: 'View all',
        description: 'Button that clears library filters and shows every item'
    }
});

const ALL_TAG = {tag: 'all', intlLabel: messages.allTag};

const canObserve = () =>
    typeof window !== 'undefined' && typeof window.IntersectionObserver !== 'undefined';

class LibraryComponent extends React.Component {
    constructor (props) {
        super(props);
        bindAll(this, [
            'handleClose',
            'handleFilterChange',
            'handleFilterClear',
            'handleMouseEnter',
            'handleMouseLeave',
            'handlePlayingEnd',
            'handleSelect',
            'handleFavorite',
            'handleTagClick',
            'handleSidebarTagClick',
            'handleBatchToggle',
            'handleBatchAdd',
            'handleToggleSelectAll',
            'handleResetFilters',
            'handleSentinelIntersection',
            'setFilteredDataRef',
            'setSentinelRef'
        ]);
        const favorites = this.readFavoritesFromStorage();
        this._isMounted = false;
        this._index = null;
        this._filteredCache = null;
        this._favoritesSource = null;
        this._favoritesSet = new Set();
        this._submitTimer = null;
        this.isSubmitting = false;
        this.sentinelEl = null;
        this._sentinelObserver = null;
        this.state = {
            playingItem: null,
            filterQuery: '',
            selectedTag: ALL_TAG.tag,
            canDisplay: false,
            favorites,
            initialFavorites: favorites,
            visibleCount: canObserve() ? PAGE_SIZE : Infinity,
            batchMode: false,
            selectedKeys: new Set(),
            _lastData: props.data
        };
    }
    static getDerivedStateFromProps (props, state) {
        if (props.data !== state._lastData) {
            return {
                _lastData: props.data,
                visibleCount: canObserve() ? PAGE_SIZE : Infinity,
                selectedKeys: new Set()
            };
        }
        return null;
    }
    componentDidMount () {
        this._isMounted = true;
        // Rendering all the items in the library can take a bit, so we'll always
        // show one frame with a loading spinner.
        setTimeout(() => {
            if (this._isMounted) {
                this.setState({
                    canDisplay: true
                });
            }
        });
        if (this.props.setStopHandler) this.props.setStopHandler(this.handlePlayingEnd);
        if (canObserve()) {
            this._sentinelObserver = new window.IntersectionObserver(this.handleSentinelIntersection, {
                root: this.filteredDataRef || null,
                rootMargin: '320px 0px'
            });
            if (this.sentinelEl) this._sentinelObserver.observe(this.sentinelEl);
        }
    }
    componentDidUpdate (prevProps, prevState) {
        if (prevProps.data !== this.props.data) {
            this._index = null;
            this._filteredCache = null;
            this.scrollToTop();
        }
        if (prevState.filterQuery !== this.state.filterQuery ||
            prevState.selectedTag !== this.state.selectedTag) {
            this.scrollToTop();
        }

        if (this.state.favorites !== prevState.favorites) {
            try {
                localStorage.setItem(this.getFavoriteStorageKey(), JSON.stringify(this.state.favorites));
            } catch (error) {
                // ignore
            }
        }
    }
    componentWillUnmount () {
        this._isMounted = false;
        if (this._sentinelObserver) {
            this._sentinelObserver.disconnect();
            this._sentinelObserver = null;
        }
        if (this._submitTimer) {
            clearTimeout(this._submitTimer);
            this._submitTimer = null;
        }
    }
    getItemKey (dataItem) {
        if (!dataItem) return '';
        const rawKey = dataItem[this.props.persistableKey];
        if (typeof rawKey === 'string' || typeof rawKey === 'number') return String(rawKey);
        if (rawKey && typeof rawKey === 'object' && rawKey.props && rawKey.props.defaultMessage) {
            return String(rawKey.props.defaultMessage);
        }
        if (dataItem.md5ext) return String(dataItem.md5ext);
        if (dataItem._md5) return String(dataItem._md5);
        if (dataItem.rawURL) return String(dataItem.rawURL);
        return '';
    }
    textOf (value) {
        if (typeof value === 'string') return value;
        if (value && value.props) {
            if (typeof value.props.defaultMessage === 'string') return value.props.defaultMessage;
            try {
                return this.props.intl.formatMessage(value.props, {APP_NAME});
            } catch (error) {
                return '';
            }
        }
        return '';
    }
    buildIndex () {
        const data = this.props.data;
        if (!Array.isArray(data)) return null;
        if (this._index && this._index.data === data && this._index.intl === this.props.intl) {
            return this._index;
        }
        const entries = [];
        const keyMap = new Map();
        const tagCounts = Object.create(null);
        for (const item of data) {
            if (item === '---' || !item) continue;
            const key = this.getItemKey(item);
            const tagsLower = Array.isArray(item.tags) ?
                item.tags.map(tag => String(tag).toLowerCase()) :
                [];
            const searchParts = tagsLower.slice();
            if (item.name) searchParts.push(this.textOf(item.name));
            if (item.description) searchParts.push(this.textOf(item.description));
            const entry = {
                item,
                key,
                tagsLower,
                searchText: searchParts.join('\n').toLowerCase()
            };
            entries.push(entry);
            if (key) keyMap.set(key, entry);
            for (const tag of tagsLower) {
                tagCounts[tag] = (tagCounts[tag] || 0) + 1;
            }
        }
        tagCounts[ALL_TAG.tag] = entries.length;
        this._index = {
            data,
            intl: this.props.intl,
            entries,
            keyMap,
            tagCounts
        };
        this._filteredCache = null;
        return this._index;
    }
    _getFavoritesSet (favorites, existingCache) {
        if (existingCache && existingCache.favoritesSet && existingCache.favorites === favorites) {
            return existingCache.favoritesSet;
        }
        if (this._favoritesSource !== favorites) {
            this._favoritesSource = favorites;
            this._favoritesSet = new Set(favorites);
        }
        return this._favoritesSet;
    }
    getFilteredData () {
        const index = this.buildIndex();
        if (!index) return null;
        const {filterQuery, selectedTag, initialFavorites} = this.state;
        const cache = this._filteredCache;
        if (cache &&
            cache.index === index &&
            cache.query === filterQuery &&
            cache.tag === selectedTag &&
            cache.favorites === initialFavorites) {
            return cache.items;
        }
        const favoritesSet = this._getFavoritesSet(initialFavorites, cache);
        let items;
        let count = 0;
        if (selectedTag === ALL_TAG.tag && !filterQuery) {
            const favoriteItems = [];
            for (const entry of index.entries) {
                if (favoritesSet.has(entry.item[this.props.persistableKey])) {
                    favoriteItems.push({
                        ...entry.item,
                        key: `favorite-${entry.key}`
                    });
                }
            }
            if (favoriteItems.length) favoriteItems.push('---');
            items = favoriteItems.concat(index.entries.map(entry => entry.item));
            count = index.entries.length;
        } else {
            const query = filterQuery.toLowerCase();
            const favoriteItems = [];
            const otherItems = [];
            for (const entry of index.entries) {
                if (selectedTag !== ALL_TAG.tag && !entry.tagsLower.includes(selectedTag)) continue;
                if (query && !entry.searchText.includes(query)) continue;
                count++;
                if (favoritesSet.has(entry.item[this.props.persistableKey])) {
                    favoriteItems.push(entry.item);
                } else {
                    otherItems.push(entry.item);
                }
            }
            items = favoriteItems.concat(otherItems);
        }
        this._filteredCache = {
            index,
            query: filterQuery,
            tag: selectedTag,
            favorites: initialFavorites,
            favoritesSet,
            items,
            count
        };
        return items;
    }
    getFilteredCount () {
        this.getFilteredData();
        return this._filteredCache ? this._filteredCache.count : 0;
    }
    handleSelect (id) {
        const filteredData = this.getFilteredData();
        const item = filteredData && filteredData[id];
        if (!item || item === '---') return;
        if (this.state.batchMode) {
            this.toggleSelection(this.getItemKey(item));
            return;
        }
        if (this.isSubmitting) return;
        this.markSubmitting();
        this.handleClose();
        this.props.onItemSelected(item);
    }
    markSubmitting () {
        this.isSubmitting = true;
        this._submitTimer = setTimeout(() => {
            this.isSubmitting = false;
            this._submitTimer = null;
        }, 600);
    }
    toggleSelection (key) {
        if (!key) return;
        this.setState(prevState => {
            const selectedKeys = new Set(prevState.selectedKeys);
            if (selectedKeys.has(key)) {
                selectedKeys.delete(key);
            } else {
                selectedKeys.add(key);
            }
            return {selectedKeys};
        });
    }
    handleBatchToggle () {
        this.setState(prevState => ({
            batchMode: !prevState.batchMode,
            selectedKeys: new Set()
        }));
    }
    handleToggleSelectAll () {
        const filteredData = this.getFilteredData();
        if (!filteredData) return;
        const keys = [];
        const selectedKeys = this.state.selectedKeys;
        let allSelected = true;
        for (const item of filteredData) {
            if (item === '---') continue;
            const key = this.getItemKey(item);
            if (!key) continue;
            keys.push(key);
            if (!selectedKeys.has(key)) allSelected = false;
        }
        this.setState(prevState => {
            const nextKeys = new Set(prevState.selectedKeys);
            for (const key of keys) {
                if (allSelected) {
                    nextKeys.delete(key);
                } else {
                    nextKeys.add(key);
                }
            }
            return {selectedKeys: nextKeys};
        });
    }
    handleBatchAdd () {
        if (this.isSubmitting) return;
        const index = this.buildIndex();
        if (!index || !this.state.selectedKeys.size) return;
        const items = [];
        for (const key of this.state.selectedKeys) {
            const entry = index.keyMap.get(key);
            if (entry) items.push(entry.item);
        }
        if (!items.length) return;
        this.markSubmitting();
        this.handleClose();
        if (this.props.onItemsSelected) {
            this.props.onItemsSelected(items);
        } else {
            items.forEach(item => this.props.onItemSelected(item));
        }
    }
    handleResetFilters () {
        this.setState({
            filterQuery: '',
            selectedTag: ALL_TAG.tag,
            visibleCount: canObserve() ? PAGE_SIZE : Infinity
        });
    }
    handleSentinelIntersection (entries) {
        if (!entries || !entries.some(entry => entry.isIntersecting)) return;
        this.loadMore();
    }
    loadMore () {
        const filteredData = this.getFilteredData();
        const total = filteredData ? filteredData.length : 0;
        this.setState(prevState => {
            if (prevState.visibleCount >= total) return null;
            return {
                visibleCount: Math.min(total, prevState.visibleCount + PAGE_SIZE)
            };
        }, () => {
            // Re-observe so the observer re-checks the sentinel if it is still
            // inside the root margin after a new chunk was mounted.
            if (this.sentinelEl && this._sentinelObserver) {
                this._sentinelObserver.unobserve(this.sentinelEl);
                this._sentinelObserver.observe(this.sentinelEl);
            }
        });
    }
    readFavoritesFromStorage () {
        let data;
        try {
            data = JSON.parse(getStorageItem(this.getFavoriteStorageKey()));
        } catch (error) {
            // ignore
        }
        if (!Array.isArray(data)) {
            data = [];
        }
        return data;
    }
    getFavoriteStorageKey () {
        return `tw:library-favorites:${this.props.id}`;
    }
    handleFavorite (id) {
        const filteredData = this.getFilteredData();
        const data = filteredData && filteredData[id];
        if (!data || data === '---') return;
        const key = data[this.props.persistableKey];
        this.setState(oldState => ({
            favorites: oldState.favorites.includes(key) ? (
                oldState.favorites.filter(i => i !== key)
            ) : (
                [...oldState.favorites, key]
            )
        }));
    }
    handleClose () {
        if (this.props.onRequestClose) {
            this.props.onRequestClose();
        }
    }
    stopPreviewIfPlaying () {
        if (this.state.playingItem !== null && this.props.onItemMouseLeave) {
            const filteredData = this.getFilteredData();
            const item = filteredData && filteredData[this.state.playingItem];
            if (item && item !== '---') {
                this.props.onItemMouseLeave(item);
            }
        }
    }
    handleSidebarTagClick (event) {
        this.handleTagClick(event.currentTarget.value);
    }
    handleTagClick (tag) {
        const page = canObserve() ? PAGE_SIZE : Infinity;
        if (this.state.playingItem === null) {
            this.setState({
                filterQuery: '',
                selectedTag: tag.toLowerCase(),
                visibleCount: page
            });
        } else {
            this.stopPreviewIfPlaying();
            this.setState({
                filterQuery: '',
                playingItem: null,
                selectedTag: tag.toLowerCase(),
                visibleCount: page
            });
        }
    }
    handleMouseEnter (id) {
        // don't restart if mouse over already playing item
        const filteredData = this.getFilteredData();
        const item = filteredData && filteredData[id];
        if (!item || item === '---') return;
        if (this.props.onItemMouseEnter && this.state.playingItem !== id) {
            this.props.onItemMouseEnter(item);
            this.setState({
                playingItem: id
            });
        }
    }
    handleMouseLeave (id) {
        const filteredData = this.getFilteredData();
        const item = filteredData && filteredData[id];
        if (!item || item === '---') return;
        if (this.props.onItemMouseLeave) {
            this.props.onItemMouseLeave(item);
            this.setState({
                playingItem: null
            });
        }
    }
    handlePlayingEnd () {
        if (this.state.playingItem !== null) {
            this.setState({
                playingItem: null
            });
        }
    }
    handleFilterChange (event) {
        const filterQuery = event.target.value;
        const page = canObserve() ? PAGE_SIZE : Infinity;
        if (this.state.playingItem === null) {
            this.setState({
                filterQuery,
                selectedTag: ALL_TAG.tag,
                visibleCount: page
            });
        } else {
            this.stopPreviewIfPlaying();
            this.setState({
                filterQuery,
                playingItem: null,
                selectedTag: ALL_TAG.tag,
                visibleCount: page
            });
        }
    }
    handleFilterClear () {
        this.setState({
            filterQuery: '',
            visibleCount: canObserve() ? PAGE_SIZE : Infinity
        });
    }
    scrollToTop () {
        if (this.filteredDataRef) {
            this.filteredDataRef.scrollTop = 0;
        }
    }
    setFilteredDataRef (ref) {
        this.filteredDataRef = ref;
    }
    setSentinelRef (ref) {
        if (this.sentinelEl === ref) return;
        if (this.sentinelEl && this._sentinelObserver) {
            this._sentinelObserver.unobserve(this.sentinelEl);
        }
        this.sentinelEl = ref;
        if (ref && this._sentinelObserver) {
            this._sentinelObserver.observe(ref);
        }
    }
    labelOf (tag) {
        if (typeof tag.intlLabel === 'string') return tag.intlLabel;
        return this.props.intl.formatMessage(tag.intlLabel);
    }
    isFavorite (dataItem) {
        const favoritesSet = this._getFavoritesSet(this.state.favorites, this._filteredCache);
        return favoritesSet.has(dataItem[this.props.persistableKey]);
    }
    render () {
        const filteredData = this.state.canDisplay && this.props.data && this.getFilteredData();
        const resultCount = filteredData ? this.getFilteredCount() : 0;
        const libraryIndex = this.buildIndex();
        const tagCounts = libraryIndex ? libraryIndex.tagCounts : null;
        const sidebarTags = [ALL_TAG].concat(this.props.tags || []);
        const visibleData = filteredData ? filteredData.slice(0, this.state.visibleCount) : null;
        const hasMore = filteredData ? this.state.visibleCount < filteredData.length : false;
        const isBatch = this.state.batchMode;
        const selectedKeys = this.state.selectedKeys;
        const isBackdropLibrary = this.props.id === 'backdropLibrary';
        const isSoundLibrary = this.props.id === 'soundLibrary';
        let allFilteredSelected = false;
        if (isBatch && filteredData && resultCount > 0) {
            allFilteredSelected = true;
            for (const item of filteredData) {
                if (item === '---') continue;
                const key = this.getItemKey(item);
                if (!key || !selectedKeys.has(key)) {
                    allFilteredSelected = false;
                    break;
                }
            }
        }
        const formattedClearSearch = this.props.intl.formatMessage(messages.clearSearch);
        return (
            <Modal
                className={styles.libraryModalContent}
                contentLabel={this.props.title}
                id={this.props.id}
                visible={this.props.visible}
                onRequestClose={this.handleClose}
                width={1000}
                height={750}
            >
                <ModalSidebarLayout className={styles.layout}>
                    {this.props.tags && (
                        <ModalSidebar
                            ariaLabel={this.props.title}
                            width="wide"
                        >
                            <ModalSidebarGroup>
                                <ModalSidebarGroupHeader label={this.props.title} />
                                {sidebarTags.map(tag => {
                                    const tagId = tag.tag.toLowerCase();
                                    return (
                                        <ModalSidebarItem
                                            key={tag.tag}
                                            count={tagCounts ? tagCounts[tagId] : null}
                                            label={this.labelOf(tag)}
                                            selected={this.state.selectedTag === tagId}
                                            value={tag.tag}
                                            onClick={this.handleSidebarTagClick}
                                        />
                                    );
                                })}
                            </ModalSidebarGroup>
                        </ModalSidebar>
                    )}
                    <div className={styles.content}>
                        <div className={styles.toolbar}>
                            {this.props.filterable && (
                                <div className={styles.searchRow}>
                                    <Search
                                        aria-hidden="true"
                                        className={styles.searchIcon}
                                        size={17}
                                    />
                                    <input
                                        aria-label={this.props.intl.formatMessage(messages.filterPlaceholder)}
                                        className={styles.search}
                                        placeholder={this.props.intl.formatMessage(messages.filterPlaceholder)}
                                        type="text"
                                        value={this.state.filterQuery}
                                        onChange={this.handleFilterChange}
                                        autoFocus
                                    />
                                    {this.state.filterQuery && (
                                        <button
                                            aria-label={formattedClearSearch}
                                            className={styles.searchClear}
                                            title={formattedClearSearch}
                                            type="button"
                                            onClick={this.handleFilterClear}
                                        >
                                            <X size={14} />
                                        </button>
                                    )}
                                </div>
                            )}
                            {filteredData && (
                                <span className={styles.resultCount}>
                                    {this.props.intl.formatMessage(messages.resultCount, {count: resultCount})}
                                </span>
                            )}
                            <button
                                aria-pressed={isBatch}
                                className={classNames(styles.batchToggle, {
                                    [styles.batchToggleActive]: isBatch
                                })}
                                title={this.props.intl.formatMessage(
                                    isBatch ? messages.batchDone : messages.batchSelect
                                )}
                                type="button"
                                onClick={this.handleBatchToggle}
                            >
                                <CheckSquare
                                    aria-hidden="true"
                                    size={16}
                                />
                                <span>
                                    {this.props.intl.formatMessage(
                                        isBatch ? messages.batchDone : messages.batchSelect
                                    )}
                                </span>
                            </button>
                        </div>
                        <div
                            className={styles.libraryScroll}
                            ref={this.setFilteredDataRef}
                        >
                            {!filteredData && (
                                <div className={styles.spinnerWrapper}>
                                    <Spinner
                                        large
                                        level="primary"
                                    />
                                </div>
                            )}
                            {filteredData && resultCount === 0 && (
                                <div className={styles.emptyState}>
                                    <div className={styles.emptyIcon}>
                                        <SearchX
                                            aria-hidden="true"
                                            size={26}
                                        />
                                    </div>
                                    <div className={styles.emptyTitle}>
                                        {this.props.intl.formatMessage(messages.emptyTitle)}
                                    </div>
                                    <div className={styles.emptyHint}>
                                        {this.props.intl.formatMessage(messages.emptyHint)}
                                    </div>
                                    <button
                                        className={styles.emptyAction}
                                        type="button"
                                        onClick={this.handleResetFilters}
                                    >
                                        {this.props.intl.formatMessage(messages.showAll)}
                                    </button>
                                </div>
                            )}
                            {filteredData && resultCount > 0 && (
                                <div
                                    className={classNames(styles.libraryScrollGrid, {
                                        [styles.gridBackdrop]: isBackdropLibrary,
                                        [styles.gridSound]: isSoundLibrary
                                    })}
                                >
                                    {visibleData.map((dataItem, itemIndex) => (
                                        dataItem === '---' ? (
                                            <Separator key={`separator-${itemIndex}`} />
                                        ) : (
                                            <LibraryItem
                                                key={`${dataItem.key || this.getItemKey(dataItem)}-${itemIndex}`}
                                                bluetoothRequired={dataItem.bluetoothRequired}
                                                collaborator={dataItem.collaborator}
                                                description={dataItem.description}
                                                disabled={dataItem.disabled}
                                                extensionId={dataItem.extensionId}
                                                href={dataItem.href}
                                                featured={dataItem.featured}
                                                hidden={dataItem.hidden}
                                                iconMd5={dataItem.costumes ?
                                                    dataItem.costumes[0].md5ext : dataItem.md5ext}
                                                iconRawURL={dataItem.rawURL}
                                                icons={dataItem.costumes}
                                                id={itemIndex}
                                                isBackdrop={isBackdropLibrary}
                                                isSound={isSoundLibrary}
                                                incompatibleWithScratch={dataItem.incompatibleWithScratch}
                                                favorite={this.isFavorite(dataItem)}
                                                onFavorite={this.handleFavorite}
                                                insetIconURL={dataItem.insetIconURL}
                                                internetConnectionRequired={dataItem.internetConnectionRequired}
                                                isPlaying={this.state.playingItem === itemIndex}
                                                name={dataItem.name}
                                                credits={dataItem.credits}
                                                samples={dataItem.samples}
                                                docsURI={dataItem.docsURI}
                                                showPlayButton={this.props.showPlayButton}
                                                selected={selectedKeys.has(this.getItemKey(dataItem))}
                                                selectionMode={isBatch}
                                                onMouseEnter={this.handleMouseEnter}
                                                onMouseLeave={this.handleMouseLeave}
                                                onSelect={this.handleSelect}
                                            />
                                        )
                                    ))}
                                    {hasMore && (
                                        <div
                                            aria-hidden="true"
                                            className={styles.sentinel}
                                            ref={this.setSentinelRef}
                                        />
                                    )}
                                    {this.props.removedTrademarks && (
                                        <React.Fragment>
                                            <Separator />
                                            <RemovedTrademarks />
                                        </React.Fragment>
                                    )}
                                </div>
                            )}
                        </div>
                        {isBatch && (
                            <div className={styles.batchBar}>
                                <span className={styles.batchInfo}>
                                    {this.props.intl.formatMessage(messages.selectedCount, {
                                        count: selectedKeys.size
                                    })}
                                </span>
                                {resultCount > 0 && (
                                    <button
                                        className={styles.batchLink}
                                        type="button"
                                        onClick={this.handleToggleSelectAll}
                                    >
                                        {this.props.intl.formatMessage(allFilteredSelected ?
                                            messages.deselectAll : messages.selectAll)}
                                    </button>
                                )}
                                <div className={styles.batchActions}>
                                    <button
                                        className={styles.batchCancel}
                                        type="button"
                                        onClick={this.handleBatchToggle}
                                    >
                                        {this.props.intl.formatMessage(messages.cancel)}
                                    </button>
                                    <button
                                        className={styles.batchConfirm}
                                        disabled={selectedKeys.size === 0}
                                        type="button"
                                        onClick={this.handleBatchAdd}
                                    >
                                        <Check
                                            aria-hidden="true"
                                            size={15}
                                        />
                                        <span>
                                            {this.props.intl.formatMessage(
                                                selectedKeys.size > 0 ?
                                                    messages.addSelected : messages.addSelectedNone,
                                                {count: selectedKeys.size}
                                            )}
                                        </span>
                                    </button>
                                </div>
                            </div>
                        )}
                    </div>
                </ModalSidebarLayout>
            </Modal>
        );
    }
}

LibraryComponent.propTypes = {
    data: PropTypes.oneOfType([
        PropTypes.arrayOf(PropTypes.oneOfType([
            /* eslint-disable react/no-unused-prop-types, lines-around-comment */
            // An item in the library
            PropTypes.shape({
                // @todo remove md5/rawURL prop from library, refactor to use storage
                md5: PropTypes.string,
                name: PropTypes.oneOfType([
                    PropTypes.string,
                    PropTypes.node
                ]),
                rawURL: PropTypes.string
            }),
            PropTypes.string
            /* eslint-enable react/no-unused-prop-types, lines-around-comment */
        ])),
        PropTypes.instanceOf(Promise)
    ]),
    filterable: PropTypes.bool,
    id: PropTypes.string.isRequired,
    persistableKey: PropTypes.string,
    intl: intlShape.isRequired,
    onItemMouseEnter: PropTypes.func,
    onItemMouseLeave: PropTypes.func,
    onItemSelected: PropTypes.func,
    onItemsSelected: PropTypes.func,
    onRequestClose: PropTypes.func,
    setStopHandler: PropTypes.func,
    showPlayButton: PropTypes.bool,
    tags: PropTypes.arrayOf(PropTypes.shape(TagButton.propTypes)),
    title: PropTypes.string.isRequired,
    visible: PropTypes.bool,
    removedTrademarks: PropTypes.bool
};

LibraryComponent.defaultProps = {
    filterable: true,
    persistableKey: 'name',
    showPlayButton: false
};

export default injectIntl(LibraryComponent);
