import { useEffect, useRef, useState, type FormEvent } from 'react'
import { ImagePlus, Smile, Trash2, X } from 'lucide-react'
import { upload, useApp } from '../model'
import './custom.css'

export type ServerEmoji = { id:string; name:string; url:string }
const types = ['image/png','image/jpeg','image/webp','image/gif']
const stickers = /^meow([1-9]|1[0-6])$/i
const validName = /^[a-z0-9_]{2,32}$/i

export function CustomEmoji({code}:{code:string}) {
  const {server} = useApp()
  const name=code.slice(1,-1).toLowerCase()
  const builtIn=stickers.exec(name)
  if (builtIn) return <img className="sticker" src={'/art/'+builtIn[1]+'.webp'} alt={code}/>
  const emoji=server?.emojis?.find(e=>e.name===name)
  return emoji ? <img className="custom-emoji" loading="lazy" src={emoji.url} alt={code} title={code}/> : <>{code}</>
}

export function ServerEmojiPicker({pick}:{pick:(value:string)=>void}) {
  const {server}=useApp()
  if (!server?.emojis?.length) return null
  return <section className="server-emoji-picker">
    <h3>{server.name}</h3>
    <div className="emoji-grid">
      {server.emojis.map(emoji=>{
        const code = ':'+emoji.name+':'
        return <button type="button" key={emoji.id} title={code} onClick={()=>pick(code)}>
          <img loading="lazy" src={emoji.url} alt={code}/>
        </button>
      })}
    </div>
  </section>
}

export function EmojiManager() {
  const {server,me,run,notify}=useApp()
  const [file,setFile]=useState<File>()
  const [preview,setPreview]=useState('')
  const [ready,setReady]=useState(false)
  const [name,setName]=useState('')
  const [busy,setBusy]=useState(false)
  const [confirm,setConfirm]=useState('')
  const picker=useRef<HTMLInputElement>(null)
  useEffect(()=>{
    if (!file) { setPreview(''); return }
    const src=URL.createObjectURL(file)
    setPreview(src)
    return ()=>URL.revokeObjectURL(src)
  },[file])
  if (!server || server.ownerId!==me.id) return null
  const serverId=server.id, emojis=server.emojis ?? []
  const code = name.trim().toLowerCase()
  const error = !validName.test(code) ? 'Use 2–32 letters, numbers or underscores.' :
    stickers.test(code) ? 'That name belongs to a built-in sticker.' :
    emojis.some(e=>e.name===code) ? 'That name is already in use.' : ''
  function reset(){
    setFile(undefined)
    setName('')
    setReady(false)
  }
  function choose(image?:File){
    if (!image) return
    reset()
    setConfirm('')
    if (!types.includes(image.type) || !image.size || image.size>1024*1024) {
      notify('Choose a PNG, JPEG, WebP or GIF image up to 1 MiB.')
      return
    }
    setName(image.name.replace(/\.[^.]+$/,'').toLowerCase().replace(/[^a-z0-9_]+/g,'_').slice(0,32))
    setFile(image)
  }
  async function save(e:FormEvent<HTMLFormElement>){
    e.preventDefault()
    if (!file || error || busy || !ready) return
    setBusy(true)
    try {
      const image=await upload(file)
      if ((await run('addEmoji',{serverId,name:code,url:image.url})).ok) reset()
    } catch (err) { notify((err as Error).message) }
    finally { setBusy(false) }
  }
  async function remove(id:string){
    setBusy(true)
    try { if ((await run('removeEmoji',{serverId,id})).ok) setConfirm('') }
    finally {setBusy(false)}
  }
  return <section className="emoji-manager" aria-label="Server emoji">
    <div className="custom-heading"><Smile size={19}/><strong>Server emoji</strong><small>{emojis.length} / 50</small></div>
    <p>Members can use these in chat. Choose a PNG, JPEG, WebP or GIF up to 1 MiB.</p>
    {!file && emojis.length<50 && <button className="secondary" disabled={busy} type="button" onClick={()=>picker.current?.click()}>
      <ImagePlus size={17}/>Upload emoji
    </button>}
    <input hidden type="file" ref={picker} accept={types.join(',')} aria-label="Emoji image"
      onChange={e=>{choose(e.target.files?.[0]);e.target.value=''}}/>
    {file && <form onSubmit={save} className="custom-adding">
      <div className="custom-row">
        {preview && <img className="custom-thumb" src={preview} alt="Preview"
          onLoad={()=>setReady(true)} onError={()=>{reset();notify('This image could not be opened.')}}/>}
        <input aria-label="Emoji name" autoFocus value={name} maxLength={32} disabled={busy}
          placeholder="Emoji name" onChange={e=>setName(e.target.value)}/>
        <button type="button" aria-label="Cancel upload" disabled={busy} onClick={reset}><X size={16}/></button>
      </div>
      <small>{error || 'Type :'+code+': or choose it from the emoji picker.'}</small>
      <button className="primary" disabled={!!error||busy||!ready}>{busy?'Uploading…':'Add emoji'}</button>
    </form>}
    {!!emojis.length && <div className="custom-inventory">
      {emojis.map(e=><div className="custom-row" key={e.id}>
        <img className="custom-thumb" src={e.url} alt="" loading="lazy"/>
        <span title={':'+e.name+':'}>:{e.name}:</span>
        {confirm===e.id?<>
          <button type="button" className="custom-remove" disabled={busy} onClick={()=>remove(e.id)}>Remove</button>
          <button type="button" aria-label="Cancel removal" disabled={busy} onClick={()=>setConfirm('')}><X size={16}/></button>
        </>:<button type="button" aria-label={'Remove '+e.name} disabled={busy} onClick={()=>setConfirm(e.id)}>
          <Trash2 size={16}/>
        </button>}
      </div>)}
    </div>}
  </section>
}
