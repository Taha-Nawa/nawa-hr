"""يبني قالب موازنة المشروع الذي يُنزَّل من البوابة: python3 tools/build-budget-template.py ثم recalc لملء القيم المحسوبة."""
from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
from openpyxl.worksheet.datavalidation import DataValidation
from openpyxl.comments import Comment
from openpyxl.workbook.defined_name import DefinedName

RED='8B1E1E'; GOLD='C9A227'
F=lambda **k: Font(name='Arial', size=k.pop('size',11), **k)
hdr_fill=PatternFill('solid',fgColor=RED); inp=PatternFill('solid',fgColor='FFF6CC'); calc=PatternFill('solid',fgColor='EFEFEF'); ex=PatternFill('solid',fgColor='E3ECF5')
thin=Side(style='thin',color='BFBFBF'); B=Border(left=thin,right=thin,top=thin,bottom=thin)
C=Alignment(horizontal='center',vertical='center',wrap_text=True); R=Alignment(horizontal='right',vertical='center',wrap_text=True)
BLUE='0000FF'
N=300  # عدد صفوف البنود
wb=Workbook()

def rtl(ws): ws.sheet_view.rightToLeft=True; ws.sheet_view.showGridLines=False
def title(ws,text,sub,cols):
    ws.merge_cells(start_row=1,start_column=1,end_row=1,end_column=cols)
    ws['A1']=text; ws['A1'].font=F(size=16,bold=True,color='FFFFFF'); ws['A1'].fill=hdr_fill; ws['A1'].alignment=C; ws.row_dimensions[1].height=34
    ws.merge_cells(start_row=2,start_column=1,end_row=2,end_column=cols)
    ws['A2']=sub; ws['A2'].font=F(size=10,italic=True,color='595959'); ws['A2'].alignment=R; ws.row_dimensions[2].height=30

# ---------- القوائم
L=wb.active; L.title='القوائم'; rtl(L)
lists={
 'نوع_الصرف':['سلع ومواد','خدمات','أشغال وصيانة','رواتب وأجور','حوافز ومكافآت متطوعين','سفر ومواصلات','إيجارات','معدات وأصول','تكاليف إدارية غير مباشرة','أخرى'],
 'نعم_لا':['نعم','لا'],
 'الحالة':['نشط','مغلق'],
 'العملة':['USD','EUR','ILS','GBP','CHF','JOD'],
 'الوحدة':['قطعة','حزمة','كرتونة','طرد','شهر','يوم','ساعة','جلسة','رحلة','شخص','خدمة','مقطوع','كيلو','لتر','متر'],
}
for j,(k,v) in enumerate(lists.items()):
    col=chr(65+j)
    L[f'{col}1']=k.replace('_',' '); L[f'{col}1'].font=F(bold=True,color='FFFFFF'); L[f'{col}1'].fill=hdr_fill; L[f'{col}1'].alignment=C
    for i,x in enumerate(v): L[f'{col}{i+2}']=x; L[f'{col}{i+2}'].font=F()
    L.column_dimensions[col].width=26
    wb.defined_names[k]=DefinedName(k,attr_text=f"'القوائم'!${col}$2:${col}${len(v)+1}")
L['G1']='يمكن إضافة قيم في نهاية كل عمود ثم توسيع النطاق المسمّى، أو طلب ذلك من مسؤول النظام.'; L['G1'].font=F(size=9,italic=True,color='595959')

