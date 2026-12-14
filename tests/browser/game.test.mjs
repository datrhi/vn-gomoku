import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from '@playwright/test';
import {spawn,execFileSync} from 'node:child_process';
import {existsSync} from 'node:fs';
const root=new URL('../../',import.meta.url).pathname;
const origin=process.env.TEST_ORIGIN||'http://127.0.0.1:8788';
let browser,server;
before(async()=>{
  if(!process.env.TEST_ORIGIN){
    execFileSync(process.execPath,['scripts/build.mjs'],{cwd:root});
    server=spawn(process.execPath,['node_modules/wrangler/bin/wrangler.js','dev','--port','8788','--ip','127.0.0.1'],{cwd:root,stdio:['ignore','pipe','pipe'],env:{...process.env,WRANGLER_SEND_METRICS:'false'}});
    let logs='';server.stdout.on('data',s=>{logs+=s;});server.stderr.on('data',s=>{logs+=s;});
    for(let i=0;i<120;i++){try{if((await fetch(origin)).ok)break;}catch{}if(server.exitCode!==null)throw Error(logs);await new Promise(r=>setTimeout(r,500));}
  }
  browser=await chromium.launch({headless:true,executablePath:process.env.PWA_CHROMIUM || undefined,args:['--no-sandbox']});
},{timeout:90000});
after(async()=>{await browser?.close();server?.kill('SIGTERM');});
async function open(context){const p=await context.newPage();p.errors=[];p.on('pageerror',e=>p.errors.push(e.message));await p.goto(origin);await p.locator('body:not([aria-busy])').waitFor();return p;}
async function start(p,mode='local') {await p.locator(`#play-${mode}`).click();await p.locator('#start-game').click();await p.locator('#game-screen').waitFor({state:'visible'});}
const cell=(p,i)=>p.locator(`.cell[data-index="${i}"]`);
async function play(p,i){await cell(p,i).click();await p.locator('#confirm-move').click();}
async function count(p,n){await p.waitForFunction(n=>document.getElementById('moves').textContent===String(n),n);}
test('near-win marks obey selected rules on restore and clear on undo, victory and a new game', {timeout:45000}, async()=>{
  const fixtures = [
    {moves:[109,108,110,114,112,210,113,212],rule:{blockedEnds:true,edgeBlocked:false,overline:false},target:111,marked:false},
    {moves:[109,108,110,114,112,210,113,212],rule:{blockedEnds:false,edgeBlocked:false,overline:false},target:111,marked:true},
    {moves:[0,5,1,210,2,212,3,214],rule:{blockedEnds:true,edgeBlocked:true,overline:false},target:4,marked:false},
    {moves:[0,5,1,210,2,212,3,214],rule:{blockedEnds:true,edgeBlocked:false,overline:false},target:4,marked:true},
    {moves:[108,210,109,212,111,214,112,216,113,218],rule:{blockedEnds:true,edgeBlocked:false,overline:false},target:110,marked:false},
    {moves:[108,210,109,212,111,214,112,216,113,218],rule:{blockedEnds:true,edgeBlocked:false,overline:true},target:110,marked:true},
  ];
  for(const fixture of fixtures) {
    const context=await browser.newContext({viewport:{width:390,height:844}});
    await context.addInitScript(save=>localStorage.setItem('vn-gomoku-game-v1',JSON.stringify(save)),
      {schema:1,mode:'local',human:1,difficulty:1,elapsed:0,moves:fixture.moves,rule:fixture.rule});
    const p=await open(context);
    try {
      await p.locator('#continue-game').click();
      assert.equal(await cell(p,fixture.target).textContent(),'');
      assert.equal(await cell(p,fixture.target).getAttribute('data-winning-for'),null);
      assert.equal(await cell(p,fixture.target).evaluate(el=>getComputedStyle(el,'::before').content),'none');
      assert.equal(await cell(p,fixture.target).evaluate(el=>getComputedStyle(el).boxShadow),'none');
      assert.equal(await cell(p,fixture.moves[0]).evaluate(el=>el.classList.contains('threatened')),fixture.marked);
      if(fixture.marked) {
        assert.equal(await cell(p,fixture.moves[0]).evaluate(el=>getComputedStyle(el).fontWeight),'700');
        assert.match(await cell(p,fixture.moves[0]).getAttribute('aria-label'),/thuộc thế thắng sau một nước/);
        assert.match(await cell(p,fixture.target).getAttribute('aria-label'),/ô trống$/);
        await cell(p,fixture.target).click();
        assert.equal(await cell(p,fixture.target).getAttribute('data-player'),'0','highlight remains a preview until confirmed');
        await p.locator('#confirm-move').click();
        await p.locator('#result-dialog').waitFor({state:'visible'});
        assert.equal(await p.locator('.cell.threatened').count(),0);
        assert.equal(await p.locator('.cell[data-winning-for]:not([data-winning-for=""])').count(),0);
        await p.locator('#result-board').click();await p.locator('#undo').click();
        assert.equal(await cell(p,fixture.moves[0]).evaluate(el=>el.classList.contains('threatened')),true);
        await p.locator('#undo').click();
        await p.locator('#back').click();await start(p);
        assert.equal(await p.locator('.cell.threatened').count(),0);
        assert.deepEqual(p.errors,[]);
      }
    } finally {await context.close();}
  }
});

