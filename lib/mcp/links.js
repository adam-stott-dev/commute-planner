// One-click setup for the MCP server in AI clients (the buttons on /docs/mcp). Without a key the client signs the
// person in itself (OAuth); with one, the key goes in the config. Cursor and VS Code have install links; other
// clients get something to copy.
// No Next.js imports, so it's testable.

export const SERVER_NAME = "commuter";
export const mcpUrl = (origin) => `${origin}/api/mcp`;

export function mcpSetup(origin, key) {
  const url = mcpUrl(origin);
  const headers = key ? { headers: { Authorization: `Bearer ${key}` } } : {};
  return {
    url,
    // https://cursor.com/docs/mcp/install-links: config is the server entry, base64-encoded JSON.
    cursor: `cursor://anysphere.cursor-deeplink/mcp/install?name=${SERVER_NAME}&config=${encodeURIComponent(btoa(JSON.stringify({ url, ...headers })))}`,
    // VS Code's URL handler: the same object as `code --add-mcp`, URL-encoded JSON.
    vscode: `vscode:mcp/install?${encodeURIComponent(JSON.stringify({ name: SERVER_NAME, type: "http", url, ...headers }))}`,
    claudeCode: `claude mcp add --transport http ${SERVER_NAME} ${url}${key ? ` --header "Authorization: Bearer ${key}"` : ""}`,
    json: JSON.stringify({ mcpServers: { [SERVER_NAME]: { type: "http", url, ...headers } } }, null, 2),
  };
}
