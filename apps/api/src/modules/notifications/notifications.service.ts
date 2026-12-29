import { Injectable,type OnModuleDestroy } from '@nestjs/common';
import { notificationCountSchema,notificationListSchema,notificationPreferencesSchema,notificationReadResultSchema,
  type NotificationFilter,type NotificationPreferenceChange } from '@supplygrid/contracts';
import { notificationInbox,notificationPreferences,type TenantTransaction } from '@supplygrid/database';
import { PublicApiException } from '../../http/boundary';
import type { AccountRequest } from '../auth/account-session.guard';
import { TenantGuard } from '../organizations/tenant.guard';

type Session=AccountRequest['accountSession'];
@Injectable()
export class NotificationsService implements OnModuleDestroy {
  closeRealtime?:()=>void;
  constructor(private readonly tenant:TenantGuard) {}
  onModuleDestroy() { this.closeRealtime?.(); }

  private async run<T>(org:string,session:Session,write:boolean,work:(scope:TenantTransaction)=>Promise<T>) {
    if (!session) throw new PublicApiException('UNAUTHENTICATED','Sign in to continue.');
    return this.forSession(org,session.current.session.id,write,work);
  }

  private async forSession<T>(org:string,sessionId:string,write:boolean,work:(scope:TenantTransaction)=>Promise<T>) {
    try { return await this.tenant.run(org,sessionId,write?'write':'read',work); }
    catch(error) {
      const cause=error instanceof Error&&error.cause?error.cause:error;
      const code=cause&&typeof cause==='object'&&'code'in cause?cause.code:undefined;
      if(code==='SG404') throw new PublicApiException('NOT_FOUND','The notification is unavailable.');
      if(code==='SG422') throw new PublicApiException('DOMAIN_INPUT_ERROR','This notification preference cannot be changed.');
      throw error;
    }
  }

  async list(org:string,session:Session,query:NotificationFilter) {
    return notificationListSchema.parse(await this.run(org,session,false,scope=>notificationInbox(scope,'list',query.after??null,query.state,query.type??null)));
  }

  async unreadForSession(org:string,sessionId:string) {
    return notificationCountSchema.parse(await this.forSession(org,sessionId,false,scope=>notificationInbox(scope,'count',null,'all',null)));
  }

  async unread(org:string,session:Session) {
    if (!session) throw new PublicApiException('UNAUTHENTICATED','Sign in to continue.');
    return this.unreadForSession(org,session.current.session.id);
  }

  async read(org:string,session:Session,id:string|null) {
    return notificationReadResultSchema.parse(await this.run(org,session,true,scope=>notificationInbox(scope,id?'read':'read-all',id,'all',null)));
  }

  async preferences(org:string,session:Session,input?:NotificationPreferenceChange) {
    return notificationPreferencesSchema.parse(await this.run(org,session,Boolean(input),scope=>notificationPreferences(scope,input)));
  }
}
