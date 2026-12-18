/** Restrovia Cloud backup: signed part uploads, retention, listing and downloads for a store. */
import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { and, eq } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { Pool } from 'pg';
import request from 'supertest';
import { CLOUD_BACKUP } from '@restrovia/shared';
import * as schema from '../src/db/schema/index.js';
import { PosBackupsService } from '../src/pos-backups/pos-backups.service.js';
import { DeviceMoveService } from '../src/pos/device-move.service.js';
import { createTestApp, posCall, registerPos, resetDatabase, testDatabaseUrl } from './helpers.js';

const url = testDatabaseUrl();
const storageDir = mkdtempSync(path.join(tmpdir(), 'pos-backups-'));
process.env.BACKUP_STORAGE_DIR = storageDir;

let pool: Pool;
let db: NodePgDatabase<typeof schema>;
let app: NestExpressApplication;
type Pos = Awaited<ReturnType<typeof registerPos>>;
const PART = CLOUD_BACKUP.partBytes;

beforeAll(async () => {
  ({ pool, db } = await resetDatabase(url));
  app = await createTestApp(url);
});

afterAll(async () => {
  await app?.close();
  await pool?.end();
  rmSync(storageDir, { recursive: true, force: true });
});

const sha256 = (data: Buffer | string) => createHash('sha256').update(data).digest('hex');

async function allowCloudBackup(pos: Pos) {
  const [addon] = await db
    .select()
    .from(schema.addons)
    .where(eq(schema.addons.code, 'cloud_backup'));
  await db
    .insert(schema.storeAddons)
    .values({ storeId: pos.storeId, addonId: addon.id, status: 'active', source: 'free' });
}

async function newPos(allowed = true) {
  const pos = await registerPos(app);
  if (allowed) await allowCloudBackup(pos);
  return pos;
}

/** A second computer of the same store. */
async function sameStorePos(of: Pos) {
  const pos = await registerPos(app);
  await db
    .update(schema.posDevices)
    .set({ storeId: of.storeId })
    .where(eq(schema.posDevices.id, pos.posId));
  return { ...pos, storeId: of.storeId };
}

function startBody(file: Buffer, overrides: Record<string, unknown> = {}) {
  return {
    run_id: randomUUID(),
    kind: 'automatic',
    payload_version: 'sqlite-full-v1',
    installation_id: randomUUID(),
    file_name: 'blue_door_cafe_backup_2026-11-29T10-00-00-000_automatic.db',
    byte_count: file.length,
    sha256: sha256(file),
    schema_version: 140,
    app_version: '3.15.0',
    backup_created_at: new Date().toISOString(),
    ...overrides,
  };
}

/** A signed binary PUT, the way the POS sends a part. */
function putPart(pos: Pos, fileId: string, n: number, data: Buffer, signedData = data) {
  const route = `/api/pos/backups/${fileId}/parts/${n}`;
  const timestamp = new Date().toISOString();
  const nonce = randomUUID();
  const bodyHash = sha256(signedData);
  const signature = createHmac('sha256', pos.apiKey)
    .update(['PUT', route, timestamp, nonce, bodyHash].join('\n'))
    .digest('hex');
  return request(app.getHttpServer())
    .put(route)
    .set('Content-Type', 'application/octet-stream')
    .set('Authorization', `Bearer ${pos.apiKey}`)
    .set('X-Flo-POS-Hash', pos.posHash)
    .set('X-Flo-Timestamp', timestamp)
    .set('X-Flo-Nonce', nonce)
    .set('X-Flo-Body-SHA256', bodyHash)
    .set('X-Flo-Signature', `sha256=${signature}`)
    .send(data);
}

function download(pos: Pos, fileId: string) {
  return posCall(app, pos, 'GET', `/api/pos/backups/${fileId}/download`)
    .buffer(true)
    .parse((res, done) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => done(null, Buffer.concat(chunks)));
    });
}

async function upload(pos: Pos, file: Buffer, overrides: Record<string, unknown> = {}) {
  const start = await posCall(app, pos, 'POST', '/api/pos/backups', startBody(file, overrides));
  expect(start.status).toBe(200);
  for (let n = 0; n < start.body.total_parts; n++) {
    await putPart(pos, start.body.id, n, file.subarray(n * PART, (n + 1) * PART)).expect(200);
  }
  const done = await posCall(app, pos, 'POST', `/api/pos/backups/${start.body.id}/complete`);
  expect(done.status).toBe(200);
  return done.body as { id: string; kind: string; sha256: string; byte_count: number };
}

