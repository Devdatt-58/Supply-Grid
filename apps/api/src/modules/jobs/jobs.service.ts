import { Injectable, type OnApplicationShutdown } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { actionCenterDetail, actionCenterPage, actionCenterSummary, analyticsResult, dashboardResult, recommendationCommandResult, recommendationOutcome,
  fileReferenceSchema, jobStatusSchema, storedAssetSchema, type CreateUpload, forecastViewSchema, decisionViewSchema, type decisionPolicySchema } from '@supplygrid/contracts';
import { accessFile, createUpload, readJobs, replayJob, submitJob, submitIntelligence, readForecast, readDecisions, saveDecisionPolicy,
  readActionCenter, readRecommendation, reviewRecommendation, readAnalytics, submitReport, type TenantTransaction } from '@supplygrid/database';
import type { ApiEnvironment } from '../../config/env.schema';
import { PublicApiException } from '../../http/boundary';
import { InvalidStoredCsv, PrivateStorage } from '../../infrastructure/storage/private-storage';
import type { AccountRequest } from '../auth/account-session.guard';
import { TenantGuard } from '../organizations/tenant.guard';

type Session = AccountRequest['accountSession'];

@Injectable()
export class JobsService implements OnApplicationShutdown {
  private readonly storage?: PrivateStorage;
  constructor(private readonly tenant: TenantGuard,config: ConfigService<ApiEnvironment>) {
    const storage = config.get('STORAGE',{ infer:true });
    if (storage) this.storage = new PrivateStorage(storage);
  }

  onApplicationShutdown() { this.storage?.close(); }

  private async run<T>(session: Session,org: string,mode: 'read'|'write',operation: (scope: TenantTransaction) => Promise<T>) {
    if (!session) throw new PublicApiException('UNAUTHENTICATED','Sign in to continue.');
    try {
      return await this.tenant.run(org,session.current.session.id,mode,operation);
    } catch (error) {
      const cause = error instanceof Error && error.cause ? error.cause : error;
      const code = cause && typeof cause==='object' && 'code' in cause ? cause.code : undefined;
      if (code==='SG403') throw new PublicApiException('FORBIDDEN','This job action is unavailable.');
      if (code==='SG404') throw new PublicApiException('NOT_FOUND','This job or file is unavailable.');
      if (code==='SG409') throw new PublicApiException('CONFLICT','The current job or file state prevents this action.');
      if (code==='SG429') throw new PublicApiException('RATE_LIMITED','The active file or job limit was reached.');
      if (code==='SG422') throw new PublicApiException('DOMAIN_INPUT_ERROR','Check the job or file details.');
      throw error;
    }
  }

  private requireStorage() {
    if (!this.storage) throw new PublicApiException('SERVICE_UNAVAILABLE','Private file processing is unavailable.');
    return this.storage;
  }

  async createFile(session: Session,org: string,input: CreateUpload) {
    this.requireStorage();
    return fileReferenceSchema.parse(await this.run(session,org,'write',(scope)=>createUpload(scope,input)));
  }

  async upload(session: Session,org: string,id: string,bytes: Buffer | undefined) {
    const storage = this.requireStorage();
    if (!bytes) throw new PublicApiException('VALIDATION_ERROR','Choose a CSV file.');
    const asset=storedAssetSchema.parse(await this.run(session,org,'read',(scope)=>accessFile(scope,id,'put')));
    try {
      await storage.put(asset,bytes);
    } catch (error) {
      if (error instanceof InvalidStoredCsv) throw new PublicApiException('DOMAIN_INPUT_ERROR','The file size or checksum does not match.');
      throw new PublicApiException('SERVICE_UNAVAILABLE','Private storage is temporarily unavailable.');
    }
    const complete = await this.run(session,org,'write',(scope)=>accessFile(scope,id,'complete'));
    return storedAssetSchema.omit({key:true}).strip().parse(complete);
  }

  async download(session: Session,org: string,id: string) {
    const storage=this.requireStorage();
    const asset=storedAssetSchema.parse(await this.run(session,org,'read',(scope)=>accessFile(scope,id,'download')));
    try { return await storage.download(asset.key,asset.name); }
    catch { throw new PublicApiException('SERVICE_UNAVAILABLE','Private storage is temporarily unavailable.'); }
  }

