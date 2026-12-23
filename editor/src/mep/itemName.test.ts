import { expect, it } from 'vitest';
import i18next from 'i18next';
import zh from '../i18n/zh.json';
import { createHarness } from '../test/authorHarness.ts';
import { STARTER_KEY_ATTR } from '../elements/equipment.tsx';
import { systemLabel } from '../model/displayNames.ts';
import { outlineOf } from '../components/outline.ts';
import { checkDocument } from './mepModel.ts';
import { itemTitle, problemText, type Names } from './itemName.ts';

const i18n = i18next.createInstance();
await i18n.init({ resources: { zh: { translation: zh } }, lng: 'zh', keySeparator: false });

function plant() {
  const h = createHarness();
  h.pick('equipment', { [STARTER_KEY_ATTR]: 'fcu_chw_2pipe' }); h.click(0, 0); h.done();
  h.pick('terminal', { [STARTER_KEY_ATTR]: 'grille_return' }); h.click(3, 3); h.done();
  h.pick('duct', { system_type: 'SA', shape: 'rect', start_z: '2.95' }); h.click(-0.5, 0); h.click(-4, 0); h.done();
  const names: Names = { t: i18n.t as never, elements: h.state.document!.elements, project: h.state.project, unit: 'mm' };
  return { h, names };
}

it('the check speaks of elements as the plan does: no ids, no field names', () => {
  const { names } = plant();
  const all = checkDocument(names.elements);
  expect(all.length).toBeGreaterThan(3);
  for (const p of all) {
    const said = `${itemTitle(names, names.elements.get(p.id)!.tableName, p.id)} ${problemText(names, p)}`;
    expect(said).not.toMatch(/\b[a-z]{2}-\d+|\b(from|to)\b|\{\{|\bsa\b|\bra\b/);
    expect(said).toMatch(/[\u4e00-\u9fff]/);
  }
  const ducts = [...names.elements.values()].filter(e => e.tableName === 'duct');
  expect(ducts.map(d => itemTitle(names, 'duct', d.id))).toEqual(['风管 SA 600×150']);
});

it('a system without a name of its own is called as in the library, also once its code was stored as its name', () => {
  expect([systemLabel({ system_type: 'CD', name: 'CD' }, 'zh'), systemLabel({ system_type: 'SA', name: 'SA' }, 'en'), systemLabel({ system_type: 'X9', name: 'X9' }, 'zh')]).toEqual(['冷凝水', 'Supply Air', 'X9']);
});

it('the hover mark of a port is taken from where it is drawn, not from its stored place', () => {
  const { names } = plant();
  const port = [...names.elements.values()].find(e => e.tableName === 'connector')!;
  expect(outlineOf(port)).toBeNull();
});
