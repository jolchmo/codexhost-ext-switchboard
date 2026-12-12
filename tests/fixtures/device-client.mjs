import {spawnSync} from 'node:child_process'
import {program} from '../../backend/device-program.mjs'

// Simulate the private, non-TTY challenge and commit handshake. The fixture
// contains fake codes only. Never forward device challenges into test output.
const client=String.raw`
import sys,subprocess
args=sys.argv[1:]
slot=args[4]
p=subprocess.Popen([sys.executable,'-I','-S','-c',*args],stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True)
with p:
    for line in p.stdout:
        if line.startswith("SB_AUTH "+slot+" agy "):
            p.stdin.write("CODE FAKE-CODE\n")
            p.stdin.flush()
        elif line.startswith("SB_VERIFY "+slot):
            p.stdin.write("SAVE "+slot+"\n")
            p.stdin.flush()
        elif not line.startswith("SB_AUTH "): print(line,end='')
sys.exit(p.returncode)
`
export function deviceCall(args,options){
  const broker=['login','reauth'].includes(args[2])?[client]:[]
  return spawnSync('/usr/bin/python3',['-I','-S','-c',...broker,program,...args],options)
}

export const googleLogin=`echo 'https://accounts.google.com/o/oauth2/v2/auth?client_id=mock.apps.googleusercontent.com&response_type=code'
  read answer
  [ "$answer" = 'FAKE-CODE' ] || exit 45`
