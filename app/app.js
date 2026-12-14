import { DEFAULT_RULE, position, ruleName, validateRule, canPlay, undoCount, winningThreats } from './rules.js';
import { SAVE_KEY, readSave, saveGame, preserveSave } from './game-storage.js';
import { AIClient } from './ai-client.js';
import { RoomClient, readRoomTicket, roomRequest } from './online.js';
import { createPWA, consumeUpdateTransaction } from './pwa.js';
import { setupWebClipInstall } from './webclip.js';
import { validateTurnSeconds, timeoutMove, turnLimitText } from './turn-clock.js';
import { createTurnNotifier } from './turn-notice.js';
const $ = id => document.getElementById(id);
const symbols = ['', '×', '○'];
const levels = ['Dễ','Vừa','Khó','Cao thủ','Bậc thầy'];
const ai = new AIClient();
let saved = null, corrupt = false, view = 'home', setupMode = 'bot', busy = false, aiFailed = false;
let room = null, roomState = null, onlineConnecting = false, onlinePending = false, locked = false;
let aiEpoch = 0, selected = -1, serverOffset = 0;
let lastTick = performance.now(), toastTimer, hinted = -1, lastResult = '', saveFailed = false;
let settings = { rule: { ...DEFAULT_RULE }, difficulty: 1, human: 1, turnSeconds: 0 };
try { saved = readSave(); } catch { corrupt = true; toast('Chưa đọc được ván cũ. Bản gốc sẽ được giữ để khôi phục.'); }
try {
  const value = JSON.parse(localStorage.getItem('vn-gomoku-settings'));
  if (value) settings = { rule: validateRule(value.rule), difficulty: Math.max(0,Math.min(4,Number(value.difficulty)||0)), human: value.human === 2 ? 2 : 1, turnSeconds: validateTurnSeconds(value.turnSeconds) };
} catch {}
const current = () => room && roomState ? { ...roomState, mode:'online', human:room.role === (roomState.firstPlayer || 'host') ? 1 : 2,
  elapsed: roomState.started ? Math.max(0,((roomState.finished||Date.now())-roomState.started)/1000) : 0 } : saved;
