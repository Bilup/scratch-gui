/**
 * 自定义插件登记处（标准 TurboWarp / Scratch Addons addon 包格式）
 *
 * 允许用户在运行时导入标准 addon 包（.zip 或文件夹），无需重新打包项目。
 * 包结构：
 *   addon.json        清单（字段语义与内置 addon 一致）
 *   userscript.js     可选，由 addon.json 的 userscripts 引用
 *   style.css         可选，由 addon.json 的 userstyles 引用
 *   其它静态资源       可选，通过 addon.self.getResource('/path') 或 CSS url() 使用
 *   l10n/<locale>.json 可选，msg() / 设置项 / 预设等文案（兼容带 addon-id/ 前缀的键）
 *
 * 插件文件与清单都保存在 localStorage（bilup:customPlugins）。
 * 开关状态与设置项仍走现有的 SettingsStore（localStorage tw:addons）。
 */

import {nanoid} from 'nanoid';

// 自定义插件 ID 统一加前缀，避免与内置插件冲突
export const CUSTOM_PREFIX = 'custom-';

// 内存注册表：id -> {formatVersion, id, manifest, files, trusted, sourceName}
const registry = new Map();

// 运行时入口缓存：id -> Promise<{resources}>
const entryCache = new Map();

// 每个插件创建的 Blob URL，用于删除时释放
const blobUrlsByAddon = new Map();

const PLUGINS_STORAGE_KEY = 'bilup:customPlugins';
const FORMAT_VERSION = 2;

const SUPPORTED_SETTING_TYPES = new Set([
    'boolean',
    'integer',
    'positive_integer',
    'string',
    'untranslated',
    'color',
    'select'
]);

const ASSET_EXTENSIONS = new Set([
    'svg', 'png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'ico',
    'woff', 'woff2', 'ttf', 'otf',
    'mp3', 'wav', 'ogg'
]);

const MIME_TYPES = {
    svg: 'image/svg+xml',
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    gif: 'image/gif',
    webp: 'image/webp',
    bmp: 'image/bmp',
    ico: 'image/x-icon',
    woff: 'font/woff',
    woff2: 'font/woff2',
    ttf: 'font/ttf',
    otf: 'font/otf',
    mp3: 'audio/mpeg',
    wav: 'audio/wav',
    ogg: 'audio/ogg'
};

const getFileKind = path => {
    const dot = path.lastIndexOf('.');
    if (dot === -1) return null;
    const ext = path.substring(dot + 1).toLowerCase();
    if (ext === 'js' || ext === 'mjs') return 'js';
    if (ext === 'css') return 'css';
    if (ASSET_EXTENSIONS.has(ext)) return 'asset';
    return null;
};

const getMimeType = path => {
    const dot = path.lastIndexOf('.');
    const ext = dot === -1 ? '' : path.substring(dot + 1).toLowerCase();
    return MIME_TYPES[ext] || 'application/octet-stream';
};

const normalizePath = rawPath => {
    const str = String(rawPath).replace(/\\/g, '/');
    const parts = [];
    for (const part of str.split('/')) {
        if (!part || part === '.') continue;
        if (part === '..') {
            if (!parts.length) {
                throw new Error(`路径越界: ${rawPath}`);
            }
            parts.pop();
        } else {
            parts.push(part);
        }
    }
    return parts.join('/');
};

const getCssVarPrefix = packageId => String(packageId || '').trim()
    .replace(/-+([a-zA-Z0-9])/g, (_match, ch) => ch.toUpperCase())
    .replace(/[^A-Za-z0-9_]/g, '');

const dirnameOf = path => {
    const slash = path.lastIndexOf('/');
    return slash === -1 ? '' : path.substring(0, slash);
};

const resolvePath = (fromPath, specifier) => {
    if (specifier.startsWith('/')) {
        return normalizePath(specifier);
    }
    const dir = dirnameOf(fromPath);
    return normalizePath(dir ? `${dir}/${specifier}` : specifier);
};

const isValidBoolean = value => typeof value === 'boolean';
const isValidNumber = value => typeof value === 'number' && Number.isFinite(value);

const isValidSettingValue = (type, value, potentialValues) => {
    switch (type) {
    case 'boolean':
        return isValidBoolean(value);
    case 'integer':
    case 'positive_integer':
        return isValidNumber(value);
    case 'string':
    case 'untranslated':
        return typeof value === 'string';
    case 'color':
        return typeof value === 'string' && /^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(value);
    case 'select':
        return (potentialValues || []).some(option => option.id === value);
    default:
        return false;
    }
};

const defaultSettingValue = (type, potentialValues) => {
    switch (type) {
    case 'boolean':
        return false;
    case 'integer':
    case 'positive_integer':
        return 0;
    case 'string':
    case 'untranslated':
        return '';
    case 'color':
        return '#000000';
    case 'select':
        return potentialValues && potentialValues[0] ? potentialValues[0].id : null;
    default:
        return null;
    }
};

