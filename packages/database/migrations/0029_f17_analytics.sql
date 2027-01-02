ALTER TABLE "file_assets" DROP CONSTRAINT "file_asset_contract";--> statement-breakpoint
ALTER TABLE "file_assets" ADD CONSTRAINT "file_asset_contract" CHECK ("file_assets"."purpose" IN ('catalog-import','catalog-export','import-report','analytics-export') AND "file_assets"."content_type"='text/csv'
    AND "file_assets"."bytes" BETWEEN 1 AND 8388608 AND "file_assets"."sha256" ~ '^[a-f0-9]{64}$' AND length("file_assets"."name") BETWEEN 1 AND 120
    AND "file_assets"."key"=concat("file_assets"."organization_id"::text,'/',"file_assets"."id"::text)
    AND ("file_assets"."purpose"='catalog-import')=("file_assets"."job_id" IS NULL) AND "file_assets"."expires_at">"file_assets"."created_at"
    AND (NOT ("file_assets"."sensitive_cost" OR "file_assets"."sensitive_price") OR "file_assets"."purpose" IN ('catalog-export','analytics-export')));
--> statement-breakpoint
CREATE FUNCTION public.f17_sites(p_org uuid,p_actor uuid,p_report text,p_warehouse uuid)
RETURNS TABLE(id uuid,finance boolean,full_stock boolean) LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $$
  SELECT w.id,
    CASE WHEN p_report IN ('procurement','suppliers') THEN public.f07_allowed(p_org,p_actor,'purchase:cost:read',ARRAY[w.id])
      ELSE public.f07_allowed(p_org,p_actor,'analytics:financial:read',ARRAY[w.id]) END,
    public.f07_allowed(p_org,p_actor,'inventory:read',ARRAY[w.id])
  FROM public.warehouses w WHERE w.organization_id=p_org AND w.status='active'
    AND (p_warehouse IS NULL OR w.id=p_warehouse)
    AND CASE p_report
      WHEN 'inventory' THEN public.f07_allowed(p_org,p_actor,'inventory:read',ARRAY[w.id]) OR public.f07_allowed(p_org,p_actor,'inventory:availability:read',ARRAY[w.id])
      WHEN 'warehouses' THEN public.f07_allowed(p_org,p_actor,'inventory:read',ARRAY[w.id])
      WHEN 'expiry' THEN public.f07_allowed(p_org,p_actor,'inventory:read',ARRAY[w.id])
      WHEN 'turnover' THEN public.f07_allowed(p_org,p_actor,'inventory:read',ARRAY[w.id])
        AND public.f07_allowed(p_org,p_actor,'analytics:financial:read',ARRAY[w.id])
      WHEN 'sales' THEN public.f07_allowed(p_org,p_actor,'sales:read',ARRAY[w.id])
      WHEN 'procurement' THEN public.f07_allowed(p_org,p_actor,'purchase:read',ARRAY[w.id])
      WHEN 'suppliers' THEN public.f07_allowed(p_org,p_actor,'purchase:read',ARRAY[w.id])
        AND (public.f07_allowed(p_org,p_actor,'analytics:procurement:read',ARRAY[w.id])
          OR public.f07_allowed(p_org,p_actor,'analytics:financial:read',ARRAY[w.id]))
        AND EXISTS (SELECT FROM public.f12_live_grants(p_org,p_actor) WHERE permission_key='supplier:read')
      WHEN 'stockouts' THEN public.f07_allowed(p_org,p_actor,'forecast:read',ARRAY[w.id])
      WHEN 'forecast-accuracy' THEN public.f07_allowed(p_org,p_actor,'forecast:read',ARRAY[w.id])
      WHEN 'recommendations' THEN public.f07_allowed(p_org,p_actor,'recommendation:read',ARRAY[w.id])
      ELSE false END
