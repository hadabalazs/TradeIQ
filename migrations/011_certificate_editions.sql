-- 011 — One certificate per course EDITION.
--
-- When a course is revised it gets a new edition (e.g. '2026-12'). A learner
-- who passed an earlier edition keeps that certificate, and can still generate
-- it; passing the new edition's final assessment issues a SEPARATE certificate
-- instead of overwriting the old one. Until now there was one certificate per
-- (user, course), so a retake after a revision would have replaced it.
--
-- Every existing certificate becomes the 'original' edition, which is also the
-- edition of any course that does not declare one.
--
-- Progress shape read by issue_certificate (written by the client, see
-- src/lib/editions.js):
--   courses.<id>.editions.<edition> = { passed: true, score: 85, passed_at }
-- A course with `certified: true` and no `editions` object was passed before
-- editions existed; that counts as a pass of 'original' only.
--
-- Old clients keep working: p_edition defaults to 'original', so a call with
-- the three original arguments still resolves.
--
-- Safe to run more than once. Run the whole file in one go.

begin;

alter table public.certificates
  add column if not exists edition text not null default 'original';

alter table public.certificates drop constraint if exists certificates_edition_check;
alter table public.certificates
  add constraint certificates_edition_check check (length(edition) between 1 and 32);

alter table public.certificates drop constraint if exists certificates_user_course;
alter table public.certificates drop constraint if exists certificates_user_course_edition;
alter table public.certificates
  add constraint certificates_user_course_edition unique (user_id, course_id, edition);

-- verify_certificate: also return the edition. Return type changes, so drop first.
drop function if exists public.verify_certificate(text);
create function public.verify_certificate(p_cert_id text)
returns table (
  cert_id      text,
  course_title text,
  learner_name text,
  score        integer,
  issued_at    timestamptz,
  issuer       text,
  edition      text
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select c.cert_id, c.course_title, c.learner_name, c.score, c.issued_at, c.issuer, c.edition
  from public.certificates c
  where c.cert_id = p_cert_id
  limit 1;
$$;

revoke execute on function public.verify_certificate(text) from public;
grant  execute on function public.verify_certificate(text) to anon, authenticated;

-- issue_certificate: per edition, entitlement still read from stored progress.
drop function if exists public.issue_certificate(text, text, text);
drop function if exists public.issue_certificate(text, text, text, text);
create function public.issue_certificate(
  p_course_id    text,
  p_course_title text,
  p_learner_name text,
  p_edition      text default 'original'
)
returns text
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id  uuid := auth.uid();
  v_edition  text := coalesce(nullif(p_edition, ''), 'original');
  v_course   jsonb;
  v_editions jsonb;
  v_entry    jsonb;
  v_score    integer;
  v_cert_id  text;
begin
  if v_user_id is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  if p_course_id is null or length(p_course_id) = 0 or length(p_course_id) > 128 then
    raise exception 'invalid course id' using errcode = '22023';
  end if;

  if length(v_edition) > 32 then
    raise exception 'invalid edition' using errcode = '22023';
  end if;

  select up.progress::jsonb #> array['courses', p_course_id]
    into v_course
  from public.user_progress up
  where up.user_id = v_user_id;

  if v_course is null then
    raise exception 'no progress recorded for this course' using errcode = '42501';
  end if;

  v_editions := v_course -> 'editions';

  if v_editions is not null and jsonb_typeof(v_editions) = 'object' then
    v_entry := v_editions -> v_edition;
    if v_entry is null or not coalesce((v_entry ->> 'passed')::boolean, false) then
      raise exception 'edition not passed by this user' using errcode = '42501';
    end if;
    v_score := coalesce((v_entry ->> 'score')::numeric, 0)::integer;
  else
    -- Passed before editions existed: entitles the original edition only.
    if v_edition <> 'original' or not coalesce((v_course ->> 'certified')::boolean, false) then
      raise exception 'course is not certified for this user' using errcode = '42501';
    end if;
    v_score := coalesce((v_course ->> 'final_assessment_score')::numeric, 0)::integer;
  end if;

  v_score := greatest(0, least(100, v_score));

  select c.cert_id into v_cert_id
  from public.certificates c
  where c.user_id = v_user_id and c.course_id = p_course_id and c.edition = v_edition;

  if v_cert_id is null then
    v_cert_id := 'TIQ-' || upper(substring(replace(gen_random_uuid()::text, '-', '') for 16));
  end if;

  insert into public.certificates
    (cert_id, user_id, course_id, edition, course_title, learner_name, score, issued_at)
  values (
    v_cert_id,
    v_user_id,
    p_course_id,
    v_edition,
    coalesce(nullif(left(p_course_title, 200), ''), p_course_id),
    coalesce(nullif(left(p_learner_name, 120), ''), 'Learner'),
    v_score,
    now()
  )
  on conflict (user_id, course_id, edition) do update
    set score        = excluded.score,
        course_title = excluded.course_title,
        learner_name = excluded.learner_name,
        issued_at    = excluded.issued_at;

  return v_cert_id;
end;
$$;

revoke execute on function public.issue_certificate(text, text, text, text) from public, anon;
grant  execute on function public.issue_certificate(text, text, text, text) to authenticated;

-- set_certificate_issuer: per edition.
drop function if exists public.set_certificate_issuer(text, text);
drop function if exists public.set_certificate_issuer(text, text, text);
create function public.set_certificate_issuer(
  p_course_id text,
  p_issuer    text,
  p_edition   text default 'original'
)
returns text
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_issuer text;
begin
  if auth.uid() is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  update public.certificates c
     set issuer = p_issuer
   where c.user_id = auth.uid()
     and c.course_id = p_course_id
     and c.edition = coalesce(nullif(p_edition, ''), 'original')
  returning c.issuer into v_issuer;

  if v_issuer is null then
    raise exception 'no certificate for this course' using errcode = '42501';
  end if;

  return v_issuer;
end;
$$;

revoke execute on function public.set_certificate_issuer(text, text, text) from public, anon;
grant  execute on function public.set_certificate_issuer(text, text, text) to authenticated;

commit;

-- Check: expect editions_column = 1, unique_per_edition = 1, functions = 3,
-- anon_can_issue = false.
select
  (select count(*) from information_schema.columns
    where table_schema = 'public' and table_name = 'certificates' and column_name = 'edition') as editions_column,
  (select count(*) from pg_constraint where conname = 'certificates_user_course_edition')  as unique_per_edition,
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in ('verify_certificate', 'issue_certificate', 'set_certificate_issuer')) as functions,
  has_function_privilege('anon', 'public.issue_certificate(text, text, text, text)', 'execute') as anon_can_issue;
