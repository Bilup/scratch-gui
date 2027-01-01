/**
 * Font management utility for applying theme fonts to the document
 */

import {loadGoogleFont} from './google-fonts';

let currentFontStyleElement = null;

const DEFAULT_FALLBACK_STACK = [
    'Helvetica Neue',
    'Helvetica',
    'Arial',
    'sans-serif'
];

const setCurrentFontStyleEl = element => {
    currentFontStyleElement = element;
};

/**
 * Tell Blockly to discard cached text measurements and re-layout blocks after
 * the active font changed. Safe to call before the block editor is mounted.
 */
const refreshBlocklyFontMetrics = () => {
    if (typeof window === 'undefined') return;
    const Blockly = window.Blockly || window.ScratchBlocks;
    if (!Blockly || !Blockly.Field) return;
    if (typeof Blockly.Field.refreshAfterFontChange === 'function') {
        Blockly.Field.refreshAfterFontChange();
    } else if (typeof Blockly.Field.clearFontCache === 'function') {
        // Older scratch-blocks builds only expose the cache clearing helper.
        Blockly.Field.clearFontCache();
    }
};

/**
 * Refresh block metrics now and once the web fonts of the new stack are active.
 * Web font files referenced by the theme CSS load asynchronously; blocks laid
 * out with fallback glyph widths would stay mis-sized until the next render.
 */
const refreshBlocklyFontMetricsAfterFontsReady = () => {
    refreshBlocklyFontMetrics();
    if (typeof document === 'undefined' || !document.fonts ||
        !document.fonts.ready || typeof document.fonts.ready.then !== 'function') {
        return;
    }
    document.fonts.ready
        .then(refreshBlocklyFontMetrics)
        .catch(() => {});
};

/**
 * Normalize a stored font entry to a single font family name.
 * Older versions could store a full CSS font stack (e.g. `"Font", sans-serif`),
 * which produces invalid CSS when wrapped in quotes again.
 * @param {string} value - stored font entry
 * @returns {string} the first family name without quotes
 */
const normalizeFontFamilyName = value => {
    if (typeof value !== 'string') return '';
    const first = value.split(',')[0].trim();
    return first.replace(/^["']+|["']+$/g, '').trim();
};

/**
 * Apply theme fonts to the document
 * @param {object} fonts - The fonts object from theme
 * @param {Array} fonts.google - Array of Google Font names
 * @param {Array} fonts.system - Array of system font names
 */
const applyThemeFonts = async fonts => {
    const existingStyleEl = document.getElementById('theme-fonts');
    if (existingStyleEl) {
        existingStyleEl.remove();
    }

    // Remove existing font styles
    if (currentFontStyleElement) {
        currentFontStyleElement.remove();
        setCurrentFontStyleEl(null);
    }

    // Load Google Fonts first; failures fall back to the system fonts instead of blocking the theme
    if (fonts?.google?.length) {
        await Promise.all(fonts.google.map(fontName =>
            loadGoogleFont(fontName, ['400', '700']).catch(() => {})
        ));
    }

    // Create CSS for theme fonts
    const fontStack = [];
    
    // Add Google Fonts first (they have priority)
    if (fonts?.google?.length) {
        fontStack.push(...fonts.google
            .map(normalizeFontFamilyName)
            .filter(Boolean)
            .map(font => `"${font}"`));
    }
    
    // Add system fonts
    if (fonts?.system?.length) {
        fontStack.push(...fonts.system
            .map(normalizeFontFamilyName)
            .filter(Boolean)
            .map(font => `"${font}"`));
    }
    
    // Add fallback fonts
    fontStack.push(...DEFAULT_FALLBACK_STACK);
    
    const fontFamily = fontStack.join(', ');
    
    // Elements excluded from the theme font (stage contents and renderer HTML overlays keep their own fonts)
    const fontExclusions = [
        '[class^="paint-editor_text-area_"]',
        '[class*="stage_"]',
        '[class*="stage_"] *',
        '.scratch-render-overlays',
        '.scratch-render-overlays *',
        '.xterm',
        '.xterm *',
        // Anything that sets its own font inline (font pickers, font previews,
        // text overlays) must keep that font instead of the theme font. Without
        // this, the !important theme rule overrides inline font-family styles
        // and every font preview renders in the theme font instead.
        '[style*="font-family"]',
        '[style*="font-family"] *'
    ].map(selector => `:not(${selector})`).join('');

    // Create style element
    const newFontStyleElement = document.createElement('style');
    newFontStyleElement.id = 'theme-fonts';
    newFontStyleElement.textContent = `
        /* Theme Fonts - High Priority Overrides */
        *${fontExclusions} {
            font-family: var(--theme-font, ${fontFamily}) !important;
        }

        /* Ensure key UI elements inherit correctly. Elements that set their own
           font inline (font previews, code editors, ...) are left untouched. */
        :is(
            body, html,
            .gui, 
            .blocklySvg,
            [class*="gui_"],
            [class*="menu-bar_"],
            [class*="settings-menu_"],
            .blocklyHtmlInput,
            button, input, textarea[class^="paint-editor_text-area_*"], select,
            .menu-bar, .menu-item
        ):not([style*="font-family"]) {
            font-family: inherit !important;
        }
        
        /* SVG text elements in Blockly */
        text, tspan {
            font-family: ${fontFamily} !important;
        }
    `;

    setCurrentFontStyleEl(newFontStyleElement);
    
    document.head.appendChild(currentFontStyleElement);

    // Block text now renders in the new font; re-measure and re-layout blocks
    // (again once the web font files have finished loading).
    refreshBlocklyFontMetricsAfterFontsReady();
};

/**
 * Remove theme fonts from the document
 */
const removeThemeFonts = () => {
    const existingStyleEl = document.getElementById('theme-fonts');
    if (existingStyleEl) {
        existingStyleEl.remove();
    }
    if (currentFontStyleElement) {
        currentFontStyleElement.remove();
        setCurrentFontStyleEl(null);
    }
    refreshBlocklyFontMetrics();
};

/**
 * Get the current font stack as a CSS font-family string
 * @param {object} fonts - The fonts object from theme
 * @returns {string} CSS font-family string
 */
const getFontFamilyString = fonts => {
    if (!fonts || (!fonts.google?.length && !fonts.system?.length)) {
        return DEFAULT_FALLBACK_STACK.join(', ');
    }

    const fontStack = [];
    
    if (fonts.google?.length) {
        fontStack.push(...fonts.google
            .map(normalizeFontFamilyName)
            .filter(Boolean)
            .map(font => `"${font}"`));
    }
    
    if (fonts.system?.length) {
        fontStack.push(...fonts.system
            .map(normalizeFontFamilyName)
            .filter(Boolean)
            .map(font => `"${font}"`));
    }
    
    fontStack.push(...DEFAULT_FALLBACK_STACK);
    
    return fontStack.join(', ');
};

export {
    applyThemeFonts,
    removeThemeFonts,
    getFontFamilyString,
    normalizeFontFamilyName
};
