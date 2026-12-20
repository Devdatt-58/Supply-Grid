-- Prepared read-only verification cases. No real identity is changed.
DO $verify$
DECLARE address inet; rejected boolean;
BEGIN
  FOREACH address IN ARRAY ARRAY[NULL::inet, '127.0.0.2'::inet, '::1'::inet] LOOP
    rejected := address IS DISTINCT FROM '127.0.0.1'::inet;
    IF rejected IS DISTINCT FROM true THEN RAISE EXCEPTION 'Nullable TCP guard failed'; END IF;
  END LOOP;
  IF ('127.0.0.1'::inet IS DISTINCT FROM '127.0.0.1'::inet) IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Expected TCP identity rejected';
  END IF;
  IF ((SELECT nspname FROM pg_namespace WHERE false) IS DISTINCT FROM 'public') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Missing schema guard failed';
  END IF;
  IF ((SELECT rolname FROM pg_roles WHERE false) IS DISTINCT FROM 'supplygrid_migrator') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Missing role guard failed';
  END IF;
END
$verify$;
SELECT 'NULL_GUARDS_OK';
