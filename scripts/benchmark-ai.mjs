// Compare release binaries built from this branch and a baseline checkout.
// Usage: node scripts/benchmark-ai.mjs BASELINE_BINARY CURRENT_BINARY [games=4]
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { position } from '../app/rules.js';
const [baseline,current,total='4']=process.argv.slice(2);
if(!baseline||!current)throw Error('Provide baseline and current arena binaries. Build: cargo build --manifest-path engine/Cargo.toml --release --example arena');
function engine(path){
  const child=spawn(path,[],{stdio:['pipe','pipe','inherit']});
  let pending;
  createInterface({input:child.stdout}).on('line',line=>{const resolve=pending;pending=null;resolve?.(line.split(' ').map(Number));});
  child.on('exit',code=>{if(pending)throw Error(`Engine exited: ${code}`);});
  return {child,think:(rule,moves)=>new Promise(resolve=>{pending=resolve;child.stdin.write(`${rule} 4 ${moves.join(',')}\n`);})};
}
const engines=[engine(baseline),engine(current)],results=[],times=[[],[]];
// Paired openings and colours; rule changes between pairs. Cutoffs are
// unfinished games, never counted as draws or wins.
const openings=[[112,96],[112,111],[112,97],[112,128]];
try {
  for(let game=0;game<Number(total);game++){
    const ruleBits=[1,4,3,0][Math.floor(game/2)%4];
    const rule={blockedEnds:!!(ruleBits&1),edgeBlocked:!!(ruleBits&2),overline:!!(ruleBits&4)};
    const moves=[...openings[Math.floor(game/2)%openings.length]];
    const currentColor=game%2+1;
    let p=position(moves,rule);
    while(!p.winner&&!p.draw&&moves.length<80){
      const who=p.turn===currentColor?1:0;
      const [move,ms]=await engines[who].think(ruleBits,moves);
      if(!Number.isInteger(move)||move<0||move>=225||p.board[move])throw Error(`Illegal engine move ${move}`);
      times[who].push(ms);moves.push(move);p=position(moves,rule);
    }
    const result={game:game+1,ruleBits,currentColor,outcome:p.winner?(p.winner===currentColor?'current':'baseline'):p.draw?'draw':'unfinished',moves};
    results.push(result);console.log(JSON.stringify(result));
  }
  console.log(JSON.stringify({summary:results.reduce((a,r)=>(a[r.outcome]=(a[r.outcome]||0)+1,a),{}),timing:times.map((xs,i)=>({engine:i?'current':'baseline',meanMs:Math.round(xs.reduce((a,b)=>a+b,0)/xs.length),maxMs:Math.max(...xs)}))}));
} finally {for(const {child} of engines)child.kill();}
