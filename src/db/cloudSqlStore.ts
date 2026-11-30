import crypto from 'crypto';
import { and, desc, eq, isNull } from 'drizzle-orm';
import { decryptString, encryptString } from '../../server/crypto.ts';
import {
  hashPasswordScrypt,
  verifyPasswordScrypt,
} from '../../server/db/multiUserStore.ts';
import type {
  DatabaseHealthStatus,
  PublicUserRecord,
  UserWorkspaceData,
  UserWorkspaceStore,
  WorkspaceBackupSummary,
  WorkspaceSavePayload,
} from '../../server/db/storeTypes.ts';
import { db } from './index.ts';
import {
  auditLogs,
  encryptedCredentials,
  userSessions,
  users,
  userWorkspaces,
  workspaceBackups,
} from './schema.ts';

function maskKeyPreview(secret: string): string {
  const trimmed = secret.trim();
  if (!trimmed) return 'Not set';
  if (trimmed.length <= 8) return '••••••••';
  return `${trimmed.slice(0, 4)}••••••••${trimmed.slice(-4)}`;
}

export function isCloudSqlConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(
    env.SQL_HOST?.trim() &&
      env.SQL_USER?.trim() &&
      env.SQL_PASSWORD?.trim() &&
      env.SQL_DB_NAME?.trim()
  );
}

export class DrizzleCloudSqlStore implements UserWorkspaceStore {
  readonly backendType = 'postgres' as const;

  async healthCheck(): Promise<DatabaseHealthStatus> {
    const configured = isCloudSqlConfigured();
    return {
      ok: configured,
      productionReady: configured,
      backend: configured ? 'postgres' : 'unavailable',
      latencyMs: 0,
      detail: configured
        ? 'Cloud SQL PostgreSQL pool configured via Drizzle ORM.'
        : 'Cloud SQL connection variables are missing.',
    };
  }

  async registerUser(params: {
    email: string;
    password: string;
    displayName: string;
  }): Promise<PublicUserRecord> {
    const normalizedEmail = params.email.trim().toLowerCase();
    if (!normalizedEmail || !normalizedEmail.includes('@')) {
      throw new Error('A valid email address is required.');
    }
    if (!params.password || params.password.length < 8) {
      throw new Error('Password must be at least 8 characters long.');
    }

    try {
      const existing = await db
        .select()
        .from(users)
        .where(eq(users.email, normalizedEmail))
        .limit(1);
      if (existing.length > 0) {
        throw new Error('An account with this email already exists.');
      }

      const uid = `usr_${crypto.randomBytes(8).toString('hex')}`;
      const displayName = params.displayName.trim() || normalizedEmail.split('@')[0];
      const passwordHash = hashPasswordScrypt(params.password);

      const inserted = await db
        .insert(users)
        .values({
          uid,
          email: normalizedEmail,
          displayName,
          passwordHash,
          role: 'user',
        })
        .returning();

      await db
        .insert(userWorkspaces)
        .values({ userUid: uid })
        .onConflictDoNothing({ target: userWorkspaces.userUid });

      const row = inserted[0];
      return {
        id: row.uid,
        email: row.email,
        displayName: row.displayName,
        role: row.role === 'admin' ? 'admin' : 'user',
        createdAt: row.createdAt.getTime(),
      };
    } catch (error) {
      if (error instanceof Error && error.message.includes('already exists')) {
        throw error;
      }
      console.error('Cloud SQL registerUser failed:', error);
      throw new Error('Registration failed. Please try again.', { cause: error });
    }
  }

  async authenticateUser(email: string, password: string): Promise<PublicUserRecord | null> {
    const normalizedEmail = email.trim().toLowerCase();
    try {
      const rows = await db
        .select()
        .from(users)
        .where(eq(users.email, normalizedEmail))
        .limit(1);
      const user = rows[0];
      if (!user || !user.passwordHash) return null;
      if (!verifyPasswordScrypt(password, user.passwordHash)) return null;
      return {
        id: user.uid,
        email: user.email,
        displayName: user.displayName,
        role: user.role === 'admin' ? 'admin' : 'user',
        createdAt: user.createdAt.getTime(),
      };
    } catch (error) {
      console.error('Cloud SQL authenticateUser failed:', error);
      throw new Error('Authentication lookup failed.', { cause: error });
    }
  }