test('both online clients see identical near-win marks for X and O on either turn and after reconnect', {timeout:45000}, async()=>{
  const a=await browser.newContext(),b=await browser.newContext();
  const host=await open(a),guest=await open(b);
  const marks=p=>p.locator('.cell').evaluateAll(cells=>cells.map(c=>c.classList.contains('threatened')));
  try {
    await host.locator('#play-online').click();await host.locator('#create-room').click();await host.locator('#start-game').click();
    await host.locator('#room-screen').waitFor({state:'visible'});
    const code=await host.locator('#room-code').textContent();
    await guest.locator('#play-online').click();await guest.locator('#join-code').fill(code);await guest.locator('#join-form button').click();
    await host.locator('#start-online').click();await guest.locator('#game-screen').waitFor({state:'visible'});
    const moves=[108,153,109,154,110,155,111,156];
    for(let i=0;i<moves.length;i++) {await play(i%2?guest:host,moves[i]);await count(host,i+1);await count(guest,i+1);}
    for(const p of [host,guest]) {
      assert.equal(await p.locator('.cell.threatened').count(),8);
      assert.equal(await cell(p,108).evaluate(el=>el.classList.contains('threatened')),true);
      assert.equal(await cell(p,153).evaluate(el=>el.classList.contains('threatened')),true);
      assert.equal(await cell(p,112).textContent(),'');
      assert.equal(await cell(p,157).textContent(),'');
    }
    assert.deepEqual(await marks(host),await marks(guest));
    await play(host,157);await count(guest,9);
    assert.equal(await cell(guest,157).getAttribute('data-winning-for'),null);
    assert.equal(await cell(guest,108).evaluate(el=>el.classList.contains('threatened')),true,'opponent threats stay visible');
    assert.deepEqual(await marks(host),await marks(guest));
    await guest.reload();await guest.locator('#game-screen').waitFor({state:'visible'});await count(guest,9);
    assert.deepEqual(await marks(host),await marks(guest));
    assert.deepEqual([...host.errors,...guest.errors],[]);
  } finally {await a.close();await b.close();}
});
test('mobile offline modes: layout, rule selection, winner, undo, restore, WASM bot and full offline reload',{timeout:90000},async()=>{
  const context=await browser.newContext({viewport:{width:390,height:844},reducedMotion:'reduce'}),p=await open(context);
  try {
    assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    await p.locator('#play-local').click();await p.locator('#edge-blocked').check();await p.locator('#overline').check();await p.locator('#start-game').click();
    await p.locator('#game-rules').click();assert.match(await p.locator('#help-rules').textContent(),/Biên bàn được tính/);await p.locator('#help-dialog .close').click();
    for(const i of [112,0,113,2,114,4,115,6,116])await play(p,i);
    await p.locator('#result-dialog').waitFor({state:'visible'});assert.match(await p.locator('#result-title').textContent(),/X đã thắng/);
    await p.locator('#result-board').click();await p.locator('#undo').click();await count(p,8);assert.equal(await p.locator('#result-dialog').isVisible(),false);
    await p.reload();await p.locator('#home-screen').waitFor({state:'visible'});await p.locator('#continue-game').click();await count(p,8);
    await p.locator('#back').click();await start(p,'bot');await play(p,112);await count(p,2);
    assert.equal(await p.locator('.cell[data-player="2"]').count(),1);
    const geometry=await p.locator('#board').evaluate(board=>({width:board.clientWidth,height:board.clientHeight,rows:[...board.children].filter((_,i)=>i%15===0).map(c=>c.getBoundingClientRect().height)}));
    assert(Math.abs(geometry.width-geometry.height)<2,'board stays square after placing marks');
    assert(Math.max(...geometry.rows)-Math.min(...geometry.rows)<1,'occupied rows remain the same size as empty rows');
    await p.locator('#undo').click();await count(p,0);
    await p.locator('#back').click();await p.locator('#app-info').click();await p.waitForFunction(()=>!document.getElementById('check-updates').disabled);await p.evaluate(async()=>{await navigator.serviceWorker.ready;});await p.locator('#about-dialog .close').click();
    await context.setOffline(true);await p.reload();await p.locator('#home-screen').waitFor({state:'visible'});await p.locator('#continue-game').click();await play(p,112);await count(p,2);
    assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    assert.deepEqual(p.errors,[]);
    await p.screenshot({path:'/tmp/vn-gomoku-game.png',fullPage:true});
  }finally{await context.close();}
});
test('real WebSockets: room create/join, shared rules, turns, full room, host exit kicks guest and deletes room',{timeout:90000},async()=>{
  const a=await browser.newContext({viewport:{width:390,height:844}}),b=await browser.newContext({viewport:{width:390,height:844}}),c=await browser.newContext();
  const host=await open(a),guest=await open(b),third=await open(c);
  try {
    await host.locator('#play-online').click();await host.locator('#create-room').click();await host.locator('#edge-blocked').check();await host.locator('#start-game').click();
    await host.locator('#room-screen').waitFor({state:'visible'});const code=await host.locator('#room-code').textContent();assert.match(code,/^[A-HJ-NP-Z2-9]{6}$/);
    await guest.locator('#play-online').click();await guest.locator('#join-code').fill(code);await guest.locator('#join-form button').click();await guest.locator('#room-screen').waitFor({state:'visible'});await guest.waitForFunction(()=>document.querySelector('#room-rules').textContent.includes('Biên bàn được tính'));
    await third.locator('#play-online').click();await third.locator('#join-code').fill(code);await third.locator('#join-form button').click();await third.waitForFunction(()=>document.querySelector('#online-error').textContent.includes('đủ hai người'));
    await host.locator('#start-online').click();await guest.locator('#game-screen').waitFor({state:'visible'});
    await cell(guest,0).click({force:true});await count(guest,0);await cell(host,112).click();await count(guest,0);assert.equal(await guest.locator('.cell.selected').count(),0);await host.locator('#confirm-move').click();await count(host,1);await count(guest,1);
    await play(guest,113);await count(host,2);assert.equal(await cell(host,113).getAttribute('data-player'),'2');
    await host.locator('#back').click();await host.locator('#confirm-dialog button[value="confirm"]').click();await guest.locator('#home-screen').waitFor({state:'visible'});assert.match(await guest.locator('#toast').textContent(),/Phòng đã đóng/);
    await third.locator('#join-form button').click();await third.waitForFunction(()=>document.querySelector('#online-error').textContent.includes('không tồn tại'));
    assert.deepEqual([...host.errors,...guest.errors,...third.errors],[]);
  }finally{await a.close();await b.close();await c.close();}
});
test('real WebSockets: guest network loss and host app closure preserve the same match',{timeout:90000},async()=>{
  const a=await browser.newContext(),b=await browser.newContext();
  let host=await open(a);
  const guest=await open(b);
  try {
    await host.locator('#play-online').click();
    await host.locator('#create-room').click();
    await host.locator('#start-game').click();
    await host.locator('#room-screen').waitFor({state:'visible'});
    const code=await host.locator('#room-code').textContent();
    await guest.locator('#play-online').click();
    await guest.locator('#join-code').fill(code);
    await guest.locator('#join-form button').click();
    await host.locator('#start-online').click();
    await guest.locator('#game-screen').waitFor({state:'visible'});
    await play(host,112);
    await count(guest,1);

    await b.setOffline(true);
    await host.waitForFunction(()=>document.querySelector('#turn-status').textContent.includes('Người tham gia mất kết nối'));
    await count(host,1);
    await b.setOffline(false);
    await guest.waitForFunction(()=>document.querySelector('#turn-status').textContent.includes('Bạn đi'));
    await play(guest,113);
    await count(host,2);

    await host.close();
    await guest.waitForFunction(()=>document.querySelector('#turn-status').textContent.includes('Chủ phòng mất kết nối'));
    await count(guest,2);
    host=await open(a);
    await host.locator('#game-screen').waitFor({state:'visible'});
    await count(host,2);
    assert.equal(await host.locator('#third-stat').textContent(),code);
    await play(host,114);
    await count(guest,3);

    await guest.reload();
    await guest.locator('#game-screen').waitFor({state:'visible'});
    await count(guest,3);
    await play(guest,115);
    await count(host,4);
    assert.deepEqual([...host.errors,...guest.errors],[]);
  }finally{await a.close();await b.close();}
});

