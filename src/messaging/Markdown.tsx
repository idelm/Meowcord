import { Fragment, useState, type ReactNode } from 'react'
import { Copy } from 'lucide-react'
import { glyphsFor } from '../Glyphs'
import { Icon } from '../Navigation'
import { useApp } from '../model'
import { channelTag } from './text'
import { CustomEmoji } from '../custom'

export async function copyText(text: string, notify: (message: string) => void) {
  try {
    await navigator.clipboard.writeText(text)
    notify('Copied to clipboard')
  } catch {
    notify('Clipboard access is unavailable. Select and copy the text instead.')
  }
}

function Spoiler({children}: { children: ReactNode }) {
  const [revealed, reveal] = useState(false)
  return revealed ? <span className="mc-revealed">{children}</span>
    : <button type="button" title="Reveal spoiler" className="mc-spoiler" onClick={() => reveal(true)}>Spoiler</button>
}

function CodeBlock({raw}: {raw: string}) {
  const {notify} = useApp()
  const lang = raw.match(/^([a-z0-9+#.-]{0,24})\n/i)
  const body = raw.slice(lang?.[0].length || 0).replace(/\n$/, '')
  return <div className="mc-code">
    <div>{lang?.[1] || 'Code'}
      <Icon label="Copy code" onClick={() => copyText(body, notify)}><Copy size={14}/></Icon>
    </div>
    <pre><code>{body}</code></pre>
  </div>
}

// Use React text nodes throughout. Untrusted input never becomes markup.
// Match delimiter tokens without backtracking through malformed messages.
const token = /\\[\\`*_~|#>@]|https?:\/\/[^\s<>|`]+|```|`|\|\||\*\*\*|\*\*|__|~~|\*|(?<![\p{L}\p{N}])_|:[a-zA-Z0-9_]{2,32}:|(?<![\p{L}\p{N}_])[@#][\p{L}\p{N}_-]+|^(?:#{1,3}|>|-#|[-+]) /gmu

export function Text({text}: { text: string }) {
  const {users, data, channel, select, show} = useApp()

  function render(input: string, depth = 0): ReactNode {
    if (depth > 6) return glyphsFor(input)
    const nodes: ReactNode[] = []
    // Each recursive call needs an independent cursor.
    const scanner = new RegExp(token.source, token.flags)
    let match: RegExpExecArray | null, at = 0
    while ((match = scanner.exec(input))) {
      const mark = match[0], start = match.index, next = scanner.lastIndex
      if (start > at) nodes.push(<Fragment key={'t'+at}>{glyphsFor(input.slice(at, start))}</Fragment>)
      let node: ReactNode = mark
      if (mark.startsWith('\\')) node = mark.slice(1)
      else if (mark.endsWith(' ')) {
        const newline = input.indexOf('\n', next)
        const end = newline < 0 ? input.length : newline
        const line = render(input.slice(next, end), depth + 1)
        if (mark === '> ') node = <blockquote>{line}</blockquote>
        else if (mark === '-# ') node = <span className="mc-subtext">{line}</span>
        else if (mark.startsWith('#')) node = <span className={'mc-heading mc-h'+(mark.length - 1)}>{line}</span>
        else node = <span className="mc-list">{line}</span>
        scanner.lastIndex = newline < 0 ? end : end + 1
      }
      else if (mark.startsWith('http')) {
        const url = mark.replace(/[.,!?;:]+$/, '')
        const internal = [location.origin, data.publicUrl].some(host => host && url.startsWith(host + '/#message='))
        const target = internal && data.messages.find(m => url.endsWith('/#message=' + encodeURIComponent(m.id)))
        node = target
          ? <button className="mention" onClick={() => select(target.channelId, target.id)}>Jump to message</button>
          : <a href={url} target="_blank" rel="noopener noreferrer">{url}</a>
        scanner.lastIndex = start + url.length
      }
      else if (mark.startsWith(':')) node = <CustomEmoji code={mark}/>
      else if (mark.startsWith('@')) {
        const name = mark.slice(1).toLowerCase()
        const user = Object.values(users).find(u => u.username?.toLowerCase() === name)
          ?? Object.values(users).find(u => u.name.replaceAll(' ', '').toLowerCase() === name)
        if (user) node = <button className="mention" title={'@' + (user.username || user.name)}
          onClick={() => show({kind:'profile',user})}>@{user.name}</button>
      }
      else if (mark.startsWith('#')) {
        const name = mark.slice(1).toLowerCase()
        const room = data.channels.find(c => c.serverId === channel.serverId &&
          c.type === 'text' && channelTag(c.name).toLowerCase() === name)
        if (room) node = <button className="mention" onClick={() => select(room.id)}>#{room.name}</button>
      }
      else {
        const end = input.indexOf(mark, next)
        if (end > next) {
          const raw = input.slice(next, end)
          if (mark === '```') node = <CodeBlock raw={raw}/>
          else if (mark === '`') node = <code>{raw}</code>
          else {
            const inner = render(raw, depth + 1)
            if (mark === '||') node = <Spoiler>{inner}</Spoiler>
            if (mark === '~~') node = <s>{inner}</s>
            if (mark === '__') node = <u>{inner}</u>
            if (mark === '*' || mark === '_') node = <em>{inner}</em>
            if (mark === '**') node = <strong>{inner}</strong>
            if (mark === '***') node = <strong><em>{inner}</em></strong>
          }
          scanner.lastIndex = end + mark.length
        }
      }
      at = scanner.lastIndex
      nodes.push(<Fragment key={start}>{node}</Fragment>)
    }
    if (at < input.length) nodes.push(<Fragment key={'t'+at}>{glyphsFor(input.slice(at))}</Fragment>)
    return nodes
  }
  return render(text)
}
