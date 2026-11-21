#!/usr/bin/env node
'use strict';
/*
 * Headless indexer: `node scripts/build-index.js <repo> [out.json] [--incremental] [--mode auto|single|multi]`
 * Produces the same codeatlas.index/v1 JSON the app builds (use "Load index…" to open it).
 */
const fs = require('fs');
const path = require('path');
const { indexFolder } = require('../src/main/indexer/workspace.js');

async function main() {
  const args = process.argv.slice(2);
  const incremental = args.includes('--incremental');
  const mi = args.indexOf('--mode');
  const workspaceMode = mi >= 0 ? args[mi + 1] : 'auto';
  const pos = args.filter((a, i) => !a.startsWith('--') && !(mi >= 0 && i === mi + 1));
  if (!pos[0]) {
    console.error('usage: node scripts/build-index.js <repo> [out.json] [--incremental]');
    process.exit(2);
  }
  const repo = path.resolve(pos[0]);
  const out = pos[1] ? path.resolve(pos[1]) : path.join(repo, '.codeatlas', 'index.json');
  const index = await indexFolder(repo, { incremental, workspaceMode, binary: process.env.AST_INDEX_BIN, onProgress: (m) => console.error('·', m) });
  // Make the output portable: drop the absolute root unless asked to keep it.
  if (process.env.CODEATLAS_KEEP_ROOT !== '1') index.meta.root = path.relative(path.dirname(out), index.meta.root) || '.';
  index.meta.generatedAt = process.env.CODEATLAS_FIXED_TIME || index.meta.generatedAt;
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify(index, null, 1));
  console.error(`wrote ${out}`);
}

main().catch((e) => { console.error(e.message || e); process.exit(1); });
