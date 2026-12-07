import { useCallback, useState } from 'react';

export interface HistoryState<T> {
  past: T[];
  present: T;
  future: T[];
  dirty: boolean;
}

export const MAX_HISTORY_STEPS = 20;

export function createHistory<T>(initial: T): HistoryState<T> {
  return { past: [], present: initial, future: [], dirty: false };
}

export function pushHistory<T>(state: HistoryState<T>, next: T): HistoryState<T> {
  const past = [...state.past, state.present].slice(-MAX_HISTORY_STEPS);
  return { past, present: next, future: [], dirty: true };
}

export function undoHistory<T>(state: HistoryState<T>): HistoryState<T> {
  if (state.past.length === 0) return state;
  const previous = state.past[state.past.length - 1];
  return {
    past: state.past.slice(0, -1),
    present: previous,
    future: [state.present, ...state.future].slice(0, MAX_HISTORY_STEPS),
    dirty: true,
  };
}

export function redoHistory<T>(state: HistoryState<T>): HistoryState<T> {
  if (state.future.length === 0) return state;
  const next = state.future[0];
  return {
    past: [...state.past, state.present].slice(-MAX_HISTORY_STEPS),
    present: next,
    future: state.future.slice(1),
    dirty: true,
  };
}

export function useUndoHistory<T>(initial: T | (() => T)) {
  const [state, setState] = useState<HistoryState<T>>(() =>
    createHistory(typeof initial === 'function' ? (initial as () => T)() : initial),
  );

  const commit = useCallback((next: T) => {
    setState((s) => pushHistory(s, next));
  }, []);

  const undo = useCallback(() => {
    setState((s) => undoHistory(s));
  }, []);

  const redo = useCallback(() => {
    setState((s) => redoHistory(s));
  }, []);

  const reset = useCallback((value: T) => {
    setState(createHistory(value));
  }, []);

  const markSaved = useCallback((saved: T) => {
    setState((s) => ({ ...s, present: saved, dirty: false }));
  }, []);

  return {
    present: state.present,
    dirty: state.dirty,
    canUndo: state.past.length > 0,
    canRedo: state.future.length > 0,
    commit,
    undo,
    redo,
    reset,
    markSaved,
  };
}
