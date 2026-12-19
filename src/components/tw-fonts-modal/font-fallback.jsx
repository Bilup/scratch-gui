import React from 'react';
import PropTypes from 'prop-types';
import {FormattedMessage} from 'react-intl';
import classNames from 'classnames';
import bindAll from 'lodash.bindall';
import {Check} from 'lucide-react';
import styles from './fonts-modal.css';

// These are font names, not UI text: they must never be translated, because
// they are used directly as the CSS font-family for each preview.
const FALLBACK_FONTS = [
    'Sans Serif',
    'Serif',
    'Handwriting',
    'Marker',
    'Curly',
    'Pixel',
    'Scratch'
];

class FontFallback extends React.Component {
    constructor (props) {
        super(props);
        bindAll(this, [
            'handleClick'
        ]);
    }

    handleClick (e) {
        this.props.onChange(e.currentTarget.dataset.family);
    }

    render () {
        return (
            <div className={styles.fallbackContainer}>
                <div className={styles.fallbackLabel}>
                    <FormattedMessage
                        defaultMessage="Choose a fallback font to use if the font fails to load or is deleted:"
                        description="Part of font management modal."
                        id="tw.fonts.fallback"
                    />
                </div>

                <div className={styles.fallbackChips}>
                    {FALLBACK_FONTS.map(family => {
                        const selected = this.props.fallback === family;
                        return (
                            <button
                                type="button"
                                key={family}
                                className={classNames(styles.fallbackChip, {
                                    [styles.fallbackChipSelected]: selected
                                })}
                                data-family={family}
                                onClick={this.handleClick}
                                style={{fontFamily: family}}
                                aria-pressed={selected}
                            >
                                {selected && (
                                    <Check
                                        size={12}
                                        aria-hidden="true"
                                    />
                                )}
                                {family}
                            </button>
                        );
                    })}
                </div>
            </div>
        );
    }
}

FontFallback.DEFAULT = 'Sans Serif';

FontFallback.propTypes = {
    fallback: PropTypes.string.isRequired,
    onChange: PropTypes.func.isRequired
};

export default FontFallback;