test('mobile viewport fits and selecting, correcting or cancelling never commits a move',{timeout:90000},async()=>{
  const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
  const p=await open(context);
  try {
    assert(await p.locator('#app-info').evaluate(el=>el.clientWidth>=46 && el.clientHeight>=46),'home icons have a large touch target');
    await start(p);
    for(const viewport of [{width:390,height:844},{width:320,height:568},{width:375,height:667},{width:844,height:390}]) {
      await p.setViewportSize(viewport);
      const layout=await p.evaluate(()=>{
        const board=document.getElementById('board').getBoundingClientRect();
        const action=document.getElementById('confirm-move').getBoundingClientRect();
        const last=document.getElementById('new-game').getBoundingClientRect();
        return {pageHeight:document.documentElement.scrollHeight,pageWidth:document.documentElement.scrollWidth,height:innerHeight,width:innerWidth,board:{width:board.width,height:board.height,top:board.top,bottom:board.bottom},action:{width:action.width,height:action.height,bottom:action.bottom},last:last.bottom};
      });
      assert(layout.pageHeight<=layout.height+1 && layout.pageWidth<=layout.width+1,'no page scrolling');
      assert(Math.abs(layout.board.width-layout.board.height)<2 && layout.board.width>=200,'board remains square and usable');
      assert(layout.board.top>=0 && layout.board.bottom<=layout.height && layout.last<=layout.height,'board and actions fit viewport');
      if(viewport.height>viewport.width && viewport.height>=667) assert(layout.board.width>=viewport.width-24,`portrait board uses almost the full screen width: ${layout.board.width} of ${viewport.width}`);
      for(const id of ['back','game-rules','undo','hint','new-game']) {
        const target=await p.locator(`#${id}`).evaluate(el=>({width:el.getBoundingClientRect().width,height:el.getBoundingClientRect().height,label:el.getAttribute('aria-label'),svg:!!el.querySelector('svg')}));
        assert(target.width>=44 && target.height>=44 && target.label && target.svg,`${id} has a labeled icon and a large touch target`);
      }
      assert(layout.action.height>=44 && layout.action.width>=44 && layout.action.bottom<=layout.height,'confirmation is a large reachable target');
    }
    await p.setViewportSize({width:390,height:844});
    assert.match(await p.locator('meta[name="viewport"]').getAttribute('content'),/maximum-scale=1.*user-scalable=no/);
    await cell(p,112).tap();await cell(p,112).tap();await count(p,0);
    assert.equal(await cell(p,112).getAttribute('aria-pressed'),'true');
    await cell(p,113).tap();assert.match(await p.locator('#selected-coordinate').textContent(),/Hàng 8 · Cột 9/);
    assert.equal(await cell(p,112).getAttribute('aria-pressed'),'false');
    await p.locator('#cancel-move').tap();assert.equal(await p.locator('#confirm-move').isDisabled(),true);await count(p,0);
    await cell(p,113).tap();await p.locator('#confirm-move').tap();await count(p,1);
    assert.equal(await cell(p,113).getAttribute('data-player'),'1');
    assert.equal(await p.locator('#confirm-move').isDisabled(),true);
    await cell(p,114).tap();await p.locator('#back').tap();await p.locator('#continue-game').tap();
    assert.equal(await p.locator('.cell.selected').count(),0);await count(p,1);
    await cell(p,112).focus();await p.keyboard.press('ArrowDown');await p.keyboard.press('Enter');await count(p,1);
    assert.match(await p.locator('#selected-coordinate').textContent(),/Hàng 9 · Cột 8/);
    await p.locator('#confirm-move').click();await count(p,2);
    assert.deepEqual(p.errors,[]);
  }finally{await context.close();}
});

