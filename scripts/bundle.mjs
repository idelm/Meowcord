import {build} from 'esbuild'
import {resolve,dirname,parse,join,basename} from 'node:path'
import {fileURLToPath} from 'node:url'
import {mkdirSync,writeFileSync,readFileSync,existsSync,readdirSync} from 'node:fs'
const root = fileURLToPath(new URL('../', import.meta.url))
if (!process.argv[2]) throw new Error('Pass a separate output directory for the portable build')
const out = resolve(process.argv[2], 'server')
if (out.toLowerCase() === resolve(root,'server').toLowerCase()) throw new Error('Keep the original source folder separate')
mkdirSync(out,{recursive:true})
const result = await build({
 absWorkingDir: root,
 entryPoints:['server/index.mjs'],
 outfile:join(out,'index.mjs'),
 bundle:true,
 format:'esm',
 platform:'node',
 target:'node24',
 minify:true,
 legalComments:'linked',
 metafile:true,
 banner:{js:'import { createRequire as createNodeRequire } from "node:module"; const require = createNodeRequire(import.meta.url);'}
})
const packages = new Map()
for (const name of Object.keys(result.metafile.inputs)) {
 const path = resolve(root,name)
 if (!path.includes('node_modules')) continue
 let dir = dirname(path)
 while (dir !== parse(dir).root) {
  const p = join(dir,'package.json')
  if (existsSync(p)) {
   const info = JSON.parse(readFileSync(p,'utf8'))
   if (info.name && info.version) {
    packages.set(info.name+'@'+info.version, {dir,info})
    break
   }
  }
  dir = dirname(dir)
 }
}
let notices = ''
for (const name of [...packages.keys()].sort()) {
 const {dir,info} = packages.get(name)
 const files = readdirSync(dir).filter(file => /^(licen[cs]e|notice|copying)(\..*)?$/i.test(file))
 notices += '\n\n' + '='.repeat(72) + '\n' + name + ' (' + info.license + ')\n\n'
 if (!files.length) {
  console.log('No separate license file found:',name, info.license)
  if (info.author) notices += (typeof info.author === 'string' ? info.author : JSON.stringify(info.author))+'\n'
  notices += 'https://www.npmjs.com/package/'+info.name+'\n'
 }
 for (const file of files) notices += readFileSync(join(dir,file),'utf8').trim()+'\n\n'
}
writeFileSync(join(out,'THIRD-PARTY-NOTICES.txt'), notices.trim()+'\n')
console.log('Server and notices written to',out,'for',packages.size,'packages.')
