import {deviceAuth} from './device-auth.mjs'
import {hostReader,remoteHost} from './host-program.mjs'

// Runs on the selected machine. A short-lived challenge goes to the native Mac dialog only.
export const program=String.raw`
import os,sys,json,hashlib,subprocess,time,re,stat,ctypes,fcntl,uuid,shutil
from pathlib import Path
os.umask(0o077)
home=Path.home().resolve()
node,kind,op,slot,expected,previous=sys.argv[1:7]
proxy=sys.argv[7] if len(sys.argv)>7 else ''
if op not in ('list','quota','reloadHost','login','switch','reauth','retire') or kind not in ('codex','agy'): sys.exit(2)
repair=op=='reauth'
reply=op in ('retire','switch','login','reauth')
def abort(code,message):
    if reply: print('SB_ERROR',slot,code,flush=True)
    sys.exit(message)
class ProbeError(Exception): pass
def report_error(tp,err,tb):
    if isinstance(err,ProbeError): code=str(err)
    elif isinstance(err,BlockingIOError): code='BUSY'
    elif isinstance(err,PermissionError): code='PERMISSION'
    elif isinstance(err,FileNotFoundError): code='MISSING'
    elif isinstance(err,subprocess.TimeoutExpired): code='TIMEOUT'
    elif isinstance(err,OSError) and err.errno in (28,122): code='DISK'
    else: code='FAILED'
    print('SB_ERROR',slot,code,flush=True)
if reply: sys.excepthook=report_error
if proxy and (kind!='codex' or not re.fullmatch(r'http://127\.0\.0\.1:[1-9][0-9]{0,4}',proxy) or int(proxy.rsplit(':',1)[1])>65535):
    abort('NETWORK','设备网络设置异常。')
data=home/'.codexhost'
try: matches=json.loads((data/'web/node-identity-v1.json').read_text())['nodeId']==node
except Exception: matches=False
if not matches: abort('NODE','设备身份不匹配，已取消。')
path=':'.join([str(home/'.local/bin'),str(home/'.npm-global/bin'),'/opt/homebrew/bin','/usr/local/bin','/usr/bin','/bin',os.environ['PATH']])
os.environ['PATH']=path
base=data/'host-extension-data/account-switchboard/linked'/kind
rel='.codex/auth.json' if kind=='codex' else '.gemini/antigravity-cli/antigravity-oauth-token'
if base.resolve()!=base: abort('PERMISSION','目录异常。')
def env(h):
    values=dict(HOME=str(h),PATH=path,USER=os.environ.get('USER',''),LANG='en_US.UTF-8',TERM='xterm-256color',CODEX_HOME=str(h/'.codex'))
    if proxy:
        for key in ['http_proxy','https_proxy','all_proxy','HTTP_PROXY','HTTPS_PROXY','ALL_PROXY']: values[key]=proxy
        values.update(no_proxy='localhost,127.0.0.1,::1',NO_PROXY='localhost,127.0.0.1,::1')
    return values
def number(x,maximum):
    return type(x) in (int,float) and 0<=x<=maximum
def codex_usage(result):
    # Discard all unneeded CLI fields on the device, including credits and identifiers.
    bucket=(result.get('rateLimitsByLimitId') or {}).get('codex')
    if bucket is None: bucket=result.get('rateLimits') or {}
    allowed=result.get('ordinaryUsageAllowed')
    if bucket.get('spendControlReached') or bucket.get('rateLimitReachedType'): allowed=False
    windows=[]
    for key in ('primary','secondary'):
        w=bucket.get(key) or {}
        if not number(w.get('usedPercent'),100): continue
        mins=w.get('windowDurationMins')
        reset=w.get('resetsAt')
        windows.append(dict(mins=mins if mins in (300,10080) else 0,left=100-w['usedPercent'],reset=reset if number(reset,8640000000000) else None))
    return dict(allowed=allowed if type(allowed)==bool else None,windows=windows)
def agy_usage(result):
    from datetime import datetime
    pattern=r'^gemini' if expected=='gemini' else r'claude|gpt'
    groups=result['command']['data']['groups']
    group=next(g for g in groups if re.search(pattern,g['name'],re.I))
    windows=[]
    for w in group['buckets']:
        if not number(w.get('remaining_fraction'),1): continue
        mins={'weekly':10080,'5h':300,'five_hour':300}.get(w.get('window'),0)
        reset=None
        try:
            dt=datetime.fromisoformat(w['reset_time'].replace('Z','+00:00'))
            if dt.tzinfo: reset=dt.timestamp()
        except (ValueError,TypeError,KeyError,AttributeError,OverflowError,OSError): pass
        windows.append(dict(mins=mins,left=w['remaining_fraction']*100,reset=reset))
    if len(windows)>8: raise ProbeError('CLI')
    return dict(allowed=True,windows=windows)
def lookup(h,item=None):
    if h.resolve()!=h: raise ValueError()
    args=dict(env=env(h),cwd=h,text=True,stderr=subprocess.PIPE,stdout=subprocess.PIPE,timeout=7)
    if kind=='agy':
        r=subprocess.run(['agy','login','--status'],**args)
        m=re.search(r'Signed in as\s+([^\s]+@[^\s]+)\s+\(Google OAuth\)',r.stdout+'\n'+r.stderr)
        email=m.group(1) if m else ''
        if email and item is not None:
            item['email']=email
            r=subprocess.run(['agy','usage','--json'],**args)
            if r.returncode: raise ProbeError('CLI')
            item['usage']=agy_usage(json.loads(r.stdout))
        return email
    msgs=[dict(method='initialize',id=1,params=dict(clientInfo=dict(name='switchboard',version='0.9.2'))),dict(method='initialized'),dict(method='account/read',id=2,params=dict(refreshToken=False))]
    import select
    del args['timeout']
    args.update(stderr=subprocess.DEVNULL,text=False,bufsize=0)
    p=subprocess.Popen(['codex','app-server'],stdin=subprocess.PIPE,**args)
    try:
        def send(msg):
            p.stdin.write((json.dumps(msg)+'\n').encode())
        send(msgs[0])
        waiting=1
        # read(2) and select share the same buffer. A notification and the account
        # reply frequently arrive in one packet during workspace discovery.
        end=time.monotonic()+22
        pending=b''
        while time.monotonic()<end and select.select([p.stdout],[],[],max(0,end-time.monotonic()))[0]:
            chunk=os.read(p.stdout.fileno(),65536)
            if not chunk: raise ProbeError('CLI')
            pending+=chunk
            if len(pending)>1048576: raise ProbeError('CLI')
            lines=pending.split(b'\n')
            pending=lines.pop()
            for line in lines:
                if not line.strip(): continue
                try: m=json.loads(line)
                except ValueError: continue
                if m.get('id')!=waiting or 'method' in m: continue
                if m.get('error'):
                    message=str(m['error'].get('message','')).lower()
                    if re.search(r'workspace routing|discovery timed out|network|connect|request timed out',message): raise ProbeError('NETWORK')
                    if re.search(r'log in|sign in|refresh|unauthoriz|expired|revoked',message): raise ProbeError('AUTH')
                    raise ProbeError('CLI')
                if m.get('id')==1:
                    send(msgs[1])
                    send(msgs[2])
                    waiting=2
                if m.get('id')==2:
                    if 'account' not in m.get('result',{}): raise ProbeError('CLI')
                    email=(m['result']['account'] or {}).get('email') or ''
                    if not email or item is None: return email
                    item['email']=email
                    send(dict(method='account/rateLimits/read',id=3,params=dict(excludeResetCreditDetails=True)))
                    waiting=3
                if m.get('id')==3:
                    item['usage']=codex_usage(m['result'])
                    return item['email']
        raise ProbeError('TIMEOUT')
    finally:
        p.stdin.close()
        if p.poll() is None: p.kill()
        p.wait()
        p.stdout.close()
def profiles():
    return sorted(h for h in base.iterdir() if re.fullmatch('[a-f0-9-]{36}',h.name) and h.resolve()==h and (h/'enabled').is_file()) if base.exists() else []
def revision(h):
    # Bind an action to the listed directory, marker and login metadata. No login
    # contents are read here. Never allow a main login or a linked path.
    try:
        if h.parent!=base or str(uuid.UUID(h.name))!=h.name or h.resolve()!=h: return ''
        folder=h.lstat()
        if not stat.S_ISDIR(folder.st_mode) or folder.st_uid!=os.getuid() or folder.st_mode&0o022: return ''
        parts=[h.name,folder.st_dev,folder.st_ino]
        for f in (h/'enabled',h/rel):
            if f.resolve()!=f: return ''
            try: s=f.lstat()
            except FileNotFoundError:
                if f==h/rel: continue
                return ''
            if not stat.S_ISREG(s.st_mode) or s.st_uid!=os.getuid() or s.st_nlink!=1 or s.st_mode&0o022: return ''
            parts.extend([s.st_dev,s.st_ino,s.st_size,s.st_mtime_ns,s.st_ctime_ns])
        return hashlib.sha256(repr(parts).encode()).hexdigest()
    except (OSError,ValueError,RuntimeError): return ''
def require_current(h,version):
    if not version or revision(h)!=version: abort('CHANGED','备用登录已变化或目录异常，请刷新核对。')
def digest(h):
    value=lookup(h)
    return hashlib.sha256(value.strip().lower().encode()).hexdigest() if value else ''
${hostReader}
${remoteHost}
if op=='reloadHost': restart_host()
from concurrent.futures import ThreadPoolExecutor
def has_account(identity,skip=None):
    def check(h):
        try: return digest(h)
        except ProbeError as e:
            # An expired backup must not block enrollment of every other account.
            if h!=home and str(e)=='AUTH': return ''
            raise
    with ThreadPoolExecutor(max_workers=6) as pool:
        return identity in list(pool.map(check,[home]+[h for h in profiles() if h!=skip]))
if op in ('list','quota'):
    targets=[home]+profiles()[:12]
    if op=='quota':
        if expected not in (('gemini','claude') if kind=='agy' else ('-',)): sys.exit(2)
        if slot!='-':
            targets=[h for h in targets if (kind if h==home else h.name)==slot]
            if len(targets)!=1: sys.exit(2)
    def row(h):
        item=dict(id=kind if h==home else h.name,status='unknown')
        try:
            item['email']=lookup(h,item if op=='quota' else None)
            item['status']='signed' if item['email'] else 'login'
        except FileNotFoundError: item['status']='missing'
        except subprocess.TimeoutExpired: item['reason']='TIMEOUT'
        except ProbeError as e: item['reason']=str(e)
        except Exception: item['reason']='CLI'
        if item.get('email'):
            email=item['email']
            if isinstance(email,str) and len(email)<=254 and re.fullmatch(r'[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+',email):
                item['status']='signed'
            else:
                item=dict(id=item['id'],status='unknown',reason='CLI')
        if h!=home: item['revision']=revision(h)
        elif kind=='codex': item['host']=host_view(True)
        return item
    with ThreadPoolExecutor(max_workers=5) as pool:
        print(json.dumps(list(pool.map(row,targets)),allow_nan=False))
    sys.exit(0)
if str(uuid.UUID(slot))!=slot: sys.exit(2)
lock=profile_lock()
other=base/('.pending-'+slot if repair else slot)
if op=='retire':
    if previous!='keep': sys.exit(2)
    require_current(other,expected)
    marker=other/'enabled'
    disabled=other/'disabled'
    if os.path.lexists(disabled): abort('CHANGED','备用目录已变化，请刷新。')
    marker.rename(disabled)
    print('RETIRED '+slot,flush=True)
    sys.exit(0)
target=None
if repair:
    dest,sep,version=previous.partition(':')
    if not sep or str(uuid.UUID(dest))!=dest or dest==slot: sys.exit(2)
    target=base/dest
    require_current(target,version)
    try:
        if lookup(target): abort('CHANGED','备用账号已登录，请先刷新核对。')
    except ProbeError as e:
        if str(e)!='AUTH': abort(str(e),'暂时无法确认备用登录，未更新。')
    require_current(target,version)
${deviceAuth}
def inspect(h):
    f=h/rel
    s=f.lstat()
    if f.resolve()!=f or not stat.S_ISREG(s.st_mode) or s.st_uid!=os.getuid() or s.st_nlink!=1 or s.st_mode&0o077: abort('PERMISSION','登录文件权限或路径异常。')
    return s.st_dev,s.st_ino
if op=='login' or repair:
    if not repair and len(profiles())>=12: abort('FULL','最多 12 个备用账号。')
    if expected!='-' and has_account(expected,target):
        abort('DUPLICATE','账号已存在。')
    other.mkdir(mode=0o700)
    try:
        (other/'.codex').mkdir()
        (other/'.codex/config.toml').write_text('cli_auth_credentials_store = "file"\n')
        device_login(other)
        print('SB_SIGNED',slot,flush=True)
        result=digest(other)
        if not result: abort('AUTH','未检测到完整登录，未添加。')
        if expected not in ('-',result): abort('IDENTITY','身份不匹配，未添加。')
        if has_account(result,target):
            abort('DUPLICATE','重复账号，未添加。')
        inspect(other)
        confirm_save()
        if repair:
            # The isolated new login passed the CLI check. Commit a single file
            # atomically into the same slot, preserving all other profile data.
            require_current(target,version)
            (target/rel).parent.mkdir(mode=0o700,parents=True,exist_ok=True)
            require_current(target,version)
            os.replace(other/rel,target/rel)
            print('SB_SAVED',slot,flush=True)
            sys.exit(0)
        (other/'enabled').touch()
        print('SB_SAVED',slot,flush=True)
    finally:
        if repair or not (other/'enabled').exists(): shutil.rmtree(other)
    sys.exit(0)
if op!='switch' or other not in profiles() or expected==previous: sys.exit(2)
# A single non-interactive, bounded instruction is sent only after the Mac
# confirmation. Bind it to the exact profile revision and the approved mode.
approval=json.loads(sys.stdin.readline(1024))
if approval.get('slot')!=slot or approval.get('mode') not in ('login','restart'): sys.exit(2)
require_current(other,approval.get('revision'))
restart=approval['mode']=='restart'
if restart:
    if kind!='codex': sys.exit(2)
    generation,prior=approval['generation'],approval['prior']
    if not all(re.fullmatch('[a-f0-9]{64}',v) for v in (generation,prior)): sys.exit(2)
    gate=host_lock()
def pair():
    with ThreadPoolExecutor(max_workers=2) as pool:
        return tuple(pool.map(digest,(home,other)))
before=inspect(home),inspect(other)
if not all((expected,previous)) or pair()!=(previous,expected):
    abort('CHANGED','登录状态已变化，请刷新。')
if restart:
    view=host_view(True)
    if not view.get('supported') or view.get('generation')!=generation or host_hash(view)!=prior or owner()[0]!=generation:
        abort('HOST_CHANGED','后台已变化，未切换。')
require_current(other,approval.get('revision'))
if before!=(inspect(home),inspect(other)): abort('CHANGED','登录状态已变化，请刷新。')
lib=ctypes.CDLL(None,use_errno=True)
def swap():
    a,b=os.fsencode(home/rel),os.fsencode(other/rel)
    rc=lib.renamex_np(a,b,2) if sys.platform=='darwin' else lib.renameat2(-100,a,-100,b,2)
    if rc: raise OSError()
try: swap()
except Exception: abort('UNSUPPORTED','无法原子交换，请检查磁盘与系统支持。')
try:
    if pair()!=(expected,previous): raise ValueError()
except BaseException:
    try:
        if (inspect(home),inspect(other))!=before[::-1]: raise ValueError()
        swap()
        if (inspect(home),inspect(other))!=before or pair()!=(previous,expected): raise ValueError()
    except BaseException: abort('UNCERTAIN','文件已变化，请手动检查。')
    abort('RESTORED','核对失败，已恢复。')
# Report the verified exchange separately so a lost restart acknowledgement
# can never be mistaken for a failed switch, or cause another exchange.
print('SWITCHED '+slot,flush=True)
if restart: code,report=restart_checked(generation,expected,prior)
else: code,report='LOGIN',host_view(True) if kind=='codex' else None
print(json.dumps(dict(slot=slot,code=code,host=report,revision=revision(other))),flush=True)
`
