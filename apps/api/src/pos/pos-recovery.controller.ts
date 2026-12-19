import { Body, Controller, HttpCode, Post, Req, UseGuards } from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import {
  posRecoverNewOutletSchema,
  posRecoverSchema,
  posRecoveryEmailCodeSchema,
  posRecoveryEmailSignInSchema,
  posRecoverySignInSchema,
  posRecoverySupportCodeSchema,
  posRecoveryTwoFactorSchema,
  type PosRecover,
  type PosRecoverNewOutlet,
  type PosRecoveryEmailCode,
  type PosRecoveryEmailSignIn,
  type PosRecoverySignIn,
  type PosRecoverySupportCode,
  type PosRecoveryTwoFactor,
} from '@restrovia/shared';
import { ZodPipe } from '../common/zod.pipe.js';
import { limit } from '../owner/owner-auth.controller.js';
import { requestContext } from '../owner/owner.guard.js';
import {
  CurrentDevice,
  type PosDevice,
  PosSignatureGuard,
  type PosRequest,
} from './pos-auth.guard.js';
import { PosRecoveryService } from './recovery.service.js';

const WINDOW = 15 * 60_000;

/**
 * Sign in on a reinstalled POS to bring the café back (restrovia-pos recovery service). Every call
 * is signed by the new install, which registered first; the answer is bound to that install.
 */
@Controller('api/pos/recover')
@UseGuards(ThrottlerGuard, PosSignatureGuard)
export class PosRecoveryController {
  constructor(private readonly recovery: PosRecoveryService) {}

  @Post('sign-in')
  @HttpCode(200)
  @Throttle({ default: { limit: limit(10), ttl: WINDOW } })
  signIn(
    @CurrentDevice() device: PosDevice,
    @Body(new ZodPipe(posRecoverySignInSchema)) body: PosRecoverySignIn,
    @Req() req: PosRequest,
  ) {
    return this.recovery.signIn(device, body.email, body.password, requestContext(req));
  }

  @Post('email-code')
  @HttpCode(200)
  @Throttle({ default: { limit: limit(5), ttl: WINDOW } })
  emailCode(
    @CurrentDevice() device: PosDevice,
    @Body(new ZodPipe(posRecoveryEmailCodeSchema)) body: PosRecoveryEmailCode,
  ) {
    return this.recovery.sendEmailCode(device, body.email);
  }

  @Post('email-sign-in')
  @HttpCode(200)
  @Throttle({ default: { limit: limit(10), ttl: WINDOW } })
  emailSignIn(
    @CurrentDevice() device: PosDevice,
    @Body(new ZodPipe(posRecoveryEmailSignInSchema)) body: PosRecoveryEmailSignIn,
  ) {
    return this.recovery.emailSignIn(device, body.email, body.code);
  }

  @Post('2fa')
  @HttpCode(200)
  @Throttle({ default: { limit: limit(10), ttl: WINDOW } })
  twoFactor(
    @CurrentDevice() device: PosDevice,
    @Body(new ZodPipe(posRecoveryTwoFactorSchema)) body: PosRecoveryTwoFactor,
    @Req() req: PosRequest,
  ) {
    return this.recovery.completeTwoFactor(device, body, requestContext(req));
  }

  /** A one-time code Restrovia support made for one café (admin panel, store page). */
  @Post('support-code')
  @HttpCode(200)
  @Throttle({ default: { limit: limit(10), ttl: WINDOW } })
  supportCode(
    @CurrentDevice() device: PosDevice,
    @Body(new ZodPipe(posRecoverySupportCodeSchema)) body: PosRecoverySupportCode,
  ) {
    return this.recovery.supportCodeSignIn(device, body.code);
  }

  @Post()
  @HttpCode(200)
  @Throttle({ default: { limit: limit(10), ttl: WINDOW } })
  recover(
    @CurrentDevice() device: PosDevice,
    @Body(new ZodPipe(posRecoverSchema)) body: PosRecover,
    @Req() req: PosRequest,
  ) {
    return this.recovery.recover(device, body, requestContext(req));
  }

  @Post('new-outlet')
  @HttpCode(200)
  @Throttle({ default: { limit: limit(10), ttl: WINDOW } })
  newOutlet(
    @CurrentDevice() device: PosDevice,
    @Body(new ZodPipe(posRecoverNewOutletSchema)) body: PosRecoverNewOutlet,
    @Req() req: PosRequest,
  ) {
    return this.recovery.newOutlet(device, body, requestContext(req));
  }
}
