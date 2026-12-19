"""Admission is based on official binary's fresh install (not a hand-made lock or cache)."""
import json, re, sys, os
from pathlib import Path
ROWS=[{"kind":"database","service":"postgres","release":"17.12.0.009-r0","manifest":"cfc4b2cb9562a950febe638c50cf8d87a123fbc0c0de34ded8bf4d67edb06c78","tar":"6d32fe5e82e0ce8f9fac6876a760fb69558070ca376eba2990d29636207c0a45","manifestBytes":2127,"tarBytes":92620788},{"kind":"rest","service":"postgrest","release":"v16.8-r0","manifest":"fd394488f9cf94193fb2957b538dd0e755c391706f27daff28eb993e4d67f0ea","tar":"fc6dafeff6ab6a6cc9d9052c62ab54efcfa6decb35233bf63b90e0898d8a8852","manifestBytes":1751,"tarBytes":4856134},{"kind":"auth","service":"auth","release":"v2.199.0-r0","manifest":"9a1e39caa864f5a5f3939e5e71fa57c2f3ecc9a78bfa5e9639cdc3fef2ad98ca","tar":"c16c386280fd3d154383265a14573b623c16a1b1727d5370bb216ca26365642e","manifestBytes":2214,"tarBytes":11018011},{"kind":"realtime","service":"realtime","release":"v2.191.0-r0","manifest":"8617082726e9d1a5e08d9e2f462ffde20b8efbe3209c0bd1e0272f5afa8348ed","tar":"a5200cc1c7f583a5bb50a2c691321292a45f61d8f61a1333c45a0c0490d7ce46","manifestBytes":2481,"tarBytes":17478215},{"kind":"storage","service":"storage","release":"v1.112.4-r0","manifest":"9b416f18cad292cb43b51a67f0883b07e0eaa5cac47f20c592a91f4428f1d0a2","tar":"b3d9ed81f9fabff2e6b44c3d229bbde9c29c3a077baebbe23168aaa888e3521c","manifestBytes":2575,"tarBytes":44584180},{"kind":"imgproxy","service":"imgproxy","release":"v4.0.26-r0","manifest":"8cd7f60b0bb40a023af3a7be0285148fe56c39ff3bb3ab7cfe0842fb1e0ed785","tar":"370116ff3eedc9a0519cac55c92abc774c210e570843d2055e49840cfcc84911","manifestBytes":2838,"tarBytes":31707235},{"kind":"functions","service":"edge-runtime","release":"v1.82.0-r0","manifest":"f77508bc28c07a44938cae069d492fb99d24d951ce6498cba174c5afb185ebc6","tar":"424cfb722e576300ade13a798b1125fb579249f1c8665e48e681eba167f37116","manifestBytes":2808,"tarBytes":34335086},{"kind":"studio","service":"studio","release":"2026.12.14-sha-342e6e2-r0","manifest":"71c764220118692aa4efd1b93de2d9ec144751e4700f7557506ca36b17dc45dd","tar":"1f8ec715d5fdb5bcb358863181142ed9b0ebf0bee342d010eb8344bc7cbee801","manifestBytes":3146,"tarBytes":70955424},{"kind":"pgmeta","service":"pgmeta","release":"v1.1.1-r0","manifest":"da0bd646af9657be356426e649a03859c18c4a6f335937d063099a6b5ef75c90","tar":"c192cbf5fdc62f4dcd57ca53e8f63af769c533a68b657b476b5b01edd5a6bf46","manifestBytes":2152,"tarBytes":42429480},{"kind":"mail","service":"mailpit","release":"v1.31.3-r0","manifest":"36595519f40e406b17a0ce6e21f153400f217ae24b0365f0a5c495ff315b9f82","tar":"57e39cb39b2288313e26abe9ae9300f6af9332abd1f76f4d67be533741b2c942","manifestBytes":2737,"tarBytes":8766412},{"kind":"analytics","service":"analytics","release":"v1.50.15-r1","manifest":"6c465af69e26ce8a9c15988d5dcbbae069e9a92b697962bfa86c4f3e601b8409","tar":"7652456c1a1d73ac6fe10853bd8a38e79139b43fe796caec5725a3d0f225a3d8","manifestBytes":3363,"tarBytes":42193289},{"kind":"pooler","service":"pooler","release":"v2.10.6-r0","manifest":"e2079f09dcc18c821fd9b6747a7230cfb3fc0887937e0961fab618b2217f1c7c","tar":"5e973c327d23458c24f7b5322c4b23e0e2408b45265ddebd4d6b1d475342b594","manifestBytes":2458,"tarBytes":31526358}]
def need(x):
 if not x:raise ValueError('incomplete')
def uniq(rows):
 d={}
 for k,v in rows:
  need(k not in d);d[k]=v
 return d
def check(w):
 p=w/'project/supabase/supabase.lock';report=w/'install.log'
 need(p.resolve()==p and report.resolve()==report and p.is_file() and report.is_file() and p.stat().st_size<150000 and report.stat().st_size<200000)
 ll=json.loads(p.read_bytes(),object_pairs_hook=uniq);need(ll['lockfileVersion']==1 and ll['$schema']=='https://supabase.com/schemas/supabase-lock/v1.json' and not ll.get('linked'))
 ss=ll['services'];need(set(ss)=={r['kind'] for r in ROWS} and len(ss)==12)
 need(sum(r['tarBytes']+r['manifestBytes'] for r in ROWS)==432501262)
 text=report.read_text();lines=text.splitlines()
 need(lines.count('Downloaded 12 of 12 archives for the native runtime; 0 already present.')==1)
 need(lines.count('Wrote supabase/supabase.lock.')==1)
 found=[s.strip() for s in lines if s.endswith(' (downloaded)') or s.endswith(' (cached)')]
 need(len(found)==12 and set(found)=={r['kind']+' '+r['release']+' (downloaded)' for r in ROWS})
 for r in ROWS:
  k=r['kind'];s=ss[k];pin=s['resolved'];u,rev=r['release'].rsplit('-r',1)
  need(not s.get('linked') and s['specifier']=='bundled' and s['resolution']=='resolved' and pin['upstreamVersion']==u and pin['revision']==int(rev))
  need(re.fullmatch(r'ghcr\.io/supabase/cli/'+re.escape(r['service']+':'+r['release'])+r'@sha256:[0-9a-f]{64}',pin['image']))
 need(ss['database']['majorVersion']==17 and ss['database']['line']=='stock')
 print('PHASE OFFICIAL_FRESH_LOCK_AND_12_CATALOG_VERIFIED_DOWNLOAD_OUTCOMES',flush=True)
if __name__=='__main__':
 try:check(Path(sys.argv[1]).resolve(strict=True))
 except (Exception,KeyboardInterrupt):raise SystemExit('BLOCKED: OFFICIAL_STOCK_INTAKE_RECEIPT') from None
