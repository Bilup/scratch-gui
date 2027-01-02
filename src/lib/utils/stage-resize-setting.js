import {getItem, setItem} from './safe-storage.js';

const STAGE_RESIZE_STORAGE_KEY = 'mw:enable-stage-resize';
const STAGE_RESIZE_CHANGE_EVENT = 'mw:enable-stage-resize-change';

// 默认开启：只有明确存了 'false' 才视为关闭。
const getEnableStageResize = () => getItem(STAGE_RESIZE_STORAGE_KEY, 'true') !== 'false';

const setEnableStageResize = enabled => {
    const written = setItem(STAGE_RESIZE_STORAGE_KEY, enabled ? 'true' : 'false');
    if (written) {
        // 同一文档内写 localStorage 不会触发 storage 事件，用自定义事件通知当前页面立即生效。
        try {
            window.dispatchEvent(new Event(STAGE_RESIZE_CHANGE_EVENT));
        } catch (e) {
            // ignore
        }
    }
    return written;
};

export {
    STAGE_RESIZE_STORAGE_KEY,
    STAGE_RESIZE_CHANGE_EVENT,
    getEnableStageResize,
    setEnableStageResize
};
