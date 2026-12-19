import PropTypes from 'prop-types';
import React from 'react';
import {FormattedMessage, injectIntl, intlShape} from 'react-intl';
import {connect} from 'react-redux';
import classNames from 'classnames';

import {Theme} from '../../lib/themes/index.js';
import {setTheme} from '../../reducers/theme.js';
import {applyTheme} from '../../lib/themes/themePersistance.js';
import {
    loadGoogleFont,
    searchGoogleFonts,
    getGoogleFontsList,
    getPopularGoogleFonts,
    getCachedGoogleFontsList,
    isPopularGoogleFont
} from '../../lib/themes/google-fonts.js';
import {normalizeFontFamilyName} from '../../lib/themes/fonts.js';
import {
    Check,
    ChevronRight,
    FileUp,
    Globe,
    History,
    Monitor,
    RotateCcw,
    Search,
    X
} from 'lucide-react';

import styles from './mw-fonts-window.css';
import FontRow from './font-row.jsx';
import AddSystemFont from '../tw-fonts-modal/add-system-font.jsx';
import AddCustomFont from '../tw-fonts-modal/add-custom-font.jsx';
import ManageFont from '../tw-fonts-modal/manage-font.jsx';

const FONT_FORMATS = ['ttf', 'otf', 'woff', 'woff2'];
const FORMAT_LIST = FONT_FORMATS.map(ext => `.${ext}`).join(', ');

const getFontFamily = font => (typeof font === 'string' ? font : font.family);

// Decide whether a family is a Google Font without waiting on the network.
// Uses the fetched list when available, otherwise the bundled popular list.
const isKnownGoogleFont = family => {
    const target = normalizeFontFamilyName(family).toLowerCase();
    if (!target) return false;
    const cached = getCachedGoogleFontsList();
    if (cached) return cached.some(font => getFontFamily(font).toLowerCase() === target);
    return isPopularGoogleFont(target);
};

class MWFontsWindow extends React.Component {
    constructor (props) {
        super(props);
        this.state = {
            activeTab: 'google',
            googleFontInput: '',
            popularFonts: getPopularGoogleFonts(),
            searchResults: [],
            loading: false,
            localFonts: [],
            localScreen: ''
        };
        this.searchTimeout = null;
        this._isMounted = false;
    }

    componentDidMount () {
        this._isMounted = true;
        const fontManager = this.getFontManager();
        if (fontManager) {
            this.refreshLocalFonts();
            fontManager.on('change', this.refreshLocalFonts);
        }
        // Load the fonts that are currently visible so their previews actually
        // render in the correct typeface. Previously they were only loaded when
        // the user clicked one, so every preview fell back to the default font.
        this.loadPreviewFonts(this.getGoogleDisplayFonts());
        this.loadHistoryPreviewFonts();
    }

    componentWillUnmount () {
        this._isMounted = false;
        const fontManager = this.getFontManager();
        if (fontManager) fontManager.off('change', this.refreshLocalFonts);
        if (this.searchTimeout) clearTimeout(this.searchTimeout);
    }

    loadPreviewFonts = families => {
        const loaded = new Set();
        for (const font of families) {
            const family = getFontFamily(font);
            if (!family || loaded.has(family)) continue;
            loaded.add(family);
            // Failures (offline, unavailable font) just keep the fallback font.
            loadGoogleFont(family).catch(() => {});
        }
    };

    // Recent fonts may come from a previous session, where only the selected
    // font is loaded by the theme. Load the Google ones so their previews work,
    // without blocking the UI on requests to Google Fonts.
    loadHistoryPreviewFonts = () => {
        const history = [...new Set(
            (this.props.theme.fonts.history || [])
                .map(normalizeFontFamilyName)
                .filter(Boolean)
        )];
        history.filter(isKnownGoogleFont).forEach(family => {
            loadGoogleFont(family).catch(() => {});
        });
        // Warm the full list in the background so non-popular Google families
        // in history can still be recognized when clicked later.
        getGoogleFontsList().catch(() => {});
    };

