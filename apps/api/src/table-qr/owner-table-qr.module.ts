import { Module } from '@nestjs/common';
import { OwnerModule } from '../owner/owner.module.js';
import { StoreMemberGuard } from '../owner-stores/store-member.guard.js';
import { PosModule } from '../pos/pos.module.js';
import { OwnerTableQrController } from './owner-table-qr.controller.js';
import { OwnerTableQrService } from './owner-table-qr.service.js';

@Module({
  imports: [OwnerModule, PosModule],
  controllers: [OwnerTableQrController],
  providers: [OwnerTableQrService, StoreMemberGuard],
})
export class OwnerTableQrModule {}
