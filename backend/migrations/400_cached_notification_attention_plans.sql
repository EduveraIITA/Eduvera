-- Reuse scalar query plans inside the typed attention and chat authorization
-- chain. A long bell read repeatedly initializes the older SQL-language
-- authorization functions even with the outer visibility plans cached. Keep
-- the current predicates, defaults, signatures and grants unchanged.
DO $migration$
DECLARE
  fn record;
  body text;
BEGIN
  FOR fn IN
    SELECT p.oid,p.proname,p.prosrc,pg_get_function_arguments(p.oid) AS arguments,
      p.provolatile,p.prosecdef,p.proisstrict,p.proparallel,p.procost,p.proconfig,
      p.proargdefaults,p.prorettype
    FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    JOIN pg_language l ON l.oid=p.prolang
    WHERE n.nspname='public' AND l.lanname='sql' AND (
      (p.proname ~ '^notification_attention_(is_currently_authorized(_before_.*)?|authorized_before_event_portals)$'
        AND p.proargtypes='2950 2950'::oidvector)
      OR (p.proname IN ('chat_actor_has_class_scope','chat_actor_has_student_scope','chat_actor_is_current_participant','staff_has_conversation_permission','staff_has_student_permission')
        AND p.proargtypes='2950 2950 25 2950'::oidvector)
      OR (p.proname='staff_has_class_permission' AND p.proargtypes='2950 2950 25 2950 1082'::oidvector)
      OR (p.proname='staff_has_resource_permission' AND p.proargtypes='2950 2950 25 25 2950 1082'::oidvector)
      OR (p.proname='schedule_teacher_assigned' AND p.proargtypes='2950 2950 2950 1082'::oidvector)
    )
  LOOP
    IF fn.provolatile<>'s' OR fn.prosecdef OR fn.proisstrict OR fn.proparallel<>'u'
      OR fn.procost<>100 OR fn.proconfig IS DISTINCT FROM ARRAY['search_path=public']::text[]
      OR fn.prorettype<>'boolean'::regtype
      OR fn.prosrc !~* '^[[:space:]]*SELECT[[:space:]]' THEN
      RAISE EXCEPTION 'Unexpected visibility function contract: %',fn.proname;
    END IF;
    -- SQL named parameters defer to a matching column name. Match that rule
    -- in the cached PL/pgSQL expression and keep the exact predicate text.
    body := E'#variable_conflict use_column\nBEGIN\n  RETURN ('
      || regexp_replace(regexp_replace(fn.prosrc,'[[:space:]]+$',''),';$','') || E');\nEND;';
    EXECUTE format('CREATE OR REPLACE FUNCTION public.%I(%s) RETURNS boolean LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=public AS %L',
      fn.proname,fn.arguments,body);
  END LOOP;
END
$migration$;

-- Existing durable keys are stored as text in notification metadata. These
-- indexes support the exact text comparisons without parsing malformed legacy
-- payloads or weakening the current authority predicates.
CREATE INDEX event_outbox_notification_text_id_idx ON event_outbox ((id::text));
CREATE INDEX school_notice_recipients_notification_text_id_idx ON school_notice_recipients ((id::text));
CREATE INDEX event_outbox_calendar_attention_idx ON event_outbox
  (school_id, (COALESCE(payload->>'date',payload->>'starts_on')))
  WHERE event_type='calendar.updated';
