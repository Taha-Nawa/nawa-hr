-- سجل المشاريع الموحّد: مصدر واحد لاسم المشروع بدل كتابته يدوياً في كل مكان.
-- يُملأ أولاً من كل الأسماء المكتوبة حالياً (توزيع الموظفين، العقود، مزوّدو الخدمة، المتطوعون، بطاقة الموظف)،
-- ولا يُحذف أو يُعدَّل أي نص قديم: المراجعة والدمج يقوم بهما الموارد البشرية أو المسؤول من شاشة «المشاريع».
-- name: الاسم المعتمد كما يُستخدم في التوزيع والتايم شيت (يُنسخ نصاً إلى الجداول القديمة كي تبقى تقاريرها كما هي).
CREATE TABLE projects (
  id          INTEGER PRIMARY KEY,
  name        TEXT NOT NULL COLLATE NOCASE UNIQUE,
  name_ar     TEXT,
  donor       TEXT,
  start_date  TEXT,
  end_date    TEXT,
  status      TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'closed')),
  notes       TEXT,
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

INSERT OR IGNORE INTO projects (name)
SELECT n FROM (
  SELECT trim(funder) AS n FROM employee_projects
  UNION ALL SELECT trim(project) FROM contracts
  UNION ALL SELECT trim(project) FROM providers
  UNION ALL SELECT trim(project) FROM volunteers
  UNION ALL SELECT trim(project) FROM employees
) WHERE n IS NOT NULL AND n <> '' ORDER BY n;

ALTER TABLE employee_projects ADD COLUMN project_id INTEGER REFERENCES projects(id);
UPDATE employee_projects SET project_id = (SELECT p.id FROM projects p WHERE p.name = trim(employee_projects.funder));
CREATE INDEX employee_projects_project ON employee_projects(project_id);
