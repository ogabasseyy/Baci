-- Wording of chat alerts in the merchant's bell list. Runs in one transaction
-- and rolls back: it leaves no merchant, secret or notification behind.
BEGIN;

INSERT INTO auth.users (id, instance_id, aud, role, email)
VALUES ('c4a75000-0000-4000-8000-0000000000a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'chat-bell-wording-owner@example.invalid');
SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claim.role', 'service_role', true);
INSERT INTO public.merchants (id, user_id, email, business_name, slug, country, payout_currency)
VALUES ('c4a75000-0000-4000-8000-0000000000b1', 'c4a75000-0000-4000-8000-0000000000a1', 'chat-bell-wording-owner@example.invalid', 'Synthetic Chat Bell Wording Store', 'synthetic-chat-bell-wording', 'NG', 'NGN');
RESET ROLE;
SELECT set_config('request.jwt.claim.role', '', true);

DELETE FROM private.chat_event_server_secrets;
INSERT INTO private.chat_event_server_secrets(secret_name, secret) VALUES ('current', 'synthetic-chat-event-secret-0123456789abcdef');

-- Both helpers sign the name exactly as it is sent, as the server does.
CREATE FUNCTION pg_temp.message(p_key text, p_conversation bigint, p_name text, p_preview text)
RETURNS public.notifications LANGUAGE plpgsql AS $$
DECLARE
  v_at bigint := extract(epoch FROM now())::bigint;
  v jsonb;
  v_row public.notifications;
BEGIN
  v := public.record_chat_customer_message(
    encode(extensions.hmac(concat_ws('|', 'chat-customer-message:v1', v_at::text, 'c4a75000-0000-4000-8000-0000000000b1', p_key, p_conversation::text,
      encode(extensions.digest(convert_to(btrim(p_name), 'UTF8'), 'sha256'), 'hex'),
      encode(extensions.digest(convert_to(btrim(p_preview), 'UTF8'), 'sha256'), 'hex')),
      'synthetic-chat-event-secret-0123456789abcdef', 'sha256'), 'hex'),
    v_at, 'c4a75000-0000-4000-8000-0000000000b1', p_key, p_conversation, p_name, p_preview);
  IF v <> '{"outcome":"notified"}'::jsonb THEN RAISE EXCEPTION 'message % not notified: %', p_key, v; END IF;
  SELECT n.* INTO STRICT v_row FROM public.notifications n
    JOIN public.chat_message_events e ON e.notification_id = n.id WHERE e.event_key = p_key;
  RETURN v_row;
END $$;
CREATE FUNCTION pg_temp.handover(p_key text, p_conversation bigint, p_name text)
RETURNS public.notifications LANGUAGE plpgsql AS $$
DECLARE
  v_at bigint := extract(epoch FROM now())::bigint;
  v jsonb;
  v_row public.notifications;
BEGIN
  v := public.record_chat_handover(
    encode(extensions.hmac(concat_ws('|', 'chat-handover:v1', v_at::text, 'c4a75000-0000-4000-8000-0000000000b1', p_key, p_conversation::text,
      encode(extensions.digest(convert_to(btrim(p_name), 'UTF8'), 'sha256'), 'hex')),
      'synthetic-chat-event-secret-0123456789abcdef', 'sha256'), 'hex'),
    v_at, 'c4a75000-0000-4000-8000-0000000000b1', p_key, p_conversation, p_name);
  IF v <> '{"outcome":"notified"}'::jsonb THEN RAISE EXCEPTION 'handover % not notified: %', p_key, v; END IF;
  SELECT n.* INTO STRICT v_row FROM public.notifications n
    JOIN public.chat_message_events e ON e.notification_id = n.id WHERE e.event_key = p_key;
  RETURN v_row;
END $$;

-- The name an alert may show: a real name only.
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('Ada', 'Ada'),
    ('  Ada   Obi  ', 'Ada Obi'),
    ('Mary-Jane', 'Mary-Jane'),
    ('Mary-Jane-2', 'Mary-Jane-2'),
    ('', ''),
    ('   ', ''),
    ('Customer', ''),
    ('customer', ''),
    ('withered-sun-554', ''),
    ('snowy-river-7', ''),
    ('Withered-Sun-554', ''),
    ('Mary-Jane-42', '')
  ) AS t(given, expected) LOOP
    IF private.chat_alert_display_name(r.given) IS DISTINCT FROM r.expected THEN
      RAISE EXCEPTION 'display name for "%": got "%", expected "%"', r.given, private.chat_alert_display_name(r.given), r.expected;
    END IF;
  END LOOP;
  IF private.chat_alert_display_name(NULL) IS DISTINCT FROM '' THEN RAISE EXCEPTION 'a missing name must be empty'; END IF;
