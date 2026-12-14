-- ============================================================
-- 范茄茄娱乐 · Supabase 数据库初始化脚本
-- 在 Supabase 控制台 → SQL Editor → New query 中整段粘贴并 Run
-- 可重复执行（全部使用 if not exists / drop policy if exists）
-- ============================================================

-- ---------- 1. 用户资料表 ----------
create table if not exists public.profiles (
  id          uuid primary key references auth.users(id) on delete cascade,
  username    text not null unique,
  nickname    text not null,
  avatar_url  text,
  bio         text not null default '',
  created_at  timestamptz not null default now()
);

-- ---------- 2. 动态表 ----------
create table if not exists public.posts (
  id             bigint generated always as identity primary key,
  user_id        uuid not null references public.profiles(id) on delete cascade,
  content        text not null default '',
  images         jsonb not null default '[]'::jsonb,
  likes_count    integer not null default 0,
  comments_count integer not null default 0,
  created_at     timestamptz not null default now()
);

create index if not exists posts_created_at_idx on public.posts (created_at desc);
create index if not exists posts_user_id_idx on public.posts (user_id);

-- ---------- 3. 点赞表 ----------
create table if not exists public.likes (
  post_id    bigint not null references public.posts(id) on delete cascade,
  user_id    uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (post_id, user_id)
);

create index if not exists likes_user_id_idx on public.likes (user_id);

-- ---------- 4. 评论表 ----------
create table if not exists public.comments (
  id         bigint generated always as identity primary key,
  post_id    bigint not null references public.posts(id) on delete cascade,
  user_id    uuid not null references public.profiles(id) on delete cascade,
  content    text not null,
  created_at timestamptz not null default now()
);

create index if not exists comments_post_id_idx on public.comments (post_id, created_at);