    getFontManager = () => this.props.vm?.runtime?.fontManager || null;

    refreshLocalFonts = () => {
        const fontManager = this.getFontManager();
        if (fontManager) {
            this.setState({localFonts: fontManager.getFonts()});
        }
    };

    setSelectedFont = ({google = [], system = [], historyFont} = {}) => {
        const family = normalizeFontFamilyName(historyFont);
        const currentHistory = (this.props.theme.fonts.history || [])
            .map(normalizeFontFamilyName)
            .filter(Boolean);
        const history = family ?
            [
                ...currentHistory.filter(f => f.toLowerCase() !== family.toLowerCase()),
                family
            ].slice(-10) :
            currentHistory;

        const newFonts = {
            google: google.map(normalizeFontFamilyName).filter(Boolean),
            system: system.map(normalizeFontFamilyName).filter(Boolean),
            history
        };
        this.props.onChangeTheme(this.props.theme.set('fonts', newFonts));
    };

    resetFonts = () => this.setSelectedFont({google: [], system: []});

    getSelectedFontName = () =>
        normalizeFontFamilyName(this.props.theme.fonts.google[0]) ||
        normalizeFontFamilyName(this.props.theme.fonts.system[0]) || null;

    handleResetFonts = () => this.resetFonts();

    handleSelectGoogleFont = family => {
        this.addGoogleFont(family);
    };

    handleSelectRecentFont = family => {
        this.selectFromHistory(family);
    };

    handleSelectSystemFont = family => {
        if (family) this.setSelectedFont({system: [family], historyFont: family});
    };

    handleFontAdded = family => {
        if (family) this.setSelectedFont({system: [family], historyFont: family});
    };

    handleOpenSystemScreen = () => this.setState({localScreen: 'system'});

    handleOpenCustomScreen = () => this.setState({localScreen: 'custom'});

    handleCloseSubScreen = () => this.setState({localScreen: ''});

    handleTabClick = e => this.setState({activeTab: e.currentTarget.dataset.tab});

    // DRY: Unified history selection. Must not await network requests, or a
    // blocked/slow Google Fonts endpoint makes clicking a recent font do nothing.
    selectFromHistory = family => {
        const normalized = normalizeFontFamilyName(family);
        if (!normalized) return;
        if (isKnownGoogleFont(normalized)) {
            this.setSelectedFont({google: [normalized], historyFont: normalized});
            loadGoogleFont(normalized).catch(() => {});
        } else {
            this.setSelectedFont({system: [normalized], historyFont: normalized});
        }
    };

    // DRY: Google Fonts handling
    handleGoogleFontInputChange = e => {
        const value = e.target.value;
        this.setState({googleFontInput: value});

        if (this.searchTimeout) clearTimeout(this.searchTimeout);
        this.searchTimeout = setTimeout(() => this.searchGoogleFonts(value), 300);
    };

    handleClearGoogleSearch = () => {
        if (this.searchTimeout) clearTimeout(this.searchTimeout);
        this.setState({
            googleFontInput: '',
            searchResults: [],
            loading: false
        });
    };

    searchGoogleFonts = async query => {
        const trimmed = query.trim();
        if (!trimmed) return this.setState({searchResults: [], loading: false});

        this.setState({loading: true});
        try {
            const results = await searchGoogleFonts(trimmed);
            if (this._isMounted) {
                this.setState({searchResults: results});
                this.loadPreviewFonts(results);
            }
        } catch (err) {
            console.error('Error searching Google Fonts:', err);
            if (this._isMounted) this.setState({searchResults: []});
        } finally {
            if (this._isMounted) this.setState({loading: false});
        }
    };