  async getUserById(userId: string): Promise<PublicUserRecord | null> {
    try {
      const rows = await db.select().from(users).where(eq(users.uid, userId)).limit(1);
      const user = rows[0];
      if (!user) return null;
      return {
        id: user.uid,
        email: user.email,
        displayName: user.displayName,
        role: user.role === 'admin' ? 'admin' : 'user',
        createdAt: user.createdAt.getTime(),
      };
    } catch (error) {
      console.error('Cloud SQL getUserById failed:', error);
      throw new Error('User lookup failed.', { cause: error });
    }
  }

  async createSession(
    userId: string,
    ttlMs: number = 7 * 24 * 60 * 60 * 1000
  ): Promise<{ sessionId: string; expiresAt: number }> {
    const sessionId = `ses_${crypto.randomBytes(16).toString('hex')}`;
    const tokenHash = crypto.createHash('sha256').update(sessionId).digest('hex');
    const expiresAt = Date.now() + ttlMs;
    try {
      await db.insert(userSessions).values({
        id: sessionId,
        userUid: userId,
        tokenHash,
        expiresAt,
        revokedAt: null,
      });
      return { sessionId, expiresAt };
    } catch (error) {
      console.error('Cloud SQL createSession failed:', error);
      throw new Error('Failed to create user session.', { cause: error });
    }
  }

  async validateSession(sessionId: string, userId: string): Promise<PublicUserRecord | null> {
    try {
      const rows = await db
        .select({
          uid: users.uid,
          email: users.email,
          displayName: users.displayName,
          role: users.role,
          createdAt: users.createdAt,
          expiresAt: userSessions.expiresAt,
        })
        .from(userSessions)
        .innerJoin(users, eq(userSessions.userUid, users.uid))
        .where(
          and(
            eq(userSessions.id, sessionId),
            eq(userSessions.userUid, userId),
            isNull(userSessions.revokedAt)
          )
        )
        .limit(1);

      const hit = rows[0];
      if (!hit || hit.expiresAt <= Date.now()) return null;
      return {
        id: hit.uid,
        email: hit.email,
        displayName: hit.displayName,
        role: hit.role === 'admin' ? 'admin' : 'user',
        createdAt: hit.createdAt.getTime(),
      };
    } catch (error) {
      console.error('Cloud SQL validateSession failed:', error);
      return null;
    }
  }

  async revokeSession(sessionId: string): Promise<void> {
    try {
      await db
        .update(userSessions)
        .set({ revokedAt: Date.now() })
        .where(eq(userSessions.id, sessionId));
    } catch (error) {
      console.error('Cloud SQL revokeSession failed:', error);
    }
  }

  async getUserWorkspace(userId: string): Promise<UserWorkspaceData> {
    try {
      const rows = await db
        .select()
        .from(userWorkspaces)
        .where(eq(userWorkspaces.userUid, userId))
        .limit(1);

      const ws = rows[0];
      if (!ws) {
        return {
          models: [],
          conversations: [],
          folders: [],
          projects: [],
          snapshots: [],
          usageRecords: [],
          settings: null,
          vaultSecrets: {},
        };
      }

      return {
        models: (ws.modelsJson || []).map((m) => ({ ...m, ownerUserId: userId })),
        conversations: ws.conversationsJson || [],
        folders: ws.foldersJson || [],
        projects: ws.projectsJson || [],
        snapshots: ws.snapshotsJson || [],
        usageRecords: ws.usageRecordsJson || [],
        settings: ws.settingsJson ?? null,
        vaultSecrets: {},
      };
    } catch (error) {
      console.error('Cloud SQL getUserWorkspace failed:', error);
      throw new Error('Failed to load user workspace.', { cause: error });
    }
  }

