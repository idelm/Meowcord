import {useState,useRef,useEffect} from 'react'
import {ExternalLink,Link2,Play,X} from 'lucide-react'
import {useApp} from './model'
import {hasKlipy,klipyMedia,resolveKlipy} from './gifs/klipy'
import './embeds.css'
import { Favorite } from './gifs/Favorite'
import { isReaction } from './gifs/collection'

type Media = {
  kind:'link'|'image'|'video'|'audio'
  url:string
  site?:string
  media?:string
  title?:string
  thumbnail?:string
  description?:string
  loop?:boolean
}
function player(url:URL) {
  const host=url.hostname.replace(/^(www\.|m\.)/,'')
  const parts=url.pathname.split('/').filter(Boolean)
  if(['youtu.be','youtube.com','youtube-nocookie.com'].includes(host)){
    const id=host==='youtu.be'?parts[0]:['shorts','embed','live'].includes(parts[0])?parts[1]:url.searchParams.get('v')
    if(id&&/^[a-zA-Z0-9_-]{11}$/.test(id))return {site:'YouTube',src:'https://www.youtube-nocookie.com/embed/'+id+'?autoplay=1'}
  }
  if(host==='vimeo.com'&&/^\d+$/.test(parts[0]))return {site:'Vimeo',src:'https://player.vimeo.com/video/'+parts[0]+'?autoplay=1&dnt=1'}
}
function Card({url,onLoad}:{url:URL;onLoad:()=>void}){
  const {show}=useApp()
  const frame=player(url)
  const [playing,play]=useState(false)
  const [hidden,hide]=useState(false)
  const [info,set]=useState<Media>()
  const [noMedia,fail]=useState(false)
  const [thumbError,noThumb]=useState(false)
  const box=useRef<HTMLDivElement>(null)
  const klipy=/^(www\.)?klipy\.com$/i.test(url.hostname)&&url.pathname.startsWith('/gifs/')
  const external=url.href
  useEffect(()=>{
    const target=box.current
    if(!target||hidden)return
    const controller=new AbortController()
    const {signal}=controller
    async function get(){
      let result:Media|undefined
      try {
        if(isReaction(external)){
          const reaction=url.pathname.split('/')[3]
          result={kind:'image',url:external,media:external,site:'nekos.best',loop:true,
            title:reaction[0].toUpperCase()+reaction.slice(1)+' · Anime GIF via nekos.best'}
        }else if(hasKlipy&&klipyMedia(external)){
          result={kind:'image',url:external,media:external,site:'KLIPY'}
        }else if(klipy&&hasKlipy){
          const gif=await resolveKlipy(external,signal)
          if(gif&&klipyMedia(gif.url))result={kind:'image',url:external,media:gif.url,title:gif.title,site:'KLIPY'}
        }
        if(!result) {
          const response=await fetch('/api/embed?url='+encodeURIComponent(external),{signal})
          if(response.ok)result=await response.json()
        }
      }catch{}
      if(signal.aborted)return
      set(result||{kind:'link',url:external})
    }
    const observer=new IntersectionObserver(entries=>{
      if(entries.some(entry=>entry.isIntersecting)){
        observer.disconnect()
        void get()
      }
    },{rootMargin:'250px'})
    observer.observe(target)
    return ()=>{observer.disconnect();controller.abort()}
  },[external,hidden])
  useEffect(()=>{if(info||playing)onLoad()},[info,playing])
  if(hidden)return null
  const site = frame?.site || (klipy?'KLIPY':info?.site||url.hostname.replace(/^www\./,''))
  const title = info?.title || (klipy?'View GIF on KLIPY':frame?'Play on '+site:url.hostname)
  const media = noMedia?undefined:info?.media
  const thumbnail=thumbError?undefined:info?.thumbnail
  const direct = !!media && info?.kind!=='link' && !frame
  const open=()=>show({kind:'photo',file:{url:media!,name:title.slice(0,80),size:0,type:'image/*'}})
  return <div className="link-embed" ref={box}>
    {(info||frame)&&<>
      {direct&&info?.kind==='image'?<button type="button" className="photo" onClick={open} title={title}>
        <img src={media} alt={title} onLoad={onLoad} onError={()=>fail(true)} referrerPolicy="no-referrer"/>
      </button>:direct&&info?.kind==='video'?<video src={media} controls playsInline autoPlay={!!info.loop} loop={!!info.loop}
        muted={!!info.loop} poster={thumbnail} preload="metadata" onLoadedMetadata={onLoad} onError={()=>fail(true)}/>:
        direct&&info?.kind==='audio'?<audio controls preload="none" src={media} onError={()=>fail(true)}/>:
        <section className="link-card">
          <a href={external} rel="noopener noreferrer" target="_blank"><small><Link2 size={14}/>{site} <ExternalLink size={12}/></small>
            <b>{title}</b>
            {info?.description?<p>{info.description}</p>:klipy?<p>Open the original or paste a direct GIF link to play it in chat.</p>:null}
          </a>
          {frame?(playing?<iframe title={title} allow="autoplay; fullscreen; picture-in-picture" allowFullScreen
            sandbox="allow-scripts allow-same-origin allow-presentation" referrerPolicy="strict-origin" src={frame.src} onLoad={onLoad}/>:
            <button className="preview-video" onClick={()=>play(true)} aria-label={'Play '+frame.site+' video'}>
              {thumbnail&&<img src={thumbnail} alt="" onLoad={onLoad} onError={()=>noThumb(true)}/>}
              <span><Play size={22} fill="currentColor"/></span>
            </button>):thumbnail&&<a href={external} target="_blank" rel="noopener noreferrer"><img src={thumbnail} alt="" onLoad={onLoad} onError={()=>noThumb(true)}/></a>}
        </section>}
      {direct&&(info?.loop||/\.gif$/i.test(url.pathname)||klipy||klipyMedia(external))&&<Favorite url={external} title={title}/>}
      <button className="close-embed" title="Hide preview" aria-label="Hide preview" onClick={()=>hide(true)}><X size={15}/></button>
    </>}
  </div>
}
export function Embeds({text,onLoad}:{text:string;onLoad:()=>void}){
  const {showPreviews}=useApp()
  if(!showPreviews)return null
  const links=new Map<string,URL>()
  for(const input of text.replace(/`[^`]*`|<https:\/\/[^>]+>/gi,'').match(/https:\/\/[^\s<>]+/gi)||[]){
    if(links.size>=3)break
    try{
      const link=new URL(input.replace(/[.,!?;:]+$/,''))
      if(link.origin===location.origin||link.hash.startsWith('#invite=')||link.username||link.password||link.port||link.href.length>2048)continue
      links.set(link.href,link)
    }catch{}
  }
  return [...links.values()].map(url=><Card key={url.href} url={url} onLoad={onLoad}/>)
}
