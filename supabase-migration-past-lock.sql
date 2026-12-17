-- Run this once in the Supabase SQL Editor.
-- Lets admins control the "previous day is view-only" lock from Settings.

-- Store-wide switch. true = past sessions are view-only for staff (the current behaviour).
alter table stores add column if not exists past_lock boolean not null default true;

-- Staff who may edit past sessions of this store even while the lock is on.
alter table stores add column if not exists past_edit_users uuid[] not null default '{}';
