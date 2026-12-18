import { useMemo, useState, type FormEvent } from 'react'
import { Archive, ArchiveRestore, ArrowLeft, Check, ChevronRight, MessagesSquare,
  MessageSquareText, Pencil, Plus, Search, Trash2, X } from 'lucide-react'
import { Avatar, Icon } from '../Navigation'
import { preview, shortTime, useApp, type Channel, type Message } from '../model'
import { canPost as mayPost } from '../permissions/access'
import './topics.css'

function when(time: number) {
  if (!time) return ''
  const d = new Date(time)
  const now = new Date()
  if (d.toDateString() === now.toDateString()) return shortTime(time)
  return d.toLocaleDateString(undefined, {month:'short',day:'numeric',
    ...(now.getFullYear() !== d.getFullYear() && {year:'numeric'})})
}

function TopicList({forum}: {forum: boolean}) {
  const { data, channel, select, users, unread, show, canPost } = useApp()
  const [query, search] = useState('')
  const [archived, filter] = useState(false)
  const [sort, order] = useState('Recent activity')
  const parent = data.channels.find(c => c.id === channel.parentId) || channel
  const children = data.channels.filter(c => c.parentId === parent.id)
  const {conversations,sources} = useMemo(() => {
    const conversations = new Map<string, Message[]>()
    const sources = new Map<string, Message>()
    for (const c of data.channels) if (c.parentId === parent.id) conversations.set(c.id, [])
    for (const m of data.messages) {
      if (m.channelId === parent.id) sources.set(m.id, m)
      else conversations.get(m.channelId)?.push(m)
    }
    return {conversations,sources}
  }, [data.channels,data.messages,parent.id])
  const term = query.trim().toLowerCase()
  const rows = children.filter(c => !!c.archived === archived).map(c => {
    const messages = conversations.get(c.id) || []
    const source = c.sourceId && sources.get(c.sourceId)
    const author = users[c.ownerId || '']
    const start = c.createdAt || messages[0]?.createdAt || 0
    const last = messages.at(-1)
    const summary = (forum ? messages[0] : last) || source
    const text = summary ? preview(summary) : ''
    const time = last?.createdAt || start
    return {c, author, text, time, start, count:messages.length}
  }).filter(({c,author,text}) => !term ||
    [c.name,author?.name,author?.username,text].some(value => value?.toLowerCase().includes(term)) ||
    conversations.get(c.id)?.some(m => preview(m).toLowerCase().includes(term)))
    .sort((a,b) => sort === 'Newest' ? b.start-a.start :
      sort === 'Most messages' ? b.count-a.count || b.time-a.time : b.time-a.time)
  const noun = forum ? 'posts' : 'threads'
  const prompt = forum ? 'New post' : 'New thread'
  const activeCount = children.filter(c => !c.archived).length
  return <div className="topic-list">
    <div className="topic-tools">
      <label>
        <Search size={17}/>
        <input aria-label={'Search '+noun} type="search" placeholder={'Search '+noun} value={query}
          onChange={e => search(e.target.value)}/>
      </label>
      {canPost && <button className="topic-primary" onClick={() => show({kind:'threadForm'})}><Plus size={17}/>{prompt}</button>}
    </div>
    <div className="topic-filters">
      <button aria-pressed={!archived} onClick={() => filter(false)}>Active <small>{activeCount}</small></button>
      <button aria-pressed={archived} onClick={() => filter(true)}>Archived <small>{children.length - activeCount}</small></button>
      <select aria-label={'Sort '+noun} value={sort} onChange={e => order(e.target.value)}>
        <option>Recent activity</option><option>Newest</option><option>Most messages</option>
      </select>
    </div>
    <div className="topic-items">
      {!rows.length && <div className="topic-empty">
        <span><MessagesSquare size={30}/></span>
        <h2>{term ? 'No matching ' + noun : archived ? 'No archived ' + noun : 'No active ' + noun}</h2>
        {term ? <button onClick={() => search('')}>Clear search</button> :
          !archived && canPost && <p>{forum ? 'Start a discussion with a new post.' : 'Start a thread here or from a message in this channel.'}</p>}
      </div>}
      {rows.map(({c,author,text,time,count}) => <button key={c.id} className="topic-card" onClick={() => select(c.id)}>
        {author ? <Avatar user={author} size={forum ? 38 : 31}/> : <MessagesSquare size={25}/>}
        <span className="topic-body">
          <strong>{c.name}</strong>
          {text && <span className="topic-excerpt">{text}</span>}
          <span className="topic-meta">
            {author && <span>{author.name}</span>}
            <span title={time ? new Date(time).toLocaleString() : undefined}>{when(time)}</span>
            <span><MessageSquareText size={13}/>{count} {count === 1 ? 'message' : 'messages'}</span>
          </span>
        </span>
        {!!unread[c.id] && <b className="topic-unread" aria-label={unread[c.id]+' unread'}>{unread[c.id]}</b>}
        <ChevronRight size={18}/>
      </button>)}
    </div>
  </div>
}

export function Topics() {
  const {channel} = useApp()
  return <TopicList key={channel.id} forum={!!channel.forum}/>
}

export function Forum() {
  const {channel} = useApp()
  return <main className="forum-pane" aria-label={channel.name}>
    <div>
      {channel.topic && <p className="forum-intro">{channel.topic}</p>}
      <TopicList key={channel.id} forum/>
    </div>
  </main>
}

