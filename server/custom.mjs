import { randomUUID } from 'node:crypto'

// Only use uploads owned by the authenticated member. The server detects
// media types from file bytes, so an extension or client MIME cannot grant access.
export function registerCustom({on,store,owner,check,string,uploaded,discardUnused}) {
  on('addEmoji',({serverId,name,url})=>{
    const server = owner(serverId)
    const emojis = server.emojis ?? []
    check(emojis.length < 50,'This server already has 50 emoji.')
    const code = string(name,32).toLowerCase()
    check(/^[a-z0-9_]{2,32}$/.test(code),'Use 2 to 32 letters, numbers or underscores.')
    check(!/^meow(?:[1-9]|1[0-6])$/.test(code),'That name belongs to a built-in sticker.')
    check(!emojis.some(e=>e.name===code),'That emoji name is already in use.')
    const file = uploaded(url)
    check(['image/png','image/jpeg','image/webp','image/gif'].includes(file.type),
      'Choose a PNG, JPEG, WebP or GIF image.')
    check(file.size > 0 && file.size <= 1024*1024,'Use an image up to 1 MiB.')
    const emoji = {id:randomUUID(),name:code,url:file.url}
    store.save(['servers',{...server,emojis:[...emojis,emoji]}])
    return {id:emoji.id}
  })
  on('removeEmoji',({serverId,id})=>{
    const server = owner(serverId)
    const emoji = server.emojis?.find(e=>e.id===id)
    check(emoji,'This emoji is no longer available.')
    store.save(['servers',{...server,emojis:server.emojis.filter(e=>e!==emoji)}])
    discardUnused([emoji.url])
  })
}
