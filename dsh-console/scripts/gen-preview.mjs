// 生成独立可交互预览：取出真实 UI_HTML 与内嵌脚本，注入一个 mock api（localStorage 持久化），
// 让用户无需重启 DSH 就能点开卡片 / 编辑 / 推进，直观看到工作台效果。
import { readFileSync, writeFileSync } from 'node:fs'

const src = readFileSync(new URL('../src/index.ts', import.meta.url), 'utf8')
const m = src.match(/const UI_HTML = (`[\s\S]*?`)\s*;?\s*\n/)
if (!m) { console.error('未找到 UI_HTML'); process.exit(1) }
const html = new Function('return ' + m[1])()

const seedWorks = [
  { id: 'w-demo-1', title: '造个Agent给自己用06：收官之后，补一本资产盘点账', stage: 'candidate', source: 't015', summary: '选题池采用，待开写', body: '', gate: { q1: '', q2: '', q3: '', q4: '', status: 'pending' }, tags: ['AI工具'], created_at: '2026-12-18T09:00:00Z', updated_at: '2026-12-18T09:00:00Z', history: [{ to: 'candidate', at: '2026-12-18T09:00:00Z', note: '从选题池采用' }] },
  { id: 'w-demo-2', title: '为什么你的自动化总是半途而废', stage: 'writing', source: 't014', summary: '正在写，已完成开头', body: '## 开头\n\n很多人的自动化止步于"能跑一次"……\n\n（在这里继续编辑正文，或粘贴会话产出。）', gate: { q1: '', q2: '', q3: '', q4: '', status: 'pending' }, tags: [], created_at: '2026-12-17T09:00:00Z', updated_at: '2026-12-18T09:10:00Z', history: [{ to: 'candidate', at: '2026-12-17T09:00:00Z' }, { to: 'writing', at: '2026-12-18T09:10:00Z', note: '推进到写作中' }] },
  { id: 'w-demo-3', title: '一份可复用的选题体检清单', stage: 'draft', source: 't012', summary: '成稿已完成，待体检', body: '## 体检清单\n\n1. 标题是否具体\n2. 开头是否给利益点\n3. 是否有可操作步骤\n\n（可在此继续编辑。）', gate: { q1: '', q2: '', q3: '', q4: '', status: 'pending' }, tags: [], created_at: '2026-12-16T09:00:00Z', updated_at: '2026-12-18T09:20:00Z', history: [{ to: 'candidate', at: '2026-12-16T09:00:00Z' }, { to: 'writing', at: '2026-12-17T09:00:00Z' }, { to: 'draft', at: '2026-12-18T09:20:00Z', note: '推进到已成稿' }] },
  { id: 'w-demo-4', title: 'Agent 的分水岭：异常发生时，它到底在不在场', stage: 'gate', source: 'result', summary: '体检通过，待读者四问放行', body: '成品文件：自动生产_Agent_的分水岭.html\n\n（既有成品；可在此编辑正文。）', gate: { q1: '', q2: '', q3: '', q4: '', status: 'pending' }, tags: [], created_at: '2026-11-10T03:00:00Z', updated_at: '2026-12-18T09:30:00Z', history: [{ to: 'candidate', at: '2026-11-09T09:00:00Z' }, { to: 'writing', at: '2026-11-09T12:00:00Z' }, { to: 'draft', at: '2026-11-10T02:00:00Z' }, { to: 'gate', at: '2026-11-10T03:00:00Z', note: '体检通过' }] },
  { id: 'w-demo-5', title: '让读者愿意转发的三个细节', stage: 'approved', source: 't009', summary: '四问全过，已放行待发布', body: '## 三个细节\n\n一、开头就给结论……', gate: { q1: '是：新人能看懂', q2: '是：有具体收益', q3: '是：能直接照做', q4: '是：愿意转发', status: 'approved' }, tags: [], created_at: '2026-12-14T09:00:00Z', updated_at: '2026-12-18T09:40:00Z', history: [{ to: 'candidate', at: '2026-12-14T09:00:00Z' }, { to: 'writing', at: '2026-12-15T09:00:00Z' }, { to: 'draft', at: '2026-12-16T09:00:00Z' }, { to: 'gate', at: '2026-12-17T09:00:00Z' }, { to: 'approved', at: '2026-12-18T09:40:00Z', note: '四问全过放行' }] },
  { id: 'w-demo-6', title: '我用 Agent 接管了每周复盘', stage: 'delivered', source: 't007', summary: '已发布送达，流程闭环', body: '## 每周复盘自动化\n\n（完整正文……）', gate: { q1: '是', q2: '是', q3: '是', q4: '是', status: 'approved' }, tags: [], created_at: '2026-12-10T09:00:00Z', updated_at: '2026-12-17T10:00:00Z', history: [{ to: 'candidate', at: '2026-12-10T09:00:00Z' }, { to: 'writing', at: '2026-12-11T09:00:00Z' }, { to: 'draft', at: '2026-12-12T09:00:00Z' }, { to: 'gate', at: '2026-12-13T09:00:00Z' }, { to: 'approved', at: '2026-12-14T09:00:00Z' }, { to: 'delivered', at: '2026-12-17T10:00:00Z', note: '已发布' }] },
]