const list = async (pos: Pos, query = '') =>
  (await posCall(app, pos, 'GET', `/api/pos/backups${query}`).expect(200)).body as {
    backups: { id: string; kind: string; device_id: string; device_name: string | null }[];
    next_cursor: string | null;
    has_more: boolean;
  };

const fileRow = async (id: string) =>
  (await db.select().from(schema.posBackupFiles).where(eq(schema.posBackupFiles.id, id)))[0];

describe('Restrovia Cloud backup uploads', () => {
  it('uploads a multi-part file, lists it and downloads the same bytes', async () => {
    const pos = await newPos();
    const file = randomBytes(2 * PART + 12_345);
    const start = await posCall(app, pos, 'POST', '/api/pos/backups', startBody(file)).expect(200);
    expect(start.body).toMatchObject({ status: 'uploading', part_size: PART, total_parts: 3 });

    for (let n = 0; n < 3; n++) {
      const res = await putPart(pos, start.body.id, n, file.subarray(n * PART, (n + 1) * PART));
      expect(res.status).toBe(200);
      expect(res.body.parts_received).toBe(n + 1);
    }
    const done = await posCall(app, pos, 'POST', `/api/pos/backups/${start.body.id}/complete`);
    expect(done.status).toBe(200);
    expect(done.body).toMatchObject({
      id: start.body.id,
      byte_count: file.length,
      kind: 'automatic',
    });

    const row = await fileRow(start.body.id);
    expect(row.status).toBe('ready');
    expect(existsSync(path.join(storageDir, row.storagePath))).toBe(true);
    expect(existsSync(path.join(storageDir, `${row.storagePath}.part`))).toBe(false);

    const listed = await list(pos);
    expect(listed.backups.map((b) => b.id)).toEqual([start.body.id]);
    expect(listed.backups[0].device_id).toBe(pos.posId);

    const res = await download(pos, start.body.id).expect(200);
    expect(res.headers['content-type']).toBe('application/x-sqlite3');
    expect(res.headers['x-backup-sha256']).toBe(sha256(file));
    expect(Buffer.compare(res.body as Buffer, file)).toBe(0);
  });

  it('resumes a retried start and keeps parts in order', async () => {
    const pos = await newPos();
    const file = randomBytes(PART + 10);
    const body = startBody(file);
    const first = await posCall(app, pos, 'POST', '/api/pos/backups', body).expect(200);
    await putPart(pos, first.body.id, 0, file.subarray(0, PART)).expect(200);

    const again = await posCall(app, pos, 'POST', '/api/pos/backups', body).expect(200);
    expect(again.body).toMatchObject({ id: first.body.id, parts_received: 1 });

    const repeat = await putPart(pos, first.body.id, 0, file.subarray(0, PART)).expect(200);
    expect(repeat.body.parts_received).toBe(1);
    const early = await posCall(app, pos, 'POST', `/api/pos/backups/${first.body.id}/complete`);
    expect(early.status).toBe(409);
    expect(early.body.error).toBe('upload_incomplete');

    const skipped = await putPart(pos, first.body.id, 2, Buffer.alloc(5));
    expect(skipped.status).toBe(400);
    const short = await putPart(pos, first.body.id, 1, Buffer.alloc(9));
    expect(short.status).toBe(400);
    expect(short.body).toMatchObject({ error: 'invalid_part_size', expected_bytes: 10 });

    await putPart(pos, first.body.id, 1, file.subarray(PART)).expect(200);
    await posCall(app, pos, 'POST', `/api/pos/backups/${first.body.id}/complete`).expect(200);
    const doneAgain = await posCall(app, pos, 'POST', `/api/pos/backups/${first.body.id}/complete`);
    expect(doneAgain.status).toBe(200);

    const conflict = await posCall(app, pos, 'POST', '/api/pos/backups', {
      ...body,
      sha256: sha256('something else'),
    });
    expect(conflict.status).toBe(409);
    expect(conflict.body.error).toBe('duplicate_upload');
  });

  it('refuses parts out of order and parts that do not match their signature', async () => {
    const pos = await newPos();
    const file = randomBytes(PART + 1);
    const start = await posCall(app, pos, 'POST', '/api/pos/backups', startBody(file)).expect(200);
    const ahead = await putPart(pos, start.body.id, 1, file.subarray(PART));
    expect(ahead.status).toBe(409);
    expect(ahead.body).toMatchObject({ error: 'part_out_of_order', parts_received: 0 });

    const tampered = await putPart(
      pos,
      start.body.id,
      0,
      file.subarray(0, PART),
      Buffer.alloc(PART),
    );
    expect(tampered.status).toBe(401);
    expect((await fileRow(start.body.id)).partsReceived).toBe(0);
  });

  it('fails a file whose sha256 does not match, and starts it over on a retried start', async () => {
    const pos = await newPos();
    const file = randomBytes(1000);
    const body = startBody(file, { sha256: sha256('not this file') });
    const start = await posCall(app, pos, 'POST', '/api/pos/backups', body).expect(200);
    await putPart(pos, start.body.id, 0, file).expect(200);
    const done = await posCall(app, pos, 'POST', `/api/pos/backups/${start.body.id}/complete`);
    expect(done.status).toBe(422);
    expect(done.body.error).toBe('checksum_mismatch');

    const row = await fileRow(start.body.id);
    expect(row.status).toBe('failed');
    expect(existsSync(path.join(storageDir, `${row.storagePath}.part`))).toBe(false);
    expect((await list(pos)).backups).toEqual([]);
    const blocked = await putPart(pos, start.body.id, 0, file);
    expect(blocked.status).toBe(409);

    const restarted = await posCall(app, pos, 'POST', '/api/pos/backups', body).expect(200);
    expect(restarted.body).toMatchObject({
      id: start.body.id,
      status: 'uploading',
      parts_received: 0,
    });
  });

  it('needs the cloud_backup add-on to upload, but never to list or download', async () => {
    const pos = await newPos(false);
    const refused = await posCall(app, pos, 'POST', '/api/pos/backups', startBody(randomBytes(10)));
    expect(refused.status).toBe(403);
    expect(refused.body).toMatchObject({ error: 'addon_required', addon: 'cloud_backup' });

    await allowCloudBackup(pos);
    const kept = await upload(pos, randomBytes(50));
    await db
      .update(schema.storeAddons)
      .set({ status: 'revoked', revokedAt: new Date() })
      .where(eq(schema.storeAddons.storeId, pos.storeId));

    const lapsed = await posCall(app, pos, 'POST', '/api/pos/backups', startBody(randomBytes(10)));
    expect(lapsed.status).toBe(403);
    expect((await list(pos)).backups.map((b) => b.id)).toEqual([kept.id]);
    await download(pos, kept.id).expect(200);
  });

  it('stops uploads from a blocked store but still lets it download', async () => {
    const pos = await newPos();
    const kept = await upload(pos, randomBytes(64));
    await db
      .update(schema.stores)
      .set({ status: 'suspended' })
      .where(eq(schema.stores.id, pos.storeId));
    await db.insert(schema.storeBlocks).values({ storeId: pos.storeId, reason: 'unpaid' });

    const refused = await posCall(app, pos, 'POST', '/api/pos/backups', startBody(randomBytes(10)));
    expect(refused.status).toBe(403);
    expect(refused.body.error).toBe('store_blocked');
    await download(pos, kept.id).expect(200);
  });

  it('refuses a file over the size limit and a store over its quota', async () => {
    const pos = await newPos();
    const tooBig = await posCall(app, pos, 'POST', '/api/pos/backups', {
      ...startBody(randomBytes(10)),
      byte_count: CLOUD_BACKUP.maxFileBytes + 1,
    });
    expect(tooBig.status).toBe(413);
    expect(tooBig.body.error).toBe('backup_too_large');

    await db.insert(schema.posBackupFiles).values({
      storeId: pos.storeId,
      deviceId: pos.posId,
      installationId: 'filler',
      runId: randomUUID(),
      kind: 'manual',
      payloadVersion: 'sqlite-full-v1',
      status: 'ready',
      fileName: 'filler.db',
      byteCount: CLOUD_BACKUP.maxStoreBytes - 100,
      sha256: sha256('filler'),
      schemaVersion: 140,
      appVersion: '3.15.0',
      backupCreatedAt: new Date(),
      storagePath: 'filler/filler.db',
    });
    const full = await posCall(app, pos, 'POST', '/api/pos/backups', startBody(randomBytes(200)));
    expect(full.status).toBe(409);
    expect(full.body.error).toBe('store_quota_exceeded');
  });
});