# ---------- بيانات المشروع
P=wb.create_sheet('بيانات المشروع',0); rtl(P)
title(P,'بيانات المشروع','الخلايا الصفراء يعبئها المحاسب. الرمادية تُحسب تلقائياً. الحقول المعلّمة بـ * إلزامية.',3)
P['A4'],P['B4'],P['C4']='الحقل','القيمة','توضيح'
for c in 'ABC': P[f'{c}4'].font=F(bold=True,color='FFFFFF'); P[f'{c}4'].fill=hdr_fill; P[f'{c}4'].alignment=C; P[f'{c}4'].border=B
fields=[
 ('اسم المشروع بالعربية *','', 'كما سيظهر في طلبات الشراء والتقارير'),
 ('Project name (English) *','', 'كما في اتفاقية التمويل'),
 ('الاسم المختصر *','', 'اسم قصير يُعرض في القوائم، مثل: دعم نفسي - دير البلح 2026'),
 ('الممول *','', 'اسم الجهة الممولة بالعربية'),
 ('Donor (English) *','', ''),
 ('الشريك المنفذ / الوسيط','', 'إن وُجد شريك بين الممول والنوى'),
 ('رقم الاتفاقية / المنحة','', 'Grant / Agreement No.'),
 ('تاريخ البداية *','', 'يوم/شهر/سنة'),
 ('تاريخ النهاية *','', 'يوم/شهر/سنة'),
 ('عملة الموازنة *','', 'من القائمة'),
 ('سعر الصرف المعتمد إلى الشيكل','', 'إن كان الممول يعتمد سعراً ثابتاً؛ يُترك فارغاً إن لم يوجد'),
 ('إجمالي الموازنة حسب الاتفاقية *','', 'الرقم المعتمد من الممول، بعملة الموازنة'),
 ('إجمالي البنود (محسوب)','=SUM(\'بنود الموازنة\'!M6:M%d)'%(5+N), 'مجموع عمود «الإجمالي» في ورقة البنود'),
 ('الفرق (يجب أن يكون صفراً)','=IF(B16="","",B16-B17)', 'إن لم يكن صفراً فهناك بند ناقص أو مبلغ خاطئ'),
 ('المراكز المنفذة','', 'اسم المركز أو أكثر، مفصولة بفاصلة'),
 ('مدير/ة المشروع (البريد)','', 'بريد nawaculture.org'),
 ('المحاسب المسؤول (البريد) *','', 'بريد nawaculture.org — يُطابَق مع الهيكلية'),
 ('ملاحظات','', ''),
]
for i,(a,b,c) in enumerate(fields):
    r=5+i; P[f'A{r}']=a; P[f'B{r}']=b if b else None; P[f'C{r}']=c
    P[f'A{r}'].font=F(bold=True); P[f'C{r}'].font=F(size=9,color='595959')
    for col in 'ABC': P[f'{col}{r}'].border=B; P[f'{col}{r}'].alignment=R
    is_calc=str(b).startswith('=')
    P[f'B{r}'].fill=calc if is_calc else inp
    P[f'B{r}'].font=F(bold=is_calc,color='000000' if is_calc else BLUE)
    P.row_dimensions[r].height=24
for r in (12,13): P[f'B{r}'].number_format='DD/MM/YYYY'
for r in (16,17,18): P[f'B{r}'].number_format='#,##0.00;(#,##0.00);-'
P['B15'].number_format='0.0000'
dvc=DataValidation(type='list',formula1='=العملة',allow_blank=True); P.add_data_validation(dvc); dvc.add('B14')
dvd=DataValidation(type='date',operator='greaterThan',formula1='36526',allow_blank=True,error='أدخل تاريخاً صحيحاً'); P.add_data_validation(dvd); dvd.add('B12'); dvd.add('B13')
dve=DataValidation(type='custom',formula1='=B13>=B12',allow_blank=True,error='تاريخ النهاية قبل البداية'); P.add_data_validation(dve); dve.add('B13')
P.column_dimensions['A'].width=34; P.column_dimensions['B'].width=48; P.column_dimensions['C'].width=52
P.freeze_panes='A5'

# ---------- الأقسام
S=wb.create_sheet('الأقسام',1); rtl(S)
title(S,'أقسام الموازنة','عرّف الأقسام الرئيسية كما في موازنة الممول (مثل 1 مواد إغاثية، 2 كوادر، 3 نقل). المجاميع تُحسب تلقائياً من ورقة البنود.',5)
hs=['رمز القسم *','اسم القسم بالعربية *','Section name (English)','عدد البنود','إجمالي القسم']
for j,t in enumerate(hs):
    c=S.cell(row=4,column=j+1,value=t); c.font=F(bold=True,color='FFFFFF'); c.fill=hdr_fill; c.alignment=C; c.border=B
for r in range(5,35):
    for j in range(1,6):
        c=S.cell(row=r,column=j); c.border=B; c.alignment=R if j<4 else C
        c.fill=inp if j<=3 else calc; c.font=F(color=BLUE if j<=3 else '000000')
    S[f'D{r}']=f'=IF(A{r}="","",COUNTIFS(\'بنود الموازنة\'!$B$6:$B${5+N},A{r}))'
    S[f'E{r}']=f'=IF(A{r}="","",SUMIFS(\'بنود الموازنة\'!$M$6:$M${5+N},\'بنود الموازنة\'!$B$6:$B${5+N},A{r}))'
    S[f'E{r}'].number_format='#,##0.00;(#,##0.00);-'
S['A35']='الإجمالي'; S['A35'].font=F(bold=True)
S['E35']='=SUM(E5:E34)'; S['E35'].number_format='#,##0.00;(#,##0.00);-'; S['E35'].font=F(bold=True)
S['D35']='=SUM(D5:D34)'; S['D35'].font=F(bold=True)
for j in range(1,6): S.cell(row=35,column=j).fill=PatternFill('solid',fgColor='F3E7C3'); S.cell(row=35,column=j).border=B
for col,w in zip('ABCDE',[14,40,40,12,18]): S.column_dimensions[col].width=w
wb.defined_names['رموز_الأقسام']=DefinedName('رموز_الأقسام',attr_text="'الأقسام'!$A$5:$A$34")
S.freeze_panes='A5'

