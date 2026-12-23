// @vitest-environment happy-dom
/** What is drawn of a level or section goes from the sheets with it, and comes back with it. */
import { describe, expect, it } from 'vitest';
import { ProjectShell } from '../test/projectShell.ts';
import type { EditorAction, EditorState } from '../state/editorTypes.ts';

const files = {
  'project_metadata.json': JSON.stringify({ format_version: '3.0', units: 'm' }),
  'global/level.csv': 'id,number,name,elevation\nlv-1,1,L1,0\nlv-2,2,L2,3\n',
  'global/view.csv': 'id,name,view_type,start_x,start_y,end_x,end_y,depth\nvw-1,A,section,0,0,5,0,\nvw-2,B,section,0,2,5,2,\n',
  'global/text_note.csv': 'id,x,y,text,paper_size,rotation,view_id\ntx-1,1,1,on A,2.5,0,vw-1\ntx-2,1,1,on B,2.5,0,vw-2\n',
  'global/sheet.csv': 'id,number,name,paper\nsh-1,A-1,Plans,A1\n',
  'global/sheet_viewport.csv': 'id,sheet_id,view_type,level_id,view_id,schedule,discipline,scale,x,y,title\nvp-1,sh-1,plan,lv-1,,,architecture,100,200,300,\nvp-2,sh-1,plan,lv-2,,,architecture,100,500,300,\nvp-3,sh-1,section,,vw-1,,,100,200,100,\nvp-4,sh-1,section,,vw-2,,,100,500,100,\n',
};
const views = (s: EditorState) => s.project!.sheets!.viewports.map(v => v.id);
const notes = (s: EditorState) => (s.project!.viewAnnotations ?? []).flatMap(l => [...l.csvRows.keys()]).sort();
const UNDO: EditorAction = { type: 'UNDO' }, REDO: EditorAction = { type: 'REDO' };

describe('views on sheets', () => {
  it.each<[string, EditorAction, string[], string[]]>([
    ['level', { type: 'REMOVE_LEVEL', levelId: 'lv-2' }, ['vp-1', 'vp-3', 'vp-4'], ['tx-1', 'tx-2']],
    ['section', { type: 'REMOVE_SECTION', id: 'vw-1' }, ['vp-1', 'vp-2', 'vp-4'], ['tx-2']],
  ])('of a deleted %s go with it, in one step that undo takes back', async (_, action, left, leftNotes) => {
    const p = await ProjectShell.open(files);
    const all = views(p.state);
    for (let i = 0; i < 2; i++) {
      const s = await p.dispatch(i === 0 ? action : REDO);
      expect([views(s), notes(s), s.history.undoStack.length]).toEqual([left, leftNotes, 1]);
      expect(p.ds.files['global/sheet_viewport.csv'].trim().split('\n').slice(1).map(l => l.split(',')[0])).toEqual(left);
      const back = await p.dispatch(UNDO);
      expect([views(back), notes(back), back.project!.sections!.length, back.project!.levels.length]).toEqual([all, ['tx-1', 'tx-2'], 2, 2]);
    }
  });

  it.each<[string, string, string[]]>([
    ['an untouched sheet goes with its only level', 'sh-2,A-102,,A1,GS\n', ['sh-1']],
    ['one with a name stays', 'sh-2,A-102,Roof,A1,GS\n', ['sh-1', 'sh-2']],
    ['one with its own people stays', 'sh-2,A-102,,A1,NW\n', ['sh-1', 'sh-2']],
    ['two emptied sheets do not take the names on them along', 'sh-2,A-102,,A1,NW\nsh-3,A-103,,A1,NW\n', ['sh-1', 'sh-2', 'sh-3']],
  ])('%s', async (_, rows, left) => {
    const ids = rows.trim().split('\n').map(r => r.split(',')[0]);
    const p = await ProjectShell.open({
      ...files,
      'global/sheet.csv': `id,number,name,paper,drawn_by\nsh-1,A-101,Plans,A1,GS\n${rows}`,
      'global/sheet_viewport.csv': files['global/sheet_viewport.csv'] + ids.map((id, i) => `vp-${i + 5},${id},plan,lv-2,,,architecture,100,200,300,\n`).join(''),
    });
    const sheets = (s: EditorState) => s.project!.sheets!.sheets.map(x => x.id), all = sheets(p.state);
    const s = await p.dispatch({ type: 'REMOVE_LEVEL', levelId: 'lv-2' });
    expect([sheets(s), s.history.undoStack.length]).toEqual([left, 1]);
    expect(p.ds.files['global/sheet.csv'].trim().split('\n').slice(1).map(l => l.split(',')[0])).toEqual(left);
    const back = await p.dispatch(UNDO);
    expect([sheets(back), back.project!.sheets!.viewports.length]).toEqual([all, 4 + ids.length]);
    expect(sheets(await p.dispatch(REDO))).toEqual(left);
  });

  it('a selected section line is let go when something else is picked, or it is gone', async () => {
    const p = await ProjectShell.open(files);
    const sel = async (...a: EditorAction[]) => (await p.dispatch(...a)).views.section;
    expect(await sel({ type: 'SELECT_SECTION', id: 'vw-1' })).toBe('vw-1');
    expect(await sel({ type: 'CLEAR_SELECTION' })).toBeNull();
    expect(await sel({ type: 'SELECT_SECTION', id: 'vw-1' }, { type: 'SET_TOOL', tool: 'pan' })).toBeNull();
    expect(await sel({ type: 'SELECT_SECTION', id: 'vw-1' }, { type: 'REMOVE_SECTION', id: 'vw-1' })).toBeNull();
  });

  it.each<[string, EditorAction[], string | null]>([
    ['another level', [{ type: 'SET_LEVEL', levelId: 'lv-2' }], null],
    ['3D and back', [{ type: 'SET_VIEW_MODE', mode: '3d' }, { type: 'SET_VIEW_MODE', mode: '2d' }], null],
    ['an elevation', [{ type: 'OPEN_VIEW', view: { kind: 'elevation', dir: 'south' } }], null],
    ['another section', [{ type: 'OPEN_VIEW', view: { kind: 'section', id: 'vw-2' } }], null],
    ['its own view, and that closed', [{ type: 'OPEN_VIEW', view: { kind: 'section', id: 'vw-1' } }, { type: 'OPEN_VIEW', view: null }], 'vw-1'],
  ])('a selected section line, once the user looks at %s', async (_, actions, picked) => {
    const p = await ProjectShell.open(files);
    await p.dispatch({ type: 'SELECT_SECTION', id: 'vw-1' });
    for (const a of actions) await p.dispatch(a);
    expect(p.state.views.section).toBe(picked);
  });
});
