-- 2026-12-28：角色放在人员上，系统管理员改用管理账号（规则见 DOC-02 §4.6、§7.2，结构见 DOC-06 §3.10）。
-- account_kind：PERSON 为人员的账号，ADMIN 为系统管理员的管理账号（不在人员库中，没有业务角色）。
-- 原 platform_role = 'SYS_ADMIN' 迁为管理账号；'BIZ_ADMIN' 迁为业务管理员角色；专家角色沿用 is_expert。
ALTER TABLE sys_user ADD COLUMN account_kind TEXT NOT NULL DEFAULT 'PERSON' CHECK (account_kind IN ('PERSON', 'ADMIN'));
ALTER TABLE sys_user ADD COLUMN is_leader INTEGER NOT NULL DEFAULT 0;
ALTER TABLE sys_user ADD COLUMN is_biz_admin INTEGER NOT NULL DEFAULT 0;
UPDATE sys_user SET account_kind = 'ADMIN', is_expert = 0 WHERE platform_role = 'SYS_ADMIN';
UPDATE sys_user SET is_biz_admin = 1 WHERE platform_role = 'BIZ_ADMIN';
ALTER TABLE sys_user DROP COLUMN platform_role;
