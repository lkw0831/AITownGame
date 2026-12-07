import { describe, expect, it } from 'vitest';
import {
  createHistory,
  MAX_HISTORY_STEPS,
  pushHistory,
  redoHistory,
  undoHistory,
} from '../editor/useUndoHistory.js';

describe('editor 20-step undo/redo history', () => {
  it('supports undo, redo, and clears future stack on new commit', () => {
    let h = createHistory(0);
    h = pushHistory(h, 1);
    h = pushHistory(h, 2);
    expect(h.present).toBe(2);
    expect(h.dirty).toBe(true);

    h = undoHistory(h);
    expect(h.present).toBe(1);
    h = redoHistory(h);
    expect(h.present).toBe(2);

    h = undoHistory(h);
    h = pushHistory(h, 99);
    expect(h.present).toBe(99);
    expect(h.future).toHaveLength(0);
  });

  it('caps past history at 20 steps', () => {
    let h = createHistory(0);
    for (let i = 1; i <= 35; i++) {
      h = pushHistory(h, i);
    }
    expect(h.past).toHaveLength(MAX_HISTORY_STEPS);
    expect(h.present).toBe(35);
  });
});
