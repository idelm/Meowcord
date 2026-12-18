import { useState, useEffect, useRef, type ButtonHTMLAttributes } from 'react'
import {
  Hash,
  Volume2,
  LogOut,
  MicOff,
  Mic,
  Settings,
  Bell,
  BellOff,
  Pin,
  Users,
  Search,
  Plus,
  Inbox,
  ChevronDown,
  ChevronRight,
  Headphones,
  HeadphoneOff,
  BookOpen,
  Megaphone,
  Crown,
  Gamepad2,
  Music2,
  MessageCircle,
  UserRoundPlus,
  Menu,
  Phone,
  PhoneOff,
  X,
  CheckCheck,
  Flower2,
} from 'lucide-react'
import { peer, statuses, useApp, type Channel, type User } from './model'
import { VoicePanel } from './voice'
import { glyphsFor } from './Glyphs'

export function Icon({
  label,
  className = '',
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button type="button" title={label} aria-label={label} className={'icon ' + className} {...props}>
      {children}
    </button>
  )
}
export function Avatar({ user, size = 38, status = false }: { user: User; size?: number; status?: boolean }) {
  return (
    <span className="avatar" style={{ width: size, height: size }}>
      <img src={user.avatar} alt="" draggable={false} />
      {status && (
        <span
          className={'presence ' + user.status}
          title={user.status === 'offline' ? 'Offline' : statuses[user.status]}
        />
      )}
    </span>
  )
}

export function ServerArt({ icon, name = '' }: { icon: string; name?: string }) {
  return (
    <span className={'server-art ' + icon}>
      {icon === 'cafe' ? (
        <svg viewBox="0 0 48 48" width="100%" height="100%" fill="none">
          <path
            d="M9 22Q7 6 11 7l10 6h7l9-6q4-1 2 15v7Q39 40 24 40T9 29Z"
            fill="#fff8eb"
            stroke="#603541"
            strokeWidth="2.1"
            strokeLinejoin="round"
          />
          <path d="m11 17 1-7 6 4m12 0 6-4 1 7" fill="#ffb9bb" />
          <path
            d="M17 23v2m14-2v2m-11 3q1 4 4 1 3 3 4-1"
            stroke="#4a2e33"
            strokeWidth="2.4"
            strokeLinecap="round"
          />
          <path d="M13 28h3m16 0h3" stroke="#ff9ca8" strokeWidth="2.6" strokeLinecap="round" />
          <path d="M8 35q6-5 10 2M31 37q4-7 9-1" stroke="#603541" strokeWidth="2" strokeLinecap="round" />
        </svg>
      ) : icon === 'game' ? (
        <Gamepad2 size={32} strokeWidth={2.4} />
      ) : icon === 'studio' ? (
        <svg viewBox="0 0 48 48" width="100%" height="100%">
          <circle cx="30" cy="17" r="8.5" fill="#fff2bb" />
          <path d="M0 33 15 16l9 10 6-5 18 16v11H0" fill="#f8faff" />
          <path d="m0 33 11-12 1 5 5-3 2 6 4-3 9 10 8-3 8 4v11H0" fill="#7781d9" />
          <path d="M0 37Q12 41 27 33T48 31v17H0" fill="#4759a1" />
        </svg>
      ) : icon === 'music' ? (
        <Music2 size={29} strokeWidth={2.6} />
      ) : icon === 'leaf' ? (
        <Flower2 size={30} strokeWidth={2.2} />
      ) : (
        name
          .trim()
          .split(/\s+/)
          .slice(0, 2)
          .map((x) => x[0])
          .join('')
          .toUpperCase()
      )}
    </span>
  )
}

