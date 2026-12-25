-- MB13 disposable-only extension of MB12 native fixture; no schemas outside native fixture.
DO $$ BEGIN IF current_database()<>'motil_mb13_offline_fixture' THEN RAISE EXCEPTION 'REVIEW_ONLY'; END IF; END $$;
ALTER TABLE public.profiles ADD COLUMN full_name text,ADD COLUMN email text;
ALTER TABLE public.work_order_events ADD COLUMN event_at timestamptz,ADD COLUMN actor_name text;
CREATE UNIQUE INDEX work_order_events_offline_note_unique ON public.work_order_events(organization_id,source_record_id) WHERE source_table='motil_offline_note' AND source_record_id IS NOT NULL;
GRANT INSERT ON public.work_order_events TO service_role;
GRANT USAGE,SELECT ON SEQUENCE public.work_order_events_id_seq TO service_role;
UPDATE public.profiles SET full_name='Operador QA' WHERE id='00000000-0000-0000-0000-000000005002';

