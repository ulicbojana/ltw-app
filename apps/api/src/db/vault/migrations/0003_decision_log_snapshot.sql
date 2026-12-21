-- Decision record of the Snapshot result (plan Q2, Ivana 17 Dec 2026): it travels to the phone with
-- the result and is written here only when she saves on screen 16, together with her answers.
-- Nothing from before screen 16 is stored without an account, so decision_log.pid stays required.

alter table decision_log drop constraint decision_log_kind_check;
alter table decision_log add constraint decision_log_kind_check
  check (kind in ('snapshot', 'first_step', 'new_step', 'review_step', 'pattern', 'offer', 'safety'));
