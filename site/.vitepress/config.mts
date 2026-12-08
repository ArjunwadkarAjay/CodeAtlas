// Code Atlas documentation site (VitePress). Deployed to GitHub Pages at /CodeAtlas/.
import { defineConfig } from 'vitepress';

export default defineConfig({
  title: 'Code Atlas',
  description: 'A visual-first coding IDE: your codebase as a drill-down graph, with findings, structural search, reviewable changes, an AI assistant and a docs wiki.',
  base: process.env.SITE_BASE || '/CodeAtlas/',
  cleanUrls: true,
  srcExclude: ['**/README.md'],
  lastUpdated: true,
  head: [['link', { rel: 'icon', type: 'image/svg+xml', href: `${process.env.SITE_BASE || '/CodeAtlas/'}logo.svg` }]],
  // Pages included from the repository's docs link to source files and code-docs that are not site pages.
  ignoreDeadLinks: [/^\.\.?\//, /^\/?(src|tests|rules|schema|skills|examples|docs)\//, /\.(ts|ya?ml|json|mjs)$/],
  themeConfig: {
    logo: '/logo.svg',
    nav: [
      { text: 'Guide', link: '/guide/getting-started' },
      { text: 'Reference', link: '/reference/rules' },
      { text: 'Changelog', link: '/changelog' },
      { text: 'Download', link: 'https://github.com/ArjunwadkarAjay/CodeAtlas/releases' },
    ],
    sidebar: [
      { text: 'Guide', items: [
        { text: 'Getting started', link: '/guide/getting-started' },
        { text: 'Set up a repository', link: '/guide/setup' },
        { text: 'The code graph', link: '/guide/graph' },
        { text: 'Views and lenses', link: '/guide/views' },
        { text: 'Flow (AI SDLC)', link: '/guide/flow' },
        { text: 'Findings and rules', link: '/guide/findings-and-rules' },
        { text: 'Discover rules and limits', link: '/guide/discover' },
        { text: 'Tests', link: '/guide/tests' },
        { text: 'Code design', link: '/guide/design' },
        { text: 'AI assistant', link: '/guide/ai-assistant' },
        { text: 'Docs and the docs wiki', link: '/guide/docs-and-wiki' },
        { text: 'Behaviour docs', link: '/guide/behaviour-docs' },
        { text: 'Editor and source control', link: '/guide/editor-and-git' },
        { text: 'Appearance and languages', link: '/guide/appearance' },
        { text: 'Code Atlas IDE (Code OSS)', link: '/guide/ide' },
      ] },
      { text: 'Reference', items: [
        { text: 'Bundled rules', link: '/reference/rules' },
        { text: 'design.yml', link: '/reference/design-yml' },
        { text: 'Keyboard shortcuts', link: '/reference/shortcuts' },
        { text: 'CLI and MCP', link: '/reference/cli' },
        { text: 'Proposal format', link: '/reference/proposal-format' },
      ] },
      { text: 'Project', items: [
        { text: 'Contributing', link: '/contributing' },
        { text: 'Security', link: '/security' },
        { text: 'Changelog', link: '/changelog' },
      ] },
    ],
    search: { provider: 'local' },
    socialLinks: [{ icon: 'github', link: 'https://github.com/ArjunwadkarAjay/CodeAtlas' }],
    editLink: { pattern: 'https://github.com/ArjunwadkarAjay/CodeAtlas/edit/dev/site/:path', text: 'Edit this page' },
    footer: { message: 'Released under the Apache License 2.0.', copyright: 'Copyright © 2026 ArjunwadkarAjay' },
  },
});
