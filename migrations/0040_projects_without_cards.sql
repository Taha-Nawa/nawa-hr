-- «المشروع الأساسي» في بطاقة الموظف وصف نصي (قد يصف أكثر من مشروع: «ضمن مشروعين: 50% ... و...»)،
-- وليس تحميلاً على مشروع: التحميل الذي يُبنى عليه الراتب والتايم شيت هو التوزيع بالنسب (employee_projects).
-- لذلك يُحذف من سجل المشاريع كل اسم جاء من البطاقة وحدها ولا يرتبط بأي شيء آخر. نص البطاقة نفسه لا يُمس.
DELETE FROM projects
WHERE EXISTS (SELECT 1 FROM employees e WHERE trim(e.project) = projects.name)
  AND NOT EXISTS (SELECT 1 FROM employee_projects ep WHERE ep.project_id = projects.id)
  AND NOT EXISTS (SELECT 1 FROM project_aliases a WHERE a.project_id = projects.id)
  AND NOT EXISTS (SELECT 1 FROM contracts x WHERE trim(x.project) = projects.name)
  AND NOT EXISTS (SELECT 1 FROM providers x WHERE trim(x.project) = projects.name)
  AND NOT EXISTS (SELECT 1 FROM volunteers x WHERE trim(x.project) = projects.name);
