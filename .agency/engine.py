#!/usr/bin/env python3
"""Connected Studio project runner. Python 3.9+, Git. Use only in trusted checkouts."""
import argparse
import contextlib
import datetime
import hashlib
import json
import math
import os
from pathlib import Path
import re
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import time
import uuid

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
SLUG = r'[a-z0-9][a-z0-9-]{0,62}'
LOCAL = ROOT / '.engineering'


def require(ok, msg):
    if not ok:
        raise ValueError(msg)


def slug(s):
    require(isinstance(s, str) and re.fullmatch(SLUG, s), 'Use lowercase names with digits or hyphens')
    return s


def git(*args, root=ROOT):
    return subprocess.check_output(['git', *args], cwd=root).decode(errors='surrogateescape').rstrip('\n')


def read(path):
    return json.loads(path.read_text())


def save(path, obj):
    path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    with tempfile.NamedTemporaryFile(dir=path.parent, mode='w', delete=False) as f:
        json.dump(obj, f, indent=2)
        f.write('\n')
    os.replace(f.name, path)


def now():
    return datetime.datetime.now(datetime.timezone.utc).isoformat(timespec='seconds').replace('+00:00','Z')


def profile():
    p = read(HERE / 'project.json')
    slug(p['project'])
    require(isinstance(p['checks'], dict) and p['checks'], 'Configure real verification commands in .agency/project.json')
    for key, cmd in p['checks'].items():
        slug(key)
        require(isinstance(cmd, list) and cmd and all(isinstance(x,str) and x for x in cmd), 'Invalid check ' + key)
    require(set(p.get('required', [])) <= p['checks'].keys(), 'Missing required checks')
    for field in ('database','githubOnly'):
        names = p.get(field, [])
        require(isinstance(names, list) and all(i in p['checks'] for i in names),
                'Invalid check name in '+field)
    return p


def on_hosted_linux():
    return (sys.platform == 'linux' and os.getenv('GITHUB_ACTIONS') == 'true'
            and os.getenv('RUNNER_ENVIRONMENT') == 'github-hosted')


def plan(feature):
    p = profile()
    spec = read(HERE / 'features' / (slug(feature)+'.json'))
    for key in ('outcome','owner','scope','risks','recovery'):
        require(isinstance(spec.get(key), str) and spec[key].strip() and 'TODO' not in spec[key], 'Complete '+feature+' '+key)
    ids = list(p.get('required', []))
    require(isinstance(spec['acceptance'], dict) and spec['acceptance'], 'Missing acceptance criteria')
    for goal, checks in spec['acceptance'].items():
        require(goal.strip() and 'TODO' not in goal and isinstance(checks,list) and checks, 'Map each criterion to a check')
        for check in checks:
            require(check in p['checks'], 'Unknown check '+str(check))
            if check not in ids:
                ids.append(check)
    return p, ids


def changed():
    names = set()
    for args in [('diff','--name-only','-z','HEAD'), ('ls-files','-o','--exclude-standard','-z')]:
        names.update(x for x in git(*args).split('\0') if x and not x.startswith('.engineering/'))
    return sorted(names)


def fingerprint():
    h = hashlib.sha256(git('rev-parse','HEAD').encode())
    def feed(b):
        h.update(len(b).to_bytes(8,'big'))
        h.update(b)
    for name in changed():
        path = ROOT/name
        feed(os.fsencode(name))
        if path.is_symlink():
            feed(b'link'+os.fsencode(os.readlink(path)))
        elif not path.exists():
            feed(b'deleted')
        else:
            require(path.is_file(), 'Dirty submodule or unsupported file in candidate')
            feed(str(path.stat().st_mode).encode())
            with path.open('rb') as f:
                feed(hashlib.file_digest(f, 'sha256').digest() if hasattr(hashlib, 'file_digest') else hashlib.sha256(f.read()).digest())
    return h.hexdigest()


def visible_files():
    names = changed()
    if not names:
        names = git('diff-tree','--root','-m','--no-commit-id','-r','--name-only','-z','HEAD').split('\0')
    return [s for s in names if re.fullmatch(r'[A-Za-z0-9_./-]{1,160}', s) and '..' not in s
            and not re.search(r'(?i)env|secret|credential|token|password|private|\.pem|\.key|^clients/|^jobs/',s)][:30]


def dirsafe(path):
    require(not path.is_symlink(), 'Refusing symlinked evidence directory')
    path.mkdir(parents=True, exist_ok=True, mode=0o700)
    return path


