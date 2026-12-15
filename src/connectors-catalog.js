// The connectors AIME knows about: an MCP server's address, and the one-line
// reason it belongs in a mail assistant. Adding one here makes it appear in
// Mission Control's Connectors view with a single "Add" button; nothing is
// connected until the owner adds it (and, for a server that needs a token, sets
// MCP_AUTH_<NAME> as a Worker secret).
//
// Each entry: { name, title, about, url, auth } where `name` is the MCP server
// name (it must match the registry's naming: letters, digits, dash), `url` the
// server's streamable-HTTP endpoint, and `auth` true when it needs a token.

export const CONNECTORS = [
  {
    name: "slack",
    title: "Slack",
    about: "Turn a letter into a Slack message, or find what a team said about it.",
    url: "https://mcp.slack.com/mcp",
    auth: true,
  },
  {
    name: "atlassian",
    title: "Atlassian (Jira, Confluence)",
    about: "An email that is really a ticket: open it, or answer it from the thread.",
    url: "https://mcp.atlassian.com/v1/sse",
    auth: true,
  },
  {
    name: "figma",
    title: "Figma",
    about: "Comment on a design from the mail that asked for the change.",
    url: "https://mcp.figma.com/mcp",
    auth: true,
  },
  {
    name: "gdrive",
    title: "Google Drive",
    about: "File an attachment where it belongs, and find the document a letter is about.",
    url: "https://drivemcp.googleapis.com/mcp/v1",
    auth: true,
  },
  {
    name: "linear",
    title: "Linear",
    about: "A bug report by mail becomes an issue, with the sender's words intact.",
    url: "https://mcp.linear.app/mcp",
    auth: true,
  },
  {
    name: "notion",
    title: "Notion",
    about: "Save a letter (or what it asks for) into the page it belongs to.",
    url: "https://mcp.notion.com/mcp",
    auth: true,
  },
  {
    name: "github",
    title: "GitHub",
    about: "A review request by mail, answered in the pull request it is about.",
    url: "https://api.githubcopilot.com/mcp/",
    auth: true,
  },
];

// One entry by name, or null.
export function connector(name) {
  return CONNECTORS.find((c) => c.name === String(name || "")) || null;
}
