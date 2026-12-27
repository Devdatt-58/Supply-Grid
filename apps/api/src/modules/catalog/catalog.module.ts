import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AuthModule } from '../auth/auth.module';
import { AuthorizationModule } from '../authorization/authorization.module';
import { PermissionGuard } from '../authorization/permission.guard';
import { OrganizationsModule } from '../organizations/organizations.module';
import { CatalogController } from './catalog.controller';
import { CatalogService } from './catalog.service';
import { ProductsController } from './products.controller';
import { ProductsService } from './products.service';

@Module({
  imports: [ConfigModule, AuthModule, AuthorizationModule, OrganizationsModule],
  controllers: [CatalogController, ProductsController],
  providers: [CatalogService, ProductsService, PermissionGuard],
})
export class CatalogModule {}
