import React from 'react';
import PropTypes from 'prop-types';
import {defineMessages, FormattedMessage, injectIntl, intlShape} from 'react-intl';
import bindAll from 'lodash.bindall';
import classNames from 'classnames';
import {ArrowLeft, Check, Search} from 'lucide-react';
import FontPlayground from './font-playground.jsx';
import FontFallback from './font-fallback.jsx';
import AddButton from './add-button.jsx';
import styles from './fonts-modal.css';

const messages = defineMessages({
    back: {
        defaultMessage: 'Back',
        description: 'Tooltip for the back button in the font picker',
        id: 'mw.fonts.back'
    },
    searchPlaceholder: {
        defaultMessage: 'Search fonts...',
        description: 'Search placeholder for system font list',
        id: 'tw.fonts.searchPlaceholder'
    }
});

class AddSystemFont extends React.Component {
    constructor (props) {
        super(props);
        bindAll(this, [
            'handleChangeSearch',
            'handleSearchKeyDown',
            'handlePickClick',
            'handleSelectFont',
            'handleChangeFallback',
            'handleFinish'
        ]);
        this.state = {
            search: '',
            localFonts: [],
            selectedFont: null,
            fallback: FontFallback.DEFAULT,
            loading: true
        };
    }

    componentDidMount () {
        this.loadLocalFonts();
    }

    async loadLocalFonts () {
        // Chrome-only API: queryLocalFonts
        if (typeof queryLocalFonts === 'function') {
            try {
                // eslint-disable-next-line no-undef
                const fonts = await queryLocalFonts();
                const uniqueFamilies = [...new Set(fonts.map(i => i.family))].sort();
                this.setState({
                    localFonts: uniqueFamilies,
                    loading: false
                });
            } catch (err) {
                // Permission denied or API unavailable
                console.warn('Could not query local fonts:', err);
                this.setState({loading: false});
            }
        } else {
            // queryLocalFonts not available (non-Chrome browser)
            this.setState({loading: false});
        }
    }

    getFilteredFonts () {
        const query = this.state.search.trim().toLowerCase();
        if (!query) return this.state.localFonts;
        return this.state.localFonts.filter(family =>
            family.toLowerCase().includes(query)
        );
    }

    handleChangeSearch (e) {
        this.setState({
            search: e.target.value
        });
    }

    handleSearchKeyDown (e) {
        if (e.key === 'Enter') {
            const filtered = this.getFilteredFonts();
            if (filtered.length > 0) this.handleSelectFont(filtered[0]);
        }
    }

    handlePickClick (e) {
        this.handleSelectFont(e.currentTarget.dataset.family);
    }

    handleSelectFont (family) {
        this.setState({
            selectedFont: family
        });
    }

    handleChangeFallback (fallback) {
        this.setState({
            fallback
        });
    }

    handleFinish () {
        this.props.fontManager.addSystemFont(this.state.selectedFont, this.state.fallback);
        if (this.props.onAdded) this.props.onAdded(this.state.selectedFont);
        this.props.onClose();
    }

    render () {
        const {intl} = this.props;
        const {selectedFont, search, loading} = this.state;
        const filteredFonts = this.getFilteredFonts();

        return (
            <div className={styles.pane}>
                <div className={styles.paneHeader}>
                    <button
                        type="button"
                        className={styles.backBtn}
                        onClick={this.props.onClose}
                        title={intl.formatMessage(messages.back)}
                        aria-label={intl.formatMessage(messages.back)}
                    >
                        <ArrowLeft size={16} />
                    </button>
                    <span className={styles.paneTitle}>
                        <FormattedMessage
                            defaultMessage="Add a system font"
                            id="tw.fonts.system1"
                        />
                    </span>
                </div>

                <div className={styles.paneBody}>
                    <div className={styles.searchBox}>
                        <Search
                            size={15}
                            className={styles.searchIcon}
                        />
                        <input
                            type="text"
                            className={styles.searchInput}
                            placeholder={intl.formatMessage(messages.searchPlaceholder)}
                            value={search}
                            onChange={this.handleChangeSearch}
                            onKeyDown={this.handleSearchKeyDown}
                            autoFocus
                        />
                    </div>

                    {loading ? (
                        <div className={styles.stateHint}>
                            <FormattedMessage
                                defaultMessage="Loading fonts..."
                                description="Loading fonts indicator"
                                id="tw.fonts.loading"
                            />
                        </div>
                    ) : filteredFonts.length > 0 ? (
                        <div className={styles.pickList}>
                            {filteredFonts.map(family => (
                                <button
                                    type="button"
                                    key={family}
                                    className={classNames(styles.pickItem, {
                                        [styles.pickItemSelected]: selectedFont === family
                                    })}
                                    data-family={family}
                                    onClick={this.handlePickClick}
                                    style={{fontFamily: family}}
                                >
                                    <span className={styles.pickName}>{family}</span>
                                    {selectedFont === family && (
                                        <Check
                                            size={15}
                                            className={styles.pickCheck}
                                        />
                                    )}
                                </button>
                            ))}
                        </div>
                    ) : search ? (
                        <div className={styles.stateHint}>
                            <FormattedMessage
                                defaultMessage="No fonts found. Try a different search term."
                                description="No fonts match search"
                                id="tw.fonts.noResults"
                            />
                        </div>
                    ) : (
                        <div className={styles.stateHint}>
                            <FormattedMessage
                                defaultMessage="Font list is not available in this browser. Try using Chrome."
                                description="Font list API not available"
                                id="tw.fonts.noApi"
                            />
                        </div>
                    )}

                    {selectedFont && (
                        <div className={styles.previewSection}>
                            <FontPlayground family={`${selectedFont}, ${this.state.fallback}`} />

                            <FontFallback
                                fallback={this.state.fallback}
                                onChange={this.handleChangeFallback}
                            />
                        </div>
                    )}
                </div>

                <div className={styles.paneFooter}>
                    <button
                        type="button"
                        className={styles.buttonSecondary}
                        onClick={this.props.onClose}
                    >
                        <FormattedMessage
                            defaultMessage="Cancel"
                            id="mw.fonts.cancel"
                        />
                    </button>
                    <AddButton
                        onClick={this.handleFinish}
                        disabled={!selectedFont}
                    />
                </div>
            </div>
        );
    }
}

AddSystemFont.propTypes = {
    intl: intlShape,
    fontManager: PropTypes.shape({
        addSystemFont: PropTypes.func.isRequired,
        hasFont: PropTypes.func.isRequired
    }).isRequired,
    onAdded: PropTypes.func,
    onClose: PropTypes.func.isRequired
};

export default injectIntl(AddSystemFont);
