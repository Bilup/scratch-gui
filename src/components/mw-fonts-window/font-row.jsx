import React from 'react';
import PropTypes from 'prop-types';
import classNames from 'classnames';
import bindAll from 'lodash.bindall';
import {Check} from 'lucide-react';
import styles from './mw-fonts-window.css';

// Reusable font list row
class FontRow extends React.Component {
    constructor (props) {
        super(props);
        bindAll(this, ['handleClick']);
    }

    handleClick (e) {
        this.props.onSelect(e.currentTarget.dataset.family);
    }

    render () {
        const {family, selected} = this.props;
        return (
            <button
                type="button"
                className={classNames(styles.fontRow, {[styles.fontRowSelected]: selected})}
                data-family={family}
                onClick={this.handleClick}
                style={{fontFamily: family}}
                title={family}
            >
                <span className={styles.fontRowName}>{family}</span>
                {selected && (
                    <Check
                        size={15}
                        className={styles.fontRowCheck}
                    />
                )}
            </button>
        );
    }
}

FontRow.propTypes = {
    family: PropTypes.string.isRequired,
    selected: PropTypes.bool,
    onSelect: PropTypes.func.isRequired
};

export default FontRow;
