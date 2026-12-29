-- 2026-12-29：资料（规则见 DOC-02 §3.5、§4.5，结构见 DOC-06 §3.20）。
-- 资料由外部以文件或链接提供，归属项目，按材料归类；本应用只托管资料，评审在线下进行，不引用资料。
-- 同一份资料的各个版本同属一个系列（series_id），版本号在系列内递增；系列中版本号最大的即这一份的最新版本，
-- 项目每种材料下各系列的最新版本组成项目的最新基线。新增一份即开一个新系列，分册与新旧版本可以并存。
-- 文件存放在存储目录（STORAGE_ROOT）下，按内容寻址，数据库只记文件信息；清理即删除记录，
-- 同一文件不再被任何资料引用时一并删去。
-- 资料文件的大小上限与允许的扩展名是两项系统参数（material.maxSizeMb、material.allowedExts），
-- 没有设置时取默认值（50 MB 与常用文档扩展名），系统管理员可以修改。

CREATE TABLE IF NOT EXISTS material (
  id                    TEXT PRIMARY KEY,
  project_id            TEXT NOT NULL REFERENCES project(id) ON DELETE CASCADE,
  material_kind_code    TEXT NOT NULL REFERENCES material_kind(code),
  series_id             TEXT NOT NULL,                                  -- 同一份资料的各版本共用，首版即自己的编号
  version_no            INTEGER NOT NULL CHECK (version_no >= 1),
  title                 TEXT NOT NULL,                                  -- 这一份的名称，例如上册、附件一
  form                  TEXT NOT NULL CHECK (form IN ('FILE', 'LINK')),
  url                   TEXT,                                           -- 链接时
  file_name             TEXT,                                           -- 文件时：原始文件名
  file_size             INTEGER,
  mime_type             TEXT,
  checksum              TEXT,                                           -- SHA-256
  storage_path          TEXT,                                           -- 存储目录下的相对位置
  note                  TEXT,
  uploaded_by           TEXT NOT NULL REFERENCES sys_user(id),
  uploaded_at           TEXT NOT NULL DEFAULT (datetime('now')),
  CHECK ((form = 'FILE' AND file_name IS NOT NULL AND storage_path IS NOT NULL AND checksum IS NOT NULL)
      OR (form = 'LINK' AND url IS NOT NULL)),
  UNIQUE (series_id, version_no)
);
CREATE INDEX IF NOT EXISTS idx_material_project ON material (project_id, material_kind_code);
CREATE INDEX IF NOT EXISTS idx_material_storage ON material (storage_path);