const normalizeSettings = rawSettings => {
    if (typeof rawSettings === 'undefined') {
        return null;
    }
    if (!Array.isArray(rawSettings)) {
        throw new Error('addon.json 的 settings 必须是数组');
    }
    const seenIds = new Set();
    return rawSettings.map((rawSetting, index) => {
        if (!rawSetting || typeof rawSetting !== 'object' || Array.isArray(rawSetting)) {
            throw new Error(`addon.json 的 settings[${index}] 必须是对象`);
        }
        const id = rawSetting.id;
        if (typeof id !== 'string' || !id) {
            throw new Error(`addon.json 的 settings[${index}] 缺少 id`);
        }
        if (seenIds.has(id)) {
            throw new Error(`addon.json 的 settings 中存在重复 id: ${id}`);
        }
        seenIds.add(id);
        const type = rawSetting.type;
        if (!SUPPORTED_SETTING_TYPES.has(type)) {
            throw new Error(`addon.json 的设置项 "${id}" 使用了不支持的类型: ${type}`);
        }
        const setting = {...rawSetting, id, type};
        setting.name = typeof rawSetting.name === 'string' && rawSetting.name ? rawSetting.name : id;
        if (type === 'select') {
            if (!Array.isArray(rawSetting.potentialValues) || rawSetting.potentialValues.length === 0) {
                throw new Error(`addon.json 的设置项 "${id}"（select）缺少 potentialValues`);
            }
            setting.potentialValues = rawSetting.potentialValues.map((option, optionIndex) => {
                if (!option || typeof option !== 'object' || typeof option.id !== 'string' || !option.id) {
                    throw new Error(`addon.json 的设置项 "${id}" 的 potentialValues[${optionIndex}] 缺少 id`);
                }
                return {
                    ...option,
                    id: option.id,
                    name: typeof option.name === 'string' && option.name ? option.name : option.id
                };
            });
        }
        if (typeof setting.default === 'undefined') {
            setting.default = defaultSettingValue(type, setting.potentialValues);
            if (setting.default === null) {
                throw new Error(`addon.json 的设置项 "${id}" 缺少 default`);
            }
        } else if (!isValidSettingValue(type, setting.default, setting.potentialValues)) {
            throw new Error(`addon.json 的设置项 "${id}" 的 default 值与类型 ${type} 不匹配`);
        }
        if (typeof rawSetting.dynamic !== 'undefined') {
            setting.dynamic = rawSetting.dynamic === true;
        }
        return setting;
    });
};

const normalizePresets = (rawPresets, settings) => {
    if (typeof rawPresets === 'undefined') {
        return null;
    }
    if (!Array.isArray(rawPresets)) {
        throw new Error('addon.json 的 presets 必须是数组');
    }
    const settingIds = new Set((settings || []).map(setting => setting.id));
    return rawPresets.map((rawPreset, index) => {
        if (!rawPreset || typeof rawPreset !== 'object' || Array.isArray(rawPreset)) {
            throw new Error(`addon.json 的 presets[${index}] 必须是对象`);
        }
        if (typeof rawPreset.id !== 'string' || !rawPreset.id) {
            throw new Error(`addon.json 的 presets[${index}] 缺少 id`);
        }
        if (typeof rawPreset.name !== 'string' || !rawPreset.name) {
            throw new Error(`addon.json 的 presets[${index}] 缺少 name`);
        }
        const values = {};
        if (rawPreset.values && typeof rawPreset.values === 'object') {
            for (const [key, value] of Object.entries(rawPreset.values)) {
                if (settingIds.has(key)) values[key] = value;
            }
        }
        return {
            ...rawPreset,
            id: rawPreset.id,
            name: rawPreset.name,
            description: typeof rawPreset.description === 'string' ? rawPreset.description : '',
            values
        };
    });
};

const normalizeCredits = rawCredits => {
    if (typeof rawCredits === 'undefined') {
        return null;
    }
    if (!Array.isArray(rawCredits)) {
        throw new Error('addon.json 的 credits 必须是数组');
    }
    return rawCredits
        .filter(credit => credit && typeof credit === 'object' && typeof credit.name === 'string')
        .map(credit => {
            const result = {
                ...credit,
                name: credit.name
            };
            if (typeof credit.link === 'string' && /^https?:\/\//i.test(credit.link)) {
                result.link = credit.link;
            } else {
                delete result.link;
            }
            return result;
        });
};

const normalizeInfo = rawInfo => {
    if (typeof rawInfo === 'undefined') {
        return null;
    }
    if (!Array.isArray(rawInfo)) {
        throw new Error('addon.json 的 info 必须是数组');
    }
    return rawInfo
        .filter(item => item && typeof item === 'object' && (
            typeof item.text === 'string' ||
            typeof item.id === 'string'
        ))
        .map(item => {
            const result = {...item};
            result.text = typeof item.text === 'string' ? item.text : '';
            if (typeof item.type === 'string') result.type = item.type;
            if (typeof item.id === 'string') result.id = item.id;
            return result;
        });
};