-- ---------- 5. 新用户注册自动创建 profile ----------
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, username, nickname, avatar_url, bio)
  values (
    new.id,
    coalesce(nullif(new.raw_user_meta_data ->> 'username', ''),
             split_part(new.email, '@', 1) || '_' || substr(new.id::text, 1, 6)),
    coalesce(nullif(new.raw_user_meta_data ->> 'nickname', ''),
             split_part(new.email, '@', 1)),
    new.raw_user_meta_data ->> 'avatar_url',
    coalesce(new.raw_user_meta_data ->> 'bio', '')
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------- 6. 点赞数自动维护 ----------
create or replace function public.sync_likes_count()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    update public.posts set likes_count = likes_count + 1 where id = new.post_id;
  elsif tg_op = 'DELETE' then
    update public.posts set likes_count = greatest(likes_count - 1, 0) where id = old.post_id;
  end if;
  return null;
end;
$$;

drop trigger if exists trg_likes_count on public.likes;
create trigger trg_likes_count
  after insert or delete on public.likes
  for each row execute function public.sync_likes_count();

-- ---------- 7. 评论数自动维护 ----------
create or replace function public.sync_comments_count()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    update public.posts set comments_count = comments_count + 1 where id = new.post_id;
  elsif tg_op = 'DELETE' then
    update public.posts set comments_count = greatest(comments_count - 1, 0) where id = old.post_id;
  end if;
  return null;
end;
$$;

drop trigger if exists trg_comments_count on public.comments;
create trigger trg_comments_count
  after insert or delete on public.comments
  for each row execute function public.sync_comments_count();

-- ---------- 8. 开启行级安全 RLS ----------
alter table public.profiles enable row level security;
alter table public.posts    enable row level security;
alter table public.likes    enable row level security;
alter table public.comments enable row level security;

-- profiles：所有人可读；本人可改；注册触发器以 definer 身份写入，不受限
drop policy if exists "profiles_read" on public.profiles;
create policy "profiles_read" on public.profiles
  for select using (true);

drop policy if exists "profiles_update" on public.profiles;
create policy "profiles_update" on public.profiles
  for update using (auth.uid() = id) with check (auth.uid() = id);

drop policy if exists "profiles_insert" on public.profiles;
create policy "profiles_insert" on public.profiles
  for insert with check (auth.uid() = id);

-- posts：所有人可读；登录用户可发自己的；本人可改可删
drop policy if exists "posts_read" on public.posts;
create policy "posts_read" on public.posts
  for select using (true);

drop policy if exists "posts_insert" on public.posts;
create policy "posts_insert" on public.posts
  for insert with check (auth.uid() = user_id);

drop policy if exists "posts_update" on public.posts;
create policy "posts_update" on public.posts
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "posts_delete" on public.posts;
create policy "posts_delete" on public.posts
  for delete using (auth.uid() = user_id);

-- likes：所有人可读；登录用户只能操作自己的点赞
drop policy if exists "likes_read" on public.likes;
create policy "likes_read" on public.likes
  for select using (true);

drop policy if exists "likes_insert" on public.likes;
create policy "likes_insert" on public.likes
  for insert with check (auth.uid() = user_id);

drop policy if exists "likes_delete" on public.likes;
create policy "likes_delete" on public.likes
  for delete using (auth.uid() = user_id);

-- comments：所有人可读；登录用户可发；本人可删
drop policy if exists "comments_read" on public.comments;
create policy "comments_read" on public.comments
  for select using (true);

drop policy if exists "comments_insert" on public.comments;
create policy "comments_insert" on public.comments
  for insert with check (auth.uid() = user_id);

drop policy if exists "comments_delete" on public.comments;
create policy "comments_delete" on public.comments
  for delete using (auth.uid() = user_id);

-- ---------- 9. 存储桶：动态图片 + 头像（公开读，登录用户写自己的目录） ----------
insert into storage.buckets (id, name, public)
values ('post-images', 'post-images', true)
on conflict (id) do update set public = true;

drop policy if exists "post_images_read" on storage.objects;
create policy "post_images_read" on storage.objects
  for select using (bucket_id = 'post-images');

drop policy if exists "post_images_insert" on storage.objects;
create policy "post_images_insert" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'post-images'
              and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "post_images_delete" on storage.objects;
create policy "post_images_delete" on storage.objects
  for delete to authenticated
  using (bucket_id = 'post-images'
         and (storage.foldername(name))[1] = auth.uid()::text);

insert into storage.buckets (id, name, public)
values ('avatars', 'avatars', true)
on conflict (id) do update set public = true;

drop policy if exists "avatars_read" on storage.objects;
create policy "avatars_read" on storage.objects
  for select using (bucket_id = 'avatars');

drop policy if exists "avatars_insert" on storage.objects;
create policy "avatars_insert" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'avatars'
              and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "avatars_update" on storage.objects;
create policy "avatars_update" on storage.objects
  for update to authenticated
  using (bucket_id = 'avatars'
         and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "avatars_delete" on storage.objects;
create policy "avatars_delete" on storage.objects
  for delete to authenticated
  using (bucket_id = 'avatars'
         and (storage.foldername(name))[1] = auth.uid()::text);

-- ---------- 10. 表级权限 GRANT（新版 Supabase 必需，RLS 策略之外的第一道门） ----------
-- 匿名角色 anon：只能读公开数据（具体行由 RLS 策略控制）
grant select on public.profiles to anon;
grant select on public.posts    to anon;
grant select on public.likes     to anon;
grant select on public.comments  to anon;

-- 登录角色 authenticated：可读 + 可增改删（具体行由 RLS 策略控制）
grant select, insert, update, delete on public.profiles to authenticated;
grant select, insert, update, delete on public.posts    to authenticated;
grant select, insert, update, delete on public.likes     to authenticated;
grant select, insert, update, delete on public.comments  to authenticated;

-- 序列（identity 列自增需要 USAGE）
grant usage, select on all sequences in schema public to anon, authenticated;
alter default privileges in schema public grant usage, select on sequences to anon, authenticated;

-- 存储桶对象：anon 可读公开桶；authenticated 可读写（行级策略再限制到本人目录）
grant select on storage.objects to anon;
grant select, insert, update, delete on storage.objects to authenticated;
grant select on storage.buckets to anon, authenticated;

-- ============================================================
-- 完成。可选：在 Authentication → Providers → Email 中
-- 关闭 “Confirm email”，让新用户注册后直接登录（无需邮箱验证）。
-- ============================================================