test('Master hints run in the real WASM worker offline and cancellation cannot affect a reopened game',{timeout:60000},async()=>{
  const context=await browser.newContext({viewport:{width:390,height:844}});
  await context.addInitScript(()=>{
    const Original=window.Worker;window.aiRequests=[];
    window.Worker=class extends Original {
      postMessage(data,...args){window.aiRequests.push(data);return super.postMessage(data,...args);}
    };
  });
  const p=await open(context);
  try {
    await start(p);
    for(const move of [112,111,96,97])await play(p,move);
    await p.locator('#hint').click();await p.locator('.cell.hinted').waitFor();
    assert.equal(await p.evaluate(()=>aiRequests.at(-1).difficulty),4);
    assert.equal(await p.locator('.cell.hinted').getAttribute('data-player'),'0');await count(p,4);
    await p.evaluate(async()=>{await navigator.serviceWorker.ready;});
    await context.setOffline(true);await p.reload();await p.locator('#continue-game').click();
    await p.locator('#hint').click();await p.locator('.cell.hinted').waitFor();
    assert.equal(await p.evaluate(()=>aiRequests.at(-1).difficulty),4);await count(p,4);
    await p.locator('#hint').click();await p.locator('#back').click();await p.locator('#continue-game').click();
    await count(p,4);assert.equal(await p.locator('#hint').isEnabled(),true);
    assert.deepEqual(p.errors,[]);
  }finally{await context.close();}
});

