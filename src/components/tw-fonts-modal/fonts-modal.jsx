import {defineMessages, FormattedMessage, intlShape, injectIntl} from 'react-intl';
import PropTypes from 'prop-types';
import React from 'react';
import classNames from 'classnames';
import {ChevronRight, FileUp, Monitor} from 'lucide-react';
import Modal from '../../containers/windowed-modal.jsx';
import ManageFont from './manage-font.jsx';
import AddSystemFont from './add-system-font.jsx';
import AddCustomFont, {FONT_FORMATS} from './add-custom-font.jsx';
import windowStyles from '../mw-fonts-window/mw-fonts-window.css';
import styles from './fonts-modal.css';

const messages = defineMessages({
    title: {
        defaultMessage: 'Fonts',
        description: 'Title of custom font management modal',
        id: 'tw.fonts.title'
    }
});

const FORMAT_LIST = Object.values(FONT_FORMATS)
    .map(i => `.${i}`)
    .join(', ');

const FontModal = props => {
    const hasFonts = props.fonts.length > 0;

    return (
        <Modal
            className={styles.modalContent}
            width={560}
            height={600}
            minWidth={420}
            minHeight={380}
            onRequestClose={props.onClose}
            contentLabel={props.intl.formatMessage(messages.title)}
            id="fontModal"
        >
            <div className={styles.body}>
                {props.screen === '' ? (
                    <div className={windowStyles.root}>
                        <div className={windowStyles.tabPane}>
                            <div className={classNames(windowStyles.scrollBox, windowStyles.tabScroll)}>
                                <div className={windowStyles.section}>
                                    <div className={windowStyles.sectionHead}>
                                        <span className={windowStyles.sectionTitle}>
                                            <FormattedMessage
                                                defaultMessage="Add a font"
                                                description="Section heading for adding a font in the fonts modal"
                                                id="tw.fonts.addFont"
                                            />
                                        </span>
                                    </div>
                                    <div className={windowStyles.actionList}>
                                        <button
                                            type="button"
                                            className={windowStyles.actionCard}
                                            onClick={props.onOpenSystemFonts}
                                        >
                                            <span className={windowStyles.actionIcon}>
                                                <Monitor size={18} />
                                            </span>
                                            <span className={windowStyles.actionText}>
                                                <span className={windowStyles.actionTitle}>
                                                    <FormattedMessage
                                                        defaultMessage="Add a system font"
                                                        description="Part of font management modal"
                                                        id="tw.fonts.system1"
                                                    />
                                                </span>
                                                <span className={windowStyles.actionDesc}>
                                                    <FormattedMessage
                                                        defaultMessage={'May work in Scratch, but will not ' +
                                                            'appear correctly for everyone.'}
                                                        description="Part of font management modal"
                                                        id="tw.fonts.system2"
                                                    />
                                                </span>
                                            </span>
                                            <ChevronRight
                                                size={16}
                                                className={windowStyles.actionChevron}
                                            />
                                        </button>
                                        <button
                                            type="button"
                                            className={windowStyles.actionCard}
                                            onClick={props.onOpenCustomFonts}
                                        >
                                            <span className={windowStyles.actionIcon}>
                                                <FileUp size={18} />
                                            </span>
                                            <span className={windowStyles.actionText}>
                                                <span className={windowStyles.actionTitle}>
                                                    <FormattedMessage
                                                        defaultMessage="Add font from a file"
                                                        description="Part of font management modal"
                                                        id="tw.fonts.custom1"
                                                    />
                                                </span>
                                                <span className={windowStyles.actionDesc}>
                                                    <FormattedMessage
                                                        defaultMessage={'Usually will not work in Scratch. ' +
                                                            'Supported formats: {formats}.'}
                                                        description={'Part of font management modal. Appears ' +
                                                            'under option to add a font from a local file. ' +
                                                            '{formats} is replaced with a comma-separated list ' +
                                                            'of file formats like \'.ttf, .otf\''}
                                                        id="tw.fonts.custom2"
                                                        values={{formats: FORMAT_LIST}}
                                                    />
                                                </span>
                                            </span>
                                            <ChevronRight
                                                size={16}
                                                className={windowStyles.actionChevron}
                                            />
                                        </button>
                                    </div>
                                </div>

                                <div className={windowStyles.section}>
                                    <div className={windowStyles.sectionHead}>
                                        <span className={windowStyles.sectionTitle}>
                                            <FormattedMessage
                                                defaultMessage="Installed fonts"
                                                description="Section heading for installed fonts in the fonts modal"
                                                id="mw.fonts.installed"
                                            />
                                        </span>
                                        {hasFonts && (
                                            <span className={windowStyles.countBadge}>{props.fonts.length}</span>
                                        )}
                                    </div>
                                    {hasFonts ? (
                                        <div className={windowStyles.installedList}>
                                            {props.fonts.map((font, index) => (
                                                <ManageFont
                                                    key={index}
                                                    system={font.system}
                                                    name={font.name}
                                                    family={font.family}
                                                    data={font.data}
                                                    format={font.format}
                                                    index={index}
                                                    fontManager={props.fontManager}
                                                />
                                            ))}
                                        </div>
                                    ) : (
                                        <div className={windowStyles.emptyHint}>
                                            <FormattedMessage
                                                defaultMessage="No fonts added yet."
                                                description="Part of font management modal"
                                                id="tw.fonts.none"
                                            />
                                        </div>
                                    )}
                                </div>
                            </div>
                        </div>
                    </div>
                ) : props.screen === 'system' ? (
                    <div className={windowStyles.subWrap}>
                        <AddSystemFont
                            fontManager={props.fontManager}
                            onClose={props.onCancelAddFont}
                        />
                    </div>
                ) : props.screen === 'custom' ? (
                    <div className={windowStyles.subWrap}>
                        <AddCustomFont
                            fontManager={props.fontManager}
                            onClose={props.onCancelAddFont}
                        />
                    </div>
                ) : (
                    // Should never happen
                    null
                )}
            </div>
        </Modal>
    );
};

FontModal.propTypes = {
    intl: intlShape,
    onClose: PropTypes.func.isRequired,
    fonts: PropTypes.arrayOf(PropTypes.shape({
        system: PropTypes.bool.isRequired,
        name: PropTypes.string.isRequired,
        family: PropTypes.string.isRequired,
        data: PropTypes.instanceOf(Uint8Array),
        format: PropTypes.string
    }).isRequired).isRequired,
    fontManager: PropTypes.shape({}),
    screen: PropTypes.oneOf([
        '',
        'system',
        'custom'
    ]),
    onOpenSystemFonts: PropTypes.func.isRequired,
    onOpenCustomFonts: PropTypes.func.isRequired,
    onCancelAddFont: PropTypes.func.isRequired
};

export default injectIntl(FontModal);
