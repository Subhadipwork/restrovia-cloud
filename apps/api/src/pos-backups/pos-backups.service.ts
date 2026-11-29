import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  PayloadTooLargeException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { and, desc, eq, inArray, lt, or, sql } from 'drizzle-orm';
import { CLOUD_BACKUP, type PosBackupKind, type PosBackupPayloadVersion } from '@restrovia/shared';
import { DB, type Database } from '../db/database.module.js';
import { posBackupFiles, posDevices } from '../db/schema/index.js';
import { LicensingService } from '../pos/licensing.service.js';
import type { PosDevice } from '../pos/pos-auth.guard.js';
import { BackupStorageService } from './backup-storage.service.js';

type BackupFile = typeof posBackupFiles.$inferSelect;

export type StartUpload = {
  run_id: string;
  kind: PosBackupKind;
  payload_version: PosBackupPayloadVersion;
  installation_id: string;
  file_name: string;
  byte_count: number;
  sha256: string;
  schema_version: number;
  app_version: string;
  backup_created_at: string;
};

const HOUR_MS = 3_600_000;
const totalParts = (byteCount: number) => Math.ceil(byteCount / CLOUD_BACKUP.partBytes);

function uploadView(row: BackupFile) {
  return {
    id: row.id,
    status: row.status,
    part_size: CLOUD_BACKUP.partBytes,
    parts_received: row.partsReceived,
    total_parts: totalParts(row.byteCount),
  };
}

function fileView(row: BackupFile, device: { id: string; deviceName: string | null }) {
  return {
    id: row.id,
    file_name: row.fileName,
    kind: row.kind,
    payload_version: row.payloadVersion,
    byte_count: row.byteCount,
    sha256: row.sha256,
    schema_version: row.schemaVersion,
    app_version: row.appVersion,
    backup_created_at: row.backupCreatedAt.toISOString(),
    completed_at: row.completedAt?.toISOString() ?? null,
    device_id: row.deviceId,
    device_name: device.deviceName,
  };
}

function encodeCursor(row: Pick<BackupFile, 'backupCreatedAt' | 'id'>): string {
  return Buffer.from(JSON.stringify([row.backupCreatedAt.toISOString(), row.id])).toString(
    'base64url',
  );
}

function decodeCursor(cursor: string): { createdAt: Date; id: string } {
  try {
    const [createdAt, id] = JSON.parse(Buffer.from(cursor, 'base64url').toString()) as unknown[];
    const date = new Date(String(createdAt));
    if (Number.isNaN(date.getTime()) || typeof id !== 'string' || !/^[0-9a-f-]{36}$/.test(id)) {
      throw new Error('bad cursor');
    }
    return { createdAt: date, id };
  } catch {
    throw new BadRequestException({ error: 'invalid_cursor' });
  }
}

/**
 * Restrovia Cloud backup: a POS uploads the same database snapshot it sends to Google Drive, in
 * signed parts, and any computer of the store can list and download the finished files.
 */
