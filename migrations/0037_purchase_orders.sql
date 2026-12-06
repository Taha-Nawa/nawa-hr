-- طلبات الشراء / الخدمة داخل البوابة (المرحلة أ: المسودات والتعبئة التلقائية والطباعة).
-- البيانات الكاملة للنموذج (الرأس، الأصناف، خانات التوقيع، اللغة، العملة) في data كنص JSON بصيغة النموذج المعتمد.
-- number يُعطى عند التقديم (المرحلة ج). version يزيد مع كل حفظ لكشف تعارض التعديل بين طرفين.
CREATE TABLE purchase_orders (
  id            INTEGER PRIMARY KEY,
  number        TEXT UNIQUE,
  requester_id  INTEGER NOT NULL REFERENCES users(id),
  employee_id   INTEGER REFERENCES employees(id),
  status        TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'submitted', 'approved', 'rejected')),
  title         TEXT,
  project       TEXT,
  planned_date  TEXT,
  total         REAL NOT NULL DEFAULT 0,
  currency      TEXT NOT NULL DEFAULT 'ILS',
  data          TEXT NOT NULL DEFAULT '{}',
  version       INTEGER NOT NULL DEFAULT 1,
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at    TEXT NOT NULL DEFAULT (datetime('now')),
  updated_by    TEXT
);
CREATE INDEX purchase_orders_requester ON purchase_orders(requester_id, status);
CREATE INDEX purchase_orders_employee ON purchase_orders(employee_id);
