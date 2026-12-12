-- Run this before deploying API code that sends client_request_id. It lets a
-- customer safely retry after a timeout without creating a duplicate order.

alter table public.orders
  add column if not exists client_request_id uuid null;

alter table public.orders
  add column if not exists client_request_completed_at timestamptz null;

create unique index if not exists orders_customer_request_id_uq
  on public.orders (tg_user_id, client_request_id)
  where client_request_id is not null;

notify pgrst, 'reload schema';
