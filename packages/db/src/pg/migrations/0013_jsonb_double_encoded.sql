-- 2026-12-17：修复被双重编码的 jsonb 值（数据修复，非业务变更）。
-- 原因：2026-12-17 的「语义函数替代字符拼接」整理把五处 UPDATE 改由 UpdateBuilder 生成，
-- 其中 JSON 列写成 `$n::jsonb`，postgres.js 把参数类型认作 jsonb，又对已序列化的文本 JSON.stringify 一次，
-- 存进去的是「内容为 JSON 文本的字符串」（jsonb_typeof = 'string'）。读取时旧的解析函数会再解析一次，
-- 所以界面上看不出，但数据本身是错的（导出到 SQLite、按 jsonb 查询都会出错）。写入已改为 `$n::text::jsonb`。
-- 这里把受影响的五列里、顶层是字符串且内容是对象或数组的值还原成本来的 jsonb。
-- 这五列本来只存对象、数组或 NULL，不会有合法的顶层字符串。可以重复执行。

UPDATE review
   SET materials_json = (materials_json #>> '{}')::jsonb
 WHERE jsonb_typeof(materials_json) = 'string'
   AND left(ltrim(materials_json #>> '{}'), 1) IN ('{', '[');

UPDATE review
   SET dispatch_params_json = (dispatch_params_json #>> '{}')::jsonb
 WHERE jsonb_typeof(dispatch_params_json) = 'string'
   AND left(ltrim(dispatch_params_json #>> '{}'), 1) IN ('{', '[');

UPDATE activity
   SET materials_json = (materials_json #>> '{}')::jsonb
 WHERE jsonb_typeof(materials_json) = 'string'
   AND left(ltrim(materials_json #>> '{}'), 1) IN ('{', '[');

UPDATE review_execution
   SET rubric_snapshot_json = (rubric_snapshot_json #>> '{}')::jsonb
 WHERE jsonb_typeof(rubric_snapshot_json) = 'string'
   AND left(ltrim(rubric_snapshot_json #>> '{}'), 1) IN ('{', '[');

UPDATE review_execution
   SET materials_snapshot_json = (materials_snapshot_json #>> '{}')::jsonb
 WHERE jsonb_typeof(materials_snapshot_json) = 'string'
   AND left(ltrim(materials_snapshot_json #>> '{}'), 1) IN ('{', '[');
