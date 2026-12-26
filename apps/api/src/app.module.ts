import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { validateEnvironment } from './config/env.schema';
import { HealthController } from './health/health.controller';
import { DatabaseModule } from './modules/database/database.module';
import { AuthModule } from './modules/auth/auth.module';
import { OrganizationsModule } from './modules/organizations/organizations.module';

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
  ],
  controllers: [HealthController],
})
export class AppModule {}