    addGoogleFont = async fontFamily => {
        const family = normalizeFontFamilyName(fontFamily);
        if (!family) return;

        // Apply the selection immediately; the webfont loads in the background
        // and falls back to system fonts if Google Fonts is unreachable.
        this.setSelectedFont({google: [family], historyFont: family});
        this.setState({googleFontInput: ''});
        try {
            await loadGoogleFont(family);
        } catch (err) {
            console.warn('Error loading Google Font:', err);
        }
    };

    handleGoogleInputKeyDown = e => {
        if (e.key === 'Enter' && this.getGoogleDisplayFonts().length > 0) {
            this.addGoogleFont(getFontFamily(this.getGoogleDisplayFonts()[0]));
        }
    };

    getGoogleDisplayFonts = () =>
        (this.state.googleFontInput.trim() ?
            this.state.searchResults :
            this.state.popularFonts.slice(0, 5));

    renderGoogleTab = () => {
        const {intl} = this.props;
        const query = this.state.googleFontInput.trim();
        const displayFonts = this.getGoogleDisplayFonts();
        const selectedFont = this.getSelectedFontName();

        return (
            <div className={styles.pane}>
                <div className={styles.searchBox}>
                    <Search
                        size={15}
                        className={styles.searchIcon}
                    />
                    <input
                        type="text"
                        className={styles.searchInput}
                        placeholder={intl.formatMessage({
                            defaultMessage: 'Search Google Fonts...',
                            description: 'Placeholder text for Google Fonts search input',
                            id: 'tw.fonts.googleFontsSearch'
                        })}
                        value={this.state.googleFontInput}
                        onChange={this.handleGoogleFontInputChange}
                        onKeyDown={this.handleGoogleInputKeyDown}
                    />
                    {this.state.googleFontInput && (
                        <button
                            type="button"
                            className={styles.searchClear}
                            onClick={this.handleClearGoogleSearch}
                            title={intl.formatMessage({
                                defaultMessage: 'Clear search',
                                description: 'Tooltip for clearing the font search input',
                                id: 'mw.fonts.clearSearch'
                            })}
                        >
                            <X size={14} />
                        </button>
                    )}
                </div>
                {this.state.loading ? (
                    <div className={styles.emptyState}>
                        <FormattedMessage
                            defaultMessage="Searching…"
                            id="tw.fonts.searching"
                        />
                    </div>
                ) : query && displayFonts.length === 0 ? (
                    <div className={styles.emptyState}>
                        <FormattedMessage
                            defaultMessage="No results"
                            id="tw.fonts.noResults"
                        />
                    </div>
                ) : (
                    <div className={classNames(styles.listBox, styles.scrollBox)}>
                        {displayFonts.map(font => {
                            const family = getFontFamily(font);
                            return (
                                <FontRow
                                    key={family}
                                    family={family}
                                    selected={selectedFont === family}
                                    onSelect={this.handleSelectGoogleFont}
                                />
                            );
                        })}
                    </div>
                )}
            </div>
        );
    };

