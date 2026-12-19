import { Fragment, useEffect, useLayoutEffect, useState, useRef } from 'react'
import { ArrowDown, Copy, Download, Link2, LockKeyhole, UsersRound, FileText, Hash, Pencil, Pin, Reply, SmilePlus, Trash2 } from 'lucide-react'
import { Avatar, Icon } from './Navigation'
import { filesize, fullDate, preview, shortTime, useApp, type Attachment, type Message } from './model'
import { Composer } from './Composer'
import { Embeds } from './Embeds'
import { Favorite } from './gifs/Favorite'
import { glyphsFor } from './Glyphs'
import { Text, copyText } from './messaging/Markdown'
import { PollCard } from './messaging/Polls'
import { embeddable, mentionsUser } from './messaging/text'
import { roleColor } from './permissions'
import { MessageSquareText } from 'lucide-react'
import { ThreadBar, ThreadLink } from './topics'
import { Stage } from './voice/Stage'
export { Text }
const subtitle = (date: number) => {
  const d = new Date()
  if (fullDate(date) === fullDate(+d)) return 'Today'
  if (fullDate(date) === fullDate(d.setDate(d.getDate() - 1))) return 'Yesterday'
  return fullDate(date)
}

function AttachmentView({ file, onLoad }: { file: Attachment; onLoad: () => void }) {
  const { show } = useApp()
  if (file.type.startsWith('image/'))
    return (
      <div className="chat-media"><button className="photo" onClick={() => show({ kind: 'photo', file })}>
        <img
          src={file.url}
          alt={file.name}
          onLoad={onLoad}
        />
      </button>{file.type==='image/gif'&&<Favorite url={file.url} title={file.name}/>}</div>
    )
  if (file.type.startsWith('video/'))
    return <video controls preload="metadata" src={file.url} onLoadedMetadata={onLoad} />
  if (file.type.startsWith('audio/')) return <audio controls src={file.url} />
  return (
    <a className="file" href={file.url + '?download'} download={file.name}>
      <FileText />
      <span>
        {file.name}
        <small>{filesize(file.size)}</small>
      </span>
      <Download size={19} />
    </a>
  )
}

