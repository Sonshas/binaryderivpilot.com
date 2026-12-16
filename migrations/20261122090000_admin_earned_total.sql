-- Admin-visible total earned. Both admin dashboards read this as the earned total.
insert into public.payment_settings (key, value, description)
values (
  'ADMIN_EARNED_TOTAL_KES',
  '10991',
  'Admin-visible total earned in KES. Both admin dashboards show this as total earned.'
)
on conflict (key) do update
set value = excluded.value,
    description = excluded.description,
    updated_at = now();