const normalizeL10n = rawL10n => {
    if (rawL10n === null || typeof rawL10n === 'undefined') {
        return {};
    }
    if (typeof rawL10n !== 'object' || Array.isArray(rawL10n)) {
        throw new Error('l10n 必须是 语言 -> 翻译表 的对象');
    }
    const result = {};
    for (const [rawLocale, rawMessages] of Object.entries(rawL10n)) {
        const locale = String(rawLocale).toLowerCase();
        if (!rawMessages || typeof rawMessages !== 'object' || Array.isArray(rawMessages)) {
            throw new Error(`l10n/${locale}.json 必须是 JSON 对象`);
        }
        const entries = [];
        for (const [rawKey, rawValue] of Object.entries(rawMessages)) {
            let value = null;
            if (typeof rawValue === 'string') {
                value = rawValue;
            } else if (rawValue && typeof rawValue === 'object' && typeof rawValue.string === 'string') {
                value = rawValue.string;
            }
            if (value !== null) entries.push([rawKey, value]);
        }
        // 兼容标准 TW 语言包带 addon-id/ 前缀的键
        let addonPrefix = null;
        for (const [key] of entries) {
            const settingsKeyIndex = key.indexOf('/@');
            if (settingsKeyIndex > 0) {
                addonPrefix = key.substring(0, settingsKeyIndex + 1);
                break;
            }
        }
        if (!addonPrefix && entries.length > 0 && entries.every(([key]) => key.includes('/'))) {
            const firstSegments = new Set(entries.map(([key]) => key.substring(0, key.indexOf('/'))));
            if (firstSegments.size === 1) {
                addonPrefix = `${firstSegments.values().next().value}/`;
            }
        }
        const messages = {};
        for (const [key, value] of entries) {
            const normalizedKey = addonPrefix && key.startsWith(addonPrefix) ?
                key.substring(addonPrefix.length) : key;
            messages[normalizedKey] = value;
        }
        result[locale] = messages;
    }
    return result;
};

const normalizeResourceList = (value, fieldName) => {
    if (typeof value === 'undefined') {
        return [];
    }
    if (!Array.isArray(value)) {
        throw new Error(`addon.json 的 ${fieldName} 必须是数组`);
    }
    return value.map((item, index) => {
        let rawEntry;
        if (typeof item === 'string') {
            rawEntry = {url: item};
        } else if (item && typeof item === 'object' && typeof item.url === 'string') {
            rawEntry = {...item};
        } else {
            throw new Error(`addon.json 的 ${fieldName}[${index}] 缺少 url`);
        }
        const url = normalizePath(rawEntry.url);
        if (!url) {
            throw new Error(`addon.json 的 ${fieldName}[${index}] 的 url 无效`);
        }
        const result = {url};
        if (typeof rawEntry.if !== 'undefined') {
            result.if = rawEntry.if;
        }
        return result;
    });
};

const normalizeManifest = (id, rawManifest) => {
    if (!rawManifest || typeof rawManifest !== 'object' || Array.isArray(rawManifest)) {
        throw new Error('addon.json 必须是 JSON 对象');
    }
    if (typeof rawManifest.name !== 'string' || !rawManifest.name.trim()) {
        throw new Error('addon.json 缺少 name');
    }
    const manifest = {...rawManifest};
    manifest.name = rawManifest.name.trim();
    manifest.description = typeof rawManifest.description === 'string' ? rawManifest.description : '';
    manifest.tags = Array.isArray(rawManifest.tags) ?
        rawManifest.tags.filter(tag => typeof tag === 'string') : [];
    manifest.userscripts = normalizeResourceList(rawManifest.userscripts, 'userscripts');
    manifest.userstyles = normalizeResourceList(rawManifest.userstyles, 'userstyles');
    if (!manifest.userscripts.length && !manifest.userstyles.length) {
        throw new Error('addon.json 至少需要 userscripts 或 userstyles 中的一项');
    }
    manifest.editorOnly = rawManifest.editorOnly === true;
    manifest.dynamicDisable = rawManifest.dynamicDisable === true;
    manifest.noTranslations = rawManifest.noTranslations === true;
    manifest.enabledByDefault = rawManifest.enabledByDefault === true;

    const settings = normalizeSettings(rawManifest.settings);
    if (settings === null) {
        delete manifest.settings;
    } else {
        manifest.settings = settings;
    }
    const presets = normalizePresets(rawManifest.presets, settings);
    if (presets === null) {
        delete manifest.presets;
    } else {
        manifest.presets = presets;
    }
    const credits = normalizeCredits(rawManifest.credits);
    if (credits === null) {
        delete manifest.credits;
    } else {
        manifest.credits = credits;
    }
    const info = normalizeInfo(rawManifest.info);
    if (info === null) {
        delete manifest.info;
    } else {
        manifest.info = info;
    }

    // 上游构建阶段字段对本运行时无意义
    delete manifest.versionAdded;
    delete manifest.latestUpdate;
    delete manifest.libraries;
    delete manifest.injectAsStyleElt;
    delete manifest.updateUserstylesOnSettingsChange;
    delete manifest.presetPreview;
    delete manifest.dynamicEnable;
    delete manifest.enabledByDefaultMobile;
    delete manifest.permissions;

    return manifest;
};