test('timed offline turns use the preview, random fallback, fresh undo clock and persisted remaining time', {timeout:30000}, async()=>{
  const context=await browser.newContext({viewport:{width:320,height:568}}),p=await open(context);
  try {
    await p.locator('#play-local').click();
    assert.equal(await p.locator('#turn-seconds').inputValue(),'0');
    await p.locator('#turn-seconds').fill('2');await p.locator('#start-game').click();
    assert.equal(await p.locator('#turn-clock').isVisible(),true);
    await cell(p,112).click();await count(p,1);
    assert.equal(await cell(p,112).getAttribute('data-player'),'1');
    await count(p,2);
    assert.equal(await p.locator('.cell[data-player="2"]').count(),1);
    await p.locator('#undo').click();await count(p,1);
    assert.equal(await p.locator('#turn-clock').textContent(),'2s');
    await p.locator('#back').click();
    await p.waitForTimeout(2200);await count(p,1);
    await p.reload();await p.locator('#home-screen').waitFor({state:'visible'});
    const stored=await p.evaluate(()=>JSON.parse(localStorage.getItem('vn-gomoku-game-v1')));
    assert.equal(stored.turnSeconds,2);assert(stored.turnRemaining>0&&stored.turnRemaining<=2);
    await p.locator('#continue-game').click();await count(p,1);
    const empty=await p.locator('.cell[data-player="0"]').first().getAttribute('data-index');
    await cell(p,empty).click();await p.locator('#cancel-move').click();
    await count(p,2);
    assert.equal(await p.evaluate(()=>document.documentElement.scrollHeight<=innerHeight+1),true);
    assert.deepEqual(p.errors,[]);
  } finally {await context.close();}
});

test('bot timeouts cancel late worker replies and give each side one move per turn', {timeout:30000}, async()=>{
  const context=await browser.newContext();
  await context.route('**/ai-worker.js',route=>route.fulfill({contentType:'text/javascript',body:'self.onmessage = e => setTimeout(() => self.postMessage({id:e.data.id,move:0}), 1700);'}));
  const p=await open(context);
  try {
    await p.locator('#play-bot').click();await p.locator('#human').selectOption('2');
    await p.locator('#turn-seconds').fill('1');await p.locator('#start-game').click();
    await count(p,1);
    const empty=await p.locator('.cell[data-player="0"]').first().getAttribute('data-index');
    await cell(p,empty).click();await count(p,2);
    assert.equal(await cell(p,empty).getAttribute('data-player'),'2');
    await count(p,3);
    assert.equal(await p.locator('.cell[data-player="1"]').count(),2);
    assert.deepEqual(p.errors,[]);
  } finally {await context.close();}
});

