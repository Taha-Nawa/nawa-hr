-- سماحية الخروج المبكر (قرار 1 ديسمبر 2026): منفصلة عن سماحية التأخير وتبدأ بالقيمة نفسها، ويضبطها المسؤول من الإعدادات.
UPDATE settings
   SET value = json_set(value, '$.earlyToleranceMinutes', json_extract(value, '$.toleranceMinutes')), updated_at = datetime('now')
 WHERE key = 'work' AND json_valid(value) AND json_type(value, '$.earlyToleranceMinutes') IS NULL
   AND json_type(value, '$.toleranceMinutes') IN ('integer', 'real');
