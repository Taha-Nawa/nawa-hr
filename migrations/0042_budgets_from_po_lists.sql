-- نقل بنود الصرف ومحاسبي المشاريع من القوائم السابقة في إعدادات طلب الشراء (settings.po_config) إلى «موازنات المشاريع».
-- القوائم القديمة أسماء بنود فقط، فتُنقل مسودةً في قسم واحد «للمراجعة» يكملها المحاسب (الرموز والأقسام والمبالغ والاسم الإنجليزي ونوع الصرف)
-- ثم يرسلها للاعتماد. لا يُمسّ مشروع له موازنة، ولا تُحذف القوائم القديمة (تبقى احتياطاً حتى الاعتماد).
INSERT OR IGNORE INTO project_budgets (project_id, draft, updated_by)
SELECT p.id,
  json_object(
    'meta', json_object('nameAr', COALESCE(NULLIF(p.name_ar, ''), p.name), 'donor', COALESCE(NULLIF(p.donor, ''), json_extract(cp.value, '$.donor'), '')),
    'sections', json_array(json_object('code', '1', 'name', 'بنود منقولة من القوائم السابقة — للمراجعة', 'nameEn', '')),
    'lines', json((SELECT json_group_array(json_object(
        'code', '1.' || (b.key + 1), 'section', '1', 'name', trim(b.value), 'nameEn', '', 'kind', '', 'po', json('true'),
        'unit', '', 'qty', NULL, 'months', NULL, 'unitCost', NULL, 'share', NULL, 'center', '', 'closed', json('false'),
        'notes', 'منقول من إعدادات طلب الشراء السابقة'))
      FROM json_each(cp.value, '$.budgets') b WHERE trim(b.value) <> ''))),
  'نقل من القوائم السابقة'
FROM settings s, json_each(s.value, '$.projects') cp
JOIN projects p ON p.name = trim(json_extract(cp.value, '$.name')) COLLATE NOCASE
  OR p.id IN (SELECT a.project_id FROM project_aliases a WHERE a.alias = trim(json_extract(cp.value, '$.name')))
WHERE s.key = 'po_config' AND json_valid(s.value) AND json_array_length(cp.value, '$.budgets') > 0;

-- محاسب المشروع من القوائم السابقة، إن كان موظفاً فعّالاً في دائرة الشؤون المالية والإدارية ولم يُسند محاسب بعد
UPDATE projects SET accountant_id = (
  SELECT e.id FROM settings s, json_each(s.value, '$.projects') cp JOIN employees e ON e.id = json_extract(cp.value, '$.accountantId')
  WHERE s.key = 'po_config' AND json_valid(s.value) AND trim(json_extract(cp.value, '$.name')) = projects.name COLLATE NOCASE
    AND e.status = 'active' AND (e.department LIKE '%مالي%' OR lower(e.department) LIKE '%financ%') LIMIT 1)
WHERE accountant_id IS NULL AND EXISTS (
  SELECT 1 FROM settings s, json_each(s.value, '$.projects') cp JOIN employees e ON e.id = json_extract(cp.value, '$.accountantId')
  WHERE s.key = 'po_config' AND json_valid(s.value) AND trim(json_extract(cp.value, '$.name')) = projects.name COLLATE NOCASE
    AND e.status = 'active' AND (e.department LIKE '%مالي%' OR lower(e.department) LIKE '%financ%'));