function Rail() {
  const { data, server, unread, select, show } = useApp()
  const ids = (id: string | null) => data.channels.filter((c) => c.serverId === id && c.type !== 'voice')
  function go(id: string | null) {
    const channels = ids(id)
    const c = channels.find((c) => c.id === localStorage[data.meId+'-last-' + id]) || channels[0]
    if (c) select(c.id)
    else show({ kind: 'newDm' })
  }
  return (
    <div className="rail">
      <button
        className={'rail-item home' + (!server ? ' current' : '')}
        aria-label="Direct messages"
        title="Direct messages"
        onClick={() => go(null)}
      >
        <span className="server-art">
          <MessageCircle size={25} strokeWidth={2.1} />
        </span>
        {ids(null).some((c) => unread[c.id]) && <i />}
      </button>
      <div className="rail-sep" />
      {data.servers.map((s) => (
        <button
          key={s.id}
          title={s.name}
          aria-label={s.name}
          className={'rail-item' + (s.id === server?.id ? ' current' : '')}
          onClick={() => go(s.id)}
        >
          <ServerArt icon={s.icon} name={s.name} />
          {s.id !== server?.id && ids(s.id).some((c) => unread[c.id]) && <i />}
        </button>
      ))}
      <button
        className="rail-item more"
        title="Add a server"
        aria-label="Add a server"
        onClick={() => show({ kind: 'server' })}
      >
        <span className="server-art">
          <Plus size={26} />
        </span>
      </button>
    </div>
  )
}
function ChannelRow({ c }: { c: Channel }) {
  const { channel, select, voice, users, data, unread, show, server, me } = useApp()
  const active = c.id === channel.id
  const audio = c.type === 'voice'
  const Glyph = audio ? Volume2 : c.name === 'announcements' ? Megaphone : c.name === 'rules' ? BookOpen : Hash
  const joined = voice.channelId === c.id
  return (
    <>
      <div
        className={
          'channel' + (active ? ' selected' : '') + (unread[c.id] ? ' unread' : '') + (joined ? ' joined' : '')
        }
      >
        <button
          className="channel-name"
          onClick={() => (audio ? (joined ? voice.leave() : voice.join(c.id)) : select(c.id))}
          title={audio ? (joined ? 'Disconnect from ' : 'Join ') + c.name : c.topic}
          aria-current={active ? 'page' : undefined}
        >
          <Glyph size={20} strokeWidth={2.05} />
          <span>{voice.connecting === c.id ? 'Connecting…' : c.name}</span>
        </button>
        {server?.ownerId === me.id && (
          <Icon
            className="channel-settings"
            label={'Edit ' + c.name}
            onClick={() => show({ kind: 'channel', channel: c })}
          >
            <Settings size={15} />
          </Icon>
        )}
        {active && server?.invite && (
          <Icon className="channel-invite" label="Invite people" onClick={() => show({ kind: 'invite' })}>
            <UserRoundPlus size={17} />
          </Icon>
        )}
        {!active && !!unread[c.id] && <span className="unread-dot" />}
      </div>
      {audio &&
        data.voice
          .filter((v) => v.channelId === c.id)
          .map((v) => (
            <button
              key={v.userId}
              className={'voice-user' + (v.speaking ? ' speaking' : '')}
              onClick={() => show({ kind: 'profile', user: users[v.userId] })}
            >
              <Avatar user={users[v.userId]} size={23} />
              <span>{users[v.userId].name}</span>
              {v.sharing && <b>Live</b>}
              {v.muted && <MicOff size={15} />}
              {v.deafened && <HeadphoneOff size={15} />}
            </button>
          ))}
    </>
  )
}
function Channels() {
  const { data, me, server, show, read, channel, users, select, unread } = useApp()
  const [collapsed, collapse] = useState<string[]>([])
  const [menu, toggle] = useState(false)
  const menuArea = useRef<HTMLDivElement>(null)
  const list = data.channels.filter((c) => c.serverId === (server?.id || null))
  useEffect(() => {
    const close = (e: Event) => {
      if (!menuArea.current?.contains(e.target as Node)) toggle(false)
    }
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') toggle(false)
    }
    document.addEventListener('mousedown', close)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('mousedown', close)
      document.removeEventListener('keydown', escape)
    }
  }, [])
  if (!server)
    return (
      <div className="channel-scroll">
        <div className="dm-heading">
          Messages
          <Icon label="New message" onClick={() => show({ kind: 'members' })}>
            <Plus size={20} />
          </Icon>
        </div>
        {list.map((c) => {
          const user = users[peer(c, me.id)]
          return (
            <button
              className={'dm-entry' + (channel.id === c.id ? ' selected' : '')}
              key={c.id}
              onClick={() => select(c.id)}
            >
              <Avatar size={34} user={user} status />
              <span>{user.name}</span>
              {unread[c.id] > 0 && <b>{unread[c.id]}</b>}
            </button>
          )
        })}
      </div>
    )
  const groups = Array.from(new Set(list.map((c) => c.category)))
  return (
    <>
      <div ref={menuArea} className="banner-wrap">
        <button className={'banner ' + server.icon} onClick={() => toggle(!menu)} aria-expanded={menu}>
          {server.banner && <img src={server.banner} alt="" />}
          <span>{server.name}</span>
          <ChevronDown size={20} />
        </button>
        {menu && (
          <div className="floating server-menu" onClick={() => toggle(false)}>
            {server.invite&&<button onClick={() => show({ kind: 'invite' })}>
              <UserRoundPlus />
              Invite people
            </button>}
            {server.ownerId === me.id && (
              <button onClick={() => show({ kind: 'channel' })}>
                <Plus />
                Create channel
              </button>
            )}
            {server.ownerId === me.id && (
              <button onClick={() => show({ kind: 'manage' })}>
                <Settings />
                Server settings
              </button>
            )}
            <button
              onClick={() => {
                read(list.map((c) => c.id))
              }}
            >
              <CheckCheck />
              Mark as read
            </button>
            {server.ownerId !== me.id && (
              <button
                className="warn"
                onClick={() =>
                  show({ kind: 'remove', id: server.id, name: server.name, target: 'leaveServer' })
                }
              >
                <LogOut />
                Leave server
              </button>
            )}
          </div>
        )}
      </div>
      <div className="channel-scroll">
        {groups.map((g) => {
          const group = list.filter((c) => c.category === g),
            hidden = collapsed.includes(g)
          return (
            <section className="group" key={g}>
              <div className="group-title">
                <button
                  aria-expanded={!hidden}
                  onClick={() => collapse(hidden ? collapsed.filter((x) => x !== g) : [...collapsed, g])}
                >
                  {hidden ? <ChevronRight /> : <ChevronDown />}
                  <span>{g}</span>
                </button>
                {me.id === server.ownerId && (
                  <Icon
                    label={'Add channel to ' + g}
                    onClick={() => {
                      collapse(collapsed.filter((x) => x !== g))
                      show({ kind: 'channel', category: g, voice: group[0].type === 'voice' })
                    }}
                  >
                    <Plus size={17} />
                  </Icon>
                )}
              </div>
              {group.map((c) => (!hidden || c.id === channel.id ? <ChannelRow key={c.id} c={c} /> : null))}
            </section>
          )
        })}
      </div>
    </>
  )
}

