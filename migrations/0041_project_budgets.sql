-- موازنات المشاريع (يبنيها محاسب المشروع ويعتمدها مدير/ة الشؤون الإدارية والمالية).
-- المحاسب يُسند لكل مشروع من موظفي دائرة الشؤون المالية والإدارية، في سجل المشاريع نفسه.
-- الموازنة نصّ JSON واحد (بيانات المشروع + الأقسام + البنود) بصيغة قالب Excel المعتمد:
--   draft: ما يعمل عليه المحاسب الآن، approved: آخر نسخة معتمدة، ومنها وحدها تأخذ طلبات الشراء بنود الصرف،
--   فتعديل موازنة معتمدة لا يوقف الطلبات حتى تُعتمد النسخة الجديدة.
ALTER TABLE projects ADD COLUMN accountant_id INTEGER REFERENCES employees(id);

CREATE TABLE project_budgets (
  project_id    INTEGER PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  status        TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'submitted', 'approved', 'returned')),
  draft         TEXT NOT NULL DEFAULT '{}',
  approved      TEXT,
  version       INTEGER NOT NULL DEFAULT 1,
  return_note   TEXT,
  submitted_at  TEXT,
  submitted_by  TEXT,
  approved_at   TEXT,
  approved_by   TEXT,
  updated_at    TEXT NOT NULL DEFAULT (datetime('now')),
  updated_by    TEXT
);