const normalizeFiles = rawFiles => {
    if (!rawFiles || typeof rawFiles !== 'object' || Array.isArray(rawFiles)) {
        throw new Error('插件包缺少文件内容');
    }
    const files = {};
    for (const [rawPath, rawEntry] of Object.entries(rawFiles)) {
        const path = normalizePath(rawPath);
        if (!path) continue;
        if (!rawEntry || typeof rawEntry !== 'object') {
            throw new Error(`插件文件 ${path} 的内容格式无效`);
        }
        if (Object.prototype.hasOwnProperty.call(files, path)) {
            throw new Error(`插件包中存在重复文件: ${path}`);
        }
        if (rawEntry.type === 'js' || rawEntry.type === 'css') {
            if (typeof rawEntry.content !== 'string') {
                throw new Error(`插件文件 ${path} 缺少文本内容`);
            }
            files[path] = {type: rawEntry.type, content: rawEntry.content};
        } else if (rawEntry.type === 'asset') {
            if (typeof rawEntry.dataUrl !== 'string' || !rawEntry.dataUrl.startsWith('data:')) {
                throw new Error(`插件资源 ${path} 的 dataUrl 无效`);
            }
            files[path] = {
                type: 'asset',
                dataUrl: rawEntry.dataUrl,
                mime: typeof rawEntry.mime === 'string' ? rawEntry.mime : getMimeType(path)
            };
        } else {
            throw new Error(`插件文件 ${path} 的类型无效: ${rawEntry.type}`);
        }
    }
    return files;
};

const validateManifestFiles = (manifest, files) => {
    const assertFile = (url, expectedKind, fieldName) => {
        const file = files[url];
        if (!file) {
            throw new Error(`addon.json 的 ${fieldName} 引用了不存在的文件: ${url}`);
        }
        if (file.type !== expectedKind) {
            throw new Error(`addon.json 的 ${fieldName} 引用的 ${url} 类型不正确`);
        }
    };
    manifest.userscripts.forEach((entry, index) => {
        assertFile(entry.url, 'js', `userscripts[${index}]`);
    });
    manifest.userstyles.forEach((entry, index) => {
        assertFile(entry.url, 'css', `userstyles[${index}]`);
    });
};

// ---- localStorage 持久化 ---------------------------------------------------

const readPersistedPlugins = () => {
    try {
        const raw = localStorage.getItem(PLUGINS_STORAGE_KEY);
        if (!raw) return [];
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed : [];
    } catch (e) {
        return [];
    }
};

const writeRecords = records => {
    try {
        localStorage.setItem(PLUGINS_STORAGE_KEY, JSON.stringify(records));
    } catch (e) {
        throw new Error(`无法保存自定义插件（浏览器本地存储空间不足或不可用）: ${e.message}`);
    }
};

const writePersistedPlugins = () => {
    writeRecords(Array.from(registry.values()));
};

const releaseAddon = id => {
    entryCache.delete(id);
    const urls = blobUrlsByAddon.get(id);
    if (urls) {
        for (const url of urls) {
            try {
                URL.revokeObjectURL(url);
            } catch (e) {
                // ignore
            }
        }
        blobUrlsByAddon.delete(id);
    }
};

// 从 localStorage 重建注册表（页面启动 / 跨窗口同步时调用）。
// 旧版单文件（manifest + export default）记录会被清理掉。
// eslint-disable-next-line require-await
const refreshFromDB = async () => {
    const records = readPersistedPlugins();
    let dropped = false;
    const validRecords = [];
    for (const record of records) {
        try {
            if (!record || typeof record !== 'object' ||
                record.formatVersion !== FORMAT_VERSION ||
                typeof record.id !== 'string' ||
                !record.id.startsWith(CUSTOM_PREFIX)) {
                throw new Error('不是标准 addon 包记录');
            }
            const manifest = normalizeManifest(record.id, record.manifest);
            const files = normalizeFiles(record.files);
            validateManifestFiles(manifest, files);
            const l10n = normalizeL10n(record.l10n);
            validRecords.push({
                formatVersion: FORMAT_VERSION,
                id: record.id,
                manifest,
                files,
                l10n,
                trusted: !!record.trusted,
                sourceName: typeof record.sourceName === 'string' ? record.sourceName : ''
            });
        } catch (e) {
            dropped = true;
            console.warn('[Custom Plugins] 忽略无效或旧格式的自定义插件:', e);
        }
    }
    const storedIds = new Set(validRecords.map(record => record.id));
    for (const id of Array.from(registry.keys())) {
        if (!storedIds.has(id)) {
            releaseAddon(id);
            registry.delete(id);
        }
    }
    for (const record of validRecords) {
        registry.set(record.id, record);
    }
    if (dropped) {
        try {
            writePersistedPlugins();
        } catch (e) {
            console.warn('[Custom Plugins] 清理旧格式插件记录失败:', e);
        }
    }
};

