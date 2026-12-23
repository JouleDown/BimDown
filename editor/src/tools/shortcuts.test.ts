import { describe, it, expect } from 'vitest';
import '../elements/registerAll.ts';
import { actsNow, whereActs, DRAW_TOOL_SHORTCUTS, STRUCTURE_SHORTCUTS, drawnBy, TWO_LETTER, SINGLE_KEYS, createSequence, claimedKeys, firstLetterWait, type ShortcutContext } from './shortcuts.ts';
import { entryKeys } from '../components/FloatingToolbar.tsx';
import { MODIFY_TOOL_SHORTCUTS } from './wallModifyTools.ts';
import { ANNOTATION_ENTRIES } from '../components/AnnotationTools.tsx';
import { allElementModules, getElementModule } from '../elements/registry.ts';
import { initialState } from '../state/editorReducer.ts';
import type { EditorState } from '../state/editorTypes.ts';

const CONTEXT_OF: Record<string, ShortcutContext> = { architecture: 'arch', structure: 'arch', mep: 'mep' };
const listed = (keys: string, ctx?: ShortcutContext) => SINGLE_KEYS.some(s => s.keys === keys && s.context === ctx);

describe('shortcut table', () => {
  it('two-letter shortcuts are unique', () => {
    const keys = TWO_LETTER.map(s => s.keys);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys.every(k => /^[A-Z]{2}$/.test(k))).toBe(true);
  });

  it('lists every single key the editor binds (tools, modify, annotation, placement)', () => {
    for (const [k, table] of [...Object.entries(DRAW_TOOL_SHORTCUTS), ...Object.entries(STRUCTURE_SHORTCUTS)]) {
      expect(listed(k, CONTEXT_OF[getElementModule(table)!.discipline]), `${k} ${table}`).toBe(true);
    }
    for (const k of Object.keys(MODIFY_TOOL_SHORTCUTS)) expect(listed(k, 'arch'), k).toBe(true);
    for (const e of ANNOTATION_ENTRIES) if (e.shortcut) expect(listed(e.shortcut), e.shortcut).toBe(true);
    for (const m of allElementModules()) for (const k of m.placeKeys ?? []) expect(listed(k, 'placing'), `${m.table} ${k}`).toBe(true);
  });

  it('W, C and F draw the walls, columns and slabs of the discipline', () => {
    expect(['W', 'c', 'F', 'D'].map(k => drawnBy(k, 'structure'))).toEqual(['structure_wall', 'structure_column', 'structure_slab', undefined]);
    expect(['W', 'P'].map(k => drawnBy(k, 'architecture'))).toEqual(['wall', undefined]);
    expect(entryKeys({ table: 'structure_wall' })).toBe(' (W)');
  });

  it('no single key is bound twice in one context (global keys count everywhere)', () => {
    const global = SINGLE_KEYS.filter(s => !s.context).map(s => s.keys);
    expect(new Set(global).size).toBe(global.length);
    for (const ctx of ['arch', 'mep', '3d'] as const) {
      const keys = [...global, ...SINGLE_KEYS.filter(s => s.context === ctx).map(s => s.keys)];
      expect(new Set(keys).size, ctx).toBe(keys.length);
    }
  });

  it('a placing tool keeps its letters: R then M rotates and mirrors furniture, no RM (room) sequence', () => {
    const placing = { ...initialState, activeTool: 'draw_point', drawingTarget: { tableName: 'furniture', discipline: 'architecture' } } as EditorState;
    expect([...claimedKeys(placing)].sort()).toEqual(['M', 'R']);
    const seq = createSequence();
    expect(seq.onKey('r', placing, 0)).toBeNull();
    expect(seq.onKey('m', placing, 100)).toBeNull();
    expect(seq.onKey('m', placing, 200)).toBeNull(); // nor MM (mirror tool)
    const idle = { ...initialState, activeTool: 'select' } as EditorState;
    expect(claimedKeys(idle).size).toBe(0);
    seq.onKey('r', idle, 1000);
    expect(seq.onKey('m', idle, 1100)?.shortcut.keys).toBe('RM');
  });

  it('no two-letter shortcut runs while a length is being typed (3ca, then l)', () => {
    const typing = { ...initialState, activeTool: 'draw_line', drawingState: { points: [{ x: 0, y: 0 }], cursor: null, typed: { length: '3', angle: '', field: 'length' } } } as EditorState;
    const seq = createSequence();
    seq.onKey('a', typing, 0);
    expect(seq.onKey('l', typing, 100)).toBeNull();
  });

  it('in 3D a letter that may start a command on the selection waits as long as the second one may take', () => {
    const none = { selectedIds: new Set<string>() }, one = { selectedIds: new Set(['lv-1:w-1']) };
    const seq = createSequence();
    const idle = { ...initialState, activeTool: 'select' } as EditorState;
    seq.onKey('c', idle, 0);
    expect(seq.onKey('o', idle, firstLetterWait('c', one))?.shortcut.keys).toBe('CO');
    expect(firstLetterWait('c', none)).toBeLessThan(300);
    expect(firstLetterWait('w', one)).toBeLessThan(300);
  });

  it('Space and R turn a furniture placement the same way (one rotation attribute)', async () => {
    const { rotatePlacement } = await import('./placementRotate.ts');
    const acts: { type: string; attrs?: Record<string, string> }[] = [];
    const placing = { activeTool: 'draw_point', drawingTarget: { tableName: 'furniture', discipline: 'architecture' }, drawingAttrs: { rotation: '90' } } as unknown as EditorState;
    expect(rotatePlacement(placing, a => acts.push(a as never))).toBe(true);
    expect(acts[0].attrs!.rotation).toBe('180');
    expect(SINGLE_KEYS.some(k => k.keys === 'Space' && k.context === 'placing')).toBe(true);
    expect([...claimedKeys(placing)]).not.toContain(' ');
  });
});

