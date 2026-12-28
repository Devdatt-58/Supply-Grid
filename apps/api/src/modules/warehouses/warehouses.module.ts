import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AuthModule } from '../auth/auth.module';
import { AuthorizationModule } from '../authorization/authorization.module';
import { PermissionGuard } from '../authorization/permission.guard';
import { OrganizationsModule } from '../organizations/organizations.module';
import { WarehousesController } from './warehouses.controller';
import { WarehousesService } from './warehouses.service';

@Module({
  imports: [ConfigModule, AuthModule, AuthorizationModule, OrganizationsModule],
  controllers: [WarehousesController],
  providers: [WarehousesService, PermissionGuard],
})
export class WarehousesModule {}
