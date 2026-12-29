import { lstat,mkdir,readFile,writeFile } from 'node:fs/promises';
import { isAbsolute,join,relative,resolve } from 'node:path';
import { notificationLabels,notificationTypeSchema } from '@supplygrid/contracts';
import { consumeNotice,finishNoticeMail,prepareNoticeMail,type Database,type Execution } from '@supplygrid/database';
import { loadEvent } from './event-handlers';
import { JobError } from './worker-runtime';

type Message={id:string;to:string;subject:string;text:string};
type Transport=(message:Message)=>Promise<void>;

async function notificationTransport(env:NodeJS.ProcessEnv):Promise<Transport|undefined> {
  const directory=env.NOTIFICATION_MAIL_OUTBOX;
  if (directory) {
    const fromRepo=relative(resolve(__dirname,'../../../../..'),directory);
    if(env.NODE_ENV==='production'||!isAbsolute(directory)||!(isAbsolute(fromRepo)||/^\.\.[\\/]/.test(fromRepo))) {
      throw new Error('Notification test outbox requires an external directory.');
    }
    await mkdir(directory,{mode:0o700,recursive:true});
    const info=await lstat(directory);
    if(!info.isDirectory()||(process.platform!=='win32'&&(info.mode&0o077))) throw new Error('Notification mail outbox is unavailable.');
    return async message=>{
      try { await writeFile(join(directory,`${message.id}.json`),JSON.stringify(message),{flag:'wx',mode:0o600}); }
      catch(error) { if(!(error instanceof Error&&'code'in error&&error.code==='EEXIST')) throw error; }
    };
  }
  if(env.NODE_ENV!=='production'||env.NOTIFICATION_EMAIL_ENABLED!=='yes') return;
  const sender=env.AUTH_MAIL_FROM;
  const keyFile=env.AUTH_BREVO_KEY_FILE;
  if(!sender||!keyFile||!isAbsolute(keyFile)||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(sender)) throw new Error('Notification provider configuration is unavailable.');
  const key=(await readFile(keyFile,'utf8')).trim();
  if(!key||/\s/.test(key)) throw new Error('Notification provider credentials are unavailable.');
  return async message=>{
    const response=await fetch('https://api.brevo.com/v3/smtp/email',{method:'POST',redirect:'error',signal:AbortSignal.timeout(8_000),
      headers:{'api-key':key,'Content-Type':'application/json'},body:JSON.stringify({sender:{email:sender,name:'SupplyGrid'},
        to:[{email:message.to}],subject:message.subject,textContent:message.text,headers:{idempotencyKey:message.id}})});
    if(response.ok){ await response.body?.cancel(); return; }
    if(response.status===400||response.status===409){
      const error:unknown=await response.json().catch(()=>null);
      if(error&&typeof error==='object'&&'code'in error&&error.code==='duplicate_parameter') return;
    } else await response.body?.cancel();
    throw new JobError('resource_unavailable',response.status===429||response.status>=500);
  };
}

export async function notificationHandlers(db:Database,env:NodeJS.ProcessEnv) {
  const transport=await notificationTransport(env);
  return {
    async 'event.notice'(job:Execution) { await loadEvent(db,job); await consumeNotice(db,job); },
    async 'notification.email'(job:Execution) {
      const delivery=await prepareNoticeMail(db,job);
      if(!delivery||!transport){ await finishNoticeMail(db,job,'suppressed'); return; }
      const type=notificationTypeSchema.safeParse(delivery.type);
      if(!type.success) throw new JobError('invalid_input');
      const subject=notificationLabels[type.data];
      try { await transport({id:delivery.id,to:delivery.email,subject,text:`${subject}. Open your SupplyGrid workspace to review this notice.`}); }
      catch(error) {
        if(job.attempt<5&&(!(error instanceof JobError)||error.retry)) throw error;
        await finishNoticeMail(db,job,'failed');
        return;
      }
      await finishNoticeMail(db,job,'accepted');
    },
  };
}
