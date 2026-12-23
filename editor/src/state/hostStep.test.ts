/** A step the host takes back itself (an AI run) in the one undo history. */
import { describe, expect, it } from 'vitest';
import '../elements/registerAll.ts';
import { load } from '../test/annotationFixture.ts';
import { rootReducer } from './EditorContext.tsx';
import { stepNotice } from './stepNotice.ts';
import type { EditorAction, EditorState } from './editorTypes.ts';

const act = (s: EditorState, ...actions: EditorAction[]) => actions.reduce(rootReducer, s);
const steps = (s: EditorState) => [s.history.undoStack, s.history.redoStack].map(l => l.map(c => c.host ?? 'own'));
const has = (s: EditorState, id: string) => s.document!.elements.has(id);

describe('a step of the host\'s', () => {
  it('is one step among the user\'s own, carried out by the host; no edit gets in until it has answered', async () => {
    let s = act((await load()).state, { type: 'DELETE_ELEMENTS', ids: ['w-1'] }, { type: 'HOST_STEP', id: 'r1', undone: false, add: true });
    expect(steps(s)).toEqual([['own', 'r1'], []]);
    expect(has(s, 'w-1')).toBe(false);

    s = act(s, { type: 'UNDO' });
    expect(s.hostReplay).toEqual({ seq: 1, id: 'r1', undo: true });
    expect(steps(s)).toEqual([['own'], ['r1']]);
    expect(stepNotice(k => k, s)).toBeNull();
    const waiting = act(s, { type: 'UNDO' }, { type: 'DELETE_ELEMENTS', ids: ['w-2'] });
    expect(waiting.document).toBe(s.document);
    expect(steps(waiting)).toEqual([['own'], ['r1']]);
    expect(waiting.readonly).toBe(false);
    expect(act(waiting, { type: 'SET_SELECTION', ids: ['w-2'] } as never).hostBusy).toBe(true);

    s = act(waiting, { type: 'HOST_STEP', id: 'r1', undone: true }, { type: 'UNDO' });
    expect(has(s, 'w-1')).toBe(true);
    s = act(s, { type: 'REDO' }, { type: 'REDO' });
    expect(s.hostReplay).toEqual({ seq: 2, id: 'r1', undo: false });
    expect(steps(s)).toEqual([['own', 'r1'], []]);
  });

  it('goes back where it was when the host could not do it, and away when it is too old', async () => {
    let s = act((await load()).state, { type: 'HOST_STEP', id: 'r1', undone: false, add: true }, { type: 'UNDO' }, { type: 'HOST_STEP', id: 'r1', undone: false });
    expect(steps(s)).toEqual([['r1'], []]);
    expect(s.hostBusy).toBe(false);
    s = act(s, { type: 'HOST_STEP', id: 'r1', undone: null });
    expect(steps(s)).toEqual([[], []]);
  });

  it('undone elsewhere: moves to the redo side here; one this tab never had is not added', async () => {
    let s = act((await load()).state, { type: 'HOST_STEP', id: 'r1', undone: false, add: true }, { type: 'HOST_STEP', id: 'r1', undone: true });
    expect(steps(s)).toEqual([[], ['r1']]);
    s = act(s, { type: 'HOST_STEP', id: 'r0', undone: true });
    expect(steps(s)).toEqual([[], ['r1']]);
  });
});
