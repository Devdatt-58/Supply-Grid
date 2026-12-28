import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AuthModule } from '../auth/auth.module';
import { AuthorizationModule } from '../authorization/authorization.module';
import { PermissionGuard } from '../authorization/permission.guard';
import { OrganizationsModule } from '../organizations/organizations.module';
import { CommercialService } from './commercial.service';
import { SuppliersController } from './suppliers.controller';
import { ProcurementController } from './procurement.controller';
import { CustomersController } from './customers.controller';
import { SalesController } from './sales.controller';
import { TransfersController } from './transfers.controller';

@Module({
  imports: [ConfigModule, AuthModule, AuthorizationModule, OrganizationsModule],
  controllers: [SuppliersController, ProcurementController, CustomersController, SalesController, TransfersController],
  providers: [CommercialService, PermissionGuard],
})
export class CommercialModule {}
