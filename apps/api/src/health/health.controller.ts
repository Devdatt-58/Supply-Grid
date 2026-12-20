import { Controller, Get, Header } from '@nestjs/common';
import { ApiOkResponse, ApiServiceUnavailableResponse, ApiTags } from '@nestjs/swagger';
import { requestIdHeader, type Liveness } from '@supplygrid/contracts';
import { NativeResponse, ReadinessUnavailable } from '../http/boundary';
import { DatabaseService } from '../modules/database/database.service';

const statusBody = (status: 'ok' | 'unavailable') => ({
  type: 'object',
  required: ['status'],
  additionalProperties: false,
  properties: { status: { type: 'string', enum: [status] } },
});
const requestIdResponseHeader = { [requestIdHeader]: { schema: { type: 'string', maxLength: 64 } } };
const readinessHeaders = {
  ...requestIdResponseHeader,
  'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } },
};

@Controller('health')
@NativeResponse()
@ApiTags('Health')
export class HealthController {
  constructor(private readonly database: DatabaseService) {}

  @Get('live')
  @ApiOkResponse({ description: 'The API process is responding.', schema: statusBody('ok'), headers: requestIdResponseHeader })
  live(): Liveness {
    return { status: 'ok' };
  }

  @Get('ready')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ description: 'The database probe succeeded.', schema: statusBody('ok'), headers: readinessHeaders })
  @ApiServiceUnavailableResponse({
    description: 'The database probe failed.',
    schema: statusBody('unavailable'),
    headers: readinessHeaders,
  })
  async ready(): Promise<Liveness> {
    if (!(await this.database.ready())) {
      throw new ReadinessUnavailable();
    }
    return { status: 'ok' };
  }
}
