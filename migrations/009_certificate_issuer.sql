-- 009: let a learner choose which academy imprint issues their certificate.
--
-- Adds certificates.issuer (default 'tradeiq'), returns it from
-- verify_certificate so the public verification page names the same academy the
-- certificate does, and adds set_certificate_issuer so a learner can switch the
-- imprint on their OWN certificate. The allowed values are fixed by a check
-- constraint and must match src/lib/academies.js. Issuance, score and id rules
-- from migration 007 are unchanged, and re-issuing keeps the chosen issuer.

begin;

alter table public.certificates
  add column if not exists issuer text not null default 'tradeiq';

alter table public.certificates drop constraint if exists certificates_issuer_check;
alter table public.certificates
  add constraint certificates_issuer_check
  check (issuer in ('tradeiq', 'finiq', 'cyberiq', 'agileiq', 'leadiq', 'regiq', 'dataiq'));

-- The return type changes, so the function has to be dropped and recreated.
drop function if exists public.verify_certificate(text);
create function public.verify_certificate(p_cert_id text)
returns table (
  cert_id      text,
  course_title text,
  learner_name text,
  score        integer,
  issued_at    timestamptz,
  issuer       text
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select c.cert_id, c.course_title, c.learner_name, c.score, c.issued_at, c.issuer
  from public.certificates c
  where c.cert_id = p_cert_id
  limit 1;
$$;

revoke execute on function public.verify_certificate(text) from public;
grant  execute on function public.verify_certificate(text) to anon, authenticated;

create or replace function public.set_certificate_issuer(
  p_course_id text,
  p_issuer    text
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

  -- Only the caller's own existing certificate can be changed; the check
  -- constraint rejects any issuer outside the allowed list.
  update public.certificates c
     set issuer = p_issuer
   where c.user_id = auth.uid()
     and c.course_id = p_course_id
  returning c.issuer into v_issuer;

  if v_issuer is null then
    raise exception 'no certificate for this course' using errcode = '42501';
  end if;

  return v_issuer;
end;
$$;

revoke execute on function public.set_certificate_issuer(text, text) from public;
grant  execute on function public.set_certificate_issuer(text, text) to authenticated;

commit;
