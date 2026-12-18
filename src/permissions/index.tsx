import { useState, type FormEvent, type ReactNode } from 'react'
import {
  Ban as BanIcon, Check, CirclePause, Clock3, Crown, FileClock, LockKeyhole,
  Megaphone, Plus, Search, Shield, ShieldCheck, Trash2, UserMinus, Users,
} from 'lucide-react'
import { useApp, type Channel, type Server, type User } from '../model'
import { Avatar } from '../Navigation'
import { hasPermission, isTimedOut, useTimeoutExpiry, type Role, type Grant, type Ban } from './access'
import './permissions.css'

export * from './access'

const grants: [Grant,string,string][] = [
  ['manageMessages','Manage messages','Delete messages from other people and post in read-only channels.'],
  ['manageChannels','Manage channels','Create, edit and delete channels. Only the owner can change access.'],
  ['moderate','Moderate members','Time out, kick and ban members. View bans and moderation history.']
]
const timeOptions = [
  [60,'1 minute'],[300,'5 minutes'],[600,'10 minutes'],[3600,'1 hour'],[86400,'1 day'],[604800,'1 week']
] as const
const palette = ['#ffa4c7','#c6a6ff','#8fbaff','#6bdfd4','#95e299','#ffce80','#ff987c']
const when = (time:number) => new Date(time).toLocaleString(undefined,{dateStyle:'medium',timeStyle:'short'})
const matches = (user:User, search:string) =>
  [user.name,user.username || ''].some(v=>v.toLowerCase().includes(search.trim().toLowerCase().replace(/^@/,'')))
const people = (server:Server, users:Record<string,User>) => server.memberIds.map(id => users[id]).filter(Boolean)
const isMod = (server:Server, id:string) => server.roles?.some(
  role => role.memberIds.includes(id) && role.permissions.includes('moderate'))

function Chip({role}:{role:Role}) {
  return <span className="perm-chip"><i style={{background:role.color}}/>{role.name}</span>
}
export function RoleBadges({userId}:{userId:string}) {
  const {server}=useApp()
  const roles=server?.roles?.filter(r=>r.memberIds.includes(userId))
  return roles?.length ? <div className="perm-badges">{roles.map(r=><Chip key={r.id} role={r}/>)}</div> : null
}

export function ChannelAccessForm({channel,voice}:{channel?:Channel;voice?:boolean}) {
  const {server,me}=useApp()
  const [restricted,setRestricted]=useState(!!channel?.privateRoleIds)
  if (!server || me.id !== server.ownerId) return null
  const roles = server.roles ?? []
  return <fieldset className="perm-access">
    <legend>Channel access</legend>
    <input type="hidden" name="accessControls" value="1"/>
    <label className="perm-tick">
      <LockKeyhole size={17}/>
      <span>Private channel<small>Only you and the roles you select can see this channel.</small></span>
      <input type="checkbox" name="privateChannel" checked={restricted} onChange={e=>setRestricted(e.target.checked)}/>
    </label>
    <div className="perm-access-roles" hidden={!restricted}>
      {roles.length ? roles.map(role=><label key={role.id} className="perm-tick">
        <Chip role={role}/>
        <input type="checkbox" name="privateRoleIds" value={role.id} defaultChecked={channel?.privateRoleIds?.includes(role.id)}/>
      </label>) : <small>Only you have access. Create a role from the server menu to include others.</small>}
    </div>
    {!(voice ?? channel?.type === 'voice') && <label className="perm-tick">
      <Megaphone size={17}/>
      <span>Read-only<small>Only you and roles with Manage messages can post.</small></span>
      <input type="checkbox" name="readOnly" defaultChecked={channel?.readOnly}/>
    </label>}
  </fieldset>
}

function RoleAssignment({role,person,byPerson=false}:{role:Role;person:User;byPerson?:boolean}) {
  const {run,server}=useApp()
  const [pending, setPending]=useState<boolean>()
  const active = role.memberIds.includes(person.id)
  async function update() {
    setPending(!active)
    try { await run('assignRole',{serverId:server?.id,id:role.id,memberId:person.id,enabled:!active}) }
    finally { setPending(undefined) }
  }
  return <label className="perm-tick perm-assign">
    {byPerson ? <Chip role={role}/> : <>
      <Avatar user={person} size={27}/>
      <span>{person.name}{person.username && <small>@{person.username}</small>}</span>
    </>}
    <input type="checkbox" aria-label={'Assign '+role.name+' to '+person.name} checked={pending ?? active}
      disabled={pending!==undefined} onChange={update}/>
  </label>
}