describe('shortcuts on the toolbar', () => {
  it('names the keys of a tool with variants on the variant they start', () => {
    expect(entryKeys({ table: 'slab', variantId: 'sketch' })).toBe(' (F, SB)');
    expect(entryKeys({ table: 'slab', variantId: 'by_walls' })).toBe('');
    expect(entryKeys({ table: 'roof', variantId: 'sketch' })).toBe(' (RF)');
    expect(entryKeys({ table: 'wall' })).toBe(' (W, WA)');
    expect(entryKeys({ table: 'railing' })).toBe('');
  });

  it('says which keys act now, and where the letters with two meanings do (168)', () => {
    const key = (keys: string, context?: ShortcutContext) => SINGLE_KEYS.find(s => s.keys === keys && s.context === context)!;
    const at = (over: Partial<EditorState>) => ({ ...initialState, viewMode: '2d', ...over }) as EditorState;
    const arch = at({ activeDiscipline: 'architecture' }), mep = at({ activeDiscipline: 'mep' });
    expect([actsNow(key('E', 'arch'), arch), actsNow(key('E', 'mep'), arch)]).toEqual([true, false]);
    expect([actsNow(key('E', 'arch'), mep), actsNow(key('E', 'mep'), mep)]).toEqual([false, true]);
    expect(actsNow(key('D', 'arch'), at({ activeDiscipline: 'structure' }))).toBe(false);
    const placing = at({ activeDiscipline: 'architecture', activeTool: 'draw_point', drawingTarget: { tableName: 'furniture', discipline: 'architecture' } });
    expect([actsNow(key('R', 'placing'), arch), actsNow(key('R', 'placing'), placing), actsNow(key('R', 'arch'), placing), actsNow(key('M'), placing)]).toEqual([false, true, false, false]);
    expect(actsNow(key('O', '3d'), arch)).toBe(false);
    expect([key('E', 'arch'), key('E', 'mep'), key('R', 'arch'), key('R', 'placing'), key('O', '3d'), key('W', 'arch'), key('M')].map(s => whereActs([s])))
      .toEqual(['shortcut.context.arch', 'shortcut.context.mep', 'discipline.architecture', 'shortcut.context.placing', 'shortcut.context.3d', undefined, undefined]);
    // DT draws ducts everywhere
    expect(whereActs([TWO_LETTER.find(s => s.keys === 'DT')!, key('U', 'mep')])).toBeUndefined();
  });
});
