import { useState, type FormEvent } from 'react'
import {
  Ban, Check, Crown, Ellipsis, MessageCircle, MessageCirclePlus, Search,
  UserRoundCheck, UserRoundMinus, UserRoundPlus, Users, X,
} from 'lucide-react'
import { Avatar, Icon } from '../Navigation'
import { statuses, useApp, type Channel, type User } from '../model'
import './social.css'

export function groupName(channel: Channel, users: Record<string, User>, meId: string) {
  return channel.name || channel.memberIds?.filter(id => id !== meId).map(id => users[id]?.name).filter(Boolean).join(', ') || 'Group DM'
}

function matches(user: User, query: string) {
  return [user.name, user.username].some(text => text?.toLowerCase().includes(query.trim().replace(/^@/, '').toLowerCase()))
}

const byName = (a: User, b: User) => a.name.localeCompare(b.name)
const tabs = ['Online', 'All', 'Pending', 'Blocked'] as const
type Tab = typeof tabs[number] | 'Add Friend'

function EmptyFriends({ title, add }: { title: string; add?: () => void }) {
  return <div className="friend-empty">
    <svg viewBox="0 0 216 118" width="202" aria-hidden="true">
      <ellipse cx="108" cy="104" rx="90" ry="6" fill="#191920" />
      <path d="M23 101h170" stroke="#55515f" strokeWidth="2" strokeLinecap="round"/>
      <g strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
        <path d="M55 101q-20-2-12-31l2-27q1-11 21 6 10-3 19 0 18-17 20-6l3 27q6 29-13 31Z" fill="#ffb1cb" stroke="#ffcbdb"/>
        <path d="M120 101q-18-1-11-26l2-24q2-9 18 5 11-3 19 0 17-14 19-4l2 25q5 23-14 24Z" fill="#b7acf4" stroke="#d5cafc"/>
        <g fill="none" stroke="#41314a">
          <path d="M58 71q4-6 8 0m17 0q4-6 8 0M69 76q3 7 6 0 3 7 6 0m42 1q4-6 8 0m16 0q4-6 8 0m-22 5q3 6 6 0 3 6 6 0"/>
          <path d="M62 100q3-12 11 0m4 0q3-12 11 0m39 0q3-9 10 0m4 0q4-9 10 0" opacity=".55"/>
        </g>
        <path d="M106 34Q82 17 97 12q6-2 9 5 5-8 11-5 12 6-11 22" fill="#ffa4c7"/>
        <path d="M22 44v13m-6-7h12m149-30v13m-6-7h12m11 45v9m-4-5h8" stroke="#d6c7ff"/>
      </g>
    </svg>
    <h2>{title}</h2>
    {add && <button className="friend-primary" onClick={add}><UserRoundPlus size={17}/>Find a friend</button>}
  </div>
}

