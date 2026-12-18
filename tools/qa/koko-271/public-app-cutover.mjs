// KoKo private disposable rehearsal. This runner cannot address non-loopback hosts.
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { createServer, request } from 'node:http'
import { access, readFile, realpath } from 'node:fs/promises'
import { constants } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as wait } from 'node:timers/promises'
import { captureDisposableSchema } from './fixture-rollback.mjs'

const EXPECTED = {
  before: 'a6d27c682810a666cc97b8c82639458e5d9c3875',
  publicDraft: 'c3b43a482e52d878eb5ae0ea2cb8a8e5afe8e2b3',
  forward: '34759b1a732051dbcdb8ca25f8bace6eea63d289454aedf53006d19595315751',
}

const hash = text => createHash('sha256').update(text).digest('hex')
const log = (stage, detail) => console.log(JSON.stringify({ stage, detail }))
const uuid = s => typeof s === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(s)
const mail = s => typeof s === 'string' && /^[a-z0-9._+-]+@example\.invalid$/i.test(s)
function demand(condition, message) { assert.ok(condition, message) }
function loopback(raw, protocols=['http:']) {
  const u = new URL(raw)
  demand(protocols.includes(u.protocol), 'protocol is not allowed')
  demand(['127.0.0.1', '[::1]'].includes(u.hostname), 'host must be numeric loopback')
  demand(u.port && !u.username && !u.password && !u.hash && !u.search &&
    (protocols.includes('postgresql:') ? u.pathname.length>1 : u.pathname==='/'), 'only a bare loopback origin/database URL is allowed')
  return u
}
function timebox(promise, ms, phase) {
  let id
  const abort = new Promise((_,reject)=>{ id=setTimeout(()=>reject(Error(phase+' timed out')),ms) })
  return Promise.race([promise,abort]).finally(()=>clearTimeout(id))
}
async function poll(task, { time=7000, gap=125, name='poll' }={}) {
  const until=performance.now()+time
  do {
    const r=await task()
    if(r) return r
    if(performance.now()<until) await wait(gap)
  } while (performance.now()<until)
  throw Error(name+' timed out')
}
async function bind(server) {
  await new Promise((ok,no)=>{server.once('error',no);server.listen(0,'127.0.0.1',ok)})
  return `http://127.0.0.1:${server.address().port}`
}
const close = s => new Promise(ok=>{s.close(ok);s.closeAllConnections?.()})
function safeRequire(base, names) {
  const r=createRequire(resolve(base,'package.json'))
  return names.map(n=>r(n))
}
function noRedirectInit(extra={}) {
  return { ...extra, redirect:'error', signal:AbortSignal.timeout(5000) }
}
async function marker(origin, expected, kind) {
  const r=await fetch(new URL('/_rehearsal_build.json',origin),noRedirectInit())
  demand(r.ok,'build provenance file absent')
  const m=await r.json()
  if(kind==='after') demand(m.base===EXPECTED.before && m.draft===EXPECTED.publicDraft && m.feature===kind,'public candidate proof mismatch')
  else demand(m.commit===expected && m.feature===kind,'app build provenance mismatch')
}
function gateway(initial) {
  let active=initial
  const server=createServer((req,res)=>{
    if (!req.url?.startsWith('/') || req.url.startsWith('//')) {res.writeHead(400).end();return}
    const upstream = new URL(req.url,active)
    if (upstream.origin !== active.origin) {res.writeHead(421).end();return}
    const headers={...req.headers,host:active.host}
    delete headers['proxy-authorization']
    const hop=request(upstream,{method:req.method,headers},answer=>{
      // Refuse redirects to other origins. Preserve same-origin relative URLs.
      const h={...answer.headers}
      if(h.location){
        const loc=new URL(h.location,active)
        if(loc.origin!==active.origin){res.writeHead(421).end();answer.resume();return}
        h.location=loc.pathname+loc.search
      }
      res.writeHead(answer.statusCode,h);answer.pipe(res)
    })
    hop.on('error',()=>{if(!res.headersSent)res.writeHead(502);res.end()})
    hop.setTimeout(9000,()=>hop.destroy())
    req.pipe(hop)
  })
  return { server, select:u=>{active=u} }
}
function makeClient(createClient, origin, key) {
  return createClient(origin.origin,key,{
    auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false},
    global:{fetch:(path,init)=> {
      demand(new URL(path).origin===origin.origin,'outbound API not allowed')
      return fetch(path,noRedirectInit(init))
    }},
    realtime:{ timeout:5000 },
  })
}
async function login(clients, users) {
  demand(users.length===3 && new Set(users.map(u=>u.email)).size===3,'need three unique synthetic users')
  return Promise.all(users.map(async(u,i)=>{
    demand(mail(u.email)&&typeof u.password==='string'&&u.password.length>=12,'test-only credential required')
    const {data,error}=await clients[i].auth.signInWithPassword(u)
    demand(!error&&uuid(data.session?.user?.id),'synthetic Auth session not accepted')
    return data.session
  }))
}
async function getRows(client,prefix,listId) {
  const {data,error}=await client.from(prefix+'_lists')
    .select(`id,name,family_id,reminder_group_id,${prefix}_items(id,name,is_checked,checked_by,checked_at,sort_order,created_at,created_by)`)
    .eq('id',listId).maybeSingle()
  if(error) return {ok:false,code:error.code??'unknown'}
  const key=prefix+'_items'
  return {ok:true, value:data===null?null:{...data,[key]:undefined,items:data[key].sort((a,b)=>a.id.localeCompare(b.id))}}
}
async function requestOldBundleRefresh({ browserPage, signedPeer, listId, api, former }) {
  await browserPage.getByTestId('reminder-detail-shell').waitFor()
  // Trigger an ordinary synthetic "please refresh" broadcast, not a data write.
  // The page remains open on the unchanged origin with its previous JS bundle.
  const channel=signedPeer.channel('list_items_'+listId,{config:{broadcast:{ack:true}}})
  try {
    await timebox(new Promise((ok,no)=>channel.subscribe(status=>{
      if (status==='SUBSCRIBED') ok()
      if (['TIMED_OUT','CHANNEL_ERROR','CLOSED'].includes(status)) no(Error('synthetic refresh dispatcher '+status))
    })),6000,'temporary refresh dispatcher subscription')
    // Observe the exact browser's actual old relation GET. A server-side SDK error
    // alone or a fresh context would not demonstrate stale bundle behavior.
    const response=browserPage.waitForResponse(r=>{
      const u=new URL(r.url())
      return u.origin===api && u.pathname==='/rest/v1/'+former+'_items' &&
        r.request().method()==='GET' && u.searchParams.get('list_id')==='eq.'+listId
    },{timeout:9000})
    void response.catch(()=>{})
    const ack=await channel.send({type:'broadcast',event:'refresh',payload:{}})
    demand(ack==='ok','refresh dispatch not acknowledged')
    const ans=await response
    const err=await ans.json()
    demand(!ans.ok() && ['PGRST205','42P01','PGRST200'].includes(err.code),'unexpected old-bundle read result')
    return err.code
  } finally {await signedPeer.removeChannel(channel)}
}

