/**
 * @file 把计算器认出来的算式（173*78+12）拆成一棵运算积木树，
 * 让搜索弹窗在「计算结果」下面也能直接预览、插入对应的积木。
 *
 * 按通常的优先级（乘除取模先于加减、同级从左往右）和括号结合，
 * 所以积木算出来的值和上面 `= 结果` 的数值一致。
 */

import {BlockInstance} from './BlockTypeInfo.js';
import {cleanMathExpression} from './mathUtils.js';

const OPERATOR_OPCODES = {
    '+': 'operator_add',
    '-': 'operator_subtract',
    '*': 'operator_multiply',
    '/': 'operator_divide',
    '%': 'operator_mod'
};

const isDigit = ch => ch >= '0' && ch <= '9';
const isTermOperator = ch => ch === '*' || ch === '/' || ch === '%';

/**
 * 算式 → AST。节点只有两种：
 * `{kind: 'number', value: string}` 和 `{kind: 'binary', op, left, right}`。
 * @param {string} text 已去掉空白和引导词的算式
 * @returns {object|null} AST，解析不完整或不合法时为 null
 */
const parseExpression = text => {
    let pos = 0;

    const parseNumber = () => {
        const start = pos;
        let hasDot = false;
        while (pos < text.length) {
            const ch = text[pos];
            if (isDigit(ch)) {
                pos++;
            } else if (ch === '.' && !hasDot) {
                hasDot = true;
                pos++;
            } else {
                break;
            }
        }
        if (pos === start) return null;
        let raw = text.slice(start, pos);
        if (raw === '.') return null;
        if (raw.endsWith('.')) raw = raw.slice(0, -1);
        return {kind: 'number', value: raw};
    };

    const parsePrimary = () => {
        if (text[pos] === '(') {
            pos++;
            // eslint-disable-next-line no-use-before-define
            const inner = parseSum();
            if (!inner || text[pos] !== ')') return null;
            pos++;
            return inner;
        }
        return parseNumber();
    };

    const parseUnary = () => {
        if (text[pos] === '+') {
            pos++;
            return parseUnary();
        }
        if (text[pos] === '-') {
            pos++;
            const operand = parseUnary();
            if (!operand) return null;
            if (operand.kind === 'number') {
                const value = operand.value.startsWith('-') ?
                    operand.value.slice(1) : `-${operand.value}`;
                return {kind: 'number', value};
            }
            return {
                kind: 'binary',
                op: '-',
                left: {kind: 'number', value: '0'},
                right: operand
            };
        }
        return parsePrimary();
    };

    const parseProduct = () => {
        let left = parseUnary();
        if (!left) return null;
        while (isTermOperator(text[pos])) {
            const op = text[pos++];
            const right = parseUnary();
            if (!right) return null;
            left = {kind: 'binary', op, left, right};
        }
        return left;
    };

    const parseSum = () => {
        let left = parseProduct();
        if (!left) return null;
        while (text[pos] === '+' || text[pos] === '-') {
            const op = text[pos++];
            const right = parseProduct();
            if (!right) return null;
            left = {kind: 'binary', op, left, right};
        }
        return left;
    };

    const ast = parseSum();
    if (!ast || pos !== text.length) return null;
    return ast;
};

/**
 * 把不含运算符的 AST 变成积木输入值：直接返回数字文本；算式则造一块报告积木。
 * @param {object} node AST 节点
 * @param {Map<string, object>} types opcode → BlockTypeInfo
 * @returns {string|BlockInstance|null} 填进父积木输入槽的值
 */
const toBlockValue = (node, types) => {
    if (node.kind === 'number') return node.value;

    const typeInfo = types.get(OPERATOR_OPCODES[node.op]);
    if (!typeInfo) return null;
    const left = toBlockValue(node.left, types);
    const right = toBlockValue(node.right, types);
    if (left === null || right === null) return null;
    return new BlockInstance(typeInfo, left, right);
};

/**
 * 算式 → 可直接预览 / 插入的运算积木。只含运算符的算式才会生成，
 * 单个数字返回 null（避免搜「30」这类关键词时多出一块数字积木）。
 * @param {string} expression 用户输入的搜索词
 * @param {object[]} blockTypes 积木栏枚举出的积木类型
 * @returns {BlockInstance|null} 积木，生成失败时为 null
 */
const buildExpressionBlock = (expression, blockTypes) => {
    if (!Array.isArray(blockTypes) || !blockTypes.length) return null;
    const text = cleanMathExpression(expression);
    if (!text) return null;

    const ast = parseExpression(text);
    if (!ast || ast.kind !== 'binary') return null;

    const types = new Map();
    for (const typeInfo of blockTypes) {
        if (typeInfo && typeInfo.id && !types.has(typeInfo.id)) {
            types.set(typeInfo.id, typeInfo);
        }
    }
    const value = toBlockValue(ast, types);
    return value instanceof BlockInstance ? value : null;
};

export {
    buildExpressionBlock
};