export function Navigation({ close }: { close: () => void }) {
  const { me, users, server, voice, channel, data, show } = useApp()
  const room = data.channels.find((c) => c.id === (voice.channelId ?? voice.connecting))
  useEffect(() => {
    localStorage[data.meId+'-last-' + channel.serverId] = channel.id
  }, [channel.id])
  return (
    <nav className="navigation" aria-label="Servers and channels">
      <div className="brand">
        <img src="/meowcord.svg" alt="" />
        Meowcord
        <Icon className="close-drawer" label="Close menu" onClick={close}>
          <X size={19} />
        </Icon>
      </div>
      <Rail />
      <div className="channels">
        <Channels key={server?.id || 'dms'} />
        <VoicePanel
          voice={voice}
          channelName={room?.name || 'Call with ' + users[room ? peer(room, me.id) : '']?.name}
          getName={(id) => users[id]?.name}
        />
        <div className="account">
          <button className="identity" onClick={() => show({ kind: 'profile', user: me })}>
            <Avatar user={me} status size={37} />
            <span>
              <strong>{me.name}</strong>
              <small>{statuses[me.status]}</small>
            </span>
          </button>
          <Icon
            label={voice.muted ? 'Unmute' : 'Mute'}
            className={voice.muted ? 'danger' : ''}
            onClick={voice.toggleMute}
          >
            {voice.muted ? <MicOff /> : <Mic />}
          </Icon>
          <Icon
            label={voice.deafened ? 'Undeafen' : 'Deafen'}
            className={voice.deafened ? 'danger' : ''}
            onClick={voice.toggleDeafen}
          >
            {voice.deafened ? <HeadphoneOff /> : <Headphones />}
          </Icon>
          <Icon label="User settings" onClick={() => show({ kind: 'settings' })}>
            <Settings />
          </Icon>
        </div>
      </div>
    </nav>
  )
}

