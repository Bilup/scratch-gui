import React from 'react';
import PropTypes from 'prop-types';
import {defineMessages, injectIntl, intlShape, FormattedMessage} from 'react-intl';
import bindAll from 'lodash.bindall';
import classNames from 'classnames';
import {ArrowLeft, FileUp} from 'lucide-react';
import styles from './fonts-modal.css';
import LoadTemporaryFont from './load-temporary-font.jsx';
import FontName from './font-name.jsx';
import FontPlayground from './font-playground.jsx';
import FontFallback from './font-fallback.jsx';
import AddButton from './add-button.jsx';
import {saveCachedFont} from '../../lib/themes/custom-font-cache';

const messages = defineMessages({
    back: {
        defaultMessage: 'Back',
        description: 'Tooltip for the back button in the font picker',
        id: 'mw.fonts.back'
    },
    error: {
        defaultMessage: 'Failed to read font file: {error}',
        description: 'Part of font management modal. Appears when a font from a local file could not be read.',
        id: 'tw.fonts.readError'
    }
});

export const FONT_FORMATS = [
    'ttf',
    'otf',
    'woff',
    'woff2'
];

const formatFontName = filename => {
    // Remove file extension
    const idx = filename.indexOf('.');
    if (idx !== -1) {
        filename = filename.substring(0, idx);
    }
    return filename;
};

const getDataFormat = filename => {
    const parts = filename.split('.');
    const extension = parts[parts.length - 1];
    if (FONT_FORMATS.includes(extension)) {
        return extension;
    }
    // We'll just guess
    return 'ttf';
};

class AddCustomFont extends React.Component {
    constructor (props) {
        super(props);
        bindAll(this, [
            'handleChangeFile',
            'handleChangeName',
            'handleChangeFallback',
            'handleFinish'
        ]);
        this.state = {
            file: null,
            url: null,
            name: '',
            format: '',
            fallback: FontFallback.DEFAULT,
            loading: false
        };
    }

    componentWillUnmount () {
        URL.revokeObjectURL(this.state.url);
    }

    handleChangeFile (e) {
        const file = e.target.files[0] || null;
        if (file) {
            this.setState({
                file,
                name: formatFontName(file.name),
                format: getDataFormat(file.name),
                url: URL.createObjectURL(file)
            });
        } else {
            URL.revokeObjectURL(this.state.url);
            this.setState({
                file,
                name: null,
                url: null
            });
        }
    }

    handleChangeName (name) {
        this.setState({
            name
        });
    }

    handleChangeFallback (fallback) {
        this.setState({
            fallback
        });
    }

    handleFinish () {
        this.setState({
            loading: true
        });

        const fr = new FileReader();
        fr.onload = () => {
            const data = new Uint8Array(fr.result);
            const storage = this.props.fontManager.runtime.storage;
            const asset = storage.createAsset(
                storage.AssetType.Font,
                this.state.format,
                data,
                null,
                true
            );
            this.props.fontManager.addCustomFont(this.state.name, this.state.fallback, asset);
            // Keep the uploaded bytes so the font survives a page reload.
            saveCachedFont({
                name: this.state.name,
                fallback: this.state.fallback,
                format: this.state.format,
                data
            }).catch(error => {
                console.warn('[Fonts] Failed to cache uploaded font:', error);
            });
            if (this.props.onAdded) this.props.onAdded(this.state.name);
            this.props.onClose();
        };
        fr.onerror = () => {
            // eslint-disable-next-line no-alert
            alert(this.props.intl.formatMessage(messages.error), {
                error: fr.error
            });

            this.setState({
                loading: false
            });
        };
        fr.readAsArrayBuffer(this.state.file);
    }

    render () {
        const {intl} = this.props;
        const {file, name, loading} = this.state;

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
                            defaultMessage="Add font from a file"
                            id="tw.fonts.custom1"
                        />
                    </span>
                </div>

                <div className={styles.paneBody}>
                    <div className={styles.field}>
                        <label
                            className={styles.fieldLabel}
                            htmlFor="mw-fonts-custom-file"
                        >
                            <FormattedMessage
                                defaultMessage="Select a font file from your computer:"
                                description="Part of font management modal."
                                id="tw.fonts.custom.file"
                            />
                        </label>
                        <label className={styles.filePicker}>
                            <input
                                type="file"
                                id="mw-fonts-custom-file"
                                onChange={this.handleChangeFile}
                                className={styles.fileInputHidden}
                                accept={FONT_FORMATS.map(ext => `.${ext}`).join(',')}
                                disabled={loading}
                            />
                            <span className={styles.filePickerIcon}>
                                <FileUp size={18} />
                            </span>
                            <span
                                className={classNames(styles.filePickerName, {
                                    [styles.filePickerPlaceholder]: !file
                                })}
                            >
                                {file ? file.name : (
                                    <FormattedMessage
                                        defaultMessage="No file selected"
                                        id="mw.fonts.noFile"
                                    />
                                )}
                            </span>
                            <span className={styles.filePickerAction}>
                                <FormattedMessage
                                    defaultMessage="Choose file"
                                    id="mw.fonts.chooseFile"
                                />
                            </span>
                        </label>
                        <div className={styles.fieldHint}>
                            <FormattedMessage
                                defaultMessage="Supported formats: {formats}"
                                description="Supported font file formats"
                                id="mw.fonts.supportedFormats"
                                values={{formats: FONT_FORMATS.map(ext => `.${ext}`).join(', ')}}
                            />
                        </div>
                    </div>

                    {file && (
                        <React.Fragment>
                            <div className={styles.field}>
                                <label
                                    className={styles.fieldLabel}
                                    htmlFor="mw-fonts-custom-name"
                                >
                                    <FormattedMessage
                                        defaultMessage="Give the font a name:"
                                        description="Part of font management modal."
                                        id="tw.fonts.custom.name"
                                    />
                                </label>
                                <FontName
                                    id="mw-fonts-custom-name"
                                    name={name}
                                    onChange={this.handleChangeName}
                                    fontManager={this.props.fontManager}
                                    isCustom
                                />
                            </div>

                            <div className={styles.previewSection}>
                                <LoadTemporaryFont url={this.state.url}>{family => (
                                    <FontPlayground family={`${family}, ${this.state.fallback}`} />
                                )}</LoadTemporaryFont>

                                <FontFallback
                                    fallback={this.state.fallback}
                                    onChange={this.handleChangeFallback}
                                />
                            </div>
                        </React.Fragment>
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
                        disabled={!file || !name || loading}
                    />
                </div>
            </div>
        );
    }
}

AddCustomFont.propTypes = {
    intl: intlShape,
    fontManager: PropTypes.shape({
        addCustomFont: PropTypes.func,
        runtime: PropTypes.shape({
            // eslint-disable-next-line react/forbid-prop-types
            storage: PropTypes.any
        })
    }),
    onAdded: PropTypes.func,
    onClose: PropTypes.func.isRequired
};

export default injectIntl(AddCustomFont);