async function existingNested(actor,outside,prefix,listId) {
  const inside=await getRows(actor,prefix,listId)
  demand(inside.ok && inside.value && uuid(inside.value.id),'owner cannot read list/related items')
  const ext=await getRows(outside,prefix,listId)
  demand(ext.ok && ext.value===null,'outside synthetic family must receive no list/data')
  return inside.value
}
async function phaseReady(clients,prefix,absent,listId) {
  return poll(async()=>{
    const live=await getRows(clients[0],prefix,listId)
    const dead=await getRows(clients[0],absent,listId)
    return live.ok&&live.value&&!dead.ok&&['PGRST205','42P01','PGRST200'].includes(dead.code)?live.value:false
  },{name:'PostgREST schema cache transition '+prefix,time:12000})
}
async function watch(client, table, listId) {
  const events=[]
  const channel=client.channel('koko-rehearsal-'+randomUUID())
    .on('postgres_changes',{event:'INSERT',schema:'public',table,filter:'list_id=eq.'+listId},payload=>events.push(payload))
  try {
    await timebox(new Promise((ok,no)=>channel.subscribe(status=>{
      if(status==='SUBSCRIBED')ok()
      if(['TIMED_OUT','CHANNEL_ERROR','CLOSED'].includes(status))no(Error('table Realtime '+status))
    })),6000,'table subscribe '+table)
    return {
      waitFor: id=>poll(()=>events.find(e=>e.new?.id===id&&e.table===table),{name:'published INSERT '+table,time:8000}),
      done:()=>client.removeChannel(channel),
    }
  } catch(e) {await client.removeChannel(channel);throw e}
}
async function verifyDbGate(db,cfg) {
  demand(uuid(cfg.runId) && typeof cfg.database?.name==='string' && cfg.database.name==='postgres', 'invalid fixture marker configuration')
  const {rows:[r]}=await db.query('select run_id::text as id, current_database() as db, inet_server_addr()::text as addr from koko_rehearsal.marker')
  demand(r?.id===cfg.runId&&r.db===cfg.database.name, 'database lacks matching synthetic-only marker')
}
async function transaction(db,sql,expected){
  demand(hash(sql)===expected,'migration checksum mismatch')
  await db.query('begin')
  try {
    await db.query("set local statement_timeout='10s'")
    await db.query(sql)
    await db.query('commit')
  } catch (e) {await db.query('rollback').catch(()=>{});throw e}
}
const detailTopic=id=>'realtime:list_items_'+id
function phoenixFrame(frame) {
  if (frame.opcode!==1 || typeof frame.payloadData!=='string') return null
  try {
    const msg=JSON.parse(frame.payloadData)
    if(Array.isArray(msg))return {join:msg[0],ref:msg[1],topic:msg[2],event:msg[3],status:msg[4]?.status}
    if(msg&&typeof msg==='object')return {join:msg.join_ref,ref:msg.ref,topic:msg.topic,event:msg.event,status:msg.payload?.status}
  }catch{}
  return null
}
const normalRef = value => typeof value==='string' && /^[0-9]{1,24}$/.test(value) ? value : null
function createDetailJoinWitness(api) {
  let activeDocument
  let serial=0
  let unscoped=false
  const sockets=new Map(), answers=new Map()
  const counts={documents:0,routeChanges:0,opened:0,closed:0,offScope:0,joins:0,acks:0,wrongTopic:0,wrongJoinRef:0,unmatched:0,rejected:0,oldDocument:0}
  const belongs=topic=>typeof topic==='string'&&topic.startsWith('realtime:list_items_')&&uuid(topic.slice('realtime:list_items_'.length))
  const mainDocument=id=>{
    if(typeof id==='string'&&id&&id!==activeDocument){activeDocument=id;answers.clear();counts.documents++}
  }
  const routeChange=()=>{counts.routeChanges++}
  const rejectScope=()=>{unscoped=true;counts.offScope++}
  const opened=(id,raw)=>{
    try {
      const w=new URL(raw)
      if(w.protocol!=='ws:'||'http://'+w.host!==api||w.pathname!=='/realtime/v1/websocket'||w.username||w.password||w.hash||!activeDocument)return
      counts.opened++
      sockets.set(id,{document:activeDocument,pending:new Map()})
    } catch {}
  }
  const closed=id=>{
    if(sockets.delete(id)){
      counts.closed++
      for(const perSocket of answers.values())perSocket.delete(id)
    }
  }
  function track(id,frame,direction) {
    const socket=sockets.get(id)
    if(!socket)return
    const m=phoenixFrame(frame)
    if(!m)return
    if(socket.document!==activeDocument){
      if(belongs(m.topic))counts.oldDocument++
      return
    }
    if(direction==='send'&&m.event==='phx_join'&&belongs(m.topic)){
      const ref=normalRef(m.ref),join=normalRef(m.join)
      if(!ref||!join||ref!==join||socket.pending.has(ref)){counts.wrongJoinRef++;return}
      counts.joins++
      socket.pending.set(ref,{topic:m.topic,join,number:++serial})
      return
    }
    if(direction!=='receive'||m.event!=='phx_reply')return
    const ref=normalRef(m.ref),p=ref?socket.pending.get(ref):undefined
    if(!p){if(belongs(m.topic))counts.unmatched++;return}
    if(m.topic!==p.topic){counts.wrongTopic++;return}
    if(normalRef(m.join)!==p.join){counts.wrongJoinRef++;return}
    socket.pending.delete(ref)
    if(m.status!=='ok'){counts.rejected++;return}
    let perSocket=answers.get(m.topic)
    if(!perSocket){perSocket=new Map();answers.set(m.topic,perSocket)}
    const prior=perSocket.get(id)
    if(!prior||prior.number<p.number)perSocket.set(id,{document:activeDocument,number:p.number})
    counts.acks++
  }
  const checkpoint=()=>({document:activeDocument,serial})
  const accepted=(id,floor)=>{
    if(unscoped||!floor?.document||activeDocument!==floor.document)return false
    const perSocket=answers.get(detailTopic(id))
    if(!perSocket)return false
    for(const [socket,a] of perSocket)if(a.document===floor.document&&sockets.has(socket)&&a.number>floor.serial)return true
    return false
  }
  const trace=()=>({...counts,scopeClean:!unscoped})
  return {mainDocument,routeChange,rejectScope,opened,closed,track,checkpoint,accepted,trace}
}
async function connectDetailJoinWitness(ctx,page,api) {
  const cdp=await ctx.newCDPSession(page)
  const witness=createDetailJoinWitness(api)
  let topFrame
  cdp.on('Page.frameNavigated',({frame})=>{
    if(frame.parentId){witness.rejectScope();return}
    topFrame=frame.id
    witness.mainDocument(frame.loaderId)
  })
  cdp.on('Page.navigatedWithinDocument',({frameId})=>{if(frameId===topFrame)witness.routeChange()})
  cdp.on('Page.frameAttached',()=>witness.rejectScope())
  page.on('worker',()=>witness.rejectScope())
  cdp.on('Network.webSocketCreated',({requestId,url})=>witness.opened(requestId,url))
  cdp.on('Network.webSocketClosed',({requestId})=>witness.closed(requestId))
  cdp.on('Network.webSocketFrameSent',({requestId,response})=>witness.track(requestId,response,'send'))
  cdp.on('Network.webSocketFrameReceived',({requestId,response})=>witness.track(requestId,response,'receive'))
  await cdp.send('Page.enable')
  const {frameTree}=await cdp.send('Page.getFrameTree')
  topFrame=frameTree.frame.id
  witness.mainDocument(frameTree.frame.loaderId)
  if((frameTree.childFrames?.length??0)>0 || page.workers().length>0)witness.rejectScope()
  await cdp.send('Network.enable')
  return witness
}
async function sessionContext(browser,app,api,storageKey,session,role) {
  const ctx=await browser.newContext({
    viewport:{width:393,height:852},
    isMobile:true,
    hasTouch:true,
    serviceWorkers:'block', // desktop/mobile UI emulation, not installed PWA shell verification
    storageState:{cookies:[],origins:[{origin:app,localStorage:[{name:storageKey,value:JSON.stringify(session)}]}]},
  })
  await ctx.route('**/*',route=>{
    const target=new URL(route.request().url())
    return [app,api].includes(target.origin) ? route.continue() : route.abort()
  })
  demand(typeof ctx.routeWebSocket==='function','Playwright WebSocket routing is required')
  await ctx.routeWebSocket('**/*',socket=>{
      const w=new URL(socket.url())
      if(w.protocol==='ws:' && 'http://'+w.host===api) socket.connectToServer()
      else socket.close()
  })
  const page=await ctx.newPage()
  page.setDefaultTimeout(6500)
  const witness=await connectDetailJoinWitness(ctx,page,api)
  async function expectDetailJoin(id,floor) {
    try {
      await poll(()=>witness.accepted(id,floor),{name:'mounted app item broadcast subscription',time:8000})
      log('browser-broadcast-observer', {role,result:'matched-fresh-ack',...witness.trace()})
    }catch(err){
      log('browser-broadcast-observer', {role,result:'no-fresh-ack',...witness.trace()})
      throw err
    }
  }
  return {ctx,page,checkpoint:witness.checkpoint,expectDetailJoin}
}
async function openList(session, origin, name) {
  const {page}=session
  await page.goto(origin,{waitUntil:'domcontentloaded',timeout:8000})
  await page.getByRole('button',{name:'리마인더',exact:true}).or(page.getByRole('link',{name:'리마인더',exact:true})).first().click()
  const floor=session.checkpoint()
  demand(floor.document,'main browser document not identified')
  await page.getByText(name,{exact:true}).click()
  await page.getByTestId('reminder-detail-shell').waitFor()
  return floor
}
async function appAdd(page,api,prefix,name) {
  const id='add_'+prefix+'_item_authorized'
  await page.getByRole('button',{name:'아이템 추가',exact:true}).click()
  const box=page.getByPlaceholder('아이템 추가...')
  await box.fill(name)
  const sent=page.waitForResponse(r=>{
    const u=new URL(r.url())
    return u.origin===api&&u.pathname==='/rest/v1/rpc/'+id&&r.request().method()==='POST'
  },{timeout:7000})
  await box.press('Enter')
  const response=await sent
  demand(response.ok(),'ordinary app item save not acknowledged')
  await page.getByText(name,{exact:true}).waitFor()
}
async function appRemove(page,name) {
  const row=page.getByText(name,{exact:true}).locator('..')
  await row.getByRole('button',{name:'삭제',exact:true}).click()
  await page.getByRole('button',{name:'삭제 확인',exact:true}).click()
}
async function named(clients,prefix,listId,name) {
  const current=await existingNested(clients[0],clients[2],prefix,listId)
  const hits=current.items.filter(i=>i.name===name)
  demand(hits.length===1,'ordinary app mutation not a single exact item')
  return hits[0]
}
async function smokeApp(prefix,{clients,owner,member,listId,listName,app,api,tag}){
  const name=tag+'-'+prefix
  const ownerFloor=await openList(owner,app,listName)
  const memberFloor=await openList(member,app,listName)
  await Promise.all([owner.expectDetailJoin(listId,ownerFloor),member.expectDetailJoin(listId,memberFloor)])
  const realtime=await watch(clients[1],prefix+'_items',listId)
  try {
    await appAdd(owner.page,api,prefix,name)
    const item=await named(clients,prefix,listId,name)
    await realtime.waitFor(item.id)
    // Distinguishes a received app broadcast -> reread -> new UI from table publication.
    await member.page.getByText(name,{exact:true}).waitFor({timeout:8000})
    return item
  } finally { await realtime.done() }
}
const stableRows = r => r.items
async function cutoverCore(h) {
  const baseline=await h.ready('shopping','reminder')
  demand(baseline.id,'no baseline fixture')
  const old=await h.smoke('shopping','initial')
  await h.forward()
  const newView=await h.ready('reminder','shopping')
  demand(stableRows(newView).some(x=>x.id===old.id),'old app save absent after forward')
  await h.switchBuild('reminder')
  await h.observedStale?.('reminder')
  const fresh=await h.smoke('reminder','after-forward')
  const snapshot=await h.ready('reminder','shopping')
  demand(stableRows(snapshot).some(x=>x.id===fresh.id),'new save absent before inverse')
  await h.inverse()
  const returned=await h.ready('shopping','reminder')
  assert.deepEqual(stableRows(returned),stableRows(snapshot),'old and new writes differ after inverse')
  await h.switchBuild('shopping')
  await h.observedStale?.('shopping')
  await h.smoke('shopping','after-inverse')
  return { old:old.id, fresh:fresh.id }
}
async function runReal(configName) {
  const cfg=JSON.parse(await readFile(resolve(configName),'utf8'))
  const api=loopback(cfg.api)
  const oldApp=loopback(cfg.oldApp)
  const nextApp=loopback(cfg.newApp)
  const pg=loopback(cfg.database.url,['postgresql:'])
  // No embedded credentials in URL; this process gets only fixture secrets.
  const storageKey=cfg.storageKey??'sb-127-auth-token'
  demand(/^sb-[a-z0-9_-]+-auth-token$/i.test(storageKey),'unsafe browser session storage key')
  demand(uuid(cfg.fixture?.listId)&&cfg.fixture?.listName?.startsWith('SYNTH-'),'synthetic list ID/name required')
  const {listId,listName}=cfg.fixture
  demand(cfg.fixture?.exclusive===true,'fixture must be reserved for this run')
  const [{createClient}]=safeRequire(cfg.dependencyRoot,['@supabase/supabase-js'])
  const [{Client}]=safeRequire(cfg.pgRoot,['pg'])
  const [{chromium}]=safeRequire(cfg.playwrightRoot,['playwright'])
  const db=new Client({host:pg.hostname==='[::1]'?'::1':pg.hostname,port:Number(pg.port),database:pg.pathname.slice(1),
    user:cfg.database.user,password:cfg.database.password,ssl:false,
    connectionTimeoutMillis:3000,query_timeout:13000,statement_timeout:10000})
  const clients=Array.from({length:3},()=>makeClient(createClient,api,cfg.anonKey))
  const resources=[]
  const gw=gateway(oldApp)
  try {
    await db.connect()
    resources.push(()=>db.end())
    await verifyDbGate(db,cfg)
    await marker(oldApp,EXPECTED.before,'before')
    await marker(nextApp,EXPECTED.before,'after')
    const sessions=await login(clients,cfg.users)
    await Promise.all(clients.map((c,i)=>c.realtime.setAuth(sessions[i].access_token)))
    demand(new Set(sessions.map(s=>s.user.id)).size===3,'Auth sessions not independent')
    const ownerFamily=(await existingNested(clients[0],clients[2],'shopping',listId)).family_id
    const peer=await getRows(clients[1],'shopping',listId)
    demand(peer.ok&&peer.value?.family_id===ownerFamily,'second valid user cannot read synthetic fixture')
    const app=await bind(gw.server)
    resources.push(()=>close(gw.server))
    const browserPath=process.env.KOKO_REHEARSAL_BROWSER_BIN
    demand(['/opt/google/chrome/google-chrome','/opt/google/chrome/chrome','/usr/bin/chromium','/usr/lib/chromium/chromium'].includes(browserPath),'expected a runner-image system browser')
    demand(await realpath(browserPath)===browserPath,'browser path changed after dependency smoke')
    await access(browserPath,constants.X_OK)
    const browser=await chromium.launch({executablePath:browserPath,headless:true,
      args:['--disable-background-networking','--disable-sync','--no-first-run','--disable-features=MediaRouter']})
    resources.push(()=>browser.close())
    const owner=await sessionContext(browser,app,api.origin,storageKey,sessions[0],'owner')
    const member=await sessionContext(browser,app,api.origin,storageKey,sessions[1],'peer')
    const tag='SYNTH-'+cfg.runId.slice(0,8)
    const launch={clients,owner,member,listId,listName,app,api:api.origin}
    const ownedWrites=[]
    owner.page.on('request',r=>{if(new URL(r.url()).origin===api.origin&&['POST','PATCH','DELETE'].includes(r.method()))ownedWrites.push(new URL(r.url()).pathname)})
    {
      const forward=await readFile(resolve(cfg.forwardFile),'utf8')
      demand(hash(forward)===EXPECTED.forward,'bad published provisional forward SQL hash')
      const restoreFixture=await captureDisposableSchema(db,cfg.runId)
      const existing=await phaseReady(clients,'shopping','reminder',listId)
      demand(!existing.items.some(i=>i.name.startsWith(tag)),'this run ID was already used; refuse repeat writes')
      const result=await cutoverCore({
        ready: (p,o)=>phaseReady(clients,p,o,listId),
        smoke: (p,point)=>smokeApp(p,{...launch,tag:tag+'-'+point}),
        forward: ()=>transaction(db,forward,EXPECTED.forward),
        inverse: restoreFixture,
        switchBuild: async p=>gw.select(p==='reminder'?nextApp:oldApp),
        observedStale: async next=>{
          const previous=next==='reminder'?'shopping':'reminder'
          const hadWrites=ownedWrites.length
          const id=await requestOldBundleRefresh({browserPage:owner.page,signedPeer:clients[1],listId,api:api.origin,former:previous})
          demand(ownedWrites.length===hadWrites,'unexpected background write on stale app')
          log('stale-browser-proof',`stale ${previous} bundle browser GET ${id} before same-origin reload; no stale writes exercised or UX pass implied`)
        },
      })
      log('rename',`passed stock HTTP, browser, authored synthetic fixture restoration, table Realtime and peer refresh; NOT an operational rollback: two synthetic IDs verified (${result.old.length} / ${result.fresh.length} chars)`)

    }
  } finally {
    for(const cleanup of resources.reverse()) await cleanup().catch(()=>{})
  }
}

export { runReal, cutoverCore, createDetailJoinWitness, connectDetailJoinWitness }
if(process.argv[1]===fileURLToPath(import.meta.url)){
  try { await runReal(process.argv[2]) }
  catch(e) {
    // Never dump HTTP/SQL values, session tokens, cookies, fixture.env or remote logs to Actions.
    console.error(JSON.stringify({stage:'public rehearsal stopped',kind:e?.code??e?.name??'unknown',message:String(e?.message??'failure').split('\n')[0].replace(/https?:\/\/[^ ]+/g,'[URL]').slice(0,150)}))
    process.exitCode=1
  }
}
