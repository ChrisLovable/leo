-- Supabase SQL setup for Dikta-Tor historical usage stats.
-- Run this in Supabase SQL Editor.

create extension if not exists pgcrypto;
<!DOCTYPE html>
<html lang="af">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Dikta-Tor — WhatsApp Test Harness</title>
<style>
  :root {
    --gold: #D4AF37;
    --gold-dim: #a8892a;
    --bg: #0A0A0A;
    --surface: #141414;
    --surface2: #1c1c1c;
    --border: #2a2a2a;
    --text: #e8e8e8;
    --text-muted: #888;
    --pass: #4CAF50;
    --fail: #e53935;
    --pending: #555;
    --instruction: #1565c0;
    --rephrase: #6a1b9a;
    --content: #2e7d32;
    --ambiguous: #e65100;
  }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { background: var(--bg); color: var(--text); font-family: 'Courier New', monospace; font-size: 13px; min-height: 100vh; }

  header { border-bottom: 1px solid var(--gold); padding: 16px 24px; display: flex; align-items: center; gap: 16px; flex-wrap: wrap; }
  .logo { font-size: 20px; font-weight: bold; color: var(--gold); letter-spacing: 2px; flex: 1; }
  .version-wrap { display: flex; align-items: center; gap: 8px; }
  .version-wrap label { color: var(--text-muted); font-size: 11px; }
  input[type=text] { background: var(--surface2); border: 1px solid var(--border); color: var(--text); padding: 6px 10px; border-radius: 4px; font-family: inherit; font-size: 13px; width: 80px; }
  input[type=text]:focus { outline: 1px solid var(--gold); }

  .stats { display: flex; gap: 12px; padding: 12px 24px; border-bottom: 1px solid var(--border); flex-wrap: wrap; align-items: center; }
  .stat { background: var(--surface); border: 1px solid var(--border); border-radius: 4px; padding: 6px 14px; text-align: center; min-width: 70px; }
  .stat-num { font-size: 20px; font-weight: bold; }
  .stat-label { font-size: 10px; color: var(--text-muted); text-transform: uppercase; letter-spacing: 1px; margin-top: 2px; }
  .n-total { color: var(--gold); }
  .n-pass { color: var(--pass); }
  .n-fail { color: var(--fail); }
  .n-pending { color: var(--text-muted); }

  .controls { display: flex; gap: 8px; margin-left: auto; flex-wrap: wrap; }
  .btn { padding: 7px 16px; border-radius: 4px; border: 1px solid var(--border); background: var(--surface); color: var(--text); font-family: inherit; font-size: 12px; cursor: pointer; letter-spacing: 0.5px; transition: all 0.15s; }
  .btn:hover { border-color: var(--gold); color: var(--gold); }
  .btn-gold { border-color: var(--gold); color: var(--gold); }
  .btn-gold:hover { background: var(--gold); color: #000; }
  .btn:disabled { opacity: 0.4; cursor: not-allowed; }

  .filters { display: flex; gap: 6px; padding: 10px 24px; border-bottom: 1px solid var(--border); flex-wrap: wrap; }
  .filter { padding: 4px 12px; border-radius: 20px; border: 1px solid var(--border); background: transparent; color: var(--text-muted); font-family: inherit; font-size: 11px; cursor: pointer; letter-spacing: 0.5px; }
  .filter.active { border-color: var(--gold); color: var(--gold); }

  .progress-bar { height: 2px; background: var(--border); }
  .progress-fill { height: 2px; background: var(--gold); width: 0%; transition: width 0.3s; }

  .cases { padding: 0; }
  .case { border-bottom: 1px solid var(--border); padding: 14px 24px; display: grid; grid-template-columns: 36px 1fr 100px 1fr 120px; gap: 12px; align-items: start; transition: background 0.1s; }
  .case:hover { background: var(--surface); }
  .case-num { color: var(--gold-dim); font-size: 12px; padding-top: 2px; }
  .case-input { }
  .case-input-text { color: var(--text); line-height: 1.5; }
  .case-challenge { font-size: 10px; color: var(--text-muted); margin-top: 4px; font-style: italic; }
  .badge { display: inline-block; padding: 2px 8px; border-radius: 3px; font-size: 10px; font-weight: bold; letter-spacing: 0.5px; text-transform: uppercase; margin-top: 2px; }
  .badge-instruction { background: #0d2744; color: #64b5f6; border: 1px solid #1565c0; }
  .badge-rephrase { background: #2a0d44; color: #ce93d8; border: 1px solid #6a1b9a; }
  .badge-content { background: #0d2b0f; color: #81c784; border: 1px solid #2e7d32; }
  .badge-ambiguous { background: #3d1a00; color: #ffb74d; border: 1px solid #e65100; }
  .case-expected { color: var(--text-muted); font-style: italic; line-height: 1.5; font-size: 12px; }
  .case-output { }
  .output-box { background: var(--surface2); border: 1px solid var(--border); border-radius: 4px; padding: 8px; min-height: 40px; color: var(--text); line-height: 1.5; font-size: 12px; white-space: pre-wrap; word-break: break-word; }
  .output-box.empty { color: var(--text-muted); font-style: italic; }
  .output-box.running { border-color: var(--gold); animation: pulse 1s infinite; }
  .output-box.done { border-color: var(--border); }
  @keyframes pulse { 0%,100%{opacity:1} 50%{opacity:0.6} }
  .case-actions { display: flex; flex-direction: column; gap: 6px; align-items: flex-end; }
  .run-btn { padding: 5px 12px; border-radius: 3px; border: 1px solid var(--border); background: transparent; color: var(--text-muted); font-family: inherit; font-size: 11px; cursor: pointer; width: 100%; }
  .run-btn:hover { border-color: var(--gold); color: var(--gold); }
  .mark-btns { display: flex; gap: 4px; width: 100%; }
  .mark-btn { flex: 1; padding: 4px 0; border-radius: 3px; border: 1px solid var(--border); background: transparent; font-family: inherit; font-size: 10px; cursor: pointer; color: var(--text-muted); }
  .mark-btn.pass { border-color: var(--pass); color: var(--pass); background: #0d2b0f; }
  .mark-btn.fail { border-color: var(--fail); color: var(--fail); background: #2b0d0d; }
  .mark-btn:hover:not(.pass):not(.fail) { border-color: var(--text-muted); color: var(--text); }

  .col-header { display: grid; grid-template-columns: 36px 1fr 100px 1fr 120px; gap: 12px; padding: 8px 24px; border-bottom: 1px solid var(--border); background: var(--surface); }
  .col-header span { font-size: 10px; color: var(--text-muted); text-transform: uppercase; letter-spacing: 1px; }

  #status-msg { padding: 8px 24px; font-size: 11px; color: var(--gold); min-height: 28px; border-bottom: 1px solid var(--border); }
</style>
</head>
<body>

<header>
  <div class="logo">DIKTA-TOR // WHATSAPP TEST HARNESS</div>
  <div class="version-wrap">
    <label>VERSION</label>
    <input type="text" id="version" value="v1" placeholder="v1">
  </div>
  <div class="controls">
    <button class="btn" onclick="runAll()" id="run-all-btn">▶ Run All 40</button>
    <button class="btn btn-gold" onclick="downloadResults()" id="dl-btn">↓ Download JSON</button>
    <button class="btn" onclick="resetAll()">↺ Reset</button>
  </div>
</header>

<div class="stats">
  <div class="stat"><div class="stat-num n-total" id="s-total">40</div><div class="stat-label">Total</div></div>
  <div class="stat"><div class="stat-num n-pass" id="s-pass">0</div><div class="stat-label">Pass</div></div>
  <div class="stat"><div class="stat-num n-fail" id="s-fail">0</div><div class="stat-label">Fail</div></div>
  <div class="stat"><div class="stat-num n-pending" id="s-pending">40</div><div class="stat-label">Pending</div></div>
  <div class="stat"><div class="stat-num" id="s-ran" style="color:var(--text-muted)">0</div><div class="stat-label">Ran</div></div>
</div>

<div class="progress-bar"><div class="progress-fill" id="progress"></div></div>
<div id="status-msg">Ready. Enter version label and click Run All.</div>

<div class="filters">
  <button class="filter active" onclick="setFilter('all',this)">All</button>
  <button class="filter" onclick="setFilter('instruction',this)">Instruction</button>
  <button class="filter" onclick="setFilter('rephrase',this)">Rephrase</button>
  <button class="filter" onclick="setFilter('content',this)">Direct content</button>
  <button class="filter" onclick="setFilter('ambiguous',this)">Ambiguous</button>
  <button class="filter" onclick="setFilter('fail',this)">Fails only</button>
  <button class="filter" onclick="setFilter('ran',this)">Ran only</button>
</div>

<div class="col-header">
  <span>#</span><span>Input</span><span>Type</span><span>Expected</span><span>Output / Actions</span>
</div>

<div class="cases" id="cases"></div>

<script>
const CASES = [
  { id:1,  input:"my broer moet vir my 'n aansoekvorm bring", type:"instruction", expected:"Hey, kan jy vir my 'n aansoekvorm bring", challenge:"3rd person → 2nd person" },
  { id:2,  input:"sê vir Jan hy moet my bel", type:"instruction", expected:"Hey Jan, bel my asseblief", challenge:"Indirect instruction → direct message" },
  { id:3,  input:"stuur vir ma 'n boodskap sy moet onthou ons eet saam Vrydag", type:"instruction", expected:"Hey Ma, onthou ons eet saam Vrydag", challenge:"3rd person → direct" },
  { id:4,  input:"ek is op pad", type:"content", expected:"Ek is op pad", challenge:"Direct — should pass through unchanged" },
  { id:5,  input:"sê vir die span die vergadering is verskuif na drie uur", type:"instruction", expected:"Hi span, die vergadering is verskuif na 15:00", challenge:"Instruction + content, 3rd person" },
  { id:6,  input:"ek sal laat wees vanaand", type:"content", expected:"Ek sal laat wees vanaand", challenge:"Direct content — no transformation needed" },
  { id:7,  input:"vertel hom ek het die dokumente gestuur", type:"instruction", expected:"Ek het die dokumente gestuur", challenge:"3rd person ref with 'hom'" },
  { id:8,  input:"los 'n boodskap vir Pieter hy moet die kontrakte teken voor Vrydag", type:"instruction", expected:"Hey Pieter, onthou die kontrakte moet voor Vrydag geteken wees", challenge:"Formal deadline nudge" },
  { id:9,  input:"dankie vir jou hulp gister", type:"content", expected:"Dankie vir jou hulp gister", challenge:"Direct content — pass through" },
  { id:10, input:"vra vir Susan of sy môre beskikbaar is", type:"instruction", expected:"Hey Susan, is jy môre beskikbaar?", challenge:"Indirect question → direct question" },
  { id:11, input:"tell John to send me the report", type:"instruction", expected:"Hey John, can you send me the report", challenge:"English, 3rd person → direct" },
  { id:12, input:"I'm running 10 minutes late", type:"content", expected:"I'm running 10 minutes late", challenge:"Direct — pass through" },
  { id:13, input:"ask her if she got my email", type:"instruction", expected:"Did you get my email?", challenge:"3rd person 'her' → direct you" },
  { id:14, input:"tell them the meeting is cancelled", type:"instruction", expected:"Hi everyone, the meeting is cancelled", challenge:"Plural 3rd person → group message" },
  { id:15, input:"can you let Mike know I'll be there at 2", type:"instruction", expected:"Hey Mike, I'll be there at 2", challenge:"Polite indirect instruction" },
  { id:16, input:"stuur 'n vinnige boodskap ek het die pakkie ontvang", type:"instruction", expected:"Ek het die pakkie ontvang", challenge:"'stuur boodskap' prefix + content" },
  { id:17, input:"the file has been uploaded", type:"content", expected:"The file has been uploaded", challenge:"Statement — pass through" },
  { id:18, input:"sê net dankie", type:"instruction", expected:"Dankie!", challenge:"Instruction to send a single word" },
  { id:19, input:"laat weet hulle ons is klaar", type:"instruction", expected:"Ons is klaar", challenge:"'laat weet' trigger word" },
  { id:20, input:"remind her about the documents", type:"instruction", expected:"Just a reminder about the documents", challenge:"Soft reminder tone" },
  { id:21, input:"ek wil hê jy moet vir my 'n boodskap stuur ons vergadering is môre om nege", type:"ambiguous", expected:"Ons vergadering is môre om 09:00", challenge:"Nested instruction — strip the meta-instruction" },
  { id:22, input:"het jy die brief ontvang", type:"content", expected:"Het jy die brief ontvang?", challenge:"Question — add ? if missing" },
  { id:23, input:"check if he's coming tonight", type:"instruction", expected:"Are you coming tonight?", challenge:"3rd person → direct question" },
  { id:24, input:"just say I'll call back later", type:"instruction", expected:"I'll call back later", challenge:"'just say' prefix" },
  { id:25, input:"stuur vir hom 'n WhatsApp hy moet die kinders haal", type:"instruction", expected:"Onthou die kinders haal", challenge:"Practical reminder, 3rd person" },
  { id:26, input:"skryf 'n boodskap en sê ons is op pad na die hospitaal", type:"instruction", expected:"Ons is op pad na die hospitaal", challenge:"'skryf boodskap' prefix" },
  { id:27, input:"please let everyone know the office will be closed Friday", type:"instruction", expected:"Just a heads up — the office will be closed on Friday", challenge:"Group notification" },
  { id:28, input:"ons het die tender gekry", type:"content", expected:"Ons het die tender gekry!", challenge:"Good news — pass through" },
  { id:29, input:"ask him to confirm by end of day", type:"instruction", expected:"Can you confirm by end of day?", challenge:"Deadline request" },
  { id:30, input:"sê net ek is besig ek sal later terugbel", type:"instruction", expected:"Ek is besig, ek sal later terugbel", challenge:"'sê net' prefix + two clauses" },
  { id:31, input:"stuur vir die groep 'n boodskap die braai is verskuif na Saterdag", type:"instruction", expected:"Hi almal, die braai is verskuif na Saterdag", challenge:"Group message, social context" },
  { id:32, input:"I need you to message Sarah that the invoice is ready", type:"instruction", expected:"Hey Sarah, the invoice is ready", challenge:"'I need you to message' meta wrapper" },
  { id:33, input:"laat hom weet ek het sy geld gestuur", type:"instruction", expected:"Ek het jou geld gestuur", challenge:"3rd → 2nd person possessive" },
  { id:34, input:"yes I can make it", type:"content", expected:"Yes, I can make it", challenge:"Direct reply — pass through" },
  { id:35, input:"vra of hy die adres het", type:"instruction", expected:"Het jy die adres?", challenge:"Indirect question → direct" },
  { id:36, input:"tell him thanks for everything", type:"instruction", expected:"Thanks for everything", challenge:"Simple thanks, strip instruction" },
  { id:37, input:"stuur 'n berig ek sal môre daar wees", type:"instruction", expected:"Ek sal môre daar wees", challenge:"'stuur berig' prefix" },
  { id:38, input:"we need to talk", type:"content", expected:"We need to talk", challenge:"Direct — pass through" },
  { id:39, input:"laat weet wanneer jy klaar is", type:"ambiguous", expected:"Laat weet wanneer jy klaar is", challenge:"Could be instruction or direct message" },
  { id:40, input:"can someone check the booking reference", type:"content", expected:"Can someone check the booking reference?", challenge:"Group question — pass through" },
];

const results = {};
const statuses = {};
CASES.forEach(c => { results[c.id] = null; statuses[c.id] = 'pending'; });

let activeFilter = 'all';
let running = false;

function setFilter(f, el) {
  activeFilter = f;
  document.querySelectorAll('.filter').forEach(b => b.classList.remove('active'));
  el.classList.add('active');
  renderCases();
}

function getVersion() {
  return document.getElementById('version').value.trim() || 'v1';
}

function updateStats() {
  const ran = Object.values(results).filter(r => r !== null).length;
  const pass = Object.values(statuses).filter(s => s === 'pass').length;
  const fail = Object.values(statuses).filter(s => s === 'fail').length;
  document.getElementById('s-pass').textContent = pass;
  document.getElementById('s-fail').textContent = fail;
  document.getElementById('s-pending').textContent = CASES.length - pass - fail;
  document.getElementById('s-ran').textContent = ran;
  document.getElementById('progress').style.width = (ran / CASES.length * 100) + '%';
}

async function runCase(id) {
  const c = CASES.find(x => x.id === id);
  const box = document.getElementById('out-' + id);
  box.className = 'output-box running';
  box.textContent = 'Running...';

  try {
    const res = await fetch('/api/whatsapp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: c.input, language: detectLang(c.input) })
    });
    const data = await res.json();
    const output = data.result || data.text || data.output || data.message || JSON.stringify(data);
    results[id] = output;
    box.textContent = output;
    box.className = 'output-box done';
  } catch (e) {
    results[id] = 'ERROR: ' + e.message;
    box.textContent = 'ERROR: ' + e.message;
    box.className = 'output-box done';
  }
  updateStats();
}

function detectLang(text) {
  const afWords = /\b(vir|die|ek|jy|hy|sy|ons|hulle|het|moet|sê|stuur|boodskap|kan|sal|nie|ook|maar|en|van|na|by|op|in|aan)\b/i;
  return afWords.test(text) ? 'af' : 'en';
}

function markStatus(id, status) {
  statuses[id] = status;
  const pb = document.getElementById('pb-' + id);
  const fb = document.getElementById('fb-' + id);
  if (pb) { pb.className = 'mark-btn' + (status === 'pass' ? ' pass' : ''); }
  if (fb) { fb.className = 'mark-btn' + (status === 'fail' ? ' fail' : ''); }
  updateStats();
}

async function runAll() {
  if (running) return;
  running = true;
  document.getElementById('run-all-btn').disabled = true;
  const filtered = getFiltered();
  for (let i = 0; i < filtered.length; i++) {
    document.getElementById('status-msg').textContent = `Running ${i + 1} of ${filtered.length} — case #${filtered[i].id}...`;
    await runCase(filtered[i].id);
    if (i < filtered.length - 1) await delay(1500);
  }
  document.getElementById('status-msg').textContent = `Done. ${filtered.length} cases ran. Download JSON to share results.`;
  document.getElementById('run-all-btn').disabled = false;
  running = false;
}

function delay(ms) { return new Promise(r => setTimeout(r, ms)); }

function resetAll() {
  CASES.forEach(c => { results[c.id] = null; statuses[c.id] = 'pending'; });
  updateStats();
  renderCases();
  document.getElementById('status-msg').textContent = 'Reset. Ready to run.';
  document.getElementById('progress').style.width = '0%';
}

function downloadResults() {
  const version = getVersion();
  const output = CASES.map(c => ({
    version,
    id: c.id,
    type: c.type,
    input: c.input,
    expected: c.expected,
    actual: results[c.id] || null,
    challenge: c.challenge,
    status: statuses[c.id]
  }));
  const json = JSON.stringify(output, null, 2);
  const a = document.createElement('a');
  a.href = 'data:application/json;charset=utf-8,' + encodeURIComponent(json);
  a.download = 'dikta-tor-whatsapp-' + version + '.json';
  a.click();
}

function getFiltered() {
  return CASES.filter(c => {
    if (activeFilter === 'all') return true;
    if (activeFilter === 'fail') return statuses[c.id] === 'fail';
    if (activeFilter === 'ran') return results[c.id] !== null;
    return c.type === activeFilter;
  });
}

function renderCases() {
  const container = document.getElementById('cases');
  const filtered = getFiltered();
  container.innerHTML = filtered.map(c => `
    <div class="case" id="case-${c.id}">
      <div class="case-num">${c.id}</div>
      <div class="case-input">
        <div class="case-input-text">${escHtml(c.input)}</div>
        <div class="case-challenge">${escHtml(c.challenge)}</div>
      </div>
      <div>
        <span class="badge badge-${c.type}">${c.type}</span>
      </div>
      <div class="case-expected">${escHtml(c.expected)}</div>
      <div class="case-actions">
        <button class="run-btn" onclick="runCase(${c.id})">▶ Run</button>
        <div id="out-${c.id}" class="output-box ${results[c.id] ? 'done' : 'empty'}">${results[c.id] ? escHtml(results[c.id]) : 'not run yet'}</div>
        <div class="mark-btns">
          <button id="pb-${c.id}" class="mark-btn ${statuses[c.id]==='pass'?'pass':''}" onclick="markStatus(${c.id},'pass')">✓ Pass</button>
          <button id="fb-${c.id}" class="mark-btn ${statuses[c.id]==='fail'?'fail':''}" onclick="markStatus(${c.id},'fail')">✗ Fail</button>
        </div>
      </div>
    </div>
  `).join('');
  updateStats();
}

function escHtml(str) {
  if (!str) return '';
  return str.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

renderCases();
</script>
</body>
</html>
create table if not exists public.dikta_usage_daily (
  day date not null,
  route_key text not null,
  hits bigint not null default 0,
  unique_visitors bigint not null default 0,
  openai_requests bigint not null default 0,
  openai_tokens bigint not null default 0,
  elevenlabs_requests bigint not null default 0,
  elevenlabs_audio_bytes bigint not null default 0,
  updated_at timestamptz not null default now(),
  primary key (day, route_key)
);

-- Dedup table for unique visitors per day (privacy-safe hash from server)
create table if not exists public.dikta_unique_visitors_daily (
  day date not null,
  route_key text not null,
  visitor_id text not null,
  created_at timestamptz not null default now(),
  primary key (day, route_key, visitor_id)
);

alter table public.dikta_usage_daily enable row level security;
alter table public.dikta_unique_visitors_daily enable row level security;

-- Do not expose these stats to anon users directly.
drop policy if exists "no_anon_select_dikta_usage_daily" on public.dikta_usage_daily;
create policy "no_anon_select_dikta_usage_daily"
on public.dikta_usage_daily
for select
to anon, authenticated
using (false);

drop policy if exists "no_anon_select_dikta_unique_visitors_daily" on public.dikta_unique_visitors_daily;
create policy "no_anon_select_dikta_unique_visitors_daily"
on public.dikta_unique_visitors_daily
for select
to anon, authenticated
using (false);

-- Service role can write (server uses service role key)
drop policy if exists "service_can_write_dikta_usage_daily" on public.dikta_usage_daily;
create policy "service_can_write_dikta_usage_daily"
on public.dikta_usage_daily
for all
to authenticated
using (true)
with check (true);

drop policy if exists "service_can_write_dikta_unique_visitors_daily" on public.dikta_unique_visitors_daily;
create policy "service_can_write_dikta_unique_visitors_daily"
on public.dikta_unique_visitors_daily
for all
to authenticated
using (true)
with check (true);

-- Atomic increment + unique visitor tracking.
create or replace function public.dikta_log_usage_hit(route_key text, visitor_id text)
returns void
language plpgsql
security definer
as $$
declare
  d date := (now() at time zone 'utc')::date;
begin
  -- Track unique visitor per day per route.
  insert into public.dikta_unique_visitors_daily(day, route_key, visitor_id)
  values (d, route_key, visitor_id)
  on conflict do nothing;

  -- Increment hits and recompute unique_visitors from dedup table.
  insert into public.dikta_usage_daily(day, route_key, hits, unique_visitors, updated_at)
  values (
    d,
    route_key,
    1,
    (select count(*) from public.dikta_unique_visitors_daily uv where uv.day = d and uv.route_key = route_key),
    now()
  )
  on conflict (day, route_key) do update
    set hits = public.dikta_usage_daily.hits + 1,
        unique_visitors = (select count(*) from public.dikta_unique_visitors_daily uv where uv.day = d and uv.route_key = route_key),
        updated_at = now();
end;
$$;

-- Atomic AI usage logging (tokens/audio) per route_key per day.
create or replace function public.dikta_log_ai_usage(
  route_key text,
  openai_requests_inc bigint,
  openai_tokens_inc bigint,
  elevenlabs_requests_inc bigint,
  elevenlabs_audio_bytes_inc bigint
)
returns void
language plpgsql
security definer
as $$
declare
  d date := (now() at time zone 'utc')::date;
begin
  insert into public.dikta_usage_daily(
    day,
    route_key,
    hits,
    unique_visitors,
    openai_requests,
    openai_tokens,
    elevenlabs_requests,
    elevenlabs_audio_bytes,
    updated_at
  )
  values (d, route_key, 0, 0, openai_requests_inc, openai_tokens_inc, elevenlabs_requests_inc, elevenlabs_audio_bytes_inc, now())
  on conflict (day, route_key) do update
    set openai_requests = public.dikta_usage_daily.openai_requests + openai_requests_inc,
        openai_tokens = public.dikta_usage_daily.openai_tokens + openai_tokens_inc,
        elevenlabs_requests = public.dikta_usage_daily.elevenlabs_requests + elevenlabs_requests_inc,
        elevenlabs_audio_bytes = public.dikta_usage_daily.elevenlabs_audio_bytes + elevenlabs_audio_bytes_inc,
        updated_at = now();
end;
$$;

revoke all on function public.dikta_log_usage_hit(text, text) from public;
revoke all on function public.dikta_log_ai_usage(text, bigint, bigint, bigint, bigint) from public;
grant execute on function public.dikta_log_usage_hit(text, text) to authenticated;
grant execute on function public.dikta_log_ai_usage(text, bigint, bigint, bigint, bigint) to authenticated;

create index if not exists dikta_usage_daily_day_idx on public.dikta_usage_daily (day desc);
create index if not exists dikta_unique_visitors_daily_day_idx on public.dikta_unique_visitors_daily (day desc);