test('online timeout uses the server preview after disconnect and keeps both boards synchronized', {timeout:45000}, async()=>{
  const a=await browser.newContext(),b=await browser.newContext();
  const host=await open(a),guest=await open(b);
  try {
    await host.locator('#play-online').click();await host.locator('#create-room').click();
    await host.locator('#turn-seconds').fill('3');await host.locator('#start-game').click();
    await host.locator('#room-screen').waitFor({state:'visible'});
    const code=await host.locator('#room-code').textContent();
    await guest.locator('#play-online').click();await guest.locator('#join-code').fill(code);await guest.locator('#join-form button').click();
    await guest.locator('#room-screen').waitFor({state:'visible'});
    await guest.waitForFunction(()=>document.getElementById('room-rules').textContent.includes('Mỗi lượt 3 giây'));
    assert.match(await guest.locator('#room-rules').textContent(),/Mỗi lượt 3 giây/);
    await host.locator('#start-online').click();await host.locator('#game-screen').waitFor({state:'visible'});
    await cell(host,112).click();
    // Let the preview reach the server before simulating a physical network loss.
    await host.waitForTimeout(150);
    await a.setOffline(true);
    await count(guest,1);assert.equal(await cell(guest,112).getAttribute('data-player'),'1');
    await cell(guest,113).click();await guest.locator('#confirm-move').click();await count(guest,2);
    await a.setOffline(false);
    await count(host,2);
    assert.equal(await cell(host,113).getAttribute('data-player'),'2');
    assert.equal(await host.locator('#third-stat').textContent(),code);
    assert.deepEqual([...host.errors,...guest.errors],[]);
  } finally {await a.close();await b.close();}
});

test('last five seconds enlarge the countdown without moving the board, accelerate at three and clear on the next turn', {timeout:30000}, async()=>{
  const context=await browser.newContext({viewport:{width:390,height:844}}),p=await context.newPage();
  const errors=[];p.on('pageerror',e=>errors.push(e.message));
  try {
    await p.clock.install({time:new Date('2026-12-10T00:00:00Z')});
    await p.clock.pauseAt(new Date('2026-12-10T00:00:01Z'));
    await p.goto(origin);await p.locator('body:not([aria-busy])').waitFor();
    await p.locator('#play-local').click();await p.locator('#turn-seconds').fill('10');await p.locator('#start-game').click();
    const boardBefore=await p.locator('#board').boundingBox();
    assert.equal(await p.locator('#turn-countdown').isVisible(),false);
    await p.clock.runFor(5200);
    assert.equal(await p.locator('#countdown-number').textContent(),'5');
    assert.match(await p.locator('#game-screen').getAttribute('class'),/time-warning/);
    assert.equal(await p.locator('#turn-clock').evaluate(el=>getComputedStyle(el).fontSize),'30px');
    assert.deepEqual(await p.locator('#board').boundingBox(),boardBefore,'urgency does not shrink or move the board');
    await cell(p,112).click();assert.equal(await cell(p,112).getAttribute('aria-pressed'),'true','countdown allows touches through to cells');
    await p.clock.runFor(2000);
    assert.equal(await p.locator('#countdown-number').textContent(),'3');
    assert.match(await p.locator('#game-screen').getAttribute('class'),/time-critical/);
    assert.equal(await p.locator('.board-frame').evaluate(el=>getComputedStyle(el).animationDuration),'0.55s');
    await p.screenshot({path:'/tmp/caro-urgent-countdown.png'});
    for(const viewport of [{width:320,height:568},{width:844,height:390}]) {
      await p.setViewportSize(viewport);
      assert(await p.evaluate(()=>document.documentElement.scrollHeight<=innerHeight+1&&document.documentElement.scrollWidth<=innerWidth+1));
      const rect=await p.locator('#confirm-move').boundingBox();assert(rect.y+rect.height<=viewport.height);
    }
    await p.emulateMedia({reducedMotion:'reduce'});await p.clock.runFor(1000);
    assert.equal(await p.locator('.board-frame').evaluate(el=>getComputedStyle(el).animationName),'none');
    assert.equal(await p.locator('#countdown-number').evaluate(el=>el.getAnimations().length),0);
    await p.clock.runFor(2200);await count(p,1);
    assert.equal(await cell(p,112).getAttribute('data-player'),'1');
    assert.equal(await p.locator('#turn-countdown').isVisible(),false);
    assert(!/time-warning|time-critical/.test(await p.locator('#game-screen').getAttribute('class')));
    await p.clock.runFor(5200);assert.equal(await p.locator('#turn-countdown').isVisible(),true);
    await p.locator('#back').click();assert.equal(await p.locator('#turn-countdown').isVisible(),false);
    assert.equal(await p.locator('#turn-warning').textContent(),'');
    assert.deepEqual(errors,[]);
  } finally {await context.close();}
});

