/*
 * Code Atlas renderer — persisted workbench layout (VS Code-like): which side
 * view is open, panel sizes and visibility, activity-bar order, which tabs
 * live in the bottom vs right panel (and their order), collapsed sections.
 * Saved to the app settings (debounced) so it survives restarts.
 */
import type { LayoutState } from '../../shared/ipc.js';

let cur: LayoutState = {};
let timer: ReturnType<typeof setTimeout> | undefined;

export function load(l: LayoutState | undefined): LayoutState { cur = { ...(l || {}) }; return cur; }
export function get(): LayoutState { return cur; }

export function save(patch: Partial<LayoutState>): void {
  Object.assign(cur, patch);
  clearTimeout(timer);
  timer = setTimeout(() => { void window.atlas.setSettings({ layout: cur }).catch(() => undefined); }, 400);
}
