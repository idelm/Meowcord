import { randomBytes } from 'node:crypto'

// A small example community. No messages are posted automatically after creation.
export function seed(meId) {
  const users = [
    [meId, 'Mochi', 1, '#ffa3c7', 'online', '', 'Here for the cats and the company.'],
    [
      'luna',
      'Luna',
      7,
      '#c0a0ff',
      'online',
      'Listening to Lofi Girl',
      'I make playlists for imaginary places.',
    ],
    ['kai', 'Kai', 2, '#87bcff', 'online', 'Playing VALORANT', 'Usually on voice after dinner.'],
    ['miso', 'Miso', 3, '#ffc184', 'online', '', 'Full-time assistant to a tiny orange cat.'],
    ['yuki', 'Yuki', 4, '#ff99bc', 'idle', 'Drawing ✨', 'Illustrator, matcha enthusiast.'],
    ['pixel', 'Pixel', 6, '#79e0b0', 'online', 'Playing Minecraft', 'Ask me about my frog pond.'],
    ['sora', 'Sora', 5, '#8cd6ff', 'dnd', '', 'Working on a new track.'],
    ['bean', 'Bean', 9, '#f5b1e4', 'online', '', 'She / her. Tea and mystery books.'],
    ['nori', 'Nori', 10, '#bba2ff', 'offline', '', 'Night owl.'],
    ['ollie', 'Ollie', 12, '#ffa870', 'offline', '', 'See you at game night!'],
    ['poppy', 'Poppy', 13, '#ffa6cd', 'offline', '', 'Send pictures of your pets.'],
    ['toast', 'Toast', 8, '#ffcf82', 'offline', '', 'Taking a nap.'],
  ].map(([id, name, n, color, status, activity, bio]) => ({
    id,
    name,
    avatar: '/art/' + n + '.webp',
    color,
    status,
    activity,
    bio,
    sample: id !== meId,
  }))
  const all = users.map((u) => u.id)
  const servers = [
    ['cafe', 'The Cat Café', all],
    ['game', 'Pixel Playground', [meId, 'kai', 'pixel', 'ollie', 'sora']],
    ['studio', 'Art Club', [meId, 'yuki', 'luna', 'bean', 'nori']],
    ['music', 'After Hours', [meId, 'sora', 'luna', 'miso']],
    ['leaf', 'Little Garden', [meId, 'pixel', 'nori', 'poppy']],
  ].map(([id, name, memberIds]) => ({
    id,
    name,
    memberIds,
    ownerId: meId,
    icon: id,
    banner: id === 'cafe' ? '/art/banner.webp' : '',
    invite: randomBytes(24).toString('base64url'),
  }))
  const channels = []
  function add(serverId, id, name, topic = '', category = 'Text Channels', type = 'text') {
    channels.push({ serverId, id, name, topic, category, type })
  }
  add('cafe', 'general', 'general', 'A little bit of everything 🐾')
  add('cafe', 'rules', 'rules', 'Our house rules', 'Welcome')
  add('cafe', 'announcements', 'announcements', 'News and upcoming events', 'Welcome')
  add('cafe', 'cat-pics', 'cat-pics', 'All cats welcome')
  add('cafe', 'memes', 'memes', 'Show us what made you laugh')
  add('cafe', 'gaming', 'gaming', 'Find your next party')
  add('cafe', 'art', 'art-corner', 'Work in progress welcome')
  for (const [id, name] of [
    ['lounge', 'Lounge'],
    ['games', 'Gaming'],
    ['chill', 'Study Room'],
  ])
    add('cafe', id, name, '', 'Voice Channels', 'voice')
  for (const [serverId, room, topic] of [
    ['game', 'looking-for-group', 'Meet your next teammates'],
    ['studio', 'sketchbook', 'Share your latest work'],
    ['music', 'playlists', 'What’s on repeat?'],
    ['leaf', 'plant-care', 'Plant questions and advice'],
  ]) {
    add(serverId, serverId + '-general', 'general', topic)
    add(serverId, serverId + '-room', room, topic)
    add(serverId, serverId + '-voice', 'Lounge', '', 'Voice Channels', 'voice')
  }
  for (const member of ['luna', 'kai', 'miso'])
    channels.push({
      id: 'dm-' + member,
      serverId: null,
      type: 'dm',
      name: '',
      topic: '',
      category: '',
      memberIds: [meId, member],
    })

  const messages = []
  const now = Date.now()
  function say(channelId, authorId, text, minutes, props = {}) {
    const id = 'post-' + (messages.length + 1)
    messages.push({
      id,
      channelId,
      authorId,
      text,
      createdAt: now - minutes * 60000,
      reactions: {},
      pinned: false,
      attachments: [],
      ...props,
    })
    return id
  }
  say(
    'rules',
    meId,
    '**Welcome to The Cat Café!** 🐾\nBe kind. Ask before sharing anyone else’s work or photos. Keep private information private, and give everyone room to chat.',
    2200,
    { pinned: true },
  )
  say(
    'announcements',
    meId,
    '**Friday movie night** 🍿\nMeet in Lounge at 8 pm. Vote with a reaction for a cozy mystery 🔎 or a space adventure 🚀',
    1480,
    { pinned: true, reactions: { '🔎': ['miso', 'pixel', 'luna'], '🚀': ['kai', 'yuki'] } },
  )
  say('cat-pics', 'miso', 'Meet Biscuit, our newest intern. He’s still learning the keyboard.', 930, {
    attachments: [{ url: '/art/biscuit.webp', name: 'biscuit.webp', type: 'image/webp', size: 195024 }],
    reactions: { '🥹': ['luna', 'kai', 'miso', 'bean', meId] },
  })
  say(
    'memes',
    'sora',
    'me at 3 am: just one more video\nthe video: a 45 minute documentary on how cats choose a box',
    700,
  )
  say('gaming', 'kai', 'Starting a new survival world this weekend. Who’s in?', 480, {
    reactions: { '🙋': ['pixel', 'ollie'] },
  })
  say(
    'art',
    'yuki',
    'Today’s tiny sketch prompt is **a cat running a bakery**. Any medium, ten minutes. 🍞',
    400,
    { pinned: true },
  )
  say('game-general', 'kai', 'Does anyone want to run a few games before dinner?', 750)
  say('game-room', 'pixel', 'We have space for two on the farm. Bring a watering can 🌱', 400)
  say('studio-general', 'yuki', 'New sketchbook day! What do you all put on the first page?', 90)
  say(
    'studio-room',
    'bean',
    'Been practising drawing with my other hand. Makes it a lot easier to stop overthinking!',
    80,
  )
  say('music-general', 'sora', 'What’s the best song for a rainy train ride?', 500)
  say('music-room', 'luna', 'I’m putting together a late night jazz mix 🎧', 499)
  say('leaf-general', 'pixel', 'My basil finally sprouted 🌱', 280)
  say('leaf-room', 'nori', 'How do you keep a curious kitten out of the herb garden?', 180)
  say('dm-kai', 'kai', 'Saved you a spot on the team! 🎮', 880)
  say('dm-miso', 'miso', 'Biscuit says hi 🐾', 360)
  say('dm-luna', 'luna', 'Want to help me pick a movie for Friday?', 230)
  say('dm-luna', meId, 'Absolutely! I’m voting for a mystery 🔎', 223)
  say('general', meId, 'Welcome in! Grab a drink and make yourself at home. ☕', 1510, { pinned: true })
  say('general', 'bean', 'I made the cinnamon rolls from last week’s recipe and they’re already gone', 1480)
  say('general', 'kai', 'we need a baking channel at this point', 1477)
  say('general', 'luna', 'good morning everyone! how’s your day going? ☀️', 17)
  say('general', 'kai', 'pretty good, just made my second coffee ☕', 15)
  const photo = say('general', 'miso', 'was going to get some work done but someone had other plans 🥹', 12, {
    attachments: [{ url: '/art/biscuit.webp', name: 'biscuit.webp', type: 'image/webp', size: 195024 }],
    reactions: {
      '🩷': ['kai', 'luna', 'sora', 'yuki', 'pixel', 'bean', meId, 'nori'],
      '😭': ['yuki', 'luna', 'kai', 'sora', 'bean'],
      '😻': ['yuki', 'pixel', 'bean'],
    },
  })
  say('general', 'yuki', 'THE LITTLE PAW 😭💕', 9, { replyTo: photo })
  say('general', 'pixel', 'legally you can’t move until he wakes up', 6, {
    reactions: { '😂': ['luna', 'kai', 'bean', 'yuki'] },
  })
  say('general', 'miso', 'guess i’m taking the day off then 😌', 2)
  return { users, servers, channels, messages: messages.sort((a, b) => a.createdAt - b.createdAt) }
}