function Filter({value,onChange}:{value:string;onChange:(value:string)=>void}) {
  return <div className="search-input perm-search"><Search size={16}/>
    <input type="search" placeholder="Find a member" aria-label="Find a member" value={value}
      onChange={e=>onChange(e.target.value)}/>
  </div>
}
function Confirm({children,busy,label,cancel,confirm,destructive=true}:{
  children:ReactNode; busy:boolean; label:string; cancel:()=>void; confirm:()=>void; destructive?:boolean
}) {
  return <div className="perm-confirm">
    {children}
    <div className="perm-actions">
      <button type="button" disabled={busy} className="secondary" onClick={cancel}>Cancel</button>
      <button type="button" disabled={busy} className={'primary'+(destructive?' destructive':'')} onClick={confirm}>{label}</button>
    </div>
  </div>
}

function RoleEditor({role,select,server,assigning}:{
  role?:Role; select:(id:string,assigning?:boolean)=>void; server:Server; assigning:boolean
}) {
  const {run,users}=useApp()
  const [name,setName] = useState(role?.name ?? '')
  const [color,setColor] = useState(role?.color ?? palette[1])
  const [pending,setPending] = useState(false)
  const [deleting,setDeleting] = useState(false)
  const [search,setSearch]=useState('')
  const [section,setSection]=useState<'edit'|'members'>(assigning && role ? 'members' : 'edit')
  const members = people(server,users).filter(person=>matches(person,search))
  async function save(e:FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const permissions = new FormData(e.currentTarget).getAll('grants')
    setPending(true)
    try {
      const result = await run('saveRole',{serverId:server.id,id:role?.id,name,color,permissions})
      if (result.ok && result.id) {
        setName(name.trim())
        if (role) setSection('members')
        else select(result.id,true)
      }
    } finally { setPending(false) }
  }
  async function remove() {
    setPending(true)
    try {
      if ((await run('deleteRole',{serverId:server.id,id:role?.id})).ok) select('')
    } finally { setPending(false) }
  }
  return <>
    <div className="perm-head">
      <Shield size={21} color={color} fill={color+'20'}/>
      <strong>{role?.name ?? 'New role'}</strong>
      {role && <button type="button" className="perm-remove" title="Delete role" aria-label="Delete role"
        onClick={()=>setDeleting(true)}><Trash2 size={16}/></button>}
    </div>
    {deleting && <Confirm busy={pending} label="Delete role" cancel={()=>setDeleting(false)} confirm={remove}>
      <p>Delete <strong>{role?.name}</strong>? People will lose its permissions. Private rooms will stay private.</p>
    </Confirm>}
    {role && <div className="perm-subtabs">
      <button aria-pressed={section==='edit'} onClick={()=>setSection('edit')}>Permissions</button>
      <button aria-pressed={section==='members'} onClick={()=>setSection('members')}>Members · {role.memberIds.length}</button>
    </div>}
    <form onSubmit={save} hidden={section!=='edit'}>
      <label>Role name
        <input required value={name} maxLength={32} placeholder="e.g. Moderators" onChange={e=>setName(e.target.value)}/>
      </label>
      <div className="perm-swatches">
        {palette.map(c=><button key={c} type="button" aria-pressed={color===c} aria-label={'Role color '+c}
          onClick={()=>setColor(c)} style={{background:c}}>{color===c && <Check size={16}/>}</button>)}
        <input aria-label="Custom role color" type="color" value={color} onChange={e=>setColor(e.target.value)}/>
      </div>
      {grants.map(([id,title,hint])=><label className="perm-tick" key={id}>
        <span>{title}<small>{hint}</small></span>
        <input type="checkbox" name="grants" value={id} defaultChecked={!!role?.permissions.includes(id)}/>
      </label>)}
      <button className="primary" disabled={!name.trim()||pending}>{role?'Save changes':'Create role'}</button>
    </form>
    {role && section==='members' && <>
      <Filter value={search} onChange={setSearch}/>
      {members.map(u=><RoleAssignment key={u.id} role={role} person={u}/>)}
      {!members.length && <p>No matching members.</p>}
    </>}
  </>
}