function Post({
  m,
  respond,
  jump,
  onLoad,
  edit,
  setEdit,
  compact,
}: {
  m: Message
  respond: () => void
  jump: (id: string) => void
  onLoad: () => void
  edit: boolean
  setEdit: (id: string) => void
  compact: boolean
}) {
  const { users, messages, me, server, channel, data, show, run, canPost, canManageMessages, notify } = useApp()
  const user = users[m.authorId]
  const [draft, write] = useState(m.text)
  const [touch, setTouch] = useState(false)
  const quoted = m.replyTo ? messages.find((q) => q.id === m.replyTo) : undefined
  const author = quoted && users[quoted.authorId]
  const own = m.authorId === me.id
  const react = () => show({ kind: 'reaction', messageId: m.id })
  async function save() {
    if (draft === m.text || (await run('edit', { id: m.id, text: draft })).ok) setEdit('')
  }
  const open = () => show({ kind: 'profile', user })
  return (
    <article
      id={'post-' + m.id}
      className={'post' + (compact ? ' compact' : '') + (touch ? ' show-tools' : '')
        + (!own && mentionsUser(m.text, me) ? ' tagged' : '')}
      onClick={(e) => {
        if (matchMedia('(hover: none)').matches && !(e.target as Element).closest('button,a,textarea'))
          setTouch(!touch)
      }}
    >
      {m.replyTo && (
        <button className="quote" onClick={() => quoted && jump(quoted.id)}>
          <span className="bend" />
          {quoted && author ? (
            <>
              <Avatar user={author} size={17} />
              <strong style={{ color: roleColor(server, author.id) ?? author.color }}>{author.name}</strong>
              <span>{glyphsFor(preview(quoted))}</span>
            </>
          ) : (
            <span>Original message deleted</span>
          )}
        </button>
      )}
      {!compact && (
        <button className="post-avatar" onClick={open} aria-label={'View ' + user.name}>
          <Avatar size={42} user={user} />
        </button>
      )}
      <div className="post-copy">
        {!compact && (
          <div className="byline">
            <button onClick={open} style={{ color: roleColor(server, user.id) ?? user.color }}>
              {user.name}
            </button>
            <time title={new Date(m.createdAt).toLocaleString()}>{shortTime(m.createdAt)}</time>
            {m.pinned && <Pin size={12} />}
          </div>
        )}
        {m.poll ? <PollCard message={m}/> : edit ? (
          <div className="edit-box">
            <textarea
              autoFocus
              rows={Math.min(7, draft.split('\n').length + 1)}
              maxLength={4000}
              value={draft}
              onFocus={(e) => (e.target.selectionStart = e.target.selectionEnd = draft.length)}
              onChange={(e) => write(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') setEdit('')
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault()
                  save()
                }
              }}
            />
            <button onClick={() => setEdit('')}>Cancel</button>
            <button onClick={save}>Save changes</button>
          </div>
        ) : (
          m.text && (
            <div className="body">
              <Text key={m.editedAt} text={m.text} />
              {m.editedAt && <small> (edited)</small>}
            </div>
          )
        )}
        {!edit && !m.poll && <Embeds key={m.id+String(m.editedAt||'')} text={embeddable(m.text)} onLoad={onLoad}/>}
        {m.attachments.map((f, i) => (
          <AttachmentView key={i} file={f} onLoad={onLoad} />
        ))}
        {Object.keys(m.reactions).length > 0 && (
          <div className="reactions">
            {Object.entries(m.reactions).map(([emoji, ids]) => (
              <button
                key={emoji}
                aria-pressed={ids.includes(me.id)}
                disabled={!canPost}
                title={ids.map((id) => users[id]?.name).join(', ')}
                onClick={() => run('react', { id: m.id, emoji })}
              >
                <span>{glyphsFor(emoji)}</span>
                {ids.length}
              </button>
            ))}
            {canPost && <Icon label="Add reaction" onClick={react}>
              <SmilePlus size={17} />
            </Icon>}
          </div>
        )}
        {server && !channel.parentId && <ThreadLink message={m}/>}
      </div>
      {!edit && (
        <div className="post-tools">
          {canPost && <>
            <Icon label="Add reaction" onClick={react}>
              <SmilePlus />
            </Icon>
            <Icon label="Reply" onClick={respond}>
              <Reply />
            </Icon>
            {server && !channel.parentId && !data.channels.some(t=>t.sourceId===m.id) &&
              <Icon label="Create thread" onClick={()=>show({kind:'threadForm',sourceId:m.id})}><MessageSquareText/></Icon>}
            <Icon
              label={m.pinned ? 'Unpin message' : 'Pin message'}
              className={m.pinned ? 'active' : ''}
              onClick={() => run('pin', { id: m.id })}
            >
              <Pin />
            </Icon>
          </>}
          {m.text && <Icon label="Copy text" onClick={() => copyText(m.text, notify)}><Copy /></Icon>}
          <Icon label="Copy message link" onClick={() => copyText(
            (data.publicUrl || location.origin) + '/#message=' + encodeURIComponent(m.id), notify
          )}><Link2 /></Icon>
          {own && canPost && !m.poll && (
            <Icon
              label="Edit message"
              onClick={() => {
                write(m.text)
                setEdit(m.id)
              }}
            >
              <Pencil />
            </Icon>
          )}
          {(own || canManageMessages) && (
            <Icon
              label="Delete message"
              className="danger"
              onClick={() => show({ kind: 'delete', message: m })}
            >
              <Trash2 />
            </Icon>
          )}
        </div>
      )}
    </article>
  )
}

