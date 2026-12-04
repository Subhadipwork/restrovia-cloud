import { Body, Controller, HttpCode, Injectable, Post, UseGuards } from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { ZodPipe } from '../common/zod.pipe.js';
import {
  CurrentDevice,
  type PosDevice,
  PosSignatureGuard,
  PosStoreActiveGuard,
} from '../pos/pos-auth.guard.js';
import { type SyncBatch, syncBatchSchema } from './customer-record.js';
import { PosCustomersService } from './pos-customers.service.js';

/** Limits each POS computer on its own, so cafés behind one IP never slow each other down. */
@Injectable()
export class PosDeviceThrottlerGuard extends ThrottlerGuard {
  protected override getTracker(req: Record<string, unknown>): Promise<string> {
    const device = req.posDevice as PosDevice | undefined;
    return device ? Promise.resolve(`pos:${device.id}`) : super.getTracker(req);
  }
}

/** Customer sync from the POS. Needs the `customer_sync` add-on and an active store. */
@Controller('api/pos/customers')
@UseGuards(PosSignatureGuard, PosStoreActiveGuard)
export class PosCustomersController {
  constructor(private readonly customers: PosCustomersService) {}

  @Post('sync')
  @HttpCode(200)
  @UseGuards(PosDeviceThrottlerGuard)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  sync(@CurrentDevice() device: PosDevice, @Body(new ZodPipe(syncBatchSchema)) body: SyncBatch) {
    return this.customers.sync(device, body);
  }
}
