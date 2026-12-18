import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { BarChart3, Bold, CirclePlus, Code2, EyeOff, File as FileIcon, Hash, Italic, Send, Smile, Sticker, Strikethrough, Underline, X } from 'lucide-react'
import { Icon, Avatar } from './Navigation'
import { glyphsFor } from './Glyphs'
import { socket, upload, useApp, type Message } from './model'
import { GifPicker } from './gifs'
import { PollEditor } from './messaging/Polls'
import { channelTag, formats, formatRange, userTag } from './messaging/text'
import { ServerEmojiPicker } from './custom'

const tools = [Bold, Italic, Underline, Strikethrough, Code2, EyeOff]

const emojis = [
  '😺 😻 😸 😹 😼 😽 🙀 😿 😾 🐱 🐈 🐈‍⬛ 🐾 🐕 🐸 🐰',
  '🩷 ❤️ 🧡 💛 💚 🩵 💜 🤍 🖤 💖 💕 💗 💔 🔥 🌸 ✨',
  '😂 😭 🥹 🤣 😍 🥰 😌 🙃 😁 😊 😎 😅 🤔 😴 🫠 🤩',
  '👀 🫶 👏 🙌 👍 👎 🤝 ✌️ 😳 😈 💀 🥳 😇 😮 😔 😤',
  '☀️ 🌙 ☁️ 🌈 ⭐ 🍃 ☕ 🍵 🍓 🥐 🍙 🎂 🍕 🎮 🎧 🎨',
  '💯 🎉 ✅ ❌ 💬 🚀 🌟 💫 👋 🙏 😏 😋 🥺 😘 🤭 😵‍💫',
]
  .join(' ')
  .split(' ')
export function EmojiGrid({ pick, stickers = false }: { pick: (val: string) => void; stickers?: boolean }) {
  if (stickers)
    return (
      <div className="sticker-grid">
        {Array.from({ length: 16 }, (_, i) => (
          <button key={i} title={'Meow ' + (i + 1)} onClick={() => pick(':meow' + (i + 1) + ':')}>
            <img src={'/art/' + (i + 1) + '.webp'} alt={'Meow ' + (i + 1)} />
          </button>
        ))}
      </div>
    )
  return (
    <div className="emoji-grid">
      {emojis.map((e) => (
        <button key={e} onClick={() => pick(e)}>
          {glyphsFor(e)}
        </button>
      ))}
    </div>
  )
}

