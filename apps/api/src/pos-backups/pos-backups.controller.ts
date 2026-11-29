import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  Query,
  Req,
  Res,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import type { Response } from 'express';
import { z } from 'zod';
import { CLOUD_BACKUP, POS_BACKUP_KINDS, POS_BACKUP_PAYLOAD_VERSIONS } from '@restrovia/shared';
import { ZodPipe } from '../common/zod.pipe.js';
import {
  CurrentDevice,
  type PosDevice,
  type PosRequest,
  PosSignatureGuard,
  PosStoreActiveGuard,
} from '../pos/pos-auth.guard.js';
import { PosBackupsService } from './pos-backups.service.js';

const idSchema = z.uuid();
const partSchema = z.coerce.number().int().min(0).max(100_000);

/** The metadata the POS Google Drive backup writes as `appProperties`, snake_cased. */
const startSchema = z.object({
  run_id: z.uuid(),
  kind: z.enum(POS_BACKUP_KINDS),
  payload_version: z.enum(POS_BACKUP_PAYLOAD_VERSIONS),
  installation_id: z.string().regex(/^[A-Za-z0-9_-]{1,256}$/),
  file_name: z.string().regex(/^[A-Za-z0-9_-]{1,250}\.db$/),
  byte_count: z.number().int().positive(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  schema_version: z.number().int().positive(),
  app_version: z.string().regex(/^[0-9A-Za-z.+-]{1,64}$/),
  backup_created_at: z.iso.datetime({ offset: true }),
});

const listSchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  cursor: z.string().max(200).optional(),
});

/**
 * Restrovia Cloud backup for the POS. Uploading needs the `cloud_backup` add-on and an active
 * store; listing and downloading never do, so a café can always get its data back.
 */
@Controller('api/pos/backups')
@UseGuards(PosSignatureGuard)
export class PosBackupsController {
  constructor(private readonly backups: PosBackupsService) {}

  @Post()
  @HttpCode(200)
  @UseGuards(PosStoreActiveGuard, ThrottlerGuard)
  @Throttle({ default: { limit: 60, ttl: 60 * 60_000 } })
  start(
    @CurrentDevice() device: PosDevice,
    @Body(new ZodPipe(startSchema)) body: z.infer<typeof startSchema>,
  ) {
    return this.backups.start(device, body);
  }

  @Put(':id/parts/:n')
  @UseGuards(PosStoreActiveGuard)
  part(
    @CurrentDevice() device: PosDevice,
    @Param('id', new ZodPipe(idSchema)) id: string,
    @Param('n', new ZodPipe(partSchema)) n: number,
    @Req() req: PosRequest,
  ) {
    const data: unknown = req.body;
    if (!Buffer.isBuffer(data) || data.length === 0 || data.length > CLOUD_BACKUP.partBytes) {
      throw new BadRequestException({ error: 'octet_stream_required' });
    }
    return this.backups.putPart(device, id, n, data);
  }

  @Post(':id/complete')
  @HttpCode(200)
  @UseGuards(PosStoreActiveGuard)
  complete(@CurrentDevice() device: PosDevice, @Param('id', new ZodPipe(idSchema)) id: string) {
    return this.backups.complete(device, id);
  }

  @Get()
  list(
    @CurrentDevice() device: PosDevice,
    @Query(new ZodPipe(listSchema)) query: z.infer<typeof listSchema>,
  ) {
    return this.backups.list(device, query.limit, query.cursor);
  }

  @Get(':id/download')
  async download(
    @CurrentDevice() device: PosDevice,
    @Param('id', new ZodPipe(idSchema)) id: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { row, stream } = await this.backups.download(device, id);
    res.setHeader('X-Backup-SHA256', row.sha256);
    return new StreamableFile(stream, {
      type: 'application/x-sqlite3',
      length: row.byteCount,
      disposition: `attachment; filename="${row.fileName}"`,
    });
  }
}
