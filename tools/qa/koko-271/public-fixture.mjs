import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { readdir, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as wait } from 'node:timers/promises'

const guardMigration='20261217113521_guard_event_write_scopes.sql'
const liveSha='a6d27c682810a666cc97b8c82639458e5d9c3875'
const sha = data => createHash('sha256').update(data).digest('hex')
function parseEnv(raw) {
  const matched = raw.split('\n').map(line=>line.match(/^([A-Z][A-Z0-9_]+)="([^"\r\n]*)"$/)).filter(Boolean)
  const out = Object.fromEntries(matched.map(m=>[m[1],m[2]]))
  for(const k of ['API_URL','DB_URL','ANON_KEY','SERVICE_ROLE_KEY']) assert(out[k], 'missing local stack credential field: '+k)
  return out
}
const safeApi=s=>{const u=new URL(s);assert.equal(u.origin,'http://127.0.0.1:54321');assert.equal(u.pathname,'/');assert(!u.username&&!u.password&&!u.search&&!u.hash);return u}
const safeDatabase=s=>{const u=new URL(s);assert.equal(u.protocol,'postgresql:');assert.equal(u.hostname,'127.0.0.1');assert.equal(u.port,'54322');assert.equal(u.pathname,'/postgres');assert(!u.search&&!u.hash);return u}
const msg = (phase,detail)=>console.log(JSON.stringify({stage:phase,detail}))

const calendarsHistory=`
 create table public.calendars(
   id uuid primary key default gen_random_uuid(),
   family_id uuid not null references public.families(id) on delete cascade,
   created_by uuid references auth.users(id),
   name text not null, color text not null, sort_order integer not null default 0,
   created_at timestamptz not null default now(), updated_at timestamptz not null default now()
 );
 alter table public.calendars enable row level security;
 alter table public.events add column calendar_id uuid references public.calendars(id) on delete set null;
`

async function checkBlank(db) {
  const {rows:[r]}=await db.query(`
    select to_regclass('public.families')::text as families,
     to_regclass('public.shopping_lists')::text as old,
     to_regclass('public.reminder_lists')::text as newer,
     to_regclass('koko_rehearsal.marker')::text as marked,
     (select count(*)::int from auth.users) as users,
     current_database() as dbname,
     current_setting('server_version_num')::int as engine
  `)
  assert(r.dbname==='postgres'&&r.engine>=170000&&r.engine<180000,
    'expected isolated PostgreSQL 17 in database postgres')
  assert(r.families===null&&r.old===null&&r.newer===null&&r.marked===null&&r.users===0,
    'fixture is not untouched: refused before any SQL writes')
}

export async function applyLegacy(db,migrations,{testNoPgNet=false}={}) {
  await checkBlank(db)
  assert(migrations.length===61 && migrations.at(-1)[0]===guardMigration,'not the exact v0.9.9 migration set')
  assert(migrations.every(([f])=>/^\d{14}_[a-z0-9_]+\.sql$/.test(f)&&!f.includes('rename_shopping_storage')),'unexpected file in legacy set')
  await db.query(`do $$ begin
    if not exists (select 1 from pg_publication where pubname='supabase_realtime') then
      create publication supabase_realtime;
    end if;
  end $$;`)
  for(const [file,source] of migrations){
    try {
      if(file==='20260404000000_add_calendar_members.sql') await db.query(calendarsHistory)
      let sql=source
      // In-memory adapter only. Genuine Supabase keeps the published pg_net SQL unchanged.
      if(testNoPgNet&&file==='20260404000001_push_subscriptions.sql'){
        sql=sql.replace(/^create extension if not exists pg_net with schema extensions;$/m,'')
      }
      if(file===guardMigration)await db.query("set statement_timeout='120s'")
      try {await db.query(sql)}
      finally {if(file===guardMigration)await db.query("set statement_timeout='12s'")}
    } catch(e) {throw Error('legacy fixture migration failed at '+file+' code '+(e.code??'unknown'))}
  }
  const {rows:[r]}=await db.query(`
    select to_regclass('public.shopping_lists')::text as old,
      to_regclass('public.reminder_lists')::text as newer,
      (select count(*)::int from auth.users) as users`)
  assert(r.old==='shopping_lists'&&r.newer===null&&r.users===0,'legacy bootstrap final relation/user check failed')
  // Only the maintenance cron job exists in this fixture. Disable it for test determinism.
  // No general service configuration is changed.
  if(!testNoPgNet) await db.query("select cron.unschedule(jobid) from cron.job where jobname='cleanup-cron-job-run-details'")
}

