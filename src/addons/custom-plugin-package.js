/**
 * 标准 TurboWarp / Scratch Addons 插件包读取器。
 *
 * 支持两种来源：
 *   1. .zip 压缩包（可含一层顶层目录）
 *   2. 文件夹选择（webkitdirectory）或多选文件
 *
 * 输出：
 *   {manifest: addon.json 的原始 JSON 对象, files: {相对路径: {type, ...}}, l10n: {locale: 翻译表}}
 * files 的每个值是：
 *   js/css -> {type: 'js'|'css', content: string}
 *   asset  -> {type: 'asset', dataUrl: string, mime: string}
 */

import JSZip from '@turbowarp/jszip';
import {getFileKind} from './custom-plugins';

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

const normalizePackagePath = raw => {
    if (typeof raw !== 'string') return '';
    const path = raw
        .replace(/\\/g, '/')
        .replace(/^\.\/+/, '')
        .replace(/^\/+/, '');
    const parts = path.split('/').filter(part => part && part !== '.');
    if (!parts.length) return '';
    if (parts.some(part => part === '..' || part.startsWith('.'))) return '';
    return parts.join('/');
};

const getMimeType = path => {
    const dot = path.lastIndexOf('.');
    const ext = dot === -1 ? '' : path.substring(dot + 1).toLowerCase();
    return MIME_TYPES[ext] || 'application/octet-stream';
};

const isIgnoredSegment = segment => (
    segment === '__MACOSX' ||
    segment === '.DS_Store' ||
    segment === 'Thumbs.db' ||
    segment.startsWith('.')
);

const filterPackagePath = path => {
    if (!path) return '';
    if (path.split('/').some(isIgnoredSegment)) return '';
    return path;
};

const findPackageRoot = paths => {
    const candidates = paths
        .filter(path => path === 'addon.json' || path.endsWith('/addon.json'))
        .sort((a, b) => {
            const depthDiff = a.split('/').length - b.split('/').length;
            if (depthDiff === 0) return a.localeCompare(b);
            return depthDiff;
        });
    if (!candidates.length) {
        throw new Error('插件包缺少 addon.json（应位于包的根目录或唯一的顶层目录内）');
    }
    const minDepth = candidates[0].split('/').length;
    const shallowest = candidates.filter(path => path.split('/').length === minDepth);
    if (shallowest.length > 1) {
        throw new Error(`插件包包含多个 addon.json（${shallowest.join(', ')}），请一次只导入一个插件包`);
    }
    const manifestPath = shallowest[0];
    const slash = manifestPath.lastIndexOf('/');
    const root = slash === -1 ? '' : manifestPath.substring(0, slash + 1);
    return {manifestPath, root};
};

const parseManifestText = text => {
    try {
        return JSON.parse(text.replace(/^\uFEFF/, ''));
    } catch (e) {
        throw new Error(`addon.json 不是合法的 JSON: ${e.message}`);
    }
};

const L10N_PATH_RE = /^l10n\/([a-z0-9-]+)\.json$/i;

const parseL10nText = (locale, text) => {
    try {
        return JSON.parse(text.replace(/^\uFEFF/, ''));
    } catch (e) {
        throw new Error(`l10n/${locale}.json 不是合法的 JSON: ${e.message}`);
    }
};

// 从包的顶层目录名（或 zip/URL 文件名）还原 addon 原始 id，供 CSS 变量前缀等兼容使用
const getPackageName = (root, sourceName) => {
    const rootSegments = root.split('/').filter(Boolean);
    if (rootSegments.length) {
        return rootSegments[rootSegments.length - 1];
    }
    if (typeof sourceName === 'string' && sourceName) {
        const cleanSource = sourceName.split(/[?#]/)[0];
        const pathParts = cleanSource.split(/[\\/]/).filter(Boolean);
        const base = pathParts[pathParts.length - 1] || '';
        try {
            return decodeURIComponent(base).replace(/\.(zip|mjs|js)$/i, '');
        } catch (e) {
            return base.replace(/\.(zip|mjs|js)$/i, '');
        }
    }
    return '';
};

const arrayBufferToBase64 = buffer => {
    const bytes = new Uint8Array(buffer);
    const chunkSize = 0x8000;
    let binary = '';
    for (let i = 0; i < bytes.length; i += chunkSize) {
        binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
    }
    return btoa(binary);
};

const readBlobArrayBuffer = blob => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error || new Error('读取文件失败'));
    reader.readAsArrayBuffer(blob);
});

