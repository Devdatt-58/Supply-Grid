import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AuthModule } from '../auth/auth.module';
import { AuthorizationModule } from '../authorization/authorization.module';
import { DatabaseModule } from '../database/database.module';
import { OrganizationsController } from './organizations.controller';
import { OrganizationsService } from './organizations.service';
import { TenantGuard } from './tenant.guard';

@Module({
  imports: [ConfigModule, AuthModule, AuthorizationModule, DatabaseModule],
  controllers: [OrganizationsController],
  providers: [OrganizationsService, TenantGuard],
  exports: [TenantGuard],
})
export class OrganizationsModule {}