# ---------- بنود الموازنة
T=wb.create_sheet('بنود الموازنة',2); rtl(T)
cols=[('رمز البند *',11,'مثل 1.1 أو 2.3 — فريد داخل المشروع'),
 ('رمز القسم *',10,'من ورقة الأقسام'),
 ('اسم القسم',24,'يظهر تلقائياً من رمز القسم'),
 ('اسم البند بالعربية *',36,'كما سيظهر لمقدّم طلب الشراء'),
 ('Budget line (English) *',36,'كما في موازنة الممول حرفياً'),
 ('نوع الصرف *',18,'يحدد طبيعة البند'),
 ('يُطلب بطلب شراء؟ *',13,'«لا» للرواتب والبنود التي لا تُشترى: لن تظهر لمقدّم الطلب'),
 ('الوحدة',11,''),
 ('الكمية',10,''),
 ('المدة / التكرار',11,'عدد الأشهر أو المرات؛ اتركه 1 إن لم ينطبق'),
 ('تكلفة الوحدة',14,'بعملة الموازنة'),
 ('نسبة مساهمة الممول',12,'100% إن كان الممول يغطي البند كاملاً'),
 ('الإجمالي',16,'الكمية × المدة × تكلفة الوحدة'),
 ('حصة الممول',16,'الإجمالي × نسبة المساهمة'),
 ('حصة أخرى (النوى/شريك)',16,'الإجمالي − حصة الممول'),
 ('المركز المستفيد',18,'إن كان البند خاصاً بمركز محدد'),
 ('الحالة',9,'«مغلق» لبند انتهى: يبقى للسجل ولا يُطلب عليه'),
 ('ملاحظات',30,'')]
title(T,'بنود الموازنة','عبّئ الأعمدة الصفراء فقط. الرمادية محسوبة. الصف الأزرق مثال للتوضيح: يتجاهله النظام عند الاستيراد ويمكن حذفه.',len(cols))
for j,(t,w,tip) in enumerate(cols):
    c=T.cell(row=4,column=j+1,value=t); c.font=F(bold=True,color='FFFFFF',size=10); c.fill=hdr_fill; c.alignment=C; c.border=B
    T.column_dimensions[c.column_letter].width=w
    if tip: c.comment=Comment(tip,'نوى')
    h=T.cell(row=3,column=j+1,value=tip or None); h.font=F(size=8,italic=True,color='7F7F7F'); h.alignment=C
T.row_dimensions[3].height=42; T.row_dimensions[4].height=36
calc_cols={'C','M','N','O'}
def row_formulas(r):
    T[f'C{r}']=f'=IF(B{r}="","",IFERROR(INDEX(\'الأقسام\'!$B$5:$B$34,MATCH(B{r},\'الأقسام\'!$A$5:$A$34,0)),"⚠ قسم غير معرّف"))'
    T[f'M{r}']=f'=IF(AND(I{r}="",K{r}=""),"",N(I{r})*IF(J{r}="",1,J{r})*N(K{r}))'
    T[f'N{r}']=f'=IF(M{r}="","",M{r}*IF(L{r}="",1,L{r}))'
    T[f'O{r}']=f'=IF(M{r}="","",M{r}-N{r})'
# صف المثال
r=5
for col,v in zip('ABDEFGHIJKLPQR',['مثال','1','حقائب قرطاسية للأطفال','Stationery kits for children','سلع ومواد','نعم','حزمة',250,1,12.5,1,'','نشط','مثال توضيحي — احذفه أو اتركه']):
    T[f'{col}{r}']=v
row_formulas(r)
for j in range(1,len(cols)+1):
    c=T.cell(row=r,column=j); c.fill=ex; c.border=B; c.font=F(italic=True,color='1F4E79',size=10); c.alignment=R if j in (3,4,5,16,18) else C
for r in range(6,6+N):
    row_formulas(r)
    for j in range(1,len(cols)+1):
        c=T.cell(row=r,column=j); L_=c.column_letter
        c.border=B; c.fill=calc if L_ in calc_cols else inp
        c.font=F(size=10,color='000000' if L_ in calc_cols else BLUE)
        c.alignment=R if j in (3,4,5,16,18) else C
for r in range(5,6+N):
    for col in 'KMNO': T[f'{col}{r}'].number_format='#,##0.00;(#,##0.00);-'
    T[f'L{r}'].number_format='0%'
    T[f'I{r}'].number_format='#,##0.##'
    T[f'A{r}'].number_format='@'; T[f'B{r}'].number_format='@'
tr=6+N
T[f'A{tr}']='الإجمالي'
for col in 'MNO': T[f'{col}{tr}']=f'=SUM({col}6:{col}{tr-1})'; T[f'{col}{tr}'].number_format='#,##0.00;(#,##0.00);-'
for j in range(1,len(cols)+1):
    c=T.cell(row=tr,column=j); c.font=F(bold=True); c.fill=PatternFill('solid',fgColor='F3E7C3'); c.border=B
