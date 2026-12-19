import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {spawn} from 'node:child_process'
import {copyFile, mkdir, mkdtemp, rm, access} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {once} from 'node:events'
import {setTimeout as sleep} from 'node:timers/promises'

const work=process.cwd(), here=new URL('.',import.meta.url)
const family='00000000-0000-4000-8000-000000000010'
const names=['Sample A','Sample B','Sample C'], modes=['ok','partial','unknown-pointer','unknown-enter']
const keys=names.map((_,i)=>'00000000-0000-4000-8000-'+String(i+21).padStart(12,'0'))
const app='http://127.0.0.1:32191', api='http://127.0.0.1:32192'
let state, mode, gets, patches, invalid, stage='setup', preflights=0, holdNextRead=false, releaseRead=null
function reset(m){mode=m;gets=0;preflights=0;holdNextRead=false;releaseRead=null;patches=[];invalid=[];state=names.map((name,i)=>({id:keys[i],name,sort_order:i,type:'shopping',family_id:family,reminder_group_id:null,created_at:'2026-01-0'+(3-i)+'T00:00:00Z',shopping_items:[]}))}
function authoritative(){return state.slice().sort((a,b)=>a.sort_order-b.sort_order||b.created_at.localeCompare(a.created_at))}
const http=createServer(async(req,res)=>{
 try {
  const url=new URL(req.url,api), origin=req.headers.origin
  if(origin&&origin!==app){res.writeHead(403).end();return}
  const headers={'access-control-allow-origin':app,'access-control-allow-methods':'GET,PATCH,OPTIONS','access-control-allow-headers':'authorization,apikey,content-type,accept-profile,content-profile,x-client-info,prefer,range,range-unit,accept','cache-control':'no-store','content-type':'application/json'}
  const out=(code,obj)=>{res.writeHead(code,headers).end(obj===undefined?'':JSON.stringify(obj))}
  if(req.method==='OPTIONS'){preflights++;return out(204)}
  if(req.method==='GET'&&url.pathname==='/rest/v1/shopping_lists'){
    if(url.searchParams.get('family_id')!=='eq.'+family)throw Error('scope')
    gets++
    if(holdNextRead){
      holdNextRead=false
      await new Promise(resolve=>{
        const timer=setTimeout(()=>{releaseRead=null;resolve()},3500)
        releaseRead=()=>{clearTimeout(timer);releaseRead=null;resolve()}
      })
    }
    return out(200,authoritative())
  }
  if(req.method==='GET'&&/^\/rest\/v1\/(?:reminder_groups|profiles|family_members|family_memberships|shopping_items)$/.test(url.pathname))return out(200,[])
  if(req.method==='PATCH'&&url.pathname==='/rest/v1/shopping_lists'){
    const key=(url.searchParams.get('id')||'').replace(/^eq\./,'')
    let b='';for await(const part of req){b+=part;if(b.length>512)throw Error('body')}
    const data=JSON.parse(b), row=state.find(r=>r.id===key)
    if(!row||Object.keys(data).join(',')!=='sort_order'||!Number.isInteger(data.sort_order)||data.sort_order<0||data.sort_order>2)throw Error('patch')
    patches.push(key)
    if(key===keys[2]&&mode!=='ok')return out(mode==='partial'?409:503,{code:mode==='partial'?'23505':'QA503',message:'Synthetic write result'})
    row.sort_order=data.sort_order;return out(204)
  }
  invalid.push(req.method+' '+url.pathname);return out(404,{message:'Synthetic route not found'})
 }catch{invalid.push('invalid fixture request');res.writeHead(400).end()}
})
http.on('upgrade',(_r,s)=>s.destroy())
const children=[]
function start(bin,args,options={}){const p=spawn(bin,args,{detached:true,...options});p.on('error',()=>{});children.push(p);return p}
async function until(fn,ms,why){let end=Date.now()+ms;while(Date.now()<end){try{if(await fn())return}catch{}await sleep(100)}throw Error('timed out: '+why)}
function cdpHost(ch){
 let i=0, buffer='', dead=false;const pending=new Map(), events=new Map()
 const die=()=>{if(dead)return;dead=true;for(const f of pending.values())f.reject(Error('browser closed'));pending.clear()}
 ch.on('exit',die);ch.on('error',die)
 ch.stdio[3].on('error',die);ch.stdio[4].setEncoding('utf8')
 ch.stdio[4].on('data',txt=>{buffer+=txt;let n
  while((n=buffer.indexOf('\0'))>=0){const raw=buffer.slice(0,n);buffer=buffer.slice(n+1);if(!raw)continue
    const v=JSON.parse(raw);if(!v.id){events.get(v.sessionId)?.(v.method,v.params);continue}const p=pending.get(v.id);if(!p)continue;pending.delete(v.id);if(v.error)p.reject(Error(v.error.message));else p.resolve(v.result)}
 })
 const send=async function(method,params={},sessionId){if(dead)throw Error('browser closed'); const id=++i
  return new Promise((resolve,reject)=>{const timeout=setTimeout(()=>{pending.delete(id);reject(Error('CDP timeout '+method))},7000)
   pending.set(id,{resolve:x=>{clearTimeout(timeout);resolve(x)},reject:e=>{clearTimeout(timeout);reject(e)}})
   ch.stdio[3].write(JSON.stringify({id,method,params,sessionId})+'\0')
  })
 }
 send.events=events
 return send
}
function check(ok,reason){assert.ok(ok,reason)}
const buttons='Array.from(document.querySelectorAll("button[aria-label$=\' 리마인더 열기\']"))'
const cardNames=buttons+'.map(b=>b.getAttribute("aria-label").replace(/ 리마인더 열기$/,""))'
async function exercise(send,m){
 reset(m);stage=m+':open'
 const mobile=m==='partial', {targetId}=await send('Target.createTarget',{url:'about:blank'})
 try{
  const {sessionId}=await send('Target.attachToTarget',{targetId,flatten:true})
  const cmd=(name,args)=>send(name,args,sessionId)
  const keyEnter=async()=>{
    const key={key:'Enter',code:'Enter',windowsVirtualKeyCode:13,nativeVirtualKeyCode:13,location:0,modifiers:0}
    await cmd('Input.dispatchKeyEvent',{...key,type:'keyDown',text:'\r',unmodifiedText:'\r',autoRepeat:false,isKeypad:false})
    await cmd('Input.dispatchKeyEvent',{...key,type:'keyUp'})
  }
  const evaluate=async expression=>{const r=await cmd('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true})
   if(r.exceptionDetails)throw Error('DOM expression failed');return r.result.value}
  const observed={doc2xx:0,js2xx:0,jsError:0,netFailure:0,runtimeException:0,blocked:0}
  send.events.set(sessionId,(method,p)=>{
    if(method==='Fetch.requestPaused'){
      let ok=false;try{ok=[app,api].includes(new URL(p.request.url).origin)}catch{}
      if(!ok)observed.blocked++
      void cmd(ok?'Fetch.continueRequest':'Fetch.failRequest',ok?{requestId:p.requestId}:{requestId:p.requestId,errorReason:'BlockedByClient'}).catch(()=>{})
    }
    if(method==='Runtime.exceptionThrown')observed.runtimeException++
    if(method==='Network.loadingFailed'&&!p.canceled)observed.netFailure++
    if(method==='Network.responseReceived'&&p.response.url.startsWith(app+'/')){
      const ok=p.response.status>=200&&p.response.status<300
      if(p.type==='Document'&&ok)observed.doc2xx++
      if(p.type==='Script')observed[ok?'js2xx':'jsError']++
    }
  })
  await cmd('Page.enable');await cmd('Network.enable');await cmd('Runtime.enable')
  await cmd('Fetch.enable',{patterns:[{urlPattern:'http://*'},{urlPattern:'https://*'}]})
  await cmd('Network.setBypassServiceWorker',{bypass:true})
  await cmd('Emulation.setDeviceMetricsOverride',{width:mobile?393:850,height:852,deviceScaleFactor:1,mobile})
  if(mobile)await cmd('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:2})
  await cmd('Page.bringToFront')
  const nav=await cmd('Page.navigate',{url:app+'/reorder-proof'})
  if(nav.errorText)throw Error('Chrome navigation '+(/^net::ERR_[A-Z_]+$/.test(nav.errorText)?nav.errorText:'failed'))
  try {
    await until(async()=>JSON.stringify(await evaluate(cardNames))===JSON.stringify(names),30000,'render synthetic cards')
    check(await evaluate('location.origin')===app,'wrong browser origin')
  } catch(error){
    const dom=await evaluate('({fixedOrigin:location.origin==='+JSON.stringify(app)+',renderedShell:!!document.querySelector("[data-testid=reminder-tab-container]"),errorShown:document.body.innerText.includes("목록을 불러오지 못했어요"),cardCount:'+buttons+'.length})').catch(()=>null)
    console.error('synthetic open telemetry '+JSON.stringify({...observed, fixtureGet:gets, preflights, fixtureDenied:invalid.length,dom}))
    throw error
  }
  const points=await evaluate(buttons+'.filter((_b,i)=>i===0||i===2).map(b=>{const r=b.getBoundingClientRect();return {x:r.x+r.width*.35,y:r.y+r.height*.55}})')
  check(points.every(p=>p.x>0&&p.y>0),'card coordinates');const [a,b]=points
  stage=m+':native-drag'
  if(mobile){
    const touch=(type,pt)=>cmd('Input.dispatchTouchEvent',{type,touchPoints:pt?[{...pt,id:1,radiusX:4,radiusY:4}]:[]})
    await touch('touchStart',a);await sleep(420)
    for(let i=1;i<=12;i++){await touch('touchMove',{x:a.x+(b.x-a.x)*i/12,y:a.y+(b.y-a.y)*i/12});await sleep(35)}
    await sleep(150);await touch('touchEnd')
  }else{
    await cmd('Input.dispatchMouseEvent',{type:'mousePressed',...a,button:'left',buttons:1,clickCount:1})
    for(let i=1;i<=12;i++){await cmd('Input.dispatchMouseEvent',{type:'mouseMoved',x:a.x+(b.x-a.x)*i/12,y:a.y+(b.y-a.y)*i/12,buttons:1});await sleep(35)}
    await sleep(150);await cmd('Input.dispatchMouseEvent',{type:'mouseReleased',...b,button:'left',buttons:0,clickCount:1})
  }
  stage=m+':transport';await until(()=>patches.length>=3,6000,'three scoped order writes')
  check(patches.length===3&&new Set(patches).size===3,'once per list')
  const status='document.querySelector("[data-testid=reminder-order-status]")'
  if(m.startsWith('unknown-')){
   stage=m+':trigger'
   await until(async()=>String(await evaluate(status+'?.innerText')).includes('아직 확인할 수 없어요'),6000,'unknown displayed')
   const before=gets
   const preparation=await evaluate(`(()=>{
     const exact=b=>b instanceof HTMLButtonElement&&(b.getAttribute("aria-label")??b.innerText).trim()==="저장된 순서 확인"&&b.getClientRects().length&&!b.disabled
     const found=Array.from(document.querySelectorAll("button")).filter(exact)
     if(found.length!==1)return null
     const b=found[0], box=b.getBoundingClientRect()
     window.__qaEvents={keydown:0,keypress:0,keyup:0,pointerdown:0,pointerup:0,click:0,untrusted:0}
     for(const e of Object.keys(window.__qaEvents).filter(k=>k!=='untrusted')) b.addEventListener(e,event=>{
       if(event.isTrusted)window.__qaEvents[e]++
       else window.__qaEvents.untrusted++
     },{capture:true})
     b.focus()
     return {visible:document.visibilityState==='visible',active:document.activeElement===b,x:box.x+box.width/2,y:box.y+box.height/2}
   })()`)
   check(preparation?.visible&&preparation?.active,'visible document and exact focusable app retry control')
   holdNextRead=true
   if(m==='unknown-enter')await keyEnter()
   else {
     const {x,y}=preparation
     await cmd('Input.dispatchMouseEvent',{type:'mouseMoved',x,y,buttons:0})
     await cmd('Input.dispatchMouseEvent',{type:'mousePressed',x,y,button:'left',buttons:1,clickCount:1})
     await cmd('Input.dispatchMouseEvent',{type:'mouseReleased',x,y,button:'left',buttons:0,clickCount:1})
   }
   try{
     const events=await evaluate('window.__qaEvents')
     check(events?.click===1&&!events.untrusted,'one trusted retry activation click')
     check(m==='unknown-enter'?events.keydown===1:events.pointerdown===1,'trusted native input matched requested retry')
     await until(()=>gets>before,5000,'native retry reads storage')
     check(typeof releaseRead==='function','witness parked the recovery GET')
     check(await evaluate('!!document.querySelector("[aria-label=\\"리마인더 불러오는 중\\"]")'),'visible pending read before fixture response')
     console.log('TRIGGER '+m+'; exactly one trusted activation; GET and visible pending state observed')
   }catch(error){
     const diag=await evaluate('({events:window.__qaEvents,visible:document.visibilityState==="visible",loading:!!document.querySelector("[aria-label=\\"리마인더 불러오는 중\\"]")})').catch(()=>null)
     console.error('synthetic retry telemetry '+JSON.stringify({mode:m,getDelta:gets-before,patches:patches.length,...diag}))
     throw error
   }finally{releaseRead?.()}
  }
  if(m==='partial')await until(async()=>String(await evaluate(status+'?.innerText')).includes('모두 저장하지 못했어요'),6000,'partial displayed')
  await until(async()=>JSON.stringify(await evaluate(cardNames))===JSON.stringify(authoritative().map(x=>x.name)),6000,'display agrees with authoritative fixture')
  if(m==='ok')check(authoritative().map(x=>x.name).join('|')==='Sample B|Sample C|Sample A','successful order persisted')
  if(m==='partial'){check(gets>=2,'post-error authoritative GET');check(authoritative().map(x=>x.name).join('|')==='Sample B|Sample A|Sample C','partial order distinct from both old and optimistic')}
  if(m.startsWith('unknown-')){
    check(await evaluate(buttons+'.every(b=>!b.disabled&&!b.hasAttribute("aria-roledescription"))'),'still openable, reordering disabled')
    check(await evaluate('(()=>{const b=document.querySelector("button[aria-label=\\"Sample A 더보기\\"]");if(!b)return false;b.focus();return true})()'),'ordinary actions available')
    await keyEnter()
    await until(async()=>await evaluate('!!document.querySelector("[aria-label=\\"Sample A 목록 관리\\"]")'),2000,'ordinary keyboard menu opens')
  }
  await sleep(400);check(patches.length===3,'read recovery never replays writes');check(invalid.length===0,'unexpected fixture HTTP route: '+invalid.join(';'))
  console.log('PASS '+m+'; browser '+(mobile?'touch':'pointer')+'; '+patches.length+' scoped writes; '+gets+' reads')
 }finally{for(const key of send.events.keys())send.events.delete(key);await send('Target.closeTarget',{targetId}).catch(()=>{})}
}
let profile
try{
 reset('ok')
 if(process.env.CI!=='true'||process.env.GITHUB_REPOSITORY!=='codingclef/koko')throw Error('disposable public CI required')
 check(process.env.GITHUB_REF==='refs/heads/qa/reorder-ui-r4-a6d27c68','exact proof branch required')
 await access('src/components/tabs/ReminderTab.tsx')
 await mkdir('src/app/reorder-proof',{recursive:false})
 await copyFile(new URL('fixture-page.tsx.in',here),'src/app/reorder-proof/page.tsx')
 await copyFile(new URL('fixture-layout.tsx.in',here),'src/app/layout.tsx')
 await new Promise((resolve,reject)=>http.once('error',reject).listen(32192,'127.0.0.1',resolve))
 profile=await mkdtemp(join(tmpdir(),'koko-reorder-ui-'))
 stage='next'
 const next=start(process.execPath,['node_modules/next/dist/bin/next','dev','--webpack','-H','127.0.0.1','-p','32191'],{cwd:work,env:{PATH:process.env.PATH,HOME:profile,CI:'1',NODE_ENV:'development',NEXT_TELEMETRY_DISABLED:'1',NEXT_PUBLIC_SUPABASE_URL:api,NEXT_PUBLIC_SUPABASE_ANON_KEY:'nonsecret-synthetic-ui-fixture'},stdio:'ignore'})
 await until(async()=>{if(next.exitCode!==null)throw Error('Next exited');return (await fetch(app+'/reorder-proof',{signal:AbortSignal.timeout(3000)})).status===200},180000,'loopback Next component page')
 stage='browser'
 const chrome=start('/opt/google/chrome/chrome',['--headless=new','--remote-debugging-pipe','--no-first-run','--disable-background-networking','--disable-component-update','--disable-sync','--disable-default-apps','--disable-extensions','--no-proxy-server','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1','--user-data-dir='+profile+'/browser','about:blank'],{stdio:['ignore','ignore','ignore','pipe','pipe']})
 const send=cdpHost(chrome);await send('Browser.getVersion')
 for(const m of modes)await exercise(send,m)
} catch(e){console.error('FAIL '+stage+': '+String(e.message).slice(0,320));process.exitCode=1}
finally{
 for(const p of children.reverse()){try{process.kill(-p.pid,'SIGTERM')}catch{}}
 http.closeAllConnections();if(http.listening)await new Promise(ok=>http.close(ok))
 await sleep(250);for(const p of children){try{if(p.exitCode===null)process.kill(-p.pid,'SIGKILL')}catch{}}
 if(profile)await rm(profile,{recursive:true,force:true}).catch(()=>{})
}
