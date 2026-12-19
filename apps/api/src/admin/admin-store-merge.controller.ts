import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { z } from 'zod';
import { ZodPipe } from '../common/zod.pipe.js';
import type { AdminRow } from './admin-auth.service.js';
import { AdminStoreMergeService } from './admin-store-merge.service.js';
import { AdminGuard, Can, CurrentAdmin, type AdminRequest } from './admin.guard.js';

const uuid = new ParseUUIDPipe({ errorHttpStatusCode: 404 });
const targetSchema = z.object({ target_store_id: z.uuid() });

/** Duplicate stores: compare them, merge one into the other, and restore a removed store. */
@Controller('api/admin/stores')
export class AdminStoreMergeController {
  constructor(private readonly merges: AdminStoreMergeService) {}

  @Get(':id/duplicates')
  @UseGuards(AdminGuard)
  @Can('stores.view')
  duplicates(@Param('id', uuid) id: string) {
    return this.merges.duplicates(id);
  }

  @Get(':id/merge-preview')
  @UseGuards(AdminGuard)
  @Can('stores.devices')
  preview(
    @Param('id', uuid) id: string,
    @Query(new ZodPipe(targetSchema)) q: z.infer<typeof targetSchema>,
  ) {
    return this.merges.preview(id, q.target_store_id);
  }

  @Post(':id/merge')
  @HttpCode(200)
  @UseGuards(AdminGuard)
  @Can('stores.devices')
  merge(
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(targetSchema)) body: z.infer<typeof targetSchema>,
    @CurrentAdmin() admin: AdminRow,
    @Req() req: AdminRequest,
  ) {
    return this.merges.merge(id, body.target_store_id, admin, req.ip ?? null);
  }

  @Post(':id/restore')
  @HttpCode(200)
  @UseGuards(AdminGuard)
  @Can('stores.devices')
  restore(
    @Param('id', uuid) id: string,
    @CurrentAdmin() admin: AdminRow,
    @Req() req: AdminRequest,
  ) {
    return this.merges.restore(id, admin, req.ip ?? null);
  }
}