export function ThreadForm({sourceId}: {sourceId?: string}) {
  const {data,channel,run,select,canPost,users} = useApp()
  const [name, title] = useState('')
  const [text, body] = useState('')
  const [busy, wait] = useState(false)
  const parent = data.channels.find(c => c.id === channel.parentId) || channel
  const source = sourceId && data.messages.find(m => m.id === sourceId && m.channelId === parent.id)
  const existing = sourceId && data.channels.find(c => c.sourceId === sourceId)
  if (existing) return <button className="secondary" onClick={() => select(existing.id)}>Open {existing.name}</button>
  if (sourceId && !source) return <p>The original message is no longer available.</p>
  if (!canPost) return <p>You can’t post in this channel.</p>
  async function submit(event: FormEvent) {
    event.preventDefault()
    if (busy || !name.trim() || (parent.forum && !text.trim())) return
    wait(true)
    const result = await run('createThread', {parentId: parent.id, name, text, sourceId})
    wait(false)
    if (result.ok && result.id) select(result.id)
  }
  return <form className="topic-form" onSubmit={submit}>
    {source && <div className="topic-source">
      <strong>{users[source.authorId]?.name || 'Original message'}</strong>
      <span>{preview(source)}</span>
    </div>}
    <label>{parent.forum ? 'Post title' : 'Thread name'}
      <input autoFocus required maxLength={64} value={name} onChange={e => title(e.target.value)}
        placeholder={parent.forum ? 'What would you like to discuss?' : 'Name this conversation'}/>
    </label>
    <label>{parent.forum ? 'Message' : 'First message (optional)'}
      <textarea rows={5} required={!!parent.forum} value={text} maxLength={4000}
        onChange={e => body(e.target.value)} placeholder="Write a message…"/>
    </label>
    <button className="primary" disabled={busy || !name.trim() || (parent.forum && !text.trim())}>
      {busy ? 'Creating…' : parent.forum ? 'Create post' : 'Create thread'}
    </button>
  </form>
}

export function ThreadBar() {
  const { data, channel, me, canManageMessages, server, select, run } = useApp()
  const [editing, edit] = useState(false)
  const [deleting, confirm] = useState(false)
  const [busy, wait] = useState(false)
  const [title, write] = useState(channel.name)
  const parent = data.channels.find(c => c.id === channel.parentId)
  if (!parent) return null
  const manage = canManageMessages || me.id === server?.ownerId ||
    (me.id === channel.ownerId && mayPost(server,parent,me.id))
  const noun = parent.forum ? 'post' : 'thread'
  const source = channel.sourceId && data.messages.find(m => m.channelId === parent.id && m.id === channel.sourceId)
  async function update(patch: {name?: string; archived?: boolean}) {
    if (busy) return
    wait(true)
    const result = await run('editThread',{id:channel.id,...patch})
    wait(false)
    if (result.ok) edit(false)
  }
  if (manage && deleting) return <section className="thread-bar thread-warning" aria-label={'Delete '+noun}>
    <span>Delete “{channel.name}” and all its messages? This can’t be undone.</span>
    <button className="secondary" disabled={busy} onClick={()=>confirm(false)}>Cancel</button>
    <button className="topic-primary" disabled={busy} onClick={async () => {
      wait(true)
      const result = await run('deleteThread',{id:channel.id})
      wait(false)
      if (result.ok) select(parent.id)
    }}>Delete {noun}</button>
  </section>
  if (manage && editing) return <form className="thread-bar" onSubmit={e => {
    e.preventDefault()
    if (title.trim()) update({name:title})
  }}>
    <input aria-label={'Rename '+noun} maxLength={64} value={title} autoFocus required
      onChange={e => write(e.target.value)} onKeyDown={e => { if (e.key === 'Escape') edit(false) }}/>
    <Icon label="Cancel rename" onClick={() => edit(false)}><X size={17}/></Icon>
    <button className="topic-primary" disabled={!title.trim() || busy}><Check size={16}/>Save</button>
  </form>
  return <div className="thread-bar">
    <button className="thread-return" title={'Return to #'+parent.name} onClick={() => select(parent.id, source ? source.id : undefined)}>
      <ArrowLeft size={17}/><span>#{parent.name}</span>
    </button>
    {source && <button className="thread-source-link" title={preview(source)} onClick={() => select(parent.id, source.id)}>Original message</button>}
    {channel.archived && <span className="thread-archived">Archived</span>}
    {manage && <div className="thread-tools">
      <Icon label={'Rename '+noun} onClick={() => { write(channel.name); edit(true) }}><Pencil size={16}/></Icon>
      <Icon label={(channel.archived ? 'Reopen ' : 'Archive ')+noun} disabled={busy}
        onClick={() => update({archived:!channel.archived})}>
        {channel.archived ? <ArchiveRestore size={17}/> : <Archive size={17}/>}
      </Icon>
      <Icon label={'Delete '+noun} onClick={() => confirm(true)}><Trash2 size={16}/></Icon>
    </div>}
  </div>
}

// One pass per snapshot keeps message rows inexpensive even in long channels.
const indexes = new WeakMap<Channel[], Map<string,Channel>>()
export function ThreadLink({message}: {message:Message}) {
  const {data,select,unread} = useApp()
  let links = indexes.get(data.channels)
  if (!links) {
    links = new Map()
    for (const channel of data.channels) if (channel.sourceId) links.set(channel.sourceId,channel)
    indexes.set(data.channels,links)
  }
  const thread = links.get(message.id)
  if (!thread) return null
  return <button className="thread-link" onClick={() => select(thread.id)}>
    <MessagesSquare size={16}/><strong>{thread.name}</strong>
    {thread.archived && <Archive size={15} aria-label="Archived"/>}
    {!!unread[thread.id] && <b className="topic-unread">{unread[thread.id]}</b>}
    <ChevronRight size={15}/>
  </button>
}
