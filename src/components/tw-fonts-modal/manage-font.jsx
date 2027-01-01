import React from 'react';
import PropTypes from 'prop-types';
import {injectIntl, intlShape, defineMessages, FormattedMessage} from 'react-intl';
import classNames from 'classnames';
import bindAll from 'lodash.bindall';
import {Check, Download, Trash2} from 'lucide-react';
import {formatBytes} from '../../lib/utils/bytes';
import downloadBlob from '../../lib/utils/download-blob';
import styles from './fonts-modal.css';
import {deleteCachedFont} from '../../lib/themes/custom-font-cache';

const messages = defineMessages({
    delete: {
        // eslint-disable-next-line max-len
        defaultMessage: 'Are you sure you want to delete "{font}"? Any vector costumes will use the fallback font instead.',
        description: 'Part of font management modal. {font} is replaced with the name of a font like "Arial"',
        id: 'tw.fonts.deleteConfirm'
    },
    export: {
        defaultMessage: 'Export',
        description: 'Part of font management modal',
        id: 'tw.fonts.export'
    },
    remove: {
        defaultMessage: 'Delete',
        description: 'Part of font management modal',
        id: 'tw.fonts.delete'
    },
    use: {
        defaultMessage: 'Use {font}',
        description: 'Tooltip for selecting a font as the theme font',
        id: 'mw.fonts.useFont'
    }
});

class ManageFont extends React.Component {
    constructor (props) {
        super(props);
        bindAll(this, [
            'handleSelect',
            'handleExport',
            'handleDelete'
        ]);
    }

    handleSelect () {
        if (this.props.onSelect) {
            this.props.onSelect(this.props.family);
        }
    }

    handleExport () {
        const blob = new Blob([this.props.data], {
            contentType: `font/${this.props.format}`
        });
        downloadBlob(`${this.props.name}.${this.props.format}`, blob);
    }

    handleDelete () {
        // eslint-disable-next-line no-alert
        const allowed = confirm(this.props.intl.formatMessage(messages.delete, {
            font: this.props.name
        }));
        if (allowed) {
            this.props.fontManager.deleteFont(this.props.index);
            if (!this.props.system) {
                // Drop the uploaded copy from the persistent cache too.
                deleteCachedFont(this.props.name).catch(error => {
                    console.warn('[Fonts] Failed to remove cached font:', error);
                });
            }
        }
    }

    render () {
        const {intl, selected, onSelect} = this.props;
        const rowClass = classNames(styles.manageFont, {[styles.manageFontSelected]: selected});
        return (
            <div className={rowClass}>
                <button
                    type="button"
                    className={styles.manageFontSelect}
                    onClick={this.handleSelect}
                    disabled={!onSelect}
                    title={intl.formatMessage(messages.use, {font: this.props.name})}
                >
                    <div className={styles.manageFontInfo}>
                        <div
                            className={styles.manageFontName}
                            style={{
                                fontFamily: this.props.family
                            }}
                        >
                            {this.props.name}
                        </div>

                        <div className={styles.manageFontDetails}>
                            {this.props.system ? (
                                <FormattedMessage
                                    defaultMessage="System font"
                                    description="Part of font management modal"
                                    id="tw.fonts.system"
                                />
                            ) : (
                                formatBytes(this.props.data.byteLength)
                            )}
                        </div>
                    </div>
                    {selected && (
                        <Check
                            size={15}
                            className={styles.manageFontCheck}
                        />
                    )}
                </button>

                <div className={styles.manageFontButtons}>
                    {!this.props.system && (
                        <button
                            type="button"
                            className={styles.manageFontButton}
                            onClick={this.handleExport}
                            title={intl.formatMessage(messages.export)}
                            aria-label={intl.formatMessage(messages.export)}
                        >
                            <Download size={15} />
                        </button>
                    )}

                    <button
                        type="button"
                        className={classNames(styles.manageFontButton, styles.manageFontButtonDanger)}
                        onClick={this.handleDelete}
                        title={intl.formatMessage(messages.remove)}
                        aria-label={intl.formatMessage(messages.remove)}
                    >
                        <Trash2 size={15} />
                    </button>
                </div>
            </div>
        );
    }
}

ManageFont.propTypes = {
    intl: intlShape,
    system: PropTypes.bool.isRequired,
    name: PropTypes.string.isRequired,
    family: PropTypes.string.isRequired,
    data: PropTypes.instanceOf(Uint8Array),
    format: PropTypes.string,
    index: PropTypes.number.isRequired,
    selected: PropTypes.bool,
    onSelect: PropTypes.func,
    fontManager: PropTypes.shape({
        deleteFont: PropTypes.func.isRequired
    }).isRequired
};

export default injectIntl(ManageFont);