export function Friends() {
  const { data, users, me, dm, run, show } = useApp()
  const [tab, change] = useState<Tab>('Online')
  const [query, search] = useState('')
  const [username, write] = useState('')
  const [sent, success] = useState('')
  const [error, fail] = useState('')
  const [busy, wait] = useState(false)
  const list = data.relationships || []
  const requests = list.filter(r => r.status === 'incoming').length
  const friends = list.filter(r => r.status === 'friend')
  const online = friends.filter(r => users[r.userId]?.status !== 'offline')
  const visible = tab === 'Online' ? online : tab === 'All' ? friends :
    list.filter(r => tab === 'Pending' ? ['incoming', 'outgoing'].includes(r.status) : r.status === 'blocked')
  const shown = visible.filter(r => users[r.userId] && matches(users[r.userId], query)).sort(
    (a, b) => a.status.localeCompare(b.status) || byName(users[a.userId], users[b.userId]))
  function open(next: Tab) {
    change(next)
    search('')
    fail('')
    success('')
  }
  async function submit(e: FormEvent) {
    e.preventDefault()
    if (busy || !username.trim()) return
    wait(true)
    const result = await run('friend', { action: 'request', username: username.trim() })
    wait(false)
    if (!result.ok) return fail(result.error || 'Couldn’t send that request.')
    success('@' + username.trim().replace(/^@/, '').toLowerCase())
    write('')
  }
  const add = () => open('Add Friend')
  return <main className="friends-page">
    <header className="friend-toolbar">
      <h2><Users size={22}/> Friends</h2>
      <nav aria-label="Filter friends">
        {tabs.map(name => <button key={name} aria-pressed={tab === name} onClick={() => open(name)}>{name}
          {name === 'Pending' && requests > 0 && <b aria-label={requests + ' incoming requests'}>{requests}</b>}
        </button>)}
      </nav>
      <button className="friend-primary" onClick={add} aria-pressed={tab === 'Add Friend'}>
        <UserRoundPlus size={16}/> Add Friend
      </button>
      <Icon label="Create a group DM" onClick={() => show({kind:'newGroup'})}><MessageCirclePlus size={21}/></Icon>
    </header>
    <div className="friend-scroll">
      <div className="friend-content">
        {tab === 'Add Friend' ? <section className="friend-add">
          <h2>Add a friend</h2>
          <p>Enter their username on this Meowcord host. Your username is <strong>@{me.username}</strong>.</p>
          <form onSubmit={submit}>
            <input aria-label="Friend username" autoFocus autoComplete="off" autoCapitalize="none" spellCheck={false}
              placeholder="Username" value={username} maxLength={25} disabled={busy}
              onChange={e => { write(e.target.value); fail(''); success('') }}/>
            <button className="friend-primary" disabled={busy || !username.trim()}>{busy ? 'Sending…' : 'Send Friend Request'}</button>
          </form>
          {sent && <p role="status"><Check size={17}/> Request sent to {sent}. <button onClick={() => open('Pending')}>View pending</button></p>}
          {error && <p role="alert">{error}</p>}
        </section> : <>
          <label className="friend-search">
            <Search size={18}/>
            <input type="search" placeholder="Search" aria-label="Search friends" value={query} onChange={e => search(e.target.value)}/>
          </label>
          <h3>{tab === 'All' ? 'All friends' : tab} — {shown.length}</h3>
          {!shown.length && <EmptyFriends title={query ? 'No matching people' : tab === 'Pending' ? 'No pending requests' :
            tab === 'Blocked' ? 'No blocked users' : friends.length ? 'No friends online right now' : 'Add your first friend'}
            add={!query && !friends.length && (tab === 'Online' || tab === 'All') ? add : undefined}/>}
          {shown.map(({userId, status}) => {
            const user = users[userId]
            const action = (action: string) => run('friend', { action, userId })
            const profile = () => show({kind:'profile', user})
            const caption = status === 'incoming' ? 'Incoming friend request' : status === 'outgoing' ? 'Outgoing friend request' :
              status === 'blocked' ? 'Blocked' : user.status === 'offline' ? 'Offline' : user.activity || statuses[user.status]
            return <div className="friend-line" key={user.id}>
              <button className="friend-identity" onClick={profile}>
                <Avatar user={user} size={39} status={status === 'friend'}/>
                <span><strong>{user.name} <small>@{user.username}</small></strong><span>{caption}</span></span>
              </button>
              {status === 'friend' ? <>
                <Icon label={'Message ' + user.name} onClick={() => dm(user)}><MessageCircle size={19}/></Icon>
                <Icon label={'View profile of ' + user.name} onClick={profile}><Ellipsis size={19}/></Icon>
              </> : status === 'blocked' ?
                <button className="secondary" onClick={() => action('unblock')}>Unblock</button> : <>
                {status === 'incoming' && <Icon className="friend-accept" label={'Accept ' + user.name} onClick={() => action('accept')}><Check size={19}/></Icon>}
                <Icon className="friend-decline" label={(status === 'incoming' ? 'Decline ' : 'Cancel request to ') + user.name}
                  onClick={() => action(status === 'incoming' ? 'decline' : 'cancel')}><X size={19}/></Icon>
              </>}
            </div>
          })}
        </>}
      </div>
    </div>
  </main>
}