function toast(text,duration=5000) { clearTimeout(toastTimer); $('toast').textContent=text; $('toast').hidden=false; toastTimer=setTimeout(()=>$('toast').hidden=true,duration); }
let turnNoticeTimer;
function hideTurnNotice() { clearTimeout(turnNoticeTimer); $('turn-notice').hidden=true; }
const turnNotifier = createTurnNotifier({
  show(message, player) {
    clearTimeout(turnNoticeTimer);
    $('turn-notice-text').textContent=message;
    $('turn-notice-piece').textContent=symbols[player];
    $('turn-notice').dataset.player=player;
    $('turn-notice').hidden=false;
    turnNoticeTimer=setTimeout(hideTurnNotice,2600);
  },
  hide:hideTurnNotice,
  vibrate() { try { navigator.vibrate?.([120,60,120]); } catch {} },
});
function syncTurnNotice(state, p) {
  turnNotifier.update({key:room ? `${room.code}:${roomState.started}` : saved, moves:state.moves,
    turn:p.turn, human:state.human, local:state.mode==='local', ended:p.winner||p.draw,
    available:!onlineBlocked() && !locked, visible:view==='game' && !document.hidden});
}
function persist() {
  if (!saved) return true;
  try { saveGame(saved); saveFailed=false; $('retry-save').hidden=true; return true; }
  catch { saveFailed=true; $('retry-save').hidden=false; toast('Chưa lưu được ván cờ trên thiết bị. Hãy thử Lưu lại trước khi đóng ứng dụng.'); return false; }
}
function tick() {
  const now = performance.now(), delta = (now-lastTick)/1000; lastTick=now;
  if (saved && !room && view === 'game' && !document.hidden && !locked) {
    const p=position(saved.moves,saved.rule);
    if (!p.winner && !p.draw) saved.elapsed+=delta;
  }
  if (saved && !room && view === 'game' && !locked && saved.turnSeconds) {
    const p = position(saved.moves, saved.rule);
    if (!p.winner && !p.draw) saved.turnRemaining = Math.max(0, saved.turnRemaining - delta);
  }
  const state=current(); if (state && view==='game') $('time').textContent=formatTime(state.elapsed);
  renderTurnClock();
}
function renderTurnClock() {
  const state = current(), clock = $('turn-clock'), countdown = $('turn-countdown');
  const p = state && view === 'game' ? position(state.moves, state.rule) : null;
  const active = Boolean(p && state.turnSeconds && !p.winner && !p.draw);
  clock.hidden = !active;
  const remaining = active ? (room ? Math.max(0, (state.turnDeadline - (Date.now() + serverOffset)) / 1000) : state.turnRemaining) : 0;
  const seconds = Math.ceil(remaining), urgent = active && seconds > 0 && seconds <= 5;
  const ownTurn = state?.mode === 'local' || p?.turn === state?.human;
  const warn = urgent && ownTurn && !document.hidden;
  const wasWarning = $('game-screen').classList.contains('time-warning');
  const wasCritical = $('game-screen').classList.contains('time-critical');
  if (active && clock.textContent !== `${seconds}s`) clock.textContent = `${seconds}s`;
  clock.classList.toggle('urgent', urgent);
  $('game-screen').classList.toggle('time-warning', warn);
  $('game-screen').classList.toggle('time-critical', warn && seconds <= 3);
  countdown.hidden = !warn;
  const number = $('countdown-number');
  if (warn && (number.textContent !== String(seconds) || !wasWarning)) {
    number.textContent = seconds;
    number.getAnimations().forEach(animation => animation.cancel());
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
      number.animate([{transform:'scale(1.2)',opacity:.5},{transform:'scale(1)',opacity:.22}],{duration:450,easing:'ease-out'});
    }
  }
  if (!warn) {
    number.textContent = '';
    number.getAnimations().forEach(animation => animation.cancel());
    $('turn-warning').textContent = '';
  } else if (!wasWarning || (seconds <= 3 && !wasCritical)) {
    $('turn-warning').textContent = `Sắp hết giờ. Còn ${seconds} giây để đặt quân.`;
  }
}
function resetOfflineTurn() { saved.turnRemaining = saved.turnSeconds || 0; }
function commitOfflineMove(index) {
  saved.moves.push(index); resetOfflineTurn(); selected=-1; hinted=-1;
  persist(); render(); void maybeAI();
}
function expireOfflineTurn() {
  if (!saved || room || view !== 'game' || locked || !saved.turnSeconds || saved.turnRemaining > 0) return false;
  const p = position(saved.moves, saved.rule);
  if (p.winner || p.draw) return false;
  const move = timeoutMove(p.board, selected);
  cancelAI();
  commitOfflineMove(move);
  toast('Hết giờ · Đã tự động đặt quân.',1200);
  return true;
}
function sendSelection() {
  if (room && roomState?.turnSeconds) room.send({ type:'select', move:selected, moveCount:roomState.moves.length, turnDeadline:roomState.turnDeadline });
}
function gameRulesText(state) { return `${rulesText(state.rule)} ${turnLimitText(state.turnSeconds || 0)}`; }
function formatTime(seconds) { const n=Math.floor(seconds); return `${String(Math.floor(n/60)).padStart(2,'0')}:${String(n%60).padStart(2,'0')}`; }
function rulesText(rule) { return `${rule.overline ? 'Từ 5 quân liên tiếp là thắng' : 'Đúng 5 quân liên tiếp mới thắng'}. ${rule.blockedEnds ? 'Bị chặn cả hai đầu thì chưa thắng. '+(rule.edgeBlocked?'Biên bàn được tính là chặn.':'Biên bàn không tính là chặn.') : 'Không xét chặn hai đầu.'}`; }
function setView(next) {
  tick(); selected=-1; view=next; document.body.dataset.view=next; lastTick=performance.now();
  $('home-screen').hidden=next!=='home'; $('game-screen').hidden=next!=='game'; $('room-screen').hidden=next!=='room';
  renderTurnClock();
  if(next!=='game') turnNotifier.reset();
  renderHome();
}
function renderHome() {
  $('continue-game').hidden=!saved;
  if (saved) $('continue-detail').textContent=`${saved.mode==='bot'?'Đấu máy':'Hai người'} · ${saved.moves.length} nước`;
  $('offline-note').textContent=navigator.onLine?'Chơi offline sau lần tải đầu tiên · Không cần tài khoản':'Bạn đang offline · Đấu máy hoặc chơi hai người';
}
const cells=[];
for(let i=0;i<225;i++) {
  const button=document.createElement('button'); button.type='button'; button.className='cell'; button.dataset.index=i;
  button.tabIndex=i===112?0:-1; button.ariaLabel=`Hàng ${Math.floor(i/15)+1}, cột ${i%15+1}, ô trống`;
  button.addEventListener('click',()=>selectMove(i)); cells.push(button); $('board').append(button);
}
$('board').addEventListener('keydown',event=>{
  const index=Number(event.target.dataset.index); if (!Number.isInteger(index)) return;
  const delta={ArrowLeft:-1,ArrowRight:1,ArrowUp:-15,ArrowDown:15}[event.key];
  if (delta!==undefined) { event.preventDefault(); const next=Math.max(0,Math.min(224,index+delta)); cells[index].tabIndex=-1; cells[next].tabIndex=0; cells[next].focus(); }
});
function onlineBlocked() {
  return Boolean(room && (!room.ready || (!roomState?.turnSeconds && (!roomState?.hostConnected || !roomState?.guestConnected))));
}
function connectionText() {
  if (!room.ready) return 'Đang kết nối lại…';
  if (!roomState.hostConnected) return 'Chủ phòng mất kết nối · Đang chờ kết nối lại';
  if (!roomState.guestConnected && roomState.guestReserved) return 'Người tham gia mất kết nối · Đang chờ kết nối lại';
  return '';
}
function selectMove(index) {
  const state=current();
  if(!state || busy || onlinePending || onlineBlocked() || !canPlay(state,view,locked)) return;
  if(position(state.moves,state.rule).board[index]) return;
  if (!room) { tick(); if (expireOfflineTurn()) return; }
  hideTurnNotice(); selected=index; sendSelection(); render();
}
$('confirm-move').onclick=()=>{ if(selected>=0) void place(selected); };
$('cancel-move').onclick=()=>{ if (!room) { tick(); if (expireOfflineTurn()) return; } selected=-1; sendSelection(); render(); };
function sideName(state, player) {
  if (state.mode === 'local') return player === 1 ? 'X' : 'O';
  if (state.mode === 'bot') return player === state.human ? 'Bạn' : 'Máy';
  return player === state.human ? 'Bạn' : 'Bạn cùng chơi';
}
function resultTitle(state, p) {
  if (p.draw) return 'Một ván hòa!';
  if (state.mode === 'local') return `${p.winner===1?'X':'O'} đã thắng!`;
  if (p.winner === state.human) return 'Bạn thắng rồi!';
  return state.mode === 'bot' ? 'Máy thắng ván này' : 'Bạn cùng chơi đã thắng';
}
function turnText(state, p, online) {
  const piece = p.turn === 1 ? 'X' : 'O';
  if (state.mode === 'bot') return p.turn === state.human ? `Lượt của bạn · ${piece}` : `Lượt của máy · ${piece}`;
  return `Lượt của ${piece}${online?(p.turn===state.human?' · Bạn đi':' · Đợi bạn cùng chơi'):''}`;
}
let resultTimer;
function showResult(state, p, signature) {
  const online = state.mode === 'online';
  $('result-title').textContent=resultTitle(state,p);
  $('result-mark').textContent=p.draw?'×○':symbols[p.winner];
  $('result-mark').dataset.player=p.draw?0:p.winner;
  const who=p.draw?'':state.mode==='local'?'':`${p.winner===1?'X':'O'} nối năm · `;
  $('result-detail').textContent=`${who}${state.moves.length} nước đi · ${formatTime(state.elapsed)}. ${online&&room.role!=='host'?'Chờ chủ phòng bắt đầu ván tiếp theo.':''}`;
  clearTimeout(resultTimer);
  // Let the winning line show on the board before the dialog covers it.
  resultTimer=setTimeout(()=>{
    const now=current();
    if(view!=='game' || !now || `${now.mode==='online'?'online':'offline'}:${now.moves.join(',')}`!==signature || lastResult!==signature) return;
    if(!$('result-dialog').open) $('result-dialog').showModal();
  }, matchMedia('(prefers-reduced-motion: reduce)').matches ? 300 : 900);
}
function render() {
  const state=current(); if (!state) return;
  const p=position(state.moves,state.rule), online=state.mode==='online';
  const threats = p.winner || p.draw ? { moves: [[], [], []], stones: new Set() } : winningThreats(p.board,state.rule);
  syncTurnNotice(state,p);
  const last=state.moves.at(-1);
  if(onlinePending || onlineBlocked() || !canPlay(state,view,locked) || p.board[selected]) selected=-1;
  const choosing=selected>=0 && !busy;
  $('confirm-move').disabled=!choosing;
  $('cancel-move').disabled=!choosing;
  $('selected-coordinate').textContent=choosing?`Hàng ${Math.floor(selected/15)+1} · Cột ${selected%15+1}`:'Chạm ô để chọn trước';
  $('preview-piece').textContent=choosing?symbols[p.turn]:'';
  $('preview-piece').dataset.player=p.turn;
  for(let i=0;i<225;i++) {
    const cell=cells[i], player=p.board[i], changed=cell.dataset.player!==String(player);
    cell.dataset.player=player; cell.textContent=symbols[player] || (i===selected?symbols[p.turn]:'');
    cell.classList.toggle('selected',i===selected); cell.setAttribute('aria-pressed',String(i===selected));
    cell.dataset.preview=i===selected?p.turn:0;
    cell.classList.toggle('threatened',threats.stones.has(i));
    cell.ariaLabel=`Hàng ${Math.floor(i/15)+1}, cột ${i%15+1}, ${player?`quân ${player===1?'X':'O'}`:'ô trống'}${threats.stones.has(i)?', thuộc thế thắng sau một nước':''}`;
    cell.classList.toggle('last',i===last); cell.classList.toggle('winning',p.line.includes(i)); cell.classList.toggle('hinted',i===hinted);
    cell.classList.remove('placed'); if(changed && player) { void cell.offsetWidth; cell.classList.add('placed'); }
    cell.setAttribute('aria-disabled',String(Boolean(player || p.winner || p.draw || locked || busy || onlinePending || onlineBlocked() || (state.mode!=='local' && state.human!==p.turn))));
  }
  $('player-x').classList.toggle('active',!p.winner&&!p.draw&&p.turn===1);
  $('player-o').classList.toggle('active',!p.winner&&!p.draw&&p.turn===2);
  $('x-label').textContent=online?(state.firstPlayer==='guest'?'Người tham gia':'Chủ phòng'):state.mode==='bot'?(state.human===1?'Bạn':'Máy'):'Người chơi X';
  $('o-label').textContent=online?(state.firstPlayer==='guest'?'Chủ phòng':'Người tham gia'):state.mode==='bot'?(state.human===2?'Bạn':'Máy'):'Người chơi O';
  $('mode-label').textContent=online?`PHÒNG ${room.code}`:state.mode==='bot'?`ĐẤU MÁY · ${levels[state.difficulty].toUpperCase()}`:'HAI NGƯỜI OFFLINE';
  $('turn-status').classList.toggle('thinking',busy);
  $('turn-status').textContent=p.winner?(state.mode==='local'?`${p.winner===1?'X':'O'} đã thắng!`:`${resultTitle(state,p)} · ${p.winner===1?'X':'O'} nối năm`):p.draw?'Hòa rồi. Thêm ván nữa nhé?':aiFailed?'Máy chưa phản hồi. Hãy thử lại.':busy?'Máy đang suy nghĩ…':onlineBlocked()?connectionText():onlinePending?'Đang gửi nước đi…':turnText(state,p,online);
  if (online && !p.winner && !p.draw && !onlineBlocked() && connectionText()) $('turn-status').textContent += ` · ${connectionText()}`;
  renderTurnClock();
  $('time').textContent=formatTime(state.elapsed); $('moves').textContent=state.moves.length;
  $('third-stat-label').textContent=online?'MÃ PHÒNG':'BÀN CỜ'; $('third-stat').textContent=online?room.code:'15 × 15';
  $('retry-ai').hidden=!aiFailed; $('undo').disabled=online || locked || !undoCount(state);
  $('hint').disabled=online || locked || busy || p.winner || p.draw || !canPlay(state,view);
  $('new-game').disabled=locked || (online && (onlineBlocked()||room.role!=='host'||(!p.winner&&!p.draw)));
  $('new-game').ariaLabel=online?'Chơi lại':'Ván mới';
  $('new-game').title=$('new-game').ariaLabel; $('new-game-label').textContent=$('new-game').ariaLabel;
  $('result-new').hidden=online && room.role!=='host';
  $('result-new').disabled=onlineBlocked();
  $('help-rules').textContent=gameRulesText(state);
  if ((p.winner||p.draw) && view==='game') {
    const signature=`${online?'online':'offline'}:${state.moves.join(',')}`;
    if(lastResult!==signature) {
      lastResult=signature;
      showResult(state,p,signature);
      if(!online) void pwa.safeBoundary();
    }
  }
}
async function place(index) {
  const state=current(); if (!state || busy || onlinePending || onlineBlocked() || !canPlay(state,view,locked)) return;
  const p=position(state.moves,state.rule); if (p.board[index]) return;
  if (room) { selected=-1; onlinePending=room.send({type:'move',move:index,moveCount:state.moves.length,turnDeadline:state.turnDeadline}); render(); return; }
  tick(); if (expireOfflineTurn()) return;
  commitOfflineMove(index);
}
async function maybeAI() {
  if (!saved || room || view!=='game' || locked || busy || saved.mode!=='bot') return;
  const p=position(saved.moves,saved.rule); if(p.winner||p.draw||p.turn===saved.human) return;
  busy=true; aiFailed=false; render();
  const target=saved, moves=target.moves.join(','), epoch=++aiEpoch;
  try {
    const move=await ai.think(target);
    if(epoch!==aiEpoch||saved!==target||view!=='game'||room||moves!==target.moves.join(',')) return;
    if(position(target.moves,target.rule).board[move]) throw Error('Máy trả về ô đã có quân.');
    tick(); if (expireOfflineTurn()) return;
    target.moves.push(move); resetOfflineTurn(); persist();
  } catch(error) { if(epoch===aiEpoch && error.name!=='AbortError') { aiFailed=true; toast(error.message); } }
  finally { if(epoch===aiEpoch) {busy=false; if(view==='game') render();} }
}
function cancelAI() { aiEpoch++; ai.cancel(); busy=false; aiFailed=false; }
async function hint() {
  if(busy||room||!saved||!canPlay(saved,view,locked)) return;
  const target=saved, history=target.moves.join(','), epoch=++aiEpoch; busy=true; render();
  try { const move=await ai.think({...target,difficulty:4}); if(saved===target&&view==='game'&&history===target.moves.join(',')) { hinted=move; if(!position(target.moves,target.rule).board[move]) selected=move; toast(`Gợi ý: hàng ${Math.floor(move/15)+1}, cột ${move%15+1} · Bấm Đặt quân để đi.`,3500); } }
  catch(error) { if(error.name!=='AbortError') toast(error.message); }
  finally { if(epoch===aiEpoch) {busy=false; if(view==='game') render();} }
}
function openSetup(mode) {
  setupMode=mode; $('bot-settings').hidden=mode!=='bot';
  $('setup-title').textContent=mode==='create'?'Chọn luật cho phòng':mode==='local'?'Hai người, một bàn':'Thử tài với máy';
  $('turn-seconds').value=settings.turnSeconds; syncTimePresets();
  $('difficulty').value=settings.difficulty; $('human').value=settings.human;
  $('blocked-ends').checked=settings.rule.blockedEnds; $('edge-blocked').checked=settings.rule.edgeBlocked; $('overline').checked=settings.rule.overline;
  $('edge-blocked').disabled=!settings.rule.blockedEnds; $('setup-warning').hidden=mode==='create'||!saved;
  $('start-game').textContent=mode==='create'?'Tạo phòng ↗':'Bắt đầu chơi ↗'; $('setup-error').textContent='';
  $('setup-dialog').showModal();
}
function syncTimePresets() {
  for(const button of document.querySelectorAll('.time-presets button')) button.setAttribute('aria-pressed',String(button.dataset.seconds===String(Number($('turn-seconds').value))));
}
for(const button of document.querySelectorAll('.time-presets button')) button.onclick=()=>{ $('turn-seconds').value=button.dataset.seconds; $('setup-error').textContent=''; syncTimePresets(); };
$('turn-seconds').addEventListener('input',syncTimePresets);
$('blocked-ends').onchange=()=>{ $('edge-blocked').disabled=!$('blocked-ends').checked; };
$('setup-form').onsubmit=async event=>{
  event.preventDefault(); if(locked || onlineConnecting) return;
  const options={rule:{blockedEnds:$('blocked-ends').checked,edgeBlocked:$('edge-blocked').checked,overline:$('overline').checked},difficulty:Number($('difficulty').value),human:Number($('human').value),turnSeconds:Number($('turn-seconds').value)};
  try { validateTurnSeconds(options.turnSeconds); } catch(error) { $('setup-error').textContent=error.message; return; }
  settings=options; try { localStorage.setItem('vn-gomoku-settings',JSON.stringify(options)); } catch {}
  if(setupMode==='create') {
    $('start-game').disabled=true; onlineConnecting=true;
    try { const ticket=await roomRequest('/api/rooms',{rule:options.rule,turnSeconds:options.turnSeconds}); connectRoom(ticket); $('setup-dialog').close(); }
    catch(error) { $('setup-error').textContent=error.message; }
    finally { onlineConnecting=false; $('start-game').disabled=false; }
    return;
  }
  tick();
  const next={schema:1,mode:setupMode, ...options,moves:[],elapsed:0,turnRemaining:options.turnSeconds};
  try { if(corrupt) preserveSave(); saveGame(next); }
  catch { $('setup-error').textContent='Chưa lưu được ván mới. Hãy kiểm tra dung lượng hoặc quyền lưu trữ của trình duyệt.'; return; }
  cancelAI(); saved=next; corrupt=false; saveFailed=false; hinted=-1; lastResult='';
  $('setup-dialog').close(); setView('game'); render(); void maybeAI();
};
async function confirm(title,copy) {
  $('confirm-title').textContent=title; $('confirm-copy').textContent=copy;
  const dialog=$('confirm-dialog'); dialog.returnValue='cancel'; dialog.showModal();
  return new Promise(resolve=>dialog.addEventListener('close',()=>resolve(dialog.returnValue==='confirm'),{once:true}));
}
async function home() {
  if(locked) return;
  if(onlineConnecting || $('confirm-dialog').open) return;
  if(room) {
    const client=room;
    if(!await confirm('Rời phòng?',room.role==='host'?'Bạn là chủ phòng. Rời phòng sẽ đóng phòng và đưa người chơi còn lại về trang chính.':'Bạn sẽ rời ván online và quay về trang chính.')) return;
    if(room!==client) return;
    onlineConnecting=true;
    try { await client.leave(); }
    catch(error) { toast(error.message); }
    finally { onlineConnecting=false; }
    return;
  } else { tick(); cancelAI(); if(saved&&!persist()) {render();void maybeAI();return;} }
  for(const d of document.querySelectorAll('dialog[open]')) d.close();
  setView('home');
}
$('back').onclick=()=>void home(); $('leave-room').onclick=()=>void home();
document.querySelector('.brand').onclick=event=>{event.preventDefault();void home();};
$('play-bot').onclick=()=>openSetup('bot'); $('play-local').onclick=()=>openSetup('local');
$('continue-game').onclick=()=>{setView('game');render();void maybeAI();};
$('undo').onclick=()=>{
  if(room||locked||!saved) return;
  const count=undoCount(saved); if(!count) return;
  tick(); cancelAI(); selected=-1; saved.moves.splice(-count); resetOfflineTurn(); hinted=-1; lastResult=''; persist(); render();
};
$('hint').onclick=()=>{ hideTurnNotice(); void hint(); }; $('retry-ai').onclick=()=>void maybeAI(); $('retry-save').onclick=()=>persist();
function newGame() {
  if(onlineBlocked()) return;
  $('result-dialog').close();
  if(room) {
    if(room.role!=='host') return;
    $('rematch-first-player').value=roomState.firstPlayer || 'host';
    $('first-player-dialog').showModal();
    return;
  }
  openSetup(saved?.mode||'bot');
}
$('new-game').onclick=newGame; $('result-new').onclick=newGame; $('result-board').onclick=()=>$('result-dialog').close();
$('game-rules').onclick=()=>{const state=current();$('help-rules').textContent=gameRulesText(state||settings);$('help-dialog').showModal();};
$('help').onclick=()=>{ $('about-dialog').close(); $('help-rules').textContent=gameRulesText(current()||settings);$('help-dialog').showModal(); };
$('app-info').onclick=()=>$('about-dialog').showModal();
for(const dialog of document.querySelectorAll('dialog')) {
  for(const close of dialog.querySelectorAll('button.close')) {
    if(close.closest('form[method="dialog"]')) continue;
    close.onclick=()=>dialog.close();
  }
  let down=false;
  const outside=event=>{ const r=dialog.getBoundingClientRect();return event.target===dialog&&(event.clientX<r.left||event.clientX>r.right||event.clientY<r.top||event.clientY>r.bottom); };
  dialog.addEventListener('pointerdown',event=>{down=outside(event);});
  dialog.addEventListener('click',event=>{if(down&&outside(event)) dialog.close();down=false;});
  dialog.addEventListener('pointercancel',()=>{down=false;});
}
$('play-online').onclick=()=>{ $('online-error').textContent='';$('online-dialog').showModal(); };
$('create-room').onclick=()=>{ $('online-dialog').close();openSetup('create'); };
$('join-form').onsubmit=async event=>{
  event.preventDefault();if(onlineConnecting) return;
  onlineConnecting=true;const button=event.submitter;button.disabled=true;$('online-error').textContent='';
  try { const code=$('join-code').value.trim().toUpperCase(); if(!/^[A-HJ-NP-Z2-9]{6}$/.test(code)) throw Error('Mã phòng gồm 6 ký tự, không dùng I, O, 0 hoặc 1.');const ticket=await roomRequest(`/api/rooms/${code}/join`);connectRoom(ticket);$('online-dialog').close(); }
  catch(error) { $('online-error').textContent=error.message; }
  finally { onlineConnecting=false;button.disabled=false; }
};
function connectRoom(ticket) {
  tick(); cancelAI();
  if(saved&&!persist()) throw Error('Hãy lưu ván offline trước khi vào phòng.');
  enterRoom(ticket);
}
function enterRoom(ticket) {
  function renderConnection() {
    if(view==='game') { render(); return; }
    $('room-status').textContent=connectionText() || (roomState?.guestConnected
      ? client.role==='host'?'Bạn đã vào phòng. Bắt đầu thôi!':'Đã vào phòng. Chờ chủ phòng bắt đầu.'
      : 'Đang chờ người chơi…');
    $('first-player-setting').hidden=client.role!=='host';
    $('start-online').hidden=client.role!=='host';
    $('start-online').disabled=!client.ready || !roomState?.hostConnected || !roomState?.guestConnected;
  }
  const client=new RoomClient(ticket,{
    onState(data) {
      if(room!==client) return;
      if(roomState?.started!==data.started || data.phase!=='playing') {
        $('first-player-dialog').close(); $('result-dialog').close(); lastResult='';
      }
      roomState=data; serverOffset=data.serverNow-Date.now(); onlinePending=false; hinted=-1; selected=data.selectedMove ?? -1;
      $('room-code').textContent=data.code; $('room-rules').textContent=gameRulesText(data);
      if(data.phase==='playing') {
        if(view!=='game') {lastResult='';setView('game');}
      } else {
        $('result-dialog').close(); lastResult='';
        if(view!=='room') setView('room');
      }
      selected=data.selectedMove ?? -1;
      renderConnection();
    },
    onClose(message) {
      if(room!==client) return;
      room=null;roomState=null;onlinePending=false;turnNotifier.reset();
      for(const d of document.querySelectorAll('dialog[open]')) d.close();
      setView('home');toast(message);
    },
    onError(message) {
      onlinePending=false;toast(message);renderConnection();
    },
    onReconnect() {
      onlinePending=false;renderConnection();
    },
  });
  room=client; roomState=null; $('first-player').value='host';
  $('room-code').textContent=ticket.code;
  $('room-rules').textContent='';
  setView('room');
  renderConnection();
  client.connect();
}
$('room-code').onclick=async()=>{const code=room.code;try{await navigator.clipboard.writeText(code);toast('Đã sao chép mã phòng.');}catch{toast(`Mã phòng: ${code}`);}};
$('start-online').onclick=()=>room?.send({type:'start',firstPlayer:$('first-player').value});
$('first-player-form').onsubmit=event=>{
  event.preventDefault();
  if(room?.role!=='host' || onlineBlocked()) return;
  if(room.send({type:'rematch',firstPlayer:$('rematch-first-player').value})) $('first-player-dialog').close();
};
window.addEventListener('pagehide',()=>{tick();if(!room&&saved)persist();room?.suspend();});
window.addEventListener('pageshow',()=>room?.connect());
document.addEventListener('visibilitychange',()=>{
  tick();
  if(document.hidden&&!room&&saved)persist();
  if(!document.hidden)room?.connect();
  if(view==='game') render();
  lastTick=performance.now();
});
window.addEventListener('storage',event=>{
  if(event.key!==SAVE_KEY) return;
  // Another tab owns the newest save. Stop input and load it before resuming.
  cancelAI();try{saved=readSave();corrupt=false;}catch{corrupt=true;}
  if(!room){setView('home');toast('Ván cờ đã thay đổi ở tab khác. Chọn Chơi tiếp để mở bản mới nhất.');}
});
window.addEventListener('online',()=>{renderHome();room?.connect();});
window.addEventListener('offline',()=>{renderHome();room?.suspend();});
setInterval(()=>{tick();expireOfflineTurn();},200);
let deferredInstall;
window.addEventListener('beforeinstallprompt',event=>{event.preventDefault();deferredInstall=event;$('install-app').hidden=false;});
$('install-app').onclick=async()=>{if(!deferredInstall)return;await deferredInstall.prompt();deferredInstall=null;$('install-app').hidden=true;};
const isIOS=/iPhone|iPad|iPod/.test(navigator.userAgent)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);
$('ios-install').hidden=!isIOS;setupWebClipInstall({isIOS});
const transaction=consumeUpdateTransaction(document.querySelector('meta[name="gomoku-build"]')?.content);
const pwa=createPWA({
  updated:Boolean(transaction), canOpenUpdate:()=>!room&&view==='home',
  prepare:async()=>{if(room||busy)return false;tick();locked=true;render();if(!persist()){locked=false;return false;}return true;},
  lock:value=>{locked=value;if(view==='game')render();},onError:toast,
});
// Keep updates at the home boundary to avoid interrupting an online match.
$('app-info').addEventListener('click',()=>{if(room){$('about-update').hidden=true;$('update-detail').textContent='Rời phòng online trước khi áp dụng cập nhật.';}});
const roomTicket=readRoomTicket();
if(roomTicket) enterRoom(roomTicket);
else setView('home');

// Keep the board at one scale; dialogs can still scroll with a single finger.
for(const type of ['gesturestart','gesturechange','gestureend']) {
  document.addEventListener(type,event=>event.preventDefault(),{passive:false});
}
document.addEventListener('touchmove',event=>{
  if(event.touches.length>1) event.preventDefault();
},{passive:false});