def store():
    # A trusted per-machine registration lets isolated worktrees report to the same local Hub.
    common = Path(git('rev-parse','--path-format=absolute','--git-common-dir'))
    config = common/'connected-studio-hub'
    if config.is_file() and not config.is_symlink() and not os.environ.get('CI'):
        hub = Path(config.read_text().strip())
        require(hub.is_absolute() and hub.is_dir() and (hub/'dashboard/floor.py').is_file(), 'Invalid local Hub registration')
        return dirsafe(hub/'.engineering')
    return dirsafe(LOCAL)


@contextlib.contextmanager
def resources(run, database):
    import fcntl
    # Locks live outside worktrees and are released by the OS on process exit.
    locks = dirsafe(Path(tempfile.gettempdir())/('agency-locks-'+str(os.getuid())))
    with contextlib.ExitStack() as stack:
        def take(name):
            f = stack.enter_context((locks / name).open('a'))
            try:
                fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)
                return True
            except BlockingIOError:
                return False
        if database:
            require(take('database'), 'Local database is busy. Retry after the other run finishes.')
        for port in range(43100,43300):
            if not take(str(port)):
                continue
            with socket.socket() as sock:
                try:
                    sock.bind(('127.0.0.1',port))
                except OSError:
                    continue
            yield str(port)
            return
        raise ValueError('No free isolated port')


def execute(cmd, env, logfile, heartbeat, timeout):
    with logfile.open('wb') as stream:
        proc = subprocess.Popen(cmd,cwd=ROOT,env=env,stdout=stream,stderr=subprocess.STDOUT,start_new_session=True)
        limit = time.monotonic()+timeout
        try:
            while True:
                try:
                    return proc.wait(timeout=min(5,max(.01,limit-time.monotonic())))
                except subprocess.TimeoutExpired:
                    if time.monotonic() >= limit:
                        raise ValueError('Check timed out')
                    heartbeat()
        finally:
            # An exited launcher may leave a listening child in its process group.
            with contextlib.suppress(ProcessLookupError):
                os.killpg(proc.pid,signal.SIGTERM)
                deadline=time.monotonic()+2
                while time.monotonic()<deadline:
                    proc.poll()
                    os.killpg(proc.pid,0)
                    time.sleep(.05)
                os.killpg(proc.pid,signal.SIGKILL)
            proc.wait()


def verify(feature, agent, model=None, cost=None):
    p, ids = plan(feature)
    if p.get('isolated'):
        require(not any(x.name not in ('.env.example','.env.local.example','.env.test.example') for x in ROOT.glob('.env*')),
                'Use a clean worktree without local environment files')
    run = uuid.uuid4().hex
    hub = store()
    private = dirsafe(dirsafe(dirsafe(LOCAL)/'logs')/run)
    artifacts = dirsafe(dirsafe(hub/'artifacts')/run)
    path = dirsafe(hub/'runs')/(run+'.json')
    candidate = fingerprint()
    record = dict(version=1,id=run,project=p['project'],feature=feature,agent=slug(agent),
                  candidate=candidate,branch=git('branch','--show-current') or 'detached',
                  files=visible_files(),status='running',review='pending',startedAt=now(),
                  checks=[dict(id=i,status='pending',durationMs=0) for i in ids],screenshots=[])
    if model:
        require(re.fullmatch('[a-zA-Z0-9_.-]{1,64}',model),'Invalid reported model')
        record['model']=model
    if cost is not None:
        require(math.isfinite(cost) and 0<=cost<=1000000,'Invalid reported cost')
        record['costUsd']=cost
    def publish():
        record['updatedAt'] = now()
        save(path,record)
    print('Run',run,'candidate',candidate,flush=True)
    publish()
    def stop(*_):
        raise KeyboardInterrupt
    signal.signal(signal.SIGTERM,stop)
    try:
        hosted = set(p.get('database', [])) | set(p.get('githubOnly', []))
        pending = set(ids) & hosted if not on_hosted_linux() else set()
        with resources(run, bool((set(ids)-pending) & set(p.get('database',[])))) as port:
            env = {k:os.environ[k] for k in ('HOME','USER','PATH','TMPDIR','LANG','LC_ALL','CI','RUNNER_OS','GITHUB_ACTIONS','RUNNER_ENVIRONMENT') if k in os.environ}
            env.update(AGENCY_RUN_ID=run,AGENCY_PORT=port,AGENCY_ARTIFACTS=str(artifacts),NEXT_TELEMETRY_DISABLED='1',PYTHONDONTWRITEBYTECODE='1')
            for check in record['checks']:
                if check['id'] in pending:
                    check['status']='blocked'
                    print(check['id'], 'requires GitHub-hosted Linux CI', flush=True)
                    publish()
                    continue
                check['status']='running'
                publish()
                start = time.monotonic()
                key = check['id']
                print('Running',key,flush=True)
                code = execute(p['checks'][key],env,private/(key+'.log'),publish,p.get('timeoutSeconds',1200))
                check.update(status='passed' if code==0 else 'failed',durationMs=int((time.monotonic()-start)*1000))
                save(private/(key+'.json'),dict(check=key,exitCode=code,durationMs=check['durationMs'],candidate=candidate))
                print(key, check['status'],flush=True)
                publish()
                if fingerprint()!=candidate:
                    raise ValueError('Candidate changed during verification. Start a new run.')
            states = {c['status'] for c in record['checks']}
            record['status'] = 'failed' if 'failed' in states else ('blocked' if pending else 'passed')
    except KeyboardInterrupt:
        record['status']='interrupted'
    except Exception:
        record['status']='blocked'
        raise
    finally:
        for check in record['checks']:
            if check['status'] in ('pending','running'):
                check['status']='blocked'
        record['screenshots']=[p.name for p in sorted(artifacts.glob('*.png')) if p.is_file() and not p.is_symlink() and re.fullmatch(r'[a-zA-Z0-9_-]{1,90}\.png',p.name)][:12]
        publish()
        save(private/'receipt.json',record)
        print('Local evidence:',private,flush=True)
    return record['status']=='passed'


