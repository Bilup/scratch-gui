import {
    collectPaletteInputDefaults,
    applyPaletteInputDefaults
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