rng=lambda col: f'{col}6:{col}{5+N}'
def dv(formula,col,err):
    d=DataValidation(type='list',formula1=formula,allow_blank=True,error=err,errorTitle='قيمة غير مقبولة',showErrorMessage=True); T.add_data_validation(d); d.add(rng(col))
dv('=رموز_الأقسام','B','اختر رمز قسم معرّفاً في ورقة الأقسام')
dv('=نوع_الصرف','F','اختر من القائمة'); dv('=نعم_لا','G','نعم أو لا'); dv('=الحالة','Q','نشط أو مغلق')
dw=DataValidation(type='list',formula1='=الوحدة',allow_blank=True,showErrorMessage=False); T.add_data_validation(dw); dw.add(rng('H'))
for col,typ in (('I','decimal'),('J','decimal'),('K','decimal')):
    d=DataValidation(type=typ,operator='greaterThanOrEqual',formula1='0',allow_blank=True,error='أدخل رقماً موجباً'); T.add_data_validation(d); d.add(rng(col))
dl=DataValidation(type='decimal',operator='between',formula1='0',formula2='1',allow_blank=True,error='نسبة بين 0% و100%'); T.add_data_validation(dl); dl.add(rng('L'))
du=DataValidation(type='custom',formula1=f'=COUNTIF($A$5:$A${5+N},A6)=1',allow_blank=True,error='رمز البند مكرر في هذا المشروع'); T.add_data_validation(du); du.add(rng('A'))
T.freeze_panes='E5'
T.auto_filter.ref=f'A4:R{5+N}'

# ---------- تعليمات
I=wb.create_sheet('تعليمات',0); rtl(I)
title(I,'قالب موازنة مشروع — بوابة النوى الرقمية','ملف واحد لكل مشروع. يُنزَّل معبّأً ويُستورد من «موازنات المشاريع» في تطبيق طلب الشراء ولا يُرفع الملف نفسه إلى الخادم.',2)
steps=[
 ('1','بيانات المشروع','عبّئ الخلايا الصفراء. الحقول المعلّمة بـ * إلزامية، ولن يقبل الاستيراد الملف بدونها.'),
 ('2','الأقسام','عرّف الأقسام الرئيسية برموزها كما في موازنة الممول.'),
 ('3','بنود الموازنة','بند في كل صف. اختر رمز القسم ونوع الصرف من القوائم. اكتب اسم البند الإنجليزي حرفياً كما في موازنة الممول.'),
 ('4','«يُطلب بطلب شراء؟»','اختر «لا» للرواتب وما لا يُشترى. هذه البنود تبقى في الموازنة ولا تظهر لمن يقدّم طلب شراء.'),
 ('5','التحقق','في «بيانات المشروع» يجب أن يكون «الفرق» صفراً. أي قسم يظهر بجانبه ⚠ غير معرّف في ورقة الأقسام.'),
 ('6','الاستيراد','من البوابة: طلب الشراء ← موازنات المشاريع ← المشروع ← استيراد من Excel. تظهر معاينة بما سيتغيّر قبل الحفظ، ثم «إرسال للاعتماد».'),
 ('','دليل الألوان','أصفر = يُعبّأ · رمادي = محسوب لا يُعدّل · أزرق = صف مثال يتجاهله الاستيراد.'),
 ('','قواعد','لا تغيّر أسماء الأوراق ولا ترتيب الأعمدة. رمز البند فريد داخل المشروع. البند المستخدم في طلبات سابقة لا يُحذف بل تُغيّر حالته إلى «مغلق».'),
]
I['A4'],I['B4']='الخطوة','التوضيح'
for c in 'AB': I[f'{c}4'].font=F(bold=True,color='FFFFFF'); I[f'{c}4'].fill=hdr_fill; I[f'{c}4'].alignment=C
for i,(n,a,b) in enumerate(steps):
    r=5+i; I[f'A{r}']=f'{n}. {a}' if n else a; I[f'B{r}']=b
    I[f'A{r}'].font=F(bold=True,color=RED); I[f'B{r}'].font=F()
    for c in 'AB': I[f'{c}{r}'].alignment=R; I[f'{c}{r}'].border=B
    I.row_dimensions[r].height=44
I['A13'].fill=inp
I.column_dimensions['A'].width=30; I.column_dimensions['B'].width=95
wb.active=0
for ws in wb.worksheets: ws.sheet_properties.tabColor=RED if ws.title!='القوائم' else '808080'
wb['بنود الموازنة']['C5']='مثال: مواد تعليمية'
import sys
wb.save(sys.argv[1] if len(sys.argv)>1 else 'public/po/budget-template.xlsx')
