import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const deals = sqliteTable("deals", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  dedupeKey: text("dedupe_key").notNull().unique(),
  platform: text("platform").notNull(),
  title: text("title").notNull(),
  quota: text("quota").notNull(),
  kind: text("kind", { enum: ["permanent", "new_user", "limited"] }).notNull(),
  category: text("category", {
    enum: ["text", "image", "video", "audio", "platform", "other"],
  }).notNull(),
  needsCard: integer("needs_card", { mode: "boolean" }),
  expiresAt: text("expires_at"),
  valueScore: integer("value_score").notNull().default(3),
  detail: text("detail").notNull().default(""),
  sourceUrl: text("source_url"),
  sourceName: text("source_name"),
  origin: text("origin", { enum: ["auto", "manual"] }).notNull().default("auto"),
  claimed: integer("claimed", { mode: "boolean" }).notNull().default(false),
  favorite: integer("favorite", { mode: "boolean" }).notNull().default(false),
  firstSeenAt: integer("first_seen_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  lastSeenAt: integer("last_seen_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});
