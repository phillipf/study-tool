-- Replace YOUR_AUTH_USER_UUID with the UUID from auth.users for your account.
-- Run this after supabase/schema.sql.

insert into public.app_owner (singleton, owner_user_id)
values (true, 'e93b2810-4209-4162-bb25-86716f9cd859'::uuid)
on conflict (singleton)
do update set owner_user_id = excluded.owner_user_id;
