-- v6：人員增加職級，只記錄，暫不參與迴避或分派。
ALTER TABLE sys_user ADD COLUMN IF NOT EXISTS job_grade VARCHAR(32);
