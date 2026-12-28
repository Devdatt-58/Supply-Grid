import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AuthModule } from '../auth/auth.module';
import { AuthorizationModule } from '../authorization/authorization.module';
import { OrganizationsModule } from '../organizations/organizations.module';
import { InventoryController } from './inventory.controller';
import { InventoryService } from './inventory.service';

@Module({
  imports: [ConfigModule, AuthModule, AuthorizationModule, OrganizationsModule],
  controllers: [InventoryController],
  providers: [InventoryService],
})
export class InventoryModule {}