async function recordHaptics(context) {
  await context.addInitScript(()=>{
    window.hapticCalls=[];
    Object.defineProperty(navigator,'vibrate',{configurable:true,value:pattern=>{hapticCalls.push(pattern);return true;}});
  });
}
test('online opponent moves show a turn banner and vibrate once, including after reconnect', {timeout:45000}, async()=>{
  const a=await browser.newContext({viewport:{width:390,height:844}}),b=await browser.newContext();
  await recordHaptics(a);await recordHaptics(b);
  const host=await open(a),guest=await open(b);
  try {
    await host.locator('#play-online').click();await host.locator('#create-room').click();await host.locator('#start-game').click();
    await host.locator('#room-screen').waitFor({state:'visible'});
    const code=await host.locator('#room-code').textContent();
    await guest.locator('#play-online').click();await guest.locator('#join-code').fill(code);await guest.locator('#join-form button').click();
    await host.locator('#start-online').click();await guest.locator('#game-screen').waitFor({state:'visible'});
    await host.locator('#turn-notice').waitFor({state:'visible'});
    assert.equal(await host.locator('#turn-notice-text').textContent(),'Đến lượt bạn');
    assert.equal(await guest.locator('#turn-notice').isVisible(),false);
    assert.deepEqual(await host.evaluate(()=>hapticCalls),[]);
    await play(host,112);await count(guest,1);
    assert.equal(await host.locator('#turn-notice').isVisible(),false);
    await guest.locator('#turn-notice').waitFor({state:'visible'});
    assert.deepEqual(await guest.evaluate(()=>hapticCalls),[[120,60,120]]);
    await cell(guest,113).click();await guest.locator('#cancel-move').click();
    assert.equal(await guest.evaluate(()=>hapticCalls.length),1);
    await play(guest,113);await count(host,2);
    await host.locator('#turn-notice').waitFor({state:'visible'});
    assert.deepEqual(await host.evaluate(()=>hapticCalls),[[120,60,120]]);
    await host.screenshot({path:'/tmp/caro-turn-notice.png'});
    await b.setOffline(true);
    await host.waitForFunction(()=>document.getElementById('turn-status').textContent.includes('mất kết nối'));
    await b.setOffline(false);
    await host.waitForFunction(()=>!document.getElementById('turn-status').textContent.includes('mất kết nối'));
    assert.equal(await host.evaluate(()=>hapticCalls.length),1);
    assert.equal(await guest.evaluate(()=>hapticCalls.length),1);
    await host.locator('#back').click();await host.locator('#confirm-dialog button[value="confirm"]').click();
    await guest.locator('#home-screen').waitFor({state:'visible'});
    assert.equal(await guest.locator('#turn-notice').isVisible(),false);
    assert.deepEqual([...host.errors,...guest.errors],[]);
  } finally {await a.close();await b.close();}
});
test('bot reply announces the human turn and unavailable vibration never breaks play', {timeout:30000}, async()=>{
  const context=await browser.newContext();await recordHaptics(context);
  await context.route('**/ai-worker.js',route=>route.fulfill({contentType:'text/javascript',body:'self.onmessage=e=>self.postMessage({id:e.data.id,move:0});'}));
  const p=await open(context);
  try {
    await start(p,'bot');await play(p,112);await count(p,2);
    assert.equal(await p.locator('#turn-notice-text').textContent(),'Đến lượt bạn');
    assert.deepEqual(await p.evaluate(()=>hapticCalls),[[120,60,120]]);
    await p.locator('#back').click();await start(p,'local');
    await p.evaluate(()=>Object.defineProperty(navigator,'vibrate',{value:undefined}));
    await play(p,112);await count(p,1);
    assert.equal(await p.locator('#turn-notice-text').textContent(),'Đến lượt O');
    assert.equal(await p.locator('#turn-notice').isVisible(),true);
    assert.deepEqual(p.errors,[]);
  } finally {await context.close();}
});

