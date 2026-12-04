import {generateSEO} from './ai.mjs';
import express from 'express';import multer from 'multer';import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';
const app=express(), E=process.env; if(!E.STUDIO_PASSWORD||E.STUDIO_PASSWORD.startsWith('replace-'))throw Error('Set STUDIO_PASSWORD in .env');
import pg from 'pg';
const databaseUrl = (
  E.DATABASE_URL || E.DATABASE_PUBLIC_URL || ''
).trim();

if (!databaseUrl.startsWith('postgresql://') &&
    !databaseUrl.startsWith('postgres://')) {
  throw new Error(
    'DATABASE_URL is missing or invalid. Check Railway variables.'
  );
}

const pool = new pg.Pool({
  connectionString: databaseUrl,
  connectionTimeoutMillis: 15000,
  keepAlive: true
});

pool.on('error', (err) => {
  console.error('Database connection error:', err.code);
});
const q=(sql,args=[])=>pool.query(sql,args);
const hash=(p,salt=crypto.randomBytes(16).toString('hex'))=>salt+':'+crypto.scryptSync(p,salt,64).toString('hex');
const eq=(a,b)=>crypto.timingSafeEqual(crypto.createHash('sha256').update(a).digest(),crypto.createHash('sha256').update(b).digest());
const verify=(p,h)=>eq(hash(p,h.split(':')[0]),h);
await q(`CREATE TABLE IF NOT EXISTS studio_users(id text primary key, username text unique not null, password text not null, admin boolean default false, active boolean default true, profile jsonb default '{}', credentials text); CREATE TABLE IF NOT EXISTS studio_sessions(token text primary key, uid text references studio_users(id), expires timestamptz); CREATE TABLE IF NOT EXISTS studio_jobs(id text primary key, payload jsonb not null);`);
await q('INSERT INTO studio_users(id,username,password,admin) VALUES($1,$2,$3,true) ON CONFLICT(id) DO NOTHING',['admin',E.STUDIO_USER||'admin',hash(E.STUDIO_PASSWORD)]);
const key=crypto.scryptSync(E.STUDIO_ENCRYPTION_KEY||E.STUDIO_PASSWORD,'pino-credentials-v1',32);
function seal(v){const iv=crypto.randomBytes(12),c=crypto.createCipheriv('aes-256-gcm',key,iv);return [iv,c.update(JSON.stringify(v)),c.final(),c.getAuthTag()].map(x=>x.toString('hex')).join(':')}
function unseal(v){if(!v)return {};const [iv,a,b,t]=v.split(':').map(x=>Buffer.from(x,'hex'));const c=crypto.createDecipheriv('aes-256-gcm',key,iv);c.setAuthTag(t);return JSON.parse(Buffer.concat([c.update(a),c.update(b),c.final()]))}
fs.mkdirSync('data',{recursive:true});let jobs=(await q('SELECT payload FROM studio_jobs')).rows.map(x=>x.payload);const save=async()=>{for(const j of jobs)await q('INSERT INTO studio_jobs VALUES($1,$2) ON CONFLICT(id) DO UPDATE SET payload=EXCLUDED.payload',[j.id,JSON.stringify(j)])};for(const j of jobs)for(const p of Object.values(j.results))if(p.state==='publishing')p.state='unknown';await save();
app.get('/media/:key',(req,res)=>{const j=jobs.find(j=>j.key===req.params.key);if(!j||Date.now()>j.mediaExpiry)return res.sendStatus(404);res.type(j.mime).sendFile(path.resolve(j.file));});
app.use(express.json());app.use((r,s,n)=>{s.set('Cache-Control','no-store');if(!['GET','HEAD'].includes(r.method)&&r.headers['x-studio-request']!=='1')return s.sendStatus(403);n()});
const wrap=f=>(r,s,n)=>Promise.resolve(f(r,s,n)).catch(n);
const token=r=>(r.headers.cookie||'').match(/(?:^|; )studio=([a-f0-9]{64})(?:;|$)/)?.[1];
const digest=t=>crypto.createHash('sha256').update(t).digest('hex');
const attempts=new Map();
app.post('/login',wrap(async(r,s)=>{const ip=r.ip, now=Date.now(), a=attempts.get(ip)||{n:0,until:now+600000};if(a.until<now){a.n=0;a.until=now+600000}if(++a.n>20)return s.status(429).json({error:'Try again later'});attempts.set(ip,a);const u=(await q('SELECT * FROM studio_users WHERE username=$1 AND active',[String(r.body.username||'')])).rows[0];if(!u||!verify(String(r.body.password||''),u.password))return s.status(401).json({error:'Invalid login'});const t=crypto.randomBytes(32).toString('hex');await q('INSERT INTO studio_sessions VALUES($1,$2,now()+interval \'7 days\')',[digest(t),u.id]);s.cookie('studio',t,{httpOnly:true,secure:true,sameSite:'strict',maxAge:604800000});s.json({ok:true})}));
app.get('/login',(_,s)=>s.sendFile(path.resolve('public/login.html')));
app.use(wrap(async(r,s,n)=>{const t=token(r);r.user=t?(await q('SELECT u.* FROM studio_users u JOIN studio_sessions s ON s.uid=u.id WHERE s.token=$1 AND s.expires>now() AND u.active',[digest(t)])).rows[0]:null;if(!r.user)return r.path.startsWith('/api/')?s.sendStatus(401):s.redirect('/login');n()}));
app.post('/api/logout',wrap(async(r,s)=>{await q('DELETE FROM studio_sessions WHERE token=$1',[digest(token(r))]);s.clearCookie('studio');s.json({ok:true})}));
app.get('/api/me',(r,s)=>s.json({username:r.user.username,admin:r.user.admin,profile:r.user.profile}));
app.post('/api/profile',wrap(async(r,s)=>{const profile=Object.fromEntries(['name','phone','market','tone'].map(k=>[k,String(r.body[k]||'').slice(0,300)]));await q('UPDATE studio_users SET profile=$1 WHERE id=$2',[profile,r.user.id]);s.json({ok:true})}));
app.post('/api/password',wrap(async(r,s)=>{if(!verify(String(r.body.old||''),r.user.password)||String(r.body.password||'').length<12)return s.status(400).json({error:'Current password required; new password must have 12 characters'});await q('UPDATE studio_users SET password=$1 WHERE id=$2',[hash(r.body.password),r.user.id]);await q('DELETE FROM studio_sessions WHERE uid=$1',[r.user.id]);s.json({ok:true})}));
app.get('/api/users',wrap(async(r,s)=>{if(!r.user.admin)return s.sendStatus(403);s.json((await q('SELECT id,username,active,admin FROM studio_users ORDER BY username')).rows)}));
app.post('/api/users',wrap(async(r,s)=>{if(!r.user.admin)return s.sendStatus(403);const username=String(r.body.username||'').trim(),password=String(r.body.password||'');if(!username||password.length<12)return s.status(400).json({error:'Username and 12-character password required'});await q('INSERT INTO studio_users(id,username,password) VALUES($1,$2,$3)',[crypto.randomUUID(),username,hash(password)]);s.json({ok:true})}));
app.post('/api/users/state',wrap(async(r,s)=>{if(!r.user.admin)return s.sendStatus(403);await q('UPDATE studio_users SET active=$1 WHERE id=$2 AND NOT admin',[!!r.body.active,r.body.id]);s.json({ok:true})}));
const fields=['YOUTUBE_TOKEN','TIKTOK_TOKEN','META_TOKEN','FACEBOOK_PAGE_ID','INSTAGRAM_ID'];
app.post('/api/connections',wrap(async(r,s)=>{const c=unseal(r.user.credentials);for(const k of fields)if(typeof r.body[k]==='string')c[k]=r.body[k].trim();await q('UPDATE studio_users SET credentials=$1 WHERE id=$2',[seal(c),r.user.id]);s.json({ok:true})}));
app.use(express.static('public'));
const upload=multer({dest:'data/',limits:{fileSize:500*1024*1024},fileFilter:(r,f,cb)=>cb(null,['video/mp4','video/quicktime'].includes(f.mimetype))});
const readyFor=E=>({youtube:()=>!!E.YOUTUBE_TOKEN,tiktok:()=>!!E.TIKTOK_TOKEN,instagram:()=>!!(E.META_TOKEN&&E.INSTAGRAM_ID&&E.PUBLIC_BASE_URL),facebook:()=>!!(E.META_TOKEN&&E.FACEBOOK_PAGE_ID)});
const credentials=u=>({...unseal(u.credentials),PUBLIC_BASE_URL:E.PUBLIC_BASE_URL,META_VERSION:E.META_VERSION});
app.post('/api/seo',upload.single('video'),async(r,s)=>{try{const d=JSON.parse(r.body.details||'{}');d.location=d.location||r.user.profile.market;d.notes=[d.notes,JSON.stringify(r.user.profile)].filter(Boolean).join('\n');if(!r.file&&!d.title&&!d.notes)throw Error('Provide a video or notes');s.json(await generateSEO(d,r.file?.path))}catch(e){s.status(400).json({error:e.message})}finally{if(r.file)fs.rmSync(r.file.path,{force:true})}});
app.get('/api/status',(r,s)=>s.json(Object.fromEntries(Object.entries(readyFor(credentials(r.user))).map(([k,v])=>[k,v()]))));app.get('/api/jobs',(r,s)=>s.json(jobs.filter(j=>j.owner===r.user.id).map(({file,key,mediaExpiry,...j})=>j).reverse()));
app.post('/api/jobs',upload.single('video'),async(r,s)=>{try{if(!r.file)throw Error('Select an MP4 or MOV');const ready=readyFor(credentials(r.user));const d=JSON.parse(r.body.details), platforms=[...new Set(d.platforms)].filter(p=>p in ready);if(!platforms.length||platforms.some(p=>!ready[p]()))throw Error('Configure every selected platform first');if(!d.title?.trim())throw Error('Title required');const when=d.when?Date.parse(d.when):Date.now();if(!Number.isFinite(when))throw Error('Invalid schedule');const j={owner:r.user.id,id:crypto.randomUUID(),key:crypto.randomBytes(32).toString('hex'),file:r.file.path,mime:r.file.mimetype,title:d.title,captions:d.captions||{},tags:Array.isArray(d.tags)?d.tags.map(String).slice(0,30):[],when,mediaExpiry:0,results:Object.fromEntries(platforms.map(p=>[p,{state:'queued'}]))};jobs.push(j);await save();s.json({id:j.id})}catch(e){if(r.file)fs.unlinkSync(r.file.path);s.status(400).json({error:e.message})}});
async function request(url,opts={}){const r=await fetch(url,{...opts,signal:AbortSignal.timeout(300000)});const t=await r.text();let d;try{d=JSON.parse(t)}catch{d=t}if(!r.ok||d?.error?.message|| (d?.error?.code&&d.error.code!=='ok'))throw Error(typeof d==='string'?d.slice(0,300):JSON.stringify(d).slice(0,500));return d}
const auth=t=>({Authorization:`Bearer ${t}`});const json=(t,b)=>({method:'POST',headers:{...auth(t),'Content-Type':'application/json'},body:JSON.stringify(b)});const graph=`https://graph.facebook.com/${E.META_VERSION||'v25.0'}`;const meta=(E,endpoint,b)=>request(graph+endpoint,{method:'POST',body:new URLSearchParams({...b,access_token:E.META_TOKEN})});const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function publish(j,p,E){const caption=j.captions[p]||'',size=fs.statSync(j.file).size;const stream=()=>fs.createReadStream(j.file);
if(p==='youtube'){const r=await fetch('https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status',{...json(E.YOUTUBE_TOKEN,{snippet:{title:j.title.slice(0,100),description:caption,tags:j.tags||[],categoryId:'22'},status:{privacyStatus:'public',selfDeclaredMadeForKids:false}}),headers:{...json(E.YOUTUBE_TOKEN,{}).headers,'X-Upload-Content-Length':String(size),'X-Upload-Content-Type':j.mime}});if(!r.ok||!r.headers.get('location'))throw Error('YouTube session failed: '+r.status);return await request(r.headers.get('location'),{method:'PUT',headers:{'Content-Type':j.mime,'Content-Length':String(size)},body:stream(),duplex:'half'})}
if(p==='instagram'){j.mediaExpiry=Date.now()+3600000;await save();const c=await meta(E,`/${E.INSTAGRAM_ID}/media`,{media_type:'REELS',video_url:`${E.PUBLIC_BASE_URL.replace(/\/$/,'')}/media/${j.key}`,caption,share_to_feed:'true'});for(let i=0;i<40;i++){await sleep(15000);const d=await request(`${graph}/${c.id}?fields=status_code`,{headers:auth(E.META_TOKEN)});if(d.status_code==='FINISHED')return await meta(E,`/${E.INSTAGRAM_ID}/media_publish`,{creation_id:c.id});if(['ERROR','EXPIRED'].includes(d.status_code))throw Error('Instagram processing '+d.status_code)}throw Error('Instagram processing timed out; verify before retrying')}
if(p==='facebook'){const d=await meta(E,`/${E.FACEBOOK_PAGE_ID}/video_reels`,{upload_phase:'start'});await request(d.upload_url,{method:'POST',headers:{Authorization:`OAuth ${E.META_TOKEN}`,offset:'0',file_size:String(size),'Content-Type':'application/octet-stream'},body:stream(),duplex:'half'});return await meta(E,`/${E.FACEBOOK_PAGE_ID}/video_reels`,{upload_phase:'finish',video_id:d.video_id,video_state:'PUBLISHED',description:caption})}
if(p==='tiktok'){// Inbox upload: creator completes posting in TikTok.
const chunk= Math.min(size, 32*1024*1024), count=Math.floor(size/chunk);const d=await request('https://open.tiktokapis.com/v2/post/publish/inbox/video/init/',json(E.TIKTOK_TOKEN,{source_info:{source:'FILE_UPLOAD',video_size:size,chunk_size:chunk,total_chunk_count:count}}));for(let i=0;i<count;i++){const start=i*chunk,end=i===count-1?size-1:start+chunk-1;await request(d.data.upload_url,{method:'PUT',headers:{'Content-Type':j.mime,'Content-Length':String(end-start+1),'Content-Range':`bytes ${start}-${end}/${size}`},body:fs.createReadStream(j.file,{start,end}),duplex:'half'})}return {publish_id:d.data.publish_id,note:'Finish posting in TikTok inbox; copy your caption manually.'}}
}
let busy=false;async function tick(){if(busy)return;busy=true;try{for(const j of jobs)if(j.when<=Date.now())for(const [p,r] of Object.entries(j.results))if(r.state==='queued'){r.state='publishing';await save();try{const u=(await q('SELECT * FROM studio_users WHERE id=$1 AND active',[j.owner])).rows[0];if(!u)throw Error('Account inactive');r.response=await publish(j,p,credentials(u));r.state=p==='tiktok'?'inbox submitted':'submitted';}catch(e){r.state='failed or unconfirmed';r.error='Provider request failed; check connection and platform status';}await save()}}finally{busy=false}}setInterval(()=>tick().catch(console.error),5000);app.use((e,r,s,n)=>s.status(400).json({error:'Request failed'}));app.listen(E.PORT||3000,()=>console.log('Pino Studio running')); 
