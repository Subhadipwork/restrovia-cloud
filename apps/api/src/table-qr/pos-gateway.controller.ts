import { Controller, HttpCode, Post, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import {
  CurrentDevice,
  type PosDevice,
  PosSignatureGuard,
  PosStoreActiveGuard,
} from '../pos/pos-auth.guard.js';
import { PosDeviceThrottlerGuard } from '../pos-customers/pos-customers.controller.js';
import { PosGatewayService } from './pos-gateway.service.js';

/** The POS asks to be connected to the ordering gateway after the café gets Table QR. */
@Controller('api/pos/gateway')
@UseGuards(PosSignatureGuard, PosStoreActiveGuard)
export class PosGatewayController {
  constructor(private readonly gateway: PosGatewayService) {}

  @Post('enrollment')
  @HttpCode(200)
  @UseGuards(PosDeviceThrottlerGuard)
  @Throttle({ default: { limit: 10, ttl: 3_600_000 } })
  enrol(@CurrentDevice() device: PosDevice) {
    return this.gateway.enrol(device);
  }
}
