import { useState, useEffect, useRef, type FormEvent, type ReactNode } from 'react'
import {
  Check,
  Copy,
  Download,
  Hash,
  Inbox,
  MessageCircle,
  MessagesSquare,
  Pin,
  Plus,
  Search,
  Settings,
  UserRoundPlus,
  Volume2,
  X,
} from 'lucide-react'
import { Avatar, Icon, Members, ServerArt } from './Navigation'
import { EmojiGrid } from './Composer'
import { AccountSettings } from './accounts'
import { FriendControls, NewGroup, GroupSettings, groupName } from './social'
import { PermissionsPanel, ChannelAccessForm, channelAccessFields, RoleBadges, roleColor } from './permissions'
import { mentionsUser } from './messaging/text'
import { findMessages } from './find'
import { Topics, ThreadForm } from './topics'
import { Preferences } from './preferences'
import { EmojiManager } from './custom'
import { glyphsFor } from './Glyphs'
import { fullDate, peer, preview, shortTime, statuses, upload, useApp, type User, type Overlay } from './model'

function SettingsTabs() {
  const [tab,set]=useState('Profile')
  return <>
    <div className="tabs">
      {['Profile','Account','Preferences'].map(t=><button key={t} type="button" aria-pressed={tab===t} onClick={()=>set(t)}>{t}</button>)}
    </div>
    {tab==='Profile'?<SettingsForm/>:tab==='Preferences'?<Preferences/>:<AccountSettings/>}
  </>
}