export async function seed(db, admin, makeClient, runId){
  const users=Array.from({length:3},(_,i)=>({
     email:`synthetic-${runId.slice(0,8)}-${i}@example.invalid`,
     password:randomBytes(24).toString('base64url'),
  }))
  const sess=[]
  for(const u of users) {
    await db.query("insert into public.allowed_emails(email,app_role) values ($1,'member')",[u.email])
    const created=await admin.auth.admin.createUser({...u,email_confirm:true})
    assert(!created.error&&created.data.user?.id,'could not create synthetic local auth user')
    const client=makeClient()
    const {data,error}=await client.auth.signInWithPassword(u)
    assert(!error&&data.session?.user?.id===created.data.user.id,'could not obtain verified synthetic password auth session')
    sess.push({client,uid:created.data.user.id})
  }
  const owner=sess[0], peer=sess[1], outside=sess[2]
  const title='SYNTH-'+runId.slice(0,8)
  const created=await admin.rpc('create_family_with_name',{p_user_id:owner.uid,p_name:title+'-A'})
  assert(!created.error&&typeof created.data==='string','local seed owner family RPC failed: '+(created.error?.code??'wrong response'))
  const family=created.data
  const outsider=await admin.rpc('create_family_with_name',{p_user_id:outside.uid,p_name:title+'-B'})
  assert(!outsider.error&&outsider.data&&outsider.data!==family,'local seed outside family RPC failed')
  const {rows:[{invite_code}]}=await db.query("select invite_code from public.families where id=$1",[family])
  assert(invite_code,'synthetic invite absent')
  const joined=await admin.rpc('join_family_by_invite_code',{p_user_id:peer.uid,p_invite_code:invite_code,p_display_name:'SYNTH-PEER'})
  assert(!joined.error&&joined.data===family,'genuine same-family join RPC failed: '+(joined.error?.code??'wrong response'))
  const lc=await owner.client.rpc('create_shopping_list_authorized',{
    p_actor_user_id:owner.uid,p_family_id:family,p_name:title,p_type:'strikethrough',p_reminder_group_id:null,
  })
  assert(!lc.error&&lc.data?.id,'owner cannot create synthetic legacy list')
  await db.query('create schema koko_rehearsal')
  await db.query("create table koko_rehearsal.marker (run_id uuid primary key)")
  await db.query("revoke all on schema koko_rehearsal from public, anon, authenticated, service_role")
  await db.query("insert into koko_rehearsal.marker values ($1)",[runId])
  return {users,fixture:{listId:lc.data.id,listName:title,exclusive:true}}
}

async function native(work,capsule) {
  assert(process.env.KOKO_PUBLIC_CI_FIXTURE==='1','launch only via private disposable bootstrap')
  const runId=randomUUID(), cfgFile=resolve(work,'fixture-only-config.json')
  const dependencies=resolve(work,'mini')
  const req=createRequire(resolve(dependencies,'package.json'))
  const {Client}=req('pg')
  const {createClient}=req('@supabase/supabase-js')
  const env=parseEnv(await readFile(resolve(work,'local-stack.env'),'utf8'))
  const api=safeApi(env.API_URL), pg=safeDatabase(env.DB_URL)
  const dbConfig={url:'postgresql://127.0.0.1:54322/postgres',name:'postgres',
    user:decodeURIComponent(pg.username),password:decodeURIComponent(pg.password)}
  const db=new Client({
    host:pg.hostname,port:Number(pg.port),database:'postgres',user:dbConfig.user,password:dbConfig.password,
    connectionTimeoutMillis:4000,query_timeout:130000,statement_timeout:12000,ssl:false
  })
  const sdk = key=>createClient(api.origin,key,{
    auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false},
    global:{fetch:(u,options={})=>{
       assert.equal(new URL(u).origin,api.origin,'blocked outward request')
       return fetch(u,{...options,redirect:'error',signal:AbortSignal.timeout(6000)})
    }},
  })
  await db.connect()
  try {
    const list=(await readdir(resolve(capsule,'migrations'))).filter(f=>f.endsWith('.sql')).sort()
    const lock=JSON.parse(await readFile(resolve(capsule,'legacy-manifest.json'),'utf8'))
    assert.equal(lock.commit,liveSha)
    assert.deepEqual(list,Object.keys(lock.files).sort())
    const files=await Promise.all(list.map(async f=>{
      const text=await readFile(resolve(capsule,'migrations',f),'utf8')
      assert.equal(sha(text),lock.files[f], 'changed v0.9.9 SQL file '+f)
      return [f,text]
    }))
    await applyLegacy(db,files)
    msg('legacy-bootstrap',`fixture schema for v0.9.9 applied; ${files.length} exact migrations`)
    await db.query("notify pgrst,'reload schema'")
    // Stock PostgREST can be temporarily behind bootstrap. Read only, never duplicate a signup.
    let ready=false
    for(let n=0;n<32;n++){
      const {error}=await sdk(env.ANON_KEY).from('shopping_lists').select('id').limit(0)
      if (!error || error.code==='42501') {ready=true;break}
      if(!['42P01','PGRST205','PGRST200'].includes(error.code)) throw Error('fixture API not ready: '+error.code)
      await wait(300)
    }
    assert(ready,'legacy synthetic API schema cache not ready')
    const config=await seed(db,sdk(env.SERVICE_ROLE_KEY),()=>sdk(env.ANON_KEY),runId)
    await writeFile(cfgFile,JSON.stringify({
      ...config,runId,api:api.origin,anonKey:env.ANON_KEY,database:dbConfig,
      dependencyRoot:dependencies,pgRoot:dependencies,playwrightRoot:dependencies,
      oldApp:'http://127.0.0.1:3101',newApp:'http://127.0.0.1:3102',forwardFile:resolve(capsule,'forward.sql'),
    }),{mode:0o600,flag:'wx'})
    msg('genuine-auth-fixture','three loopback Auth sessions; two same family and one independent; one old-name fixture list')
  } finally {await db.end()}
}

if(import.meta.url.startsWith('file:')&&process.argv[1]===fileURLToPath(import.meta.url)) {
  try{await native(resolve(process.argv[2]),resolve(process.argv[3]))}
  catch(e){console.error(JSON.stringify({stage:'genuine-fixture stopped',code:e.code??e.name,message:String(e.message).split('\n')[0].slice(0,200)}));process.exitCode=1}
}
