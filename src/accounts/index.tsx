import {
  createContext, useCallback, useContext, useEffect, useRef, useState,
  type ReactNode,
} from 'react'
import { ArrowRight, Check, Copy, Download, LockKeyhole, RefreshCw } from 'lucide-react'
import { AccessForm } from './forms'
import './accounts.css'

export { AccountSettings } from './forms'

export type Account = { id: string; username: string; name: string }
type Operation = 'login' | 'register' | 'password' | 'recover' | 'logout' | 'revoke'
type ResponseBody = {
  ok: boolean
  error?: string
  account: Account | null
  setupRequired: boolean
  recoveryKey?: string
}
type Submit = (action: Operation, body: Record<string,string>) => Promise<void>
type View =
  | { type: 'loading' }
  | { type: 'error'; message: string }
  | { type: 'access'; setup: boolean }
  | { type: 'save'; account: Account; recoveryKey: string }
  | { type: 'authenticated'; account: Account }

const Auth = createContext<{account: Account; reset: () => void; submit: Submit} | null>(null)
export function useAccount() {
  const context = useContext(Auth)
  if (!context) throw Error('Expected a signed-in Meowcord account.')
  return context
}

async function request(action: Operation | 'session', body?: Record<string,string>) {
  let response: Response
  let result: ResponseBody
  try {
    response = await fetch('/api/auth/' + action, {
      method: body ? 'POST' : 'GET',
      credentials: 'same-origin',
      cache: 'no-store',
      signal: AbortSignal.timeout(30000),
      headers: body ? {'Content-Type':'application/json'} : {},
      body: body ? JSON.stringify(body) : undefined
    })
    result = await response.json()
  } catch {
    throw Error('Can’t reach this Meowcord server. Check the address or ask the host if it’s online.')
  }
  if (!response.ok || !result.ok) throw Error(result.error || 'Please try again.')
  return result
}

function SaveKey({account, recoveryKey, done}: {
  account: Account; recoveryKey: string; done: () => void
}) {
  const [status, setStatus] = useState('')
  const code = useRef<HTMLElement>(null)
  async function copy(){
    try {
      await navigator.clipboard.writeText(recoveryKey)
      setStatus('Recovery key copied')
    } catch {
      const range = document.createRange()
      range.selectNodeContents(code.current!)
      const selection = window.getSelection()
      selection?.removeAllRanges()
      selection?.addRange(range)
      setStatus('Select and copy the key above.')
    }
  }
  function download(){
    const content = [
      'Meowcord recovery key', '', 'Username  @'+account.username, 'Server  '+location.origin,
      '', recoveryKey, '', 'Keep this file private. Use the key to reset your password on this server.',
      'Changing or resetting your password replaces this key.'
    ].join('\r\n')
    const url = URL.createObjectURL(new Blob([content],{type:'text/plain'}))
    const link = document.createElement('a')
    link.href = url
    link.download = 'Meowcord-'+account.username+'-recovery.txt'
    link.click()
    window.setTimeout(()=>URL.revokeObjectURL(url), 30000)
  }
  return <>
    <h1>Save your recovery key</h1>
    <p className="account-caption">You’ll need this key to reset the password for <strong>@{account.username}</strong>. It’s shown only once. Save it somewhere private.</p>
    <code className="account-key" ref={code}>{recoveryKey}</code>
    <div className="account-key-actions">
      <button type="button" onClick={copy}>{status==='Recovery key copied'?<Check size={16}/>:<Copy size={16}/>}Copy key</button>
      <button type="button" onClick={download}><Download size={16}/>Download</button>
    </div>
    <div className="account-key-status" role="status">{status}</div>
    <button type="button" className="account-primary" onClick={done}>I’ve saved my key<ArrowRight size={17}/></button>
  </>
}

export function AccountGate({children}: {children: (account:Account) => ReactNode}){
  const [view, setView] = useState<View>({type:'loading'})
  const [entry,setEntry] = useState({invite:'',setupKey:''})
  const [insecure] = useState(()=>!window.isSecureContext)
  const version = useRef(0)
  const changing = useRef(false)
  const events = useRef<BroadcastChannel | null>(null)

  const reset = useCallback(()=>{
    // Password changes and sign-out invalidate the old socket before the
    // HTTP response arrives. Let the mutation finish before changing views.
    if (changing.current || insecure) return
    const current = ++version.current
    setView({type:'loading'})
    request('session').then(result=>{
      if(current!==version.current)return
      setView(result.account?{type:'authenticated',account:result.account}:{type:'access',setup:result.setupRequired})
    }).catch((err:Error)=>{
      if(current===version.current)setView({type:'error',message:err.message})
    })
  },[insecure])

  useEffect(()=>{
    // The launcher supplies the private first-run key in the fragment. Keep
    // it in memory only, outside the request URL and browser history.
    const hash = new URLSearchParams(location.hash.slice(1))
    const query = new URLSearchParams(location.search)
    const invite = query.get('invite') || hash.get('invite') || ''
    const setupKey = hash.get('setup') || ''
    if(invite || setupKey)setEntry({invite,setupKey})
    if(hash.has('setup') || hash.has('invite')){
      history.replaceState({},'',location.pathname+(invite?'?invite='+encodeURIComponent(invite):''))
    }
    if('BroadcastChannel' in window){
      events.current = new BroadcastChannel('meowcord-sessions')
      events.current.onmessage = reset
    }
    reset()
    return ()=>{
      version.current++
      events.current?.close()
    }
  },[reset])

  useEffect(()=>{
    if(view.type==='authenticated') return
    document.title='Meowcord'
    if(view.type==='loading'||view.type==='error')return
    if(view.type!=='access')setEntry({invite:'',setupKey:''})
  },[view.type])

  const submit:Submit = async(action,body)=>{
    if(changing.current)throw Error('Please wait for the previous request.')
    changing.current=true
    try {
      const result=await request(action,body)
      if(action==='revoke')return
      version.current++
      setEntry({invite:'',setupKey:''})
      if(!result.account)setView({type:'access',setup:result.setupRequired})
      else if(result.recoveryKey)setView({type:'save',account:result.account,recoveryKey:result.recoveryKey})
      else setView({type:'authenticated',account:result.account})
      events.current?.postMessage('refresh')
    } finally {
      changing.current=false
    }
  }
  if(view.type==='authenticated'){
    return <Auth.Provider key={view.account.id} value={{account:view.account,reset,submit}}>
      {children(view.account)}
    </Auth.Provider>
  }
  return <main className="account-screen">
    <div className="account-shell">
      <div className="account-brand"><img src="/meowcord.svg" alt=""/>Meowcord</div>
      <section className="account-card">
        {insecure ? <>
          <h1>Secure connection required</h1>
          <p className="account-caption">Ask the host for an HTTPS invite link before entering a password.</p>
        </>:view.type==='loading'?
          <div role="status" className="account-loading">Opening Meowcord…</div>
        :view.type==='error'?<>
          <h1>Connection interrupted</h1>
          <p className="account-caption" role="alert">{view.message}</p>
          <button className="account-primary" onClick={reset}><RefreshCw size={16}/>Try again</button>
        </>:view.type==='save'?
          <SaveKey {...view} done={()=>setView({type:'authenticated',account:view.account})}/>
        : <AccessForm {...entry} setup={view.setup} submit={submit}/>}
      </section>
      <div className="account-server" aria-label="Server address">
        {!insecure && <LockKeyhole size={13}/>}
        <bdi>{location.host}</bdi>
      </div>
    </div>
  </main>
}

export type { Submit }
