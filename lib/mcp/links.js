// One-click setup for the MCP server in AI clients, given a freshly created API key (shown on /docs/api-keys).
// Cursor and VS Code have install links that carry the URL and the key header; other clients get something to copy.
// No Next.js imports, so it's testable.

export const SERVER_NAME = "commuter";
export const mcpUrl = (origin) => `${origin}/api/mcp`;

export function mcpSetup(origin, key) {
  const url = mcpUrl(origin);
  const headers = { Authorization: `Bearer ${key}` };
  return {
    // https://cursor.com/docs/mcp/install-links: config is the server entry, base64-encoded JSON.
    cursor: `cursor://anysphere.cursor-deeplink/mcp/install?name=${SERVER_NAME}&config=${encodeURIComponent(btoa(JSON.stringify({ url, headers })))}`,
    // VS Code's URL handler: the same object as `code --add-mcp`, URL-encoded JSON.
    vscode: `vscode:mcp/install?${encodeURIComponent(JSON.stringify({ name: SERVER_NAME, type: "http", url, headers }))}`,
    claudeCode: `claude mcp add --transport http ${SERVER_NAME} ${url} --header "Authorization: Bearer ${key}"`,
    // For clients that only take a URL (Claude and ChatGPT connectors): the key goes in the query string.
    urlWithKey: `${url}?api_key=${encodeURIComponent(key)}`,
    json: JSON.stringify({ mcpServers: { [SERVER_NAME]: { type: "http", url, headers } } }, null, 2),
  };
}
