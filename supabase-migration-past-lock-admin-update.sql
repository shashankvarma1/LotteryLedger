-- Run this once in the Supabase SQL Editor.
-- Lets admins save the Past Sessions Lock in Settings. Without it, row-level security
-- on stores only lets a store's owner update it, so the switch shows "Not saved".

-- Optional check: see the policies stores has today.
-- select policyname, cmd, qual, with_check from pg_policies where tablename = 'stores';

drop policy if exists "Admins can update stores" on stores;
create policy "Admins can update stores" on stores
  for update
  using      (exists (select 1 from profiles p where p.id = auth.uid() and p.role = 'admin'))
  with check (exists (select 1 from profiles p where p.id = auth.uid() and p.role = 'admin'));
