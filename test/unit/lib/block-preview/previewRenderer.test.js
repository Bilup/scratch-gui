import {
    collectPaletteInputDefaults,
    applyPaletteInputDefaults,
    clampExtendableBlockDom
} from '../../../../src/lib/block-preview/previewRenderer';

const parse = xml => new DOMParser().parseFromString(xml, 'text/xml').documentElement;

const shadowField = (shadow, name) => {
    const fields = shadow.getElementsByTagName('field');
    for (let i = 0; i < fields.length; i++) {
        if (fields[i].getAttribute('name') === name) return fields[i].textContent;
    }
    return null;
};

const directShadows = valueElement => {
    const shadows = [];
    for (let i = 0; i < valueElement.childNodes.length; i++) {
        const node = valueElement.childNodes[i];
        if (node.nodeType === 1 && node.tagName.toLowerCase() === 'shadow') shadows.push(node);
    }
    return shadows;
};

const valueElement = (block, name) => {
    const values = block.getElementsByTagName('value');
    for (let i = 0; i < values.length; i++) {
        if (values[i].getAttribute('name') === name) return values[i];
    }
    return null;
};

describe('previewRenderer palette input defaults', () => {
    test('collects editable text and number shadows from the toolbox, ignoring menus', () => {
        const tree = parse(`
            <xml>
                <category name="ops">
                    <block type="operator_gt">
                        <value name="OPERAND1">
                            <shadow type="text"><field name="TEXT"/></shadow>
                        </value>
                        <value name="OPERAND2">
                            <shadow type="text"><field name="TEXT">50</field></shadow>
                        </value>
                    </block>
                    <block type="looks_say">
                        <value name="MESSAGE">
                            <shadow type="text"><field name="TEXT">Hello!</field></shadow>
                        </value>
                    </block>
                    <block type="motion_movesteps">
                        <value name="STEPS">
                            <shadow type="math_number"><field name="NUM">10</field></shadow>
                        </value>
                    </block>
                    <block type="looks_switchcostumeto">
                        <value name="COSTUME">
                            <shadow type="looks_costume"><field name="COSTUME">costume1</field></shadow>
                        </value>
                    </block>
                </category>
            </xml>
        `);

        const defaults = collectPaletteInputDefaults(tree);
        const operator = defaults.blocks.get('operator_gt');
        expect(shadowField(operator.get('OPERAND1'), 'TEXT')).toBe('');
        expect(shadowField(operator.get('OPERAND2'), 'TEXT')).toBe('50');
        expect(shadowField(defaults.blocks.get('looks_say').get('MESSAGE'), 'TEXT')).toBe('Hello!');
        expect(shadowField(defaults.blocks.get('motion_movesteps').get('STEPS'), 'NUM')).toBe('10');
        // Dropdown shadows keep the selection made in the block, so they are not defaults.
        expect(defaults.blocks.has('looks_switchcostumeto')).toBe(false);
        expect(defaults.signature).toContain('operator_gt');
    });

    test('replaces typed values, inserts missing shadows and resets palette-less inputs', () => {
        const tree = parse(`
            <xml>
                <category name="blocks">
                    <block type="looks_say">
                        <value name="MESSAGE">
                            <shadow type="text"><field name="TEXT">Hello!</field></shadow>
                        </value>
                    </block>
                    <block type="motion_movesteps">
                        <value name="STEPS">
                            <shadow type="math_number"><field name="NUM">10</field></shadow>
                        </value>
                    </block>
                    <block type="looks_switchcostumeto">
                        <value name="COSTUME">
                            <shadow type="looks_costume"><field name="COSTUME">costume1</field></shadow>
                        </value>
                    </block>
                </category>
            </xml>
        `);
        const defaults = collectPaletteInputDefaults(tree);

        const say = parse(`
            <block type="looks_say">
                <value name="MESSAGE">
                    <shadow type="text"><field name="TEXT">一段很长很长的台词文本</field></shadow>
                </value>
            </block>
        `);
        applyPaletteInputDefaults(say, defaults);
        const sayShadow = directShadows(valueElement(say, 'MESSAGE'))[0];
        expect(sayShadow.getAttribute('type')).toBe('text');
        expect(shadowField(sayShadow, 'TEXT')).toBe('Hello!');

        const move = parse(`
            <block type="motion_movesteps">
                <value name="STEPS">
                    <shadow type="math_number"><field name="NUM">123456789</field></shadow>
                </value>
            </block>
        `);
        applyPaletteInputDefaults(move, defaults);
        expect(shadowField(directShadows(valueElement(move, 'STEPS'))[0], 'NUM')).toBe('10');

        const switchCostume = parse(`
            <block type="looks_switchcostumeto">
                <value name="COSTUME">
                    <shadow type="looks_costume"><field name="COSTUME">costume2</field></shadow>
                </value>
            </block>
        `);
        applyPaletteInputDefaults(switchCostume, defaults);
        const costumeShadow = directShadows(valueElement(switchCostume, 'COSTUME'))[0];
        expect(costumeShadow.getAttribute('type')).toBe('looks_costume');
        expect(shadowField(costumeShadow, 'COSTUME')).toBe('costume2');

        // A block whose input has no shadow yet gets the palette shadow back.
        const emptySay = parse(`
            <block type="looks_say">
                <value name="MESSAGE"/>
            </block>
        `);
        applyPaletteInputDefaults(emptySay, defaults);
        const inserted = directShadows(valueElement(emptySay, 'MESSAGE'))[0];
        expect(inserted).toBeDefined();
        expect(shadowField(inserted, 'TEXT')).toBe('Hello!');

        // Blocks absent from the toolbox still get their editable inputs back to initial content.
        const call = parse(`
            <block type="procedures_call">
                <value name="arg1">
                    <shadow type="text"><field name="TEXT">超长参数内容</field></shadow>
                </value>
            </block>
        `);
        applyPaletteInputDefaults(call, defaults);
        expect(shadowField(directShadows(valueElement(call, 'arg1'))[0], 'TEXT')).toBe('');
    });
});

