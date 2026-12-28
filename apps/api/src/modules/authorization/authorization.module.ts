import { Module } from '@nestjs/common';
import { AuthorizationService } from './authorization.service';
import { WarehouseAccessPolicy } from './warehouse-access.policy';

@Module({ providers: [AuthorizationService, WarehouseAccessPolicy], exports: [AuthorizationService, WarehouseAccessPolicy] })
export class AuthorizationModule {}