test('host can assign X to guest, restore both seats and choose again for a rematch',{timeout:90000},async()=>{
  const a=await browser.newContext({viewport:{width:390,height:844}}),b=await browser.newContext({viewport:{width:390,height:844}});
  const host=await open(a),guest=await open(b);
  try {
    await host.locator('#play-online').click();await host.locator('#create-room').click();await host.locator('#start-game').click();
    await host.locator('#room-screen').waitFor({state:'visible'});
    const code=await host.locator('#room-code').textContent();
    await guest.locator('#play-online').click();await guest.locator('#join-code').fill(code);await guest.locator('#join-form button').click();
    await guest.locator('#room-screen').waitFor({state:'visible'});
    assert.equal(await guest.locator('#first-player-setting').isVisible(),false);
    await host.locator('#first-player').selectOption('guest');await host.locator('#start-online').click();
    await guest.locator('#game-screen').waitFor({state:'visible'});
    for(const p of [host,guest]) {
      await p.locator('#game-screen').waitFor({state:'visible'});
      await p.waitForFunction(()=>document.getElementById('x-label').textContent==='Người tham gia',null,{timeout:5000}).catch(()=>{});
      assert.equal(await p.locator('#x-label').textContent(),'Người tham gia');
      assert.equal(await p.locator('#o-label').textContent(),'Chủ phòng');
    }
    assert.equal(await cell(host,112).getAttribute('aria-disabled'),'true');
    await play(guest,112);await count(host,1);
    await host.reload();await host.locator('#game-screen').waitFor({state:'visible'});await count(host,1);
    await play(host,0);await count(guest,2);
    await guest.reload();await guest.locator('#game-screen').waitFor({state:'visible'});await count(guest,2);
    const moves=[113,2,114,4,115,6,116];
    for(let i=0;i<moves.length;i++){await play(i%2?host:guest,moves[i]);await count(host,i+3);await count(guest,i+3);}
    await host.locator('#result-new').click();await host.locator('#first-player-dialog').waitFor({state:'visible'});
    await host.locator('#rematch-first-player').selectOption('host');await host.locator('#first-player-form button').click();
    await count(host,0);await count(guest,0);
    assert.equal(await guest.locator('#result-dialog').isVisible(),false);
    for(const p of [host,guest])assert.equal(await p.locator('#x-label').textContent(),'Chủ phòng');
    await play(host,112);await count(guest,1);
    assert.deepEqual([...host.errors,...guest.errors],[]);
  } finally {await a.close();await b.close();}
});
test('hint preselects its square, labelled actions fit and a bot win is reported to the player after the line shows', {timeout:30000}, async()=>{
  const context=await browser.newContext({viewport:{width:1280,height:800}});
  await context.route('**/ai-worker.js',route=>route.fulfill({contentType:'text/javascript',
    body:'self.onmessage=e=>self.postMessage({id:e.data.id,move:[0,1,2,3,4,5].find(m=>!e.data.moves.includes(m))});'}));
  const p=await open(context);
  try {
    await p.locator('#play-bot').click();
    await p.locator('.time-presets button[data-seconds="30"]').click();
    assert.equal(await p.locator('#turn-seconds').inputValue(),'30');
    assert.equal(await p.locator('.time-presets button[data-seconds="30"]').getAttribute('aria-pressed'),'true');
    await p.locator('.time-presets button[data-seconds="0"]').click();
    await p.locator('#start-game').click();await p.locator('#game-screen').waitFor({state:'visible'});
    const box=await p.locator('#board').boundingBox();
    assert(box.y>=0 && box.y+box.height<=800,'desktop board fits the viewport');
    assert.equal(await p.locator('#new-game .action-label').textContent(),'Ván mới');
    await play(p,112);await count(p,2);
    assert.match(await p.locator('#turn-status').textContent(),/Lượt của bạn/);
    await p.locator('#hint').click();await p.locator('.cell.hinted').waitFor();
    assert.equal(await p.locator('.cell.hinted').getAttribute('aria-pressed'),'true');
    assert.equal(await p.locator('#confirm-move').isDisabled(),false);
    await p.locator('#cancel-move').click();
    for(const m of [113,114,129])await play(p,m);
    await play(p,144);await count(p,10);
    assert.match(await p.locator('#turn-status').textContent(),/Máy thắng/);
    await p.locator('#result-dialog').waitFor({state:'visible'});
    assert.match(await p.locator('#result-title').textContent(),/Máy thắng/);
    assert.equal(await p.locator('#result-mark').getAttribute('data-player'),'2');
    assert.deepEqual(p.errors,[]);
  } finally {await context.close();}
});
