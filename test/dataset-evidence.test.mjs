import assert from 'node:assert/strict';
import test from 'node:test';
import {extractEvidence} from '../lib/dataset-evidence.mjs';

const cwd='D:\\Samples\\Research';
const here=(file,role='reference')=>({path:cwd+'\\'+file,role});

test('inline code yields literal evidence even when the command cannot be replayed',()=>{
  const text=String.raw`python - <<'PY'
db = sqlite3.connect(r'D:\Samples\Research\study results.db')
raw = open("data/source.tsv", "rb")
df = pd.read_csv("data/observations.csv")
df.to_csv('summary report.csv')
with open('rows.ndjson', mode='w') as f: pass
PY`;
  assert.deepEqual(extractEvidence(text,cwd),[
    here('study results.db','database'),here('data\\source.tsv','input'),
    here('data\\observations.csv','input'),here('summary report.csv','output'),here('rows.ndjson','output')
  ]);
  assert.deepEqual(extractEvidence(String.raw`python -c "db = sqlite3.connect(\"relative/data.sqlite3\")"`,cwd),
    [here('relative\\data.sqlite3','database')]);
  assert.deepEqual(extractEvidence(`node -e 'const p = "store.sqlite"; writeFileSync("items.jsonl", data)'`,cwd),
    [here('store.sqlite'),here('items.jsonl','output')]);
});

test('SQLite connection URIs retain only the validated local filename',()=>{
  assert.deepEqual(extractEvidence("sqlite3.connect('file:results%20local.sqlite3?mode=ro', uri=True)",cwd),
    [here('results local.sqlite3','database')]);
  assert.deepEqual(extractEvidence("sqlite3.connect('file:///home/dev/reports/records.db?mode=ro', uri=True)",cwd),
    [{path:'/home/dev/reports/records.db',role:'database'}]);
  for(const name of ['//host/share/db.sqlite','/home/dev/.hidden/data.sqlite','../other.db','%2F%2Fshare/a.db','secret.db'])
    assert.deepEqual(extractEvidence("sqlite3.connect('file:"+name+"?mode=ro', uri=True)",cwd),[]);
});

test('PowerShell and shell wrappers resolve literal directory changes',()=>{
  assert.deepEqual(extractEvidence(String.raw`powershell -Command "Set-Location -LiteralPath 'D:\Samples\Research'; Get-Content .\input.json | Export-Csv -Path 'new rows.CSV'"`,'C:\\other'),
    [here('input.json','input'),here('new rows.CSV','output')]);
  assert.deepEqual(extractEvidence(`bash -lc 'cd /mnt/d/Samples/Research && jq . feed.json > summary.tsv'`,'/home/dev'),
    [here('feed.json'),here('summary.tsv','output')]);
  assert.deepEqual(extractEvidence('cd data && sqlite3 results.sqlite',cwd),[here('data\\results.sqlite','database')]);
  assert.deepEqual(extractEvidence('$db="data\\under study.sqlite"; $inputPath="D:/Samples/Research/data.tsv"',cwd),
    [here('data\\under study.sqlite'),here('data.tsv')]);
  assert.deepEqual(extractEvidence('cd /home/dev/research\nsqlite3 trail.db',cwd),[{path:'/home/dev/research/trail.db',role:'database'}]);
});

test('ambiguous and computed directories do not cause guessed relative matches',()=>{
  for(const cmd of ['cd a && cd b && sqlite3 lost.db','echo one; cd b; cat lost.db','echo one\ncd b; cat lost.db','cd "$DATA" && cat lost.db','cd ../shared && cat lost.db']){
    assert.deepEqual(extractEvidence(cmd+'; cat D:/Samples/Research/ok.csv',cwd),[here('ok.csv')]);
  }
});

test('deduplicate normalized paths and prefer explicit evidence over references',()=>{
  assert.deepEqual(extractEvidence('echo ./DATA.sqlite; tool --db=data.sqlite --input=source.tsv -o report.csv --export "next.xml" --unknown list.atom',cwd),
    [here('data.sqlite','database'),here('source.tsv','input'),here('report.csv','output'),here('next.xml','output'),here('list.atom')]);
  assert.deepEqual(extractEvidence('p=part/one.tsv; files=(a.csv,b.json,c.rss); jq . ./items.ndjson',cwd),
    [here('part\\one.tsv'),here('a.csv'),here('b.json'),here('c.rss'),here('items.ndjson')]);
});

test('patches inspect file headers only and links require absolute local destinations',()=>{
  const patch='*** Begin Patch\n*** Add File: data/rows 1.csv\n+"other.db"\n*** Update File: feed.rss\n*** Delete File: gone.tsv\n*** End Patch';
  assert.deepEqual(extractEvidence(patch,cwd,'patch'),[here('data\\rows 1.csv','edit'),here('feed.rss','edit')]);
  assert.deepEqual(extractEvidence(patch,cwd),extractEvidence(patch,cwd,'patch'));
  assert.deepEqual(extractEvidence("apply_patch <<'END'\n"+patch+'\nEND',cwd),extractEvidence(patch,cwd,'patch'));
  const prose='[data](D:/Samples/Research/rows%20(1).csv#L12) [raw](</home/dev/New folder/store.db>) [feed](file:///D:/Samples/Research/latest.atom) [ref](relative.csv) [remote](https://example.test/a.csv) C:/other/extra.db';
  assert.deepEqual(extractEvidence(prose,cwd,'link'),[
    here('rows (1).csv','link'),{path:'/home/dev/New folder/store.db',role:'link'},here('latest.atom','link')
  ]);
});

test('reject URLs, sensitive paths, computed filenames and unsupported suffixes without extracting tails',()=>{
  for(const cmd of [
    'cat .hidden/cache.sqlite package.json config.json .env.json keys/private/data.db',
    'tool --db="$DATA/secret file.db" --output "$HOME/other.csv" "$folder/output.tsv"',
    'cat *.csv ../secret/data.csv /etc/name.json node_modules/lib/data.json',
    'curl https://example.test/file.csv https://example.test/file?q=oops.csv "https://example.test/other.db"',
    'cat //server/share/file.csv "D:/Program Files/records.db" "D:/cache/invalid file.csv"',
    'cat file.csv.gz data.sqlite-wal data.db-journal report.csv.bak',
    'echo "C:/Windows/System32/data.db" auth.json settings.json',
    'python -c "p = f\'{folder}/bad path.json\'"'
  ])assert.deepEqual(extractEvidence(cmd,cwd),[],cmd);
  assert.deepEqual(extractEvidence(null,cwd),[]);
});
