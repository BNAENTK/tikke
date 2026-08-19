// 렌더러 콘솔 감사 — 배포 전 필수 점검.
//   1) pnpm dev -- --remote-debugging-port=9222 로 앱을 띄운다
//   2) node scripts/console-audit.mjs
// 주요 화면을 순회하며 콘솔 error/warning 과 미처리 예외를 모아 보여준다.
// CORS 로 원격 스위치가 죽은 적이 있는데(2026-08-20) 콘솔만 봤으면 즉시 잡혔다.
const list = await (await fetch('http://127.0.0.1:9222/json/list')).json();
const page = list.find((t) => t.type === 'page' && t.title === 'Tikke');
if (!page) { console.log('renderer 없음'); process.exit(1); }
const ws = new WebSocket(page.webSocketDebuggerUrl);
let id = 0; const pending = new Map();
const errs = [], warns = [];
const send = (m, p) => { const i = ++id; ws.send(JSON.stringify({ id: i, method: m, params: p })); return new Promise(r => pending.set(i, r)); };
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.method === 'Log.entryAdded') {
    const t = String(m.params?.entry?.text ?? '').slice(0, 160);
    if (m.params.entry.level === 'error') errs.push(t);
    else if (m.params.entry.level === 'warning') warns.push(t);
  }
  if (m.method === 'Runtime.consoleAPICalled') {
    const lvl = m.params.type;
    const t = (m.params.args || []).map(a => String(a.value ?? a.description ?? '')).join(' ').slice(0, 160);
    if (lvl === 'error') errs.push(t);
    else if (lvl === 'warning') warns.push(t);
  }
  if (m.method === 'Runtime.exceptionThrown') {
    errs.push('EXCEPTION: ' + String(m.params?.exceptionDetails?.exception?.description ?? '').slice(0, 160));
  }
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
};
await new Promise(r => (ws.onopen = r));
await send('Log.enable'); await send('Runtime.enable');

const run = (expr) => send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true });

// 주요 화면을 순회하며 콘솔을 모은다
const menus = ['홈', '단골 카드', '탑기프트', 'TTS', '이벤트 로그', '선물 사운드'];
for (const name of menus) {
  await run(`(async()=>{const b=[...document.querySelectorAll("button")].find(x=>x.textContent&&x.textContent.includes(${JSON.stringify(name)})); if(b) b.click(); await new Promise(r=>setTimeout(r,1200)); return 1;})()`);
}
await new Promise(r => setTimeout(r, 2000));

const uniq = (a) => [...new Set(a)];
console.log('=== 콘솔 에러', uniq(errs).length, '종 ===');
for (const e of uniq(errs).slice(0, 15)) console.log(' -', e);
console.log('=== 콘솔 경고', uniq(warns).length, '종 ===');
for (const w of uniq(warns).slice(0, 8)) console.log(' -', w);
ws.close();
