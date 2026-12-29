import type { Server as HttpServer } from 'node:http';
import { Server,type Socket } from 'socket.io';
import { realtimeHandshakeSchema,realtimeHintSchema } from '@supplygrid/contracts';
import { realtimeState } from '@supplygrid/database';
import { AccountSessionService } from '../auth/account-session.service';
import { TenantGuard } from '../organizations/tenant.guard';

type Scope=NonNullable<Awaited<ReturnType<typeof realtimeState>>>;
type Connection={organizationId:string;sessionId:string;state:Scope};
const maximumSockets=80;

export function createRealtimeGateway(server:HttpServer,origin:string,sessions:AccountSessionService,tenant:TenantGuard) {
  const publicHost=new URL(origin).host;
  const io=new Server(server,{path:'/api/realtime/socket.io',serveClient:false,connectTimeout:5_000,maxHttpBufferSize:4_096,
    allowRequest:(request,accept)=>accept(null, request.headers.origin===origin ||
      (!request.headers.origin&&request.headers.host===publicHost))});
  const sockets=new Map<Socket,Connection>();
  let connecting=0;
  let ticking=false;

  async function authorize(socket:Socket,organizationId:string,sessionId?:string) {
    const {current}=await sessions.requireHeaders(socket.request.headers);
    if(sessionId&&current.session.id!==sessionId) throw new Error('Session changed.');
    const state=await tenant.run(organizationId,current.session.id,'read',realtimeState);
    if(!state) throw new Error('Workspace unavailable.');
    return {organizationId,sessionId:current.session.id,state};
  }

  function rooms(socket:Socket,connection:Connection) {
    const root=`tenant:${connection.organizationId}`;
    const allowed=new Set([root,...connection.state.warehouses.map(id=>`${root}:warehouse:${id}`)]);
    for(const room of socket.rooms){ if(room!==socket.id&&!allowed.has(room)) void socket.leave(room); }
    void socket.join([...allowed]);
  }

  io.use(async (socket,next)=>{
    const input=realtimeHandshakeSchema.safeParse(socket.handshake.auth);
    if(!input.success||connecting+sockets.size>=maximumSockets){next(new Error('Workspace unavailable.'));return;}
    connecting++;
    try { socket.data.connection=await authorize(socket,input.data.organizationId);next(); }
    catch { next(new Error('Workspace unavailable.')); }
    finally { connecting--; }
  });

  io.on('connection',socket=>{
    const connection=socket.data.connection as Connection;
    sockets.set(socket,connection);
    rooms(socket,connection);
    socket.on('disconnect',()=>sockets.delete(socket));
    // The initial workspace handshake is the only client subscription surface.
    socket.onAny(()=>socket.disconnect(true));
  });

  async function poll(socket:Socket,previous:Connection) {
    try {
      const next=await authorize(socket,previous.organizationId,previous.sessionId);
      if(!socket.connected) return;
      sockets.set(socket,next);
      rooms(socket,next);
      for(const [category,cursor] of Object.entries(next.state.hints)){
        if(cursor===previous.state.hints[category]) continue;
        const hint=realtimeHintSchema.safeParse({category});
        if(hint.success) socket.emit('invalidate',hint.data);
      }
    } catch { socket.disconnect(true); }
  }

  const interval=setInterval(()=>{
    if(ticking||sockets.size===0) return;
    ticking=true;
    void (async()=>{
      const entries=[...sockets];
      for(let offset=0;offset<entries.length;offset+=4){
        await Promise.all(entries.slice(offset,offset+4).map(([socket,connection])=>poll(socket,connection)));
      }
    })().finally(()=>{ticking=false;});
  },4_000);
  interval.unref();

  return { close() { clearInterval(interval);io.disconnectSockets(true);io.engine.close(); } };
}