END $$;

-- A customer message reads like a chat app: who, then what they said.
DO $$
DECLARE n public.notifications;
BEGIN
  n := pg_temp.message('evt-bell-0001', 1, 'Ada', 'Is it in stock?');
  IF n.title <> 'Ada' OR n.message <> 'Is it in stock?' THEN RAISE EXCEPTION 'named message: % / %', n.title, n.message; END IF;
  n := pg_temp.message('evt-bell-0002', 2, 'Ada', '');
  IF n.title <> 'Ada' OR n.message <> 'Sent you a message.' THEN RAISE EXCEPTION 'named, no text: % / %', n.title, n.message; END IF;
  n := pg_temp.message('evt-bell-0003', 3, '', '');
  IF n.title <> 'New message' OR n.message <> 'A customer sent you a message.' THEN RAISE EXCEPTION 'nameless, no text: % / %', n.title, n.message; END IF;
  -- An anonymous visitor's generated name is never the title; their words stay.
  n := pg_temp.message('evt-bell-0004', 4, 'withered-sun-554', 'Do you deliver?');
  IF n.title <> 'New message' OR n.message <> 'Do you deliver?' THEN RAISE EXCEPTION 'visitor message: % / %', n.title, n.message; END IF;
  n := pg_temp.message('evt-bell-0005', 5, 'Customer', '');
  IF n.title <> 'New message' OR n.message <> 'A customer sent you a message.' THEN RAISE EXCEPTION 'generic name: % / %', n.title, n.message; END IF;
  n := pg_temp.message('evt-bell-0006', 6, 'Mary-Jane-2', 'Hello');
  IF n.title <> 'Mary-Jane-2' THEN RAISE EXCEPTION 'a real hyphenated name was dropped: %', n.title; END IF;
  -- The bell still opens the chat list.
  IF n.action_url <> '/dashboard/messages' OR n.action_label <> 'Open chat' THEN RAISE EXCEPTION 'bell action changed: % / %', n.action_url, n.action_label; END IF;
END $$;

-- A handover says who is waiting for the merchant.
DO $$
DECLARE n public.notifications;
BEGIN
  n := pg_temp.handover('evt-bell-h001', 11, 'Ada');
  IF n.title <> 'Ada is asking for you' OR n.message <> 'Your assistant passed this chat to you. Open it to reply.' THEN
    RAISE EXCEPTION 'named handover: % / %', n.title, n.message;
  END IF;
  n := pg_temp.handover('evt-bell-h002', 12, '');
  IF n.title <> 'A customer is asking for you' THEN RAISE EXCEPTION 'nameless handover: %', n.title; END IF;
  n := pg_temp.handover('evt-bell-h003', 13, 'withered-sun-554');
  IF n.title <> 'A customer is asking for you' THEN RAISE EXCEPTION 'visitor handover: %', n.title; END IF;
END $$;

-- The name helper is internal: no API role may call it directly.
DO $$
DECLARE v_role text;
BEGIN
  FOREACH v_role IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF has_function_privilege(v_role, 'private.chat_alert_display_name(text)', 'EXECUTE') THEN
      RAISE EXCEPTION '% may call the alert name helper', v_role;
    END IF;
  END LOOP;
END $$;

ROLLBACK;