export function Header({
  openNav,
  right,
  toggleRight,
}: {
  openNav: () => void
  right: boolean
  toggleRight: () => void
}) {
  const { channel, dmUser, show, muted, toggleMute, unread, voice, data } = useApp()
  const silent = muted.includes(channel.id)
  const connected = voice.channelId === channel.id
  const waiting = data.voice.some((v) => v.channelId === channel.id)
  return (
    <header className="toolbar">
      <Icon label="Show channels" className="mobile-nav" onClick={openNav}>
        <Menu />
      </Icon>
      <div className="channel-title">
        {dmUser ? <Avatar user={dmUser} size={30} status /> : <Hash size={24} />}
        <strong>{dmUser?.name || channel.name}</strong>
      </div>
      {channel.topic && (
        <div className="topic" title={channel.topic}>
          {glyphsFor(channel.topic)}
        </div>
      )}
      <div className="actions">
        {dmUser && (
          <Icon
            label={connected ? 'End call' : waiting ? 'Join call' : 'Start voice call'}
            className={connected ? 'danger' : waiting ? 'joined' : ''}
            onClick={() => (connected ? voice.leave() : voice.join(channel.id))}
          >
            {connected ? <PhoneOff /> : <Phone />}
          </Icon>
        )}
        <Icon
          className="bell"
          label={silent ? 'Unmute notifications' : 'Mute notifications'}
          onClick={toggleMute}
        >
          {silent ? <BellOff /> : <Bell />}
        </Icon>
        <Icon label="Pinned messages" className="pin-icon" onClick={() => show({ kind: 'pins' })}>
          <Pin />
        </Icon>
        <Icon
          label={dmUser ? 'View profile' : 'Members'}
          className={right && !dmUser ? 'member-toggle active' : 'member-toggle'}
          onClick={() => (dmUser ? show({ kind: 'profile', user: dmUser }) : toggleRight())}
        >
          <Users />
        </Icon>
        <button className="search-button" title="Search (Ctrl+K)" onClick={() => show({ kind: 'search' })}>
          <span>Search</span>
          <Search size={17} />
        </button>
        <Icon label="Inbox" className="inbox" onClick={() => show({ kind: 'inbox' })}>
          <Inbox />
          {Object.keys(unread).length > 0 && <i />}
        </Icon>
      </div>
    </header>
  )
}

export function Members({ all = false }: { all?: boolean }) {
  const { me, members, show, server, data, dm } = useApp()
  const list = all ? data.users.filter((u) => u.id !== me.id) : members
  if (all && !list.length) {
    return (
      <>
        <p>You can message friends once you share a server.</p>
        {server?.invite && <button className="primary" onClick={() => show({ kind: 'invite' })}>
          <UserRoundPlus /> Invite friends
        </button>}
      </>
    )
  }
  return (
    <div className="member-groups">
      {[false, true].map((off) => {
        const group = list.filter((u) => (u.status === 'offline') === off)
        if (!group.length) return null
        return (
          <section key={String(off)} className={off ? 'away' : ''}>
            <h3>
              {off ? 'Offline' : 'Online'} — {group.length}
            </h3>
            {group.map((u) => (
              <button
                key={u.id}
                className="member"
                title={u.name}
                onClick={() => (all ? dm(u) : show({ kind: 'profile', user: u }))}
              >
                <Avatar user={u} status size={36} />
                <span className="member-info">
                  <strong style={{ color: off ? '' : u.color }}>
                    {u.name}
                    {server?.ownerId === u.id && <Crown className="crown" size={15} fill="currentColor" />}
                  </strong>
                  {!off && u.activity && (
                    <small>
                      {u.activity.startsWith('Playing ') ? (
                        <Gamepad2 size={15} />
                      ) : u.activity.startsWith('Listening') ? (
                        <Music2 size={13} />
                      ) : null}
                      <span>{glyphsFor(u.activity)}</span>
                    </small>
                  )}
                </span>
              </button>
            ))}
          </section>
        )
      })}
    </div>
  )
}