function Roles({server}:{server:Server}) {
  const roles = server.roles ?? []
  const [{id,assigning},pick] = useState({id:roles[0]?.id ?? '',assigning:false})
  const select = (id:string,assigning=false) => pick({id,assigning})
  const role = roles.find(r=>r.id===id)
  return <div className="perm-grid">
    <div className="perm-rail">
      <button className="perm-add" onClick={()=>select('')} aria-pressed={!role}><Plus size={18}/>New role</button>
      {roles.map(r=><button key={r.id} aria-pressed={role===r} onClick={()=>select(r.id)}>
        <i style={{background:r.color}}/><span>{r.name}</span><small>{r.memberIds.length}</small>
      </button>)}
      {roles.length===0 && <p>Give a group its own color, private channels or moderation tools.</p>}
      {roles.length>1 && <p>The first role assigned to a member in this list sets their name color.</p>}
    </div>
    <div className="perm-detail"><RoleEditor key={role?.id||'new'} role={role} server={server} select={select} assigning={assigning}/></div>
  </div>
}

type Action = 'timeout'|'kick'|'ban'|'clear'
function MemberDetail({server,person}:{server:Server;person:User}) {
  const {me,run}=useApp()
  const [action,setAction] = useState<Action>()
  const [seconds,setSeconds]=useState(600)
  const [reason,setReason]=useState('')
  const [pending,setPending]=useState(false)
  const owner = me.id === server.ownerId
  const timed = isTimedOut(server,person.id)
  useTimeoutExpiry(server,person.id)
  const available = person.id !== me.id && person.id !== server.ownerId && (owner || !isMod(server,person.id))
  const actions = {
    timeout: ['Time out','They can still read messages. Sending, reacting and joining voice will be paused.'],
    clear:['Remove timeout','This member will regain their usual access immediately.'],
    kick:['Kick','This removes the member. They may return with a valid invitation.'],
    ban:['Ban','This removes the member and prevents this account from rejoining until you lift the ban.']
  }
  async function submit() {
    setPending(true)
    try {
      const result=await run('moderateMember',{serverId:server.id,memberId:person.id,reason,
        action:action==='clear'?'timeout':action, seconds:action==='clear'?0:seconds})
      if (result.ok) { setAction(undefined); setReason('') }
    } finally { setPending(false) }
  }
  return <>
    <div className="perm-head">
      <Avatar user={person} size={42} status/>
      <span><strong>{person.name}</strong>{person.username&&<small>@{person.username}</small>}</span>
      {person.id===server.ownerId && <Crown size={18} color="#ffce80"/>}
    </div>
    {timed && <p className="notice">Timed out until {when(server.timeouts![person.id])}</p>}
    {owner ? <>
      <h3>Roles</h3>
      {server.roles?.length ? server.roles.map(role=><RoleAssignment key={role.id} person={person} role={role} byPerson/>)
        : <p>Create a role in Roles to assign it here.</p>}
    </> : <RoleBadges userId={person.id}/>}
    {available && <>
      <h3>Moderation</h3>
      {!action ? <div className="perm-buttons">
        <button onClick={()=>setAction(timed?'clear':'timeout')}>
          <CirclePause size={17}/>{timed?'Remove timeout':'Time out'}
        </button>
        <button onClick={()=>setAction('kick')}><UserMinus size={17}/>Kick</button>
        <button onClick={()=>setAction('ban')}><BanIcon size={17}/>Ban</button>
      </div> : <Confirm label={actions[action][0]} busy={pending} confirm={submit}
        cancel={()=>{setAction(undefined);setReason('')}} destructive={action!=='clear'}>
        <p><strong>{actions[action][0]} {person.name}?</strong> {actions[action][1]}</p>
        {action==='timeout' && <select aria-label="Timeout length" value={seconds} onChange={e=>setSeconds(Number(e.target.value))}>
          {timeOptions.map(([duration,label])=><option key={duration} value={duration}>{label}</option>)}
        </select>}
        <input aria-label="Reason" placeholder="Reason for the log (optional)" value={reason} maxLength={240}
          onChange={e=>setReason(e.target.value)}/>
      </Confirm>}
    </>}
    {!available && !owner && <p>You can only moderate regular members.</p>}
  </>
}
function MemberList({server}:{server:Server}) {
  const {users,me}=useApp()
  const [search,setSearch]=useState('')
  const [selected,setSelected]=useState('')
  const list = people(server,users).filter(person=>matches(person,search))
  const person = list.find(u=>u.id===selected) ?? list.find(u=>u.id!==me.id && u.id!==server.ownerId) ?? list[0]
  return <div className="perm-grid">
    <div className="perm-rail">
      <Filter value={search} onChange={setSearch}/>
      {list.map(u=><button key={u.id} aria-pressed={u.id===person?.id} onClick={()=>setSelected(u.id)}>
        <Avatar user={u} size={26}/><span>{u.name}</span>
        {u.id===server.ownerId ? <Crown size={15} color="#ffce80"/> : isTimedOut(server,u.id) ? <Clock3 size={15}/> : null}
      </button>)}
    </div>
    <div className="perm-detail">
      {person?<MemberDetail key={person.id} server={server} person={person}/>:<p>No matching members.</p>}
    </div>
  </div>
}

