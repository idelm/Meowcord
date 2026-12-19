import { useId, useState, type FormEvent } from 'react'
import { ArrowRight, Check, Eye, EyeOff, KeyRound, LogOut, MonitorX } from 'lucide-react'
import { useAccount, type Submit } from './index'

type Mode='login'|'register'|'recover'
const value = (fields:FormData,name:string)=>String(fields.get(name)??'')

function SecretInput({label,name,hint,token=false}:{
  label:string; name:string; hint?:string; token?:boolean
}){
  const id=useId()
  const [revealed,reveal]=useState(false)
  return <div className="account-field">
    <label htmlFor={id}>{label}</label>
    <div className="account-secret">
      <input type={revealed?'text':'password'} id={id} name={name} required
        spellCheck={false} autoCapitalize="none" autoCorrect="off"
        minLength={token?undefined:12} maxLength={token?256:128}
        aria-describedby={hint?id+'-help':undefined}
        autoComplete={token?'off':name==='password'?'current-password':'new-password'}
      />
      <button type="button" onClick={()=>reveal(!revealed)} aria-label={(revealed?'Hide ':'Show ')+label.toLowerCase()}>
        {revealed?<EyeOff size={18}/>:<Eye size={18}/>}
      </button>
    </div>
    {hint&&<small id={id+'-help'}>{hint}</small>}
  </div>
}
function NewPassword({registration=false}:{registration?:boolean}){
  return <>
    <SecretInput label={registration?'Password':'New password'} name="newPassword"
      hint="Use a unique password with at least 12 characters."/>
    <SecretInput label="Confirm password" name="confirmPassword"/>
  </>
}
function checkedPassword(fields:FormData){
  const password=value(fields,'newPassword')
  if(password!==value(fields,'confirmPassword'))throw Error('Passwords don’t match. Enter them again.')
  return password
}

export function AccessForm({setup,invite,setupKey,submit}:{
  setup:boolean; invite:string; setupKey:string; submit:Submit
}){
  const [mode,switchTo]=useState<Mode>(setup||invite?'register':'login')
  const [username,setUsername]=useState('')
  const [inviteValue,editInvite]=useState(invite)
  const accountOnly=inviteValue.includes('#account=')
  const [manualSetup,useManualKey]=useState(!setupKey)
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const login=mode==='login', register=mode==='register'
  const heading=setup?'Set up Meowcord':login?'Welcome back':register?'Create your account':'Reset password'
  const caption=setup?'Create the owner account for this server.':login?'Sign in to catch up with your friends.':register?
    'Your account belongs to this Meowcord host.':'Enter your username and the recovery key you saved.'
  const action=setup?'Create owner account':login?'Sign in':register?'Create account':'Reset password'

  function change(next:Mode){
    setError('')
    switchTo(next)
  }
  async function send(e:FormEvent<HTMLFormElement>){
    e.preventDefault()
    if(busy)return
    setError('')
    setBusy(true)
    const fields=new FormData(e.currentTarget)
    const username=value(fields,'username').trim().replace(/^@/,'')
    try{
      if(login)await submit('login',{username,password:value(fields,'password')})
      else if(register)await submit('register',{
        username,password:checkedPassword(fields),name:value(fields,'name').trim()||username,
        ...(setup?{setupKey:manualSetup?value(fields,'setupKey').trim():setupKey}:accountOnly?{accountInvite:inviteValue.trim()}:{invite:inviteValue.trim()}),
      })
      else await submit('recover',{username,recoveryKey:value(fields,'recoveryKey').trim(),newPassword:checkedPassword(fields)})
    }catch(err){
      const message=(err as Error).message
      if(setup && /setup|key/i.test(message))useManualKey(true)
      setError(message)
    }finally{setBusy(false)}
  }

  return <>
    <h1>{heading}</h1>
    <p className="account-caption">{accountOnly&&register&&!setup?'Create an account without joining any servers.':caption}</p>
    <form key={mode} onSubmit={send}>
      <fieldset disabled={busy}>
        {setup&&manualSetup&&<SecretInput label="Setup key" name="setupKey" token
          hint="Use the private key from the host. If you’re joining a friend, ask them to finish setup first."/>}
        {register&&!setup&&<label className="account-field">Invite link or code
          <input name="invite" required autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={1024}
            value={inviteValue} onChange={e=>editInvite(e.target.value)} placeholder="Paste an invite from a friend"/>
        </label>}
        <label className="account-field">Username
          <input name="username" required autoComplete="username" spellCheck={false}
            autoCapitalize="none" autoCorrect="off" minLength={3} maxLength={register?24:25}
            value={username} onChange={e=>setUsername(e.target.value)}
            pattern={register?'[a-zA-Z0-9_]{3,24}':undefined} aria-describedby={register?'username-hint':undefined}/>
          {register&&<small id="username-hint">3–24 letters, numbers or underscores</small>}
        </label>
        {register&&<label className="account-field"><span>Display name <em>Optional</em></span>
          <input autoComplete="nickname" name="name" maxLength={32} placeholder="How friends see you"/>
        </label>}
        {mode==='recover'&&<SecretInput label="Recovery key" name="recoveryKey" token/>}
        {login?<SecretInput label="Password" name="password"/>:<NewPassword registration={register}/>}
        {login&&<button type="button" className="account-link account-forgot" onClick={()=>change('recover')}>Forgot password?</button>}
        {error&&<div className="account-feedback" role="alert">{error}</div>}
        <button type="submit" className="account-primary" disabled={busy}>
          {busy?'Please wait…':action}{!busy&&<ArrowRight size={17}/>}
        </button>
      </fieldset>
    </form>
    {!setup&&<div className="account-switch">
      {login?'Have an invite? ':register?'Already have an account? ':''}
      <button className="account-link" type="button" disabled={busy} onClick={()=>change(login?'register':'login')}>
        {login?'Create account':register?'Sign in':'Back to sign in'}
      </button>
    </div>}
  </>
}

