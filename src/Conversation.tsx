import { Fragment, useEffect, useLayoutEffect, useState, useRef, type ReactNode } from 'react'
import { ArrowDown, Download, FileText, Hash, Pencil, Pin, Reply, SmilePlus, Trash2 } from 'lucide-react'
import { Avatar, Icon } from './Navigation'
import { filesize, fullDate, preview, shortTime, useApp, type Attachment, type Message } from './model'
import { Composer } from './Composer'
import { Embeds } from './Embeds'
import { glyphsFor } from './Glyphs'

export function Text({ text }: { text: string }) {
  const { users, show, select, data, channel } = useApp()
  const tokens = text.split(
    /(https?:\/\/[^\s<>]+|\*\*[^*\n]+\*\*|`[^`\n]+`|\*[^*\n]+\*|:[Mm]eow(?:[1-9]|1[0-6]):|[@#][\p{L}\d_\-]+)/gu,
  )
  return tokens.map((t, i): ReactNode => {
    if (i % 2 === 0) return glyphsFor(t)
    if (t.startsWith('**')) return <strong key={i}>{t.slice(2, -2)}</strong>
    if (t.startsWith('*')) return <em key={i}>{t.slice(1, -1)}</em>
    if (t.startsWith('`')) return <code key={i}>{t.slice(1, -1)}</code>
    if (t.startsWith('http'))
      return (
        <a key={i} href={t} target="_blank" rel="noopener noreferrer">
          {t}
        </a>
      )
    if (t.startsWith(':'))
      return <img key={i} className="sticker" src={'/art/' + t.slice(5, -1) + '.webp'} alt={t} />
    if (t.startsWith('@')) {
      const user = Object.values(users).find(
        (u) => u.name.replaceAll(' ', '').toLowerCase() === t.slice(1).toLowerCase(),
      )
      if (user)
        return (
          <button key={i} className="mention" onClick={() => show({ kind: 'profile', user })}>
            {t}
          </button>
        )
    }
    if (t.startsWith('#')) {
      const ch = data.channels.find(
        (c) => c.serverId === channel.serverId && c.name === t.slice(1) && c.type === 'text',
      )
      if (ch)
        return (
          <button key={i} className="mention" onClick={() => select(ch.id)}>
            {t}
          </button>
        )
    }
    return t
  })
}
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
      <button className="photo" onClick={() => show({ kind: 'photo', file })}>
        <img
          src={file.url}
          alt={file.name}
          onLoad={onLoad}
          className={file.url === '/art/biscuit.webp' ? 'biscuit' : ''}
        />
      </button>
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
  const { users, messages, me, server, show, run } = useApp()
  const user = users[m.authorId]
  const [draft, write] = useState(m.text)
  const [touch, setTouch] = useState(false)
  const quoted = messages.find((q) => q.id === m.replyTo)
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
      className={'post' + (compact ? ' compact' : '') + (touch ? ' show-tools' : '')}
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
              <strong style={{ color: author.color }}>{author.name}</strong>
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
            <button onClick={open} style={{ color: user.color }}>
              {user.name}
            </button>
            <time title={new Date(m.createdAt).toLocaleString()}>{shortTime(m.createdAt)}</time>
            {m.pinned && <Pin size={12} />}
          </div>
        )}
        {edit ? (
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
              <Text text={m.text} />
              {m.editedAt && <small> (edited)</small>}
            </div>
          )
        )}
        {!edit && <Embeds key={m.id+String(m.editedAt||'')} text={m.text} onLoad={onLoad}/>}
        {m.attachments.map((f, i) => (
          <AttachmentView key={i} file={f} onLoad={onLoad} />
        ))}
        {Object.keys(m.reactions).length > 0 && (
          <div className="reactions">
            {Object.entries(m.reactions).map(([emoji, ids]) => (
              <button
                key={emoji}
                aria-pressed={ids.includes(me.id)}
                title={ids.map((id) => users[id]?.name).join(', ')}
                onClick={() => run('react', { id: m.id, emoji })}
              >
                <span>{glyphsFor(emoji)}</span>
                {ids.length}
              </button>
            ))}
            <Icon label="Add reaction" onClick={react}>
              <SmilePlus size={17} />
            </Icon>
          </div>
        )}
      </div>
      {!edit && (
        <div className="post-tools">
          <Icon label="Add reaction" onClick={react}>
            <SmilePlus />
          </Icon>
          <Icon label="Reply" onClick={respond}>
            <Reply />
          </Icon>
          <Icon
            label={m.pinned ? 'Unpin message' : 'Pin message'}
            className={m.pinned ? 'active' : ''}
            onClick={() => run('pin', { id: m.id })}
          >
            <Pin />
          </Icon>
          {own && (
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
          {(own || server?.ownerId === me.id) && (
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
  const { channel, messages, dmUser, me, target, clearTarget, show, voice, data, server } = useApp()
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
          drag(true)
        }
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) drag(false)
      }}
      onDrop={(e) => {
        e.preventDefault()
        drag(false)
        drop(Array.from(e.dataTransfer.files))
      }}
    >
      {dragging && <div className="drop-zone">Drop files here to attach</div>}
      {dmUser &&
        data.voice.some((v) => v.channelId === channel.id && v.userId !== me.id) &&
        voice.channelId !== channel.id && (
          <button className="call-strip" onClick={() => voice.join(channel.id)}>
            {dmUser.name} is in a call · Click to join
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
          {messages.length < 6 && (
            <div className="welcome">
              {dmUser ? <Avatar user={dmUser} size={68} /> : <Hash size={42} />}
              <h2>{dmUser ? dmUser.name : 'Welcome to #' + channel.name + '!'}</h2>
              <p>
                {dmUser?.sample
                  ? 'This is a sample profile. It won’t send replies.'
                  : dmUser
                    ? 'This is the start of your private conversation.'
                    : channel.topic || 'This is the start of the channel.'}
              </p>
              {!dmUser && server?.invite && <button onClick={() => show({ kind: 'invite' })}>Invite people</button>}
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
                  edit={edit === m.id}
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
      <Composer
        reply={reply}
        cancel={() => respond(undefined)}
        dropped={dropped}
        editLast={() => {
          const last = [...messages].reverse().find((m) => m.authorId === me.id)
          if (last) {
            jump(last.id)
            setEdit(last.id)
          }
        }}
      />
    </main>
  )
}