$$;
--> statement-breakpoint
CREATE FUNCTION public.f17_data_row(p_key text,p_label text,p_warehouse uuid,p_resource uuid,p_values jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,pg_temp AS $$
  SELECT jsonb_build_object('key',p_key,'label',p_label,'warehouseId',p_warehouse,'resourceId',p_resource,'values',p_values)
$$;
--> statement-breakpoint
CREATE FUNCTION public.f17_stock_age(p_org uuid,p_batch uuid,p_as_of timestamptz,p_zone text) RETURNS integer
LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $$
  WITH RECURSIVE lineage AS (
    SELECT b.id,b.receipt_id,b.received_at,0 AS depth FROM public.stock_batches b WHERE (b.organization_id,b.id)=(p_org,p_batch)
    UNION ALL
    SELECT b.id,b.receipt_id,b.received_at,l.depth+1 FROM lineage l
    JOIN public.transfer_receipts r ON (r.organization_id,r.operation_id)=(p_org,l.receipt_id)
    JOIN public.transfer_receipt_items ri ON (ri.organization_id,ri.receipt_id)=(p_org,r.id) AND l.id IN (ri.accepted_lot_id,ri.held_lot_id)
    JOIN public.transfer_lots t ON (t.organization_id,t.id)=(p_org,ri.lot_id)
    JOIN public.stock_batches b ON (b.organization_id,b.id)=(p_org,t.source_batch_id)
    WHERE l.depth<64 AND b.received_at<=l.received_at
  )
  SELECT CASE WHEN max(depth)<64 THEN (p_as_of AT TIME ZONE p_zone)::date-(min(received_at) AT TIME ZONE p_zone)::date END FROM lineage
$$;
--> statement-breakpoint
CREATE FUNCTION public.f17_inventory(p_org uuid,p_actor uuid,p_sites uuid[],p_money boolean,p_detail boolean,p_zone text,p_currency text,p_now timestamptz)
RETURNS TABLE(key text,body jsonb) LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $$
  WITH lots AS MATERIALIZED (
    SELECT b.*,v.base_per_unit,ip.reorder_point,
      public.f07_lot_eligible(b,coalesce(ip.min_shelf_life,0),p_now) AS eligible,
      CASE WHEN p_detail THEN public.f17_stock_age(p_org,b.id,p_now,p_zone) END AS age_days,
      b.unit_cost IS NULL OR b.currency IS DISTINCT FROM p_currency AS no_cost
    FROM public.stock_batches b JOIN public.product_variants v ON (v.organization_id,v.id)=(p_org,b.variant_id)
    LEFT JOIN public.inventory_policies ip ON (ip.organization_id,ip.warehouse_id,ip.variant_id)=(p_org,b.warehouse_id,b.variant_id)
    WHERE b.organization_id=p_org AND b.warehouse_id=ANY(p_sites) AND b.physical>0
  ), transfers AS MATERIALIZED (
    SELECT t.destination_warehouse_id AS warehouse_id,l.variant_id,l.quantity-l.accepted-l.quarantined-l.lost AS quantity,
      l.unit_cost,l.base_per_unit,l.unit_cost IS NULL OR l.currency IS DISTINCT FROM p_currency AS no_cost
    FROM public.stock_transfers t JOIN public.transfer_lots l ON (l.organization_id,l.transfer_id)=(p_org,t.id)
    WHERE t.organization_id=p_org AND t.destination_warehouse_id=ANY(p_sites) AND t.status IN ('in_transit','partially_received')
      AND l.quantity>l.accepted+l.quarantined+l.lost
      AND public.f07_allowed(p_org,p_actor,'transfer:read',ARRAY[t.destination_warehouse_id])
  ), keys AS (
    SELECT warehouse_id,variant_id FROM lots UNION SELECT warehouse_id,variant_id FROM transfers
    UNION SELECT warehouse_id,variant_id FROM public.inventory_policies WHERE organization_id=p_org AND warehouse_id=ANY(p_sites) AND reorder_point IS NOT NULL
  ), lot_totals AS (
    SELECT warehouse_id,variant_id,sum(physical) AS physical,sum(reserved) AS reserved,sum(unusable) AS unusable,sum(eligible) AS available,
      CASE WHEN bool_and(age_days IS NOT NULL) THEN round(sum(physical::numeric*age_days)/nullif(sum(physical),0),2) END AS age,
      count(*) FILTER (WHERE no_cost) AS gaps,sum(physical::numeric*unit_cost/base_per_unit) AS value
    FROM lots GROUP BY warehouse_id,variant_id
  ), transit_totals AS (
    SELECT warehouse_id,variant_id,sum(quantity) AS quantity FROM transfers GROUP BY warehouse_id,variant_id
  ), display AS (
    SELECT k.*,v.sku,coalesce(l.physical,0) AS physical,coalesce(l.available,0) AS available,coalesce(l.reserved,0) AS reserved,
      coalesce(l.unusable,0) AS unusable,coalesce(t.quantity,0) AS transit,l.age,ip.reorder_point,l.gaps,l.value,
      public.f07_allowed(p_org,p_actor,'inventory:read',ARRAY[k.warehouse_id]) AS full_stock
    FROM keys k JOIN public.product_variants v ON (v.organization_id,v.id)=(p_org,k.variant_id)
    LEFT JOIN lot_totals l USING (warehouse_id,variant_id) LEFT JOIN transit_totals t USING (warehouse_id,variant_id)
    LEFT JOIN public.inventory_policies ip ON (ip.organization_id,ip.warehouse_id,ip.variant_id)=(p_org,k.warehouse_id,k.variant_id)
  )
  SELECT d.warehouse_id||'/'||d.variant_id,public.f17_data_row(d.warehouse_id||'/'||d.variant_id,d.sku,d.warehouse_id,d.variant_id,
    jsonb_build_object('available',d.available::text,'physical',CASE WHEN d.full_stock THEN d.physical::text END,
      'reserved',CASE WHEN d.full_stock THEN d.reserved::text END,'unusable',CASE WHEN d.full_stock THEN d.unusable::text END,
      'transit',CASE WHEN d.full_stock AND public.f07_allowed(p_org,p_actor,'transfer:read',ARRAY[d.warehouse_id]) THEN d.transit::text END,
      'threshold',d.reorder_point::text,'age',CASE WHEN d.full_stock THEN d.age::text END,
      'inventoryValue',CASE WHEN p_money AND coalesce(d.gaps,0)=0 THEN round(coalesce(d.value,0),public.f09_digits(p_currency))::text END))
  FROM display d
  UNION ALL SELECT '@totals',jsonb_build_object('lowStock',(SELECT count(*) FROM display WHERE available<reorder_point)::text,
    'costGaps',CASE WHEN p_money THEN (SELECT count(*) FROM lots WHERE no_cost)::text END,
    'inventoryValue',CASE WHEN p_money AND NOT EXISTS (SELECT FROM lots WHERE no_cost)
      THEN round(coalesce((SELECT sum(physical::numeric*unit_cost/base_per_unit) FROM lots),0),public.f09_digits(p_currency))::text END,
    'usableValue',CASE WHEN p_money AND NOT EXISTS (SELECT FROM lots WHERE no_cost AND physical>unusable)
      THEN round(coalesce((SELECT sum((physical-unusable)::numeric*unit_cost/base_per_unit) FROM lots),0),public.f09_digits(p_currency))::text END,
    'unusableValue',CASE WHEN p_money AND NOT EXISTS (SELECT FROM lots WHERE no_cost AND unusable>0)
      THEN round(coalesce((SELECT sum(unusable::numeric*unit_cost/base_per_unit) FROM lots),0),public.f09_digits(p_currency))::text END,
    'transitValue',CASE WHEN p_money AND NOT EXISTS (SELECT FROM transfers WHERE no_cost)
      THEN round(coalesce((SELECT sum(quantity::numeric*unit_cost/base_per_unit) FROM transfers),0),public.f09_digits(p_currency))::text END)
$$;
--> statement-breakpoint
CREATE FUNCTION public.f17_warehouses(p_org uuid,p_sites uuid[]) RETURNS TABLE(key text,body jsonb)
LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $$
  WITH site AS (
    SELECT w.id,w.name,w.capacity_dimension,w.capacity_unit,w.capacity_value,
      sum(CASE WHEN u.dimension=w.capacity_dimension AND w.capacity_dimension IN ('mass','volume') THEN b.physical::numeric
        WHEN w.capacity_dimension='mass' AND v.weight_mg IS NOT NULL THEN ceil(b.physical::numeric*v.weight_mg/v.base_per_unit) END) AS used,
      count(*) FILTER (WHERE b.physical>0 AND (w.capacity_dimension IS NULL OR w.capacity_dimension='count'
        OR (u.dimension<>w.capacity_dimension AND NOT (w.capacity_dimension='mass' AND v.weight_mg IS NOT NULL)))) AS gaps
    FROM public.warehouses w LEFT JOIN public.inventory_balances b ON (b.organization_id,b.warehouse_id)=(p_org,w.id) AND b.physical>0
    LEFT JOIN public.product_variants v ON (v.organization_id,v.id)=(p_org,b.variant_id)
    LEFT JOIN public.units_of_measure u ON (u.organization_id,u.id)=(p_org,v.unit_id)
    WHERE w.organization_id=p_org AND w.id=ANY(p_sites) GROUP BY w.id
  )
  SELECT s.id::text,public.f17_data_row(s.id::text,s.name,s.id,s.id,jsonb_build_object('capacity',s.capacity_value::text,
    'capacityUnit',s.capacity_unit,'used',CASE WHEN s.gaps=0 AND s.capacity_dimension IN ('mass','volume') THEN (coalesce(s.used,0)/1000000)::text END,
    'utilization',CASE WHEN s.gaps=0 AND s.capacity_dimension IN ('mass','volume')
      THEN round(100*coalesce(s.used,0)/nullif(s.capacity_value*1000000,0),2)::text END,'incomplete',s.gaps::text)) FROM site s
$$;
--> statement-breakpoint
CREATE FUNCTION public.f17_expiry(p_org uuid,p_sites uuid[],p_now timestamptz) RETURNS TABLE(key text,body jsonb)
LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $$
  WITH aging AS (
    SELECT b.id,b.warehouse_id,b.variant_id,b.physical,v.sku,c.expires_on,c.expires_on-(p_now AT TIME ZONE c.expiry_timezone)::date AS days
    FROM public.stock_batches b JOIN public.stock_batch_codes c ON (c.organization_id,c.warehouse_id,c.variant_id,c.code)=(p_org,b.warehouse_id,b.variant_id,b.batch_code)
    JOIN public.product_variants v ON (v.organization_id,v.id)=(p_org,b.variant_id)
    WHERE b.organization_id=p_org AND b.warehouse_id=ANY(p_sites) AND b.physical>0
      AND c.expires_on<=(p_now AT TIME ZONE c.expiry_timezone)::date+30
  )
  SELECT a.expires_on||'/'||a.id,public.f17_data_row(a.expires_on||'/'||a.id,a.sku,a.warehouse_id,a.variant_id,
    jsonb_build_object('physical',a.physical::text,'expiry',a.expires_on::text,'daysRemaining',a.days::text)) FROM aging a
  UNION ALL SELECT '@totals',jsonb_build_object('expiredLots',(count(*) FILTER (WHERE days<=0))::text,
    'expiringLots',(count(*) FILTER (WHERE days>0))::text) FROM aging
$$;
--> statement-breakpoint
CREATE FUNCTION public.f17_cost_flow(p_org uuid,p_sites uuid[],p_start timestamptz,p_end timestamptz,p_currency text)
RETURNS TABLE(warehouse_id uuid,at timestamptz,quantity numeric,cost numeric,known boolean)
LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $$
  SELECT m.warehouse_id,m.occurred_at,-m.physical_delta::numeric,-m.physical_delta::numeric*b.unit_cost/i.base_per_unit,
    b.unit_cost IS NOT NULL AND b.currency=p_currency
  FROM public.stock_movements m JOIN public.stock_batches b ON (b.organization_id,b.id)=(p_org,m.batch_id)
  JOIN public.stock_reservations r ON (r.organization_id,r.id)=(p_org,m.reference_id)
  JOIN public.sales_order_items i ON (i.organization_id,i.id)=(p_org,r.sales_item_id)
  WHERE m.organization_id=p_org AND m.warehouse_id=ANY(p_sites) AND m.kind='SALES_DISPATCH'
    AND m.occurred_at>=p_start AND m.occurred_at<p_end
  UNION ALL
  SELECT r.warehouse_id,r.updated_at,-i.quantity::numeric,-i.quantity::numeric*b.unit_cost/s.base_per_unit,
    b.unit_cost IS NOT NULL AND b.currency=p_currency
  FROM public.sales_returns r JOIN public.sales_return_items i ON (i.organization_id,i.return_id)=(p_org,r.id)
  JOIN public.stock_batches b ON (b.organization_id,b.id)=(p_org,i.batch_id)
  JOIN public.sales_order_items s ON (s.organization_id,s.id)=(p_org,i.sale_item_id)
  WHERE r.organization_id=p_org AND r.warehouse_id=ANY(p_sites) AND r.status='executed'
    AND r.updated_at>=p_start AND r.updated_at<p_end AND i.receipt_lot_id IS NOT NULL
$$;
--> statement-breakpoint
CREATE FUNCTION public.f17_sales(p_org uuid,p_sites uuid[],p_money boolean,p_start timestamptz,p_end timestamptz,p_zone text,p_currency text)
RETURNS TABLE(key text,body jsonb) LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $$
  WITH orders AS MATERIALIZED (
    SELECT * FROM public.sales_orders WHERE organization_id=p_org AND warehouse_id=ANY(p_sites) AND status NOT IN ('draft','cancelled')
  ), cohort AS (
    SELECT * FROM orders WHERE created_at>=p_start AND created_at<p_end
  ), return_lines AS (
    SELECT r.id,r.updated_at,i.id AS item_id,o.warehouse_id,o.currency,i.unit_price,i.base_per_unit,i.discount_bps,
      sum(ri.quantity) AS quantity
    FROM orders o JOIN public.sales_returns r ON (r.organization_id,r.order_id)=(p_org,o.id)
    JOIN public.sales_return_items ri ON (ri.organization_id,ri.return_id)=(p_org,r.id)
    JOIN public.sales_order_items i ON (i.organization_id,i.id)=(p_org,ri.sale_item_id)
    WHERE r.status='executed' AND r.updated_at<p_end GROUP BY r.id,i.id,o.warehouse_id,o.currency
  ), rated_returns AS (
    SELECT r.*,sum(quantity) OVER (PARTITION BY item_id ORDER BY updated_at,id) AS cumulative FROM return_lines r
  ), dispatch AS (
    SELECT o.warehouse_id,(e.occurred_at AT TIME ZONE p_zone)::date AS day,o.subtotal-o.discount AS sales,0::numeric AS returns,
      o.currency=p_currency AS known
    FROM orders o JOIN public.sales_order_events e ON (e.organization_id,e.order_id)=(p_org,o.id)
    WHERE e.action='dispatch' AND e.occurred_at>=p_start AND e.occurred_at<p_end
    UNION ALL
    SELECT r.warehouse_id,(r.updated_at AT TIME ZONE p_zone)::date,0,
      (new_amount.subtotal-new_amount.discount)-(prior_amount.subtotal-prior_amount.discount),r.currency=p_currency
    FROM rated_returns r
    CROSS JOIN LATERAL public.f09_line_amounts(r.unit_price,r.cumulative::bigint,r.base_per_unit,0,r.discount_bps,public.f09_digits(r.currency)) new_amount
    CROSS JOIN LATERAL public.f09_line_amounts(r.unit_price,(r.cumulative-r.quantity)::bigint,r.base_per_unit,0,r.discount_bps,public.f09_digits(r.currency)) prior_amount
    WHERE r.updated_at>=p_start
  ), trend AS (
    SELECT day,warehouse_id,sum(sales) AS sales,sum(returns) AS returns,bool_and(known) AS known FROM dispatch GROUP BY day,warehouse_id
  ), cost AS (
    SELECT CASE WHEN coalesce(bool_and(known),true) THEN round(coalesce(sum(cost),0),public.f09_digits(p_currency)) END AS value
    FROM public.f17_cost_flow(p_org,p_sites,p_start,p_end,p_currency) WHERE p_money
  ), sales_totals AS (
    SELECT CASE WHEN p_money AND coalesce(bool_and(known),true) THEN coalesce(sum(sales),0) END AS sales,
      CASE WHEN p_money AND coalesce(bool_and(known),true) THEN coalesce(sum(returns),0) END AS returns FROM dispatch
  ), units AS (
    SELECT o.warehouse_id,i.variant_id,min(i.sku) AS sku,sum(i.ordered) AS ordered,sum(i.dispatched) AS dispatched,
      sum(i.dispatched) FILTER (WHERE o.status='delivered') AS delivered,sum(i.returned) AS returned
    FROM cohort o JOIN public.sales_order_items i ON (i.organization_id,i.order_id)=(p_org,o.id) GROUP BY o.warehouse_id,i.variant_id
  ), status AS (
    SELECT warehouse_id,status,count(*) AS total FROM cohort GROUP BY warehouse_id,status
  )
  SELECT '1/'||t.day||'/'||t.warehouse_id,public.f17_data_row('1/'||t.day||'/'||t.warehouse_id,t.day::text,t.warehouse_id,NULL,
    jsonb_build_object('sales',CASE WHEN p_money AND t.known THEN t.sales::text END,'returns',CASE WHEN p_money AND t.known THEN t.returns::text END,
      'netSales',CASE WHEN p_money AND t.known THEN (t.sales-t.returns)::text END)) FROM trend t WHERE p_money
  UNION ALL SELECT '2/'||s.warehouse_id||'/'||s.status,public.f17_data_row('2/'||s.warehouse_id||'/'||s.status,s.status,s.warehouse_id,NULL,
    jsonb_build_object('orders',s.total::text,'state',s.status)) FROM status s
  UNION ALL SELECT '3/'||u.warehouse_id||'/'||u.variant_id,public.f17_data_row('3/'||u.warehouse_id||'/'||u.variant_id,u.sku,u.warehouse_id,u.variant_id,
    jsonb_build_object('ordered',u.ordered::text,'dispatched',u.dispatched::text,'delivered',coalesce(u.delivered,0)::text,
      'returned',u.returned::text)) FROM units u
  UNION ALL SELECT '@totals',jsonb_build_object('sales',s.sales::text,'returns',s.returns::text,'netSales',(s.sales-s.returns)::text,
    'cogs',CASE WHEN p_money THEN c.value::text END,'margin',(s.sales-s.returns-c.value)::text,
    'orders',count(*)::text,'dispatchedOrders',(count(*) FILTER (WHERE o.status IN ('dispatched','delivered')))::text,
    'deliveredOrders',(count(*) FILTER (WHERE o.status='delivered'))::text,
    'openSales',(count(*) FILTER (WHERE o.status IN ('reserved','picking','packed','needs_reservation')))::text,
    'fulfillment',round(100*(count(*) FILTER (WHERE o.status IN ('dispatched','delivered')))::numeric/nullif(count(*),0),2)::text)
  FROM sales_totals s CROSS JOIN cost c LEFT JOIN cohort o ON true GROUP BY s.sales,s.returns,c.value
$$;
--> statement-breakpoint
CREATE FUNCTION public.f17_turnover(p_org uuid,p_sites uuid[],p_start timestamptz,p_end timestamptz,p_currency text)
RETURNS TABLE(key text,body jsonb) LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $$
  WITH balances AS MATERIALIZED (
    SELECT m.warehouse_id,m.batch_id,m.variant_id,coalesce(sum(m.physical_delta) FILTER (WHERE m.occurred_at<p_start),0) AS start_units,
      sum(m.physical_delta) AS end_units
    FROM public.stock_movements m WHERE m.organization_id=p_org AND m.warehouse_id=ANY(p_sites) AND m.occurred_at<p_end
    GROUP BY m.warehouse_id,m.batch_id,m.variant_id
  ), costs AS (
    SELECT q.warehouse_id,(q.start_units+q.end_units)*b.unit_cost/(2::numeric*v.base_per_unit) AS line_value,
      ((q.start_units=0 AND q.end_units=0) OR (b.unit_cost IS NOT NULL AND b.currency=p_currency
        AND (b.physical>0 OR v.updated_at<=b.received_at))) AS known
    FROM balances q JOIN public.stock_batches b ON (b.organization_id,b.id)=(p_org,q.batch_id)
    JOIN public.product_variants v ON (v.organization_id,v.id)=(p_org,q.variant_id)
  ), archive AS (
    SELECT warehouse_id,sum(line_value) AS cost,bool_and(known) AS known FROM costs GROUP BY GROUPING SETS ((warehouse_id),())
  ), cogs AS (
    SELECT warehouse_id,sum(cost) AS cost,bool_and(known) AS known FROM public.f17_cost_flow(p_org,p_sites,p_start,p_end,p_currency)
    GROUP BY GROUPING SETS ((warehouse_id),())
  ), combined AS (
    SELECT s.id,s.name,CASE WHEN coalesce(a.known,true) THEN coalesce(a.cost,0) END AS value,
      CASE WHEN coalesce(c.known,true) THEN coalesce(c.cost,0) END AS cost
    FROM (SELECT id,name FROM public.warehouses WHERE organization_id=p_org AND id=ANY(p_sites) UNION ALL SELECT NULL,'All selected warehouses') s
    LEFT JOIN archive a ON s.id IS NOT DISTINCT FROM a.warehouse_id LEFT JOIN cogs c ON s.id IS NOT DISTINCT FROM c.warehouse_id
  ), projected AS (
    SELECT id,name,jsonb_build_object('averageValue',round(value,public.f09_digits(p_currency))::text,
      'cogs',round(cost,public.f09_digits(p_currency))::text,'turnover',round(cost/nullif(value,0),4)::text) AS metrics FROM combined
  ) SELECT coalesce(id::text,'@totals'),CASE WHEN id IS NULL THEN metrics ELSE public.f17_data_row(id::text,name,id,id,metrics) END FROM projected
$$;
--> statement-breakpoint
CREATE FUNCTION public.f17_procurement(p_org uuid,p_sites uuid[],p_money boolean,p_suppliers boolean,
  p_start timestamptz,p_end timestamptz,p_currency text)
RETURNS TABLE(key text,body jsonb) LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $$
  WITH orders AS MATERIALIZED (
    SELECT * FROM public.purchase_orders WHERE organization_id=p_org AND warehouse_id=ANY(p_sites) AND status NOT IN ('draft','cancelled')
  ), documents AS MATERIALIZED (
    SELECT r.id,r.received_at,o.id AS order_id,o.warehouse_id,o.supplier_id,o.expected_on,o.issued_at,o.revision,o.currency,w.timezone
    FROM orders o JOIN public.goods_receipts r ON (r.organization_id,r.order_id)=(p_org,o.id)
    JOIN public.warehouses w ON (w.organization_id,w.id)=(p_org,o.warehouse_id) WHERE r.received_at<p_end
  ), receipts AS (
    SELECT d.*,i.variant_id,po.sku,i.original_accepted+i.original_held AS received,
      i.original_accepted+i.inspection_accepted AS accepted,i.original_rejected+i.inspection_rejected AS rejected,
      i.original_held-i.inspection_accepted-i.inspection_rejected AS pending,
      po.unit_price*(i.original_accepted+i.original_held)::numeric/po.base_per_unit AS cost
    FROM documents d JOIN public.goods_receipt_items i ON (i.organization_id,i.receipt_id)=(p_org,d.id)
    JOIN public.purchase_order_items po ON (po.organization_id,po.id)=(p_org,i.item_id) WHERE d.received_at>=p_start
  ), returns AS (
    SELECT r.warehouse_id,r.variant_id,o.supplier_id,r.quantity,b.unit_cost*r.quantity::numeric/i.base_per_unit AS cost,b.currency
    FROM public.purchase_returns d JOIN orders o ON o.id=d.order_id
    JOIN public.purchase_return_items r ON (r.organization_id,r.return_id)=(p_org,d.id)
    JOIN public.goods_receipt_items g ON (g.organization_id,g.id)=(p_org,r.receipt_item_id)
    JOIN public.purchase_order_items i ON (i.organization_id,i.id)=(p_org,g.item_id)
    JOIN public.stock_batches b ON (b.organization_id,b.id)=(p_org,r.lot_id)
    WHERE d.organization_id=p_org AND d.status='executed' AND d.updated_at>=p_start AND d.updated_at<p_end
  ), costs AS (
    SELECT currency,cost FROM receipts UNION ALL SELECT currency,-cost FROM returns
  ), quality AS (
    SELECT r.warehouse_id,r.supplier_id,r.variant_id,min(r.sku) AS sku,sum(r.received) AS received,sum(r.rejected) AS rejected,
      sum(r.accepted) AS accepted,sum(r.pending) AS pending
    FROM receipts r GROUP BY r.warehouse_id,r.supplier_id,r.variant_id
  ), first_receipts AS (
    SELECT DISTINCT ON (d.order_id) d.* FROM documents d ORDER BY d.order_id,d.received_at,d.id
  ), performance AS (
    SELECT d.warehouse_id,d.supplier_id,count(*) AS samples,
      round(avg((d.received_at AT TIME ZONE d.timezone)::date-(d.issued_at AT TIME ZONE d.timezone)::date),2) AS lead,
      count(*) FILTER (WHERE d.expected_on IS NOT NULL AND d.revision=1) AS promised,
      count(*) FILTER (WHERE d.revision=1 AND (d.received_at AT TIME ZONE d.timezone)::date<=d.expected_on) AS timely
    FROM first_receipts d WHERE d.received_at>=p_start AND d.issued_at IS NOT NULL GROUP BY d.warehouse_id,d.supplier_id
  )
  SELECT '1/'||p.warehouse_id||'/'||p.supplier_id,public.f17_data_row('1/'||p.warehouse_id||'/'||p.supplier_id,s.name,p.warehouse_id,p.supplier_id,
    jsonb_build_object('leadDays',p.lead::text,'promised',p.promised::text,'receivedOrders',p.samples::text,
      'onTime',round(100*p.timely::numeric/nullif(p.promised,0),2)::text))
    FROM performance p JOIN public.suppliers s ON (s.organization_id,s.id)=(p_org,p.supplier_id) WHERE p_suppliers
  UNION ALL SELECT '2/'||q.warehouse_id||'/'||q.supplier_id||'/'||q.variant_id,
    public.f17_data_row('2/'||q.warehouse_id||'/'||q.supplier_id||'/'||q.variant_id,
      CASE WHEN p_suppliers THEN s.name||' · '||q.sku ELSE q.sku END,q.warehouse_id,q.variant_id,
      jsonb_build_object('received',q.received::text,'accepted',q.accepted::text,'rejected',q.rejected::text,'pendingInspection',q.pending::text,
        'rejection',round(100*q.rejected/nullif(q.rejected+q.accepted,0),2)::text))
    FROM quality q JOIN public.suppliers s ON (s.organization_id,s.id)=(p_org,q.supplier_id) WHERE p_suppliers
  UNION ALL SELECT '2/'||q.warehouse_id||'/'||q.variant_id,public.f17_data_row('2/'||q.warehouse_id||'/'||q.variant_id,
    min(q.sku),q.warehouse_id,q.variant_id,jsonb_build_object('received',sum(q.received)::text,'accepted',sum(q.accepted)::text,'rejected',sum(q.rejected)::text,
      'pendingInspection',sum(q.pending)::text,'rejection',round(100*sum(q.rejected)/nullif(sum(q.rejected)+sum(q.accepted),0),2)::text))
    FROM quality q WHERE NOT p_suppliers GROUP BY q.warehouse_id,q.variant_id
  UNION ALL SELECT '3/'||o.warehouse_id||'/'||i.variant_id,public.f17_data_row('3/'||o.warehouse_id||'/'||i.variant_id,min(i.sku),
    o.warehouse_id,i.variant_id,jsonb_build_object('ordered',sum(i.ordered)::text))
    FROM orders o JOIN public.purchase_order_items i ON (i.organization_id,i.order_id)=(p_org,o.id)
    WHERE NOT p_suppliers AND o.issued_at>=p_start AND o.issued_at<p_end GROUP BY o.warehouse_id,i.variant_id
  UNION ALL SELECT '4/'||r.warehouse_id||'/'||r.variant_id,public.f17_data_row('4/'||r.warehouse_id||'/'||r.variant_id,min(v.sku),
    r.warehouse_id,r.variant_id,jsonb_build_object('returned',sum(r.quantity)::text))
    FROM returns r JOIN public.product_variants v ON (v.organization_id,v.id)=(p_org,r.variant_id)
    WHERE NOT p_suppliers GROUP BY r.warehouse_id,r.variant_id
  UNION ALL SELECT '@totals',jsonb_build_object('receipts',(SELECT count(DISTINCT id) FROM receipts)::text,
    'issued',(SELECT count(*) FROM orders WHERE issued_at>=p_start AND issued_at<p_end)::text,
    'openPurchases',(SELECT count(*) FROM orders WHERE status IN ('pending_approval','approved','sent','partially_received','amendment_pending')
      AND created_at>=p_start AND created_at<p_end)::text,
    'expenditure',CASE WHEN p_money AND NOT EXISTS (SELECT FROM costs WHERE cost IS NULL OR currency IS DISTINCT FROM p_currency)
      THEN round(coalesce((SELECT sum(cost) FROM costs),0),public.f09_digits(p_currency))::text END)
$$;
--> statement-breakpoint
CREATE FUNCTION public.f17_stockouts(p_org uuid,p_sites uuid[],p_from date,p_to date)
RETURNS TABLE(key text,body jsonb) LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $$
  WITH observed AS (
    SELECT d.warehouse_id,d.variant_id,d.business_date AS day,bool_or(d.kind='known_unmet') AS shortage
    FROM public.demand_history d WHERE d.organization_id=p_org AND d.warehouse_id=ANY(p_sites)
      AND d.business_date BETWEEN p_from AND p_to AND d.kind IN ('ordered','known_unmet')
    GROUP BY d.warehouse_id,d.variant_id,d.business_date
  ), ranges AS (
    SELECT warehouse_id,variant_id,day,day-(row_number() OVER (PARTITION BY warehouse_id,variant_id ORDER BY day))::int AS island
    FROM observed WHERE shortage
  ), episodes AS (
    SELECT warehouse_id,variant_id,max(days) AS longest,count(*) AS total FROM
      (SELECT warehouse_id,variant_id,island,count(*) AS days FROM ranges GROUP BY warehouse_id,variant_id,island) runs
    GROUP BY warehouse_id,variant_id
  ), by_sku AS (
    SELECT o.warehouse_id,o.variant_id,count(*) AS observed_days,count(*) FILTER (WHERE o.shortage) AS shortage_days
    FROM observed o GROUP BY o.warehouse_id,o.variant_id
  ), facts AS (
    SELECT b.*,coalesce(e.total,0) AS episodes,coalesce(e.longest,0) AS longest,v.sku FROM by_sku b
    JOIN public.product_variants v ON (v.organization_id,v.id)=(p_org,b.variant_id) LEFT JOIN episodes e USING (warehouse_id,variant_id)
  )
  SELECT f.warehouse_id||'/'||f.variant_id,public.f17_data_row(f.warehouse_id||'/'||f.variant_id,f.sku,f.warehouse_id,f.variant_id,
    jsonb_build_object('observedDays',f.observed_days::text,'missingDays',(p_to-p_from+1-f.observed_days)::text,
      'coverage',round(100*f.observed_days::numeric/(p_to-p_from+1),2)::text,'stockoutDays',f.shortage_days::text,
      'frequency',round(100*f.shortage_days::numeric/nullif(f.observed_days,0),2)::text,'episodes',f.episodes::text,'longest',f.longest::text)) FROM facts f
  UNION ALL SELECT '@totals',jsonb_build_object('observedDays',coalesce(sum(observed_days),0)::text,
    'stockoutDays',coalesce(sum(shortage_days),0)::text,'frequency',round(100*sum(shortage_days)/nullif(sum(observed_days),0),2)::text,
    'episodes',coalesce(sum(episodes),0)::text,'longest',max(longest)::text) FROM facts
$$;
--> statement-breakpoint
CREATE FUNCTION public.f17_forecast_source(p_org uuid,p_sites uuid[],p_start timestamptz,p_end timestamptz,p_trend boolean)
RETURNS TABLE(id uuid,warehouse_id uuid,variant_id uuid,training_end date,model text,status text,quality jsonb,selected jsonb,baseline jsonb,points jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT r.id,r.warehouse_id,r.variant_id,r.training_end,r.model,r.status,r.quality,s.evaluation->'holdout',base.evaluation->'holdout',
    CASE WHEN p_trend THEN (SELECT jsonb_agg(jsonb_build_object('day',p.day,'expected',p.expected::text) ORDER BY p.day)
      FROM public.demand_forecasts p WHERE (p.organization_id,p.run_id)=(p_org,r.id)) END
  FROM (SELECT DISTINCT ON (f.warehouse_id,f.variant_id) f.* FROM public.forecast_runs f
    WHERE f.organization_id=p_org AND p_org=nullif(current_setting('app.organization_id',true),'')::uuid AND f.warehouse_id=ANY(p_sites)
      AND f.completed_at>=p_start AND f.completed_at<p_end
    ORDER BY f.warehouse_id,f.variant_id,f.completed_at DESC,f.id DESC) r
  LEFT JOIN public.forecast_evaluations s ON (s.organization_id,s.run_id,s.model)=(p_org,r.id,r.model)
  LEFT JOIN public.forecast_evaluations base ON (base.organization_id,base.run_id,base.model)=(p_org,r.id,'naive')
$$;
--> statement-breakpoint
CREATE FUNCTION public.f17_forecasts(p_org uuid,p_sites uuid[],p_start timestamptz,p_end timestamptz,p_trend boolean)
RETURNS TABLE(key text,body jsonb) LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $$
  SELECT '1/'||f.id,public.f17_data_row('1/'||f.id,v.sku,f.warehouse_id,f.variant_id,jsonb_build_object('state',f.status,
    'observations',coalesce(f.selected->>'observations','0'),'coverage',round(100*(f.selected->>'coverage')::numeric,2)::text,
    'mae',f.selected->>'mae','wape',round(100*(f.selected->>'wape')::numeric,2)::text,
    'bias',CASE WHEN (f.selected->>'observations')::int>0 THEN f.selected->>'signedBias' END,
    'baselineMae',f.baseline->>'mae','baselineWape',round(100*(f.baseline->>'wape')::numeric,2)::text,
    'freshness',CASE WHEN f.training_end<(statement_timestamp() AT TIME ZONE w.timezone)::date-1 THEN 'Old training date' ELSE 'Current training date' END))
  FROM public.f17_forecast_source(p_org,p_sites,p_start,p_end,p_trend) f
  JOIN public.product_variants v ON (v.organization_id,v.id)=(p_org,f.variant_id)
  JOIN public.warehouses w ON (w.organization_id,w.id)=(p_org,f.warehouse_id)
  UNION ALL SELECT '0/'||r.id||'/'||(d.value->>'day'),public.f17_data_row('0/'||r.id||'/'||(d.value->>'day'),
    d.value->>'day',r.warehouse_id,r.variant_id,jsonb_build_object('forecastExpected',d.value->>'expected'))
  FROM (SELECT * FROM public.f17_forecast_source(p_org,p_sites,p_start,p_end,true) WHERE p_trend AND status='succeeded'
    ORDER BY warehouse_id,variant_id LIMIT 1) r CROSS JOIN LATERAL jsonb_array_elements(r.points) d(value)
$$;
--> statement-breakpoint
CREATE FUNCTION public.f17_recommendations(p_org uuid,p_actor uuid,p_sites uuid[],p_start timestamptz,p_end timestamptz)
RETURNS TABLE(key text,body jsonb) LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $$
  WITH records AS MATERIALIZED (
    SELECT r,public.f16_state(r,statement_timestamp()) AS state,
      public.f16_outcome(r,p_actor) AS outcome,v.sku,
      EXISTS (SELECT FROM public.recommendation_actions a WHERE (a.organization_id,a.recommendation_id)=(p_org,r.id)) AS reviewed,
      EXISTS (SELECT FROM public.recommendation_actions a WHERE (a.organization_id,a.recommendation_id,a.action)=(p_org,r.id,'approve')) AS approved
    FROM public.recommendations r JOIN public.product_variants v ON (v.organization_id,v.id)=(p_org,r.variant_id)
    WHERE r.organization_id=p_org AND r.warehouse_id=ANY(p_sites) AND r.created_at>=p_start AND r.created_at<p_end
      AND public.f16_visible(r,p_actor)
  )
  SELECT (r).id::text,public.f17_data_row((r).id::text,sku||' · '||(r).kind,(r).warehouse_id,(r).id,
    jsonb_build_object('state',state,'linked',outcome->>'status','fulfilled',outcome->>'fulfilled',
      'estimatedQuantity',(r).data#>>'{action,quantity}','realized',NULL,
      'estimatedCash',CASE WHEN (public.f15_visibility(p_org,p_actor,(r).warehouse_id,(r).source_warehouse_id)->>'money')::boolean
        AND ((r).kind='redistribution' OR EXISTS (SELECT FROM public.f12_live_grants(p_org,p_actor) WHERE permission_key='supplier:read'))
        THEN coalesce((r).financial->>'estimatedCashOutlay',(r).financial->>'transferCashOutlay') END)) FROM records
  UNION ALL SELECT '@totals',jsonb_build_object('pending',(count(*) FILTER (WHERE state='pending'))::text,
    'reviewed',(count(*) FILTER (WHERE reviewed))::text,'approved',(count(*) FILTER (WHERE approved))::text,
    'executed',(count(*) FILTER (WHERE state='executed'))::text,'rejectedRecommendations',(count(*) FILTER (WHERE state='rejected'))::text,
    'expired',(count(*) FILTER (WHERE state='expired'))::text,'superseded',(count(*) FILTER (WHERE state='superseded'))::text,
    'reviewRate',round(100*(count(*) FILTER (WHERE reviewed))::numeric/nullif(count(*),0),2)::text,
    'executionRate',round(100*(count(*) FILTER (WHERE state='executed'))::numeric/nullif(count(*) FILTER (WHERE approved),0),2)::text,
    'realized',NULL) FROM records
$$;
--> statement-breakpoint
CREATE FUNCTION public.f17_report(p_org uuid,p_actor uuid,p_report text,p_filters jsonb,p_page int,p_limit int,p_dashboard boolean)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path=pg_catalog,pg_temp AS $$
DECLARE sites uuid[]; money boolean; location uuid:=(p_filters->>'warehouseId')::uuid;
  day_from date; day_to date; today date; zone text; currency text; start_at timestamptz; end_at timestamptz;
  now_at timestamptz:=statement_timestamp(); rows jsonb; totals jsonb;
BEGIN
  SELECT o.timezone,o.currency INTO STRICT zone,currency FROM public.organizations o WHERE o.id=p_org AND o.status='active';
  today:=(now_at AT TIME ZONE zone)::date;
  day_to:=coalesce((p_filters->>'to')::date,today);
  day_from:=coalesce((p_filters->>'from')::date,day_to-29);
  IF day_to<day_from OR day_to-day_from>365 OR day_to>today OR p_page NOT BETWEEN 1 AND 200 OR p_limit NOT BETWEEN 1 AND 10000
  THEN RAISE EXCEPTION USING ERRCODE='SG422'; END IF;
  start_at:=day_from::timestamp AT TIME ZONE zone;
  end_at:=least((day_to+1)::timestamp AT TIME ZONE zone,now_at);
  SELECT array_agg(id ORDER BY id),bool_and(finance) INTO sites,money FROM public.f17_sites(p_org,p_actor,p_report,location);
  IF sites IS NULL THEN
    IF p_dashboard THEN RETURN NULL; END IF;
    IF location IS NOT NULL OR NOT EXISTS (SELECT FROM public.f12_live_grants(p_org,p_actor) WHERE permission_key='warehouse:read')
      OR EXISTS (SELECT FROM public.warehouses WHERE organization_id=p_org AND status='active')
    THEN RAISE EXCEPTION USING ERRCODE='SG403'; END IF;
    sites:=ARRAY[]::uuid[];
    money:=false;
  END IF;
  WITH data AS MATERIALIZED (
    SELECT * FROM public.f17_inventory(p_org,p_actor,sites,money,NOT p_dashboard,zone,currency,now_at) WHERE p_report='inventory'
    UNION ALL SELECT * FROM public.f17_warehouses(p_org,sites) WHERE p_report='warehouses'
    UNION ALL SELECT * FROM public.f17_expiry(p_org,sites,now_at) WHERE p_report='expiry'
    UNION ALL SELECT * FROM public.f17_turnover(p_org,sites,start_at,end_at,currency) WHERE p_report='turnover'
    UNION ALL SELECT * FROM public.f17_sales(p_org,sites,money,start_at,end_at,zone,currency) WHERE p_report='sales'
    UNION ALL SELECT * FROM public.f17_procurement(p_org,sites,money,p_report='suppliers',start_at,end_at,currency) WHERE p_report IN ('procurement','suppliers')
    UNION ALL SELECT * FROM public.f17_stockouts(p_org,sites,day_from,day_to) WHERE p_report='stockouts'
    UNION ALL SELECT * FROM public.f17_forecasts(p_org,sites,start_at,end_at,p_dashboard) WHERE p_report='forecast-accuracy'
    UNION ALL SELECT * FROM public.f17_recommendations(p_org,p_actor,sites,start_at,end_at) WHERE p_report='recommendations'
  )
  SELECT coalesce((SELECT jsonb_agg(body ORDER BY key) FROM (SELECT * FROM data WHERE key<>'@totals'
    ORDER BY key OFFSET (p_page-1)*p_limit LIMIT p_limit+1) page),'[]'::jsonb),
    coalesce((SELECT body FROM data WHERE key='@totals'),'{}'::jsonb) INTO rows,totals;
  RETURN jsonb_build_object('snapshot',jsonb_build_object('from',day_from,'to',day_to,'timezone',zone,'currency',currency,
    'asOf',now_at,'warehouseId',location),'report',p_report,'totals',totals,
    'rows',rows-p_limit,'page',p_page,'hasMore',jsonb_array_length(rows)>p_limit);
END $$;
--> statement-breakpoint
CREATE FUNCTION public.f17_actor(p_org uuid,p_session text,p_write boolean) RETURNS uuid
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
DECLARE actor uuid;
BEGIN
  SELECT member_id INTO actor FROM public.f12_live_actor(p_org,p_session,p_write);
  IF actor IS NULL THEN RAISE EXCEPTION USING ERRCODE='SG403'; END IF;
  PERFORM set_config('app.organization_id',p_org::text,true);
  RETURN actor;
END $$;
--> statement-breakpoint
CREATE FUNCTION public.f17_dashboard(p_org uuid,p_actor uuid,p_filters jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,pg_temp AS $$
DECLARE location uuid:=(p_filters->>'warehouseId')::uuid; snapshot jsonb; report_name text; reports jsonb:='{}'::jsonb;
  data jsonb; metrics jsonb:='{}'::jsonb; activity jsonb; zone text; currency text; today date; from_day date; to_day date;
  start_at timestamptz; end_at timestamptz; approvals bigint; approval_sites uuid[];
BEGIN
  IF location IS NOT NULL AND NOT public.f07_allowed(p_org,p_actor,'warehouse:read',ARRAY[location])
  THEN RAISE EXCEPTION USING ERRCODE='SG403'; END IF;
  SELECT o.timezone,o.currency INTO STRICT zone,currency FROM public.organizations o WHERE o.id=p_org AND o.status='active';
  today:=(statement_timestamp() AT TIME ZONE zone)::date;
  to_day:=coalesce((p_filters->>'to')::date,today);
  from_day:=coalesce((p_filters->>'from')::date,to_day-29);
  IF to_day<from_day OR to_day-from_day>365 OR to_day>today THEN RAISE EXCEPTION USING ERRCODE='SG422'; END IF;
  start_at:=from_day::timestamp AT TIME ZONE zone;
  end_at:=least((to_day+1)::timestamp AT TIME ZONE zone,statement_timestamp());
  snapshot:=jsonb_build_object('from',from_day,'to',to_day,'timezone',zone,'currency',currency,
    'asOf',statement_timestamp(),'warehouseId',location);
  FOREACH report_name IN ARRAY ARRAY['inventory','sales','procurement','warehouses','expiry','forecast-accuracy','recommendations'] LOOP
    data:=public.f17_report(p_org,p_actor,report_name,p_filters,1,12,true);
    IF data IS NOT NULL THEN
      reports:=reports||jsonb_build_object(report_name,data);
      metrics:=metrics||coalesce(data->'totals','{}'::jsonb);
    END IF;
  END LOOP;
  SELECT array_agg(w.id) INTO approval_sites FROM public.warehouses w WHERE w.organization_id=p_org AND w.status='active'
    AND (location IS NULL OR w.id=location) AND public.f07_allowed(p_org,p_actor,'purchase:approve',ARRAY[w.id]);
  IF approval_sites IS NOT NULL THEN
    SELECT count(*) INTO approvals FROM public.purchase_orders o WHERE o.organization_id=p_org AND o.warehouse_id=ANY(approval_sites)
      AND o.status='pending_approval' AND o.created_at>=start_at AND o.created_at<end_at
      AND p_actor NOT IN (o.creator_id,o.requester_id) AND public.f09_grant(p_org,p_actor,o.warehouse_id)>=o.total;
    metrics:=metrics||jsonb_build_object('approvals',approvals::text);
  END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'label',label,'at',at) ORDER BY at DESC,id),'[]'::jsonb) INTO activity FROM (
    SELECT r.id,'Goods receipt recorded' AS label,r.received_at AS at FROM public.goods_receipts r
    JOIN public.purchase_orders o ON (o.organization_id,o.id)=(p_org,r.order_id)
    WHERE r.organization_id=p_org AND r.received_at>=start_at AND r.received_at<end_at AND (location IS NULL OR o.warehouse_id=location)
      AND public.f09_can_read(o,p_actor)
    UNION ALL SELECT e.id,CASE e.action WHEN 'deliver' THEN 'Sales order delivered' ELSE 'Sales order dispatched' END,e.occurred_at
    FROM public.sales_order_events e JOIN public.sales_orders o ON (o.organization_id,o.id)=(p_org,e.order_id)
    WHERE e.organization_id=p_org AND e.occurred_at>=start_at AND e.occurred_at<end_at AND e.action IN ('deliver','dispatch')
      AND (location IS NULL OR o.warehouse_id=location) AND public.f07_allowed(p_org,p_actor,'sales:read',ARRAY[o.warehouse_id])
    ORDER BY at DESC,id LIMIT 8
  ) events;
  RETURN jsonb_build_object('snapshot',snapshot,'reports',reports,'metrics',metrics,'activity',activity);