    renderLocalTab = () => {
        const {localFonts} = this.state;
        const fontManager = this.getFontManager();
        const selectedFont = this.getSelectedFontName();

        return (
            <div className={styles.pane}>
                <div className={classNames(styles.scrollBox, styles.tabScroll)}>
                    <div className={styles.section}>
                        <div className={styles.sectionHead}>
                            <span className={styles.sectionTitle}>
                                <FormattedMessage
                                    defaultMessage="Add a font"
                                    id="tw.fonts.addFont"
                                />
                            </span>
                        </div>
                        <div className={styles.actionList}>
                            <button
                                type="button"
                                className={styles.actionCard}
                                onClick={this.handleOpenSystemScreen}
                            >
                                <span className={styles.actionIcon}>
                                    <Monitor size={18} />
                                </span>
                                <span className={styles.actionText}>
                                    <span className={styles.actionTitle}>
                                        <FormattedMessage
                                            defaultMessage="Add a system font"
                                            id="tw.fonts.system1"
                                        />
                                    </span>
                                    <span className={styles.actionDesc}>
                                        <FormattedMessage
                                            defaultMessage={'May work in Scratch, but will not appear correctly ' +
                                                'for everyone.'}
                                            id="tw.fonts.system2"
                                        />
                                    </span>
                                </span>
                                <ChevronRight
                                    size={16}
                                    className={styles.actionChevron}
                                />
                            </button>
                            <button
                                type="button"
                                className={styles.actionCard}
                                onClick={this.handleOpenCustomScreen}
                            >
                                <span className={styles.actionIcon}>
                                    <FileUp size={18} />
                                </span>
                                <span className={styles.actionText}>
                                    <span className={styles.actionTitle}>
                                        <FormattedMessage
                                            defaultMessage="Add font from a file"
                                            id="tw.fonts.custom1"
                                        />
                                    </span>
                                    <span className={styles.actionDesc}>
                                        <FormattedMessage
                                            defaultMessage={'Usually will not work in Scratch. ' +
                                                'Supported formats: {formats}.'}
                                            id="tw.fonts.custom2"
                                            values={{formats: FORMAT_LIST}}
                                        />
                                    </span>
                                </span>
                                <ChevronRight
                                    size={16}
                                    className={styles.actionChevron}
                                />
                            </button>
                        </div>
                    </div>

                    <div className={styles.section}>
                        <div className={styles.sectionHead}>
                            <span className={styles.sectionTitle}>
                                <FormattedMessage
                                    defaultMessage="Installed fonts"
                                    id="mw.fonts.installed"
                                />
                            </span>
                            {localFonts.length > 0 && (
                                <span className={styles.countBadge}>{localFonts.length}</span>
                            )}
                        </div>
                        {fontManager && localFonts.length > 0 ? (
                            <div className={styles.installedList}>
                                {localFonts.map((font, i) => (
                                    <ManageFont
                                        key={i}
                                        {...font}
                                        index={i}
                                        fontManager={fontManager}
                                        selected={selectedFont === font.name}
                                        onSelect={this.handleSelectSystemFont}
                                    />
                                ))}
                            </div>
                        ) : (
                            <div className={styles.emptyHint}>
                                <FormattedMessage
                                    defaultMessage="No fonts added yet."
                                    id="tw.fonts.none"
                                />
                            </div>
                        )}
                    </div>
                </div>
            </div>
        );
    };

    renderRecentTab = () => {
        const seen = new Set();
        const recentFonts = [...(this.props.theme.fonts.history || [])]
            .reverse()
            .map(normalizeFontFamilyName)
            .filter(family => {
                if (!family) return false;
                const key = family.toLowerCase();
                if (seen.has(key)) return false;
                seen.add(key);
                return true;
            });
        const selectedFont = this.getSelectedFontName();

        if (recentFonts.length === 0) {
            return (
                <div className={styles.pane}>
                    <div className={styles.emptyState}>
                        <History
                            size={28}
                            className={styles.emptyIcon}
                        />
                        <FormattedMessage
                            defaultMessage="No recent fonts"
                            id="tw.fonts.noRecent"
                        />
                    </div>
                </div>
            );
        }

        return (
            <div className={styles.pane}>
                <div className={classNames(styles.listBox, styles.scrollBox)}>
                    {recentFonts.map(font => (
                        <FontRow
                            key={font}
                            family={font}
                            selected={selectedFont === font}
                            onSelect={this.handleSelectRecentFont}
                        />
                    ))}
                </div>
            </div>
        );
    };