const readBlobText = blob => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error || new Error('读取文件失败'));
    reader.readAsText(blob);
});

const readPluginZip = async (input, sourceName = '') => {
    let data = input;
    if (input && typeof input.arrayBuffer === 'function') {
        data = await input.arrayBuffer();
    }
    let zip;
    try {
        zip = await JSZip.loadAsync(data);
    } catch (e) {
        throw new Error(`无法读取 .zip 插件包: ${e.message}`);
    }
    const entries = [];
    zip.forEach((relativePath, entry) => {
        if (entry.dir) return;
        const path = filterPackagePath(normalizePackagePath(relativePath));
        if (!path) return;
        entries.push({path, entry});
    });
    const allPaths = entries.map(item => item.path);
    const {manifestPath, root} = findPackageRoot(allPaths);
    const manifestItem = entries.find(item => item.path === manifestPath);
    if (!manifestItem) {
        throw new Error('插件包缺少 addon.json');
    }
    const manifestText = await manifestItem.entry.async('string');
    const manifest = parseManifestText(manifestText);
    const files = {};
    const l10n = {};
    for (const item of entries) {
        if (!item.path.startsWith(root) || item.path === manifestPath) continue;
        const relativePath = item.path.substring(root.length);
        if (!relativePath) continue;
        const l10nMatch = relativePath.match(L10N_PATH_RE);
        if (l10nMatch) {
            l10n[l10nMatch[1].toLowerCase()] = parseL10nText(
                l10nMatch[1],
                await item.entry.async('string')
            );
            continue;
        }
        const kind = getFileKind(relativePath);
        if (!kind) continue;
        if (kind === 'js' || kind === 'css') {
            files[relativePath] = {
                type: kind,
                content: await item.entry.async('string')
            };
        } else {
            const base64 = await item.entry.async('base64');
            const mime = getMimeType(relativePath);
            files[relativePath] = {
                type: 'asset',
                dataUrl: `data:${mime};base64,${base64}`,
                mime
            };
        }
    }
    return {manifest, files, l10n, packageId: getPackageName(root, sourceName)};
};

const readPluginFiles = async (fileList, sourceName = '') => {
    const selectedFiles = Array.from(fileList || []);
    if (!selectedFiles.length) {
        throw new Error('没有选择任何文件');
    }
    const entries = [];
    for (const file of selectedFiles) {
        const rawPath = file.webkitRelativePath || file.name;
        const path = filterPackagePath(normalizePackagePath(rawPath));
        if (!path) continue;
        entries.push({path, file});
    }
    const allPaths = entries.map(item => item.path);
    const {manifestPath, root} = findPackageRoot(allPaths);
    const manifestItem = entries.find(item => item.path === manifestPath);
    if (!manifestItem) {
        throw new Error('选中的文件夹缺少 addon.json');
    }
    const manifest = parseManifestText(await readBlobText(manifestItem.file));
    const files = {};
    const l10n = {};
    for (const item of entries) {
        if (!item.path.startsWith(root) || item.path === manifestPath) continue;
        const relativePath = item.path.substring(root.length);
        if (!relativePath) continue;
        const l10nMatch = relativePath.match(L10N_PATH_RE);
        if (l10nMatch) {
            l10n[l10nMatch[1].toLowerCase()] = parseL10nText(
                l10nMatch[1],
                await readBlobText(item.file)
            );
            continue;
        }
        const kind = getFileKind(relativePath);
        if (!kind) continue;
        if (kind === 'js' || kind === 'css') {
            files[relativePath] = {
                type: kind,
                content: await readBlobText(item.file)
            };
        } else {
            const buffer = await readBlobArrayBuffer(item.file);
            const mime = getMimeType(relativePath);
            files[relativePath] = {
                type: 'asset',
                dataUrl: `data:${mime};base64,${arrayBufferToBase64(buffer)}`,
                mime
            };
        }
    }
    return {manifest, files, l10n, packageId: getPackageName(root, sourceName)};
};

export {
    readPluginZip,
    readPluginFiles
};
