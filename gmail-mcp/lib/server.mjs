// The MCP tools, registered on any McpServer the SDK gives us.
//
// getToken(email) resolves an access token for one Gmail account; the caller
// decides where that comes from (the Durable Object in the Worker, a fixture in
// tests). Accounts are named by their email address, which is also the name the
// Inboxes registry uses, so AIME's inbox "tony@gmail.com" is this server's
// tony@gmail.com.
import { z } from "zod";
import { listMessages, readMessage, sendMessage } from "./gmail.mjs";

const text = (v) => ({ content: [{ type: "text", text: typeof v === "string" ? v : JSON.stringify(v) }] });

export function registerGmailTools(server, getToken) {
  const withToken = (email) => async () => {
    const t = await getToken(email);
    return t.ok ? { token: t.access_token } : { error: t.error };
  };

  server.registerTool(
    "listMessages",
    {
      title: "List Gmail messages",
      description: "List recent messages in one Gmail account. account is the email address. query uses Gmail search syntax (e.g. 'from:ada is:unread').",
      inputSchema: z.object({ account: z.string().describe("Gmail address, e.g. you@gmail.com"), query: z.string().optional(), limit: z.number().int().min(1).max(50).optional() }),
    },
    async ({ account, query, limit }) => {
      const t = await withToken(account)();
      if (t.error) return text({ ok: false, error: t.error });
      const r = await listMessages(t.token, { query, limit });
      return text(r.ok ? r.messages : { ok: false, error: r.error });
    }
  );

  server.registerTool(
    "readMessage",
    {
      title: "Read a Gmail message",
      description: "Read one message (headers and plain-text body) from a Gmail account by its id.",
      inputSchema: z.object({ account: z.string(), id: z.string() }),
    },
    async ({ account, id }) => {
      const t = await withToken(account)();
      if (t.error) return text({ ok: false, error: t.error });
      const r = await readMessage(t.token, { id });
      return text(r.ok ? r.message : { ok: false, error: r.error });
    }
  );

  server.registerTool(
    "sendMessage",
    {
      title: "Send a Gmail message",
      description: "Send a plain-text email from one Gmail account. Pass threadId to reply in an existing thread.",
      inputSchema: z.object({ account: z.string(), to: z.string(), subject: z.string(), body: z.string(), threadId: z.string().optional() }),
    },
    async ({ account, to, subject, body, threadId }) => {
      const t = await withToken(account)();
      if (t.error) return text({ ok: false, error: t.error });
      const r = await sendMessage(t.token, { to, subject, body, threadId });
      return text(r.ok ? { ok: true, id: r.id } : { ok: false, error: r.error });
    }
  );

  server.registerTool(
    "listAccounts",
    {
      title: "List connected Gmail accounts",
      description: "The Gmail addresses connected to this server (personal, work, ...).",
      inputSchema: z.object({}),
    },
    async () => text((await getToken(null)).accounts || [])
  );
}
