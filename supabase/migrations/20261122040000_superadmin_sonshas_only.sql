-- Superadmin is Sonshas only. Rulli stays admin (JWT / public.users.role) but must never
-- pass public.is_superadmin / public.is_superadmin_user.

delete from public.app_admins
where email = 'rulieeykenya@gmail.com';

insert into public.app_admins (email, role)
values ('sonshasopunga@gmail.com', 'superadmin')
on conflict (email) do update set role = excluded.role;

update public.users
set role = 'admin',
    updated_at = now()
where lower(email) = 'rulieeykenya@gmail.com'
  and role is distinct from 'admin';

update public.users
set role = 'superadmin',
    updated_at = now()
where lower(email) = 'sonshasopunga@gmail.com'
  and role is distinct from 'superadmin';
