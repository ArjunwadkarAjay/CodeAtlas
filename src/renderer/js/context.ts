/*
 * Code Atlas renderer — shared application state and the actions other
 * modules may call (filled in by app.ts at boot, avoiding import cycles).
 */
import type { Model } from '../../shared/model.js';
import type { Overlay } from '../../shared/proposal.js';
import type { ImpactResult } from '../../shared/impact.js';
import type { Validation } from '../../shared/proposal.js';
import type { CodeAtlasIndex, Proposal, ProposalChange, ReviewDecision } from '../../shared/types.js';
import type { AppSettings } from '../../shared/ipc.js';

/** A proposal with its validation and source. */
export interface LoadedProposal extends Proposal { _validation?: Validation; _source?: string }

/** The graph filters in effect. `showBaselined` / `dismissed` hide baselined and not-useful findings. */
export interface Filters {
  hiddenKinds: Set<string>; hiddenRelations: Set<string>; hiddenConfidences: Set<string>; showTests: boolean;
  hiddenSeverities: Set<string>; hiddenCategories: Set<string>; hiddenRules: Set<string>;
  /** finding counts on graph boxes */
  findingBadges: boolean;
  /** also list kinds / relations absent from this index */
  showAbsent: boolean;
  /** also findings in the baseline (codeatlas/baseline.json) or dismissed as not useful */
  showBaselined: boolean;
  /** fingerprints of findings dismissed as not useful (user data) */
  dismissed: Set<string>;
}

/** The renderer's shared state. `innerDepth` is how deep boxes open by default; `boxOpen` / `boxClosed` are the boxes opened or closed with their button. */
export interface AppStateRenderer {
  base: CodeAtlasIndex | null;
  proposals: LoadedProposal[];
  /** '' none, '__all__' all, else a proposal id */
  activeId: string;
  review: Record<string, ReviewDecision>;
  /** index into the active proposal(s) changes in review order; -1 = none */
  reviewIndex: number;
  /** 'proposalId/changeId' of the change being reviewed */
  reviewKey: string | null;
  overlay: Overlay | null;
  model: Model | null;
  container: string;
  selected: string | null;
  filters: Filters;
  linksMode: 'strongest' | 'all';
  /** levels of inner contents drawn inside each box (0 = boxes only) */
  innerDepth: number;
  /** boxes opened or closed with their button (override the depth) */
  boxOpen: Set<string>;
  boxClosed: Set<string>;
  layout: string;
  /** index.meta.root, or "workspace:<name>" — key for source / tests / editor calls */
  root: string | null;
  repo: string | null;
  workspace: string | null;
  impact: ImpactResult | null;
  /** symbols whose docs the last docs check found out of date (shown as "Update documentation") */
  docsStale: { file: string; symbol: string; line: number; reason: string }[];
  /** nodes highlighted by a pattern search / the AI (heat) */
  highlight: Set<string> | null;
  impactDepth: number;
  impactAmbiguous: boolean;
  settings: Partial<AppSettings>;
}

export const state: AppStateRenderer = {
  base: null,
  proposals: [],
  activeId: '',
  review: {},
  reviewIndex: -1,
  reviewKey: null,
  overlay: null,
  model: null,
  container: '',
  selected: null,
  filters: { hiddenKinds: new Set(), hiddenRelations: new Set(), hiddenConfidences: new Set(), showTests: false,
    hiddenSeverities: new Set(), hiddenCategories: new Set(), hiddenRules: new Set(), findingBadges: true, showAbsent: false, showBaselined: false, dismissed: new Set() },
  linksMode: 'strongest',
  innerDepth: 1,
  boxOpen: new Set(),
  boxClosed: new Set(),
  layout: 'auto',
  root: null,
  repo: null,
  workspace: null,
  impact: null,
  docsStale: [],
  highlight: null,
  impactDepth: 3,
  impactAmbiguous: true,
  settings: {},
};

/** Actions the modules call on the app (filled in at startup), including applying a reviewed proposal's code. reviewStep / reviewDecide drive the review from the Inspector card. */
export interface Actions {
  activeProposals(): LoadedProposal[];
  reveal(id: string): void;
  openContainer(id: string): void;
  focusChange(p: LoadedProposal, c: ProposalChange): void;
  /** make this change the current review step (focus + frame) */
  reviewTo(p: LoadedProposal, c: ProposalChange): void;
  /** Step the review by an offset (−1 previous, +1 next). */
  reviewStep(d: number): void;
  /** Accept or reject the current change and go to the next. */
  reviewDecide(v: ReviewDecision): void;
  setReview(key: string, value: ReviewDecision | null): void;
  showImpact(result: ImpactResult | null): void;
  saveReviewedProposal(p: LoadedProposal): Promise<void>;
  renderLevel(keepViewport?: boolean): void;
  /** highlight these nodes on the graph (null clears) */
  highlight(ids: Set<string> | null): void;
  /** re-index the open repository incrementally */
  reindex(): Promise<void>;
  openSettings(tab?: string): Promise<void>;
  /** add a proposal (e.g. from the AI) and make it active */
  addProposal(data: unknown, source: string): LoadedProposal | null;
  /** apply a reviewed proposal's code to the files (no AI; reviewed in a dialog first) */
  applyProposal(p: LoadedProposal): Promise<void>;
}

/** Placeholder action that throws until the app has started. */
const notReady = () => { throw new Error('app not initialised'); };
export const actions: Actions = {
  activeProposals: () => [],
  reveal: notReady, openContainer: notReady, focusChange: notReady, reviewStep: notReady, reviewDecide: notReady, reviewTo: notReady, setReview: notReady,
  showImpact: notReady, saveReviewedProposal: async () => notReady(), renderLevel: notReady,
  highlight: notReady, reindex: async () => notReady(), openSettings: async () => notReady(), addProposal: () => notReady(), applyProposal: async () => notReady(),
};

/** Can the AI features run? A local CLI engine uses its own login; the built-in agent needs a provider. */
export function aiReady(): boolean {
  const s = state.settings;
  return !!s && ((!!s.aiEngine && s.aiEngine !== 'pi') || !!s.aiProvider);
}