export function FriendControls({user}: {user: User}) {
  const {data, me, run} = useApp()
  const [confirm, ask] = useState<'block'|'remove'>()
  const status = data.relationships?.find(r => r.userId === user.id)?.status
  if (me.id === user.id || !user.username) return null
  async function action(action: string) {
    ask(undefined)
    await run('friend', { action, userId: user.id, username: user.username })
  }
  if (confirm) return <div>
    <p>{confirm === 'block' ? 'Block @' + user.username + '? This ends your friendship and stops private messages and calls. Shared groups and servers stay visible.' :
      'Remove @' + user.username + ' from your friends? Your message history will stay.'}</p>
    <div className="friend-actions">
      <button className="secondary" onClick={() => ask(undefined)}>Cancel</button>
      <button className="secondary destructive" onClick={() => action(confirm)}>{confirm === 'block' ? 'Block' : 'Remove friend'}</button>
    </div>
  </div>
  return <div className="friend-actions">
    {status === 'friend' ? <button className="secondary" onClick={() => ask('remove')}><UserRoundMinus/>Remove friend</button> :
      status === 'incoming' ? <>
        <button className="secondary" onClick={() => action('accept')}><UserRoundCheck/>Accept</button>
        <button className="secondary" onClick={() => action('decline')}>Decline</button>
      </> : status === 'outgoing' ? <button className="secondary" onClick={() => action('cancel')}>Cancel request</button> :
        status === 'blocked' ? <button className="secondary" onClick={() => action('unblock')}>Unblock</button> :
          <button className="secondary" onClick={() => action('request')}><UserRoundPlus/>Add Friend</button>}
    {status !== 'blocked' && <button className="secondary" onClick={() => ask('block')}><Ban/>Block</button>}
  </div>
}

function PickFriends({current, max, ids, choose}: {
  current: string[]; max: number; ids: string[]; choose: (ids: string[]) => void
}) {
  const { data, users, show } = useApp()
  const [query, search] = useState('')
  const friends = data.relationships.filter(r => r.status === 'friend' && !current.includes(r.userId))
    .map(r => users[r.userId]).filter(Boolean).sort(byName)
  const visible = friends.filter(u => matches(u, query))
  if (!friends.length) return <div className="group-no-friends">
    <p>{current.length ? 'No other friends to add yet.' : 'Add at least two friends to start a group DM.'}</p>
    <button type="button" className="secondary" onClick={() => show({kind:'friends'})}>Open Friends</button>
  </div>
  return <>
    <input type="search" aria-label="Find friends" placeholder="Find friends" value={query} onChange={e => search(e.target.value)}/>
    <div className="group-options">
      {visible.map(user => <label key={user.id}>
        <Avatar user={user} size={32} status/>
        <span>{user.name} <small>@{user.username}</small></span>
        <input type="checkbox" checked={ids.includes(user.id)} disabled={ids.length >= max && !ids.includes(user.id)}
          onChange={e => choose(e.target.checked ? [...ids,user.id] : ids.filter(id => id !== user.id))}/>
      </label>)}
      {!visible.length && <p>No friends match this search.</p>}
    </div>
    <div className="group-count">{ids.length} of {max} selected</div>
  </>
}

