-- سلسلة اعتماد طلب الشراء: مقدّم الطلب ← المسؤول المباشر ← محاسب المشروع ← الشؤون الإدارية والمالية ← المديرة التنفيذية.
-- chain: لقطة JSON بالخطوات ومعتمِد كل خطوة لحظة التقديم (لا تتغير إن تغيّرت الإعدادات بعده)، وحالة كل خطوة ووقتها وملاحظتها.
-- step: مفتاح الخطوة الحالية أثناء الاعتماد. الإرجاع للتعديل يعيد الطلب مسودة مع return_note، والرفض نهائي.
-- po_events: سجل الطلب وملاحظاته (تقديم، اعتماد، إرجاع، رفض، ملاحظة) لعرضه للأطراف.
ALTER TABLE purchase_orders ADD COLUMN chain TEXT;
ALTER TABLE purchase_orders ADD COLUMN step TEXT;
ALTER TABLE purchase_orders ADD COLUMN submitted_at TEXT;
ALTER TABLE purchase_orders ADD COLUMN decided_at TEXT;
ALTER TABLE purchase_orders ADD COLUMN return_note TEXT;

CREATE TABLE po_events (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  po_id       INTEGER NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
  kind        TEXT NOT NULL CHECK (kind IN ('submit', 'approve', 'return', 'reject', 'note', 'skip')),
  step        TEXT,
  actor       TEXT NOT NULL,
  actor_name  TEXT,
  note        TEXT,
  at          TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX po_events_po ON po_events(po_id, id);
