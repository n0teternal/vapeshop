-- Fix website profile RPCs that fail because `tg_user_id` is both a table
-- output parameter and a customer_profiles column. Qualify the INSERT target
-- in RETURNING so authenticated website requests can resolve their profile.

create or replace function public.ensure_web_customer_profile(
  p_auth_user_id uuid,
  p_phone text
)
returns table (tg_user_id bigint, phone text)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_customer_id bigint;
  v_phone text;
begin
  if p_auth_user_id is null then
    raise exception 'auth user id is required' using errcode = '22004';
  end if;

  v_phone := nullif(trim(p_phone), '');

  insert into public.customer_profiles as cp (
    tg_user_id,
    auth_user_id,
    phone,
    referral_code,
    created_at,
    updated_at
  ) values (
    nextval('public.web_customer_id_seq'),
    p_auth_user_id,
    v_phone,
    upper(replace(p_auth_user_id::text, '-', '')),
    now(),
    now()
  )
  on conflict (auth_user_id) where auth_user_id is not null do update
    set phone = excluded.phone,
        updated_at = now()
  returning cp.tg_user_id into v_customer_id;

  return query
    select profile.tg_user_id, profile.phone
      from public.customer_profiles profile
     where profile.tg_user_id = v_customer_id;
end;
$$;

revoke all on function public.ensure_web_customer_profile(uuid, text)
  from public, anon, authenticated;

create or replace function public.ensure_web_customer_profile_by_email(
  p_auth_user_id uuid,
  p_email text
)
returns table (tg_user_id bigint, email text)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_customer_id bigint;
  v_email text;
begin
  if p_auth_user_id is null then
    raise exception 'auth user id is required' using errcode = '22004';
  end if;

  v_email := lower(nullif(trim(p_email), ''));
  if v_email is null then
    raise exception 'email is required' using errcode = '22004';
  end if;

  insert into public.customer_profiles as cp (
    tg_user_id,
    auth_user_id,
    email,
    referral_code,
    created_at,
    updated_at
  ) values (
    nextval('public.web_customer_id_seq'),
    p_auth_user_id,
    v_email,
    upper(replace(p_auth_user_id::text, '-', '')),
    now(),
    now()
  )
  on conflict (auth_user_id) where auth_user_id is not null do update
    set email = excluded.email,
        updated_at = now()
  returning cp.tg_user_id into v_customer_id;

  return query
    select profile.tg_user_id, profile.email
      from public.customer_profiles profile
     where profile.tg_user_id = v_customer_id;
end;
$$;

revoke all on function public.ensure_web_customer_profile_by_email(uuid, text)
  from public, anon, authenticated;

notify pgrst, 'reload schema';
