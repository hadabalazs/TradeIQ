-- 010: stop anonymous callers reaching set_certificate_issuer.
--
-- Migration 009 revoked EXECUTE from PUBLIC and granted it to authenticated,
-- but Supabase's default privileges also grant EXECUTE on new functions in the
-- public schema to anon directly, so the anon role could still call it. The
-- function rejected those calls itself (auth.uid() is null -> 'not
-- authenticated'), so nothing was exposed; this removes the grant so the
-- privilege matches the intent. Already applied to production on 2026-12-16.

revoke execute on function public.set_certificate_issuer(text, text) from anon;
