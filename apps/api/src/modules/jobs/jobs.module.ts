import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AuthModule } from '../auth/auth.module';
import { OrganizationsModule } from '../organizations/organizations.module';
import { JobsController } from './jobs.controller';
import { JobsService } from './jobs.service';

@Module({ imports:[ConfigModule,AuthModule,OrganizationsModule], controllers:[JobsController],providers:[JobsService] })
export class JobsModule {}
