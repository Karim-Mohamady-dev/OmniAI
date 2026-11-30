import { relations } from 'drizzle-orm';
import {
  bigint,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  displayName: text('display_name').notNull().default('User'),
  passwordHash: text('password_hash'),
  role: text('role').notNull().default('user'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const userSessions = pgTable('user_sessions', {
  id: text('id').primaryKey(),
  userUid: text('user_uid')
    .references(() => users.uid, { onDelete: 'cascade' })
    .notNull(),
  tokenHash: text('token_hash').notNull().unique(),
  expiresAt: bigint('expires_at', { mode: 'number' }).notNull(),
  revokedAt: bigint('revoked_at', { mode: 'number' }),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const encryptedCredentials = pgTable('encrypted_credentials', {
  id: text('id').primaryKey(),
  userUid: text('user_uid')
    .references(() => users.uid, { onDelete: 'cascade' })
    .notNull(),
  providerName: text('provider_name').notNull(),
  encryptedPayload: text('encrypted_payload').notNull(),
  maskedKey: text('masked_key').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const userWorkspaces = pgTable('user_workspaces', {
  userUid: text('user_uid')
    .primaryKey()
    .references(() => users.uid, { onDelete: 'cascade' }),
  modelsJson: jsonb('models_json')
    .$type<Array<Record<string, unknown>>>()
    .notNull()
    .default([]),
  conversationsJson: jsonb('conversations_json')
    .$type<Array<Record<string, unknown>>>()
    .notNull()
    .default([]),
  foldersJson: jsonb('folders_json')
    .$type<Array<Record<string, unknown>>>()
    .notNull()
    .default([]),
  projectsJson: jsonb('projects_json')
    .$type<Array<Record<string, unknown>>>()
    .notNull()
    .default([]),
  snapshotsJson: jsonb('snapshots_json')
    .$type<Array<Record<string, unknown>>>()
    .notNull()
    .default([]),
  usageRecordsJson: jsonb('usage_records_json')
    .$type<Array<Record<string, unknown>>>()
    .notNull()
    .default([]),
  settingsJson: jsonb('settings_json').$type<Record<string, unknown> | null>(),
  githubEncryptedToken: text('github_encrypted_token'),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const workspaceBackups = pgTable('workspace_backups', {
  id: text('id').primaryKey(),
  userUid: text('user_uid')
    .references(() => users.uid, { onDelete: 'cascade' })
    .notNull(),
  schemaVersion: integer('schema_version').notNull(),
  checksum: text('checksum').notNull(),
  payloadJson: jsonb('payload_json').$type<Record<string, unknown>>().notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const auditLogs = pgTable('audit_logs', {
  id: text('id').primaryKey(),
  userUid: text('user_uid').references(() => users.uid, { onDelete: 'set null' }),
  action: text('action').notNull(),
  target: text('target').notNull(),
  outcome: text('outcome').notNull(),
  metadataJson: jsonb('metadata_json').$type<Record<string, unknown> | null>(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const usersRelations = relations(users, ({ one, many }) => ({
  workspace: one(userWorkspaces, {
    fields: [users.uid],
    references: [userWorkspaces.userUid],
  }),
  sessions: many(userSessions),
  credentials: many(encryptedCredentials),
  backups: many(workspaceBackups),
  auditLogs: many(auditLogs),
}));

export const userWorkspacesRelations = relations(userWorkspaces, ({ one }) => ({
  user: one(users, {
    fields: [userWorkspaces.userUid],
    references: [users.uid],
  }),
}));

export const encryptedCredentialsRelations = relations(encryptedCredentials, ({ one }) => ({
  user: one(users, {
    fields: [encryptedCredentials.userUid],
    references: [users.uid],
  }),
}));

export const workspaceBackupsRelations = relations(workspaceBackups, ({ one }) => ({
  user: one(users, {
    fields: [workspaceBackups.userUid],
    references: [users.uid],
  }),
}));

export const userSessionsRelations = relations(userSessions, ({ one }) => ({
  user: one(users, {
    fields: [userSessions.userUid],
    references: [users.uid],
  }),
}));