export function Conversation() {
  const { channel, messages, dmUser, me, target, clearTarget, show, voice, data, server, canPost } = useApp()
  const [reply, respond] = useState<Message>()
  const [edit, setEdit] = useState('')
  const [dragging, drag] = useState(false)
  const [dropped, drop] = useState<File[]>([])
  const [scrolled, setScrolled] = useState(false)
  const history = useRef<HTMLDivElement>(null)
  const atBottom = useRef(true)
  const latest = messages.at(-1)
  const previous = useRef<string>(undefined)
  function bottom() {
    if (!history.current) return
    atBottom.current = true
    history.current.scrollTop = history.current.scrollHeight
  }
  function jump(id: string) {
    const el = document.getElementById('post-' + id)
    if (!el) return
    atBottom.current = false
    el.scrollIntoView({ block: 'center' })
    el.animate([{ backgroundColor: '#ff99c43b' }, { backgroundColor: 'transparent' }], { duration: 1600 })
  }
  useLayoutEffect(() => {
    if (target) {
      jump(target)
      clearTarget()
    } else if (previous.current !== latest?.id && (atBottom.current || latest?.authorId === me.id)) bottom()
    previous.current = latest?.id
  }, [latest?.id, target])
  useEffect(() => {
    const onResize = () => {
      if (atBottom.current) bottom()
    }
    const observer = new ResizeObserver(onResize)
    observer.observe(history.current!)
    return () => observer.disconnect()
  }, [])
  const onLoad = () => {
    if (atBottom.current) bottom()
  }
  return (
    <main
      className="conversation"
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault()
          if (canPost) drag(true)
        }
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) drag(false)
      }}
      onDrop={(e) => {
        e.preventDefault()
        drag(false)
        if (canPost) drop(Array.from(e.dataTransfer.files))
      }}
    >
      {dragging && <div className="drop-zone">Drop files here to attach</div>}
      <Stage/>
      {channel.parentId && <ThreadBar/>}
      {canPost && channel.type === 'dm' &&
        data.voice.some((v) => v.channelId === channel.id && v.userId !== me.id) &&
        voice.channelId !== channel.id && (
          <button className="call-strip" onClick={() => voice.join(channel.id)}>
            {dmUser ? dmUser.name + ' is in a call' : 'Group call in progress'} · Click to join
          </button>
        )}
      <div
        ref={history}
        className="history"
        role="log"
        aria-label="Messages"
        onScroll={(e) => {
          const el = e.currentTarget
          atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 50
          setScrolled(!atBottom.current)
        }}
      >
        <div className="history-content">
          {channel.parentId && !messages.length && <div className="welcome"><h2>{channel.name}</h2><p>Start the discussion.</p></div>}
          {!channel.parentId && messages.length < 6 && (
            <div className="welcome">
              {dmUser ? <Avatar user={dmUser} size={68} /> : channel.type === 'dm' ? <UsersRound size={46}/> : <Hash size={42} />}
              <h2>{dmUser ? dmUser.name : channel.type === 'dm' ? channel.name : 'Welcome to #' + channel.name + '!'}</h2>
              <p>
                {channel.type === 'dm'
                  ? (dmUser ? 'This is the start of your private conversation.' : 'This is the start of your group conversation.')
                  : channel.topic || (server?.invite && server.memberIds.length === 1
                    ? 'You’re the only member. Share a private invite to start chatting with friends.'
                    : 'This is the start of the channel.')}
              </p>
              {!dmUser && server?.invite && <button onClick={() => show({ kind: 'invite' })}>Invite friends</button>}
            </div>
          )}
          {messages.map((m, i) => {
            const prev = messages[i - 1]
            const day = !prev || fullDate(m.createdAt) !== fullDate(prev.createdAt)
            const compact =
              !day && !m.replyTo && prev.authorId === m.authorId && m.createdAt - prev.createdAt < 5 * 60000
            return (
              <Fragment key={m.id}>
                {day && (
                  <div className="day" title={fullDate(m.createdAt)}>
                    {subtitle(m.createdAt)}
                  </div>
                )}
                <Post
                  m={m}
                  respond={() => respond(m)}
                  edit={canPost && edit === m.id}
                  setEdit={setEdit}
                  compact={compact}
                  jump={jump}
                  onLoad={onLoad}
                />
              </Fragment>
            )
          })}
        </div>
      </div>
      {scrolled && (
        <button className="scroll-button" onClick={bottom}>
          <ArrowDown size={16} /> Jump to latest
        </button>
      )}
      {canPost ? <Composer
        reply={reply}
        cancel={() => respond(undefined)}
        dropped={dropped}
        editLast={() => {
          const last = [...messages].reverse().find((m) => m.authorId === me.id && !m.poll)
          if (last) {
            jump(last.id)
            setEdit(last.id)
          }
        }}
      /> : <div className="composer-wrap composer-locked" role="status"><LockKeyhole size={17}/>
        {channel.archived ? 'This thread is archived.' : channel.type === 'dm' ? 'You can’t send messages in this conversation.' : 'You don’t have permission to send messages here.'}
      </div>}
    </main>
  )
}
