-- Custom SQL migration file, put your code below! --
CREATE FUNCTION public.f12_maintenance_enqueue(p_org uuid,p_window timestamptz) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  WITH queued AS (
    INSERT INTO public.job_execution_records(organization_id,type,operation_key,request_id,payload)
    SELECT p_org,'maintenance.run',extract(epoch FROM p_window)::bigint::text,'scheduled_'||extract(epoch FROM p_window)::bigint,jsonb_build_object('window',p_window)
    WHERE NOT EXISTS (SELECT FROM public.job_execution_records j
      WHERE j.organization_id=p_org AND j.type='maintenance.run' AND j.state IN ('pending','running'))
    ON CONFLICT ON CONSTRAINT job_execution_operation DO NOTHING RETURNING 1
  ) SELECT EXISTS(SELECT FROM queued)
$$;
--> statement-breakpoint
CREATE FUNCTION public.f12_maintenance_scope(p_id uuid,p_token uuid) RETURNS uuid
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT organization_id FROM public.job_execution_records WHERE id=p_id AND type='maintenance.run' AND actor_id IS NULL
    AND execution_token=p_token AND execution_until>clock_timestamp() AND state='running'
$$;
--> statement-breakpoint
CREATE FUNCTION public.f12_schedule(p_shard integer) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  workspace uuid; slot timestamptz:=date_bin(interval '5 minutes',clock_timestamp(),'2000-01-01 UTC'::timestamptz);
  total integer:=0;
BEGIN
  -- A bounded round-robin scan avoids repeatedly scheduling the lowest UUIDs.
  IF p_shard IS NULL OR p_shard NOT BETWEEN 0 AND 31 OR NOT pg_try_advisory_xact_lock(71010814) THEN RETURN 0; END IF;
  FOR workspace IN SELECT id FROM public.organizations WHERE status='active'
    AND (get_byte(uuid_send(id),0) % 32)=p_shard
    ORDER BY id LOOP
    IF public.f12_maintenance_enqueue(workspace,slot) THEN total:=total+1; END IF;
    EXIT WHEN total>=8;
  END LOOP;
  RETURN total;