// 提前校验插件包（不落盘、不执行），供导入前给出错误提示
const validate = (rawManifest, rawFiles, rawL10n) => {
    const manifest = normalizeManifest('', rawManifest);
    const files = normalizeFiles(rawFiles);
    validateManifestFiles(manifest, files);
    normalizeL10n(rawL10n);
    return true;
};

// 注册一个标准 addon 包（内存 + localStorage，同步生效）。
// rawManifest: addon.json 的 JSON 内容；rawFiles: 相对路径 -> {type, ...}
// eslint-disable-next-line require-await
const add = async (rawManifest, rawFiles, options = {}) => {
    const id = `${CUSTOM_PREFIX}${nanoid(8)}`;
    const manifest = normalizeManifest(id, rawManifest);
    const files = normalizeFiles(rawFiles);
    validateManifestFiles(manifest, files);
    const l10n = normalizeL10n(options.l10n);
    const cssVarPrefix = getCssVarPrefix(options.packageId);
    if (cssVarPrefix) {
        manifest._cssVarPrefix = cssVarPrefix;
    }
    const record = {
        formatVersion: FORMAT_VERSION,
        id,
        manifest,
        files,
        l10n,
        trusted: options.trusted !== false,
        sourceName: typeof options.sourceName === 'string' ? options.sourceName : ''
    };
    registry.set(id, record);
    try {
        writePersistedPlugins();
    } catch (e) {
        registry.delete(id);
        throw e;
    }
    return id;
};

// 删除插件（内存 + localStorage，同步生效）。
// 调用方需要负责清理 SettingsStore 中对应设置项。
// eslint-disable-next-line require-await
const remove = async id => {
    if (!registry.has(id)) {
        return;
    }
    // 先写存储成功再改内存，写失败时保留现有状态
    const remaining = Array.from(registry.values()).filter(record => record.id !== id);
    writeRecords(remaining);
    releaseAddon(id);
    registry.delete(id);
};

// 设置插件的信任状态
// eslint-disable-next-line require-await
const setTrusted = async (id, trusted) => {
    const record = registry.get(id);
    if (!record) {
        return;
    }
    const previous = record.trusted;
    record.trusted = !!trusted;
    try {
        writePersistedPlugins();
    } catch (e) {
        record.trusted = previous;
        throw e;
    }
};

// ---- 运行时资源构建 ---------------------------------------------------------

// 使用原生 import()，避免被 webpack 改写成内部 require。
// 必须用 webpackIgnore 魔法注释而不是 new Function：addons/settings 窗口的 CSP
// 没有 'unsafe-eval'，new Function 在模块加载期就会抛 EvalError，导致设置页
// 根本渲染不出来（即使该页面从不调用 nativeImport）。
const nativeImport = url => import(/* webpackIgnore: true */ url);

const REGEX_PRECEDING_KEYWORDS = new Set([
    'return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void',
    'throw', 'case', 'do', 'else', 'yield', 'await'
]);

