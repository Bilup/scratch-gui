import {connect} from 'react-redux';
import PropTypes from 'prop-types';
import React from 'react';

import SimpleDialog from '../components/simple-dialog/simple-dialog.jsx';
import {closeModal} from '../reducers/modals';

class SimpleDialogContainer extends React.PureComponent {
    constructor (props) {
        super(props);
        this.settled = false;
    }

    componentDidUpdate (previousProps) {
        const previousConfig = previousProps.simpleDialogConfig;
        const currentConfig = this.props.simpleDialogConfig;
        if (currentConfig && currentConfig !== previousConfig) {
            this.settled = false;
            if (previousConfig && previousConfig.onCancel) previousConfig.onCancel();
        }
    }

    // 透传全部字段值。表单类对话框（type === 'form'）会带多个字段，
    // 这里只接一个参数会把第二字段（例如书签的「分类」）静默丢掉。
    handleOk = (...values) => {
        if (this.settled) return;
        this.settled = true;
        const {onOk, simpleDialogConfig} = this.props;
        this.props.onRequestClose();
        if (onOk) {
            onOk(...values);
        }
        if (simpleDialogConfig && simpleDialogConfig.onOk) {
            simpleDialogConfig.onOk(...values);
        }
    };

    handleCancel = () => {
        if (this.settled) return;
        this.settled = true;
        const {onCancel, simpleDialogConfig} = this.props;
        this.props.onRequestClose();
        if (onCancel) {
            onCancel();
        }
        if (simpleDialogConfig && simpleDialogConfig.onCancel) {
            simpleDialogConfig.onCancel();
        }
    };

    render () {
        if (!this.props.simpleDialog || !this.props.simpleDialogConfig) {
            return null;
        }

        const {type, title, message, defaultValue, defaultValue2} = this.props.simpleDialogConfig;

        return (
            <SimpleDialog
                type={type}
                title={title}
                message={message}
                defaultValue={defaultValue}
                defaultValue2={defaultValue2}
                onOk={this.handleOk}
                onCancel={this.handleCancel}
            />
        );
    }
}

SimpleDialogContainer.propTypes = {
    onRequestClose: PropTypes.func.isRequired,
    simpleDialog: PropTypes.bool,
    simpleDialogConfig: PropTypes.shape({
        type: PropTypes.oneOf(['alert', 'confirm', 'prompt', 'form']).isRequired,
        title: PropTypes.string.isRequired,
        message: PropTypes.node.isRequired,
        defaultValue: PropTypes.string,
        defaultValue2: PropTypes.string,
        onOk: PropTypes.func,
        onCancel: PropTypes.func
    }),
    onOk: PropTypes.func,
    onCancel: PropTypes.func
};

const mapStateToProps = state => ({
    simpleDialog: state.scratchGui.modals.simpleDialog,
    simpleDialogConfig: state.scratchGui.modals.simpleDialogConfig
});

const mapDispatchToProps = dispatch => ({
    onRequestClose: () => dispatch(closeModal('simpleDialog'))
});

export default connect(
    mapStateToProps,
    mapDispatchToProps
)(SimpleDialogContainer);
