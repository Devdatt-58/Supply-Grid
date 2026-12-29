-- Custom SQL migration file, put your code below! --
CREATE FUNCTION public.f13_queue_claim(p_types text[],p_limit integer)
RETURNS TABLE(id uuid,type text,generation integer,attempt integer,token uuid)
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  WITH ready AS (
    SELECT j.id FROM public.job_execution_records j WHERE j.type=ANY(p_types) AND j.state='pending'
      AND j.available_at<=clock_timestamp() AND (j.publish_until IS NULL OR j.publish_until<=clock_timestamp())
      AND (j.queued_at IS NULL OR j.queued_at<=clock_timestamp()-interval '30 seconds')
    ORDER BY j.available_at,j.id LIMIT greatest(0,least(p_limit,8)) FOR UPDATE SKIP LOCKED
  ) UPDATE public.job_execution_records j SET publish_token=gen_random_uuid(),publish_until=clock_timestamp()+interval '12 seconds'
    FROM ready WHERE ready.id=j.id RETURNING j.id,j.type,j.generation,j.attempts+1,j.publish_token
$$;
--> statement-breakpoint
DO $$
DECLARE worker text:=CASE current_database() WHEN 'supplygrid_test' THEN 'supplygrid_test_worker' ELSE 'supplygrid_worker' END;
BEGIN
  REVOKE ALL ON FUNCTION public.f13_queue_claim(text[],integer) FROM PUBLIC;
  EXECUTE format('GRANT EXECUTE ON FUNCTION public.f13_queue_claim(text[],integer) TO %I',worker);
END $$;
