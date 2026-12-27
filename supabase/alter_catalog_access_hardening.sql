begin;

-- Customer catalog reads must go through the API, which verifies either a
-- Telegram WebApp initData signature or a Supabase website access token.
revoke all on public.cities from anon, authenticated;
revoke all on public.products from anon, authenticated;
revoke all on public.inventory from anon, authenticated;

drop policy if exists "Public read cities" on public.cities;
drop policy if exists "Public read active products" on public.products;
drop policy if exists "Public read inventory for active products" on public.inventory;

commit;
