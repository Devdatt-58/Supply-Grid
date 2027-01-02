import { Body, Controller, Get, Header, Headers, HttpCode, Param, Post, Put, Query, Req, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { actionCenterQuery, analyticsQuery, analyticsReport, analyticsExport, recommendationCommand, recommendationCommandSchemas,
  confirmImportJobSchema, createUploadSchema, exportJobSchema, fileLimits, importPreviewJobSchema,
  forecastQuerySchema, forecastRequestSchema, historicalPreviewSchema,
  decisionDetailQuerySchema, decisionPolicySchema, decisionQuerySchema, intelligenceScopeSchema,
  jobKeySchema,jobListQuerySchema,jobReplaySchema,organizationIdSchema, requestIdSchema,
  type ConfirmImportJob,type CreateUpload,type ExportJob,type ImportPreviewJob } from '@supplygrid/contracts';
import { ZodValidationPipe } from '../../http/boundary';
import { AccountSessionGuard, type AccountRequest } from '../auth/account-session.guard';
import { JobsService } from './jobs.service';

const uuid=new ZodValidationPipe(organizationIdSchema);
const requestId=(request: AccountRequest)=>requestIdSchema.parse(request.res?.locals.requestId);
const keyPipe=new ZodValidationPipe(jobKeySchema);
const listQuery=new ZodValidationPipe(jobListQuerySchema);
const centerQuery=new ZodValidationPipe(actionCenterQuery);
const legacyDecisionQuery=new ZodValidationPipe(decisionQuerySchema);
const legacyDetailQuery=new ZodValidationPipe(decisionDetailQuerySchema);
const commandName=new ZodValidationPipe(recommendationCommand);
const analyticsFilters=new ZodValidationPipe(analyticsQuery);
const reportName=new ZodValidationPipe(analyticsReport);

@Controller('organizations/:orgId')
@UseGuards(AccountSessionGuard)
export class JobsController {
  constructor(private readonly jobs: JobsService) {}

  @Post('files/uploads')
  create(@Req() req: AccountRequest,@Param('orgId',uuid) org: string,
    @Body(new ZodValidationPipe(createUploadSchema)) input: CreateUpload) {
    return this.jobs.createFile(req.accountSession,org,input);
  }

  @Post('files/:id/complete')
  @HttpCode(200)
  @UseInterceptors(FileInterceptor('file',{limits:{files:1,fileSize:fileLimits.importBytes,fields:0,parts:1}}))
  upload(@Req() req: AccountRequest,@Param('orgId',uuid) org: string,@Param('id',uuid) id: string,
    @UploadedFile() file: {buffer:Buffer}|undefined) {
    return this.jobs.upload(req.accountSession,org,id,file?.buffer);
  }

  @Get('files/:id/download')
  @Header('Cache-Control','no-store')
  download(@Req() req: AccountRequest,@Param('orgId',uuid) org: string,@Param('id',uuid) id: string) {
    return this.jobs.download(req.accountSession,org,id);
  }

  @Post('imports/preview-jobs')
  @HttpCode(202)
  preview(@Req() req: AccountRequest,@Param('orgId',uuid) org: string,@Headers('idempotency-key') raw: string|undefined,
    @Body(new ZodValidationPipe(importPreviewJobSchema)) input: ImportPreviewJob) {
    return this.jobs.enqueue(req.accountSession,org,'catalog.preview',keyPipe.transform(raw),requestId(req),input,input.fileId);
  }

  @Post('imports/confirmation-jobs')
  @HttpCode(202)
  confirm(@Req() req: AccountRequest,@Param('orgId',uuid) org: string,
    @Body(new ZodValidationPipe(confirmImportJobSchema)) input: ConfirmImportJob) {
    return this.jobs.enqueue(req.accountSession,org,'catalog.import',input.previewJobId,requestId(req),input);
  }

  @Post('imports/demand-preview-jobs')
  @HttpCode(202)
  demandPreview(@Req() req: AccountRequest, @Param('orgId',uuid) org: string,
    @Headers('idempotency-key') raw: string | undefined,
    @Body(new ZodValidationPipe(historicalPreviewSchema)) input: ReturnType<typeof historicalPreviewSchema.parse>) {
    return this.jobs.intelligence(req.accountSession, org, 'demand.preview', keyPipe.transform(raw), requestId(req), input);
  }

  @Post('imports/demand-confirmation-jobs')
  @HttpCode(202)
  demandConfirm(@Req() req: AccountRequest, @Param('orgId',uuid) org: string,
    @Body(new ZodValidationPipe(confirmImportJobSchema)) input: ConfirmImportJob) {
    return this.jobs.intelligence(req.accountSession, org, 'demand.import', input.previewJobId, requestId(req), input);
  }

  @Post('forecast-runs')
  @HttpCode(202)
  runForecast(@Req() req: AccountRequest, @Param('orgId',uuid) org: string,
    @Headers('idempotency-key') raw: string | undefined,
    @Body(new ZodValidationPipe(forecastRequestSchema)) input: ReturnType<typeof forecastRequestSchema.parse>) {
    return this.jobs.intelligence(req.accountSession, org, 'forecast.run', keyPipe.transform(raw), requestId(req), input);
  }

  @Get(['forecasts', 'demand-history'])
  @Header('Cache-Control','no-store')
  forecast(@Req() req: AccountRequest, @Param('orgId',uuid) org: string,
    @Query(new ZodValidationPipe(forecastQuerySchema)) input: ReturnType<typeof forecastQuerySchema.parse>) {
    return this.jobs.forecast(req.accountSession, org, input.warehouseId, input.variantId, input.horizon ?? 30, input.runId ?? null);
  }

  @Post('recommendation-runs')
  @HttpCode(202)
  runRecommendations(@Req() req: AccountRequest, @Param('orgId',uuid) org: string,
    @Headers('idempotency-key') raw: string | undefined,
    @Body(new ZodValidationPipe(intelligenceScopeSchema)) input: ReturnType<typeof intelligenceScopeSchema.parse>) {
    return this.jobs.intelligence(req.accountSession, org, 'recommendation.run', keyPipe.transform(raw), requestId(req), input);
  }

  @Get('recommendations')
  @Header('Cache-Control','no-store')
  decisions(@Req() req: AccountRequest, @Param('orgId',uuid) org: string,
    @Query() query: Record<string, unknown>) {
    if (query.variantId !== undefined) {
      const input = legacyDecisionQuery.transform(query);
      return this.jobs.decisions(req.accountSession, org, input.warehouseId, input.variantId, null, input.history === 'true');
    }
    return this.jobs.actionCenter(req.accountSession, org, centerQuery.transform(query), false);
  }

  @Get('recommendations/summary')
  @Header('Cache-Control','no-store')
  decisionSummary(@Req() req: AccountRequest, @Param('orgId',uuid) org: string, @Query() query: Record<string, unknown>) {
    if (query.variantId !== undefined) {
      const input = legacyDecisionQuery.transform(query);
      return this.jobs.decisions(req.accountSession, org, input.warehouseId, input.variantId, null, input.history === 'true');
    }
    return this.jobs.actionCenter(req.accountSession, org, centerQuery.transform(query), true);
  }

  @Get('recommendations/:id')
  @Header('Cache-Control','no-store')
  decision(@Req() req: AccountRequest, @Param('orgId',uuid) org: string, @Param('id',uuid) id: string,
    @Query() query: Record<string, unknown>) {
    if (query.warehouseId !== undefined) {
      const input = legacyDetailQuery.transform(query);
      return this.jobs.decisions(req.accountSession, org, input.warehouseId, input.variantId ?? null, id, true);
    }
    return this.jobs.recommendation(req.accountSession, org, id, false);
  }

  @Get('recommendations/:id/outcome')
  @Header('Cache-Control','no-store')
  outcome(@Req() req: AccountRequest, @Param('orgId',uuid) org: string, @Param('id',uuid) id: string) {
    return this.jobs.recommendation(req.accountSession, org, id, true);
  }

  @Post('recommendations/:id/:action')
  @Header('Cache-Control','no-store')
  @HttpCode(200)
  review(@Req() req: AccountRequest, @Param('orgId',uuid) org: string, @Param('id',uuid) id: string,
    @Param('action',commandName) action: ReturnType<typeof recommendationCommand.parse>, @Body() body: unknown) {
    const input = new ZodValidationPipe(recommendationCommandSchemas[action]).transform(body);
    return this.jobs.review(req.accountSession, org, id, action, input, requestId(req));
  }

  @Put('recommendation-policies')
  policy(@Req() req: AccountRequest, @Param('orgId',uuid) org: string,
    @Body(new ZodValidationPipe(decisionPolicySchema)) input: ReturnType<typeof decisionPolicySchema.parse>) {
    return this.jobs.policy(req.accountSession, org, input);
  }

  @Post('exports/jobs')
  @HttpCode(202)
  export(@Req() req: AccountRequest,@Param('orgId',uuid) org: string,@Headers('idempotency-key') raw: string|undefined,
    @Body(new ZodValidationPipe(exportJobSchema)) input: ExportJob) {
    return this.jobs.enqueue(req.accountSession,org,'catalog.export',keyPipe.transform(raw),requestId(req),input);
  }

  @Get('dashboard/overview')
  @Header('Cache-Control','no-store')
  dashboard(@Req() req: AccountRequest,@Param('orgId',uuid) org: string,
    @Query(analyticsFilters) input: ReturnType<typeof analyticsQuery.parse>) {
    return this.jobs.analytics(req.accountSession,org,'dashboard',input);
  }

  @Get('analytics/:report')
  @Header('Cache-Control','no-store')
  analytics(@Req() req: AccountRequest,@Param('orgId',uuid) org: string,
    @Param('report',reportName) report: ReturnType<typeof analyticsReport.parse>,
    @Query(analyticsFilters) input: ReturnType<typeof analyticsQuery.parse>) {
    return this.jobs.analytics(req.accountSession,org,report,input);
  }

  @Post('reports/exports')
  @HttpCode(202)
  @Header('Cache-Control','no-store')
  reportExport(@Req() req: AccountRequest,@Param('orgId',uuid) org: string,@Headers('idempotency-key') raw: string|undefined,
    @Body(new ZodValidationPipe(analyticsExport)) input: ReturnType<typeof analyticsExport.parse>) {
    return this.jobs.reportExport(req.accountSession,org,input,keyPipe.transform(raw),requestId(req));
  }

  @Get('reports/exports')
  @Header('Cache-Control','no-store')
  reportExports(@Req() req: AccountRequest,@Param('orgId',uuid) org: string,@Query(listQuery) query: { after?: string }) {
    return this.jobs.list(req.accountSession,org,query.after,'report.export');
  }

  @Get('exports/:id')
  @Header('Cache-Control','no-store')
  exportStatus(@Req() req: AccountRequest,@Param('orgId',uuid) org: string,@Param('id',uuid) id: string) {
    return this.jobs.exportStatus(req.accountSession,org,id);
  }

  @Get('exports')
  @Header('Cache-Control','no-store')
  exports(@Req() req: AccountRequest,@Param('orgId',uuid) org: string,@Query(listQuery) query: { after?: string }) {
    return this.jobs.list(req.accountSession,org,query.after,'catalog.export');
  }

  @Get('jobs')
  @Header('Cache-Control','no-store')
  list(@Req() req: AccountRequest,@Param('orgId',uuid) org: string,@Query(listQuery) query: { after?: string }) {
    return this.jobs.list(req.accountSession,org,query.after);
  }

  @Get('jobs/:id')
  @Header('Cache-Control','no-store')
  status(@Req() req: AccountRequest,@Param('orgId',uuid) org: string,@Param('id',uuid) id: string) {
    return this.jobs.status(req.accountSession,org,id);
  }

  @Post('jobs/:id/replay')
  @HttpCode(202)
  replay(@Req() req: AccountRequest,@Param('orgId',uuid) org: string,@Param('id',uuid) id: string,
    @Body(new ZodValidationPipe(jobReplaySchema)) input: { generation:number }) {
    return this.jobs.replay(req.accountSession,org,id,input.generation,requestId(req));
  }
}
