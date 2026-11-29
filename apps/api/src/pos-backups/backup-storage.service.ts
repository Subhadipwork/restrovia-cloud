import { createHash } from 'node:crypto';
import { createReadStream, type ReadStream } from 'node:fs';
import { mkdir, open, rename, rm, stat } from 'node:fs/promises';
import * as path from 'node:path';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.js';

/**
 * Backup files on disk under BACKUP_STORAGE_DIR. An upload is written to `<path>.part` at each
 * part's offset, then renamed to `<path>` once its size and sha256 check out.
 */
@Injectable()
export class BackupStorageService {
  readonly root: string;

  constructor(config: ConfigService<Env, true>) {
    this.root = path.resolve(config.get('BACKUP_STORAGE_DIR', { infer: true }));
  }

  /** Where a backup's file lives, relative to the storage folder. */
  relativePath(storeId: string, deviceId: string, fileId: string): string {
    return path.posix.join(storeId, deviceId, `${fileId}.db`);
  }

  private absolute(relative: string): string {
    const full = path.resolve(this.root, relative);
    if (!full.startsWith(this.root + path.sep)) throw new Error('Backup path escapes storage');
    return full;
  }

  /** Creates an empty part file, replacing any earlier attempt. */
  async createPart(relative: string): Promise<void> {
    const part = `${this.absolute(relative)}.part`;
    await mkdir(path.dirname(part), { recursive: true, mode: 0o700 });
    const handle = await open(part, 'w', 0o600);
    await handle.close();
  }

  /** Positional write, so a repeated part lands on the same bytes instead of being appended. */
  async writePart(relative: string, offset: number, data: Buffer): Promise<void> {
    const handle = await open(`${this.absolute(relative)}.part`, 'r+');
    try {
      let written = 0;
      while (written < data.length) {
        const { bytesWritten } = await handle.write(
          data,
          written,
          data.length - written,
          offset + written,
        );
        written += bytesWritten;
      }
      await handle.sync();
    } finally {
      await handle.close();
    }
  }

  async partDigest(relative: string): Promise<{ sha256: string; byteCount: number }> {
    const hash = createHash('sha256');
    let byteCount = 0;
    for await (const chunk of createReadStream(`${this.absolute(relative)}.part`)) {
      hash.update(chunk as Buffer);
      byteCount += (chunk as Buffer).length;
    }
    return { sha256: hash.digest('hex'), byteCount };
  }

  async publish(relative: string): Promise<void> {
    const full = this.absolute(relative);
    await rename(`${full}.part`, full);
  }

  async exists(relative: string): Promise<boolean> {
    try {
      return (await stat(this.absolute(relative))).isFile();
    } catch {
      return false;
    }
  }

  open(relative: string): ReadStream {
    return createReadStream(this.absolute(relative));
  }

  /** Removes a backup and any unfinished part; missing files are fine. */
  async remove(relative: string): Promise<void> {
    const full = this.absolute(relative);
    await rm(full, { force: true });
    await rm(`${full}.part`, { force: true });
  }
}