// 演示工作流：与真实 state/console/workflows.json 的默认工作流一致，
// 预览页点「工作流」能看到并可编辑、启停、模拟运行，不会写入真实数据。
const seedFlows = [
  {
    id: 'daily-scan', name: '每日选题扫描与候选整理',
    description: '定时扫描选题源、批量查重、生成候选清单，并把“选一个开写”作为待办交接给会话。',
    enabled: true, trigger: { type: 'interval', hours: 24, runOnStart: false },
    steps: [
      { id: 'scan', type: 'cli', args: ['topics', 'list', '--days', '14', '--status', '候选'], store: 'topicsRaw', label: '拉取近 14 天候选选题' },
      { id: 'dedupe', type: 'cliBatchCheck', days: 14, dedupDays: 3, status: '候选', store: 'candidates', label: '只查候选选题，产出待写清单' },
      { id: 'saveCandidates', type: 'writeState', file: 'candidates.json', from: 'candidates', label: '保存候选清单' },
      { id: 'handoff', type: 'handoff', title: '从候选中选一个开写', instruction: '在 DSH 会话敲 /gzh-pick <编号>', label: '生成写作待办' }
    ]
  },
  {
    id: 'result-watch', name: '成品完成监测与送达核对',
    description: '轮询 result.json，发现新成品时核对门禁状态并生成放行/送达待办。',
    enabled: false, trigger: { type: 'interval', minutes: 30, runOnStart: false },
    steps: [
      { id: 'readResult', type: 'readState', file: 'result.json', store: 'result', label: '读取最新成品结果' },
      { id: 'checkGate', type: 'gateCheck', label: '核对人工门禁状态' },
      { id: 'handoff', type: 'handoff', title: '核对成品门禁与送达', instruction: '敲 /gzh-status 与 /gzh-gate 确认四问已放行后再发布', label: '生成放行待办' }
    ]
  },
  {
    id: 'review-article', name: '成稿体检',
    description: '对指定文章运行内核 review 体检，结果写入运行日志。',
    enabled: false, trigger: { type: 'manual' },
    steps: [
      { id: 'review', type: 'cli', args: ['review', '{{args.file}}'], store: 'review', label: '运行成稿体检' }
    ]
  }
]