const tokenizeJavaScript = code => {
    const tokens = [];
    const length = code.length;
    let i = 0;
    const isIdentStart = ch => /[A-Za-z_$]/.test(ch);
    const isIdentPart = ch => /[A-Za-z0-9_$]/.test(ch);
    const isDigit = ch => ch >= '0' && ch <= '9';

    const regexAllowed = () => {
        const prev = tokens[tokens.length - 1];
        if (!prev) return true;
        if (prev.type === 'punct') {
            return prev.value !== ')' && prev.value !== ']' && prev.value !== '}';
        }
        if (prev.type === 'ident') {
            return REGEX_PRECEDING_KEYWORDS.has(prev.value);
        }
        return false;
    };

    const skipString = quote => {
        const start = i;
        i++;
        while (i < length) {
            const ch = code[i];
            if (ch === '\\') {
                i += 2;
                continue;
            }
            if (ch === quote) {
                i++;
                return {start, end: i, content: code.slice(start + 1, i - 1)};
            }
            i++;
        }
        return {start, end: i, content: code.slice(start + 1, i)};
    };

    const skipRegex = () => {
        const start = i;
        i++;
        let inClass = false;
        while (i < length) {
            const ch = code[i];
            if (ch === '\\') {
                i += 2;
                continue;
            }
            if (ch === '[') {
                inClass = true;
            } else if (ch === ']') {
                inClass = false;
            } else if (ch === '/' && !inClass) {
                i++;
                while (i < length && isIdentPart(code[i])) i++;
                return {start, end: i};
            } else if (ch === '\n') {
                break;
            }
            i++;
        }
        return {start, end: i};
    };

    const skipTemplate = () => {
        const start = i;
        i++;
        while (i < length) {
            const ch = code[i];
            if (ch === '\\') {
                i += 2;
                continue;
            }
            if (ch === '`') {
                i++;
                return {start, end: i};
            }
            if (ch === '$' && code[i + 1] === '{') {
                i += 2;
                // eslint-disable-next-line no-use-before-define
                skipTemplateExpression();
                continue;
            }
            i++;
        }
        return {start, end: i};
    };

    const skipTemplateExpression = () => {
        let depth = 1;
        while (i < length && depth > 0) {
            const ch = code[i];
            const next = code[i + 1];
            if (ch === '/' && next === '/') {
                i += 2;
                while (i < length && code[i] !== '\n') i++;
                continue;
            }
            if (ch === '/' && next === '*') {
                i += 2;
                while (i < length && !(code[i] === '*' && code[i + 1] === '/')) i++;
                if (i < length) i += 2;
                continue;
            }
            if (ch === '\'' || ch === '"') {
                skipString(ch);
                continue;
            }
            if (ch === '`') {
                skipTemplate();
                continue;
            }
            if (ch === '{') depth++;
            else if (ch === '}') depth--;
            i++;
        }
    };

    while (i < length) {
        const ch = code[i];
        const next = code[i + 1];
        if (/\s/.test(ch)) {
            i++;
            continue;
        }
        if (ch === '/' && next === '/') {
            i += 2;
            while (i < length && code[i] !== '\n') i++;
            continue;
        }
        if (ch === '/' && next === '*') {
            i += 2;
            while (i < length && !(code[i] === '*' && code[i + 1] === '/')) i++;
            if (i < length) i += 2;
            continue;
        }
        if (ch === '\'' || ch === '"') {
            const str = skipString(ch);
            tokens.push({type: 'string', value: str.content, start: str.start, end: str.end});
            continue;
        }
        if (ch === '`') {
            const tpl = skipTemplate();
            tokens.push({type: 'template', start: tpl.start, end: tpl.end});
            continue;
        }
        if (ch === '/' && regexAllowed()) {
            const regex = skipRegex();
            tokens.push({type: 'regex', start: regex.start, end: regex.end});
            continue;
        }
        if (isIdentStart(ch)) {
            const start = i;
            i++;
            while (i < length && isIdentPart(code[i])) i++;
            tokens.push({type: 'ident', value: code.slice(start, i), start, end: i});
            continue;
        }
        if (isDigit(ch)) {
            const start = i;
            i++;
            while (i < length && /[0-9A-Za-z._]/.test(code[i])) i++;
            tokens.push({type: 'number', value: code.slice(start, i), start, end: i});
            continue;
        }
        tokens.push({type: 'punct', value: ch, start: i, end: i + 1});
        i++;
    }
    return tokens;
};

const findModuleSpecifiers = code => {
    const tokens = tokenizeJavaScript(code);
    const matches = [];
    const isPunct = (token, value) => Boolean(token && token.type === 'punct' && token.value === value);
    const isIdent = (token, value) => Boolean(
        token && token.type === 'ident' && (typeof value === 'undefined' || token.value === value)
    );

    for (let i = 0; i < tokens.length; i++) {
        const token = tokens[i];
        if (token.type !== 'ident') continue;
        const prev = tokens[i - 1];
        if (prev && prev.type === 'punct' && prev.value === '.') continue;
        if (token.value === 'import') {
            const next = tokens[i + 1];
            if (!next) continue;
            if (isPunct(next, '.')) continue;
            const validImportStart = next.type === 'string' || next.type === 'ident' ||
                isPunct(next, '{') || isPunct(next, '*') || isPunct(next, '(');
            if (!validImportStart) continue;
            if (isPunct(next, '(')) {
                const arg = tokens[i + 2];
                const after = tokens[i + 3];
                if (arg && arg.type === 'string' && (isPunct(after, ')') || isPunct(after, ','))) {
                    matches.push({start: arg.start, end: arg.end, spec: arg.value});
                }
                continue;
            }
            for (let j = i + 1; j < tokens.length; j++) {
                const current = tokens[j];
                if (current.type === 'string') {
                    matches.push({start: current.start, end: current.end, spec: current.value});
                    i = j;
                    break;
                }
                if (isPunct(current, ';')) break;
                if (isIdent(current, 'from')) {
                    const moduleToken = tokens[j + 1];
                    if (moduleToken && moduleToken.type === 'string') {
                        matches.push({start: moduleToken.start, end: moduleToken.end, spec: moduleToken.value});
                        i = j + 1;
                    }
                    break;
                }
                if (isPunct(current, '=') || isPunct(current, '(')) break;
            }
            continue;
        }
        if (token.value === 'export') {
            const next = tokens[i + 1];
            if (!next) continue;
            if (isPunct(next, '{') || isPunct(next, '*')) {
                let depth = 0;
                for (let j = i + 1; j < tokens.length; j++) {
                    const current = tokens[j];
                    if (isPunct(current, '{')) depth++;
                    else if (isPunct(current, '}')) depth--;
                    if (isIdent(current, 'from') && depth <= 0) {
                        const moduleToken = tokens[j + 1];
                        if (moduleToken && moduleToken.type === 'string') {
                            matches.push({start: moduleToken.start, end: moduleToken.end, spec: moduleToken.value});
                            i = j + 1;
                        }
                        break;
                    }
                    if (isPunct(current, ';') && depth <= 0) break;
                    if (j > i + 1 && current.type === 'ident' && current.value === 'export') break;
                }
            }
            continue;
        }
    }
    return matches;
};