  async saveUserWorkspace(userId: string, payload: WorkspaceSavePayload): Promise<void> {
    try {
      const existingRows = await db
        .select()
        .from(userWorkspaces)
        .where(eq(userWorkspaces.userUid, userId))
        .limit(1);
      const current = existingRows[0];

      const sanitizedModels = Array.isArray(payload.models)
        ? payload.models.map((m) => {
            const copy = { ...m };
            delete copy.apiKey;
            copy.ownerUserId = userId;
            return copy;
          })
        : (current?.modelsJson ?? []);

      const nextValues = {
        userUid: userId,
        modelsJson: sanitizedModels,
        conversationsJson: Array.isArray(payload.conversations)
          ? payload.conversations
          : (current?.conversationsJson ?? []),
        foldersJson: Array.isArray(payload.folders)
          ? payload.folders
          : (current?.foldersJson ?? []),
        projectsJson: Array.isArray(payload.projects)
          ? payload.projects
          : (current?.projectsJson ?? []),
        snapshotsJson: Array.isArray(payload.snapshots)
          ? payload.snapshots
          : (current?.snapshotsJson ?? []),
        usageRecordsJson: Array.isArray(payload.usageRecords)
          ? payload.usageRecords
          : (current?.usageRecordsJson ?? []),
        settingsJson:
          payload.settings !== undefined ? payload.settings : (current?.settingsJson ?? null),
        updatedAt: new Date(),
      };

      await db
        .insert(userWorkspaces)
        .values(nextValues)
        .onConflictDoUpdate({
          target: userWorkspaces.userUid,
          set: {
            modelsJson: nextValues.modelsJson,
            conversationsJson: nextValues.conversationsJson,
            foldersJson: nextValues.foldersJson,
            projectsJson: nextValues.projectsJson,
            snapshotsJson: nextValues.snapshotsJson,
            usageRecordsJson: nextValues.usageRecordsJson,
            settingsJson: nextValues.settingsJson,
            updatedAt: nextValues.updatedAt,
          },
        });
    } catch (error) {
      console.error('Cloud SQL saveUserWorkspace failed:', error);
      throw new Error('Failed to save workspace.', { cause: error });
    }
  }

  async setUserSecret(
    userId: string,
    refId: string,
    plaintextSecret: string,
    providerName: string = 'Custom Provider'
  ): Promise<void> {
    try {
      const encryptedPayload = encryptString(plaintextSecret);
      const maskedKey = maskKeyPreview(plaintextSecret);
      await db
        .insert(encryptedCredentials)
        .values({
          id: refId,
          userUid: userId,
          providerName,
          encryptedPayload,
          maskedKey,
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: encryptedCredentials.id,
          set: {
            providerName,
            encryptedPayload,
            maskedKey,
            updatedAt: new Date(),
          },
        });
    } catch (error) {
      console.error('Cloud SQL setUserSecret failed:', error);
      throw new Error('Failed to store encrypted credential.', { cause: error });
    }
  }

  async getUserSecret(userId: string, refId: string): Promise<string | undefined> {
    try {
      const rows = await db
        .select()
        .from(encryptedCredentials)
        .where(
          and(
            eq(encryptedCredentials.id, refId),
            eq(encryptedCredentials.userUid, userId)
          )
        )
        .limit(1);
      const enc = rows[0]?.encryptedPayload;
      if (!enc) return undefined;
      return decryptString(enc) || undefined;
    } catch (error) {
      console.error('Cloud SQL getUserSecret failed:', error);
      return undefined;
    }
  }

  async listUserSecretRefs(
    userId: string
  ): Promise<Array<{ refId: string; maskedKey: string }>> {
    try {
      const rows = await db
        .select({
          id: encryptedCredentials.id,
          maskedKey: encryptedCredentials.maskedKey,
        })
        .from(encryptedCredentials)
        .where(eq(encryptedCredentials.userUid, userId));
      return rows.map((r) => ({ refId: r.id, maskedKey: r.maskedKey }));
    } catch (error) {
      console.error('Cloud SQL listUserSecretRefs failed:', error);
      return [];
    }
  }

  async deleteUserSecret(userId: string, refId: string): Promise<void> {
    try {
      await db
        .delete(encryptedCredentials)
        .where(
          and(
            eq(encryptedCredentials.id, refId),
            eq(encryptedCredentials.userUid, userId)
          )
        );
    } catch (error) {
      console.error('Cloud SQL deleteUserSecret failed:', error);
    }
  }