END $$;
--> statement-breakpoint
CREATE FUNCTION public.f17_read(p_org uuid,p_session text,p_report text,p_filters jsonb,p_page int)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE actor uuid:=public.f17_actor(p_org,p_session,false); results jsonb;
BEGIN
  IF p_report='dashboard' THEN RETURN public.f17_dashboard(p_org,actor,p_filters); END IF;
  IF p_report IS NULL OR p_report NOT IN ('inventory','sales','procurement','suppliers','warehouses','stockouts',
    'expiry','turnover','forecast-accuracy','recommendations') THEN RAISE EXCEPTION USING ERRCODE='SG422'; END IF;
  results:=public.f17_report(p_org,actor,p_report,p_filters,p_page,50,false);
  RETURN results;
END $$;
--> statement-breakpoint
DO $$
DECLARE helper text:=CASE current_database() WHEN 'supplygrid_test' THEN 'supplygrid_test_tenant_bootstrap' ELSE 'supplygrid_tenant_bootstrap' END;
  api text:=CASE current_database() WHEN 'supplygrid_test' THEN 'supplygrid_test_runtime' ELSE 'supplygrid_app' END;
  proc record;
BEGIN
  EXECUTE format('GRANT CREATE ON SCHEMA public TO %I',helper);
  EXECUTE format('GRANT UPDATE (active) ON public.permissions TO %I',helper);
  FOR proc IN SELECT p.oid::regprocedure::text AS signature,p.proname FROM pg_proc p
    WHERE p.pronamespace='public'::regnamespace AND starts_with(p.proname,'f17_')
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC',proc.signature);
    IF proc.proname='f17_forecast_source' THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I',proc.signature,helper);
    ELSE
      EXECUTE format('ALTER FUNCTION %s OWNER TO %I',proc.signature,helper);
      IF proc.proname='f17_read' THEN
        EXECUTE format('SET LOCAL ROLE %I',helper);
        EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I',proc.signature,api);
        RESET ROLE;
      END IF;
    END IF;
  END LOOP;
  EXECUTE format('SET LOCAL ROLE %I',helper);
END $$;
--> statement-breakpoint
UPDATE public.permissions SET active=true WHERE key IN ('analytics:financial:read','analytics:procurement:read');
--> statement-breakpoint
RESET ROLE;
--> statement-breakpoint
DO $$
DECLARE helper text:=CASE current_database() WHEN 'supplygrid_test' THEN 'supplygrid_test_tenant_bootstrap' ELSE 'supplygrid_tenant_bootstrap' END;
BEGIN
  EXECUTE format('REVOKE UPDATE (active) ON public.permissions FROM %I',helper);
  EXECUTE format('REVOKE CREATE ON SCHEMA public FROM %I',helper);
END $$;
