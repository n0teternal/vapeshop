-- Adds the entry step of the referral funnel for installations that have
-- already applied alter_referral_analytics.sql.
--
-- `referral_cta_click` is emitted when the customer taps the large
-- "Invite a friend" card on the catalog screen. It contains no referral-link
-- or profile data beyond the existing minimal analytics fields.

alter table public.product_analytics_events
  drop constraint if exists product_analytics_events_name_check;

alter table public.product_analytics_events
  add constraint product_analytics_events_name_check
  check (
    event_name in (
      'app_open',
      'catalog_view',
      'cart_add',
      'checkout_view',
      'order_created',
      'referral_cta_click',
      'referral_view',
      'referral_share'
    )
  );

notify pgrst, 'reload schema';
