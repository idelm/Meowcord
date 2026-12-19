// Only metadata goes through the host. Clients load each reaction directly from its publisher.
const categories = new Set(('angry baka bite bleh blowkiss blush bonk bored carry clap confused cry cuddle dance facepalm feed handhold handshake happy highfive hug kabedon kick kiss lappillow laugh lurk nod nom nope nya pat peck poke pout punch run salute shake shoot shocked shrug sip slap sleep smile smug spin stare tableflip teehee think thumbsup tickle wag wave wink yawn yeet').split(' '))
const aliases = new Map(Object.entries({lol:'laugh', funny:'laugh', lmao:'laugh', love:'hug', sad:'cry', crying:'cry',
  headpat:'pat', hello:'wave', hey:'wave',hi:'wave',yay:'happy',yes:'nod',no:'nope', wow:'shocked',cute:'blush',
  cat:'nya',laughing:'laugh',sleeping:'sleep',dancing:'dance',angry:'angry',mad:'angry',thinking:'think',eating:'nom',
  'head pat':'pat','high five':'highfive','thumbs up':'thumbsup','good night':'sleep','face palm':'facepalm',
  'table flip':'tableflip','blow kiss':'blowkiss',hugs:'hug',hugging:'hug',waving:'wave',smiling:'smile'}))

export function reactionQuery(input, random = Math.random) {
  let query = input.toLowerCase().replace(/\banime\b/g,'').trim()
  const words = query.split(/\s+/)
  let category
  if (!query) category = ['happy','wave','smile','dance','laugh','hug'][Math.floor(random()*6)]
  else {
    const pair = aliases.get(words.slice(-2).join(' '))
    const last = words.at(-1)
    const tag = pair || aliases.get(last) || last
    if (categories.has(tag)) {
      category = tag
      query = words.slice(0,pair ? -2 : -1).join(' ')
    }
  }
  const url = new URL('https://nekos.best/api/v2/' + (query ? 'search' : category))
  url.searchParams.set('amount','10')
  if (query) {
    url.searchParams.set('type','2')
    url.searchParams.set('query',query)
    if(category)url.searchParams.set('category',category)
  }
  return url
}

export function registerGifs(app, auth, get = fetch) {
  const recent = []
  app.get('/api/gifs', async (req,res) => {
    if (!auth.session(req)) return res.sendStatus(401)
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : ''
    if (!q || q.length>80 || /[:\/\\#@?=]/.test(q)) return res.json({items:[]})
    while (recent.length && Date.now()-recent[0]>=5000) recent.shift()
    if (recent.length>=7) return res.sendStatus(429)
    recent.push(Date.now())
    try {
      const response = await get(reactionQuery(q), {redirect:'error',signal:AbortSignal.timeout(7000),
        headers:{'User-Agent':'Meowcord/2.2.0 (https://github.com/idelm/Meowcord)',Accept:'application/json'}})
      if (response.status===404) return res.json({items:[]})
      if (response.status===429) return res.sendStatus(429)
      if (!response.ok) throw Error()
      const data=await response.json()
      if(!Array.isArray(data.results)) throw Error()
      const items=[]
      for (const item of data.results) {
        if (typeof item?.url !== 'string' || !/^https:\/\/nekos\.best\/api\/v2\/[a-z]+\/[0-9a-f-]{36}\.gif$/.test(item.url)) continue
        if (items.some(i=>i.url===item.url)) continue
        const title=typeof item.anime_name==='string' ? item.anime_name.trim().slice(0,120) : ''
        items.push({url:item.url,title:title||'Anime reaction'})
        if (items.length===10) break
      }
      res.json({items})
    } catch {res.status(503).json({error:'Online GIF search is temporarily unavailable.'})}
  })
}
