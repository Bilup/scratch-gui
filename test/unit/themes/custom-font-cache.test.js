import 'fake-indexeddb/auto';

import {
    saveCachedFont,
    deleteCachedFont,
    getCachedFonts,
    restoreCachedFonts
} from '../../../src/lib/themes/custom-font-cache';

// jsdom does not provide structuredClone, which fake-indexeddb expects.
if (typeof globalThis.structuredClone === 'undefined') {
    const clone = value => {
        if (value && ArrayBuffer.isView(value)) {
            const buffer = value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength);
            return new value.constructor(buffer);
        }
        if (Array.isArray(value)) return value.map(clone);
        if (value && typeof value === 'object') {
            const result = {};
            for (const key of Object.keys(value)) result[key] = clone(value[key]);
            return result;
        }
        return value;
    };
    globalThis.structuredClone = clone;
}

const createFontManager = () => {
    const fonts = new Map();
    const updateRenderer = jest.fn();
    const changed = jest.fn();
    const fontManager = {
        runtime: {
            storage: {
                AssetType: {Font: 'font'},
                createAsset: (type, format, data) => ({type, format, data})
            }
        },
        hasFont: name => fonts.has(name.toLowerCase()),
        registerCustomFont: (name, fallback, asset) => {
            fonts.set(name.toLowerCase(), {name, fallback, asset});
            return true;
        },
        updateRenderer,
        changed
    };
    return {fontManager, fonts, updateRenderer, changed};
};

describe('custom font cache', () => {
    test('saves, updates and restores uploaded font bytes', async () => {
        await saveCachedFont({
            name: 'Cached Test Font',
            fallback: 'sans-serif',
            format: 'woff2',
            data: new Uint8Array([1, 2, 3, 4])
        });

        const saved = await getCachedFonts();
        expect(saved).toHaveLength(1);
        expect(saved[0].name).toBe('Cached Test Font');

        const {fontManager, fonts, updateRenderer, changed} = createFontManager();
        expect(await restoreCachedFonts(fontManager)).toBe(1);

        const restored = fonts.get('cached test font');
        expect(restored.fallback).toBe('sans-serif');
        expect(Array.from(restored.asset.data)).toEqual([1, 2, 3, 4]);
        expect(restored.asset.format).toBe('woff2');
        expect(updateRenderer).toHaveBeenCalledTimes(1);
        expect(changed).toHaveBeenCalledTimes(1);

        // Second restore is a no-op while the font is already registered.
        expect(await restoreCachedFonts(fontManager)).toBe(0);
        expect(updateRenderer).toHaveBeenCalledTimes(1);

        // Project-provided fonts with the same family win over the cache.
        const other = createFontManager();
        other.fontManager.registerCustomFont('Cached Test Font', 'serif', {data: new Uint8Array([9])});
        expect(await restoreCachedFonts(other.fontManager)).toBe(0);
    });

    test('deleting a cached font removes it', async () => {
        await deleteCachedFont('Cached Test Font');
        expect(await getCachedFonts()).toHaveLength(0);
    });

    test('restore tolerates a missing font manager', async () => {
        expect(await restoreCachedFonts(null)).toBe(0);
    });
});