def review(args):
    require(re.fullmatch('[0-9a-f]{32}',args.run),'Invalid run ID')
    path = store()/'runs'/(args.run+'.json')
    receipt = LOCAL/'logs'/args.run/'receipt.json'
    rec = read(receipt)
    require(rec == read(path) and rec['id']==args.run and rec['status']=='passed','No matching passed receipt')
    p, checks = plan(rec['feature'])
    require(rec['project']==p['project'] and rec['candidate']==fingerprint(),'Stale candidate. Rerun verification.')
    require([(x['id'],x['status']) for x in rec['checks']]==[(i,'passed') for i in checks],'Incomplete checks')
    attestation = receipt.with_name('review.json')
    if args.command=='review':
        require(slug(args.reviewer)!=rec['agent'],'A different reviewer is required')
        require(args.note.strip() and len(args.note)<=4000,'Supply review evidence')
        save(attestation,dict(candidate=rec['candidate'],reviewer=args.reviewer,note=args.note,decision=args.decision,at=now()))
        rec['review']=args.decision
        rec['updatedAt']=now()
        save(receipt,rec)
        save(path,rec)
    require(attestation.is_file() and rec['review']=='approved','Independent review outstanding or changes requested')
    verdict=read(attestation)
    require(verdict['candidate']==rec['candidate'] and verdict['decision']=='approved' and verdict['reviewer']!=rec['agent'],'Review mismatch')
    print('Checks passed and review recorded for',rec['candidate'],'— deployment requires separate approval.')
    return True


def audit():
    specs = sorted((HERE/'features').glob('*.json'))
    require(specs,'Create a feature spec before implementation')
    for spec in specs:
        plan(spec.stem)
    for name in ('architecture','business-rules','decisions','known-issues'):
        require((HERE/'memory'/(name+'.md')).read_text().strip(), 'Missing '+name)
    print(len(specs),'feature specs mapped to configured checks')
    return True


def maintenance():
    audit()
    files = git('ls-files','-z').split('\0')
    markers = []
    for name in files:
        if not name.endswith(('.ts','.tsx','.js','.jsx','.py','.go','.rb','.swift','.kt')) or name.startswith(('.agency/','clients/','vendor/')):
            continue
        path = ROOT/name
        if path.is_symlink() or not path.is_file() or path.stat().st_size>1000000:
            continue
        for n, line in enumerate(path.read_text(errors='replace').splitlines(),1):
            if re.search(r'\b(?:FIXME|HACK)\b|\b(?:it|test|describe)\.(?:skip|only)\s*\(',line):
                markers.append((name,n))
    print('Maintenance candidates (review before acting):',len(markers))
    for name,n in markers[:60]:
        print(name,n)
    return True


