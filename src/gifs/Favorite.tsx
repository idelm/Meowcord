import {Heart} from 'lucide-react'
import {useApp} from '../model'
import {favorites,type Choice} from './collection'

export function useFavorites() {
  const {me,data,run,notify}=useApp()
  const key='meowcord:gifs:'+me.id
  const old=favorites(key)
  const saved=[...(data.gifFavorites||[]),...old.filter(i=>!data.gifFavorites?.some(f=>f.url===i.url))]
  async function toggle(item:Choice) {
    const active=saved.some(f=>f.url===item.url)
    if(!active&&saved.length>=100)return notify('Remove a favorite before adding another.')
    const local=old.filter(f=>f.url!==item.url)
    if(data.gifFavorites) {
      const result=await run('favoriteGif',{...item,title:item.title.slice(0,160),saved:!active})
      if(!result.ok)return
    } else if(!active) local.unshift(item)
    try{localStorage.setItem(key,JSON.stringify(local))}catch{if(!data.gifFavorites)return notify('Couldn’t save favorites on this device.')}
    notify(active?'Removed from GIF favorites':'Added to GIF favorites')
  }
  return {saved,toggle}
}

export function Favorite({url,title}:{url:string;title:string}){
  const {saved,toggle}=useFavorites()
  const active=saved.some(item=>item.url===url)
  const label=active?'Remove from GIF favorites':'Add to GIF favorites'
  return <button className="chat-favorite" type="button" aria-pressed={active} aria-label={label} title={label}
    onClick={()=>void toggle({url,title})}><Heart size={17} fill={active?'currentColor':'none'}/></button>
}
