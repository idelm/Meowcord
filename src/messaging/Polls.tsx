import { useEffect, useRef, useState, type FormEvent } from 'react'
import { BarChart3, Check, Circle, CircleCheck, Clock, Plus, Square, SquareCheck, X } from 'lucide-react'
import { Icon } from '../Navigation'
import { glyphsFor } from '../Glyphs'
import { useApp, type Message } from '../model'

export type Poll = {
  multiple: boolean
  endsAt: number
  answers: { label: string; voters: string[] }[]
}

export function PollEditor({close, replyTo}: {close: (sent?: boolean) => void; replyTo?: string}) {
  const {channel, run} = useApp()
  const modal = useRef<HTMLDialogElement>(null)
  const [answers, setAnswers] = useState(['', ''])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    const dialog = modal.current!
    dialog.showModal()
    dialog.querySelector('input')?.focus()
    return () => dialog.close()
  }, [])
  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const fields = new FormData(event.currentTarget)
    const options = answers.map(label => label.trim())
    if (new Set(options.map(label => label.toLowerCase())).size < answers.length)
      return setError('Give each answer a different name.')
    setBusy(true)
    const result = await run('createPoll', {channelId: channel.id, question: fields.get('question'),
      options, hours: Number(fields.get('hours')), multiple: fields.has('multiple'), replyTo})
    setBusy(false)
    if (result.ok) close(true)
    else setError(result.error || 'Could not send the poll.')
  }
  return <dialog className="modal poll-modal" ref={modal} aria-labelledby="poll-title"
    onCancel={event => { event.preventDefault(); if (!busy) close() }}>
    <form className="modal-inner" onSubmit={create}>
      <div className="modal-bar">
        <h2 id="poll-title"><BarChart3 size={22}/>Create a poll</h2>
        <Icon label="Close" disabled={busy} onClick={() => close()}><X size={18}/></Icon>
      </div>
      <label>Question
        <input name="question" required pattern=".*\S.*" maxLength={300} placeholder="What should we play tonight?" />
      </label>
      <div className="poll-heading">Answers <span>{answers.length} / 10</span></div>
      {answers.map((answer, index) => <div key={index} className="poll-field">
        <input aria-label={'Answer ' + (index + 1)} required pattern=".*\S.*" maxLength={55}
          placeholder={'Answer ' + (index + 1)} value={answer}
          onChange={e => setAnswers(answers.map((old, i) => i === index ? e.target.value : old))}/>
        {answers.length > 2 && <Icon label={'Remove answer ' + (index + 1)}
          onClick={() => setAnswers(answers.filter((_, i) => index !== i))}><X size={16}/></Icon>}
      </div>)}
      {answers.length < 10 && <button type="button" className="poll-add"
        onClick={() => {
          setAnswers([...answers, ''])
          requestAnimationFrame(() => modal.current?.querySelector<HTMLInputElement>('.poll-field:last-of-type input')?.focus())
        }}><Plus size={16}/>Add an answer</button>}
      <label>Duration
        <select name="hours" defaultValue={24}>
          {[1,4,8,24,72,168].map(h => <option key={h} value={h}>
            {h >= 24 ? String(h / 24) + (h === 24 ? ' day' : ' days') : h + (h === 1 ? ' hour' : ' hours')}
          </option>)}
        </select>
      </label>
      <label className="poll-multi"><input type="checkbox" name="multiple"/>Allow multiple answers</label>
      <small>Everyone in this conversation can see who voted.</small>
      {error && <p role="alert">{error}</p>}
      <button className="primary" disabled={busy}>{busy ? 'Sending…' : 'Send poll'}</button>
    </form>
  </dialog>
}

function remaining(ms: number) {
  if (ms <= 0) return 'Final results'
  if (ms <= 60000) return 'Less than a minute left'
  if (ms <= 3600000) return Math.ceil(ms/60000) + ' min left'
  return Math.ceil(ms/3600000) + ' h left'
}

export function PollCard({message}: {message: Message}) {
  const {me, users, run, canPost, canManageMessages} = useApp()
  const {answers, multiple, endsAt} = message.poll!
  const [now, setNow] = useState(Date.now)
  const [draft, setDraft] = useState<number[] | null>(null)
  const [showVoters, setShowVoters] = useState(false)
  const [ending, setEnding] = useState(false)
  const [busy, setBusy] = useState(false)
  const ended = endsAt <= now || endsAt <= Date.now()
  const total = new Set(answers.flatMap(a => a.voters)).size
  const max = Math.max(...answers.map(a => a.voters.length))
  const initial = answers.flatMap((a, i) => a.voters.includes(me.id) ? [i] : [])
  const choice = ended ? initial : draft ?? initial
  const changed = choice.length !== initial.length || choice.some(i => !initial.includes(i))
  const canEnd = me.id === message.authorId || canManageMessages
  useEffect(() => {
    if (ended) return
    const timer = window.setTimeout(() => setNow(Date.now()), Math.min(60000, Math.max(1, endsAt - Date.now())))
    return () => clearTimeout(timer)
  }, [now, endsAt, ended])

  async function send(end = false) {
    if (busy || ended) return
    setBusy(true)
    const result = await run(end ? 'endPoll' : 'votePoll', {id: message.id, choices: choice})
    if (result.ok) setDraft(null)
    setEnding(false)
    setBusy(false)
  }
  return <section className="poll-card" aria-label="Poll">
    <h3><BarChart3 size={15}/> Poll <span title={new Date(endsAt).toLocaleString()}><Clock size={13}/>{remaining(endsAt - Date.now())}</span></h3>
    <h2>{glyphsFor(message.text)}</h2>
    {!ended && canPost && <p>{multiple ? 'Choose one or more answers' : 'Choose one answer'}</p>}
    {answers.map(({label, voters}, i) => {
      const selected = choice.includes(i)
      const Indicator = multiple ? (selected ? SquareCheck : Square) : (selected ? CircleCheck : Circle)
      const percent = total ? Math.round(100 * voters.length / total) : 0
      const winner = ended && voters.length && voters.length === max
      return <div key={i}>
        <button type="button" className={'poll-option' + (winner ? ' winner' : '')}
          aria-pressed={selected} disabled={busy || ended || !canPost}
          onClick={() => setDraft(selected ? choice.filter(v => v !== i) : multiple ? choice.concat(i) : [i])}>
          <i style={{ width: percent + '%' }}/>
          {ended && winner ? <Check size={18}/> : <Indicator size={17}/>}
          <span>{glyphsFor(label)}</span><b>{voters.length}</b><small>{percent}%</small>
        </button>
        {showVoters && <div className="poll-voters">{voters.map(id => users[id]?.name || 'Former member').join(', ') || 'No votes'}</div>}
      </div>
    })}
    <div className="poll-footer">
      <button onClick={() => setShowVoters(!showVoters)} aria-expanded={showVoters}>
        {showVoters ? 'Hide voters' : total + (total === 1 ? ' voter' : ' voters')}
      </button>
      {!ended && canEnd && (ending ? <>
        <button disabled={busy} onClick={() => setEnding(false)}>Cancel</button>
        <button disabled={busy} className="poll-end" onClick={() => send(true)}>Confirm end</button>
      </> : <button disabled={busy} onClick={() => setEnding(true)}>End poll</button>)}
      {!ending && !ended && canPost && <button className="poll-submit" disabled={!changed || busy}
        onClick={() => send()}>{!initial.length ? 'Vote' : !choice.length ? 'Remove vote' : changed ? 'Update vote' : 'Voted'}</button>}
    </div>
  </section>
}
