-- ربط «نسيج» بالبوابة: البوابة مصدر الهوية والموظفين والمراكز والمشاريع، ونسيج يعمل على حسابه في Cloudflare.
-- kind: نوع المكان — مركز أو نقطة تعليمية (نسيج يحتاج الاثنين، والحضور والدوام يعملان على الاثنين كما كانا).
ALTER TABLE centers ADD COLUMN kind TEXT NOT NULL DEFAULT 'center' CHECK (kind IN ('center', 'point'));

-- دور كل حساب داخل نسيج وتكليفاته (مشروع + مركز + فترة). المفتاح بريد الحساب لأن نسيج يعرّف المستخدم ببريده.
-- assignments: JSON [{ "project": رقم مشروع البوابة, "center": رقم مركز البوابة أو null, "from": "YYYY-MM-DD" أو "", "to": ... }]
CREATE TABLE naseej_access (
  email       TEXT PRIMARY KEY COLLATE NOCASE,
  role        TEXT NOT NULL CHECK (role IN ('facilitator', 'coordinator', 'entry', 'projects', 'meal', 'admin')),
  assignments TEXT NOT NULL DEFAULT '[]',
  updated_by  TEXT,
  updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
) WITHOUT ROWID;
