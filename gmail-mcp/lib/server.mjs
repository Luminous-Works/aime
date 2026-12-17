// The MCP tools, registered on any McpServer the SDK gives us.
//
// getToken(email) resolves an access token for one Gmail account; the caller
// decides where that comes from (the Durable Object in the Worker, a fixture in
// tests). Accounts are named by their email address, which is also the name the
// Inboxes registry uses, so AIME's inbox "tony@gmail.com" is this server's
// tony@gmail.com.
import { z } from "zod";
import { listMessages, readMessage, sendMessage, scanSenders, trashMessages, restoreMessages } from "./gmail.mjs";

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

  // Clearing out. AIME offers these three to nobody but the mailbox's owner.
  const clearing = [
    ["scanSenders", "Who fills the inbox", "With cursor (or nothing): the ids of the messages in the inbox, 500 at a time. With ids (up to 25 of them): who sent those, everything else in the inbox from the same senders, and each one's way to unsubscribe.", { cursor: z.string().optional(), ids: z.array(z.string()).max(25).optional() }, scanSenders, { readOnlyHint: true }],
    ["trashMessages", "Move to Trash", "Move up to 1000 messages to Gmail's Trash, where they stay 30 days.", { ids: z.array(z.string()).max(1000) }, trashMessages, { destructiveHint: true }],
    ["restoreMessages", "Put back from Trash", "Undo trashMessages: pass back the undo it returned.", { undo: z.object({ ids: z.array(z.string()).max(1000) }) }, restoreMessages, {}],
  ];
  for (const [name, title, description, shape, run, annotations] of clearing) {
    server.registerTool(name, { title, description, annotations, inputSchema: z.object({ account: z.string(), ...shape }) }, async ({ account, ...args }) => {
      const t = await withToken(account)();
      return text(t.error ? { ok: false, error: t.error } : await run(t.token, args));
    });
  }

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
