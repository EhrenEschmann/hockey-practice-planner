// Browser tests for docs/requirements-routing-auth.md §11 — headless Chrome driven over CDP, the real app served by
// serve.js, and tests/fake-cloud.mjs standing in for Firebase.   Run:  npm run test:routes   (CHROME=/path/to/chrome to override)
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startFakeCloud, pageBackend } from './fake-cloud.mjs';

const APP = 5191, CLOUD = 5192, ORIGIN = `http://localhost:${APP}`;
const CHROME = process.env.CHROME || ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium'].find(existsSync);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const root = new URL('..', import.meta.url).pathname;
const kids = [], dirs = [];

const U = {
  planner: { uid: 'own', email: 'ehren.eschmann@gmail.com', name: 'Ehren' },
  coachA: { uid: 'ca', email: 'Coach.A@example.com', name: 'Coach A' }, coachB: { uid: 'cb', email: 'coachb@example.com', name: 'Coach B' },
  parent: { uid: 'pa', email: 'parent@example.com', name: 'Pat Parent' }, stranger: { uid: 'st', email: 'gran@example.com', name: 'Gran' },
};
const today = new Date(), iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const sunday = (() => { const d = new Date(today.getFullYear(), today.getMonth(), today.getDate()); d.setDate(d.getDate() - d.getDay()); return iso(d); })(); // this week's key
const drill = (id, name, extra = {}) => ({ id, name, duration: 10, notes: `notes for ${name}`, view: { x: 0, y: 0, w: 200, h: 85 }, objects: [], ...extra });
const SEED = { ownerUid: 'own', currentId: 'p1', practices: [
  { id: 'p0', team: 'Mites', date: iso(new Date(+today - 7 * 86400000)), time: '17:00', stage: 'team', updatedAt: 5, drills: [drill('d0', 'Last week')] },
  { id: 'p1', team: 'Mites', date: iso(today), time: '17:00', stage: 'team', updatedAt: 5, sharedWith: ['guest@example.com'], drills: [drill('d1', 'Warmup', { objects: [{ id: 'sk1', type: 'skater', x: 20, y: 40, color: 'blue', number: '1', speed: 20, path: [{ x: 100, y: 40 }] }] }), drill('d2', 'Secret', { hidden: true }), drill('d3', 'Scrimmage')] },
  { id: 'p2', team: 'Mites', date: iso(new Date(+today + 86400000)), stage: 'coaches', updatedAt: 5, drills: [drill('d4', 'Edges')] },
  { id: 'p3', team: 'Mites', date: iso(new Date(+today + 2 * 86400000)), stage: 'draft', updatedAt: 5, drills: [drill('d5', 'Draft drill')] }],
  roster: { updatedAt: 5, teams: [{ id: 't1', name: 'Mites', club: true, weeks: { [sunday]: { tasks: [{ id: 'k1', title: 'Shots', unit: 'shots', target: 25, times: 3 }] } }, coaches: [{ id: 'c1', name: 'Coach A', email: 'coach.a@example.com' }, { id: 'c2', name: 'Coach B', email: 'CoachB@example.com' }],
    players: [{ id: 'pl1', name: 'Sam', contacts: [{ id: 'k1', rel: 'mom', name: 'Pat', email: 'parent@example.com' }] }] }] } };

/** One signed-in (or not) browser: its own Chrome profile, so nothing leaks between personas. */
async function browser(user, { signInAs = null, seed = null } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'hpp-test-')); dirs.push(dir);
  const port = 9500 + kids.length;
  const proc = spawn(CHROME, ['--headless=new', '--disable-gpu', `--remote-debugging-port=${port}`, `--user-data-dir=${dir}`, 'about:blank'], { stdio: 'ignore' }); kids.push(proc);
  let tabs; for (let i = 0; i < 60; i++) { try { tabs = await (await fetch(`http://127.0.0.1:${port}/json`)).json(); break; } catch { await sleep(200); } }
  const ws = new WebSocket(tabs.find(t => t.type === 'page').webSocketDebuggerUrl);
  await new Promise(r => ws.onopen = r);
  let id = 0; const pending = new Map();
  ws.onmessage = m => { const d = JSON.parse(m.data); pending.get(d.id)?.(d); };
  const send = (method, params = {}) => new Promise(r => { pending.set(++id, d => r(d.result)); ws.send(JSON.stringify({ id, method, params })); });
  await send('Page.enable');
  await send('Page.addScriptToEvaluateOnNewDocument', { source: pageBackend(CLOUD, user, signInAs)
    + `;window.confirm = () => true; window.alert = m => { (window.__alerts ||= []).push(m); };`
    + `;window.__gates = []; window.__draws = 0; new MutationObserver(ms => {
        const g = document.querySelector('#present-gate'); if (g && !g.hidden) { const t = document.querySelector('#present-msg').textContent; if (t && !window.__gates.includes(t)) window.__gates.push(t); }
        for (const m of ms) if (m.target.id === 'present-body' && [...m.addedNodes].some(n => n.classList?.contains('pr-head'))) window.__draws++;
      }).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });`
    + (seed ? `;if (!localStorage.getItem('hpp.v1')) localStorage.setItem('hpp.v1', ${JSON.stringify(JSON.stringify(seed))});` : '') });
  const ev = async expr => { const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(`${r.exceptionDetails.exception?.description || r.exceptionDetails.text}\n  in: ${expr}`); return r.result.value; };
  const b = {
    ev,
    open: async path => { await send('Page.navigate', { url: ORIGIN + path }); await sleep(300); await b.settle(); },
    /** wait until the viewer/editor has stopped "checking" and "loading": the sign-in is known and the screen has its live answer (the ↻ has stopped turning) */
    settle: async () => { for (let i = 0; i < 60; i++) { await sleep(150); if (await ev(`!!document.querySelector('#present') && !document.querySelector('#present').classList.contains('syncing') && !['Checking your sign-in…','Loading…'].includes(document.querySelector('#present-gate').hidden ? '' : document.querySelector('#present-msg').textContent)`)) break; } await sleep(250); },
    until: async (expr, what, ms = 6000) => { for (let t = 0; t < ms; t += 150) { if (await ev(expr)) return true; await sleep(150); } fail(`timed out: ${what}`); return false; },
    path: () => ev('location.pathname + location.hash'),
    state: () => ev(`({ path: location.pathname, editor: getComputedStyle(document.querySelector('#layout')).display !== 'none', editorBuilt: !!document.querySelector('#plist-current').textContent,
      msg: document.querySelector('#present-gate').hidden || document.querySelector('#present').hidden ? null : document.querySelector('#present-msg').textContent,
      title: document.querySelector('#present-title').textContent, cards: [...document.querySelectorAll('#present-body .pr-drill header b')].map(x => x.textContent),
      list: [...document.querySelectorAll('#present-body .pl-item')].map(x => x.getAttribute('href')), fb: document.querySelectorAll('#present-body .pr-fb').length,
      signIn: !document.querySelector('#present-signin').hidden, request: !document.querySelector('#present-request').hidden })`),
    click: sel => ev(`document.querySelector(${JSON.stringify(sel)}).click()`),
  };
  return b;
}

