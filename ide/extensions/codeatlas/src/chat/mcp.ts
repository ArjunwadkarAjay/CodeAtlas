/*
 * Code Atlas as an MCP server for VS Code's own MCP clients (agent mode, other
 * chat participants): the provider gives VS Code `codeatlas mcp` from the
 * engine copy (stdio, plan mode by default, `codeatlas.mcpMode` for auto) in
 * the workspace folder. It runs with the extension host's Node (Electron as
 * Node on desktop). No token is involved: stdio stays on this machine.
 */
import * as path from 'path';
import * as vscode from 'vscode';

/** The provider id (contributes.mcpServerDefinitionProviders). */
export const MCP_PROVIDER = 'codeatlas.mcp';

/** Register the Code Atlas MCP server definition (one per workspace folder that is open). */
export function registerMcp(ctx: vscode.ExtensionContext): void {
  const changed = new vscode.EventEmitter<void>();
  const cli = path.join(ctx.extensionPath, 'core', 'dist', 'node', 'cli', 'codeatlas.js');
  ctx.subscriptions.push(changed,
    vscode.workspace.onDidChangeWorkspaceFolders(() => changed.fire()),
    vscode.workspace.onDidChangeConfiguration((e) => { if (e.affectsConfiguration('codeatlas.mcpMode')) changed.fire(); }),
    vscode.lm.registerMcpServerDefinitionProvider(MCP_PROVIDER, {
      onDidChangeMcpServerDefinitions: changed.event,
      provideMcpServerDefinitions: () => {
        const mode = vscode.workspace.getConfiguration('codeatlas').get<string>('mcpMode') === 'auto' ? 'auto' : 'plan';
        const version = (ctx.extension.packageJSON as { version: string }).version;
        return (vscode.workspace.workspaceFolders || []).filter((f) => f.uri.scheme === 'file').map((f) => {
          const d = new vscode.McpStdioServerDefinition(`Code Atlas (${f.name})`, process.execPath, [cli, 'mcp', '--mode', mode, '--cwd', f.uri.fsPath], { ELECTRON_RUN_AS_NODE: '1' }, version);
          d.cwd = f.uri;
          return d;
        });
      },
    }));
}