def worktree(name, parent):
    slug(name)
    require(not changed(),'Commit or isolate pending changes before branching from HEAD')
    dest = parent.expanduser().resolve()/name/ROOT.name
    require(ROOT not in dest.parents and not dest.exists(),'Choose an unused path outside the checkout')
    dest.parent.mkdir(parents=True,exist_ok=True)
    git('worktree','add','-b','codex/'+name,str(dest),'HEAD')
    print('Isolated checkout:',dest,'— use its own dependencies and test services.')


def benchmark():
    runs = []
    for path in (LOCAL/'logs').glob('*/receipt.json'):
        rec=read(path)
        if rec['project']==profile()['project']:
            runs.append(rec)
    key=lambda r:(r['feature'],r['agent'],r.get('model','unverified'))
    for label in sorted(set(map(key,runs))):
        group = [r for r in runs if key(r)==label]
        print(*label,'runs',len(group),'passed',sum(r['status']=='passed' for r in group),
              'approved',sum(r['review']=='approved' for r in group),'check seconds',
              round(sum(c['durationMs'] for r in group for c in r['checks'])/1000,1),
              'reported USD',round(sum(r['costUsd'] for r in group),4) if all('costUsd' in r for r in group) else 'unknown')
    return True


def coverage(base):
    require(re.fullmatch('[0-9a-f]{40,64}',base), 'Expected a Git base SHA')
    paths=git('diff','--name-only','-z',base+'...HEAD').split('\0')
    specs=sorted({Path(x).stem for x in paths if x.startswith('.agency/features/') and x.endswith('.json') and (ROOT/x).is_file()})
    code=any(re.search(r'\.(jsx?|tsx?|mjs|cjs|py|swift|kt|go|rb|rs|vue|svelte|css|html|sql|php|java|dart|cs|sh)$', x) for x in paths)
    require(not code or specs, 'Map changed behaviour to a new or updated .agency/features/*.json spec')
    for name in specs:
        plan(name)
    return specs


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    actions = parser.add_subparsers(dest='command',required=True)
    for action in ['audit','maintenance','benchmark','fingerprint']:
        actions.add_parser(action)
    tree=actions.add_parser('worktree')
    tree.add_argument('name')
    tree.add_argument('--parent',type=Path,default=Path.home()/'.codex/worktrees')
    actions.add_parser('coverage').add_argument('base')
    actions.add_parser('ci')
    actions.add_parser('spec').add_argument('feature')
    verify_args=actions.add_parser('verify')
    verify_args.add_argument('feature')
    verify_args.add_argument('--agent',required=True)
    verify_args.add_argument('--reported-model')
    verify_args.add_argument('--reported-cost-usd',type=float)
    for command in ('review','gate'):
        sub=actions.add_parser(command)
        sub.add_argument('run')
        if command=='review':
            sub.add_argument('--reviewer',required=True)
            sub.add_argument('--decision',choices=['approved','changes'],required=True)
            sub.add_argument('--note',required=True)
    args=parser.parse_args()
    require(Path(git('rev-parse','--show-toplevel')).resolve()==ROOT,'Must be installed at repository root')
    if args.command=='coverage':
        coverage(args.base)
    elif args.command=='ci':
        audit()
        base=os.environ.get('BASE_SHA')
        selected=coverage(base) if base else []
        if not selected:
            selected=sorted(x.stem for x in (HERE/'features').glob('*.json'))
        seen=set()
        for name in selected:
            keys=tuple(plan(name)[1])
            if keys not in seen and not verify(name,'github-actions'):
                return False
            seen.add(keys)
    elif args.command=='spec':
        dest=HERE/'features'/(slug(args.feature)+'.json')
        require(not dest.exists(),'Feature already exists')
        save(dest,dict(outcome='TODO',scope='TODO',owner='web-lead',risks='TODO',recovery='TODO',acceptance={'TODO':[]}))
        print(dest)
    elif args.command=='worktree':
        worktree(args.name,args.parent)
    elif args.command=='fingerprint':
        print(fingerprint())
    elif args.command=='verify':
        return verify(args.feature,args.agent,args.reported_model,args.reported_cost_usd)
    elif args.command in ('gate','review'):
        return review(args)
    elif args.command=='audit':
        return audit()
    elif args.command=='maintenance':
        return maintenance()
    else:
        return benchmark()
    return True


if __name__=='__main__':
    try:
        sys.exit(0 if main() else 1)
    except (OSError,ValueError,KeyError,TypeError,subprocess.CalledProcessError) as e:
        print('BLOCKED:',e,file=sys.stderr)
        sys.exit(2)