describe('Restrovia Cloud backup across a store', () => {
  it('lets another computer of the store restore, but no other store', async () => {
    const a = await newPos();
    const b = await sameStorePos(a);
    const outsider = await newPos();
    const file = randomBytes(300);
    const done = await upload(a, file);

    const seen = await list(b);
    expect(seen.backups.map((x) => x.id)).toEqual([done.id]);
    expect(seen.backups[0]).toMatchObject({ device_id: a.posId, device_name: 'CAFE-PC' });
    const res = await download(b, done.id).expect(200);
    expect(Buffer.compare(res.body as Buffer, file)).toBe(0);

    expect((await list(outsider)).backups).toEqual([]);
    await download(outsider, done.id).expect(404);

    const pending = await posCall(app, a, 'POST', '/api/pos/backups', startBody(randomBytes(20)));
    const foreignPart = await putPart(b, pending.body.id, 0, randomBytes(20));
    expect(foreignPart.status).toBe(404);
  });

  it('takes a computer’s backups along when it moves to another store', async () => {
    const moved = await newPos();
    const target = await newPos();
    const file = randomBytes(300);
    const done = await upload(moved, file);

    // The target's own computer is replaced, as on a reinstall; the list is read by store.
    await app.get(DeviceMoveService).move({
      deviceId: moved.posId,
      targetStoreId: target.storeId,
      retireDeviceId: target.posId,
    });

    const [row] = await db
      .select()
      .from(schema.posBackupFiles)
      .where(eq(schema.posBackupFiles.id, done.id));
    expect(row.storeId).toBe(target.storeId);
    expect((await list(moved)).backups.map((x) => x.id)).toEqual([done.id]);
    const res = await download(moved, done.id).expect(200);
    expect(Buffer.compare(res.body as Buffer, file)).toBe(0);
  });

  it('keeps the newest 7 of each kind per computer and pages the list', async () => {
    const pos = await newPos();
    const base = Date.UTC(2026, 10, 1);
    const automatic: string[] = [];
    for (let i = 0; i < 9; i++) {
      const done = await upload(pos, randomBytes(32), {
        backup_created_at: new Date(base + i * 86_400_000).toISOString(),
      });
      automatic.push(done.id);
    }
    const manual = await upload(pos, randomBytes(32), {
      kind: 'manual',
      file_name: 'blue_door_cafe_backup_2026-11-01T10-00-00-000_manual.db',
      backup_created_at: new Date(base - 86_400_000).toISOString(),
    });

    const rows = await db
      .select()
      .from(schema.posBackupFiles)
      .where(
        and(
          eq(schema.posBackupFiles.deviceId, pos.posId),
          eq(schema.posBackupFiles.status, 'ready'),
        ),
      );
    expect(
      rows
        .filter((r) => r.kind === 'automatic')
        .map((r) => r.id)
        .sort(),
    ).toEqual(automatic.slice(2).sort());
    expect(rows.some((r) => r.id === manual.id)).toBe(true);

    const first = await list(pos, '?limit=5');
    expect(first.backups.map((b) => b.id)).toEqual(automatic.slice(4).reverse());
    expect(first.has_more).toBe(true);
    const second = await list(pos, `?limit=5&cursor=${first.next_cursor}`);
    expect(second.backups.map((b) => b.id)).toEqual([automatic[3], automatic[2], manual.id]);
    expect(second.has_more).toBe(false);
    await posCall(app, pos, 'GET', '/api/pos/backups?cursor=not-a-cursor').expect(400);
  });

  it('drops uploads that stopped a day ago, with their part files', async () => {
    const pos = await newPos();
    const start = await posCall(
      app,
      pos,
      'POST',
      '/api/pos/backups',
      startBody(randomBytes(PART + 5)),
    ).expect(200);
    await putPart(pos, start.body.id, 0, randomBytes(PART)).expect(200);
    const row = await fileRow(start.body.id);
    expect(existsSync(path.join(storageDir, `${row.storagePath}.part`))).toBe(true);

    const service = app.get(PosBackupsService);
    expect(await service.purgeStaleUploads()).toBe(0);
    const later = new Date(Date.now() + (CLOUD_BACKUP.staleUploadHours + 1) * 3_600_000);
    expect(await service.purgeStaleUploads(later)).toBeGreaterThanOrEqual(1);
    expect(await fileRow(start.body.id)).toBeUndefined();
    expect(existsSync(path.join(storageDir, `${row.storagePath}.part`))).toBe(false);
  });
});
