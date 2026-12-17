// The wrangler settings a customer's copy of AIME starts with. Same Worker as
// ours, none of our names, addresses or database.
export const OURS = ["tony", "cunningham", "luminous", "pickle"];

export function customerConfig() {
  return {
    $schema: "./node_modules/wrangler/config-schema.json",
    name: "aime",
    main: "src/index.js",
    compatibility_date: "2026-10-09",
    compatibility_flags: ["nodejs_compat"],
    // Only the name of a file on the customer's own machine (wrangler dev --local).
    // Never change it: an update would then open an empty database beside their mail.
    d1_databases: [{ binding: "DB", database_name: "aime", database_id: "6d6b307e-947a-40b3-9101-860a28cc8776" }],
    durable_objects: { bindings: [{ name: "EmailAgent", class_name: "EmailAgent" }] },
    migrations: [{ tag: "v1", new_sqlite_classes: ["EmailAgent"] }],
    vars: { AIME_FROM_NAME: "AIME", AIME_AGENTS: "claude,chatgpt,gemini" },
    observability: { enabled: false },
    triggers: { crons: ["0 */6 * * *"] },
  };
}