const mockScript = `<script>
(function(){
  var LS={get:function(k){try{return localStorage.getItem(k)}catch(e){return null}},set:function(k,v){try{localStorage.setItem(k,v)}catch(e){}},del:function(k){try{localStorage.removeItem(k)}catch(e){}}};
  window.__GZH_LS=LS;
  var realFetch=window.fetch.bind(window);
  window.fetch=function(url,opt){return window.__gzhPreviewFetch?window.__gzhPreviewFetch(url,opt):Promise.reject(new Error('预览脚本尚未就绪'))};
  var KEY='gzhPreviewWorks';
  var works;
  try{ works=JSON.parse(LS.get(KEY)||'null') }catch(e){}
  if(!Array.isArray(works)){ works=${JSON.stringify(seedWorks)}; LS.set(KEY,JSON.stringify(works)) }
  var FKEY='gzhPreviewFlows';
  var flows;
  try{ flows=JSON.parse(LS.get(FKEY)||'null') }catch(e){}
  if(!Array.isArray(flows)){ flows=${JSON.stringify(seedFlows)}; LS.set(FKEY,JSON.stringify(flows)) }
  var RKEY='gzhPreviewRuns';
  var runs;
  try{ runs=JSON.parse(LS.get(RKEY)||'null') }catch(e){}
  if(!Array.isArray(runs)){ runs=[]; LS.set(RKEY,JSON.stringify(runs)) }
  var STAGES=['candidate','writing','draft','gate','approved','delivered'];
  function save(){ LS.set(KEY,JSON.stringify(works)) }
  function saveFlows(){ LS.set(FKEY,JSON.stringify(flows)) }
  function saveRuns(){ LS.set(RKEY,JSON.stringify(runs)) }
  function resp(status,body){ return { ok:status<400, status:status, headers:{get:function(){return 'application/json'}}, json:async function(){return body}, text:async function(){return JSON.stringify(body)} } }
  window.__gzhPreviewFetch=function(url,opt){
    opt=opt||{}; var u=String(url); var method=(opt.method||'GET').toUpperCase();
    var body={}; try{ body=opt.body?JSON.parse(opt.body):{} }catch(e){}
    var p=u.replace(/^\\/api/,'');
    var mm;
    if(p==='/works'&&method==='GET') return Promise.resolve(resp(200,works.slice()));
    if(p==='/works'&&method==='POST'){ var now=new Date().toISOString(); var w={id:'w-p-'+Date.now(),title:body.title||'未命名作品',stage:'candidate',source:body.source||'',summary:body.summary||'',body:body.body||'',gate:body.gate||{q1:'',q2:'',q3:'',q4:'',status:'pending'},tags:[],created_at:now,updated_at:now,history:[{to:'candidate',at:now,note:'创建作品'}]}; works.unshift(w); save(); return Promise.resolve(resp(200,w)) }
    if(p==='/works/seed') return Promise.resolve(resp(200,{added:0,total:works.length}));
    if((mm=p.match(/^\\/works\\/([^/]+)\\/advance$/))&&method==='POST'){ var w=works.find(function(x){return x.id===mm[1]}); if(!w)return Promise.resolve(resp(404,{error:'作品不存在'})); var i=STAGES.indexOf(w.stage); if(i<0||i===STAGES.length-1)return Promise.resolve(resp(200,{work:w,advanced:false,message:'已在终点'})); if(w.stage==='gate'){ var a=[w.gate.q1,w.gate.q2,w.gate.q3,w.gate.q4].map(function(x){return String(x||'').trim()}); if(a.some(function(x){return !x}))return Promise.resolve(resp(400,{error:'读者四问未答全，不能放行'})); if(a.some(function(x){return /^(否|不确定|不)/.test(x)})){w.gate.status='needs_revision';save();return Promise.resolve(resp(400,{error:'有四问答否，已标记需改稿'}))} w.gate.status='approved'; } var to=STAGES[i+1],now2=new Date().toISOString(); w.stage=to;w.updated_at=now2;w.history=w.history.concat([{from:STAGES[i],to:to,at:now2,note:'推进到下一阶段'}]);save(); return Promise.resolve(resp(200,{work:w,advanced:true,message:'已推进'})) }
    if(p.indexOf('/works/')===0){ var id=p.slice('/works/'.length); var idx=works.findIndex(function(x){return x.id===id}); if(method==='DELETE'){ if(idx>=0)works.splice(idx,1);save();return Promise.resolve(resp(200,{removed:true})) } if(method==='PATCH'){ if(idx<0)return Promise.resolve(resp(404,{error:'作品不存在'})); var ed=['title','source','summary','body','gate','tags']; ed.forEach(function(k){if(body[k]!==undefined)works[idx][k]=body[k]}); works[idx].updated_at=new Date().toISOString();save();return Promise.resolve(resp(200,works[idx])) } if(idx<0)return Promise.resolve(resp(404,{error:'作品不存在'})); return Promise.resolve(resp(200,works[idx])) }
    if(p==='/overview') return Promise.resolve(resp(200,{studio:'预览模式',pluginActive:true,python:'demo',llm:'预览',candidates:1,delivery:{today:2},openTasks:1,lastScan:'2026-12-18 08:00',gate:{status:'pending'},lastResult:null,recentRuns:[]}));
    if(p==='/stats'&&method==='GET'){
      var r1=function(n){return Math.round(n*10)/10},dayOf=function(x){var d=new Date(x);return isNaN(d)?String(x||'').slice(0,10):[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-')};
      var last7=[];for(var k=6;k>=0;k--){var dd=new Date();dd.setDate(dd.getDate()-k);last7.push([dd.getFullYear(),String(dd.getMonth()+1).padStart(2,'0'),String(dd.getDate()).padStart(2,'0')].join('-'))}
      var byStage={};STAGES.forEach(function(x){byStage[x]=0});var rev=0,gateOk=0,cycles=[],daily=last7.map(function(d){return {date:d,created:0,advanced:0}}),dm={};daily.forEach(function(x){dm[x.date]=x});
      works.forEach(function(w){
        if(byStage[w.stage]!==undefined)byStage[w.stage]++;
        if(w.gate&&w.gate.status==='needs_revision')rev++;
        if(w.gate&&w.gate.status==='approved')gateOk++;
        var cd=dayOf(w.created_at);if(dm[cd])dm[cd].created++;
        (w.history||[]).forEach(function(ev){if(!ev.from)return;var hd=dayOf(ev.at);if(dm[hd])dm[hd].advanced++});
        if(w.stage==='delivered'){var last=(w.history||[]).slice().reverse().find(function(ev){return ev.to==='delivered'});var ms=new Date(last?last.at:w.updated_at)-new Date(w.created_at);if(ms>=0)cycles.push(ms/3600000)}
      });
      var tot=works.length,dele=byStage.delivered||0;
      return Promise.resolve(resp(200,{generated_at:new Date().toISOString(),works:{total:tot,byStage:byStage,delivered:dele,conversionRate:tot?r1(dele/tot*100):0,needsRevision:rev,gateApproved:gateOk,avgCycleHours:cycles.length?r1(cycles.reduce(function(a,b){return a+b},0)/cycles.length):null},runs:{total:0,success:0,failed:0,running:0,successRate:0,byWorkflow:[],last7Days:last7.map(function(d){return {date:d,total:0,success:0,failed:0}})},tasks:{total:1,open:1,done:0},candidates:{count:1,latestDate:'2026-12-18'},daily:daily}));
    }
    if(p==='/state/files') return Promise.resolve(resp(200,{files:[]}));
    if(p==='/state/candidates.json') return Promise.resolve(resp(200,{data:{items:[{id:'t015',title:'造个Agent给自己用06',source:'AI工具'}]}}));
    if(p==='/workflows'&&method==='GET') return Promise.resolve(resp(200,flows.slice()));
    if(p==='/workflows'&&method==='POST'){ var fw=body; if(!fw||!fw.id)return Promise.resolve(resp(400,{error:'工作流缺少 id'})); var fi=flows.findIndex(function(x){return x.id===fw.id}); if(fi>=0)flows[fi]=fw;else flows.push(fw); saveFlows(); return Promise.resolve(resp(200,fw)) }
    if((mm=p.match(/^\\/workflows\\/([^/]+)$/))&&method==='DELETE'){ flows=flows.filter(function(x){return x.id!==mm[1]});saveFlows();return Promise.resolve(resp(200,{removed:true})) }
    if((mm=p.match(/^\\/workflows\\/([^/]+)\\/run$/))&&method==='POST'){
      var wf=flows.find(function(x){return x.id===mm[1]}); if(!wf)return Promise.resolve(resp(404,{error:'工作流不存在'}));
      var rid='preview-'+Date.now(),now3=new Date().toISOString();
      var rec={run_id:rid,workflow:wf.id,workflow_name:wf.name,status:'running',started_at:now3,finished_at:null,steps:[],error:''};
      runs.unshift(rec);saveRuns();
      setTimeout(function(){ rec.status='success';rec.finished_at=new Date().toISOString();rec.steps=(wf.steps||[]).map(function(s,i){return {id:s.id,label:s.label||s.id,status:'success',started_at:now3,finished_at:rec.finished_at,message:'预览模式模拟完成'}});saveRuns() },500);
      return Promise.resolve(resp(202,{run_id:rid,status:'running'}));
    }
    if(p==='/runs') return Promise.resolve(resp(200,runs.slice()));
    if((mm=p.match(/^\\/runs\\/([^/]+)$/))){ var rr=runs.find(function(x){return x.run_id===mm[1]}); return rr?Promise.resolve(resp(200,rr)):Promise.resolve(resp(404,{error:'未找到该运行记录'})) }
    if(p==='/tasks') return Promise.resolve(resp(200,[]));
    if(p==='/config') return Promise.resolve(resp(200,{}));
    return realFetch(url,opt);
  };
  window.fetch=window.__gzhPreviewFetch;
})();
<\/script>
`

const banner = `<div style="background:#0f1624;color:#cfe3ff;font:13px/1.6 -apple-system,Segoe UI,sans-serif;padding:10px 18px;border-bottom:1px solid #263145">
<b>📊 成果工作台 · 交互预览</b>　这是真实插件界面的可交互副本：点开任意卡片可<b>查看+编辑</b>，改完点<b>推进到下一步</b>，数据存在浏览器本地。改动不影响真实工作区。
<button onclick="window.__GZH_LS.del('gzhPreviewWorks');location.reload()" style="float:right;background:#2b3a55;color:#cfe3ff;border:1px solid #3d5175;border-radius:6px;padding:3px 10px;cursor:pointer">重置演示数据</button>
</div>
`

const out = html.replace('<script>', banner + mockScript + '<script>')
  .replace("const r=await fetch(API+path,opt);", "const r=await (window.__gzhPreviewFetch?window.__gzhPreviewFetch(API+path,opt):fetch(API+path,opt));")
const target = new URL('../../成果工作台-预览.html', import.meta.url)
writeFileSync(target, out, 'utf8')
console.log('生成预览:', target.pathname, out.length + ' chars')