function BanRow({server,ban}:{server:Server;ban:Ban}) {
  const {run}=useApp()
  const [busy,setBusy]=useState(false)
  const [confirm,setConfirm]=useState(false)
  return <div className="perm-log">
    <div className="perm-head">
      <BanIcon size={17}/><span><strong>{ban.name}</strong>{ban.username && ' @'+ban.username}</span>
      <small>{when(ban.at)}</small>
    </div>
    {ban.reason && <p>{ban.reason}</p>}
    {!confirm ? <button className="secondary" onClick={()=>setConfirm(true)}>Unban</button>
      : <Confirm busy={busy} label="Unban" destructive={false} cancel={()=>setConfirm(false)} confirm={async()=>{
        setBusy(true)
        try { await run('moderateMember',{serverId:server.id,memberId:ban.id,action:'unban'}) }
        finally {setBusy(false)}
      }}><p>Allow {ban.name} to join again with a valid invitation?</p></Confirm>}
  </div>
}

export function PermissionsPanel() {
  const {me,server}=useApp()
  const owner = server?.ownerId === me.id
  const [tab,setTab] = useState(owner ? 'Roles' : 'Members')
  if (!server || !hasPermission(server,me.id,'moderate')) return <p>You no longer have access to these settings.</p>
  const tabs = [
    {name:'Roles',Icon:ShieldCheck}, {name:'Members',Icon:Users}, {name:'Bans',Icon:BanIcon}, {name:'Activity',Icon:FileClock}
  ]
  return <section className="perm-panel">
    <div className="tabs perm-tabs">
      {tabs.filter(t=>t.name!=='Roles'||owner).map(({name,Icon})=>
        <button key={name} aria-pressed={tab===name} onClick={()=>setTab(name)}><Icon/>{name}</button>)}
    </div>
    {tab==='Roles' && owner && <Roles server={server}/>}
    {tab==='Members' && <MemberList server={server}/>}
    {tab==='Bans' && (server.bans?.length ? server.bans.map(b=><BanRow key={b.id} server={server} ban={b}/>) :
      <div className="empty"><Shield size={30}/>No banned members.</div>)}
    {tab==='Activity' && (server.audit?.length ? <>
      <h3>Recent role and moderation changes</h3>
      {server.audit.map(row=><div className="perm-log" key={row.id}>
        <div className="perm-head"><span><strong>{row.action}</strong> · {row.target}</span><small>{when(row.at)}</small></div>
        <small>By {row.actor}</small>
        {row.reason && <p>{row.reason}</p>}
      </div>)}
    </> : <div className="empty"><FileClock size={30}/>Role and moderation changes will appear here.</div>)}
  </section>
}
