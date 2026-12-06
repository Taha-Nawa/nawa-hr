-- أسماء بديلة للمشروع: عند الدمج أو إعادة التسمية يبقى الاسم القديم مرتبطاً بالمشروع بدل إعادة كتابته.
-- السبب: العقود الموقّعة وكشوف المتطوعين ومزوّدي الخدمة تطبع اسم المشروع كما كُتب؛ تغييره يغيّر وثائق صدرت.
-- النص القديم في تلك الجداول لا يُلمس، ويُعرف مشروعه من هذا الجدول. توزيع الموظفين وحده يُكتب بالاسم المعتمد.
CREATE TABLE project_aliases (
  alias       TEXT NOT NULL COLLATE NOCASE PRIMARY KEY,
  project_id  INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX project_aliases_project ON project_aliases(project_id);
