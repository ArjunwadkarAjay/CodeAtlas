/*
 * Instructions sent to the AI agent (never shown as UI text): kept here so the
 * renderer only holds user-facing wording.
 */

/** Generate or update the repository wiki through OpenWiki's page-job lifecycle. */
export function wikiGeneratePrompt(kind: 'init' | 'update'): string {
  return `${kind === 'init' ? 'Generate' : 'Update'} this repository's wiki (OpenWiki). First read atlas_guide "openwiki" and follow its Required sequence exactly: openwiki_begin with mode "${kind}" (root is filled in for you); if it returns "noop", say no update is needed and stop; otherwise plan with openwiki_submit_plan, then loop openwiki_next_page → research the page with the atlas_* graph tools (atlas_search, atlas_read, atlas_impact, atlas_design) and the source → write exactly the assigned page file → openwiki_submit_page, and end with openwiki_finish. Report success only after openwiki_finish returns complete.`;
}

/** Answer a question from the wiki, verified against the code. */
export function wikiAskPrompt(q: string): string {
  return `Answer from the repository wiki: call openwiki_search for the question, then openwiki_read for the relevant sections (refs like openwiki/x.md#section); verify the key points against the source with atlas_read; cite the wiki pages you used. If the wiki has nothing, say so and answer from the code. Do not call atlas_propose and do not change files.\n\nQuestion: ${q}`;
}
