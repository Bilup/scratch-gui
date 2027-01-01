/**
 * Persistent cache for custom fonts uploaded from local files.
 *
 * The VM's FontManager only keeps uploaded font data in memory. Without a
 * persistent copy, the @font-face rule injected from that data disappears on
 * reload while the theme still references the family name, so the selected
 * font silently falls back to the default. Store uploaded font bytes in
 * IndexedDB and register them again whenever a project finishes loading.
 */

const DB_NAME = 'mw-custom-fonts';
const DB_VERSION = 1;
const STORE_NAME = 'fonts';

let dbPromise = null;

const fontKey = family => (family || '').trim().toLowerCase();

const openDB = () => {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
        if (typeof indexedDB === 'undefined') {
            reject(new Error('indexedDB is not supported'));
            return;
        }
        const request = indexedDB.open(DB_NAME, DB_VERSION);
        request.onupgradeneeded = event => {
            const db = event.target.result;
            if (!db.objectStoreNames.contains(STORE_NAME)) {
                db.createObjectStore(STORE_NAME, {keyPath: 'key'});
            }
        };
        request.onsuccess = event => {
            const db = event.target.result;
            db.onclose = () => {
                dbPromise = null;
            };
            resolve(db);
        };
        request.onerror = event => {
            reject(new Error(`Font cache DB error: ${event.target.error}`));
        };
    }).catch(error => {
        // Do not keep a rejected promise cached so a later call can retry.
        dbPromise = null;
        throw error;
    });
    return dbPromise;
};

const toUint8Array = data => {
    if (!data) return null;
    if (data instanceof Uint8Array) return data;
    if (data instanceof ArrayBuffer) return new Uint8Array(data);
    if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    return null;
};

/**
 * Save (or update) an uploaded font in the cache.
 * @param {object} font The font record to store.
 * @param {string} font.name Font family name used in the font list
 * @param {string} font.fallback CSS fallback font stack
 * @param {string} font.format ttf / otf / woff / woff2
 * @param {Uint8Array|ArrayBuffer} font.data Raw font file bytes
 * @returns {Promise<void>} Resolves when the record has been written
 */
const saveCachedFont = async ({name, fallback, format, data}) => {
    const bytes = toUint8Array(data);
    if (!name || !bytes || !bytes.length) return;
    const db = await openDB();
    await new Promise((resolve, reject) => {
        const transaction = db.transaction(STORE_NAME, 'readwrite');
        transaction.objectStore(STORE_NAME).put({
            key: fontKey(name),
            name: name.trim(),
            fallback: fallback || 'sans-serif',
            format: format || 'ttf',
            data: bytes,
            updatedAt: Date.now()
        });
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(transaction.error || new Error('Font cache write failed'));
        transaction.onabort = () => reject(transaction.error || new Error('Font cache write aborted'));
    });
};

/**
 * Remove an uploaded font from the cache.
 * @param {string} name Font family name
 * @returns {Promise<void>} Resolves when the record has been removed
 */
const deleteCachedFont = async name => {
    if (!name) return;
    const db = await openDB();
    await new Promise((resolve, reject) => {
        const transaction = db.transaction(STORE_NAME, 'readwrite');
        transaction.objectStore(STORE_NAME).delete(fontKey(name));
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(transaction.error || new Error('Font cache delete failed'));
        transaction.onabort = () => reject(transaction.error || new Error('Font cache delete aborted'));
    });
};

/**
 * @returns {Promise<Array<object>>} Every cached font record.
 */
const getCachedFonts = async () => {
    const db = await openDB();
    return new Promise((resolve, reject) => {
        const transaction = db.transaction(STORE_NAME, 'readonly');
        const request = transaction.objectStore(STORE_NAME).getAll();
        request.onsuccess = () => resolve(request.result || []);
        request.onerror = () => reject(request.error || new Error('Font cache read failed'));
    });
};

/**
 * Register every cached uploaded font that the font manager does not already
 * contain. Fonts defined by the loaded project always take precedence.
 * @param {object} fontManager vm.runtime.fontManager
 * @returns {Promise<number>} Number of fonts registered from the cache
 */
const restoreCachedFonts = async fontManager => {
    if (!fontManager || typeof fontManager.registerCustomFont !== 'function') return 0;
    const runtime = fontManager.runtime;
    const storage = runtime && runtime.storage;
    if (!storage) return 0;

    let records;
    try {
        records = await getCachedFonts();
    } catch (error) {
        // IndexedDB unavailable (private mode, old browser, tests): nothing to restore.
        if (!/indexedDB is not supported/i.test(String(error && error.message))) {
            console.warn('[Fonts] Failed to read cached custom fonts:', error);
        }
        return 0;
    }

    let restored = 0;
    for (const record of records) {
        const bytes = toUint8Array(record && record.data);
        if (!record || !record.name || !bytes || !bytes.length) continue;
        if (typeof fontManager.hasFont === 'function' && fontManager.hasFont(record.name)) {
            continue;
        }
        try {
            const asset = storage.createAsset(
                storage.AssetType.Font,
                record.format || 'ttf',
                bytes,
                null,
                true
            );
            if (fontManager.registerCustomFont(record.name, record.fallback || 'sans-serif', asset)) {
                restored++;
            }
        } catch (error) {
            console.warn(`[Fonts] Failed to restore cached font "${record.name}":`, error);
        }
    }

    if (restored) {
        if (typeof fontManager.updateRenderer === 'function') fontManager.updateRenderer();
        if (typeof fontManager.changed === 'function') fontManager.changed();
    }
    return restored;
};

/**
 * Keep cached uploaded fonts registered in a VM, including after a project
 * load: loading a project clears the FontManager before its own fonts are
 * deserialized, so restore on every PROJECT_LOADED.
 * @param {object} vm Scratch VM
 * @returns {function} Detach function
 */
const attachCachedFonts = vm => {
    if (!vm || !vm.runtime || vm._cachedFontsAttachment) {
        return () => {};
    }
    const runtime = vm.runtime;
    const handleProjectLoaded = () => {
        restoreCachedFonts(runtime.fontManager).catch(error => {
            console.warn('[Fonts] Failed to restore cached custom fonts:', error);
        });
    };
    runtime.on('PROJECT_LOADED', handleProjectLoaded);
    const attachment = {
        detach: () => {
            runtime.off('PROJECT_LOADED', handleProjectLoaded);
            if (vm._cachedFontsAttachment === attachment) {
                vm._cachedFontsAttachment = null;
            }
        }
    };
    vm._cachedFontsAttachment = attachment;
    // Also restore immediately in case a project was already loaded before
    // this hook attached (the font manager may already contain its fonts).
    handleProjectLoaded();
    return attachment.detach;
};

export {
    saveCachedFont,
    deleteCachedFont,
    getCachedFonts,
    restoreCachedFonts,
    attachCachedFonts
};