export function NewGroup() {
  const { run, select } = useApp()
  const [name, write] = useState('')
  const [ids, choose] = useState<string[]>([])
  const [busy, wait] = useState(false)
  async function create(e: FormEvent) {
    e.preventDefault()
    if (busy || ids.length < 2) return
    wait(true)
    const result = await run('createGroup', {name,memberIds:ids})
    wait(false)
    if (result.ok && result.id) select(result.id)
  }
  return <form onSubmit={create}>
    <label>Group name (optional)<input value={name} onChange={e=>write(e.target.value)} maxLength={64} placeholder="Use member names"/></label>
    <p>Choose 2 to 9 friends to start a group DM.</p>
    <PickFriends current={[]} max={9} ids={ids} choose={choose}/>
    <button className="primary" disabled={ids.length < 2 || busy}><MessageCirclePlus/>Create group DM</button>
  </form>
}

export function GroupSettings() {
  const { data, channel: selected, users, run, me, show, notify } = useApp()
  // The header synthesizes a title for unnamed groups. Edit the saved value.
  const channel = data.channels.find(c => c.id === selected.id)
  const [name, write] = useState(channel?.name || '')
  const [adding, toggle] = useState(false)
  const [ids, choose] = useState<string[]>([])
  const [confirm, ask] = useState<string>()
  const [busy, wait] = useState(false)
  if (!channel?.group || !channel.memberIds) return <p>This group is no longer available.</p>
  const members = channel.memberIds
  const id = channel.id
  const self = confirm === me.id
  if (confirm && members.includes(confirm)) return <div>
    <p>{self ? 'Leave this group? You’ll need a new invitation to come back.' :
      'Remove ' + users[confirm]?.name + ' from this group? They’ll lose access to its messages and calls.'}</p>
    <div className="friend-actions">
      <button className="secondary" onClick={() => ask(undefined)}>Cancel</button>
      <button className="secondary destructive" disabled={busy} onClick={async () => {
        wait(true)
        const result = await run(self ? 'leaveGroup' : 'removeGroupMember', {id,userId: confirm})
        wait(false)
        ask(undefined)
        if (result.ok && self) show({kind:'friends'})
      }}>{self ? 'Leave group' : 'Remove member'}</button>
    </div>
  </div>
  if (adding) return <form onSubmit={async e => {
    e.preventDefault()
    if (!ids.length || busy) return
    wait(true)
    const result = await run('addGroupMembers', {id, memberIds: ids})
    wait(false)
    if (result.ok) { toggle(false); choose([]) }
  }}>
    <p>Added friends can read earlier messages in this group.</p>
    <PickFriends current={members} max={10 - members.length} ids={ids} choose={choose}/>
    <div className="friend-actions">
      <button className="secondary" type="button" onClick={() => { toggle(false); choose([]) }}>Back</button>
      <button className="secondary" disabled={!ids.length || busy || ids.length + members.length > 10}>Add members</button>
    </div>
  </form>
  return <div>
    <form onSubmit={async e => {
      e.preventDefault()
      if (busy) return
      wait(true)
      const result = await run('renameGroup', {id,name})
      wait(false)
      if (result.ok) { show(null); notify('Group name updated') }
    }}>
      <label>Group name<input value={name} onChange={e=>write(e.target.value)} maxLength={64} placeholder="Use member names"/></label>
      {channel.name !== name && <button className="primary" disabled={busy}>Save name</button>}
    </form>
    <div className="group-heading">
      <h3>Members — {members.length}</h3>
      {members.length < 10 && <button className="secondary" onClick={() => toggle(true)}><UserRoundPlus/>Add friends</button>}
    </div>
    <div className="group-options">
      {members.map(userId => users[userId]).filter(Boolean).map(user => <div key={user.id}>
        <Avatar user={user} size={32} status/>
        <span>{user.name} <small>@{user.username}</small></span>
        {user.id === channel.ownerId ? <Crown size={16} aria-label="Group owner" color="#ffd377"/> :
          me.id === channel.ownerId && <Icon label={'Remove ' + user.name} onClick={() => ask(user.id)}><X size={17}/></Icon>}
      </div>)}
    </div>
    <button className="warn" onClick={() => ask(me.id)}>Leave group</button>
  </div>
}