describe('previewRenderer extendable blocks', () => {
    const inputNames = block => {
        const values = block.getElementsByTagName('value');
        const names = [];
        for (let i = 0; i < values.length; i++) names.push(values[i].getAttribute('name'));
        return names;
    };

    test('clamps an expanded operator back to its minimum number of inputs', () => {
        const block = parse(`
            <block type="operator_and">
                <mutation itemcount="4"></mutation>
                <value name="OPERAND1"><shadow type="text"><field name="TEXT">a</field></shadow></value>
                <value name="OPERAND2"><shadow type="text"><field name="TEXT">b</field></shadow></value>
                <value name="OPERAND3"><shadow type="text"><field name="TEXT">c</field></shadow></value>
                <value name="OPERAND4"><shadow type="text"><field name="TEXT">d</field></shadow></value>
            </block>
        `);

        clampExtendableBlockDom({minItems_: 2, inputPrefix_: 'OPERAND'}, block);

        expect(block.getElementsByTagName('mutation')[0].getAttribute('itemcount')).toBe('2');
        expect(inputNames(block)).toEqual(['OPERAND1', 'OPERAND2']);
        // The remaining inputs keep the values they had; only the overflow is dropped.
        expect(shadowField(directShadows(valueElement(block, 'OPERAND2'))[0], 'TEXT')).toBe('b');
    });

    test('leaves blocks that are already minimal or are not expandable untouched', () => {
        const minimal = parse(`
            <block type="operator_or">
                <mutation itemcount="2"></mutation>
                <value name="OPERAND1"/>
                <value name="OPERAND2"/>
            </block>
        `);
        clampExtendableBlockDom({minItems_: 2, inputPrefix_: 'OPERAND'}, minimal);
        expect(minimal.getElementsByTagName('mutation')[0].getAttribute('itemcount')).toBe('2');
        expect(inputNames(minimal)).toEqual(['OPERAND1', 'OPERAND2']);

        const say = parse(`
            <block type="looks_say">
                <value name="MESSAGE"><shadow type="text"><field name="TEXT">hi</field></shadow></value>
            </block>
        `);
        clampExtendableBlockDom({}, say);
        expect(inputNames(say)).toEqual(['MESSAGE']);
        expect(shadowField(directShadows(valueElement(say, 'MESSAGE'))[0], 'TEXT')).toBe('hi');
    });
});
