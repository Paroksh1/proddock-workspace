-- =============================================================================================
-- Provider result wording: Apollo.io Email Validation.
--
-- Providers stay free text and each campaign's "approved_providers" list decides which ones count,
-- so nothing changes for a campaign until it approves a provider. This only teaches the gate what
-- Apollo's own result words mean. Mirrors PROVIDER_RESULTS in src/lib/research/verification.ts.
--
--   validated        Apollo Email Validation confirmed the mailbox accepts mail          -> valid
--   not_validated    not confirmed (covers catch-all, undeliverable and no verdict)      -> unknown
--   likely_to_engage, extrapolated, guessed   Apollo stored-data labels, not a check     -> unverified
--   update_required  Apollo asks for the address to be refreshed                         -> requires_reverification
--
-- Apollo's stored "verified" label is deliberately NOT recognised: it has no check date and is not a
-- verification check, so a record claiming "valid" on it is refused, exactly like any unrecognised word.
-- No existing record or campaign setting is changed.
-- =============================================================================================

create or replace function app.verification_meaning(t text) returns text
language sql immutable as $$
  select case app.norm_key(t)
    when 'valid' then 'valid' when 'deliverable' then 'valid' when 'ok' then 'valid' when 'safe' then 'valid'
    when 'validated' then 'valid'
    when 'invalid' then 'invalid' when 'undeliverable' then 'invalid' when 'bounce' then 'invalid' when 'hard_bounce' then 'invalid'
    when 'rejected' then 'invalid' when 'bad' then 'invalid' when 'mailbox_not_found' then 'invalid'
    when 'catch_all' then 'catch_all' when 'catchall' then 'catch_all' when 'accept_all' then 'catch_all' when 'acceptall' then 'catch_all'
    when 'accept_all_unverifiable' then 'catch_all'
    when 'unknown' then 'unknown' when 'unverifiable' then 'unknown' when 'unknown_error' then 'unknown'
    when 'not_validated' then 'unknown'
    when 'risky' then 'risky' when 'accept_with_risk' then 'risky' when 'do_not_mail' then 'risky' when 'role' then 'risky'
    when 'disposable' then 'disposable' when 'temporary' then 'disposable'
    when 'spamtrap' then 'spam_trap' when 'spam_trap' then 'spam_trap'
    when 'abuse' then 'abuse' when 'complainer' then 'abuse'
    when 'unverified' then 'unverified' when 'not_verified' then 'unverified'
    when 'likely_to_engage' then 'unverified' when 'extrapolated' then 'unverified' when 'guessed' then 'unverified'
    when 'unavailable' then 'verification_unavailable' when 'verification_unavailable' then 'verification_unavailable'
    when 'error' then 'verification_unavailable' when 'timeout' then 'verification_unavailable'
    when 'update_required' then 'requires_reverification'
  end
$$;
