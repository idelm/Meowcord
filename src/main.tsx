import { useCallback, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/nunito'
import '@fontsource-variable/inter'
import { Menu, RefreshCw, WifiOff } from 'lucide-react'
import { Context, socket, peer, type Overlay, type Snapshot, type AppState, type User } from './model'
import { useVoice } from './voice'
import { Navigation, Header, Members } from './Navigation'
import { Conversation } from './Conversation'
import { Dialogs } from './Dialogs'
import { AccountGate, checkSession, useAccount } from './accounts'
import { Friends, groupName } from './social'
import { canPost, hasPermission, useTimeoutExpiry } from './permissions'
import { CallNotice } from './voice/CallNotice'
import { Forum } from './topics'
import { usePreferences } from './preferences'
import { mentionsUser } from './messaging/text'
import './style.css'

function ConnectionNotice({initial = false}: {initial?: boolean}) {
  const {account, reset} = useAccount()
  const [visible, reveal] = useState(false)
  const [delayed, explain] = useState(false)
  const [retrying, busy] = useState(false)
  const lastRetry = useRef(0)
  const cooldown = useRef<number>(undefined)
  const retry = useCallback(() => {
    if (Date.now() - lastRetry.current < 2000) return
    lastRetry.current = Date.now()
    busy(true)
    clearTimeout(cooldown.current)
    cooldown.current = window.setTimeout(() => busy(false), 2000)
    // Replace the pending backoff or stuck handshake, keeping the chat
    // mounted so drafts, attachments and the selected conversation survive.
    socket.disconnect().connect()
  }, [])

  useEffect(() => {
    const started = Date.now()
    const showTimer = window.setTimeout(() => reveal(true), initial ? 3000 : 650)
    const tipTimer = window.setTimeout(() => explain(true), 10000)
    let disposed = false
    let probe: number
    async function check() {
      if (disposed) return
      if (!document.hidden && !socket.connected) {
        // An expired cookie can be rejected before a Socket.IO error arrives.
        // Only a valid session response can confirm a change of account.
        try {
          const session = await checkSession()
          if (disposed || socket.connected) return
          if (session.account?.id !== account.id) return reset()
          if (!socket.active) socket.connect()
        } catch {
          // An unreachable tunnel must not sign anyone out.
        }
      }
      if (!disposed) probe = window.setTimeout(check, 20000)
    }
    probe = window.setTimeout(check, 5000)
    const resume = () => {
      if (!document.hidden && !socket.connected && Date.now() - started > 2000) retry()
    }
    document.addEventListener('visibilitychange', resume)
    window.addEventListener('online', resume)
    return () => {
      disposed = true
      clearTimeout(showTimer)
      clearTimeout(tipTimer)
      clearTimeout(cooldown.current)
      clearTimeout(probe)
      document.removeEventListener('visibilitychange', resume)
      window.removeEventListener('online', resume)
    }
  }, [account.id, initial, reset, retry])

  if (!visible) return initial ? <span role="status">Opening Meowcord…</span> : null
  return (
    <div className={'connection-notice' + (initial ? '' : ' connection-banner')}>
      <WifiOff size={19} aria-hidden="true" />
      <div role="status">
        <strong>{initial ? 'Connecting to Meowcord…' : 'Reconnecting to Meowcord…'}</strong>
        {delayed && <p>{location.protocol === 'https:'
          ? 'Check your connection or ask the host for the current server address.'
          : 'Check that the Meowcord host is running on this PC.'}</p>}
      </div>
      <button type="button" disabled={retrying} onClick={retry}>
        <RefreshCw size={15} aria-hidden="true" />
        {retrying ? 'Retrying…' : 'Retry now'}
      </button>
    </div>
  )
}

function App() {
  const {account,reset}=useAccount()
  const pref='meowcord-v2:'+account.id+':'
  const {desktop,mentionsOnly} = usePreferences(account.id)
  const pending = useRef(new URLSearchParams(location.hash.slice(1)).get('invite'))
  const pendingMessage = useRef(new URLSearchParams(location.hash.slice(1)).get('message'))
  const [data, setData] = useState<Snapshot>()
  const [showPreviews,updatePreviews]=useState(localStorage[pref+'previews']!=='hide')
  function setPreviews(value:boolean){
    localStorage[pref+'previews']=value?'show':'hide'
    updatePreviews(value)
  }
  const [online, onlineSet] = useState(false)
  const [id, setId] = useState(localStorage.getItem(pref+'channel') || '')
  const [target, aim] = useState<string>()
  const [overlay, setOverlay] = useState<Overlay | null>(null)
  function show(next: Overlay | null) {
    if (next?.kind === 'friends') {
      select('@friends')
      return
    }
    setOverlay(next)
  }
  const [toast, tell] = useState('')
  const toastTimeout = useRef<number>(undefined)
  const notify = useCallback((s: string) => {
    clearTimeout(toastTimeout.current)
    tell(s)
    toastTimeout.current = window.setTimeout(() => tell(''), 3800)
  }, [])
  const [sidebar, openSidebar] = useState(false)
  const [right, openRight] = useState(localStorage[pref+'members'] !== 'hide')
  const [muted, mute] = useState<string[]>(() => JSON.parse(localStorage[pref+'muted'] || '[]'))
  const [seen, see] = useState<Record<string, number>>(() => JSON.parse(localStorage[pref+'seen'] || '{}'))
  const [baseline] = useState(() => Number((localStorage[pref+'firstOpen'] ||= Date.now().toString())))
  const voice = useVoice({ socket, userId: data?.meId, members: data?.voice, iceServers:data?.iceServers, onError: notify })

  useEffect(() => {
    if (location.search || location.hash) history.replaceState({}, '', location.pathname)
    socket.on('state', (s: Snapshot) => {
      if (s.meId!==account.id) return reset()
      setData(s)
      onlineSet(true)
      if (pendingMessage.current) {
        const target = s.messages.find(m=>m.id===pendingMessage.current)
        pendingMessage.current=null
        if (target) select(target.channelId,target.id)
        else notify('Message unavailable. Check that you have access to this conversation.')
      }
      if(pending.current){
        const invite=pending.current
        pending.current=null
        socket.timeout(10000).emitWithAck('join',{invite}).then(r=>{
          if(r.ok)select(r.channelId)
          else notify('This invite is no longer available. Ask for a fresh link.')
        }).catch(()=>show({kind:'server',invite}))
      }
    })
    socket.on('voiceUpdates', (voice: Snapshot['voice']) => setData((old) => (old ? { ...old, voice } : old)))
    socket.on('disconnect', reason => {
      onlineSet(false)
      if(reason==='io server disconnect')reset()
    })
    socket.on('connect_error', error => {
      if(error.message==='Sign in required.')reset()
      else onlineSet(false)
    })
    socket.connect()
    return () => {
      socket.off()
      socket.disconnect()
    }
  }, [notify,reset,account.id])

  useEffect(()=>{
    if (!data) return
    const route=()=>{
      const messageId=new URLSearchParams(location.hash.slice(1)).get('message')
      if(!messageId)return
      history.replaceState({},'',location.pathname)
      const item=data.messages.find(m=>m.id===messageId)
      if (item) select(item.channelId,item.id)
      else notify('Message unavailable. Check that you have access to this conversation.')
    }
    window.addEventListener('hashchange',route)
    return ()=>window.removeEventListener('hashchange',route)
  },[data,notify])

  useEffect(() => {
    function key(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        show({ kind: 'search' })
      }
      if (e.key === 'Escape' && !overlay) openSidebar(false)
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [overlay])

  const run: AppState['run'] = async (event, payload) => {
    let result
    try {
      if (!socket.connected) throw Error()
      result = await socket.timeout(10000).emitWithAck(event, payload)
    } catch {
      result = { ok: false, error: 'Connection interrupted. Please try again.' }
    }
    if (!result.ok) notify(result.error || 'That didn’t work. Please try again.')
    return result
  }
  const read = useCallback((ids: string[]) => {
    see((old) => {
      const next = { ...old }
      for (const ch of ids) next[ch] = Date.now()
      localStorage[pref+'seen'] = JSON.stringify(next)
      return next
    })
  }, [])
  const lastServer = useRef<string | null>(null)
  const room = id === '@friends' ? undefined :
    data?.channels.find((c) => c.id === id && c.type !== 'voice') ||
    data?.channels.find((c) => c.serverId === lastServer.current && c.type === 'text') ||
    data?.channels.find((c) => c.serverId === data.servers[0]?.id && c.type === 'text') ||
    data?.channels.find((c)=>c.type==='dm')
  const activeId = room?.id
  const server = data?.servers.find(s => s.id === room?.serverId)
  useTimeoutExpiry(server, account.id)
  useEffect(() => {
    if (room?.serverId) lastServer.current = room.serverId
    if (activeId && activeId !== id) {
      localStorage[pref+'channel'] = activeId
      setId(activeId)
      setOverlay((m) => (m?.kind === 'server' ? m : null))
    } else if (data && !activeId && id && id !== '@friends') {
      select('@friends')
    }
  }, [activeId, id, room?.serverId, !!data])
  const messages = data?.messages.filter((m) => m.channelId === activeId) || []
  const currentMessage = messages.at(-1)?.id
  useEffect(() => {
    if (!activeId) return
    const mark = () => {
      if (!document.hidden) read([activeId])
    }
    mark()
    document.addEventListener('visibilitychange', mark)
    return () => document.removeEventListener('visibilitychange', mark)
  }, [activeId, currentMessage, read])

  const lastMessage = useRef<string | null | undefined>(undefined)
  useEffect(() => {
    if(!data)return
    const latest = data?.messages.at(-1)
    const prev=lastMessage.current
    lastMessage.current=latest?.id ?? null
    if (!latest || prev===undefined || latest.id===prev) return
    const myself = data.users.find(u=>u.id===data.meId)
    const room = data.channels.find(c=>c.id===latest.channelId)
    if (!myself || !room || myself.status==='dnd' ||
        data.relationships.some(r=>r.userId===latest.authorId && r.status==='blocked')) return
    const direct = room.type==='dm'
    const mention = mentionsUser(latest.text,myself)
    if (
      latest.authorId !== data.meId &&
      (latest.channelId !== activeId || document.hidden) &&
      !muted.includes(latest.channelId) &&
      (!mentionsOnly || direct || mention) &&
      Date.now() - latest.createdAt < 5000
    ) {
      const title=(data.users.find((u) => u.id === latest.authorId)?.name || 'Someone') +
        (mention ? ' mentioned you' : ' sent a message')
      if(!overlay && !document.hidden) notify(title + ' · Check your inbox')
      if(desktop && document.hidden){
        try {
          const alert=new Notification(title,{ icon:'/meowcord.svg',tag:pref+room.id,
            body:direct ? 'Open Meowcord to read it.' : 'In #'+room.name })
          alert.onclick=()=>{window.focus();select(room.id,latest.id);alert.close()}
          window.setTimeout(()=>alert.close(),12000)
        } catch { /* Some mobile browsers only support notifications from a service worker. */ }
      }
    }
  }, [data?.messages])

  if (!data)
    return (
      <main className="loading">
        <img src="/meowcord.svg" width="82" alt="" />
        <ConnectionNotice initial />
      </main>
    )
  const users = Object.fromEntries(data.users.map((u) => [u.id, u])) as Record<string, User>
  const channel: AppState['channel'] = !room
    ? {id:'',name:'Friends',type:'dm',category:'',topic:'',serverId:null,memberIds:[]}
    : room.group ? {...room, name:groupName(room,users,data.meId)} : room
  const me = users[data.meId],
    dmUser = users[peer(channel, me.id)]
  const members = (server?.memberIds || channel.memberIds || []).map((id) => users[id]).filter(Boolean)
  const unread: Record<string, number> = {}
  for (const m of data.messages) {
    const key = m.channelId
    const since = seen[key] ?? baseline
    if (key !== activeId && m.authorId !== me.id && m.createdAt > since && !muted.includes(key))
      unread[key] = (unread[key] || 0) + 1
  }

  function select(next: string, anchor?: string) {
    setId(next)
    localStorage[pref+'channel'] = next
    aim(anchor)
    openSidebar(false)
    show(null)
  }
  async function dm(user: User) {
    const r = await run('dm', { userId: user.id })
    if (r.ok) select(r.id!)
  }
  function toggleMute() {
    const next = muted.includes(channel!.id) ? muted.filter((m) => m !== channel!.id) : [...muted, channel!.id]
    mute(next)
    localStorage[pref+'muted'] = JSON.stringify(next)
    notify(
      next.includes(channel!.id)
        ? 'Notifications muted for this conversation'
        : 'Notifications turned on for this conversation',
    )
  }
  const ctx = {
    data,
    me,
    users,
    server,
    channel,
    dmUser,
    canPost: !!room && !room.archived && canPost(server,room.parentId?data.channels.find(c=>c.id===room.parentId):channel,me.id) &&
      !(dmUser && data.relationships.some(r => r.userId === dmUser.id && r.status === 'blocked')),
    canManageMessages: hasPermission(server,me.id,'manageMessages'),
    messages,
    members,
    voice,
    overlay,
    show,
    notify,
    select,
    dm,
    run,
    unread,
    read,
    muted,
    toggleMute,
    target,
    clearTarget: () => aim(undefined),
    showPreviews,setPreviews,
  }
  const count = Object.values(unread).reduce((a, b) => a + b, 0)
  document.title = activeId
    ? (count ? '(' + count + ') ' : '') + (dmUser?.name || (channel.group ? '' : '#') + channel.name) + ' · Meowcord'
    : 'Friends · Meowcord'
  return (
    <Context.Provider value={ctx}>
      <div className={'shell' + (sidebar ? ' drawer-open' : '') + (right && (server || channel.group) ? ' has-members' : '')}>
        <Navigation close={() => openSidebar(false)} />
        <button className="nav-backdrop" aria-label="Close navigation" onClick={() => openSidebar(false)} />
        {!activeId ? <>
          <button className="icon mobile-nav friends-nav" aria-label="Show channels" onClick={()=>openSidebar(true)}><Menu/></button>
          <Friends/>
        </> : <>
        <Header
          openNav={() => openSidebar(true)}
          right={right}
          toggleRight={() => {
            if (matchMedia('(max-width: 1099px)').matches) show({ kind: 'members' })
            else {
              localStorage[pref+'members'] = right ? 'hide' : 'show'
              openRight(!right)
            }
          }}
        />
        {channel.forum ? <Forum key={channel.id}/> : <Conversation key={channel.id} />}
        {right && (server || channel.group) && (
          <aside className="members-pane">
            <Members />
          </aside>
        )}
        </>}
      </div>
      <CallNotice/>
      {overlay && !(overlay.kind === 'manage' && !server) && <Dialogs toast={toast} key={overlay.kind} />}
      {!online && <ConnectionNotice />}
      {toast && !overlay && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
    </Context.Provider>
  )
}
createRoot(document.getElementById('root')!).render(<AccountGate>{account=><App key={account.id}/>}</AccountGate>)