export function AccountSettings(){
  const {account,submit}=useAccount()
  const [changing,change]=useState(false)
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const [notice,notify]=useState('')
  async function perform(action:'password'|'revoke'|'logout', fields?:FormData){
    if(busy)return
    setBusy(true)
    setError('')
    notify('')
    try{
      await submit(action,fields?{password:value(fields,'password'),newPassword:checkedPassword(fields)}:{})
      if(action==='revoke')notify('Signed out on all other devices.')
    }catch(err){
      setError((err as Error).message)
    }finally{
      setBusy(false)
    }
  }
  function toggle(){
    change(!changing)
    setError('')
    notify('')
  }
  return <section className="account-settings" aria-label="Account">
    <div className="account-summary">
      <strong>@{account.username}</strong>
      <bdi>{location.host}</bdi>
    </div>
    {changing?<form onSubmit={e=>{e.preventDefault();perform('password',new FormData(e.currentTarget))}}>
      <fieldset disabled={busy}>
        <input type="hidden" autoComplete="username" name="username" value={account.username}/>
        <SecretInput label="Current password" name="password"/>
        <NewPassword/>
        <p>Changing your password signs you out everywhere else and replaces your recovery key.</p>
        <div className="account-actions">
          <button type="button" onClick={toggle}>Cancel</button>
          <button type="submit" className="account-primary" disabled={busy}>{busy?'Please wait…':'Change password'}</button>
        </div>
      </fieldset>
    </form>:<>
      <button disabled={busy} type="button" onClick={toggle}><KeyRound size={17}/>Change password</button>
      <button disabled={busy} type="button" onClick={()=>perform('revoke')}><MonitorX size={17}/>Sign out other devices</button>
      <button disabled={busy} type="button" onClick={()=>perform('logout')} className="account-signout"><LogOut size={17}/>Sign out</button>
    </>}
    {error&&<div className="account-feedback" role="alert">{error}</div>}
    {notice&&<div className="account-feedback account-success" role="status"><Check size={16}/>{notice}</div>}
  </section>
}
