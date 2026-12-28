-- Ivana's answers of 28 Dec 2026.
--
-- Day 1 is the day she saves her account (screen 16), not the day she completed the Snapshot.
-- completed_local_date stays as the day she completed it. Rows from before this migration keep the
-- day 1 their check-ins were numbered with.

alter table snapshot add column day1_local_date date;
update snapshot set day1_local_date = completed_local_date;
alter table snapshot alter column day1_local_date set not null;

-- Her answer to 6a is not stored anywhere, only that 6a was asked and answered and that the crisis
-- screen opened. Removes the answer from events written before this rule. safety_event is
-- append-only, so the trigger is off for this one statement.

alter table safety_event disable trigger safety_event_no_update;
update safety_event set type = 'safety_question_answered'
  where type in ('safety_question_answer_yes', 'safety_question_answer_no', 'safety_question_answer_prefer_not_to_say');
alter table safety_event enable trigger safety_event_no_update;