  async setUserGitHubToken(userId: string, accessToken: string | null): Promise<void> {
    try {
      const encrypted = accessToken ? encryptString(accessToken) : null;
      await db
        .insert(userWorkspaces)
        .values({
          userUid: userId,
          githubEncryptedToken: encrypted,
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: userWorkspaces.userUid,
          set: {
            githubEncryptedToken: encrypted,
            updatedAt: new Date(),
          },
        });
    } catch (error) {
      console.error('Cloud SQL setUserGitHubToken failed:', error);
      throw new Error('Failed to store GitHub authorization.', { cause: error });
    }
  }

  async getUserGitHubToken(userId: string): Promise<string | null> {
    try {
      const rows = await db
        .select({ token: userWorkspaces.githubEncryptedToken })
        .from(userWorkspaces)
        .where(eq(userWorkspaces.userUid, userId))
        .limit(1);
      const enc = rows[0]?.token;
      if (!enc) return null;
      return decryptString(enc);
    } catch (error) {
      console.error('Cloud SQL getUserGitHubToken failed:', error);
      return null;
    }
  }

  async saveUserBackup(
    userId: string,
    backup: { schemaVersion: number; checksum: string; payload: Record<string, unknown> }
  ): Promise<WorkspaceBackupSummary> {
    const id = `bak_${crypto.randomBytes(8).toString('hex')}`;
    try {
      const inserted = await db
        .insert(workspaceBackups)
        .values({
          id,
          userUid: userId,
          schemaVersion: backup.schemaVersion,
          checksum: backup.checksum,
          payloadJson: backup.payload,
        })
        .returning();
      const row = inserted[0];
      return {
        id: row.id,
        userId: row.userUid,
        schemaVersion: row.schemaVersion,
        checksum: row.checksum,
        createdAt: row.createdAt.getTime(),
      };
    } catch (error) {
      console.error('Cloud SQL saveUserBackup failed:', error);
      throw new Error('Failed to create workspace backup.', { cause: error });
    }
  }

  async listUserBackups(userId: string): Promise<WorkspaceBackupSummary[]> {
    try {
      const rows = await db
        .select({
          id: workspaceBackups.id,
          userUid: workspaceBackups.userUid,
          schemaVersion: workspaceBackups.schemaVersion,
          checksum: workspaceBackups.checksum,
          createdAt: workspaceBackups.createdAt,
        })
        .from(workspaceBackups)
        .where(eq(workspaceBackups.userUid, userId))
        .orderBy(desc(workspaceBackups.createdAt))
        .limit(25);
      return rows.map((r) => ({
        id: r.id,
        userId: r.userUid,
        schemaVersion: r.schemaVersion,
        checksum: r.checksum,
        createdAt: r.createdAt.getTime(),
      }));
    } catch (error) {
      console.error('Cloud SQL listUserBackups failed:', error);
      return [];
    }
  }

  async getUserBackupById(
    userId: string,
    backupId: string
  ): Promise<(WorkspaceBackupSummary & { payload: Record<string, unknown> }) | null> {
    try {
      const rows = await db
        .select()
        .from(workspaceBackups)
        .where(
          and(eq(workspaceBackups.id, backupId), eq(workspaceBackups.userUid, userId))
        )
        .limit(1);
      const r = rows[0];
      if (!r) return null;
      return {
        id: r.id,
        userId: r.userUid,
        schemaVersion: r.schemaVersion,
        checksum: r.checksum,
        createdAt: r.createdAt.getTime(),
        payload: r.payloadJson,
      };
    } catch (error) {
      console.error('Cloud SQL getUserBackupById failed:', error);
      return null;
    }
  }

  async appendAuditLog(entry: {
    userId?: string | null;
    action: string;
    target: string;
    outcome: 'success' | 'denied' | 'error';
    metadata?: Record<string, unknown>;
  }): Promise<void> {
    try {
      await db.insert(auditLogs).values({
        id: `aud_${crypto.randomBytes(6).toString('hex')}`,
        userUid: entry.userId ?? null,
        action: entry.action,
        target: entry.target,
        outcome: entry.outcome,
        metadataJson: entry.metadata ?? null,
      });
    } catch (error) {
      console.error('Cloud SQL appendAuditLog failed:', error);
    }
  }
}
