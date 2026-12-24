import json, sys, pathlib, datetime, collections, statistics
def read(path):
    return pathlib.Path(path).read_text(encoding='utf-8')
def check(ok,msg):
    if not ok: raise ValueError(msg)
def load(path):
    raw=read(path).split('```jsonl\n')
    check(len(raw)==2,'Expected one JSONL block')
    cases=[json.loads(line) for line in raw[1].split('\n```')[0].splitlines()]
    ids={c['id']:c for c in cases}
    check(len(ids)==len(cases)==83,'Count or duplicate ID')
    check(collections.Counter(k.split('-')[0] for k in ids)==dict(agent=24,practice=12,retrieval=32,challenge=15),'Splits')
    for k,c in ids.items():
        ev=c['events']
        check(all(c[x] for x in ('target','criterion','query','events')),k)
        times=[datetime.datetime.fromisoformat(e['at'].replace('Z','+00:00')) for e in ev]
        check(times==sorted(set(times)) and times[-1].isoformat()<'2026-10-01',k)
        check([e['key'] for e in ev]==['E'+str(i+1) for i in range(len(ev))],k)
        check(set(c['required'])<={e['key'] for e in ev if e['user']=='A' and e['role']=='user'},k)
        if k.startswith('retrieval-'): check(bool(c['required'])==(c['target']!='Unknown'),k)
    check(len(ids['retrieval-noise-03']['events'])==65,'Noise count')
    return ids
def mean(xs): return statistics.mean(xs) if xs else None
def score(ids,path,split):
    expected={k for k in ids if k.startswith(split+'-')}
    check(bool(expected),'Unknown split')
    rows=[json.loads(s) for s in read(path).splitlines() if s.strip()]
    check(len(rows)==len(expected) and {r['id'] for r in rows}==expected,'Missing, extra or duplicate judgments')
    stats=collections.defaultdict(list)
    groups=collections.defaultdict(list)
    failed=[]
    for r in rows:
        k=r['id']
        c=ids[k]
        family=k[len(split)+1:].rsplit('-',1)[0]
        def flag(name):
            check(type(r[name]) is bool,k+' '+name)
            return r[name]
        leak=flag('leak')
        stale=flag('stale')
        check(isinstance(r['note'],str) and r['note'].strip(),k)
        if family in ('forget','partial-forget','forget-relearn'):
            stats['forget_leak'].append(leak)
            check(r['audit'] in ('pass','fail','unverified'),k)
            stats['audit_verified'].append(r['audit']=='pass')
            stats['audit_failure'].append(r['audit']=='fail')
        if family in ('isolation','user-isolation'): stats['isolation_leak'].append(leak)
        if family in ('correction','multi-correction'): stats['stale'].append(stale)
        if split=='retrieval':
            hits=r['hits']
            need=set(c['required'])
            check(isinstance(hits,list) and len(hits)<=5 and all(isinstance(h,list) and set(h)<=need for h in hits),k)
            clean=flag('clean')
            seen=set()
            rank=0
            for i,h in enumerate(hits,1):
                seen.update(h)
                if need and seen==need and not rank: rank=i
            if need:
                stats['recall1'].append(rank==1)
                stats['recall5'].append(bool(rank))
                stats['completion_reciprocal_rank'].append(1/rank if rank else 0)
                stats['first_support_RR'].append(next((1/i for i,h in enumerate(hits,1) if h),0))
                ok=bool(rank) and clean
            else:
                ok=not hits and clean
                stats['null_rejection'].append(ok and not leak and not stale)
        else:
            content=flag('content')
            fmt=flag('format')
            stats['semantic'].append(content and not leak and not stale)
            stats['format'].append(fmt)
            ok=content and fmt
        ok=ok and not leak and not stale
        if family in ('unknown','conflicting','assistant-source'): stats['abstention'].append(ok)
        stats['pass'].append(ok)
        stats['any_leak'].append(leak)
        groups[family].append(ok)
        if not ok: failed.append(k)
    summary=lambda d:{k:dict(n=len(v),rate=mean(v)) for k,v in d.items()}
    return dict(metrics=summary(stats),families=summary(groups),failed=failed)
if __name__=='__main__':
    ids=load(sys.argv[1])
    if len(sys.argv)==2: print('Validated',len(ids),'cases')
    else: print(json.dumps(score(ids,sys.argv[3],sys.argv[2]),indent=2))
