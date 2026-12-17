-- Time zones for the check-in (plan Q6, Ivana 17 Dec 2026): days and reminders count in the time
-- zone where she did the Snapshot, and every check-in also keeps the phone's time zone, so the
-- app can later switch to following the phone if women ask for it.
--
-- checkin.time_zone: the zone her day was counted in (`dayTimeZone` in content/checkin-rules.json).
-- checkin.reported_time_zone: the zone her phone reported when she checked in. Rows from before this migration
-- were counted in the phone's zone, so both columns get the same value.

alter table checkin add column reported_time_zone text;
update checkin set reported_time_zone = time_zone;
alter table checkin alter column reported_time_zone set not null;
