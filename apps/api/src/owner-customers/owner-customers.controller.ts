import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import type { StoreMemberRole } from '@restrovia/shared';
import { ZodPipe } from '../common/zod.pipe.js';
import type { OwnerRow } from '../owner/owner-sessions.js';
import { CurrentOwner, OwnerGuard } from '../owner/owner.guard.js';
import {
  CurrentStore,
  CurrentStoreRole,
  StoreMemberGuard,
  StoreOwnerOnlyGuard,
  type StoreRow,
} from '../owner-stores/store-member.guard.js';
import { customerListQuery, type CustomerListQuery } from './customer-query.js';
import { OwnerCustomersService } from './owner-customers.service.js';

const mergeBody = z.object({ into: z.uuid(), from: z.array(z.uuid()).min(1).max(20) });
const splitBody = z.object({ store_customer_id: z.uuid() });
const joinBody = z.object({ store_ids: z.array(z.uuid()).min(2).max(50) });

function sendCsv(res: Response, name: string, body: string) {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
  return body;
}

/** The customer book in the owner portal (app.restrovia.in/api/owner/...). */
@Controller('api/owner')
@UseGuards(OwnerGuard)
export class OwnerCustomersController {
  constructor(private readonly customers: OwnerCustomersService) {}

  @Get('stores/:storeId/customers')
  @UseGuards(StoreMemberGuard)
  storeList(
    @CurrentStore() store: StoreRow,
    @CurrentStoreRole() role: StoreMemberRole,
    @Query(new ZodPipe(customerListQuery)) q: CustomerListQuery,
  ) {
    return this.customers.storeList(store, role, q);
  }

  @Get('stores/:storeId/customers.csv')
  @UseGuards(StoreMemberGuard, StoreOwnerOnlyGuard)
  async storeCsv(
    @CurrentStore() store: StoreRow,
    @CurrentOwner() owner: OwnerRow,
    @Res({ passthrough: true }) res: Response,
  ) {
    return sendCsv(res, 'customers.csv', await this.customers.storeCsv(store, owner.id));
  }

  @Get('stores/:storeId/customers/:customerId')
  @UseGuards(StoreMemberGuard)
  storeDetail(
    @CurrentStore() store: StoreRow,
    @CurrentStoreRole() role: StoreMemberRole,
    @CurrentOwner() owner: OwnerRow,
    @Param('customerId', new ParseUUIDPipe()) customerId: string,
  ) {
    return this.customers.storeDetail(store, role, owner.id, customerId);
  }

  @Post('stores/:storeId/customers/:customerId/erase')
  @HttpCode(200)
  @UseGuards(StoreMemberGuard, StoreOwnerOnlyGuard)
  erase(
    @CurrentStore() store: StoreRow,
    @CurrentOwner() owner: OwnerRow,
    @Param('customerId', new ParseUUIDPipe()) customerId: string,
  ) {
    return this.customers.erase(store, owner.id, customerId);
  }

  @Post('stores/:storeId/brand/leave')
  @HttpCode(200)
  @UseGuards(StoreMemberGuard, StoreOwnerOnlyGuard)
  leave(@CurrentStore() store: StoreRow, @CurrentOwner() owner: OwnerRow) {
    return this.customers.leave(store, owner.id);
  }

  @Get('brands')
  brands(@CurrentOwner() owner: OwnerRow) {
    return this.customers.brands(owner.id);
  }

  @Post('brands/join')
  @HttpCode(200)
  join(
    @CurrentOwner() owner: OwnerRow,
    @Body(new ZodPipe(joinBody)) body: z.infer<typeof joinBody>,
  ) {
    return this.customers.join(owner.id, body.store_ids);
  }

  @Get('brands/:brandId/customers')
  brandList(
    @CurrentOwner() owner: OwnerRow,
    @Param('brandId', new ParseUUIDPipe()) brandId: string,
    @Query(new ZodPipe(customerListQuery)) q: CustomerListQuery,
  ) {
    return this.customers.brandList(owner.id, brandId, q);
  }

  @Get('brands/:brandId/customers.csv')
  async brandCsv(
    @CurrentOwner() owner: OwnerRow,
    @Param('brandId', new ParseUUIDPipe()) brandId: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    return sendCsv(
      res,
      'customers-all-outlets.csv',
      await this.customers.brandCsv(owner.id, brandId),
    );
  }

  @Get('brands/:brandId/customers/:profileId')
  brandDetail(
    @CurrentOwner() owner: OwnerRow,
    @Param('brandId', new ParseUUIDPipe()) brandId: string,
    @Param('profileId', new ParseUUIDPipe()) profileId: string,
  ) {
    return this.customers.brandDetail(owner.id, brandId, profileId);
  }

  @Post('brands/:brandId/customers/merge')
  @HttpCode(200)
  merge(
    @CurrentOwner() owner: OwnerRow,
    @Param('brandId', new ParseUUIDPipe()) brandId: string,
    @Body(new ZodPipe(mergeBody)) body: z.infer<typeof mergeBody>,
  ) {
    return this.customers.merge(owner.id, brandId, body.into, body.from);
  }

  @Post('brands/:brandId/customers/split')
  @HttpCode(200)
  split(
    @CurrentOwner() owner: OwnerRow,
    @Param('brandId', new ParseUUIDPipe()) brandId: string,
    @Body(new ZodPipe(splitBody)) body: z.infer<typeof splitBody>,
  ) {
    return this.customers.split(owner.id, brandId, body.store_customer_id);
  }
}
