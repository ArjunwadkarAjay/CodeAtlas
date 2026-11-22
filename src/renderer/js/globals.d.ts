/** Type declarations for browser globals used by the renderer (the preload bridge and test hooks). */
import type cytoscapeNs from 'cytoscape';
import type { Terminal as XTerm, ITerminalOptions, ITerminalAddon } from '@xterm/xterm';
import type { AtlasApi } from '../../shared/ipc.js';

declare global {
  /** Vendored cytoscape (+ cytoscape-dagre) loaded with classic <script> tags. */
  const cytoscape: typeof cytoscapeNs;
  /** Globals of the renderer window. */
  interface Window {
    atlas: AtlasApi;
    /** xterm.js UMD globals */
    Terminal: new (opts?: ITerminalOptions) => XTerm;
    FitAddon: { FitAddon: new () => ITerminalAddon & { fit(): void } };
    /** highlight.js (common languages bundle) */
    hljs?: {
      highlight(code: string, opts: { language: string; ignoreIllegals?: boolean }): { value: string };
      getLanguage(name: string): unknown;
    };
    /** Exposed for end-to-end tests. */
    CA?: unknown;
  }
}
export {};
