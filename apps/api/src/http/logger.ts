import type { LoggerService } from '@nestjs/common';
import pino from 'pino';

export const logger = pino({ base: { service: 'supplygrid-api' } });

// Nest can supply exception messages or stacks to any logger method.
// Keep lifecycle severity while excluding the framework's raw arguments.
export class ApplicationLogger implements LoggerService {
  log() { logger.info({ event: 'framework.info' }); }
  warn() { logger.warn({ event: 'framework.warning' }); }
  error() { logger.error({ event: 'framework.error' }); }
}
