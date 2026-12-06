// 「编辑器内动画」开关（设置 → 编辑器内动画，localStorage: mw:window-animation）。
// gui.jsx 会把这个设置镜像成 <html class="no-window-animation">，所以直接读类名就够了：
// 不需要订阅、不需要把设置往下传，改设置之后下一次读取天然是新值。
const DISABLED_CLASS = 'no-window-animation';

const isEditorAnimationEnabled = () => !document.documentElement.classList.contains(DISABLED_CLASS);

export default isEditorAnimationEnabled;
