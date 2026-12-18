import { useEffect, useRef, useState } from 'react'
import { ArrowUpRight, Heart, ImageOff, Link2, Search, X } from 'lucide-react'
import { bundled, favorites, https, originals, picks, type Choice } from './collection'
import { hasKlipy, klipyMedia, resolveKlipy, searchKlipy } from './klipy'
import './gifs.css'

type Preview = { url: string; video?: boolean }
type Tab = 'Browse' | 'Favorites' | 'KLIPY'
type Props = { user: string; send: (file: File | string) => Promise<void>; close: () => void }

async function previewFor(item: Choice, signal: AbortSignal): Promise<Preview> {
  const local = bundled(item.url)
  if (local) return { url: local }
  const source = item.preview || item.url
  if (!https(source)) throw Error()
  if (hasKlipy && klipyMedia(source)) return { url: source }
  const klipy = await resolveKlipy(source, signal)
  if (klipy) return { url: klipy.preview }
  const response = await fetch('/api/embed?url=' + encodeURIComponent(source), { signal })
  if (!response.ok) throw Error()
  const card = await response.json()
  if (!card.loop || !card.media?.startsWith('/api/embed/media/')) throw Error()
  return { url: card.media, video: card.kind === 'video' }
}

function Tile({
  item,
  saved,
  busy,
  choose,
  toggle,
}: {
  item: Choice
  saved: boolean
  busy: boolean
  choose: () => void
  toggle: () => void
}) {
  const root = useRef<HTMLDivElement>(null)
  const [media, setMedia] = useState<Preview>()
  const [failed, fail] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    // Only request visible GIFs. Opening the picker works without external media.
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return
      observer.disconnect()
      previewFor(item, controller.signal)
        .then(setMedia)
        .catch(() => {
          if (!controller.signal.aborted) fail(true)
        })
    })
    observer.observe(root.current!)
    return () => {
      observer.disconnect()
      controller.abort()
    }
  }, [item.url, item.preview])
  return (
    <div className="gif-result" ref={root}>
      <button
        disabled={busy || failed}
        className="gif-send"
        title={'Send ' + item.title}
        aria-label={'Send ' + item.title}
        onClick={choose}
      >
        {failed ? (
          <span className="gif-failure">
            <ImageOff size={17} />
            Preview unavailable
          </span>
        ) : !media ? (
          <span className="gif-pending">Loading…</span>
        ) : media.video ? (
          <video playsInline muted autoPlay loop src={media.url} onError={() => fail(true)} />
        ) : (
          <img alt="" src={media.url} referrerPolicy="no-referrer" onError={() => fail(true)} />
        )}
        {item.creator && <span className="gif-byline">@{item.creator}</span>}
      </button>
      <button
        type="button"
        className="gif-save"
        title={saved ? 'Remove from favorites' : 'Add to favorites'}
        aria-pressed={saved}
        aria-label={saved ? 'Remove ' + item.title + ' from favorites' : 'Save ' + item.title + ' to favorites'}
        onClick={toggle}
      >
        <Heart size={15} fill={saved ? 'currentColor' : 'none'} />
      </button>
    </div>
  )
}

