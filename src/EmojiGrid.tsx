import { useState } from 'react'
import { Search, Smile, Hand, PawPrint, Apple, Car, Volleyball, Lightbulb, Heart, Flag, Clock } from 'lucide-react'
import list from './emoji.json'
import { glyphsFor } from './Glyphs'
import { useApp } from './model'
import './unicode.css'

const categories = ['Smileys & emotion','People & body','','Animals & nature','Food & drink','Travel & places','Activities','Objects','Symbols','Flags']
const icons = [Smile, Hand, null, PawPrint, Apple, Car, Volleyball, Lightbulb, Heart, Flag]
const tones = ['Default','Light','Medium-light','Medium','Medium-dark','Dark']
type Row = typeof list[number]
const aliases = new Map([['uk','gb'],['usa','us'],['britain','gb'],['united states of america','us']])

function searchEmoji(term: string) {
  const country = term.replace(/^flag\s+|\s+flag$/g,'')
  const code = aliases.get(country) || country
  const words = term.split(/\s+/)
  const exact:Row[] = []
  const results:Row[] = []
  for(const row of list) {
    const flag = row.g===9 && row.t.toLowerCase()===code+' flag'
    if(flag || row.n.toLowerCase()===term || row.e===term || row.s.includes(term)) exact.push(row)
    else {
      const haystack = (row.n+' '+row.t+' '+row.e+' '+categories[row.g]).toLowerCase()
      if(words.every(w=>haystack.includes(w))) results.push(row)
    }
  }
  return [...exact,...results]
}

function variantName(emoji:string) {
  const modifiers=emoji.match(/\p{Emoji_Modifier}/gu)
  const names=modifiers?.map(char=>tones[char.codePointAt(0)!-0x1f3fa])
  return names?.join(' + ') || tones[0]
}

export function EmojiGrid({pick, stickers = false}: {pick:(value:string)=>void;stickers?:boolean}) {
  const {me}=useApp()
  const key='meowcord:emoji:'+me.id
  const [query, setQuery] = useState('')
  const [group,setGroup] = useState(0)
  const [tone,setTone] = useState(()=>{
    try {
      const value=Number(localStorage.getItem(key+':tone'))
      return Number.isInteger(value)&&tones[value] ? value : 0
    }catch{return 0}
  })
  const [variant,setVariant] = useState<Row>()
  const [recent]=useState<string[]>(()=>{try{
    const items=JSON.parse(localStorage.getItem(key)||'[]')
    return Array.isArray(items)?items.filter(x=>typeof x==='string').slice(0,32):[]
  }catch{return []}})
  function insert(e:string) {
    try{localStorage.setItem(key,JSON.stringify([e,...recent.filter(v=>v!==e)].slice(0,32)))}catch{}
    pick(e)
  }
  if(stickers) return <div className="sticker-grid">
    {Array.from({length:16},(_,i)=>i+1).filter(i=>i!==2).map(i=>
      <button key={i} title={'Meow '+i} onClick={()=>pick(':meow'+i+':')}>
        <img src={'/art/'+i+'.webp'} alt={'Meow '+i} />
      </button>)}
  </div>
  const term=query.toLowerCase().replace(/[_:]/g,' ').trim()
  const rows=term ? searchEmoji(term) : list.filter(r=>r.g===group)
  const category=(v:number)=>{setVariant(undefined);setGroup(v);setQuery('')}
  const items=variant?[variant.e,...variant.s]:group===-1&&!term?recent:rows.map(r=>r.s.includes(term)?term:r.s[tone-1]||r.e)
  return <section className="unicode-picker">
    <div className="unicode-search"><Search size={16}/><input type="search" autoFocus aria-label="Search emoji"
      placeholder="Search emoji" value={query} onChange={e=>{setQuery(e.target.value);setVariant(undefined)}}
      onKeyDown={e=>{if(e.key==='Enter'&&!e.nativeEvent.isComposing&&items[0]){e.preventDefault();insert(items[0])}}}/>
      <select title="Skin tone" aria-label="Skin tone" value={tone} onChange={e=>{
        setTone(+e.target.value); try{localStorage.setItem(key+':tone',e.target.value)}catch{}
      }}>{tones.map((t,i)=><option key={t} value={i}>{['👋','👋🏻','👋🏼','👋🏽','👋🏾','👋🏿'][i]} {t}</option>)}</select>
    </div>
    <div className="unicode-tabs">
      {!!recent.length&&<button type="button" title="Recently used" aria-pressed={!term&&group===-1} onClick={()=>category(-1)}><Clock size={17}/></button>}
      {icons.map((Icon,i)=>Icon&&<button type="button" key={i} title={categories[i]} aria-label={categories[i]}
        aria-pressed={!term&&group===i} onClick={()=>category(i)}><Icon size={17}/></button>)}
    </div>
    <h3>{variant?<button onClick={()=>setVariant(undefined)}>← {variant.n}</button>:term?'Search results':categories[group]||'Recently used'}</h3>
    {!!items.length?<div className="emoji-grid unicode-results" key={term+group+variant?.e}>
      {items.map((e,i)=>{
        const row=variant||(!term&&group===-1?list.find(r=>r.e===e||r.s.includes(e)):rows[i])
        const label=variant ? variant.n+' · '+variantName(e) : row?.n||e
        const options=!variant && !!row?.s.length
        return <button type="button" key={i} aria-label={label} title={label+(options?' · Right-click for variants':'')}
          onContextMenu={ev=>{if(options){ev.preventDefault();setVariant(row)}}}
          onClick={()=>insert(e)}>{glyphsFor(e)}</button>
      })}
    </div>:<p>No emoji found.</p>}
  </section>
}
