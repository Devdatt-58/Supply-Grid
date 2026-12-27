import {
  BadRequestException,
  Catch,
  HttpException,
  SetMetadata,
  type ArgumentsHost,
  type CallHandler,
  type ExceptionFilter,
  type ExecutionContext,
  type NestInterceptor,
  type PipeTransform,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  requestIdHeader,
  requestIdSchema,
  errorStatuses,
  type ApiErrorCode,
  type ApiErrorEnvelope,
  type Pagination,
} from '@supplygrid/contracts';
import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { map } from 'rxjs';
import { logger } from './logger';

const nativeResponse = Symbol('nativeResponse');
export const NativeResponse = () => SetMetadata(nativeResponse, true);

type RequestState = { requestId: string; operation?: string; errorCode?: ApiErrorCode };
type BoundaryResponse = Response<unknown, RequestState>;

export function requestContext(req: Request, res: BoundaryResponse, next: NextFunction) {
  // Use server-generated correlation IDs at boundaries that handle secrets or uploaded catalog data.
  const protectedInput = /^\/api\/v1\/(?:invitations\/accept\/?$|organizations\/[^/]+\/imports(?:\/|$))/i.test(req.path);
  const supplied = requestIdSchema.safeParse(protectedInput ? undefined : req.headers[requestIdHeader]);
  const requestId = supplied.success ? supplied.data : `req_${randomUUID()}`;
  res.locals.requestId = requestId;
  res.setHeader(requestIdHeader, requestId);
  const start = performance.now();
  let logged = false;
  function log(event: 'request.completed' | 'request.aborted') {
    if (logged) return;
    logged = true;
    logger.info({
      event,
      requestId,
      method: req.method,
      operation: res.locals.operation,
      status: res.headersSent ? res.statusCode : undefined,
      durationMs: Math.round(performance.now() - start),
      errorCode: res.locals.errorCode,
    });
  }
  res.once('finish', () => log('request.completed'));
  res.once('close', () => log(res.writableFinished ? 'request.completed' : 'request.aborted'));
  next();
}

export class ZodValidationPipe<T> implements PipeTransform<unknown, T> {
  constructor(private readonly schema: {
    safeParse(value: unknown): { success: true; data: T } | { success: false };
  }) {}

  transform(value: unknown): T {
    const result = this.schema.safeParse(value);
    if (!result.success) throw new BadRequestException();
    return result.data;
  }
}

const publicErrors: Partial<Record<number, readonly [ApiErrorCode, string]>> = {
  400: ['VALIDATION_ERROR', 'The request is invalid.'],
  401: ['UNAUTHENTICATED', 'Authentication is required.'],
  403: ['FORBIDDEN', 'This action is not allowed.'],
  404: ['NOT_FOUND', 'The requested resource was not found.'],
  409: ['CONFLICT', 'The request conflicts with the current state.'],
  413: ['VALIDATION_ERROR', 'The request body is too large.'],
  415: ['VALIDATION_ERROR', 'The request media type is unsupported.'],
  422: ['DOMAIN_INPUT_ERROR', 'The request could not be processed.'],
  429: ['RATE_LIMITED', 'Too many requests.'],
  500: ['INTERNAL_ERROR', 'An unexpected error occurred.'],
  503: ['SERVICE_UNAVAILABLE', 'The service is unavailable.'],
};

export class ReadinessUnavailable extends HttpException {
  constructor() {
    super({ status: 'unavailable' }, 503);
  }
}

export class PublicApiException extends HttpException {
  constructor(readonly publicCode: ApiErrorCode, readonly publicMessage: string) {
    super(publicMessage, errorStatuses[publicCode]);
  }
}

export class PaginatedResponse<T> {
  constructor(readonly data: T[], readonly pagination: Pagination) {}
}

@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost) {
    const response = host.switchToHttp().getResponse<BoundaryResponse>();
    const requestedStatus = exception instanceof HttpException ? exception.getStatus() : 500;
    const status = Object.hasOwn(publicErrors, requestedStatus) ? requestedStatus : 500;
    const [code, message] = exception instanceof PublicApiException
      ? [exception.publicCode, exception.publicMessage]
      : publicErrors[status] ?? ['INTERNAL_ERROR', 'An unexpected error occurred.'];
    response.locals.errorCode = code;
    if (response.headersSent) {
      response.end();
      return;
    }
    if (exception instanceof ReadinessUnavailable) {
      response.setHeader('Cache-Control', 'no-store');
      response.status(503).json({ status: 'unavailable' });
      return;
    }
    const requestId = response.locals.requestId ?? `req_${randomUUID()}`;
    response.setHeader(requestIdHeader, requestId);
    const body: ApiErrorEnvelope = { success: false, error: { code, message, details: {} }, requestId };
    response.status(status).json(body);
  }
}

export class ApiResponseInterceptor implements NestInterceptor {
  constructor(private readonly reflector: Reflector) {}

  intercept(context: ExecutionContext, next: CallHandler<unknown>) {
    const response = context.switchToHttp().getResponse<BoundaryResponse>();
    response.locals.operation = `${context.getClass().name}.${context.getHandler().name}`;
    const native = this.reflector.getAllAndOverride<boolean>(nativeResponse, [
      context.getHandler(),
      context.getClass(),
    ]);
    return next.handle().pipe(map((data) => {
      if (native || response.statusCode === 204 || response.headersSent) return data;
      if (data instanceof PaginatedResponse) {
        return { success: true, data: data.data, pagination: data.pagination, requestId: response.locals.requestId };
      }
      return { success: true, data: data ?? null, requestId: response.locals.requestId };
    }));
  }
}
