// The official console's current-only Account read runs on the
// selected machine. Its local descriptor and RPC response never leave the host.
export const hostReader=String.raw`
import os,stat,hashlib,http.client,re,json,sys
from pathlib import Path
def private_json(path):
    if path.resolve()!=path: raise ValueError()
    with os.fdopen(os.open(path,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK),'rb') as f:
        s=os.fstat(f.fileno())
        if not stat.S_ISREG(s.st_mode) or s.st_uid!=os.getuid() or s.st_mode&0o077 or s.st_nlink!=1 or s.st_size>16384: raise ValueError()
        return json.loads(f.read(16385))
def owner():
    info=private_json(data/'shared-host-ready.json')
    pid=info['pid']
    stamp=info['started_at_micros']
    if type(pid)!=int or pid<2 or type(stamp)!=int or stamp<=0: raise ValueError()
    os.kill(pid,0)
    key=hashlib.sha256(json.dumps([pid,stamp,info['runtime'],info['executable']]).encode()).hexdigest()
    return key,info
def reported(info):
    pid=info['pid']
    d=private_json(data/'console/hosts'/('host-'+str(pid)+'.json'))
    port=d['port']
    if d['schemaVersion']!=1 or d['pid']!=pid or d.get('runtimePath')!=info['runtime']: raise ValueError()
    if type(port)!=int or not 0<port<=65535 or not re.fullmatch('[a-f0-9]{64}',d['token']): raise ValueError()
    # Direct loopback only. No proxies, redirects, remote URLs or page-defined methods.
    conn=http.client.HTTPConnection('127.0.0.1',port,timeout=6)
    try:
        conn.request('POST','/rpc',json.dumps(dict(method='codexhost/account/refresh',params={})),
            {'Content-Type':'application/json','Authorization':'Bearer '+d['token']})
        r=conn.getresponse()
        if r.status!=200: raise ValueError()
        body=r.read(16385)
        if len(body)>16384: raise ValueError()
        result=json.loads(body)['result']
    finally: conn.close()
    if result.get('version')!=2 or result.get('phase')!='ready': raise ValueError()
    rows=result['accounts']
    if not rows and result.get('currentAccountId') is None: return dict(state='unidentified')
    if len(rows)!=1 or not result.get('currentAccountId') or rows[0].get('accountId')!=result['currentAccountId']: raise ValueError()
    email=rows[0].get('email','').strip()
    if len(email)>254 or not re.fullmatch(r'[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+',email): raise ValueError()
    return dict(state='known',email=email)
def host_view(remote=False):
    try: key,info=owner()
    except (FileNotFoundError,ProcessLookupError): return dict(state='offline')
    except Exception: return dict(state='unknown')
    try: view=reported(info)
    except Exception: view=dict(state='unknown')
    try:
        if owner()[0]!=key: return dict(state='unknown')
        if remote:
            view['generation']=key
            args,reason=restart_probe(info) if view['state']=='known' else (None,None)
            view['supported']=args is not None
            if reason: view['restartReason']=reason
    except Exception: return dict(state='unknown')
    return view
`

