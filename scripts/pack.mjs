import {readFileSync,writeFileSync,copyFileSync,cpSync,existsSync,mkdirSync,readdirSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {execFileSync} from 'node:child_process'
const root=resolve('.'), dest=resolve('release/Meowcord')
if(process.platform!=='win32'||process.arch!=='x64'||!process.version.startsWith('v24.')) throw Error('Use Node 24 for Windows x64')
if(existsSync(dest)) throw Error('Move the previous release/Meowcord folder aside before packaging again.')
const libraries=['react','react-dom','scheduler','socket.io-client','engine.io-client','engine.io-parser','socket.io-parser','@socket.io/component-emitter','debug','ms','lucide-react','@fontsource-variable/inter','@fontsource-variable/nunito']
let notices='Meowcord | Client software and artwork credits\n\n'
for(const name of libraries){
  const dir=join(root,'node_modules',name)
  const info=JSON.parse(readFileSync(join(dir,'package.json'),'utf8'))
  notices+=name+' '+info.version+'\n\n'
  for(const file of readdirSync(dir).filter(n=>/^licen[sc]e(\..*)?$/i.test(n))) notices+=readFileSync(join(dir,file),'utf8')+'\n'
  notices+='\n\n'
}
notices+=readFileSync(join(root,'public/emoji/LICENSE.txt'),'utf8')
notices+='\n\n'+readFileSync(join(root,'native/EMOJI-LICENSE.txt'),'utf8')
notices+='\n\n'+readFileSync(join(root,'src/flags/LICENSE.md'),'utf8')
writeFileSync(join(root,'CREDITS.txt'),notices)
mkdirSync(join(dest,'runtime'),{recursive:true})
for(const f of ['dist','launcher','docs','README.md','CREDITS.txt','ARTWORK.md','Meowcord.exe'])cpSync(join(root,f),join(dest,f),{recursive:true})
copyFileSync('native/NOTICES.txt',join(dest,'WINDOWS-NOTICES.txt'))
copyFileSync(process.execPath,join(dest,'runtime/node.exe'))
copyFileSync('runtime/Node-LICENSE.txt',join(dest,'runtime/LICENSE.txt'))
execFileSync(process.execPath,['scripts/bundle.mjs',dest],{stdio:'inherit',windowsHide:true})
for(const f of ['cloudflared.exe','cloudflared-LICENSE.txt'])copyFileSync(join(root,'runtime',f),join(dest,'runtime',f))
if(existsSync(join(dest,'data')))throw Error('Unexpected data path')
console.log('Portable files ready.')