@Injectable()
export class PosBackupsService {
  private readonly log = new Logger(PosBackupsService.name);

  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly storage: BackupStorageService,
    private readonly licensing: LicensingService,
  ) {}

  /** Starts an upload, or returns the one already started for this run (a retried start). */
  async start(device: PosDevice, input: StartUpload) {
    const state = await this.licensing.stateFor(device.storeId);
    if (!state.features.includes('cloud_backup')) {
      throw new ForbiddenException({ error: 'addon_required', addon: 'cloud_backup' });
    }
    if (input.byte_count > CLOUD_BACKUP.maxFileBytes) {
      throw new PayloadTooLargeException({
        error: 'backup_too_large',
        max_bytes: CLOUD_BACKUP.maxFileBytes,
      });
    }

    const existing = await this.findRun(device.id, input.run_id);
    if (existing) return this.resume(existing, input);

    const [{ used }] = await this.db
      .select({ used: sql<string>`coalesce(sum(${posBackupFiles.byteCount}), 0)` })
      .from(posBackupFiles)
      .where(
        and(
          eq(posBackupFiles.storeId, device.storeId),
          inArray(posBackupFiles.status, ['uploading', 'ready']),
        ),
      );
    if (Number(used) + input.byte_count > CLOUD_BACKUP.maxStoreBytes) {
      throw new ConflictException({
        error: 'store_quota_exceeded',
        max_bytes: CLOUD_BACKUP.maxStoreBytes,
      });
    }

    const id = randomUUID();
    const storagePath = this.storage.relativePath(device.storeId, device.id, id);
    const [created] = await this.db
      .insert(posBackupFiles)
      .values({
        id,
        storeId: device.storeId,
        deviceId: device.id,
        installationId: input.installation_id,
        runId: input.run_id,
        kind: input.kind,
        payloadVersion: input.payload_version,
        fileName: input.file_name,
        byteCount: input.byte_count,
        sha256: input.sha256,
        schemaVersion: input.schema_version,
        appVersion: input.app_version,
        backupCreatedAt: new Date(input.backup_created_at),
        storagePath,
      })
      .onConflictDoNothing({ target: [posBackupFiles.deviceId, posBackupFiles.runId] })
      .returning();
    if (!created) {
      const raced = await this.findRun(device.id, input.run_id);
      if (!raced) throw new ConflictException({ error: 'duplicate_upload' });
      return this.resume(raced, input);
    }
    try {
      await this.storage.createPart(storagePath);
    } catch (error) {
      await this.db.delete(posBackupFiles).where(eq(posBackupFiles.id, id));
      throw error;
    }
    return uploadView(created);
  }

  /** Accepts part `n` (0-based). Parts arrive in order; a part already received is a no-op. */
  async putPart(device: PosDevice, fileId: string, n: number, data: Buffer) {
    const row = await this.ownUpload(device, fileId);
    if (row.status === 'ready') return uploadView(row);
    if (row.status === 'failed') throw new ConflictException({ error: 'upload_failed' });
    const parts = totalParts(row.byteCount);
    if (n >= parts) throw new BadRequestException({ error: 'invalid_part' });
    if (n < row.partsReceived) return uploadView(row);
    if (n > row.partsReceived) {
      throw new ConflictException({
        error: 'part_out_of_order',
        parts_received: row.partsReceived,
      });
    }
    const expected =
      n === parts - 1 ? row.byteCount - n * CLOUD_BACKUP.partBytes : CLOUD_BACKUP.partBytes;
    if (data.length !== expected) {
      throw new BadRequestException({ error: 'invalid_part_size', expected_bytes: expected });
    }

    await this.storage.writePart(row.storagePath, n * CLOUD_BACKUP.partBytes, data);
    const [updated] = await this.db
      .update(posBackupFiles)
      .set({ partsReceived: n + 1, updatedAt: new Date() })
      .where(
        and(
          eq(posBackupFiles.id, row.id),
          eq(posBackupFiles.status, 'uploading'),
          eq(posBackupFiles.partsReceived, n),
        ),
      )
      .returning();
    return uploadView(updated ?? (await this.ownUpload(device, fileId)));
  }

  /** Checks size and sha256, publishes the file and keeps the newest of its kind for the device. */
  async complete(device: PosDevice, fileId: string) {
    const result = await this.db.transaction(async (tx) => {
      const [row] = await tx
        .select()
        .from(posBackupFiles)
        .where(and(eq(posBackupFiles.id, fileId), eq(posBackupFiles.deviceId, device.id)))
        .for('update');
      if (!row) throw new NotFoundException({ error: 'not_found' });
      if (row.status === 'ready') return { row, published: false };
      if (row.status === 'failed') throw new ConflictException({ error: 'upload_failed' });
      if (row.partsReceived < totalParts(row.byteCount)) {
        throw new ConflictException({
          error: 'upload_incomplete',
          parts_received: row.partsReceived,
        });
      }
      const digest = await this.storage.partDigest(row.storagePath);
      if (digest.byteCount !== row.byteCount || digest.sha256 !== row.sha256) {
        await tx
          .update(posBackupFiles)
          .set({ status: 'failed', updatedAt: new Date() })
          .where(eq(posBackupFiles.id, row.id));
        return { row, published: false, mismatch: true };
      }
      await this.storage.publish(row.storagePath);
      const now = new Date();
      const [ready] = await tx
        .update(posBackupFiles)
        .set({ status: 'ready', completedAt: now, updatedAt: now })
        .where(eq(posBackupFiles.id, row.id))
        .returning();
      return { row: ready, published: true };
    });

    if ('mismatch' in result) {
      await this.storage.remove(result.row.storagePath);
      throw new UnprocessableEntityException({ error: 'checksum_mismatch' });
    }
    if (result.published) await this.applyRetention(device.id, result.row.kind as PosBackupKind);
    return fileView(result.row, device);
  }

  /** Ready backups of the device's store, from every computer, newest first. */
  async list(device: PosDevice, limit: number, cursor?: string) {
    const after = cursor ? decodeCursor(cursor) : null;
    const rows = await this.db
      .select({ file: posBackupFiles, deviceName: posDevices.deviceName })
      .from(posBackupFiles)
      .innerJoin(posDevices, eq(posDevices.id, posBackupFiles.deviceId))
      .where(
        and(
          eq(posBackupFiles.storeId, device.storeId),
          eq(posBackupFiles.status, 'ready'),
          after
            ? or(
                lt(posBackupFiles.backupCreatedAt, after.createdAt),
                and(
                  eq(posBackupFiles.backupCreatedAt, after.createdAt),
                  lt(posBackupFiles.id, after.id),
                ),
              )
            : undefined,
        ),
      )
      .orderBy(desc(posBackupFiles.backupCreatedAt), desc(posBackupFiles.id))
      .limit(limit + 1);
    const page = rows.slice(0, limit);
    const last = page[page.length - 1];
    return {
      backups: page.map((r) => fileView(r.file, { id: r.file.deviceId, deviceName: r.deviceName })),
      next_cursor: rows.length > limit && last ? encodeCursor(last.file) : null,
      has_more: rows.length > limit,
    };
  }

  /** A ready backup of the device's store, opened for streaming. */
  async download(device: PosDevice, fileId: string) {
    const [row] = await this.db
      .select()
      .from(posBackupFiles)
      .where(
        and(
          eq(posBackupFiles.id, fileId),
          eq(posBackupFiles.storeId, device.storeId),
          eq(posBackupFiles.status, 'ready'),
        ),
      );
    if (!row || !(await this.storage.exists(row.storagePath))) {
      throw new NotFoundException({ error: 'not_found' });
    }
    return { row, stream: this.storage.open(row.storagePath) };
  }

  /** Drops uploads that stopped or failed more than a day ago, with their part files. */
  @Cron(CronExpression.EVERY_HOUR)
  async purgeStaleUploads(now = new Date()): Promise<number> {
    const cutoff = new Date(now.getTime() - CLOUD_BACKUP.staleUploadHours * HOUR_MS);
    const stale = await this.db
      .delete(posBackupFiles)
      .where(
        and(
          inArray(posBackupFiles.status, ['uploading', 'failed']),
          lt(posBackupFiles.updatedAt, cutoff),
        ),
      )
      .returning({ storagePath: posBackupFiles.storagePath });
    await this.removeFiles(stale.map((r) => r.storagePath));
    if (stale.length > 0) this.log.log(`${stale.length} unfinished backup uploads removed`);
    return stale.length;
  }

  private async applyRetention(deviceId: string, kind: PosBackupKind): Promise<void> {
    const older = await this.db
      .select({ id: posBackupFiles.id })
      .from(posBackupFiles)
      .where(
        and(
          eq(posBackupFiles.deviceId, deviceId),
          eq(posBackupFiles.kind, kind),
          eq(posBackupFiles.status, 'ready'),
        ),
      )
      .orderBy(desc(posBackupFiles.backupCreatedAt), desc(posBackupFiles.id))
      .offset(CLOUD_BACKUP.keepPerDevice);
    if (older.length === 0) return;
    const removed = await this.db
      .delete(posBackupFiles)
      .where(
        inArray(
          posBackupFiles.id,
          older.map((r) => r.id),
        ),
      )
      .returning({ storagePath: posBackupFiles.storagePath });
    await this.removeFiles(removed.map((r) => r.storagePath));
  }

  private async removeFiles(paths: string[]): Promise<void> {
    for (const storagePath of paths) {
      try {
        await this.storage.remove(storagePath);
      } catch (error) {
        this.log.warn(`Could not remove backup file ${storagePath}: ${(error as Error).message}`);
      }
    }
  }

  private async findRun(deviceId: string, runId: string): Promise<BackupFile | undefined> {
    const [row] = await this.db
      .select()
      .from(posBackupFiles)
      .where(and(eq(posBackupFiles.deviceId, deviceId), eq(posBackupFiles.runId, runId)));
    return row;
  }

  /** A retried start: same file carries on; a failed one starts over; anything else is refused. */
  private async resume(row: BackupFile, input: StartUpload) {
    if (row.sha256 !== input.sha256 || row.byteCount !== input.byte_count) {
      throw new ConflictException({ error: 'duplicate_upload' });
    }
    if (row.status !== 'failed') return uploadView(row);
    await this.storage.createPart(row.storagePath);
    const [restarted] = await this.db
      .update(posBackupFiles)
      .set({ status: 'uploading', partsReceived: 0, updatedAt: new Date() })
      .where(eq(posBackupFiles.id, row.id))
      .returning();
    return uploadView(restarted);
  }

  private async ownUpload(device: PosDevice, fileId: string): Promise<BackupFile> {
    const [row] = await this.db
      .select()
      .from(posBackupFiles)
      .where(and(eq(posBackupFiles.id, fileId), eq(posBackupFiles.deviceId, device.id)));
    if (!row) throw new NotFoundException({ error: 'not_found' });
    return row;
  }
}