function SettingsForm() {
  const { me, show, run, notify, showPreviews, setPreviews } = useApp()
  const [previewLinks,setPreviewLinks]=useState(showPreviews)
  const [form, patch] = useState({ ...me })
  const [busy, setBusy] = useState(false)
  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    if ((await run('profile', form)).ok) {
      setPreviews(previewLinks)
      show(null)
    }
    setBusy(false)
  }
  return (
    <form onSubmit={submit}>
      <div className="profile-edit">
        <Avatar user={form} size={66} />
        <label className="secondary">
          Upload avatar
          <input
            type="file"
            hidden
            disabled={busy}
            accept="image/*"
            onChange={async (e) => {
              const file = e.target.files?.[0]
              if (!file) return
              setBusy(true)
              try {
                const image = await upload(file)
                if (!image.type.startsWith('image/')) throw Error('Choose a JPG, PNG, GIF, AVIF or WebP image.')
                patch({ ...form, avatar: image.url })
              } catch (error) {
                notify((error as Error).message)
              } finally {
                setBusy(false)
              }
            }}
          />
        </label>
        <label className="color-select">
          Name color
          <input
            aria-label="Name color"
            type="color"
            value={form.color}
            onChange={(e) => patch({ ...form, color: e.target.value })}
          />
        </label>
      </div>
      <div className="select-avatars">
        {Array.from({ length: 16 }, (_, i) => {
          if (i === 1) return null
          const src = '/art/' + (i + 1) + '.webp'
          return (
            <button
              type="button"
              key={src}
              aria-pressed={src === form.avatar}
              onClick={() => patch({ ...form, avatar: src })}
            >
              <img src={src} alt={'Avatar ' + (i + 1)} />
            </button>
          )
        })}
      </div>
      <label>
        Display name
        <input
          autoFocus
          required
          maxLength={32}
          value={form.name}
          onChange={(e) => patch({ ...form, name: e.target.value })}
        />
      </label>
      <label>
        Presence
        <select
          value={form.status}
          onChange={(e) => patch({ ...form, status: e.target.value as User['status'] })}
        >
          {Object.entries(statuses).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
      </label>
      <label>
        Custom status
        <input
          maxLength={128}
          placeholder="What are you up to?"
          value={form.activity}
          onChange={(e) => patch({ ...form, activity: e.target.value })}
        />
      </label>
      <label>
        About me
        <textarea
          rows={3}
          maxLength={300}
          value={form.bio}
          onChange={(e) => patch({ ...form, bio: e.target.value })}
        />
      </label>
      <label className="preview-switch">
        <input type="checkbox" checked={previewLinks} onChange={e=>setPreviewLinks(e.target.checked)}/>
        Show link previews and embedded media
      </label>
      <button className="primary" disabled={busy}>
        Save changes
      </button>
    </form>
  )
}
function Profile({ user }: { user: User }) {
  const { me, dm, show, data, server } = useApp()
  const own = user.id === me.id
  const blocked = data.relationships.some(r=>r.userId===user.id && r.status==='blocked')
  return (
    <div className="profile-card">
      <Avatar user={user} size={78} status />
      <h2 style={{ color: roleColor(server,user.id) || user.color }}>{user.name}</h2>
      {user.username&&<p>@{user.username}</p>}
      <div>
        {user.status === 'offline' && !own ? 'Offline' : statuses[user.status]}
        {user.activity ? ' · ' + user.activity : ''}
      </div>
      {user.bio && <p>{user.bio}</p>}
      <RoleBadges userId={user.id}/>
      {!own && <FriendControls user={user}/>}
      {own ? (
        <button className="primary" onClick={() => show({ kind: 'settings' })}>
          <Settings />
          Edit profile
        </button>
      ) : !blocked && (
        <button className="primary" onClick={() => dm(user)}>
          <MessageCircle />
          Message
        </button>
      )}
    </div>
  )
}
function ServerForm({ invite, edit = false }: { invite?: string; edit?: boolean }) {
  const { select, run, server, show } = useApp()
  const [join, switchMode] = useState(!!invite)
  const [name, write] = useState(edit ? server!.name : '')
  const [code, setCode] = useState(invite || '')
  const [icon, setIcon] = useState(edit ? server!.icon : '')
  const [busy, setBusy] = useState(false)
  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    const r = edit
      ? await run('editServer', { id: server!.id, name, icon })
      : join
        ? await run('join', { invite: code })
        : await run('createServer', { name, icon })
    if (r.ok) edit ? show(null) : select(r.channelId!)
    setBusy(false)
  }
  return (
    <form onSubmit={submit}>
      {!edit && (
        <div className="tabs">
          <button type="button" aria-pressed={!join} onClick={() => switchMode(false)}>
            <Plus />
            Create
          </button>
          <button type="button" aria-pressed={join} onClick={() => switchMode(true)}>
            <UserRoundPlus />
            Join
          </button>
        </div>
      )}
      {join ? (
        <label>
          Invite link or code
          <input
            autoFocus
            required
            placeholder="Paste an invite here"
            value={code}
            onChange={(e) => setCode(e.target.value)}
          />
        </label>
      ) : (
        <>
          <label>
            Server name
            <input
              autoFocus
              required
              maxLength={64}
              value={name}
              placeholder="My server"
              onChange={(e) => write(e.target.value)}
            />
          </label>
          <div className="server-choices">
            {['', 'cafe', 'game', 'studio', 'music', 'leaf'].map((x) => (
              <button
                key={x}
                type="button"
                aria-pressed={x === icon}
                title={x || 'Initials'}
                onClick={() => setIcon(x)}
              >
                <ServerArt name={name || 'M'} icon={x} />
              </button>
            ))}
          </div>
        </>
      )}
      <button className="primary" disabled={busy}>
        {edit ? 'Save changes' : join ? 'Join server' : 'Create server'}
      </button>
      {edit && (
        <button
          className="warn"
          type="button"
          onClick={() => show({ kind: 'remove', id: server!.id, name: server!.name, target: 'deleteServer' })}
        >
          Delete server
        </button>
      )}
    </form>
  )
}

function Invite({account=false}:{account?:boolean}) {
  const { server:active, data,run } = useApp()
  const options=data.servers.filter(s=>s.invite)
  const [target,select]=useState(active?.id||options[0]?.id)
  const server=options.find(s=>s.id===target)
  const url = (data.publicUrl || location.origin) + (account?'/#account='+data.accountInvite:'/#invite='+server?.invite)
  const [copied, set] = useState(false)
  const [confirm, setConfirm] = useState(false)
  useEffect(()=>{set(false);setConfirm(false)},[url])
  const ref = useRef<HTMLInputElement>(null)
  if(account?!data.accountInvite:!server?.invite)return <p>Only the owner can create this invitation.</p>
  return (
    <>
      {!account&&options.length>1&&<label>Server<select value={target} onChange={e=>select(e.target.value)}>
        {options.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}
      </select></label>}
      {account?<p>Anyone with this private link can create a Meowcord account. They start on Friends and won’t join any servers.</p>:
        <p>Invite someone to <strong>{server?.name}</strong>. Anyone with this private link can register and join.</p>}
      <input ref={ref} aria-label="Invite link" readOnly onFocus={(e) => e.target.select()} value={url} />
      {!data.publicUrl && (
        <p className="notice">
          Local only. Start internet sharing in the host window to get an HTTPS invite for friends.
        </p>
      )}
      <button
        className="primary"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(url)
            set(true)
          } catch {
            ref.current?.select()
            set(document.execCommand('copy'))
          }
        }}
      >
        {copied ? <Check /> : <Copy />}
        {copied ? 'Copied' : 'Copy invite link'}
      </button>
      {data.publicUrl.endsWith('.trycloudflare.com')&&<p className="notice">This address lasts until the host stops sharing. Accounts and messages stay on the host.</p>}
      {confirm?<><p>Replace this invite? Old links will stop working. Existing members keep access.</p>
        <div className="tabs"><button onClick={()=>setConfirm(false)}>Cancel</button>
        <button onClick={async()=>{if((await (account?run('rotateAccountInvite',{}):run('rotateInvite',{id:server?.id}))).ok)setConfirm(false)}}>Replace link</button></div></>:
        <button className="warn" onClick={()=>setConfirm(true)}>Reset invite link</button>}
    </>
  )
}

