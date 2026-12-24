-- Adds a configurable minimum cart subtotal to global promo codes and moves
-- usage reservation/release into atomic database functions.
--
-- Run this after supabase/alter_promo_codes.sql. Existing promo codes keep
-- working without a threshold because their min_order_sum is set to 0.

alter table public.promo_codes
  add column if not exists min_order_sum numeric;

update public.promo_codes
   set min_order_sum = 0
 where min_order_sum is null;

alter table public.promo_codes
  alter column min_order_sum set default 0,
  alter column min_order_sum set not null;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'promo_codes_min_order_sum_check'
      and conrelid = 'public.promo_codes'::regclass
  ) then
    alter table public.promo_codes
      add constraint promo_codes_min_order_sum_check
      check (min_order_sum >= 0);
  end if;
end $$;

-- The predicate and increment happen in one UPDATE. That means a code cannot
-- exceed its limit or be reserved after its end timestamp, even under parallel
-- checkout requests.
create or replace function public.reserve_promo_code_usage(p_code text)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog
as $$
begin
  update public.promo_codes
     set used_count = used_count + 1,
         updated_at = now()
   where code = p_code
     and is_active = true
     and starts_at <= now()
     and ends_at >= now()
     and used_count < max_uses;

  return found;
end;
$$;

-- A cancelled order returns exactly one aggregated usage. The decrement is
-- atomic, so simultaneous cancellations cannot lose a returned use.
create or replace function public.release_promo_code_usage(p_code text)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog
as $$
begin
  update public.promo_codes
     set used_count = used_count - 1,
         updated_at = now()
   where code = p_code
     and used_count > 0;

  return found;
end;
$$;

revoke all on function public.reserve_promo_code_usage(text) from public;
revoke all on function public.release_promo_code_usage(text) from public;
grant execute on function public.reserve_promo_code_usage(text) to service_role;
grant execute on function public.release_promo_code_usage(text) to service_role;

notify pgrst, 'reload schema';
