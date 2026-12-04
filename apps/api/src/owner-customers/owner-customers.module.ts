import { Module } from '@nestjs/common';
import { OwnerModule } from '../owner/owner.module.js';
import { StoreMemberGuard } from '../owner-stores/store-member.guard.js';
import { PosModule } from '../pos/pos.module.js';
import { OwnerCustomersController } from './owner-customers.controller.js';
import { OwnerCustomersService } from './owner-customers.service.js';

@Module({
  imports: [OwnerModule, PosModule],
  controllers: [OwnerCustomersController],
  providers: [OwnerCustomersService, StoreMemberGuard],
})
export class OwnerCustomersModule {}