let n = 0, failed = 0;
const fail = msg => { failed++; console.log(`  ✗ ${msg}`); };
const ok = (name, cond, detail) => { n++; if (cond) console.log(`  ✓ ${name}`); else fail(`${name}${detail !== undefined ? ` — got ${JSON.stringify(detail)}` : ''}`); };

const app = spawn('node', ['serve.js'], { cwd: root, env: { ...process.env, PORT: String(APP) }, stdio: 'ignore' }); kids.push(app);
const cloud = startFakeCloud(CLOUD);
const reads = (email, path) => cloud.log.filter(l => l.user === email && l.path === path && l.op === 'get');
const waitFor = async (fn, what, ms = 6000) => { for (let t = 0; t < ms; t += 100) { if (fn()) return true; await sleep(100); } fail(`timed out: ${what}`); return false; };
try {
  console.log('planner: "/" is the editor\'s front door, and saving publishes');
  const planner = await browser(U.planner, { seed: SEED });
  await planner.open('/');
  let s = await planner.state();
  ok('planner on "/" lands in /editor/<practice>/<drill>', /^\/editor\/p1\/d\d$/.test(s.path) && s.editor, s);
  await planner.until(`fetch('http://127.0.0.1:${CLOUD}/', { method: 'POST', body: JSON.stringify({ user: ${JSON.stringify(U.planner)}, op: 'get', path: 'people/parent@example.com' }) }).then(r => r.json()).then(r => !!r.data)`, 'publishing after sign-in');
  const H = pid => cloud.db.get(`teams/t1/practices/${pid}`);
  ok('every practice (the draft too) is filed under its team as a header, a body and an index entry', ['p0', 'p1', 'p2', 'p3'].every(pid => H(pid) && cloud.db.has(`teams/t1/practices/${pid}/plan/body`) && cloud.db.get(`practiceIndex/${pid}`)?.teamId === 't1'), [...cloud.db.keys()]);
  const h1 = H('p1');
  ok('the header carries the stage, the sharing lists, its owner and a drill summary but no drills', h1.stage === 'team' && h1.sharedWith.join() === 'guest@example.com' && h1.owner === 'own' && h1.drillCount === 2 && h1.drillNames.join() === 'Warmup,Scrimmage' && !('drills' in h1), h1); // the hidden drill is left out of the summary
  ok('the team, its members and players come from the roster, lower-cased', cloud.db.get('teams/t1')?.name === 'Mites' && cloud.db.get('teams/t1/members/coach.a@example.com')?.role === 'coach' && cloud.db.get('teams/t1/members/coachb@example.com')?.role === 'coach'
    && cloud.db.get('teams/t1/members/parent@example.com')?.role === 'family' && cloud.db.get('teams/t1/players/pl1')?.contacts.join() === 'parent@example.com', [...cloud.db.keys()].filter(k => k.startsWith('teams/t1/') && !k.includes('practices')));
  ok('each person gets their own document naming their teams and role', cloud.db.get('people/coach.a@example.com')?.persona === 'coach' && cloud.db.get('people/coach.a@example.com').teams.t1.role === 'coach'
    && cloud.db.get('people/parent@example.com')?.persona === 'team' && cloud.db.get('people/parent@example.com').teams.t1.players[0].id === 'pl1', cloud.db.get('people/parent@example.com'));

  console.log('anonymous');
  const anon = await browser(null, { signInAs: U.parent });
  await anon.open('/'); s = await anon.state();
  ok('signed out on "/" → sign-in screen, no editor', s.signIn && !s.editor && !s.editorBuilt, s);
  await anon.open('/coach/t1/p1'); s = await anon.state();
  ok('signed out on a practice link → sign-in, nothing fetched', s.signIn && !s.cards.length && !reads(null, 'teams/t1/practices/p1').length, s);
  await anon.click('#present-signin'); await anon.until(`location.pathname === '/team/t1/p1'`, 'after sign-in the parent continues to the practice'); await anon.settle();
  s = await anon.state(); ok('after signing in (as a parent) they continue to the link they opened — as /team/p1', s.path === '/team/t1/p1' && s.cards.length === 3, s);

  console.log('coach');
  const coachA = await browser(U.coachA);
  await coachA.open('/'); s = await coachA.state();
  ok('coach on "/" → /coach/t1, the dashboard: today\'s practice up top, then what is coming', s.path === '/coach/t1' && s.list.join() === '/coach/t1/p1,/coach/t1/p2' && await coachA.ev(`document.querySelectorAll('.dash-card').length === 4 && document.querySelector('.dash-card b').textContent === '1'`), s);
  await coachA.open('/coach/t1/practice'); s = await coachA.state();
  ok('the Practice tab lists all of their practices, today\'s first, then upcoming, then earlier', s.path === '/coach/t1/practice' && s.list.join() === '/coach/t1/p1,/coach/t1/p2,/coach/t1/p0', s);
  await coachA.open('/editor'); s = await coachA.state();
  ok('coach on /editor → /coach/t1; the editor is neither shown nor built', s.path === '/coach/t1' && !s.editor && !s.editorBuilt, s);
  await coachA.open('/coach/t1/p2'); s = await coachA.state();
  ok('coach opens a practice that is out for feedback', s.cards.join() === '1. Edges,* Dismissal' && s.fb === 2, s);
  await coachA.open('/coach/t1/p3'); s = await coachA.state();
  ok('coach on a draft → tried (it might have been open), refused, told it will show up in their list', /isn't available to you/.test(s.msg) && /show up in your list/.test(s.msg) && !s.cards.length, s);
  await coachA.open('/coach/t1/p1'); s = await coachA.state();
  ok('coach view: drills (hidden one left out), notes, a feedback button per drill + overall', s.cards.join() === '1. Warmup,2. Scrimmage,* Dismissal' && s.fb === 3 && await coachA.ev(`document.querySelector('#present-body pre').textContent === 'notes for Warmup'`), s);
  await coachA.click('.pr-fb[data-fb="d1"]'); await coachA.ev(`document.querySelector('#fb-text').value = 'Too long for mites'`); await coachA.click('#fb-send');
  await coachA.until(`document.querySelector('.pr-fb[data-fb="d1"]').textContent.includes('✓')`, 'feedback sent');
  ok('coach feedback is stored under their own id', cloud.db.get('teams/t1/practices/p1/feedback/ca_d1')?.text === 'Too long for mites', [...cloud.db.keys()]);
  await coachA.open('/team/t1/p1'); s = await coachA.state();
  ok('a coach may open the team link: same page, no feedback', s.path === '/team/t1/p1' && s.cards.length === 3 && s.fb === 0, s);

  const coachB = await browser(U.coachB);
  await coachB.open('/coach/t1/p1'); s = await coachB.state();
  ok('coach B sees the practice but not coach A\'s feedback', s.fb === 3 && await coachB.ev(`![...document.querySelectorAll('.pr-fb')].some(b => b.textContent.includes('✓'))`)
    && !cloud.log.some(l => l.user === 'coachb@example.com' && l.path.includes('feedback') && l.op === 'get'), s);
  ok('coach B has an offline copy now', await coachB.ev(`!!localStorage.getItem('hpp.viewcache.p1')`));

  console.log('team');
  const parent = await browser(U.parent);
  await parent.open('/'); s = await parent.state();
  ok('parent on "/" → /team/t1 with the released practices', s.path === '/team/t1' && s.list.join() === '/team/t1/p1,/team/t1/p0', s);
  await parent.open('/coach/t1/p1'); s = await parent.state();
  ok('parent on a coach link → the matching team link', s.path === '/team/t1/p1' && s.cards.length === 3 && s.fb === 0, s);
  await parent.ev('history.back()'); await sleep(800); await parent.settle();
  ok('Back does not bounce through the redirect', (await parent.path()) === '/team/t1', await parent.path());
  await parent.open('/coach'); ok('parent on /coach → /team/t1', (await parent.path()) === '/team/t1');
  await parent.open('/editor/p1/d1'); s = await parent.state(); ok('parent on /editor → /team/t1, no editor', s.path === '/team/t1' && !s.editor && !s.editorBuilt, s);
  await parent.open('/team/t1/p2'); s = await parent.state();
  ok('parent on a practice still with the coaches → tried, refused, nothing revealed', /isn't available to you/.test(s.msg) && !s.title && !s.cards.length, s);
  await parent.open('/#view=own/p1'); ok('old #view= link → the new URL (and on to /team for a parent)', (await parent.path()) === '/team/t1/p1', await parent.path());
  await coachA.open('/#team%3Down%2Fp1'); ok('old percent-encoded #team= link → /team/p1', (await coachA.path()) === '/team/t1/p1', await coachA.path());
  await coachA.open('/coach/t1/p1/extra/bits'); ok('unknown path → "/" → home', (await coachA.path()) === '/coach/t1', await coachA.path());

  console.log('which practice is this: team + date dropdown of practices released to the team, and the red banner');
  const when = b => b.ev(`({ team: document.querySelector('#present-when').hidden ? null : document.querySelector('#when-team').textContent,
    options: [...document.querySelectorAll('#when-select option')].map(o => o.textContent), picked: document.querySelector('#when-select').selectedOptions[0]?.textContent,
    warn: document.querySelector('#present-warn').hidden ? null : document.querySelector('#present-warn').textContent })`);
  const pick = async (b, path) => { await b.ev(`(s => { s.value = ${JSON.stringify(path)}; s.dispatchEvent(new Event('change')); })(document.querySelector('#when-select'))`); await b.until(`location.pathname === ${JSON.stringify(path)}`, `dropdown → ${path}`); await b.settle(); };
  const wd = d => `${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getDay()]} ${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}/${d.getFullYear()}`;
  const lastWeek = new Date(+today - 7 * 86400000);
  await coachA.open('/coach/t1/p1'); let w = await when(coachA);
  const tomorrow = new Date(+today + 86400000);
  ok('today\'s practice: team named, a coach\'s dropdown lists everything sent to the coaches or the team (never a draft), today picked, no banner',
    w.team === 'Mites' && w.options.join('|') === `${wd(lastWeek)} @ 05:00 PM|${wd(today)} @ 05:00 PM · today|${wd(tomorrow)}` && w.picked.startsWith(wd(today)) && w.warn === null, w);
  await pick(coachA, '/coach/t1/p0'); w = await when(coachA);
  ok('an older practice picked from the dropdown gets the red banner naming today\'s', /older practice/.test(w.warn || '') && w.warn.includes(`Today’s practice is ${wd(today)} @ 05:00 PM`), w);
  await coachA.click('#present-warn'); await coachA.until(`location.pathname === '/coach/t1/p1'`, 'banner jumps to the practice on the calendar'); await coachA.settle();
  await coachA.open('/coach/t1/p2'); w = await when(coachA);
  ok('a practice still with the coaches is an ordinary entry for a coach, with the banner pointing back at today\'s', w.picked.startsWith(wd(tomorrow)) && w.options.length === 3 && /future practice/.test(w.warn || '') && w.warn.includes(`Today’s practice is ${wd(today)}`), w);
  await parent.open('/team/t1/p1'); w = await when(parent);
  ok('a parent gets the same dropdown: the practices released to the team', w.options.length === 2 && w.picked.includes('today') && w.warn === null, w);
  await parent.open('/team'); ok('no practice bar or banner on the list', (await when(parent)).team === null && (await when(parent)).warn === null);

  console.log('audit log: views, plays and reactions reach the planner');
  let since = Date.now();
  const viewsOf = email => [...cloud.db.entries()].filter(([k, v]) => k.startsWith('teams/t1/practices/p1/views/') && v.email === email && v.at >= since).map(([, v]) => v);
  await coachA.open('/coach/t1/p1');
  await coachA.ev(`localStorage.setItem('hpp.viewmode', 'list')`); await coachA.open('/coach/t1/p1'); await sleep(2600); // list mode: cards on screen log a view after 2 s
  await coachA.ev(`document.querySelector('#present-body .pr-drill[data-did="d3"]').scrollIntoView()`); await sleep(2600); // …and the one scrolled to
  ok('a coach reading the plan logs a view of each drill on screen', viewsOf('coach.a@example.com').filter(v => v.action === 'view').map(v => v.drillName).sort().join() === 'Scrimmage,Warmup', viewsOf('coach.a@example.com'));
  await coachA.click('#present-body .pr-drill[data-did="d1"] .pr-play'); await sleep(400);
  ok('pressing ▶ logs a play', viewsOf('coach.a@example.com').some(v => v.action === 'play' && v.drillId === 'd1'), viewsOf('coach.a@example.com'));
  await coachA.click('#present-body .pr-react-btn'); await sleep(400);
  ok('a reaction after practice is logged', viewsOf('coach.a@example.com').some(v => v.action === 'react' && v.emoji === '😀'), viewsOf('coach.a@example.com'));
  since = Date.now(); await parent.ev(`localStorage.setItem('hpp.viewmode', 'focus')`); await parent.open('/team/t1/p1');
  await parent.ev(`document.querySelector('#present-jump').click(); document.querySelector('#present-picker-list li[data-i="0"]').click()`); await sleep(2600); // focus mode: the card on screen (after 5 PM the link lands on Dismissal, so pick the first drill)
  ok('a parent in rink mode logs the drill on screen, as the team', viewsOf('parent@example.com').some(v => v.action === 'view' && v.audience === 'team'), viewsOf('parent@example.com'));
  await parent.click('#present-next'); await sleep(2600);
  ok('…and the next one after swiping', viewsOf('parent@example.com').filter(v => v.action === 'view').length === 2, viewsOf('parent@example.com'));
  const before = viewsOf('parent@example.com').length; await parent.click('#present-prev'); await sleep(2600);
  ok('flipping back within 5 minutes does not log the same drill again', viewsOf('parent@example.com').length === before);
  await planner.open('/coach/t1/p1'); await sleep(2600);
  ok('the planner\'s own preview is logged too, marked as the planner', viewsOf('ehren.eschmann@gmail.com').some(v => v.action === 'view' && v.audience === 'planner'), viewsOf('ehren.eschmann@gmail.com'));
  await planner.open('/editor/p1'); await planner.click('#btn-new-practice'); await planner.click('#btn-views'); await sleep(600);
  const logText = await planner.ev(`document.querySelector('#viewlog-body').textContent`);
  ok('the planner\'s Views log shows who viewed and played what', /Coach A/.test(logText) && /Pat Parent/.test(logText) && /Reactions after practice/.test(logText) && /1\. Warmup/.test(logText), logText.slice(0, 300));

  console.log('the team\'s app: tabs change screens in place, and a returning visit starts on its screen');
  await parent.open('/team/t1');
  ok('a returning visit never shows the "checking" card: it opens on its screen from what the device kept', !(await parent.ev(`window.__gates.join('|')`)).includes('Checking'), await parent.ev(`window.__gates`));
  await parent.ev(`window.__stay = 1`);
  await parent.click('#present-tabs a[href="/team/t1/games"]'); await parent.until(`location.pathname === '/team/t1/games'`, 'the Games tab');
  ok('a tap on the tab bar changes the screen without loading the page again', await parent.ev(`window.__stay === 1 && document.querySelector('#present-tabs .pr-tab.active span').textContent === 'Games'`));
  await parent.ev('history.back()'); await parent.until(`location.pathname === '/team/t1'`, 'Back from the Games tab');
  ok('…and Back returns to the tab before, on the same page', await parent.ev(`window.__stay === 1 && document.querySelectorAll('#present-body .pl-item').length === 2`));
  await parent.click('#present-body a.pl-item[href="/team/t1/p1"]');
  ok('a practice the list points at opens at once (it was fetched ahead), still on the same page', await parent.ev(`window.__stay === 1 && document.querySelectorAll('#present-body .pr-drill').length === 3`));
  await parent.open('/team/t1/p1');
  ok('a practice this device already has is drawn once: the live copy matched it, so nothing was redrawn', (await parent.ev(`window.__draws`)) === 1 && (await parent.state()).cards.length === 3, await parent.ev(`window.__draws`));
  await coachA.open('/coach/t1/p1');
  ok('…for a coach too, feedback buttons and all', (await coachA.ev(`window.__draws`)) === 1 && (await coachA.state()).fb === 3, await coachA.ev(`window.__draws`));
  const ghost = await browser(null);
  await ghost.open('/');
  await ghost.ev(`localStorage.setItem('hpp.session', JSON.stringify({ uid: 'pa', email: 'parent@example.com', name: 'Pat Parent', isAnonymous: false }));
    localStorage.setItem('hpp.inbox.parent@example.com', JSON.stringify({ persona: 'team', teams: { t1: { name: 'Mites', role: 'family' } } }));
    localStorage.setItem('hpp.teamlist.t1', JSON.stringify([{ pid: 'p1', role: 'team', stage: 'team', team: 'Mites', teamId: 't1', date: '${iso(today)}', time: '17:00' }]))`);
  await ghost.open('/team/t1'); s = await ghost.state();
  ok('a remembered session that is no longer signed in ends at the sign-in screen, with nothing of its list left behind', s.signIn && !s.list.length && await ghost.ev(`!localStorage.getItem('hpp.session')`) && !cloud.log.some(l => l.user === null && l.path.startsWith('teams/t1/practices')), s);

  console.log('weekly tasks: a family logs its player\'s week; the numbers are there on coming back, and for the coach');
  const dow = today.getDay(), statDoc = () => cloud.db.get(`teams/t1/stats/pl1_${sunday}`), plus5 = `#tasks-mount button[data-inc="5"][data-task="k1"][data-day="${dow}"]`;
  await parent.open('/team/t1/tasks'); await parent.until(`!!document.querySelector('${plus5}')`, 'the week\'s grid');
  await parent.click(plus5); await waitFor(() => statDoc()?.values?.k1 === 5, 'the tap is saved');
  ok('a tap on today logs it for the player', statDoc()?.days?.[dow]?.k1 === 5 && statDoc().by === 'parent@example.com', statDoc());
  await parent.ev(`window.__stay = 2`);
  await parent.click('#present-tabs a[href="/team/t1"]'); await parent.until(`location.pathname === '/team/t1'`, 'the Practice tab');
  await parent.click('#present-tabs a[href="/team/t1/tasks"]');
  ok('back on the Tasks tab the grid is there at once, with what was logged', await parent.ev(`window.__stay === 2 && document.querySelector('#tasks-mount .club-grid tr.today .dval')?.textContent === '5'`), await parent.ev(`document.querySelector('#tasks-mount')?.textContent.slice(0, 200)`));
  await parent.click(plus5); await waitFor(() => statDoc()?.values?.k1 === 10, 'the second tap is saved');
  ok('a second tap adds to the first: the week is saved from the numbers that are there, not from scratch', statDoc()?.days?.[dow]?.k1 === 10, statDoc());
  await coachA.open('/coach/t1/tasks'); await coachA.until(`!!document.querySelector('#tasks-mount input[data-log="k1"][data-kind="total"][data-player="pl1"]')`, 'the weekly output, open for typing once the numbers are in');
  ok('the coach\'s weekly output shows what the family logged', await coachA.ev(`document.querySelector('#tasks-mount input[data-log="k1"][data-kind="total"][data-player="pl1"]').value === '10'`));
  await coachA.click('#present-tabs a[href="/coach/t1"]'); await coachA.until(`location.pathname === '/coach/t1'`, 'the dashboard');
  ok('…and the dashboard has the week at once, from the same numbers', await coachA.ev(`/Shots/.test(document.querySelector('.dash-box')?.textContent || '') && /1 of 1 player logged something/.test(document.querySelector('.dash-box').textContent)`), await coachA.ev(`document.querySelector('.dash-box')?.textContent`));

  console.log('survey: a family answers for its player, and the tab shows the answer on the way back');
  cloud.db.set('polls/q1', { id: 'q1', team: 'Mites', question: 'Coming Saturday?', options: ['Yes', 'No'], createdAt: Date.now() });
  cloud.db.set('polls/q1/answers/tokA', { player: 'Sam' });
  cloud.db.set('teams/t1/polls/q1', { id: 'q1', question: 'Coming Saturday?', createdAt: Date.now(), players: [{ id: 'pl1', name: 'Sam', token: 'tokA' }] });
  await parent.open('/team/t1/questions'); await parent.until(`!!document.querySelector('.qt-player')`, 'the survey');
  ok('the Survey tab shows a family its own skater\'s question, unanswered', await parent.ev(`document.querySelectorAll('.qt-player').length === 1 && document.querySelector('.qt-player span').textContent === 'not answered'`));
  await parent.ev(`window.__stay = 3`);
  await parent.click('.qt-player'); await parent.until(`!!document.querySelector('.ask-opt[data-opt="Yes"]')`, 'the answer page');
  await parent.click('.ask-opt[data-opt="Yes"]'); await parent.click('#ask-save'); await waitFor(() => cloud.db.get('polls/q1/answers/tokA')?.choice === 'Yes', 'the answer is saved');
  await parent.until(`/Saved/.test(document.querySelector('#ask-status')?.textContent || '')`, 'the answer page says so');
  await parent.click('#ask-back'); await parent.until(`location.pathname === '/team/t1/questions' && document.querySelector('#ask-screen').hidden`, 'back on the Survey tab');
  ok('…and back on the tab the answer just given is already there, without a page load', await parent.ev(`window.__stay === 3 && document.querySelector('.qt-player span')?.textContent === 'Yes'`), await parent.ev(`document.querySelector('#present-body').textContent.slice(0, 200)`));

  console.log('planner: feedback, previews');
  await planner.open('/editor/p1');
  await planner.until(`document.querySelector('#btn-feedback').textContent.includes('1')`, 'feedback badge');
  ok('planner sees unresolved feedback on the practice and on the drill', await planner.ev(`document.querySelector('#drill-list .dfb')?.textContent === '💬1' && document.querySelector('#plist-current').textContent.includes('💬1')`));
  await planner.click('#btn-feedback');
  ok('feedback panel shows who said what, by drill', await planner.ev(`document.querySelector('#feedback-body').textContent.includes('Too long for mites') && document.querySelector('#feedback-body').textContent.includes('Coach A') && document.querySelector('.fb-group h3').textContent.includes('1. Warmup')`));
  await planner.click('#feedback-body [data-fact="resolve"]');
  await planner.until(`!document.querySelector('#btn-feedback').textContent.includes('1')`, 'resolve clears the badge');
  ok('resolving is saved', cloud.db.get('teams/t1/practices/p1/feedback/ca_d1')?.resolved === true);
  await planner.open('/coach/t1/p3'); s = await planner.state();
  ok('planner previews a draft as coaches will see it', s.path === '/coach/t1/p3' && s.cards[0] === '1. Draft drill' && /coach view/.test(s.title) && s.fb === 0, s);
  await planner.open('/coach/t1/practice'); s = await planner.state();
  ok('the planner\'s coach view lists the draft too, marked, so it can be previewed before it goes out', s.list.join() === '/coach/t1/p1,/coach/t1/p2,/coach/t1/p3,/coach/t1/p0' && await planner.ev(`document.querySelector('.pl-item[href="/coach/t1/p3"] .pl-draft')?.textContent === 'draft' && !document.querySelector('.pl-item[href="/coach/t1/p1"] .pl-draft')`), s);
  await planner.open('/team'); s = await planner.state();
  ok('planner previews the team\'s list: released practices only', s.list.join() === '/team/t1/p1,/team/t1/p0', s);

  console.log('request access');
  const gran = await browser(U.stranger);
  await gran.open('/coach/t1/p1'); s = await gran.state();
  ok('someone on no roster → /request-access (the practice was tried in case it was open, and refused)', s.path === '/request-access' && s.request, s);
  await gran.until(`fetch('http://127.0.0.1:${CLOUD}/', { method: 'POST', body: JSON.stringify({ user: ${JSON.stringify(U.planner)}, op: 'get', path: 'attempts/st' }) }).then(r => r.json()).then(r => !!r.data)`, 'failed sign-in recorded');
  ok('the failed sign-in is recorded: who, and the link they opened', cloud.db.get('attempts/st')?.email === 'gran@example.com' && cloud.db.get('attempts/st').path === '/coach/t1/p1' && cloud.db.get('attempts/st').count === 1, cloud.db.get('attempts/st'));
  await planner.open('/editor/p1'); await planner.until(`document.querySelector('#btn-team').textContent.includes('(1)')`, 'sign-in badge');
  await planner.click('#btn-team');
  ok('the planner sees it under "Signed in without access", with a way to add them', await planner.ev(`(r => !!r && r.textContent.includes('gran@example.com') && r.textContent.includes('signed in without access') && r.textContent.includes('/coach/t1/p1') && !!r.querySelector('[data-act="req-family"]'))(document.querySelector('.req-row[data-kind="attempt"]'))`));
  await planner.click('#team-close');
  await gran.ev(`document.querySelector('#req-note').value = "Sam's grandma"`); await gran.click('#req-send');
  await gran.until(`/Request sent/.test(document.querySelector('#present-msg').textContent)`, 'request sent');
  ok('the request is filed in their own name', cloud.db.get('requests/st')?.email === 'gran@example.com' && cloud.db.get('requests/st').role === 'team' && cloud.db.get('requests/st').note === "Sam's grandma", cloud.db.get('requests/st'));
  await planner.open('/editor/p1');
  await planner.until(`document.querySelector('#btn-team').textContent.includes('(1)')`, 'request badge');
  await planner.click('#btn-team');
  ok('the planner sees the request in 👥 Team', await planner.ev(`document.querySelector('.req-row')?.textContent.includes("Sam's grandma")`));
  await planner.click('.req-row [data-act="req-family"]');
  await gran.until(`location.pathname === '/team/t1/p1'`, 'approved requester is let in without a new link', 8000); await gran.settle();
  s = await gran.state();
  ok('approved as family → the page they first opened, as the team sees it', s.path === '/team/t1/p1' && s.cards.length === 3, s);
  ok('approval put them on the roster and cleared the request', cloud.db.get('users/own/meta/roster').teams[0].players[0].contacts.some(k => k.email === 'gran@example.com') && !cloud.db.has('requests/st'));
  await sleep(400); ok('…and retired the sign-in record', !cloud.db.has('attempts/st'));

  console.log('revocation and pulling back');
  await planner.click('#team-body [data-cid="c2"] [data-act="delcoach"]');
  await planner.until(`fetch('http://127.0.0.1:${CLOUD}/', { method: 'POST', body: JSON.stringify({ user: ${JSON.stringify(U.planner)}, op: 'get', path: 'teams/t1/members/coachb@example.com' }) }).then(r => r.json()).then(r => !r.data)`, 'roster change reaches the team\'s members');
  await coachB.until(`location.pathname === '/request-access'`, 'coach B loses the open practice live', 8000);
  ok('a coach removed from the roster loses the practice (live) and the offline copy', await coachB.ev(`!localStorage.getItem('hpp.viewcache.p1') && !document.querySelectorAll('#present-body .pr-drill').length`) && !cloud.db.has('people/coachb@example.com'));
  await coachB.open('/coach/t1/p1'); s = await coachB.state();
  ok('…and is now a stranger: request access, nothing fetched', s.path === '/request-access' && s.request, s);
  await planner.click('#team-close'); await planner.click('#btn-new-practice'); await planner.click('#btn-stage-back');
  await parent.open('/team/t1/p1'); // parent had it; now pulled back to "coaches"
  await parent.until(`/isn't available/.test(document.querySelector('#present-msg').textContent)`, 'pulled back from the team', 8000);
  ok('pulling a practice back from the team removes the families\' access', H('p1').stage === 'coaches');
  await coachA.open('/coach/t1/p1'); s = await coachA.state(); ok('coaches keep theirs', s.cards.length === 3, s);

  console.log('planner: a practice moved to another team stays on the device');
  await planner.open('/editor/p3');
  await planner.click('#btn-team'); await planner.click('#team-add');
  await planner.ev(`(() => { const el = document.querySelector('#team-body input[data-field="teamname"]'); el.value = 'Squirts'; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await planner.click('#team-close');
  const squirts = await planner.ev(`JSON.parse(localStorage.getItem('hpp.v1')).roster.teams.find(t => t.name === 'Squirts').id`);
  await waitFor(() => cloud.db.has(`teams/${squirts}`), 'the new team is published');
  await planner.ev(`(() => { const el = document.querySelector('#practice-team'); el.dispatchEvent(new Event('focus')); el.value = 'Squirts'; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await waitFor(() => cloud.db.has(`teams/${squirts}/practices/p3`) && !cloud.db.has('teams/t1/practices/p3'), 'the practice is filed under its new team in the cloud');
  await sleep(400);
  ok('changing a practice\'s team moves it in the cloud and keeps it open in the editor', await planner.ev(`JSON.parse(localStorage.getItem('hpp.v1')).practices.some(p => p.id === 'p3' && p.teamId === ${JSON.stringify(squirts)} && !p.deleted) && document.querySelector('#plist-current').textContent.startsWith('Squirts') && document.querySelector('#team-current').textContent === 'Squirts'`),
    await planner.ev(`({ open: document.querySelector('#plist-current').textContent, team: document.querySelector('#team-current').textContent, has: JSON.parse(localStorage.getItem('hpp.v1')).practices.map(p => p.id + '@' + p.teamId) })`));

  console.log('planner: importing a file makes a new draft under the team being worked on, with the date and time asked first');
  // The file is a practice that was released to the Mites, with an extra email on it; the editor is on Squirts.
  const file = { format: 'hockey-practice-planner', version: 1, practice: { id: 'p1', team: 'Mites', teamId: 't1', date: '2026-01-05', time: '17:00', stage: 'team', sentTeamAt: 5, open: true, sharedWith: ['guest@example.com'], owner: 'own', updatedAt: 5,
    drills: [{ id: 'd1', name: 'Warmup', duration: 10, notes: 'easy laps', view: { x: 0, y: 0, w: 200, h: 85 }, objects: [], upload: { cloud: true } }] } };
  const count0 = await planner.ev(`JSON.parse(localStorage.getItem('hpp.v1')).practices.length`);
  await planner.ev(`(() => { const dt = new DataTransfer(); dt.items.add(new File([${JSON.stringify(JSON.stringify(file))}], 'mites.hpp.json', { type: 'application/json' })); const el = document.querySelector('#file-import'); el.files = dt.files; el.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await planner.until(`!document.querySelector('#plist-form').hidden`, 'the import form opens');
  ok('the import form asks first: the current team, and the file\'s date and start time, ready to change', await planner.ev(`document.querySelector('#plist-form-title').textContent === 'Import practice' && document.querySelector('#new-team').value === 'Squirts' && document.querySelector('#new-date').value === '01/05/2026' && document.querySelector('#new-time').value === '17:00' && document.querySelector('#plist-submit').textContent === 'Import' && JSON.parse(localStorage.getItem('hpp.v1')).practices.length === ${count0}`),
    await planner.ev(`({ title: document.querySelector('#plist-form-title').textContent, team: document.querySelector('#new-team').value, date: document.querySelector('#new-date').value, time: document.querySelector('#new-time').value })`));
  await planner.ev(`(() => { document.querySelector('#new-date').value = '12/09/2026'; document.querySelector('#new-time').value = '18:15'; document.querySelector('#plist-form').requestSubmit(); })()`);
  const imp = await planner.ev(`(d => ({ n: d.practices.length, cur: d.practices.find(p => p.id === d.currentId), open: document.querySelector('#plist-current').textContent }))(JSON.parse(localStorage.getItem('hpp.v1')))`);
  ok('it is a new practice under that team, on the date and time entered', imp.n === count0 + 1 && imp.cur.id !== 'p1' && imp.cur.teamId === squirts && imp.cur.team === 'Squirts' && imp.cur.date === '2026-12-09' && imp.cur.time === '18:15' && imp.cur.drills[0].name === 'Warmup' && imp.cur.drills[0].notes === 'easy laps' && imp.open.startsWith('Squirts — 12/09/2026'), imp);
  ok('…and a draft: nothing of who the file\'s practice was shared with comes along', imp.cur.stage === 'draft' && !imp.cur.sharedWith && !imp.cur.open && !imp.cur.sentTeamAt && !imp.cur.drills[0].upload, imp.cur);
  await waitFor(() => cloud.db.has(`teams/${squirts}/practices/${imp.cur.id}`), 'the import is saved under its team');
  ok('the cloud has it under the chosen team as a draft, and the original is untouched', cloud.db.get(`teams/${squirts}/practices/${imp.cur.id}`)?.stage === 'draft' && !cloud.db.has(`teams/t1/practices/${imp.cur.id}`) && H('p1').teamId === 't1', cloud.db.get(`teams/${squirts}/practices/${imp.cur.id}`));
  ok('the date and start time can still be changed afterwards (✎ Practice)', await planner.ev(`(() => { const set = (id, v) => { const el = document.querySelector(id); el.dispatchEvent(new Event('focus')); el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); }; set('#practice-date', '12/16/2026'); set('#practice-time', '19:00'); const d = JSON.parse(localStorage.getItem('hpp.v1')); const p = d.practices.find(x => x.id === d.currentId); return p.date === '2026-12-16' && p.time === '19:00'; })()`));

  console.log('sign out');
  await coachA.click('#present-account'); await coachA.click('#present-signout');
  await coachA.until(`!document.querySelector('#present-signin').hidden`, 'signed out');
  ok('signing out drops the offline copies, the cached list and the remembered session', await coachA.ev(`!Object.keys(localStorage).some(k => k.startsWith('hpp.viewcache.') || k.startsWith('hpp.inbox.') || k === 'hpp.session')`));} catch (e) { failed++; console.log(`\n  ✗ crashed: ${e.stack || e}`); }

console.log(`\n${n - failed < 0 ? 0 : n - failed} / ${n} passed${failed ? ` — ${failed} failed` : ''}`);
for (const k of kids) k.kill();
cloud.close();
await sleep(300);
for (const d of dirs) { try { rmSync(d, { recursive: true, force: true }); } catch { /* chrome may still hold it */ } }
process.exit(failed ? 1 : 0);