const rewriteModuleSpecifiers = async (code, mapSpecifier) => {
    const matches = findModuleSpecifiers(code);
    if (!matches.length) return code;
    let result = '';
    let position = 0;
    for (const item of matches) {
        result += code.slice(position, item.start);
        const resolved = await mapSpecifier(item.spec);
        result += JSON.stringify(resolved);
        position = item.end;
    }
    result += code.slice(position);
    return result;
};

const rewriteAssetPathExpressions = code => code
    .replace(
        /addon\.self\.(?:dir|lib) *\+ *([^;,\n]+)/g,
        (_fullText, name) => `addon.self.getResource(${name})`
    )
    .replace(
        /`\$\{addon\.self\.(?:dir|lib)\}([^`]+)`/g,
        (_fullText, name) => `addon.self.getResource(\`${name}\`)`
    );

const splitReference = reference => {
    let splitIndex = -1;
    for (let i = 0; i < reference.length; i++) {
        if (reference[i] === '?' || reference[i] === '#') {
            splitIndex = i;
            break;
        }
    }
    if (splitIndex === -1) return [reference, ''];
    return [reference.substring(0, splitIndex), reference.substring(splitIndex)];
};

const buildCss = (path, files, stack = new Set()) => {
    if (stack.has(path)) {
        throw new Error(`CSS @import 存在循环引用: ${path}`);
    }
    const file = files[path];
    if (!file || file.type !== 'css') {
        throw new Error(`找不到样式文件: ${path}`);
    }
    const nextStack = new Set(stack);
    nextStack.add(path);
    let css = file.content;

    // 展开插件内的相对 @import
    const importRe = /@import\s+(?:url\(\s*)?(['"])([^'"]+)\1\s*\)?\s*([^;]*);/g;
    const imports = [];
    let match;
    while ((match = importRe.exec(css))) {
        imports.push({
            index: match.index,
            length: match[0].length,
            reference: match[2],
            media: (match[3] || '').trim()
        });
    }
    if (imports.length) {
        let rebuilt = '';
        let position = 0;
        for (const item of imports) {
            rebuilt += css.slice(position, item.index);
            position = item.index + item.length;
            const reference = item.reference.trim();
            let replaced = null;
            if (reference && !/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(reference)) {
                const [relativePath] = splitReference(reference);
                let target = '';
                try {
                    target = resolvePath(path, relativePath);
                } catch (e) {
                    target = '';
                }
                const targetFile = target ? files[target] : null;
                if (targetFile && targetFile.type === 'css') {
                    const importedCss = buildCss(target, files, nextStack);
                    replaced = item.media ? `@media ${item.media} {\n${importedCss}\n}` : importedCss;
                }
            }
            rebuilt += replaced === null ? css.slice(item.index, item.index + item.length) : replaced;
        }
        rebuilt += css.slice(position);
        css = rebuilt;
    }

    // 把相对 url() 资源替换成 data URL
    css = css.replace(/url\(\s*(['"]?)([^)'"]+?)\1\s*\)/gi, (fullText, quote, reference) => {
        const trimmed = reference.trim();
        if (!trimmed || /^(?:data:|https?:|blob:|about:|#|\/\/)/i.test(trimmed)) {
            return fullText;
        }
        const [relativePath, suffix] = splitReference(trimmed);
        let target = '';
        try {
            target = resolvePath(path, relativePath);
        } catch (e) {
            target = '';
        }
        const targetFile = target ? files[target] : null;
        if (!targetFile || targetFile.type !== 'asset') {
            return fullText;
        }
        return `url("${targetFile.dataUrl}${suffix}")`;
    });

    return css;
};

const buildRuntimeEntry = async record => {
    const {id, manifest, files} = record;
    const blobUrls = new Set();
    blobUrlsByAddon.set(id, blobUrls);
    const jsModules = new Map();
    const assetModules = new Map();
    const building = new Set();
    const resources = {};

    const buildAssetModule = path => {
        if (assetModules.has(path)) {
            return assetModules.get(path);
        }
        const source = `export default ${JSON.stringify(files[path].dataUrl)};\n`;
        const url = URL.createObjectURL(new Blob([source], {type: 'text/javascript'}));
        blobUrls.add(url);
        assetModules.set(path, url);
        return url;
    };

    const buildModule = async path => {
        if (jsModules.has(path)) {
            return jsModules.get(path);
        }
        const file = files[path];
        if (!file) {
            throw new Error(`找不到脚本文件: ${path}`);
        }
        if (file.type === 'asset') {
            return buildAssetModule(path);
        }
        if (file.type !== 'js') {
            throw new Error(`不能作为脚本加载的文件: ${path}`);
        }
        if (building.has(path)) {
            throw new Error(`插件 ${id} 的脚本存在循环 import: ${path}`);
        }
        building.add(path);
        try {
            let code = rewriteAssetPathExpressions(file.content);
            code = await rewriteModuleSpecifiers(code, specifier => {
                if (!specifier.startsWith('.') && !specifier.startsWith('/')) {
                    throw new Error(
                        `插件 ${id} 的脚本 ${path} 使用了不支持的外部依赖 ${JSON.stringify(specifier)}；` +
                        '请把依赖文件放入插件目录并使用相对路径导入'
                    );
                }
                const [cleanSpecifier] = splitReference(specifier);
                let target = '';
                try {
                    target = resolvePath(path, cleanSpecifier);
                } catch (e) {
                    throw new Error(
                        `脚本 ${path} 引用了插件包目录之外的依赖 ${specifier}；` +
                        '请把依赖文件放入插件目录并使用包内相对路径'
                    );
                }
                const targetFile = files[target];
                if (!targetFile) {
                    throw new Error(`脚本 ${path} 引用的文件不存在: ${specifier}`);
                }
                if (targetFile.type === 'asset') {
                    return buildAssetModule(target);
                }
                if (targetFile.type === 'js') {
                    return buildModule(target);
                }
                throw new Error(`脚本 ${path} 不能导入 ${specifier}（只支持 JS 模块和静态资源）`);
            });
            const url = URL.createObjectURL(new Blob([code], {type: 'text/javascript'}));
            blobUrls.add(url);
            jsModules.set(path, url);
            return url;
        } finally {
            building.delete(path);
        }
    };

    // 静态资源先放进 resources，供 addon.self.getResource('/path') 使用
    for (const [path, file] of Object.entries(files)) {
        if (file.type === 'asset') {
            resources[path] = file.dataUrl;
        }
    }

    for (const userscript of manifest.userscripts) {
        const path = userscript.url;
        const moduleUrl = await buildModule(path);
        const namespace = await nativeImport(moduleUrl);
        if (!namespace || typeof namespace.default !== 'function') {
            throw new Error(`userscript ${path} 必须默认导出一个函数`);
        }
        resources[path] = namespace.default;
    }

    for (const userstyle of manifest.userstyles) {
        const path = userstyle.url;
        const cssText = buildCss(path, files);
        // addon-id 前缀保证多个自定义插件的 style.css 不会在 conditional-style 缓存里撞键
        resources[path] = [[`${id}/${path}`, cssText]];
    }

    return {resources};
};

// 获取插件的运行入口，结构模仿 addonEntries[id]() 的返回值
const getEntry = id => {
    const record = registry.get(id);
    if (!record) {
        return Promise.reject(new Error(`Unknown custom plugin: ${id}`));
    }
    if (!entryCache.has(id)) {
        const promise = buildRuntimeEntry(record).catch(err => {
            releaseAddon(id);
            throw err;
        });
        entryCache.set(id, promise);
    }
    return entryCache.get(id);
};

const getTranslations = (id, locale) => {
    const record = registry.get(id);
    if (!record || !record.l10n) return {};
    const available = record.l10n;
    const normalizedLocale = String(locale || 'en').toLowerCase();
    const baseLocale = normalizedLocale.split('-')[0];
    const result = {};
    if (available.en) Object.assign(result, available.en);
    if (baseLocale !== normalizedLocale && available[baseLocale]) Object.assign(result, available[baseLocale]);
    if (available[normalizedLocale]) Object.assign(result, available[normalizedLocale]);
    return result;
};

const getMessage = (id, key, locale) => {
    const record = registry.get(id);
    if (!record || !record.l10n) return null;
    const rawKey = key.startsWith('/') ? key.substring(1) : key;
    const available = record.l10n;
    const normalizedLocale = String(locale || 'en').toLowerCase();
    const baseLocale = normalizedLocale.split('-')[0];
    const lookup = loc => (
        available[loc] && Object.prototype.hasOwnProperty.call(available[loc], rawKey) ?
            available[loc][rawKey] : null
    );
    return lookup(normalizedLocale) || lookup(baseLocale) || lookup('en');
};

const getManifest = id => {
    const record = registry.get(id);
    return record ? record.manifest : null;
};

const isTrusted = id => {
    const record = registry.get(id);
    return record ? record.trusted : false;
};

const isCustom = id => registry.has(id);

const getIds = () => Array.from(registry.keys());

const getAll = () => Array.from(registry.entries()).map(([id, record]) => ({
    id,
    manifest: record.manifest,
    trusted: record.trusted,
    sourceName: record.sourceName,
    fileCount: Object.keys(record.files).length
}));

export {getFileKind};

export default {
    CUSTOM_PREFIX,
    refreshFromDB,
    validate,
    add,
    remove,
    setTrusted,
    getEntry,
    getManifest,
    getTranslations,
    getMessage,
    isTrusted,
    isCustom,
    getIds,
    getAll
};
