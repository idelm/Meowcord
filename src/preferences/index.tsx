import {useEffect, useLayoutEffect, useState, useSyncExternalStore} from 'react'
import {Bell, Check, Monitor, Moon, RotateCcw, Sun} from 'lucide-react'
import {useApp} from '../model'
import './preferences.css'

type Appearance = 'dark' | 'light' | 'system'
type Settings = {
  theme: Appearance
  compact: boolean
  fontSize: number | null
  reduced: boolean
  desktop: boolean
  mentionsOnly: boolean
}

const key = (id: string) => 'meowcord-v2:' + id + ':preferences'
const changed = 'meowcord-preferences-changed'
const temporary = new Map<string, string>()
function raw(id: string) {
  if (temporary.has(id)) return temporary.get(id)!
  try { return localStorage.getItem(key(id)) || '' }
  catch { return '' }
}
function parse(value: string): Settings {
  let saved: Partial<Settings> = {}
  try { saved = JSON.parse(value || '{}') || {} } catch { /* Discard invalid preferences. */ }
  const size = saved.fontSize
  return {
    theme: saved.theme === 'light' || saved.theme === 'system' ? saved.theme : 'dark',
    compact: saved.compact === true,
    fontSize: typeof size === 'number' && Number.isInteger(size) && size >= 12 && size <= 22 ? size : null,
    reduced: typeof saved.reduced === 'boolean' ? saved.reduced : matchMedia('(prefers-reduced-motion: reduce)').matches,
    desktop: saved.desktop === true,
    mentionsOnly: saved.mentionsOnly === true,
  }
}
function subscribe(update: () => void) {
  window.addEventListener('storage', update)
  window.addEventListener(changed, update)
  return () => {
    window.removeEventListener('storage', update)
    window.removeEventListener(changed, update)
  }
}
function useSaved(id: string) {
  return parse(useSyncExternalStore(subscribe, () => raw(id)))
}
function access() {
  return 'Notification' in window && window.isSecureContext && typeof Notification.requestPermission === 'function'
    ? Notification.permission : 'unavailable'
}

export function usePreferences(accountId: string) {
  const {theme, compact, reduced, fontSize, desktop, mentionsOnly} = useSaved(accountId)
  useLayoutEffect(() => {
    const root = document.documentElement
    const query = matchMedia('(prefers-color-scheme: light)')
    const apply = () => {
      root.dataset.mcTheme = theme === 'system' ? (query.matches ? 'light' : 'dark') : theme
    }
    apply()
    query.addEventListener('change', apply)
    root.toggleAttribute('data-mc-compact', compact)
    root.toggleAttribute('data-mc-reduced', reduced)
    if (fontSize) {
      root.dataset.mcSize = String(fontSize)
      root.style.setProperty('--mc-size', fontSize + 'px')
    }
    return () => {
      query.removeEventListener('change', apply)
      delete root.dataset.mcTheme
      delete root.dataset.mcSize
      root.removeAttribute('data-mc-compact')
      root.removeAttribute('data-mc-reduced')
      root.style.removeProperty('--mc-size')
    }
  }, [theme, compact, reduced, fontSize])
  return {desktop: desktop && access() === 'granted', mentionsOnly}
}

function Toggle({label, hint, active, disabled, onChange}: {
  label: string; hint?: string; active: boolean; disabled?: boolean; onChange: () => void
}) {
  return <button type="button" className="mc-pref-row" role="switch" aria-label={label}
    aria-checked={active} disabled={disabled} onClick={onChange}>
    <span>{label}{hint && <small>{hint}</small>}</span>
    <i aria-hidden="true"><b>{active && <Check size={11} strokeWidth={3}/>}</b></i>
  </button>
}

const themes = [
  ['dark', 'Dark', Moon], ['light', 'Light', Sun], ['system', 'System', Monitor],
] as const

export function Preferences() {
  const {me} = useApp()
  const settings = useSaved(me.id)
  const [permission, setPermission] = useState(access)
  const [requesting, request] = useState(false)
  const [message, setMessage] = useState('')
  useEffect(() => {
    const refresh = () => setPermission(access())
    window.addEventListener('focus', refresh)
    return () => window.removeEventListener('focus', refresh)
  }, [])
  function save(patch: Partial<Settings>) {
    const value = JSON.stringify({...parse(raw(me.id)), ...patch})
    try {
      localStorage.setItem(key(me.id), value)
      temporary.delete(me.id)
    } catch {
      temporary.set(me.id, value)
    }
    window.dispatchEvent(new Event(changed))
  }
  const enabled = settings.desktop && permission === 'granted'
  async function toggleDesktop() {
    setMessage('')
    if (enabled) return save({desktop:false})
    request(true)
    try {
      const current = access()
      // This is the only permission request, made in response to a click.
      const result = current === 'default' ? await Notification.requestPermission() : current
      setPermission(result)
      save({desktop: result === 'granted'})
      if (result === 'default') setMessage('Permission dismissed. Desktop notifications are off.')
    } catch {
      setMessage('The browser could not enable desktop notifications.')
    } finally { request(false) }
  }
  const blocked = permission === 'denied' || permission === 'unavailable'
  return <section className="mc-prefs" aria-label="Preferences">
    <h3>Appearance</h3>
    <div className="mc-pref-themes" role="group" aria-label="Theme">
      {themes.map(([id,label,Graphic]) =>
        <button key={id} type="button" aria-pressed={settings.theme === id} onClick={() => save({theme:id})}>
          <Graphic size={17}/>{label}
        </button>
      )}
    </div>
    <div className="mc-pref-font">
      <label htmlFor="mc-size">Chat font size</label>
      <output htmlFor="mc-size">{settings.fontSize ? settings.fontSize + ' px' : 'Default'}</output>
      <input type="range" min="12" max="22" step="1" id="mc-size" value={settings.fontSize ?? 16}
        aria-valuetext={settings.fontSize ? settings.fontSize + ' pixels' : 'Default'}
        onChange={e => save({fontSize:e.target.valueAsNumber})}/>
      <div className="mc-pref-sample">The quick brown cat jumps over the moon.</div>
    </div>
    <Toggle label="Compact messages" hint="Smaller avatars and less space between posts."
      active={settings.compact} onChange={() => save({compact: !settings.compact})}/>
    <Toggle label="Reduce motion" hint="Minimize interface animations and transitions."
      active={settings.reduced} onChange={() => save({reduced: !settings.reduced})}/>
    <h3><Bell size={14}/>Notifications</h3>
    <Toggle label="Desktop notifications" active={enabled} onChange={toggleDesktop} disabled={blocked || requesting}
      hint={permission === 'denied' ? 'Blocked by this browser. Allow notifications in site settings.'
        : permission === 'unavailable' ? 'This browser cannot send desktop notifications.'
        : requesting ? 'Waiting for permission…' : 'Show alerts while Meowcord is open in the background.'}/>
    {message && <small role="status">{message}</small>}
    <Toggle label="Mentions and direct messages only" hint="Skip other channel alerts."
      active={settings.mentionsOnly} onChange={() => save({mentionsOnly: !settings.mentionsOnly})}/>
    <footer>
      <small>{temporary.has(me.id) ? 'Storage blocked. Changes last until you reload.' : 'Saved for this account in this browser.'}</small>
      <button type="button" disabled={requesting} onClick={() => {save(parse(''));setMessage('')}}>
        <RotateCcw size={13}/>Reset
      </button>
    </footer>
  </section>
}