END $$;
--> statement-breakpoint
CREATE FUNCTION public.f12_maintenance_run(p_id uuid,p_token uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  org uuid:=public.f12_maintenance_scope(p_id,p_token);
  custodian uuid;
  now_at timestamptz;
  sale public.sales_orders;
  transfer public.stock_transfers;
  reservation public.stock_reservations;
  command public.inventory_commands;
  sale_count integer:=0;
  transfer_count integer:=0;
  held_count integer:=0;
  expired_lots integer:=0;
  near_expiry_lots integer:=0;
  reason constant text:='Reservation deadline reached during scheduled maintenance';
  request_id text:='scheduled_'||p_id;
BEGIN
  IF org IS NULL THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
  SELECT owner_membership_id INTO custodian FROM public.organizations WHERE id=org AND status='active' FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('skipped',true); END IF;
  IF public.f12_maintenance_scope(p_id,p_token) IS NULL THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
  PERFORM set_config('app.organization_id',org::text,true);
  now_at:=clock_timestamp();
  FOR sale IN SELECT s.* FROM public.sales_orders s WHERE s.organization_id=org AND s.status='reserved'
    AND EXISTS (SELECT FROM public.sales_order_items i JOIN public.stock_reservations r
      ON (r.organization_id,r.sales_item_id)=(i.organization_id,i.id) WHERE (i.organization_id,i.order_id)=(org,s.id)
      AND r.status='active' AND r.expires_at<=now_at)
    AND NOT EXISTS (SELECT FROM public.sales_order_items i JOIN public.stock_reservations r
      ON (r.organization_id,r.sales_item_id)=(i.organization_id,i.id) WHERE (i.organization_id,i.order_id)=(org,s.id)
      AND r.status='active' AND (r.expires_at IS NULL OR r.expires_at>now_at)) ORDER BY s.id LIMIT 16 FOR UPDATE LOOP
    command:=public.f07_begin_command(org,custodian,'scheduler.sales.expire','scheduled_'||sale.id||'_'||sale.version,
      jsonb_build_object('orderId',sale.id,'version',sale.version,'jobId',p_id),ARRAY[sale.warehouse_id]);
    FOR reservation IN SELECT r.* FROM public.stock_reservations r JOIN public.sales_order_items i
      ON (r.organization_id,r.sales_item_id)=(i.organization_id,i.id)
      WHERE (i.organization_id,i.order_id)=(org,sale.id) AND r.status='active'
      ORDER BY r.warehouse_id,r.variant_id,r.id LOOP
      PERFORM public.f07_settle_reservation(command,reservation,'{}','expire',now_at,reason);
    END LOOP;
    UPDATE public.sales_orders SET status='needs_reservation',version=version+1,updated_at=now_at
      WHERE (organization_id,id)=(org,sale.id) RETURNING * INTO sale;
    PERFORM public.f10_sales_event(command,sale,'scheduled.expire',reason,request_id,now_at);
    sale_count:=sale_count+1;
  END LOOP;
  -- Picks and packs still require physical custody verification by an operator.
  SELECT count(*) INTO held_count FROM (SELECT FROM public.sales_orders s WHERE s.organization_id=org AND s.status IN ('picking','packed')
    AND EXISTS (SELECT FROM public.sales_order_items i JOIN public.stock_reservations r
      ON (r.organization_id,r.sales_item_id)=(i.organization_id,i.id) WHERE (i.organization_id,i.order_id)=(org,s.id)
      AND r.status='active' AND r.expires_at<=now_at) LIMIT 1000) unresolved;
  FOR transfer IN SELECT t.* FROM public.stock_transfers t WHERE t.organization_id=org AND t.status='reserved'
    AND EXISTS (SELECT FROM public.stock_transfer_items i JOIN public.stock_reservations r
      ON (r.organization_id,r.transfer_item_id)=(i.organization_id,i.id) WHERE (i.organization_id,i.transfer_id)=(org,t.id)
      AND r.status='active' AND r.expires_at<=now_at)
    AND NOT EXISTS (SELECT FROM public.stock_transfer_items i JOIN public.stock_reservations r
      ON (r.organization_id,r.transfer_item_id)=(i.organization_id,i.id) WHERE (i.organization_id,i.transfer_id)=(org,t.id)
      AND r.status='active' AND (r.expires_at IS NULL OR r.expires_at>now_at)) ORDER BY t.id LIMIT 16 FOR UPDATE LOOP
    command:=public.f07_begin_command(org,custodian,'scheduler.transfer.expire','scheduled_'||transfer.id||'_'||transfer.version,
      jsonb_build_object('transferId',transfer.id,'version',transfer.version,'jobId',p_id),
      ARRAY[transfer.source_warehouse_id,transfer.destination_warehouse_id]);
    PERFORM public.f11_settle_source(command,transfer,'expire',now_at,reason);
    UPDATE public.stock_transfers SET status='requested',version=version+1,grant_id=NULL,approver=NULL,updated_at=now_at
      WHERE (organization_id,id)=(org,transfer.id) RETURNING * INTO transfer;
    PERFORM public.f11_emit(command,transfer,'scheduled.expire',reason,request_id,now_at,transfer.id);
    transfer_count:=transfer_count+1;
  END LOOP;
  SELECT count(*) FILTER (WHERE expired),count(*) FILTER (WHERE NOT expired) INTO expired_lots,near_expiry_lots FROM (
    SELECT c.expires_on<=(now_at AT TIME ZONE c.expiry_timezone)::date AS expired FROM public.stock_batches b
    JOIN public.stock_batch_codes c ON (b.organization_id,b.warehouse_id,b.variant_id,b.batch_code)=(c.organization_id,c.warehouse_id,c.variant_id,c.code)
    WHERE b.organization_id=org AND b.physical>b.unusable AND c.expires_on<=(now_at AT TIME ZONE c.expiry_timezone)::date+30 LIMIT 2000
  ) lots;
  RETURN jsonb_build_object('expiredSales',sale_count,'expiredTransfers',transfer_count,'custodyReview',held_count,
    'expiredLots',expired_lots,'nearExpiryLots',near_expiry_lots);
END $$;
--> statement-breakpoint
DO $$
DECLARE helper text; worker text;
BEGIN
  helper:=CASE current_database() WHEN 'supplygrid_test' THEN 'supplygrid_test_tenant_bootstrap' ELSE 'supplygrid_tenant_bootstrap' END;
  worker:=CASE current_database() WHEN 'supplygrid_test' THEN 'supplygrid_test_worker' ELSE 'supplygrid_worker' END;
  REVOKE ALL ON FUNCTION public.f12_maintenance_enqueue(uuid,timestamptz),public.f12_maintenance_scope(uuid,uuid),
    public.f12_schedule(integer),public.f12_maintenance_run(uuid,uuid) FROM PUBLIC;
  EXECUTE format('GRANT EXECUTE ON FUNCTION public.f12_maintenance_enqueue(uuid,timestamptz),public.f12_maintenance_scope(uuid,uuid) TO %I',helper);
  EXECUTE format('GRANT EXECUTE ON FUNCTION public.f12_schedule(integer),public.f12_maintenance_run(uuid,uuid) TO %I',worker);
  EXECUTE format('GRANT CREATE ON SCHEMA public TO %I',helper);
  EXECUTE format('ALTER FUNCTION public.f12_schedule(integer) OWNER TO %I',helper);
  EXECUTE format('ALTER FUNCTION public.f12_maintenance_run(uuid,uuid) OWNER TO %I',helper);
  EXECUTE format('REVOKE CREATE ON SCHEMA public FROM %I',helper);
END $$;
