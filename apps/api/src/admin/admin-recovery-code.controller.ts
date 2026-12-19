import { Controller, HttpCode, Param, ParseUUIDPipe, Post, Req, UseGuards } from '@nestjs/common';
import { PosRecoveryService } from '../pos/recovery.service.js';
import type { AdminRow } from './admin-auth.service.js';
import { AdminGuard, Can, CurrentAdmin, type AdminRequest } from './admin.guard.js';

/** One-time code support gives an owner who can't sign in on a reinstalled POS any other way. */
@Controller('api/admin/stores')
export class AdminRecoveryCodeController {
  constructor(private readonly recovery: PosRecoveryService) {}

  @Post(':id/recovery-code')
  @HttpCode(200)
  @UseGuards(AdminGuard)
  @Can('stores.devices')
  create(
    @Param('id', new ParseUUIDPipe({ errorHttpStatusCode: 404 })) id: string,
    @CurrentAdmin() admin: AdminRow,
    @Req() req: AdminRequest,
  ) {
    return this.recovery.createSupportCode(id, admin.id, req.ip ?? null);
  }
}
