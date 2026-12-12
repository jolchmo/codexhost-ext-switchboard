// This program runs inside a disposable profile on the selected machine.
// Only one authenticated SSH pipe may relay the short-lived browser challenge.
// No arbitrary CLI output, auth tokens or login identifiers go back to the UI.
export const deviceAuth=String.raw`
def device_login(folder):
    import select
    codex=kind=='codex'
    cmd=['codex','app-server'] if codex else ['agy','login','--no-browser']
    proc=subprocess.Popen(cmd,cwd=folder,env=env(folder),stdin=subprocess.PIPE,stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL if codex else subprocess.STDOUT,bufsize=0,close_fds=True)
    login=None
    offered=False
    completed=False
    start=time.monotonic()
    pending=b''
    def send(value):
        proc.stdin.write((json.dumps(value)+'\n').encode())
    def fail(code):
        raise ProbeError(code)
    def offer(value):
        print('SB_AUTH',slot,kind,value,flush=True)
    try:
        if codex:
            send(dict(method='initialize',id=1,params=dict(clientInfo=dict(name='switchboard',version='0.9.2'))))
        stage=1
        while True:
            remaining=(340 if offered else 40)-(time.monotonic()-start)
            if remaining<=0: fail('TIMEOUT')
            ready=select.select([proc.stdout,sys.stdin],[],[],remaining)[0]
            if sys.stdin in ready:
                # EOF, cancellation and malformed replies all stop a pending login.
                line=sys.stdin.readline(4097).strip()
                if codex or not offered or stage!=2 or not re.fullmatch('CODE [a-zA-Z0-9./_~+=-]{6,4000}',line): fail('CANCELED')
                proc.stdin.write((line[5:]+'\n').encode())
                stage=3
            if proc.stdout not in ready: continue
            chunk=os.read(proc.stdout.fileno(),65536)
            if not chunk:
                if codex or not offered or stage!=3 or proc.wait(timeout=3)!=0: fail('AUTH')
                completed=True
                return
            pending+=chunk
            if len(pending)>1048576: fail('CLI')
            if not codex:
                # Only the standard Google authorization endpoint is allowed.
                if not offered:
                    text=re.sub(r'\x1b\[[0-9;]*m','',pending.decode('utf8','replace'))
                    m=re.search(r'https://accounts\.google\.com/o/oauth2/(?:v2/)?auth\?[!-~]{1,8192}(?=\s)',text)
                    if m:
                        offer(m.group(0))
                        offered=True
                        stage=2
                continue
            lines=pending.split(b'\n')
            pending=lines.pop()
            for raw in lines:
                try: msg=json.loads(raw)
                except ValueError: continue
                if not isinstance(msg,dict): continue
                if msg.get('method')=='account/login/completed' and login:
                    payload=msg.get('params') or {}
                    if payload.get('loginId')!=login: continue
                    if payload.get('success') is not True: fail('AUTH')
                    completed=True
                    return
                if 'method' in msg or msg.get('id')!=stage or stage not in (1,2): continue
                if msg.get('error'): fail('DEVICE' if stage==2 else 'CLI')
                if stage==1:
                    send(dict(method='initialized'))
                    send(dict(method='account/login/start',id=2,params=dict(type='chatgptDeviceCode')))
                    stage=2
                else:
                    response=msg.get('result') or {}
                    login=response.get('loginId')
                    if not isinstance(login,str) or not 0<len(login)<=256: fail('CLI')
                    code=response.get('userCode')
                    if response.get('type')!='chatgptDeviceCode' or response.get('verificationUrl')!='https://auth.openai.com/codex/device': fail('DEVICE')
                    if not isinstance(code,str) or not re.fullmatch('[A-Za-z0-9-]{6,24}',code): fail('DEVICE')
                    offer(code)
                    offered=True
                    stage=3
    finally:
        if codex and login and not completed:
            try:
                send(dict(method='account/login/cancel',id=3,params=dict(loginId=login)))
            except Exception: pass
        try: proc.stdin.close()
        except Exception: pass
        try: proc.wait(timeout=1)
        except subprocess.TimeoutExpired:
            proc.terminate()
            try: proc.wait(timeout=1)
            except subprocess.TimeoutExpired:
                proc.kill()
                proc.wait()
        proc.stdout.close()

def confirm_save():
    # The Mac must still be connected and accepting the result. Disconnecting
    # during verification leaves the existing profile untouched.
    import select
    print('SB_VERIFY',slot,flush=True)
    if not select.select([sys.stdin],[],[],10)[0] or sys.stdin.readline(128).strip()!='SAVE '+slot:
        raise ProbeError('CANCELED')
`
