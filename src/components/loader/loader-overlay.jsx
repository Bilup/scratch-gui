import React, {useEffect, useState} from 'react';
import PropTypes from 'prop-types';
import Loader from './loader.jsx';
import isEditorAnimationEnabled from '../../lib/utils/editor-animations.js';

// Keep in sync with the exit animation duration in loader.css
// (.leaving / .leaving .container). The extra margin makes sure the CSS
// animation has finished before the overlay is unmounted.
const EXIT_DURATION = 380;

// The loader only animates out when the editor is allowed to animate, i.e. the
// "编辑器内动画" setting is on (gui.jsx mirrors it onto <html>).
const animationsEnabled = isEditorAnimationEnabled;

// Keeps the loading screen mounted for the duration of its exit animation.
// The loader used to be unmounted the instant loading finished, which made the
// editor pop in abruptly; now it drifts up and fades out instead.
// The matching entrance (rise + fade in) needs no state here: it is a plain CSS
// animation on .container that fires whenever the loader mounts (loader.css).
const LoaderOverlay = props => {
    const {isFullScreen, messageId, visible} = props;
    const [rendered, setRendered] = useState(visible);
    const [leaving, setLeaving] = useState(false);

    useEffect(() => {
        if (visible) {
            // Either the first load or a new project was opened while the
            // previous loader was still fading out.
            setRendered(true);
            setLeaving(false);
            return;
        }

        // The overlay was never shown, so there is nothing to animate away.
        if (!rendered) {
            return;
        }

        if (!animationsEnabled()) {
            setRendered(false);
            setLeaving(false);
            return;
        }

        setLeaving(true);
        const timer = setTimeout(() => {
            setRendered(false);
            setLeaving(false);
        }, EXIT_DURATION);
        return () => clearTimeout(timer);
    }, [visible]);

    if (!rendered) {
        return null;
    }

    return (
        <Loader
            isFullScreen={isFullScreen}
            leaving={leaving}
            messageId={messageId}
        />
    );
};

LoaderOverlay.propTypes = {
    isFullScreen: PropTypes.bool,
    messageId: PropTypes.string,
    visible: PropTypes.bool
};

LoaderOverlay.defaultProps = {
    isFullScreen: false,
    messageId: 'gui.loader.headline',
    visible: false
};

export default LoaderOverlay;
