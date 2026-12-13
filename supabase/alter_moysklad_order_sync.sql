-- Durable outbox for exporting completed website orders to MySklad.
-- Apply once to the production Supabase database before deploying the API.

create table if not exists public.moysklad_order_sync (
  order_id uuid primary key references public.orders (id) on delete cascade,
  status text not null default 'pending'
    check (status in ('pending', 'processing', 'synced', 'skipped', 'failed')),
  attempts integer not null default 0 check (attempts >= 0),
  next_attempt_at timestamptz not null default now(),
  processing_started_at timestamptz null,
  last_error text null,
  moysklad_order_id uuid null,
  moysklad_order_href text null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  synced_at timestamptz null
);

create index if not exists moysklad_order_sync_due_idx
  on public.moysklad_order_sync (next_attempt_at, created_at)
  where status in ('pending', 'processing');

alter table public.moysklad_order_sync enable row level security;
revoke all on public.moysklad_order_sync from public, anon, authenticated;
grant select, insert, update, delete on public.moysklad_order_sync to service_role;

create or replace function public.enqueue_moysklad_order_sync()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  should_enqueue boolean := tg_op = 'INSERT';
begin
  if tg_op = 'UPDATE' then
    should_enqueue := old.status is distinct from new.status;
  end if;

  if new.status = 'done' and should_enqueue then
    insert into public.moysklad_order_sync (order_id)
    values (new.id)
    on conflict (order_id) do nothing;
  end if;
  return new;
end;
$$;

drop trigger if exists orders_enqueue_moysklad_sync on public.orders;
create trigger orders_enqueue_moysklad_sync
  after insert or update of status on public.orders
  for each row execute function public.enqueue_moysklad_order_sync();

create or replace function public.claim_moysklad_order_sync(p_limit integer default 5)
returns table (order_id uuid, attempts integer)
language sql
security definer
set search_path = public
as $$
  with due as (
    select sync.order_id
      from public.moysklad_order_sync sync
     where (
       sync.status = 'pending'
       and sync.next_attempt_at <= now()
     ) or (
       sync.status = 'processing'
       and sync.processing_started_at < now() - interval '10 minutes'
     )
     order by sync.next_attempt_at, sync.created_at
     for update skip locked
     limit greatest(1, least(coalesce(p_limit, 5), 20))
  )
  update public.moysklad_order_sync sync
     set status = 'processing',
         attempts = sync.attempts + 1,
         processing_started_at = now(),
         updated_at = now()
    from due
   where sync.order_id = due.order_id
  returning sync.order_id, sync.attempts;
$$;

revoke all on function public.enqueue_moysklad_order_sync() from public, anon, authenticated;
revoke all on function public.claim_moysklad_order_sync(integer) from public, anon, authenticated;
grant execute on function public.claim_moysklad_order_sync(integer) to service_role;

notify pgrst, 'reload schema';