// Use the packaged native launcher's locked restart-existing operation. It
// refuses an absent or different installation. No arbitrary executable, stop,
// kill, reboot, shell fragment or local Host control is accepted from the UI.
export const remoteHost=String.raw`
def trusted_file(f,executable=False):
    if f.resolve()!=f: return False
    s=f.stat()
    return stat.S_ISREG(s.st_mode) and s.st_uid in (0,os.getuid()) and not s.st_mode&0o022 and (not executable or os.access(f,os.X_OK))
def trusted_dir(folder):
    s=folder.lstat()
    return folder.resolve()==folder and stat.S_ISDIR(s.st_mode) and s.st_uid in (0,os.getuid()) and not s.st_mode&0o022
def package_info(path):
    if not trusted_file(path) or path.stat().st_size>262144: return None
    return json.loads(path.read_text())
def prefix_check(info,node,runtime,package,meta):
    # Some Linux SSH policies expose /usr/local/bin/node via a symlink, but
    # omit its actual bin directory. Infer one candidate, never search /opt or
    # run a shell profile. Neither the page nor the peer supplies its location.
    if sys.platform!='linux' or node.name!='node' or node.parent.name!='bin': return 'NO_LAUNCHER'
    prefix=node.parent.parent
    scope=prefix/'lib/node_modules/@codexhost'
    cli=scope/'cli'
    if package.parent not in (scope,cli/'node_modules/@codexhost'): return 'LAYOUT'
    arch={'x86_64':'x64','amd64':'x64','aarch64':'arm64','arm64':'arm64'}.get(os.uname().machine)
    if not arch or meta['name']!='@codexhost/cli-linux-'+arch: return 'LAYOUT'
    # For this fallback the running process must be the Node executable in
    # that same installation and have the reported runtime as an argument.
    pid=info.get('pid')
    if type(pid)!=int or pid<2: return 'PROCESS'
    proc=Path('/proc')/str(pid)
    try:
        if proc.stat().st_uid!=os.getuid() or not (proc/'exe').samefile(node): return 'PROCESS'
        with (proc/'cmdline').open('rb') as f: raw=f.read(32769)
        if len(raw)>32768 or not raw.endswith(b'\0'): return 'PROCESS'
        argv=raw[:-1].split(b'\0')
        if os.fsencode(runtime) not in argv[1:]: return 'PROCESS'
        for i,arg in enumerate(argv):
            flag,sep,value=arg.partition(b'=')
            if flag not in (b'--data',b'--codex-home'): continue
            value=value if sep else argv[i+1] if i+1<len(argv) else b''
            if flag==b'--data' and value!=os.fsencode(data): return 'DATA_HOME'
            if flag==b'--codex-home' and value!=os.fsencode(home/'.codex'): return 'LOGIN_HOME'
    except OSError: return 'PROCESS'
    link=node.parent/'codexhost'
    wrapper=cli/'bin/codexhost.js'
    if not link.exists(): return 'NO_LAUNCHER'
    if link.resolve()!=wrapper or not link.is_symlink(): return 'LAUNCHER'
    if link.lstat().st_uid not in (0,os.getuid()) or not trusted_file(wrapper,True): return 'PERMISSION'
    paths=[prefix,node.parent,prefix/'lib',scope.parent,scope,cli,cli/'bin']
    if package.parent!=scope: paths.extend([package.parent.parent,package.parent])
    if not all(trusted_dir(folder) for folder in paths): return 'PERMISSION'
    wrapper_info=package_info(cli/'package.json')
    if not wrapper_info: return 'PERMISSION'
    if wrapper_info.get('name')!='@codexhost/cli' or (wrapper_info.get('bin') or {}).get('codexhost')!='bin/codexhost.js': return 'LAUNCHER'
    if wrapper_info.get('version')!=meta['version'] or (wrapper_info.get('optionalDependencies') or {}).get(meta['name'])!=meta['version']: return 'VERSION'
    return None
def restart_probe(info):
    try:
        codex_home=home/'.codex'
        if codex_home.resolve()!=codex_home or not codex_home.is_dir(): return None,'LOGIN_HOME'
        if os.environ.get('CODEX_HOME') and Path(os.environ['CODEX_HOME']).resolve()!=codex_home: return None,'LOGIN_HOME'
        if data.resolve()!=data or data!=home/'.codexhost': return None,'DATA_HOME'
        found_node=shutil.which('node')
        if not found_node: return None,'NODE'
        node=Path(found_node).resolve()
        runtime=Path(info['runtime'])
        package=runtime.parent.parent
        binary=package/'bin/codexhost'
        if not runtime.is_absolute() or runtime!=package/'app/host-runtime.mjs': return None,'LAYOUT'
        if node!=Path(info['executable']).resolve(): return None,'NODE'
        if not trusted_file(node,True) or not trusted_file(binary,True) or not trusted_file(runtime): return None,'PERMISSION'
        if not all(trusted_dir(folder) for folder in (package,package/'bin',package/'app')): return None,'PERMISSION'
        meta=package_info(package/'package.json')
        if not meta: return None,'PERMISSION'
        if not re.fullmatch(r'@codexhost/cli-(linux|darwin)-(arm64|x64)',meta.get('name','')): return None,'LAYOUT'
        if package.name!=meta['name'].split('/')[-1]: return None,'LAYOUT'
        if not info.get('version') or info['version']!=meta.get('version'): return None,'VERSION'
        found=shutil.which('codexhost')
        if found:
            # An explicit conflicting installation never falls back to another.
            launcher=Path(found).resolve()
            if launcher!=binary:
                if not trusted_file(launcher,True): return None,'PERMISSION'
                if launcher.name!='codexhost.js' or launcher.parent.name!='bin' or launcher.parent.parent.name!='cli' or launcher.parents[2].name!='@codexhost': return None,'LAUNCHER'
                if package.parent not in (launcher.parents[2],launcher.parents[1]/'node_modules/@codexhost'): return None,'LAUNCHER'
        else:
            reason=prefix_check(info,node,runtime,package,meta)
            if reason: return None,reason
        return [str(binary),'host','restart-existing','--node',str(node),'--host-runtime',str(runtime),'--data',str(data)],None
    except FileNotFoundError: return None,'INCOMPLETE'
    except PermissionError: return None,'PERMISSION'
    except Exception: return None,'UNVERIFIED'
def restart_argv(info):
    return restart_probe(info)[0]
def host_lock():
    gate=os.fdopen(os.open(data/'shared-host-ready.json',os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK),'rb')
    fcntl.flock(gate,fcntl.LOCK_EX|fcntl.LOCK_NB)
    return gate
def profile_lock():
    base.mkdir(parents=True,exist_ok=True,mode=0o700)
    if base.resolve()!=base: raise PermissionError()
    guard=os.fdopen(os.open(base/'.lock',os.O_CREAT|os.O_RDWR|os.O_NOFOLLOW|os.O_NONBLOCK,0o600),'r+b')
    s=os.fstat(guard.fileno())
    if not stat.S_ISREG(s.st_mode) or s.st_uid!=os.getuid() or s.st_nlink!=1 or s.st_mode&0o077: raise PermissionError()
    fcntl.flock(guard,fcntl.LOCK_EX|fcntl.LOCK_NB)
    return guard
def host_hash(view):
    return hashlib.sha256((view['state']+'|'+view.get('email','').lower()).encode()).hexdigest()
def restart_checked(key,wanted,prior):
    # Caller owns both device locks. Never reacquire a lock during a switch.
    dispatched=False
    try:
        current,info=owner()
        if current!=key: return 'CHANGED',None
        args=restart_argv(info)
        if not args: return 'UNSUPPORTED',None
        if digest(home)!=wanted: return 'LOGIN_CHANGED',None
        before=host_view(True)
        if before.get('generation')!=key or owner()[0]!=key or not before.get('supported'): return 'CHANGED',None
        changed=host_hash(before)!=prior
        # A combined action can skip a redundant reload. Preserve a deliberate
        # standalone restart when the user reviewed an already matching email.
        if (op=='switch' or changed) and hashlib.sha256(before['email'].lower().encode()).hexdigest()==wanted:
            return 'ALIGNED',before
        if changed: return 'CHANGED',None
        if restart_argv(info)!=args or owner()[0]!=key: return 'CHANGED',None
        env_host=dict(os.environ,HOME=str(home),CODEX_HOME=str(home/'.codex'),CODEXHOST_DATA_DIR=str(data))
        # The service manager may finish after an SSH disconnect. Never replay it.
        proc=subprocess.Popen(args,cwd=home,env=env_host,stdin=subprocess.DEVNULL,stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,start_new_session=True,close_fds=True)
        dispatched=True
        rc=proc.wait(timeout=65)
        if rc or owner()[0]==key: return 'UNCERTAIN',None
        fresh=host_view(True)
        if not fresh.get('generation') or fresh['generation']==key: return 'UNCERTAIN',None
        if digest(home)!=wanted or owner()[0]!=fresh['generation']: return 'RECHECK',None
        return 'RESTARTED',fresh
    except BlockingIOError: return ('UNCERTAIN' if dispatched else 'BUSY'),None
    except Exception: return ('UNCERTAIN' if dispatched else 'CHECK_FAILED'),None
def restart_host():
    if kind!='codex' or not all(re.fullmatch('[a-f0-9]{64}',v) for v in (slot,expected,previous)): sys.exit(2)
    try:
        with profile_lock(),host_lock():
            code,view=restart_checked(slot,expected,previous)
    except BlockingIOError: code,view='BUSY',None
    except Exception: code,view='CHECK_FAILED',None
    print(json.dumps(dict(code=code,host=view)),flush=True)
    sys.exit(0)
`
