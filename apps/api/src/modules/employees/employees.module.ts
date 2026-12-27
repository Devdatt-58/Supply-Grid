import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AuthModule } from '../auth/auth.module';
import { AuthorizationModule } from '../authorization/authorization.module';
import { PermissionGuard } from '../authorization/permission.guard';
import { DatabaseModule } from '../database/database.module';
import { OrganizationsModule } from '../organizations/organizations.module';
import { EmployeesController, InvitationAcceptanceController } from './employees.controller';
import { EmployeesService } from './employees.service';

@Module({
  imports: [ConfigModule, AuthModule, AuthorizationModule, DatabaseModule, OrganizationsModule],
  controllers: [EmployeesController, InvitationAcceptanceController],
  providers: [EmployeesService, PermissionGuard],
})
export class EmployeesModule {}
