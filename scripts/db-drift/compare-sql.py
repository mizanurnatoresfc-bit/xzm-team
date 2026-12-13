"""Turn a reference fingerprint (fingerprint.sql output, e.g. from a database built from main) into one READ-ONLY query
that, run on another database (staging or production), returns only the differences:
  missing  = in the reference, not in this database      extra = only in this database      changed = same name, other body
Usage: python3 compare-sql.py reference.txt > compare.sql"""
import sys
from pathlib import Path
rows = [l.rstrip("\n").rsplit("|", 1) for l in Path(sys.argv[1]).read_text().splitlines() if l.strip()]
values = ",\n".join("(" + "'" + k.replace("'", "''") + "','" + h + "')" for k, h in rows)
fp = Path(__file__).with_name("fingerprint.sql").read_text()
body = fp[fp.index("with objs as"):].rstrip().rstrip(";")
body = body.replace("select kind||'|'||name||'|'||h from objs order by 1", "select kind||'|'||name as k, h from objs")
print(f"""with live as ({body}),
ref(k, h) as (values
{values})
select coalesce(r.k, l.k) as object,
       case when l.k is null then 'missing' when r.k is null then 'extra' else 'changed' end as diff
from ref r full join live l on l.k = r.k
where r.h is distinct from l.h
order by 2, 1;""")
