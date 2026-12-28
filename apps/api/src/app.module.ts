import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { validateEnvironment } from './config/env.schema';
import { HealthController } from './health/health.controller';
import { DatabaseModule } from './modules/database/database.module';
import { AuthModule } from './modules/auth/auth.module';
import { OrganizationsModule } from './modules/organizations/organizations.module';
import { EmployeesModule } from './modules/employees/employees.module';
import { CatalogModule } from './modules/catalog/catalog.module';
import { WarehousesModule } from './modules/warehouses/warehouses.module';
import { InventoryModule } from './modules/inventory/inventory.module';
import { CommercialModule } from './modules/commercial/commercial.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      envFilePath: '.env',
      skipProcessEnv: true,
      validate: validateEnvironment,
    }),
    DatabaseModule,
    AuthModule,
    OrganizationsModule,
    EmployeesModule,
    CatalogModule,
    WarehousesModule,
    InventoryModule,
    CommercialModule,
  ],
  controllers: [HealthController],
})
export class AppModule {}
