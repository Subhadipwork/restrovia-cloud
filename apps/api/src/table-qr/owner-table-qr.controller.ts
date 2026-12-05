import { Body, Controller, Get, Post, UseGuards } from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { z } from 'zod';
import { tableQrActionSchema, type StoreMemberRole } from '@restrovia/shared';
import { ZodPipe } from '../common/zod.pipe.js';
import { limit } from '../owner/owner-auth.controller.js';
import type { OwnerRow } from '../owner/owner-sessions.js';
import { CurrentOwner, OwnerGuard } from '../owner/owner.guard.js';
import {
  CurrentStore,
  CurrentStoreRole,
  StoreMemberGuard,
  type StoreRow,
} from '../owner-stores/store-member.guard.js';
import { OwnerTableQrService } from './owner-table-qr.service.js';

const changeBody = z.object({ actions: z.array(tableQrActionSchema).min(1).max(200) });

/** Outlet → Table QR in the owner portal. */
@Controller('api/owner/stores')
@UseGuards(OwnerGuard)
export class OwnerTableQrController {
  constructor(private readonly tableQr: OwnerTableQrService) {}

  @Get(':storeId/table-qr')
  @UseGuards(StoreMemberGuard)
  overview(@CurrentStore() store: StoreRow, @CurrentStoreRole() role: StoreMemberRole) {
    return this.tableQr.overview(store, role);
  }

  @Post(':storeId/table-qr/changes')
  @UseGuards(StoreMemberGuard, ThrottlerGuard)
  @Throttle({ default: { limit: limit(30), ttl: 60_000 } })
  change(
    @CurrentStore() store: StoreRow,
    @CurrentOwner() owner: OwnerRow,
    @CurrentStoreRole() role: StoreMemberRole,
    @Body(new ZodPipe(changeBody)) body: z.infer<typeof changeBody>,
  ) {
    return this.tableQr.change(store, owner.id, role, body.actions);
  }
}
