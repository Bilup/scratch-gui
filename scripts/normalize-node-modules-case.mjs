// Node 在 Windows 上是**按路径字符串**区分模块实例的，而 Windows 文件系统不区分大小写。
// 于是同一个包如果被两种大小写的路径加载过（比如 `E:\bilup\...` 和 `E:\Bilup\...`），
// 会变成两份互不相认的模块 —— `instanceof` 判假、单例失效、类库内部的 `===` 全都不成立。
//
// pnpm 的 junction 目标取的是「安装时 cwd 的大小写」，只要有一次 `pnpm install` 是从
// 另一种大小写的路径跑的（bash 里 `cd /e/bilup/...` 就很常见），node_modules 里就会
// 混进两种前缀。典型症状：babel 转 `[^\p{L}\p{N}]` 时报
// `symbol.charCodeAt is not a function`（regenerate 被拆成了两份）。
//
// 这个脚本在 install 之后把 node_modules 里所有指向本工程的 junction 统一成磁盘上的
// 真实大小写（`realpathSync.native` 能拿到真实大小写，普通 `realpathSync` 只是原样返回）。
// 只在 Windows 上有意义，其它平台直接跳过。

import fs from 'fs';
import path from 'path';
import {fileURLToPath} from 'url';

const basePath = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const nodeModulesPath = path.join(basePath, 'node_modules');

const normalize = () => {
    if (process.platform !== 'win32') {
        return;
    }
    if (!fs.existsSync(nodeModulesPath)) {
        return;
    }
    // 真实大小写；拿不到就按原样（此时至少保证「所有链接用同一个前缀」）。
    let canonicalRoot;
    try {
        canonicalRoot = fs.realpathSync.native(basePath);
    } catch (e) {
        canonicalRoot = basePath;
    }
    const prefix = `${canonicalRoot}${path.sep}node_modules${path.sep}`;
    const lowerPrefix = prefix.toLowerCase();

    /** 收集 dir 下的符号链接 / junction；`@scope` 目录再往下一层。 */
    const links = [];
    const collect = dir => {
        let entries;
        try {
            entries = fs.readdirSync(dir);
        } catch (e) {
            return;
        }
        for (const entry of entries) {
            const full = path.join(dir, entry);
            let stat;
            try {
                stat = fs.lstatSync(full);
            } catch (e) {
                continue;
            }
            if (stat.isSymbolicLink()) {
                links.push(full);
            } else if (stat.isDirectory() && entry.startsWith('@')) {
                collect(full);
            }
        }
    };
    collect(nodeModulesPath);
    const virtualStore = path.join(nodeModulesPath, '.pnpm');
    if (fs.existsSync(virtualStore)) {
        for (const pkg of fs.readdirSync(virtualStore)) {
            collect(path.join(virtualStore, pkg, 'node_modules'));
        }
    }

    let fixed = 0;
    let fine = 0;
    let skipped = 0;
    const failed = [];
    for (const link of links) {
        let target;
        try {
            target = fs.readlinkSync(link);
        } catch (e) {
            failed.push(`${link}: ${e.message}`);
            continue;
        }
        // 只动指向本工程 node_modules 的链接；`link:` 依赖之类指到外面的不碰。
        if (!target.toLowerCase().startsWith(lowerPrefix)) {
            skipped++;
            continue;
        }
        const next = prefix + target.slice(prefix.length);
        if (next === target) {
            fine++;
            continue;
        }
        try {
            fs.unlinkSync(link);
            fs.symlinkSync(next, link, 'junction');
            if (!fs.existsSync(link)) {
                throw new Error('重建后不可达');
            }
            fixed++;
        } catch (e) {
            try {
                fs.unlinkSync(link);
                fs.symlinkSync(target, link, 'junction');
            } catch (restoreError) {
                failed.push(`${link}: ${e.message}（回滚失败：${restoreError.message}）`);
                continue;
            }
            failed.push(`${link}: ${e.message}`);
        }
    }

    if (fixed > 0 || failed.length > 0) {
        console.info(
            `[node_modules] 统一路径大小写：修正 ${fixed} 条，已是规范 ${fine} 条，` +
            `外部链接 ${skipped} 条，失败 ${failed.length} 条`
        );
    }
    if (failed.length > 0) {
        for (const message of failed.slice(0, 10)) {
            console.warn(`[node_modules] ${message}`);
        }
        console.warn('[node_modules] 有链接没修好，建议删掉 node_modules 重新安装');
    }
};

try {
    normalize();
} catch (e) {
    // 这一步只是为了避免重复模块，失败不该让整个安装挂掉。
    console.warn(`[node_modules] 统一路径大小写时出错（已忽略）：${e.message}`);
}

process.exit(0);