    render () {
        const {intl} = this.props;
        const {activeTab, localScreen} = this.state;
        const fontManager = this.getFontManager();

        if (localScreen && fontManager) {
            return (
                <div className={styles.root}>
                    <div className={styles.subWrap}>
                        {localScreen === 'system' ? (
                            <AddSystemFont
                                fontManager={fontManager}
                                onAdded={this.handleFontAdded}
                                onClose={this.handleCloseSubScreen}
                            />
                        ) : (
                            <AddCustomFont
                                fontManager={fontManager}
                                onAdded={this.handleFontAdded}
                                onClose={this.handleCloseSubScreen}
                            />
                        )}
                    </div>
                </div>
            );
        }

        const selectedFont = this.getSelectedFontName();

        return (
            <div className={styles.root}>
                <div className={styles.currentBar}>
                    <div className={styles.currentInfo}>
                        <div className={styles.currentLabel}>
                            <Check size={13} />
                            <FormattedMessage
                                defaultMessage="Selected font"
                                id="tw.fonts.selectedFont"
                            />
                        </div>
                        {selectedFont ? (
                            <div
                                className={styles.currentValue}
                                style={{fontFamily: selectedFont}}
                                title={selectedFont}
                            >
                                {selectedFont}
                            </div>
                        ) : (
                            <div className={classNames(styles.currentValue, styles.currentValueEmpty)}>
                                <FormattedMessage
                                    defaultMessage="Default"
                                    id="tw.fonts.default"
                                />
                            </div>
                        )}
                    </div>
                    <button
                        type="button"
                        className={styles.resetBtn}
                        onClick={this.handleResetFonts}
                        disabled={!selectedFont}
                        title={intl.formatMessage({
                            defaultMessage: 'Reset to default font',
                            id: 'mw.fonts.resetToDefault'
                        })}
                    >
                        <RotateCcw size={14} />
                        <FormattedMessage
                            defaultMessage="Reset"
                            id="tw.fonts.reset"
                        />
                    </button>
                </div>

                <div
                    className={styles.tabs}
                    role="tablist"
                >
                    <button
                        type="button"
                        role="tab"
                        aria-selected={activeTab === 'google'}
                        className={classNames(styles.tab, {[styles.tabActive]: activeTab === 'google'})}
                        data-tab="google"
                        onClick={this.handleTabClick}
                    >
                        <Globe size={14} />
                        <FormattedMessage
                            defaultMessage="Google Fonts"
                            id="tw.fonts.googleFonts"
                        />
                    </button>
                    <button
                        type="button"
                        role="tab"
                        aria-selected={activeTab === 'local'}
                        className={classNames(styles.tab, {[styles.tabActive]: activeTab === 'local'})}
                        data-tab="local"
                        onClick={this.handleTabClick}
                    >
                        <Monitor size={14} />
                        <FormattedMessage
                            defaultMessage="Local Fonts"
                            id="mw.fonts.localFonts"
                        />
                    </button>
                    <button
                        type="button"
                        role="tab"
                        aria-selected={activeTab === 'recent'}
                        className={classNames(styles.tab, {[styles.tabActive]: activeTab === 'recent'})}
                        data-tab="recent"
                        onClick={this.handleTabClick}
                    >
                        <History size={14} />
                        <FormattedMessage
                            defaultMessage="Recently used"
                            id="tw.fonts.recentlyUsed"
                        />
                    </button>
                </div>

                <div className={styles.tabPane}>
                    {activeTab === 'google' && this.renderGoogleTab()}
                    {activeTab === 'local' && this.renderLocalTab()}
                    {activeTab === 'recent' && this.renderRecentTab()}
                </div>
            </div>
        );
    }
}

MWFontsWindow.propTypes = {
    intl: intlShape.isRequired,
    onChangeTheme: PropTypes.func.isRequired,
    theme: PropTypes.instanceOf(Theme),
    vm: PropTypes.object
};

const mapStateToProps = state => ({
    theme: state.scratchGui.theme.theme,
    vm: state.scratchGui.vm
});

const mapDispatchToProps = dispatch => ({
    onChangeTheme: theme => {
        dispatch(setTheme(theme));
        applyTheme(theme);
    }
});

export default injectIntl(connect(mapStateToProps, mapDispatchToProps)(MWFontsWindow));
