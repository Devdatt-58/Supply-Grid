CREATE TABLE "notification_email_intents" (
	"notification_id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"job_id" uuid NOT NULL,
	"state" text DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"settled_at" timestamp with time zone,
	CONSTRAINT "notification_email_job" UNIQUE("organization_id","job_id"),
	CONSTRAINT "notification_email_status" CHECK ("notification_email_intents"."state" IN ('pending','accepted','suppressed','failed') AND ("notification_email_intents"."state"='pending')=("notification_email_intents"."settled_at" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "notification_preferences" (
	"organization_id" uuid NOT NULL,
	"member_id" uuid NOT NULL,
	"type" text NOT NULL,
	"channel" text NOT NULL,
	"enabled" boolean NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notification_preferences_pkey" PRIMARY KEY("organization_id","member_id","type","channel"),
	CONSTRAINT "notification_preferences_identity" CHECK ("notification_preferences"."channel" IN ('in-app','email') AND "notification_preferences"."type" ~ '^[a-z]+[.][a-z]+$')
);
--> statement-breakpoint
CREATE TABLE "notifications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"recipient_id" uuid NOT NULL,
	"warehouse_id" uuid NOT NULL,
	"event_id" uuid,
	"type" text NOT NULL,
	"resource" text NOT NULL,
	"resource_id" uuid NOT NULL,
	"dedup_key" text NOT NULL,
	"in_app" boolean NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"read_at" timestamp with time zone,
	CONSTRAINT "notification_tenant_id" UNIQUE("organization_id","id"),
	CONSTRAINT "notification_logical_alert" UNIQUE("organization_id","recipient_id","type","dedup_key"),
	CONSTRAINT "notification_identity" CHECK ("notifications"."type" ~ '^[a-z]+[.][a-z]+$' AND length("notifications"."dedup_key") BETWEEN 1 AND 160
    AND "notifications"."resource" IN ('inventory','purchase','sales','transfer','recommendation')
    AND ("notifications"."read_at" IS NULL OR ("notifications"."in_app" AND "notifications"."read_at">="notifications"."created_at")))
);
--> statement-breakpoint
ALTER TABLE "notification_email_intents" ADD CONSTRAINT "notification_email_intents_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_email_intents" ADD CONSTRAINT "notification_email_notice_fk" FOREIGN KEY ("organization_id","notification_id") REFERENCES "public"."notifications"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_email_intents" ADD CONSTRAINT "notification_email_job_fk" FOREIGN KEY ("organization_id","job_id") REFERENCES "public"."job_execution_records"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_preferences" ADD CONSTRAINT "notification_preferences_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_preferences" ADD CONSTRAINT "notification_preferences_member_fk" FOREIGN KEY ("organization_id","member_id") REFERENCES "public"."memberships"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notification_recipient_fk" FOREIGN KEY ("organization_id","recipient_id") REFERENCES "public"."memberships"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notification_warehouse_fk" FOREIGN KEY ("organization_id","warehouse_id") REFERENCES "public"."warehouses"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notification_event_fk" FOREIGN KEY ("organization_id","event_id") REFERENCES "public"."outbox_events"("organization_id","event_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "notification_inbox" ON "notifications" USING btree ("organization_id","recipient_id","created_at" DESC NULLS LAST,"id" DESC NULLS LAST) WHERE "notifications"."in_app";--> statement-breakpoint
CREATE INDEX "notification_unread" ON "notifications" USING btree ("organization_id","recipient_id") WHERE "notifications"."in_app" AND "notifications"."read_at" IS NULL;
--> statement-breakpoint
DO $$
DECLARE relation text;
BEGIN
  FOREACH relation IN ARRAY ARRAY['notifications','notification_preferences','notification_email_intents'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',relation);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY',relation);
    EXECUTE format('CREATE POLICY f13_definer ON public.%I TO %I USING (true) WITH CHECK (true)',relation,current_user);
  END LOOP;
END $$;
--> statement-breakpoint
CREATE FUNCTION public.f13_types() RETURNS text[] LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,pg_temp AS $$
  SELECT ARRAY['stock.low','stock.expiring','stock.expired','purchase.approval','purchase.delayed','purchase.received',
    'sales.confirmed','sales.packed','sales.delivered','sales.expired','transfer.dispatched','transfer.received',
    'transfer.delayed','transfer.loss','transfer.expired','recommendation.ready']::text[]
$$;
--> statement-breakpoint
CREATE FUNCTION public.f13_required(kind text) RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,pg_temp AS $$
  SELECT kind IN ('stock.expired','purchase.approval','sales.expired','transfer.loss','transfer.expired')
$$;
--> statement-breakpoint
CREATE FUNCTION public.f13_channel(org uuid,member uuid,kind text,medium text) RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $$
  SELECT (medium='in-app' AND public.f13_required(kind)) OR COALESCE((SELECT enabled FROM public.notification_preferences
    WHERE (organization_id,member_id,type,channel)=(org,member,kind,medium)),medium='in-app')
$$;
--> statement-breakpoint
CREATE FUNCTION public.f13_can_access(org uuid,member uuid,kind text,resource_id uuid,location uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  IF NOT EXISTS (SELECT FROM public.organizations o JOIN public.memberships m ON m.organization_id=o.id
    WHERE (o.id,m.id,m.status,o.status)=(org,member,'active','active')) THEN RETURN false; END IF;
  PERFORM set_config('app.organization_id',org::text,true);
  IF NOT EXISTS (SELECT FROM public.warehouses WHERE (organization_id,id,status)=(org,location,'active')) THEN RETURN false; END IF;
  IF kind LIKE 'stock.%' THEN RETURN public.f07_allowed(org,member,'inventory:read',ARRAY[location]); END IF;
  IF kind='purchase.approval' THEN RETURN EXISTS (SELECT FROM public.purchase_orders p
    WHERE (p.organization_id,p.id,p.warehouse_id)=(org,resource_id,location) AND p.status='pending_approval'
      AND member NOT IN (p.requester_id,p.creator_id) AND public.f09_grant(org,member,location)>=p.total); END IF;
  IF kind LIKE 'purchase.%' THEN RETURN EXISTS (SELECT FROM public.purchase_orders p
    WHERE (p.organization_id,p.id,p.warehouse_id)=(org,resource_id,location) AND public.f09_can_read(p,member)); END IF;
  IF kind LIKE 'sales.%' THEN RETURN EXISTS (SELECT FROM public.sales_orders s
    WHERE (s.organization_id,s.id,s.warehouse_id)=(org,resource_id,location) AND
      CASE WHEN kind IN ('sales.confirmed','sales.expired') THEN public.f07_allowed(org,member,'sales:fulfill',ARRAY[location])
        ELSE public.f07_allowed(org,member,'sales:read',ARRAY[location]) OR public.f07_allowed(org,member,'sales:dispatch',ARRAY[location]) END); END IF;
  IF kind LIKE 'transfer.%' THEN RETURN EXISTS (SELECT FROM public.stock_transfers t
    WHERE (t.organization_id,t.id)=(org,resource_id) AND location IN (t.source_warehouse_id,t.destination_warehouse_id)
      AND public.f07_allowed(org,member,'transfer:read',ARRAY[location]) AND public.f11_can_read(t,member)); END IF;
  RETURN false;
END $$;
--> statement-breakpoint
CREATE FUNCTION public.f13_event_candidates(source public.outbox_events)
RETURNS TABLE(kind text,resource text,resource_id uuid,location uuid,dedup text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE action text:=source.payload->>'action';
BEGIN
  PERFORM set_config('app.organization_id',source.organization_id::text,true);
  IF source.event_type='inventory.stock.changed.v1' THEN
    RETURN QUERY SELECT 'stock.low'::text,'inventory'::text,b.variant_id,b.warehouse_id,b.id||'/'||
      (clock_timestamp() AT TIME ZONE 'UTC')::date
    FROM public.inventory_balances b JOIN public.inventory_policies p
      ON (p.organization_id,p.warehouse_id,p.variant_id)=(b.organization_id,b.warehouse_id,b.variant_id)
    WHERE (b.organization_id,b.id)=(source.organization_id,source.aggregate_id) AND p.reorder_point IS NOT NULL
      AND p.reorder_point>=(SELECT coalesce(sum(public.f07_lot_eligible(l,p.min_shelf_life,clock_timestamp())),0)
        FROM public.stock_batches l WHERE (l.organization_id,l.warehouse_id,l.variant_id)=(b.organization_id,b.warehouse_id,b.variant_id));
  ELSIF source.event_type='procurement.purchase.changed.v1' THEN
    RETURN QUERY SELECT CASE action WHEN 'submit' THEN 'purchase.approval' ELSE 'purchase.received' END,
      'purchase'::text,p.id,p.warehouse_id,source.event_id::text
      FROM public.purchase_orders p WHERE (p.organization_id,p.id)=(source.organization_id,source.aggregate_id)
      AND (action='receive' OR (action='submit' AND p.status='pending_approval'));
  ELSIF source.event_type='sales.order.changed.v1' THEN
    RETURN QUERY SELECT CASE action WHEN 'confirm' THEN 'sales.confirmed' WHEN 'pack' THEN 'sales.packed'
      WHEN 'deliver' THEN 'sales.delivered' ELSE 'sales.expired' END,'sales'::text,s.id,s.warehouse_id,source.event_id::text
      FROM public.sales_orders s WHERE (s.organization_id,s.id)=(source.organization_id,source.aggregate_id)
      AND (action='deliver' OR (action='confirm' AND s.status='reserved') OR (action='pack' AND s.status='packed')
        OR action IN ('expire','scheduled.expire'));
  ELSIF source.event_type='transfer.changed.v1' THEN
    RETURN QUERY SELECT CASE action WHEN 'dispatch' THEN 'transfer.dispatched' WHEN 'receipt' THEN 'transfer.received'
      WHEN 'scheduled.expire' THEN 'transfer.expired' ELSE 'transfer.loss' END,'transfer'::text,t.id,
      CASE WHEN action IN ('receipt','scheduled.expire') THEN t.source_warehouse_id ELSE t.destination_warehouse_id END,source.event_id::text
      FROM public.stock_transfers t WHERE (t.organization_id,t.id)=(source.organization_id,source.aggregate_id)
      AND action IN ('dispatch','receipt','request-loss','confirm-loss','scheduled.expire');
  END IF;
END $$;
--> statement-breakpoint
CREATE FUNCTION public.f13_scheduled_candidates(org uuid)
RETURNS TABLE(kind text,resource text,resource_id uuid,location uuid,dedup text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  PERFORM set_config('app.organization_id',org::text,true);
  RETURN QUERY SELECT CASE WHEN c.expires_on<=(clock_timestamp() AT TIME ZONE c.expiry_timezone)::date
      THEN 'stock.expired' ELSE 'stock.expiring' END,'inventory'::text,b.id,b.warehouse_id,b.id||'/'||c.expires_on
    FROM public.stock_batches b JOIN public.stock_batch_codes c
      ON (b.organization_id,b.warehouse_id,b.variant_id,b.batch_code)=(c.organization_id,c.warehouse_id,c.variant_id,c.code)
    WHERE b.organization_id=org AND b.physical>b.unusable AND c.expires_on<=(clock_timestamp() AT TIME ZONE c.expiry_timezone)::date+30
    ORDER BY c.expires_on,b.id LIMIT 64;
  RETURN QUERY SELECT 'purchase.delayed'::text,'purchase'::text,p.id,p.warehouse_id,p.id||'/'||p.expected_on
    FROM public.purchase_orders p JOIN public.warehouses w ON (w.organization_id,w.id)=(p.organization_id,p.warehouse_id)
    WHERE p.organization_id=org AND p.status IN ('sent','partially_received') AND p.expected_on<(clock_timestamp() AT TIME ZONE w.timezone)::date
    ORDER BY p.expected_on,p.id LIMIT 32;
  RETURN QUERY SELECT 'transfer.delayed'::text,'transfer'::text,t.id,t.destination_warehouse_id,t.id::text
    FROM public.stock_transfers t WHERE t.organization_id=org AND t.status IN ('in_transit','partially_received') AND t.due_at<clock_timestamp()
    ORDER BY t.due_at,t.id LIMIT 32;
  RETURN QUERY SELECT DISTINCT 'sales.expired'::text,'sales'::text,s.id,s.warehouse_id,s.id||'/'||s.version
    FROM public.sales_orders s JOIN public.sales_order_items i ON (i.organization_id,i.order_id)=(s.organization_id,s.id)
    JOIN public.stock_reservations r ON (r.organization_id,r.sales_item_id)=(i.organization_id,i.id)
    WHERE s.organization_id=org AND s.status IN ('picking','packed') AND r.status='active' AND r.expires_at<=clock_timestamp()
    ORDER BY s.id LIMIT 32;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.f12_event_routes(p_type text) RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,pg_temp AS $$
  SELECT CASE WHEN p_type IN ('inventory.stock.changed.v1','procurement.purchase.changed.v1','sales.order.changed.v1',
    'transfer.changed.v1') THEN ARRAY['event.audit','event.notice']::text[]
    WHEN p_type='sales.return.changed.v1' THEN ARRAY['event.audit']::text[] ELSE ARRAY[]::text[] END
$$;
--> statement-breakpoint
CREATE FUNCTION public.f13_consume(p_job uuid,p_token uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE job public.job_execution_records; source public.outbox_events; candidate record; disposition text; total integer:=0;
BEGIN
  IF NOT public.f12_job_lock(p_job,p_token) THEN RETURN false; END IF;
  SELECT * INTO STRICT job FROM public.job_execution_records WHERE id=p_job AND type='event.notice' AND actor_id IS NULL;
  SELECT * INTO STRICT source FROM public.outbox_events WHERE (organization_id,event_id)=(job.organization_id,(job.payload->>'eventId')::uuid);
  IF source.schema_version<>1 OR NOT ('event.notice'=ANY(public.f12_event_routes(source.event_type))) THEN RAISE EXCEPTION USING ERRCODE='SG422'; END IF;
  disposition:=public.f12_event_record(job.type,source);
  IF disposition='applied' THEN
    FOR candidate IN SELECT * FROM public.f13_event_candidates(source) LOOP
      total:=total+public.f13_post_notice(source.organization_id,candidate.kind,candidate.resource,candidate.resource_id,candidate.location,source.event_id,candidate.dedup);
    END LOOP;
  END IF;
  RETURN public.f12_job_finish(p_job,p_token,jsonb_build_object('notifications',total,'disposition',disposition),NULL,false);
END $$;
--> statement-breakpoint
CREATE FUNCTION public.f13_scan(p_job uuid,p_token uuid) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE org uuid:=public.f12_maintenance_scope(p_job,p_token); candidate record; total integer:=0;
BEGIN
  IF org IS NULL OR NOT public.f12_job_lock(p_job,p_token) THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
  FOR candidate IN SELECT * FROM public.f13_scheduled_candidates(org) LOOP
    total:=total+public.f13_post_notice(org,candidate.kind,candidate.resource,candidate.resource_id,candidate.location,NULL,candidate.dedup);
  END LOOP;
  RETURN total;
END $$;
--> statement-breakpoint
CREATE FUNCTION public.f13_delivery_address(org uuid,member uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT u.email FROM public.memberships m JOIN public.users u ON u.id=m.user_id
    WHERE (m.organization_id,m.id,m.status)=(org,member,'active') AND u.email_verified
$$;
--> statement-breakpoint
CREATE FUNCTION public.f13_mail_prepare(p_job uuid,p_token uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE job public.job_execution_records; notice public.notifications; destination text;
BEGIN
  SELECT * INTO job FROM public.job_execution_records WHERE id=p_job AND execution_token=p_token
    AND type='notification.email' AND execution_until>clock_timestamp() AND actor_id IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
  SELECT n.* INTO notice FROM public.notification_email_intents i JOIN public.notifications n
    ON (n.organization_id,n.id)=(i.organization_id,i.notification_id)
    WHERE (i.organization_id,i.job_id,i.state)=(job.organization_id,p_job,'pending')
      AND i.created_at>clock_timestamp()-interval '14 minutes';
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF public.f13_channel(notice.organization_id,notice.recipient_id,notice.type,'email')
    AND public.f13_can_access(notice.organization_id,notice.recipient_id,notice.type,notice.resource_id,notice.warehouse_id) THEN
    destination:=public.f13_delivery_address(notice.organization_id,notice.recipient_id);
  END IF;
  IF destination IS NULL THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('id',notice.id,'email',destination,'type',notice.type);
END $$;
--> statement-breakpoint
CREATE FUNCTION public.f13_mail_finish(p_job uuid,p_token uuid,disposition text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  IF disposition NOT IN ('accepted','suppressed','failed') OR NOT public.f12_job_lock(p_job,p_token) THEN RETURN false; END IF;
  UPDATE public.notification_email_intents SET state=disposition,settled_at=clock_timestamp() WHERE job_id=p_job AND state='pending';
  IF NOT FOUND THEN RETURN false; END IF;
  RETURN public.f12_job_finish(p_job,p_token,CASE WHEN disposition<>'failed' THEN jsonb_build_object('delivery',disposition) END,
    CASE WHEN disposition='failed' THEN 'resource_unavailable' END,false);
END $$;
--> statement-breakpoint
CREATE FUNCTION public.f13_recipients(org uuid,kind text,resource_id uuid,location uuid) RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT m.id FROM public.memberships m WHERE m.organization_id=org AND m.status='active'
    AND public.f13_can_access(org,m.id,kind,resource_id,location) ORDER BY m.id
$$;
--> statement-breakpoint
CREATE FUNCTION public.f13_post_notice(org uuid,kind text,resource text,resource_id uuid,location uuid,event_id uuid,dedup text)
RETURNS integer LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
DECLARE recipient uuid; notice uuid; email_job uuid; app_enabled boolean; email_enabled boolean; total integer:=0;
BEGIN
  FOR recipient IN SELECT * FROM public.f13_recipients(org,kind,resource_id,location) LOOP
    app_enabled:=public.f13_channel(org,recipient,kind,'in-app');
    email_enabled:=public.f13_channel(org,recipient,kind,'email');
    IF NOT app_enabled AND NOT email_enabled THEN CONTINUE; END IF;
    INSERT INTO public.notifications(organization_id,recipient_id,warehouse_id,event_id,type,resource,resource_id,dedup_key,in_app)
      VALUES(org,recipient,location,event_id,kind,resource,resource_id,dedup,app_enabled)
      ON CONFLICT ON CONSTRAINT notification_logical_alert DO NOTHING RETURNING id INTO notice;
    IF NOT FOUND THEN CONTINUE; END IF;
    IF email_enabled THEN
      INSERT INTO public.job_execution_records(organization_id,type,operation_key,request_id,payload)
        VALUES(org,'notification.email',notice::text,'notice_'||notice,jsonb_build_object('notificationId',notice)) RETURNING id INTO email_job;
      INSERT INTO public.notification_email_intents(organization_id,notification_id,job_id) VALUES(org,notice,email_job);
    END IF;
    total:=total+1;
  END LOOP;
  RETURN total;
END $$;
--> statement-breakpoint
CREATE FUNCTION public.f13_inbox(org uuid,sess text,view text,item uuid,p_state text,p_type text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE member uuid; cursor_at timestamptz; result jsonb; marked integer;
BEGIN
  SELECT member_id INTO member FROM public.f12_live_actor(org,sess,view IN ('read','read-all'));
  IF member IS NULL THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
  IF view='count' THEN
    RETURN jsonb_build_object('unread',(SELECT count(*) FROM public.notifications n
      WHERE (n.organization_id,n.recipient_id)=(org,member) AND n.in_app AND n.read_at IS NULL
      AND public.f13_can_access(org,member,n.type,n.resource_id,n.warehouse_id)));
  ELSIF view IN ('read','read-all') THEN
    IF view='read' AND NOT EXISTS (SELECT FROM public.notifications n WHERE (n.organization_id,n.recipient_id,n.id)=(org,member,item)
      AND n.in_app AND public.f13_can_access(org,member,n.type,n.resource_id,n.warehouse_id)) THEN
      RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
    UPDATE public.notifications n SET read_at=clock_timestamp() WHERE (n.organization_id,n.recipient_id)=(org,member)
      AND (view='read-all' OR n.id=item) AND n.in_app AND n.read_at IS NULL
      AND public.f13_can_access(org,member,n.type,n.resource_id,n.warehouse_id);
    GET DIAGNOSTICS marked = ROW_COUNT;
    RETURN jsonb_build_object('marked',marked);
  ELSIF view IS DISTINCT FROM 'list' THEN RAISE EXCEPTION USING ERRCODE='SG422'; END IF;
  IF item IS NOT NULL THEN
    SELECT n.created_at INTO cursor_at FROM public.notifications n WHERE (n.organization_id,n.recipient_id,n.id)=(org,member,item) AND n.in_app;
    IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
  END IF;
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id',n.id,'type',n.type,'resource',n.resource,'resourceId',n.resource_id,
    'warehouseId',n.warehouse_id,'createdAt',n.created_at,'readAt',n.read_at) ORDER BY n.created_at DESC,n.id DESC),'[]'::jsonb) INTO result
  FROM (SELECT n.* FROM public.notifications n WHERE (n.organization_id,n.recipient_id)=(org,member) AND n.in_app
    AND (item IS NULL OR (n.created_at,n.id)<(cursor_at,item)) AND (p_type IS NULL OR n.type=p_type)
    AND (p_state='all' OR (p_state='unread' AND n.read_at IS NULL) OR (p_state='read' AND n.read_at IS NOT NULL))
    AND public.f13_can_access(org,member,n.type,n.resource_id,n.warehouse_id)
    ORDER BY n.created_at DESC,n.id DESC LIMIT 51) n;
  RETURN jsonb_build_object('items',result-50,'nextCursor',CASE WHEN jsonb_array_length(result)>50 THEN result->49->>'id' END);
END $$;
--> statement-breakpoint
CREATE FUNCTION public.f13_preferences(org uuid,sess text,kind text,medium text,p_enabled boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE member uuid;
BEGIN
  SELECT member_id INTO member FROM public.f12_live_actor(org,sess,kind IS NOT NULL);
  IF member IS NULL THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
  IF kind IS NOT NULL THEN
    IF NOT (kind=ANY(public.f13_types())) OR medium IS NULL OR medium NOT IN ('in-app','email') OR p_enabled IS NULL
      OR (medium='in-app' AND public.f13_required(kind) AND NOT p_enabled) THEN RAISE EXCEPTION USING ERRCODE='SG422'; END IF;
    INSERT INTO public.notification_preferences(organization_id,member_id,type,channel,enabled)
      VALUES(org,member,kind,medium,p_enabled) ON CONFLICT ON CONSTRAINT notification_preferences_pkey
      DO UPDATE SET enabled=excluded.enabled,updated_at=clock_timestamp();
  END IF;
  RETURN (SELECT jsonb_agg(jsonb_build_object('type',k,'channel',c,'required',c='in-app' AND public.f13_required(k),
    'enabled',public.f13_channel(org,member,k,c)) ORDER BY k,c)
    FROM unnest(public.f13_types()) AS k CROSS JOIN unnest(ARRAY['in-app','email']::text[]) AS c);
END $$;
--> statement-breakpoint
CREATE FUNCTION public.f13_socket_warehouses(org uuid,member uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE result jsonb;
BEGIN
  PERFORM set_config('app.organization_id',org::text,true);
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id',w.id,'inventory',public.f07_allowed(org,member,'inventory:read',ARRAY[w.id])
    OR public.f07_allowed(org,member,'inventory:availability:read',ARRAY[w.id]),
    'sales',public.f07_allowed(org,member,'sales:read',ARRAY[w.id]) OR public.f07_allowed(org,member,'sales:fulfill',ARRAY[w.id])
    OR public.f07_allowed(org,member,'sales:dispatch',ARRAY[w.id]),
    'transfers',public.f07_allowed(org,member,'transfer:read',ARRAY[w.id]))),'[]'::jsonb) INTO result
    FROM (SELECT id FROM public.warehouses w WHERE (w.organization_id,w.status)=(org,'active')
      AND public.f07_allowed(org,member,'warehouse:read',ARRAY[w.id]) ORDER BY id LIMIT 500) w;
  RETURN result;
END $$;
--> statement-breakpoint
CREATE FUNCTION public.f13_socket_state(org uuid,sess text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE member uuid; scope jsonb; cursor_notice text; cursor_job text; progress jsonb;
BEGIN
  SELECT member_id INTO member FROM public.f12_live_actor(org,sess,false);
  IF member IS NULL THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
  scope:=public.f13_socket_warehouses(org,member);
  SELECT concat(count(*) FILTER (WHERE n.read_at IS NULL),'/',max(n.created_at),'/',max(n.read_at)) INTO cursor_notice
    FROM public.notifications n WHERE (n.organization_id,n.recipient_id)=(org,member) AND n.in_app
    AND public.f13_can_access(org,member,n.type,n.resource_id,n.warehouse_id);
  SELECT max(j.updated_at)::text INTO cursor_job FROM public.job_execution_records j
    WHERE (j.organization_id,j.actor_id)=(org,member) AND EXISTS (SELECT FROM public.f12_live_grants(org,member) g WHERE g.permission_key=
      CASE WHEN j.type='catalog.export' THEN 'product:export' ELSE 'product:import' END);
  SELECT jsonb_object_agg(c.name,(
    SELECT e.event_id FROM public.outbox_events e JOIN LATERAL jsonb_array_elements(scope) w ON (w->>c.name)::boolean IS TRUE
      AND w->>'id' IN (e.payload->>'warehouseId',e.payload->>'sourceWarehouseId',e.payload->>'destinationWarehouseId')
    WHERE e.organization_id=org AND e.event_type=c.event_type AND e.occurred_at>=clock_timestamp()-interval '5 minutes'
    ORDER BY e.occurred_at DESC,e.event_id DESC LIMIT 1)) INTO progress
    FROM (VALUES('inventory','inventory.stock.changed.v1'),('sales','sales.order.changed.v1'),('transfers','transfer.changed.v1')) c(name,event_type);
  RETURN jsonb_build_object('warehouses',(SELECT COALESCE(jsonb_agg(w->>'id'),'[]'::jsonb) FROM jsonb_array_elements(scope) w),
    'hints',progress||jsonb_build_object('notifications',cursor_notice,'jobs',cursor_job));
END $$;
--> statement-breakpoint
DO $$
DECLARE helper text; worker text; api text; owner_name text:=current_user; routine record;
BEGIN
  helper:=CASE current_database() WHEN 'supplygrid_test' THEN 'supplygrid_test_tenant_bootstrap' ELSE 'supplygrid_tenant_bootstrap' END;
  worker:=CASE current_database() WHEN 'supplygrid_test' THEN 'supplygrid_test_worker' ELSE 'supplygrid_worker' END;
  api:=CASE current_database() WHEN 'supplygrid_test' THEN 'supplygrid_test_runtime' ELSE 'supplygrid_app' END;
  EXECUTE format('GRANT CREATE ON SCHEMA public TO %I',helper);
  FOR routine IN SELECT p.oid::regprocedure AS signature,p.proname FROM pg_proc p
    WHERE p.pronamespace='public'::regnamespace AND left(p.proname,4)='f13_' LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC',routine.signature);
    IF routine.proname IN ('f13_can_access','f13_recipients','f13_event_candidates','f13_scheduled_candidates','f13_delivery_address','f13_socket_warehouses') THEN
      EXECUTE format('ALTER FUNCTION %s OWNER TO %I',routine.signature,helper);
      EXECUTE format('SET LOCAL ROLE %I',helper);
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I',routine.signature,owner_name);
      RESET ROLE;
    ELSIF routine.proname IN ('f13_inbox','f13_preferences','f13_socket_state') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I',routine.signature,api);
    ELSIF routine.proname IN ('f13_consume','f13_scan','f13_mail_prepare','f13_mail_finish') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I',routine.signature,worker);
    END IF;
  END LOOP;
  EXECUTE format('REVOKE CREATE ON SCHEMA public FROM %I',helper);
END $$;
