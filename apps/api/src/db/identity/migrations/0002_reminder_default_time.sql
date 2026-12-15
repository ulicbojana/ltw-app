-- Screen 16 asks only Morning · Evening · No thanks (brief 6.3, 9.4); the exact time is set
-- later in settings (brief 9.5). The default time behind "Morning" and "Evening" is not in the
-- brief [OPEN], so a chosen slot may have no exact time yet: null means "the slot's default".
-- 0001 required a time for every slot except 'none'; that check is replaced.

alter table reminder drop constraint reminder_check;
alter table reminder add constraint reminder_none_has_no_time check (slot <> 'none' or local_time is null);
