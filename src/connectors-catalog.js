// The connectors AIME knows about: an MCP server's address, the one-line reason it
// belongs in a mail assistant, and how a person signs in to it. Each is a card on
// the Connectors screen; nothing is connected until the person signs in.
//
// `signin` is what that app allows today (checked 16 Dec 2026):
//   browser  it lets AIME introduce itself: one button, then the app's own page
//   token    it wants a token the person makes (GitHub takes no introductions)
//   app      it wants the person to make an "app" once, for a client ID
//   closed   it only lets in apps on its own list, and AIME is not on it yet
// `steps` are shown on the settings screen, `help` is where to do them.

export const CONNECTORS = [
  {
    name: "atlassian", title: "Atlassian (Jira, Confluence)", signin: "browser",
    about: "An email that is really a ticket: open it, or answer it from the thread.",
    // The old /v1/sse address was switched off on 30 June 2026.
    url: "https://mcp.atlassian.com/v1/mcp/authv2",
  },
  {
    name: "notion", title: "Notion", signin: "browser",
    about: "Save a letter (or what it asks for) into the page it belongs to.",
    url: "https://mcp.notion.com/mcp",
  },
  {
    name: "linear", title: "Linear", signin: "browser",
    about: "A bug report by mail becomes an issue, with the sender's words intact.",
    url: "https://mcp.linear.app/mcp",
  },
  {
    name: "github", title: "GitHub", signin: "token",
    about: "A review request by mail, answered in the pull request it is about.",
    url: "https://api.githubcopilot.com/mcp/",
    help: "https://github.com/settings/personal-access-tokens/new",
    steps: ["Open GitHub's token page.", "Name it AIME, and pick the repositories it may see.", "Press Generate token, copy it, and paste it here."],
  },
  {
    name: "gdrive", title: "Google Drive", signin: "app",
    about: "File an attachment where it belongs, and find the document a letter is about.",
    url: "https://drivemcp.googleapis.com/mcp/v1",
    help: "https://console.cloud.google.com/auth/clients",
    steps: ["In Google Cloud, turn on the Google Drive API and the Google Drive MCP API.", "Under Clients, create a client of the type Desktop app.", "Paste its client ID and secret here."],
  },
  {
    name: "slack", title: "Slack", signin: "app",
    about: "Turn a letter into a Slack message, or find what a team said about it.",
    url: "https://mcp.slack.com/mcp",
    help: "https://api.slack.com/apps",
    steps: ["Create an app in your workspace, and turn on MCP for it.", "Add the address below under Redirect URLs, and the user scopes you want.", "Paste its client ID and secret here."],
  },
  {
    name: "figma", title: "Figma", signin: "closed",
    about: "Comment on a design from the mail that asked for the change.",
    url: "https://mcp.figma.com/mcp",
    why: "Figma only lets apps on its own list connect, and AIME is not on it yet.",
  },
];

// One entry by name, or null.
export function connector(name) {
  return CONNECTORS.find((c) => c.name === String(name || "")) || null;
}
