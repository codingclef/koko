// PUBLIC disposable-only restoration fixture.
// Copies trusted public fixture function definitions *before* the forward step.
// This is not the private, reviewed operational down migration and must never
// be installed or run against a linked, lasting, or production database.
import assert from 'node:assert/strict'

const routines = [
  ['add_shopping_item_authorized','add_reminder_item_authorized','uuid,uuid,text,uuid'],
  ['create_shopping_list_authorized','create_reminder_list_authorized','uuid,uuid,text,text,uuid'],
  ['update_shopping_list_group_authorized','update_reminder_list_group_authorized','uuid,uuid,uuid'],
  ['get_my_list_ids','get_my_list_ids',''],
]
const constraints = {
  items: ['checked_by_fkey','created_by_fkey','list_id_fkey','pkey'],
  lists: ['created_by_fkey','family_id_fkey','pkey','reminder_group_family_fkey','type_check'],
}
const one = async (db, sql, args=[]) => (await db.query(sql,args)).rows[0]

async function marker(db, runId) {
  assert.match(runId,/^[a-f0-9-]{36}$/)
  const seen=await one(db,"select run_id::text as id,current_database() as db from koko_rehearsal.marker")
  assert.equal(seen.id,runId,'missing disposable fixture scope marker')
  assert.equal(seen.db,'postgres','unexpected fixture database')
}
const relation = (db,name) => one(db,"select to_regclass($1)::oid as oid",['public.'+name]).then(x=>x.oid)
const full = (db,name,args) => one(db,"select to_regprocedure($1)::oid as oid,pg_get_functiondef(to_regprocedure($1)) as definition",['public.'+name+'('+args+')'])

export async function captureDisposableSchema(db, runId){
  await marker(db,runId)
  const rel={}
  for(const key of ['lists','items']){
    rel[key]=await relation(db,'shopping_'+key)
    assert(rel[key]);assert.equal(await relation(db,'reminder_'+key),null)
  }
  const saved=[]
  for(const [old,next,args] of routines){
    const f=await full(db,old,args)
    assert(f.oid&&f.definition.startsWith('CREATE OR REPLACE FUNCTION public.'+old+'('))
    saved.push({...f,old,next,args})
  }
  return async()=>{
    await marker(db,runId)
    await db.query('begin')
    try {
      await db.query("set local statement_timeout='10s'; set local lock_timeout='2s'")
      await db.query("lock table public.reminder_lists, public.reminder_items in access exclusive mode")
      for(const key of ['lists','items']){
        assert.equal(await relation(db,'reminder_'+key),rel[key])
        assert.equal(await relation(db,'shopping_'+key),null)
      }
      for(const row of saved) assert.equal((await full(db,row.next,row.args)).oid,row.oid)
      for(const key of ['lists','items']){
        await db.query('alter table public.reminder_'+key+' rename to shopping_'+key)
        for(const c of constraints[key]){
          await db.query('alter table public.shopping_'+key+' rename constraint reminder_'+key+'_'+c+' to shopping_'+key+'_'+c)
        }
      }
      await db.query('alter trigger reminder_lists_prevent_scope_change on public.shopping_lists rename to shopping_lists_prevent_scope_change')
      for(const row of saved){
        if(row.next!==row.old)await db.query('alter function public.'+row.next+'('+row.args+') rename to '+row.old)
        await db.query(row.definition)
        assert.deepEqual(await full(db,row.old,row.args),{oid:row.oid,definition:row.definition});
      }
      for(const key of ['lists','items']){
        assert.equal(await relation(db,'shopping_'+key),rel[key])
        assert.equal(await relation(db,'reminder_'+key),null)
      }
      await db.query("notify pgrst,'reload schema'")
      await db.query('commit')
    }catch(e){await db.query('rollback').catch(()=>{});throw e}
  }
}