  async enqueue(session: Session,org: string,type: 'catalog.preview'|'catalog.import'|'catalog.export',key: string,requestId: string,
    payload: object,fileId?: string) {
    this.requireStorage();
    return jobStatusSchema.parse(await this.run(session,org,'write',async (scope)=>{
      if (fileId) await accessFile(scope,fileId,'preview');
      if (type === 'catalog.import') {
        const [preview] = await readJobs(scope,key,null,'catalog.preview');
        if (!preview || jobStatusSchema.parse(preview).result?.ready !== true) {
          throw new PublicApiException('NOT_FOUND','The validated import preview is unavailable.');
        }
      }
      return submitJob(scope,type,key,requestId,payload);
    }));
  }

  async intelligence(session: Session, org: string, type: string, key: string, requestId: string, input: object) {
    if (type.startsWith('demand.')) this.requireStorage();
    return jobStatusSchema.parse(await this.run(session, org, 'write', scope => submitIntelligence(scope, type, key, requestId, input)));
  }

  async forecast(session: Session, org: string, warehouse: string, variant: string, horizon: number, runId: string | null) {
    return forecastViewSchema.parse(await this.run(session, org, 'read', scope => readForecast(scope, warehouse, variant, horizon, runId)));
  }

  async decisions(session: Session, org: string, warehouse: string, variant: string | null, id: string | null, history: boolean) {
    return decisionViewSchema.parse(await this.run(session, org, 'read', scope => readDecisions(scope, warehouse, variant, id, history)));
  }

  async actionCenter(session: Session, org: string, filter: object, summary: boolean) {
    const result = await this.run(session, org, 'read', scope => readActionCenter(scope, filter, summary));
    return (summary ? actionCenterSummary : actionCenterPage).parse(result);
  }

  async recommendation(session: Session, org: string, id: string, outcome: boolean) {
    const { result } = await this.run(session, org, 'read', async scope => ({ result: await readRecommendation(scope, id, outcome) }));
    return (outcome ? recommendationOutcome : actionCenterDetail).parse(result);
  }

  async review(session: Session, org: string, id: string, action: string, input: object, requestId: string) {
    return recommendationCommandResult.parse(await this.run(session, org, 'write', scope =>
      reviewRecommendation(scope, id, action, input, requestId)));
  }

  async policy(session: Session, org: string, input: ReturnType<typeof decisionPolicySchema.parse>) {
    return this.run(session, org, 'write', scope => saveDecisionPolicy(scope, input.warehouseId, input.variantId, input));
  }

  async status(session: Session,org: string,id: string) {
    const [job]=await this.run(session,org,'read',(scope)=>readJobs(scope,id,null,null));
    if (!job) throw new PublicApiException('NOT_FOUND','This job is unavailable.');
    return jobStatusSchema.parse(job);
  }

  async analytics(session: Session, org: string, report: string, input: { page?: number }) {
    const { page, ...filters } = input;
    const value = await this.run(session, org, 'read', scope => readAnalytics(scope, report, filters, page ?? 1));
    return (report === 'dashboard' ? dashboardResult : analyticsResult).parse(value);
  }

  async reportExport(session: Session, org: string, input: object, key: string, requestId: string) {
    this.requireStorage();
    return jobStatusSchema.parse(await this.run(session, org, 'write', scope => submitReport(scope, input, key, requestId)));
  }

  async exportStatus(session: Session, org: string, id: string) {
    const job = await this.status(session, org, id);
    if (job.type !== 'report.export' && job.type !== 'catalog.export') throw new PublicApiException('NOT_FOUND','This export is unavailable.');
    return job;
  }

  async list(session: Session,org: string,after?: string,type?: string) {
    const rows=await this.run(session,org,'read',(scope)=>readJobs(scope,null,after??null,type??null));
    const items=jobStatusSchema.array().parse(rows.slice(0,50));
    return {items,nextCursor:rows.length>items.length ? items.at(-1)?.id??null : null};
  }

  async replay(session: Session,org: string,id: string,generation: number,requestId: string) {
    return jobStatusSchema.parse(await this.run(session,org,'write',(scope)=>replayJob(scope,id,generation,requestId)));
  }
}