function ChannelForm({ overlay }: { overlay: Extract<Overlay, { kind: 'channel' }> }) {
  const { server, run, show, select, notify, data } = useApp()
  const { channel: c, category, voice } = overlay
  const [type, choose] = useState(c?.type || (voice ? 'voice' : 'text'))
  const [forum, setForum] = useState(!!c?.forum)
  const [name, write] = useState(c?.name || '')
  const [topic, change] = useState(c?.topic || '')
  const [group, setGroup] = useState(c?.category || category || '')
  const [busy, setBusy] = useState(false)
  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    const cleaned = type === 'text' ? name.trim().toLowerCase().replace(/\s+/g, '-').replace(/^#+/, '') : name
    const r = await run(c ? 'editChannel' : 'createChannel', {
      serverId: server!.id,
      id: c?.id,
      name: cleaned,
      type,
      forum,
      topic,
      category: group,
      ...channelAccessFields(e.currentTarget as HTMLFormElement),
    })
    if (r.ok) {
      if (!c && type === 'text') select(r.id!)
      else {
        show(null)
        notify(c ? 'Channel updated' : 'Voice channel created')
      }
    }
    setBusy(false)
  }
  return (
    <form onSubmit={submit}>
      {!c && (
        <div className="tabs">
          <button
            type="button"
            aria-pressed={type === 'text' && !forum}
            onClick={() => {
              choose('text')
              setForum(false)
              setGroup('')
            }}
          >
            <Hash />
            Text
          </button>
          <button
            type="button"
            aria-pressed={type === 'voice'}
            onClick={() => {
              choose('voice')
              setForum(false)
              setGroup('')
            }}
          >
            <Volume2 />
            Voice
          </button>
          <button type="button" aria-pressed={forum} onClick={()=>{choose('text');setForum(true);setGroup('')}}>
            <MessagesSquare/> Forum
          </button>
        </div>
      )}
      <label>
        Channel name
        <input autoFocus required maxLength={64} value={name} onChange={(e) => write(e.target.value)} />
      </label>
      <label>
          Category
          <input
            value={group}
            maxLength={64}
            placeholder={type === 'text' ? 'Text Channels' : 'Voice Channels'}
            onChange={(e) => setGroup(e.target.value)}
          />
      </label>
      {type === 'text' && (
        <label>
          Topic
          <input value={topic} maxLength={300} onChange={(e) => change(e.target.value)} />
        </label>
      )}
      <ChannelAccessForm channel={c} voice={type==='voice'}/>
      <button className="primary" disabled={busy}>
        {c ? 'Save changes' : 'Create channel'}
      </button>
      {c &&
        (c.type === 'voice' ||
          data.channels.some((x) => x.serverId === c.serverId && x.type === 'text' && !x.privateRoleIds && !x.parentId && !x.forum && x.id !== c.id)) && (
          <button
            type="button"
            className="warn"
            onClick={() => show({ kind: 'remove', id: c.id, name: c.name, target: 'deleteChannel' })}
          >
            Delete channel
          </button>
        )}
    </form>
  )
}
function Results({ kind }: { kind: 'search' | 'inbox' | 'pins' }) {
  const { data, me, users, messages, select, unread, read, run, show, canPost } = useApp()
  const [query, set] = useState('')
  const [mentions, setMentions] = useState(false)
  const searchInput = useRef<HTMLInputElement>(null)
  const needle = query.trim().toLowerCase()
  const channelName = (id: string) => {
    const c = data.channels.find((ch) => ch.id === id)!
    if (c.group) return groupName(c,users,me.id)
    if (c.type === 'dm') return '@' + (users[peer(c, me.id)]?.name || 'Private conversation')
    return data.servers.find((s) => s.id === c.serverId)?.name + ' · #' + c.name
  }
  const channels =
    kind === 'search'
      ? data.channels
          .filter((c) => c.type !== 'voice' && channelName(c.id).toLowerCase().includes(needle))
          .slice(0, needle ? 10 : 4)
      : []
  const people = kind === 'search' && needle
    ? data.users.filter(u=>[u.name, '@'+u.username].some(v=>v.toLowerCase().includes(needle))).slice(0,4) : []
  const results =
    kind === 'pins'
      ? messages.filter((m) => m.pinned)
      : kind === 'inbox'
        ? mentions ? data.messages.filter(m=>m.authorId!==me.id && mentionsUser(m.text,me))
        : Object.keys(unread).flatMap((id) =>
            data.messages.filter((m) => m.channelId === id && m.authorId !== me.id).slice(-unread[id]),
          )
        : findMessages(data,users,needle)
  return (
    <>
      {kind === 'search' && (
        <div className="search-input">
          <Search size={19} />
          <input
            autoFocus
            type="search"
            ref={searchInput}
            placeholder="Search channels, people and messages"
            value={query}
            onChange={(e) => set(e.target.value)}
          />
        </div>
      )}
      {kind==='search' && <div className="filter-keys">
        {['from:', 'in:', 'mentions:', 'has:file', 'has:poll', 'before:', 'after:', 'is:pinned'].map(token=>
          <button key={token} onClick={()=>{
            set(q => (q.trim() ? q.trim()+' ' : '') + token)
            searchInput.current?.focus()
          }}>{token}</button>)}
      </div>}
      {kind==='inbox' && <div className="tabs">
        <button aria-pressed={!mentions} onClick={()=>setMentions(false)}>Unread</button>
        <button aria-pressed={mentions} onClick={()=>setMentions(true)}>Mentions</button>
      </div>}
      {kind === 'inbox' && !mentions && results.length > 0 && (
        <button className="mark" onClick={() => read(Object.keys(unread))}>
          Mark all as read
        </button>
      )}
      <div className="results">
        {people.length>0 && <h3>People</h3>}
        {people.map(user=><button key={user.id} className="person-result" onClick={()=>show({kind:'profile',user})}>
          <Avatar user={user} size={24} status/>{user.name} <small>@{user.username}</small>
        </button>)}
        {channels.length>0 && <h3>Conversations</h3>}
        {channels.map((c) => (
          <button key={c.id} onClick={() => select(c.id)}>
            {channelName(c.id)}
          </button>
        ))}
        {kind === 'search' && results.length > 0 && <h3>{needle ? 'Messages' : 'Recent messages'}</h3>}
        {results
          .sort((a, b) => b.createdAt - a.createdAt)
          .slice(0, 100)
          .map((m) => (
            <div className="result" key={m.id}>
              <button onClick={() => select(m.channelId, m.id)}>
                <small>
                  {channelName(m.channelId)} · {fullDate(m.createdAt)} · {shortTime(m.createdAt)}
                </small>
                <span>
                  <Avatar user={users[m.authorId]} size={23} />
                  <b style={{ color: users[m.authorId].color }}>{users[m.authorId].name}</b>
                </span>
                <span>{glyphsFor(preview(m))}</span>
              </button>
              {kind === 'pins' && canPost && (
                <Icon label="Unpin message" onClick={() => run('pin', { id: m.id })}>
                  <X size={16} />
                </Icon>
              )}
            </div>
          ))}
        {!results.length && !channels.length && !people.length && (
          <div className="empty">
            {kind === 'inbox' ? (
              <>
                <Inbox />
                  {mentions ? 'No mentions yet.' : 'You’re all caught up.'}
              </>
            ) : kind === 'pins' ? (
              <>
                <Pin />
                No pinned messages yet.
              </>
            ) : (
              <>
                <Search />
                No matches found.
              </>
            )}
          </div>
        )}
      </div>
    </>
  )
}
export function Dialogs({ toast }: { toast: string }) {
  const { overlay, show, run, server, users, channel } = useApp()
  const ref = useRef<HTMLDialogElement>(null)
  const close = () => show(null)
  useEffect(() => {
    const el = ref.current!
    el.showModal()
    el.querySelector<HTMLInputElement>('input:not([type=file],[type=color],[readonly])')?.focus()
    return () => el.close()
  }, [])
  if (!overlay) return null
  let title = '',
    body: ReactNode
  switch (overlay.kind) {
    case 'threads':
      title = 'Threads'
      body = <Topics/>
      break
    case 'threadForm':
      title = channel.forum ? 'New post' : 'Create thread'
      body = <ThreadForm sourceId={overlay.sourceId}/>
      break
    case 'permissions':
      title = 'Roles & moderation'
      body = server ? <PermissionsPanel/> : null
      break
    case 'newGroup':
      title = 'New group DM'
      body = <NewGroup/>
      break
    case 'groupSettings':
      title = 'Manage group'
      body = channel.group ? <GroupSettings/> : null
      break
    case 'settings':
      title = 'User settings'
      body = <SettingsTabs />
      break
    case 'profile':
      title = 'Profile'
      body = users[overlay.user.id] ? <Profile user={users[overlay.user.id]} /> : <p>Profile unavailable.</p>
      break
    case 'channel':
      title = overlay.channel ? 'Edit channel' : 'Create a channel'
      body = <ChannelForm overlay={overlay} />
      break
    case 'server':
      title = 'Add a server'
      body = <ServerForm invite={overlay.invite} />
      break
    case 'manage':
      title = 'Server settings'
      body = <><ServerForm edit /><EmojiManager/></>
      break
    case 'remove': {
      const action = {
        deleteChannel: 'Delete channel',
        deleteServer: 'Delete server',
        leaveServer: 'Leave server',
      }[overlay.target]
      title = action + '?'
      body = (
        <>
          <p className="notice">{overlay.name}</p>
          <p>
            {overlay.target === 'leaveServer'
              ? 'You’ll need an invite to rejoin.'
              : 'Everyone will lose access to its messages and files. This can’t be undone.'}
          </p>
          <button
            className="primary destructive"
            onClick={async () => {
              const r = await run(overlay.target, { id: overlay.id })
              if (r.ok) close()
            }}
          >
            {action}
          </button>
        </>
      )
      break
    }
    case 'accountInvite':
      title = 'Invite to Meowcord'
      body = <Invite account/>
      break
    case 'invite':
      title = 'Invite people'
      body = <Invite />
      break
    case 'members':
      title = 'Members'
      body = <Members />
      break
    case 'newDm':
      title = 'New message'
      body = <Members all />
      break
    case 'pins':
    case 'inbox':
    case 'search':
      title = { pins: 'Pinned messages', inbox: 'Inbox', search: 'Search Meowcord' }[overlay.kind]
      body = <Results kind={overlay.kind} />
      break
    case 'delete':
      title = 'Delete this message?'
      body = (
        <>
          <p className="notice">{preview(overlay.message)}</p>
          <p>Deleting a message is permanent.</p>
          <button
            className="primary destructive"
            onClick={async () => {
              if ((await run('delete', { id: overlay.message.id })).ok) close()
            }}
          >
            Delete message
          </button>
        </>
      )
      break
    case 'reaction':
      title = 'Add a reaction'
      body = (
        <EmojiGrid
          pick={(emoji) => {
            run('react', { id: overlay.messageId, emoji })
            close()
          }}
        />
      )
      break
    case 'photo':
      title = overlay.file.name
      body = (
        <>
          <img className="full-photo" src={overlay.file.url} alt={title} referrerPolicy="no-referrer"/>
          {overlay.file.url.startsWith('/') && <a className="secondary" href={overlay.file.url.startsWith('/uploads/')?overlay.file.url+'?download':overlay.file.url} download={title}>
            <Download size={17} />
            Download
          </a>}
        </>
      )
      break
  }
  return (
    <dialog
      ref={ref}
      aria-label={title}
      className={'modal modal-' + overlay.kind}
      onCancel={close}
      onClick={(e) => {
        if (e.target === ref.current) close()
      }}
    >
      <div className="modal-inner">
        <div className="modal-bar">
          <h2>{title}</h2>
          <Icon label="Close" onClick={close}>
            <X size={20} />
          </Icon>
        </div>
        {body}
        {toast && (
          <div className="form-notice" role="status">
            {toast}
          </div>
        )}
      </div>
    </dialog>
  )
}
