import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { validateEnvironment } from './config/env.schema';

@Module({
  imports: [
    ConfigModule.forRoot({
      envFilePath: '.env',
      skipProcessEnv: true,
      validate: validateEnvironment,
    }),
  ],
})
export class AppModule {}