function Typing({ id }: { id: string }) {
  const { users } = useApp()
  const [active, set] = useState<string[]>([])
  useEffect(() => {
    const timers: Record<string, number> = {}
    function onTyping({ channelId, userId, active }: { channelId: string; userId: string; active: boolean }) {
      if (id !== channelId) return
      const remove = () => set((prev) => prev.filter((u) => u !== userId))
      clearTimeout(timers[userId])
      if (!active) return remove()
      set((prev) => (prev.includes(userId) ? prev : [...prev, userId]))
      timers[userId] = window.setTimeout(remove, 4000)
    }
    socket.on('typing', onTyping)
    return () => {
      socket.off('typing', onTyping)
      Object.values(timers).forEach(clearTimeout)
    }
  }, [id])
  if (!active.length) return null
  return (
    <div className="typing" aria-live="polite">
      <i />
      <i />
      <i />
      {active.length > 2 ? 'Several people' : active.map((u) => users[u]?.name).join(' and ')}{' '}
      {active.length > 1 ? 'are' : 'is'} typing…
    </div>
  )
}
export function Composer({
  reply,
  cancel,
  dropped,
  editLast,
}: {
  reply?: Message
  cancel: () => void
  dropped: File[]
  editLast: () => void
}) {
  const { users, channel, dmUser, run, notify, members, me, data } = useApp()
  const key = 'draft-' + me.id + '-' + channel.id
  const [text, update] = useState<string>(() => sessionStorage[key] || '')
  const [picker, pick] = useState('')
  const [files, attach] = useState<File[]>([])
  const [busy, setBusy] = useState(false)
  const input = useRef<HTMLTextAreaElement>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const timer = useRef<number>(undefined)
  const bar = useRef<HTMLDivElement>(null)
  const [range, setRange] = useState([0, 0])
  const [start, end] = range
  const [highlighted, highlight] = useState(0)
  const [dismissed, dismiss] = useState(false)
  const [focused, focus] = useState(false)
  const query = !picker && !dismissed && focused && start === end &&
    text.slice(0, start).match(/(?:^|\s)([@#])([\p{L}\p{N}_-]*)$/u)
  const search = query ? query[2].toLowerCase() : ''
  const matches = !query ? [] : query[1] === '@'
    ? members.filter(u => u.id !== me.id && [userTag(u), u.name.replaceAll(' ', '')]
      .some(name => name.toLowerCase().includes(search)))
      .map(u => ({id: u.id, name: u.name, tag: '@' + userTag(u), user: u})).slice(0, 6)
    : data.channels.filter(c => channel.serverId && c.serverId === channel.serverId &&
      c.type === 'text' && /^[\p{L}\p{N}_-]+$/u.test(channelTag(c.name)) && channelTag(c.name).toLowerCase().includes(search))
      .map(c => ({id: c.id, name: c.name, tag: '#' + channelTag(c.name), user: null})).slice(0, 6)
  const index = highlighted < matches.length ? highlighted : 0
  function caret(el: HTMLTextAreaElement) {
    setRange([el.selectionStart, el.selectionEnd])
    highlight(0)
    dismiss(false)
  }

  useEffect(() => {
    if (reply) input.current?.focus()
  }, [reply])
  useLayoutEffect(() => {
    const el = input.current!
    el.style.height = 'auto'
    el.style.height = el.scrollHeight + 'px'
  }, [text])
  useEffect(() => {
    const close = (e: Event) => {
      if (!bar.current?.contains(e.target as Node)) pick('')
    }
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !(e.target as Element)?.closest('dialog')) pick('')
    }
    document.addEventListener('mousedown', close)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('mousedown', close)
      document.removeEventListener('keydown', escape)
      stopTyping()
    }
  }, [])
  useEffect(() => {
    if (dropped.length) addFiles(dropped)
  }, [dropped])

  function stopTyping() {
    clearTimeout(timer.current)
    if (timer.current) socket.volatile.emit('typing', { channelId: channel.id, active: false })
    timer.current = undefined
  }
  function change(next: string) {
    update(next)
    sessionStorage[key] = next
    if (!next) return stopTyping()
    socket.volatile.emit('typing', { channelId: channel.id, active: true })
    clearTimeout(timer.current)
    timer.current = window.setTimeout(stopTyping, 2400)
  }
  function insert(val: string) {
    const el = input.current!
    const start = el.selectionStart
    const next = text.slice(0, start) + val + text.slice(el.selectionEnd)
    if (next.length <= 4000) change(next)
    pick('')
    el.focus()
    requestAnimationFrame(() => el.setSelectionRange(start + val.length, start + val.length))
  }
  function complete(tag: string) {
    const el = input.current!
    const at = start - search.length - 1
    const after = text.slice(end).replace(/^[\p{L}\p{N}_-]+/u, '')
    const suffix = after.startsWith(' ') ? '' : ' '
    const next = text.slice(0, at) + tag + suffix + after
    if (next.length > 4000) return notify('Messages can have up to 4,000 characters.')
    change(next)
    el.focus()
    const to = at + tag.length + 1
    requestAnimationFrame(() => { el.setSelectionRange(to, to); caret(el) })
  }
  function format(marks: string) {
    const el = input.current!
    const result = formatRange(text, el.selectionStart, el.selectionEnd, marks)
    if (result.text.length > 4000) return notify('Messages can have up to 4,000 characters.')
    change(result.text)
    el.focus()
    requestAnimationFrame(() => {
      el.setSelectionRange(result.start, result.end)
      caret(el)
    })
  }
  function addFiles(items: File[]) {
    if (busy) return
    if (files.length + items.length > 8) return notify('Attach up to 8 files per message.')
    if (items.some((f) => f.size > 12 * 1024 * 1024)) return notify('Each file must be 12 MB or smaller.')
    attach([...files, ...items])
    input.current?.focus()
  }
  async function send(gif?: string | File) {
    if (!gif && !text.trim() && !files.length) {
      input.current?.focus()
      return
    }
    if (busy) return
    stopTyping()
    setBusy(true)
    pick('')
    try {
      const queue = gif instanceof File ? [gif] : gif ? [] : files
      const attachments = []
      for (const file of queue) attachments.push(await upload(file))
      const message = typeof gif === 'string' ? gif : gif ? '' : text
      const r = await run('send', { channelId: channel.id, text: message, attachments, replyTo: reply?.id })
      if (r.ok) {
        if (!gif) {
          change('')
          attach([])
        }
        cancel()
      }
    } catch (err) {
      notify((err as Error).message)
    } finally {
      setBusy(false)
      requestAnimationFrame(() => input.current?.focus())
    }
  }
  return (
    <div ref={bar} className="composer-wrap">
      {picker === 'poll' ? (
        <PollEditor replyTo={reply?.id} close={(sent) => {
          pick('')
          if (sent) cancel()
          requestAnimationFrame(() => input.current?.focus())
        }}/>
      ) : picker === 'GIF' ? (
        <GifPicker
          user={me.id}
          send={send}
          close={() => {
            pick('')
            input.current?.focus()
          }}
        />
      ) : picker ? (
        <section className="floating emoji-popup">
          {picker !== 'Stickers' && <ServerEmojiPicker pick={insert}/>}
          <h3>{picker}</h3>
          <EmojiGrid stickers={picker === 'Stickers'} pick={insert} />
        </section>
      ) : matches.length > 0 ? (
        <div className="floating mentions" role="listbox" aria-label="Mention suggestions" id="mention-list">
          <h3>{query && query[1] === '@' ? 'Members' : 'Text channels'}</h3>
          {matches.map((m, i) => (
            <button key={m.id} role="option" id={'mention-' + i} aria-selected={i === index}
              onMouseDown={e => e.preventDefault()} onClick={() => complete(m.tag)}
              onPointerMove={() => highlight(i)}>
              {m.user ? <Avatar user={m.user} size={26} /> : <Hash size={19}/>}
              <span>{m.name}</span><small>{m.tag}</small>
            </button>
          ))}
        </div>
      ) : focused && start !== end && !dismissed && (
        <div className="mc-formats floating" role="toolbar" aria-label="Format selected text">
          {formats.map((item, i) => {
            const Graphic = tools[i]
            return <Icon key={item.label}
              label={item.label + ' (Ctrl+' + ('shift' in item ? 'Shift+' : '') + item.key.toUpperCase() + ')'}
              onMouseDown={e => e.preventDefault()} onClick={() => format(item.marks)}>
              <Graphic size={17}/>
            </Icon>
          })}
        </div>
      )}
      <div className="composer">
        {reply && (
          <div className="replying">
            Replying to{' '}
            <strong style={{ color: users[reply.authorId].color }}>{users[reply.authorId].name}</strong>
            <Icon label="Cancel reply" onClick={cancel}>
              <X size={17} />
            </Icon>
          </div>
        )}
        {files.length > 0 && (
          <div className="attachments">
            {files.map((f, i) => (
              <div key={i}>
                <FileIcon size={17} />
                <span>{f.name}</span>
                <Icon
                  disabled={busy}
                  label="Remove file"
                  onClick={() => attach(files.filter((_, j) => j !== i))}
                >
                  <X size={15} />
                </Icon>
              </div>
            ))}
          </div>
        )}
        <div className="write">
          <input
            hidden
            ref={fileInput}
            type="file"
            multiple
            onChange={(e) => {
              addFiles(Array.from(e.target.files || []))
              e.target.value = ''
            }}
          />
          <Icon
            disabled={busy}
            label="Attach files"
            className="attach"
            onClick={() => fileInput.current?.click()}
          >
            <CirclePlus size={24} strokeWidth={2.2} />
          </Icon>
          <Icon disabled={busy} className="poll-icon" label="Create a poll" onClick={() => pick('poll')}>
            <BarChart3 size={21}/>
          </Icon>
          <textarea
            rows={1}
            disabled={busy}
            aria-label="Message"
            aria-autocomplete="list"
            aria-controls={matches.length ? 'mention-list' : undefined}
            aria-activedescendant={matches.length ? 'mention-' + index : undefined}
            value={text}
            maxLength={4000}
            placeholder={busy ? 'Sending…' : channel.parentId ? 'Reply…' : 'Message ' + (dmUser ? '@' + dmUser.name : channel.type === 'dm' ? channel.name : '#' + channel.name)}
            ref={input}
            onChange={e => { change(e.target.value); caret(e.target) }}
            onSelect={e => caret(e.currentTarget)}
            onFocus={e => {focus(true); caret(e.target)}}
            onBlur={() => focus(false)}
            onPaste={(e) => {
              if (e.clipboardData.files.length) {
                e.preventDefault()
                addFiles(Array.from(e.clipboardData.files))
              }
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return
              if ((e.ctrlKey || e.metaKey) && !e.altKey) {
                const formatKey = formats.find(f => f.key === e.key.toLowerCase() && ('shift' in f) === e.shiftKey)
                if (formatKey) {
                  e.preventDefault()
                  format(formatKey.marks)
                  return
                }
              }
              if (matches.length && !e.shiftKey && ['ArrowUp','ArrowDown','Tab','Enter'].includes(e.key)) {
                e.preventDefault()
                if (e.key === 'Tab' || e.key === 'Enter') complete(matches[index].tag)
                else {
                  const next = (index + matches.length + (e.key === 'ArrowUp' ? -1 : 1)) % matches.length
                  highlight(next)
                  document.getElementById('mention-' + next)?.scrollIntoView({block: 'nearest'})
                }
                return
              }
              if (e.key === 'Escape' && (matches.length || start !== end)) {
                e.preventDefault()
                dismiss(true)
                return
              }
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                send()
              }
              if (e.key === 'Escape') {
                if (!picker) cancel()
                pick('')
              }
              if (e.key === 'ArrowUp' && !text && !reply) {
                e.preventDefault()
                editLast()
              }
            }}
          />
          <Icon
            label="GIFs"
            className={picker === 'GIF' ? 'active' : ''}
            disabled={busy}
            aria-expanded={picker === 'GIF'}
            onClick={() => pick(picker === 'GIF' ? '' : 'GIF')}
          >
            <span className="gif-badge">GIF</span>
          </Icon>
          <Icon
            label="Stickers"
            className={picker === 'Stickers' ? 'active' : ''}
            onClick={() => pick(picker === 'Stickers' ? '' : 'Stickers')}
          >
            <Sticker size={22} />
          </Icon>
          <Icon
            label="Emoji"
            className={picker === 'Emoji' ? 'active' : ''}
            onClick={() => pick(picker === 'Emoji' ? '' : 'Emoji')}
          >
            <Smile size={23} />
          </Icon>
          <span className="divider" />
          <Icon label="Send message" className="send" disabled={busy} onClick={() => send()}>
            <Send size={21} strokeWidth={2.2} />
          </Icon>
        </div>
      </div>
      <Typing id={channel.id} />
      {text.length > 3750 && <small className="limit">{4000 - text.length} characters left</small>}
    </div>
  )
}
