import { integer, pgTable, text, timestamp } from "drizzle-orm/pg-core";
import { usersTable } from "./users";

// Files live in the database because the server's own disk is wiped on every deploy.
export const uploadsTable = pgTable("uploads", {
  id: text("id").primaryKey(),
  folder: text("folder").notNull(),
  fileName: text("file_name").notNull(),
  contentType: text("content_type").notNull(),
  data: text("data").notNull(), // base64
  uploadedBy: integer("uploaded_by").references(() => usersTable.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});