export function GifPicker({ user, send, close }: Props) {
  const key = 'meowcord:gifs:' + user
  const [saved, save] = useState(() => favorites(key))
  const [tab, setTab] = useState<Tab>('Browse')
  const [query, search] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, announce] = useState('')
  const [remote, results] = useState<Choice[]>([])
  const [loading, load] = useState(false)
  const [remoteError, setRemoteError] = useState('')
  const panel = useRef<HTMLDivElement>(null)
  const term = query.trim()
  const link = /^https?:\/\//i.test(term)
  const validLink = link && https(term)
  const catalog = tab === 'Favorites' ? saved : [...originals, ...picks]
  const words = term.toLowerCase().split(/\s+/)
  const matches = catalog.filter((item) =>
    words.every((w) => (item.title + ' ' + (item.tags || '')).toLowerCase().includes(w)),
  )
  const items: Choice[] = link
    ? validLink
      ? [{ url: term, title: new URL(term).hostname }]
      : []
    : tab === 'KLIPY'
      ? remote
      : matches

  useEffect(() => {
    if (panel.current) panel.current.scrollTop = 0
    announce('')
    setRemoteError('')
    results([])
    if (tab !== 'KLIPY' || link || !hasKlipy) {
      load(false)
      return
    }
    const controller = new AbortController()
    load(true)
    const timer = window.setTimeout(
      async () => {
        try {
          const fetched = await searchKlipy(term, controller.signal)
          if (!controller.signal.aborted) results(fetched.map((item) => ({ ...item, klipy: true })))
        } catch {
          if (!controller.signal.aborted) setRemoteError('Couldn’t load KLIPY. Try the website below.')
        } finally {
          if (!controller.signal.aborted) load(false)
        }
      },
      term ? 450 : 0,
    )
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [tab, term, link])

  function toggle(item: Choice) {
    const active = saved.some((f) => f.url === item.url)
    if (!active && saved.length >= 100) {
      announce('Remove a favorite before adding another.')
      return
    }
    const next = active ? saved.filter((f) => f.url !== item.url) : [item, ...saved]
    save(next)
    try {
      localStorage.setItem(key, JSON.stringify(next))
      announce('')
    } catch {
      announce('Favorites couldn’t be saved on this device.')
    }
  }

  async function choose(item: Choice) {
    if (busy) return
    setBusy(true)
    try {
      const src = bundled(item.url)
      if (src) {
        const response = await fetch(src)
        if (!response.ok) throw Error()
        const file = new File([await response.blob()], 'meowcord-' + item.url.slice(5) + '.gif', {
          type: 'image/gif',
        })
        await send(file)
      } else if (https(item.url)) await send(item.url)
    } catch {
      announce('Couldn’t load that GIF. Please try again.')
    } finally {
      setBusy(false)
    }
  }
  const providerUrl = 'https://klipy.com/search/' + encodeURIComponent(link || !term ? 'cat' : term)
  const heading = link
    ? 'Link preview'
    : tab === 'Favorites'
      ? 'Favorites'
      : tab === 'KLIPY'
        ? term
          ? 'Search KLIPY'
          : 'Trending on KLIPY'
        : term
          ? 'Search results'
          : 'Meowcord cats'
  const empty =
    tab === 'Favorites' && !saved.length
      ? 'Tap a heart to save a GIF here.'
      : link
        ? 'Paste an HTTPS GIF link.'
        : 'No matching GIFs. Try another search.'
  const groups: [string, Choice[]][] =
    tab === 'Browse' && !link && !term
      ? [
          [heading, originals],
          ['Picks from GIPHY', picks],
        ]
      : tab === 'Favorites' && !link
        ? [
            ['Favorites', items.filter((i) => !i.klipy)],
            ['Saved from KLIPY', items.filter((i) => i.klipy)],
          ]
        : [[heading, items]]
  return (
    <section
      className="floating gif-picker"
      aria-label="GIF picker"
      onKeyDown={(e) => {
        if (e.key === 'Escape') close()
      }}
    >
      <header>
        <strong>GIFs</strong>
        <button type="button" className="icon" title="Close" aria-label="Close GIFs" onClick={close}>
          <X size={18} />
        </button>
      </header>
      <label className="gif-search">
        {link ? <Link2 size={17} /> : <Search size={17} />}
        <input
          autoFocus
          type="search"
          aria-label="Search GIFs"
          value={query}
          maxLength={2048}
          placeholder={tab === 'KLIPY' ? 'Search KLIPY' : 'Search GIFs or paste a link'}
          onChange={(e) => search(e.target.value)}
        />
      </label>
      <div className="gif-tabs">
        {(['Browse', 'Favorites', 'KLIPY'] as Tab[]).map((label) =>
          label === 'KLIPY' && !hasKlipy ? null : (
            <button
              key={label}
              type="button"
              aria-pressed={tab === label}
              onClick={() => {
                setTab(label)
                search('')
              }}
            >
              {label === 'Favorites' && <Heart size={13} />}
              {label}
            </button>
          ),
        )}
      </div>
      {tab === 'Browse' && !link && (
        <div className="gif-filters">
          {['Happy', 'Love', 'Laugh', 'Sleep', 'Dance'].map((tag) => (
            <button
              key={tag}
              type="button"
              aria-pressed={term === tag}
              onClick={() => search(term === tag ? '' : tag)}
            >
              {tag}
            </button>
          ))}
        </div>
      )}
      <div className="gif-scroll" ref={panel}>
        {notice && <p role="alert">{notice}</p>}
        {groups.map(
          ([label, choices]) =>
            choices.length > 0 && (
              <div key={label} className="gif-group">
                <h3>{label}</h3>
                <div className={'gif-grid' + (link ? ' gif-single' : '')}>
                  {choices.map((item, i) => (
                    <Tile
                      key={item.url + '-' + i}
                      item={item}
                      busy={busy}
                      saved={saved.some((f) => f.url === item.url)}
                      choose={() => choose(item)}
                      toggle={() => toggle(item)}
                    />
                  ))}
                </div>
              </div>
            ),
        )}
        {!items.length && <p role="status">{loading ? 'Finding GIFs…' : remoteError || empty}</p>}
        {validLink && (
          <button className="gif-link" disabled={busy} onClick={() => choose(items[0])}>
            Send link
          </button>
        )}
      </div>
      <footer>
        <span>
          {link ? 'Tap the preview to send' : tab === 'KLIPY' ? 'Powered by KLIPY' : 'Select a GIF to send'}
        </span>
        <a href={providerUrl} target="_blank" rel="noreferrer noopener">
          Search KLIPY
          <ArrowUpRight size={13} />
        </a>
      </footer>
    </section>
  )
}
