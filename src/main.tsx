import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/nunito'
import '@fontsource-variable/inter'
import { Context, socket, peer, type Overlay, type Snapshot, type AppState, type User } from './model'
import { useVoice } from './voice'
import { Navigation, Header, Members } from './Navigation'
import { Conversation } from './Conversation'
import { Dialogs } from './Dialogs'
import { AccountGate, useAccount } from './accounts'
import './style.css'

function filterSamples(s: Snapshot): Snapshot {
  const users = s.users.filter((u) => !u.sample)
  const ids = new Set(users.map((u) => u.id))
  const channels = s.channels.filter((c) => c.type !== 'dm' || c.memberIds?.every((id) => ids.has(id)))
  const allowed = new Set(channels.map((c) => c.id))
  const messages = s.messages.filter((m) => !m.id.startsWith('post-') && allowed.has(m.channelId))
  return { ...s, users, channels, messages }
}
function App() {
  const {account,reset}=useAccount()
  const pref='meowcord-v2:'+account.id+':'
  const pending = useRef(new URLSearchParams(location.search).get('invite'))
  const [snapshot, setData] = useState<Snapshot>()
  const [showPreviews,updatePreviews]=useState(localStorage[pref+'previews']!=='hide')
  function setPreviews(value:boolean){
    localStorage[pref+'previews']=value?'show':'hide'
    updatePreviews(value)
  }
  const [samples, toggleSamples] = useState(localStorage[pref+'samples'] === 'show' || (account.id==='me' && localStorage[pref+'samples']!=='hide'))
  const data = useMemo(() => snapshot && (!samples ? filterSamples(snapshot) : snapshot), [samples, snapshot])
  function setSamples(visible: boolean) {
    localStorage[pref+'samples'] = visible ? 'show' : 'hide'
    toggleSamples(visible)
  }
  const [online, onlineSet] = useState(false)
  const [id, setId] = useState(localStorage.getItem(pref+'channel') || 'general')
  const [target, aim] = useState<string>()
  const [overlay, show] = useState<Overlay | null>(null)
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
    if (location.search) history.replaceState({}, '', location.pathname)
    socket.on('state', (s: Snapshot) => {
      if (s.meId!==account.id) return reset()
      setData(s)
      onlineSet(true)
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
      else notify('Can’t reach Meowcord. Retrying…')
    })
    socket.connect()
    return () => {
      socket.off()
      socket.disconnect()
    }
  }, [notify,reset,account.id])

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
  const channel =
    data?.channels.find((c) => c.id === id && c.type !== 'voice') ||
    data?.channels.find((c) => c.serverId === lastServer.current && c.type === 'text') ||
    data?.channels.find((c) => c.serverId === data.servers[0]?.id && c.type === 'text') ||
    data?.channels.find((c)=>c.type==='dm') ||
    {id:'',name:'',type:'text' as const,category:'',topic:'',serverId:null,memberIds:[]}
  const activeId = channel?.id
  useEffect(() => {
    if (channel?.serverId) lastServer.current = channel.serverId
    if (activeId && activeId !== id) {
      localStorage[pref+'channel'] = activeId
      setId(activeId)
      show((m) => (m?.kind === 'server' ? m : null))
    }
  }, [activeId, id, channel?.serverId])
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

  const lastMessage = useRef<string | undefined>(undefined)
  useEffect(() => {
    const latest = data?.messages.at(-1)
    if (!latest || !data) return
    if (
      lastMessage.current !== latest.id &&
      lastMessage.current &&
      latest.authorId !== data.meId &&
      latest.channelId !== activeId &&
      !muted.includes(latest.channelId) &&
      !overlay &&
      Date.now() - latest.createdAt < 5000
    ) {
      notify(
        (data.users.find((u) => u.id === latest.authorId)?.name || 'Someone') +
          ' sent a message · Check your inbox',
      )
    }
    lastMessage.current = latest.id
  }, [data?.messages])

  if (!data || !channel)
    return (
      <main className="loading">
        <img src="/meowcord.svg" width="82" />
        {toast || 'Opening Meowcord…'}
      </main>
    )
  const server = data.servers.find((s) => s.id === channel.serverId)
  const users = Object.fromEntries(data.users.map((u) => [u.id, u])) as Record<string, User>
  const me = users[data.meId],
    dmUser = users[peer(channel, me.id)]
  const members = (server?.memberIds || channel.memberIds || []).map((id) => users[id]).filter(Boolean)
  const unread: Record<string, number> = {}
  for (const m of data.messages) {
    const key = m.channelId
    const since = seen[key] ?? (['cat-pics', 'gaming'].includes(key) ? 0 : baseline)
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
    samples,
    setSamples,
    showPreviews,setPreviews,
  }
  const count = Object.values(unread).reduce((a, b) => a + b, 0)
  document.title = (count ? '(' + count + ') ' : '') + (dmUser?.name || '#' + channel.name) + ' · Meowcord'
  return (
    <Context.Provider value={ctx}>
      {!activeId?<main className="loading">
        <img src="/meowcord.svg" width="80" alt=""/>
        <h2>Welcome, @{account.username}</h2>
        <button className="secondary" onClick={()=>show({kind:'server'})}>Create or join a server</button>
        <button className="secondary" onClick={()=>show({kind:'settings'})}>User settings</button>
      </main>:<div className={'shell' + (sidebar ? ' drawer-open' : '') + (right && server ? ' has-members' : '')}>
        <Navigation close={() => openSidebar(false)} />
        <button className="nav-backdrop" aria-label="Close navigation" onClick={() => openSidebar(false)} />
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
        <Conversation key={channel.id} />
        {right && server && (
          <aside className="members-pane">
            <Members />
          </aside>
        )}
      </div>}
      {overlay && <Dialogs toast={toast} key={overlay.kind} />}
      {!online && <div className="offline">Reconnecting to Meowcord…</div>}
      {toast && !overlay && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
    </Context.Provider>
  )
}
createRoot(document.getElementById('root')!).render(<AccountGate>{account=><App key={account.id}/>}</AccountGate>)
