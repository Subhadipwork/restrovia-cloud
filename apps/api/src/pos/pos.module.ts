import { Module } from '@nestjs/common';
import { OwnerModule } from '../owner/owner.module.js';
import { OwnerCustomersService } from '../owner-customers/owner-customers.service.js';
import { PosAddonsService } from '../addons/pos-addons.service.js';
import { BackupStorageService } from '../pos-backups/backup-storage.service.js';
import { PosBackupsController } from '../pos-backups/pos-backups.controller.js';
import { PosBackupsService } from '../pos-backups/pos-backups.service.js';
import { PosCustomersController } from '../pos-customers/pos-customers.controller.js';
import { PosCustomersService } from '../pos-customers/pos-customers.service.js';
import { PosGatewayController } from '../table-qr/pos-gateway.controller.js';
import { PosGatewayService } from '../table-qr/pos-gateway.service.js';
import { PosMarketplaceController } from './pos-marketplace.controller.js';
import { CommandsService } from '../commands/commands.service.js';
import { IngestService } from '../ingest/ingest.service.js';
import { StatsService } from '../ingest/stats.service.js';
import { DeviceLinkService } from './device-link.service.js';
import { DeviceMoveService } from './device-move.service.js';
import { OwnerAccountService } from './owner-account.service.js';
import { StoreMergeService } from './store-merge.service.js';
import { LicenceService } from './licence.service.js';
import { LicensingService } from './licensing.service.js';
import { PairingService } from './pairing.service.js';
import { HeartbeatService } from './heartbeat.service.js';
import { PosSignatureGuard, PosSignatureVerifier, PosStoreActiveGuard } from './pos-auth.guard.js';
import { PosController } from './pos.controller.js';
import { PosRecoveryController } from './pos-recovery.controller.js';
import { PosRecoveryService } from './recovery.service.js';
import { RegisterService } from './register.service.js';
import { PosRelayService } from './relay.service.js';
import { StoreEmailController } from './store-email.controller.js';
import { StoreEmailService } from './store-email.service.js';
import { SupportService } from './support.service.js';

@Module({
  imports: [OwnerModule],
  controllers: [
    PosController,
    PosRecoveryController,
    PosMarketplaceController,
    PosBackupsController,
    PosCustomersController,
    PosGatewayController,
    StoreEmailController,
  ],
  providers: [
    PosAddonsService,
    PosSignatureVerifier,
    PosSignatureGuard,
    PosStoreActiveGuard,
    HeartbeatService,
    PosRelayService,
    RegisterService,
    IngestService,
    StatsService,
    CommandsService,
    LicenceService,
    LicensingService,
    PairingService,
    SupportService,
    StoreEmailService,
    DeviceMoveService,
    StoreMergeService,
    OwnerAccountService,
    DeviceLinkService,
    PosRecoveryService,
    // Also in OwnerCustomersModule, which imports this one: a new outlet can join a brand.
    OwnerCustomersService,
    BackupStorageService,
    PosBackupsService,
    PosCustomersService,
    PosGatewayService,
  ],
  exports: [
    PosAddonsService,
    CommandsService,
    StatsService,
    PosRelayService,
    LicensingService,
    PairingService,
    DeviceMoveService,
    StoreMergeService,
    DeviceLinkService,
    PosBackupsService,
    PosRecoveryService,
  ],
})
export class PosModule {}
