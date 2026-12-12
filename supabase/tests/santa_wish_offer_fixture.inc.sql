-- Shared rollback-only merchant and product for Santa grant and cart pin suites.
SELECT pg_catalog.set_config('app.audit_actor_user_id', '5a7a0000-0000-4000-8000-000000000001', true);
SELECT pg_catalog.set_config('request.jwt.claims', '{"role":"service_role"}', true);
SELECT pg_catalog.set_config('request.jwt.claim.role', 'service_role', true);

INSERT INTO auth.users(id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data)
VALUES (
  '5a7a0000-0000-4000-8000-000000000001',
  '00000000-0000-4000-8000-000000000000',
  'authenticated', 'authenticated', 'santa-pin-test@example.test',
  'test', now(), now(), now(), '{}', '{}'
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.merchants(
  id, user_id, email, business_name, slug, is_published,
  premium_features, payout_currency
) VALUES (
  '5a7a0000-0000-4000-8000-000000000002',
  '5a7a0000-0000-4000-8000-000000000001',
  'santa-pin-merchant@example.test', 'Santa Pin Store', 'santa-pin-store',
  true, '["shared_cart","shared_cart_accounts","shared_cart_realtime"]'::jsonb, 'NGN'
);

INSERT INTO public.products(
  id, merchant_id, name, slug, price, status, manage_stock, stock_quantity,
  stock, has_variants
) VALUES (
  '5a7a0000-0000-4000-8000-000000000003',
  '5a7a0000-0000-4000-8000-000000000002',
  'Santa Console', 'santa-console', 1000, 'active', false, 10, 10,
  false
);

SELECT pg_catalog.set_config('request.jwt.claims', jsonb_build_object(
  'role', 'authenticated', 'sub', '5a7a0000-0000-4000-8000-000000000002',
  'agentic_context', 'checkout', 'agentic_merchant_id', '5a7a0000-0000-4000-8000-000000000002',
  'agentic_merchant_slug', 'santa-pin-store', 'exp', extract(epoch FROM now() + interval '5 minutes')::bigint
)::text, true);
