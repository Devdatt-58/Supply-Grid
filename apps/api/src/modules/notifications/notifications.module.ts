import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AuthModule } from '../auth/auth.module';
import { OrganizationsModule } from '../organizations/organizations.module';
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';

@Module({ imports:[ConfigModule,AuthModule,OrganizationsModule],controllers:[NotificationsController],providers:[NotificationsService],exports:[NotificationsService] })
export class NotificationsModule {}
