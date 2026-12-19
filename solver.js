/* Cells are 0 (unmarked), 1 (filled), -1 (empty). */
(function (root) {
  'use strict';
  const UNKNOWN = 0, FILLED = 1, EMPTY = -1;

  function analyzeLine(cells, clues) {
    const n = cells.length, k = clues.length;
    if (clues.some(v => !Number.isInteger(v) || v < 1) || clues.reduce((a,b) => a+b, 0) + Math.max(0,k-1) > n) return null;
    const stride = n + 1, size = (k + 1) * stride;
    const forward = new Uint8Array(size), backward = new Uint8Array(size);
    const emptyPrefix = new Int32Array(n+1);
    for (let i=0;i<n;i++) emptyPrefix[i+1] = emptyPrefix[i] + (cells[i] === EMPTY ? 1 : 0);
    const blockEnd = (i,j) => {
      const end = i + clues[j];
      if (end > n || emptyPrefix[end] !== emptyPrefix[i]) return -1;
      if (j === k-1) return end;
      return end < n && cells[end] !== FILLED ? end+1 : -1;
    };
    forward[0] = 1;
    for (let j=0;j<=k;j++) for (let i=0;i<=n;i++) {
      const p = j*stride+i;
      if (!forward[p]) continue;
      if (i<n && cells[i] !== FILLED) forward[p+1] = 1;
      if (j<k) { const end=blockEnd(i,j); if (end>=0) forward[(j+1)*stride+end] = 1; }
    }
    if (!forward[k*stride+n]) return null;
    backward[k*stride+n] = 1;
    for (let j=k;j>=0;j--) for (let i=n;i>=0;i--) {
      const p=j*stride+i;
      if (i<n && cells[i] !== FILLED && backward[p+1]) backward[p]=1;
      if (j<k) { const end=blockEnd(i,j); if (end>=0 && backward[(j+1)*stride+end]) backward[p]=1; }
    }
    const possibleEmpty = new Uint8Array(n), filledDiff = new Int32Array(n+1);
    for (let j=0;j<=k;j++) for (let i=0;i<=n;i++) {
      const p=j*stride+i;
      if (!forward[p]) continue;
      if (i<n && cells[i] !== FILLED && backward[p+1]) possibleEmpty[i]=1;
      if (j<k) {
        const end=blockEnd(i,j);
        if (end>=0 && backward[(j+1)*stride+end]) {
          filledDiff[i]++; filledDiff[i+clues[j]]--;
          if (j<k-1) possibleEmpty[end-1]=1;
        }
      }
    }
    let coverage=0;
    return Array.from({length:n}, (_,i) => {
      coverage+=filledDiff[i];
      return coverage ? (possibleEmpty[i] ? UNKNOWN : FILLED) : EMPTY;
    });
  }

  function propagate(rows, cols, board) {
    const h=rows.length, w=cols.length, queue=Array.from({length:h+w},(_,i)=>i), queued=new Uint8Array(h+w).fill(1);
    for(let head=0;head<queue.length;head++) {
      const line=queue[head], isRow=line<h, index=isRow?line:line-h;
      queued[line]=0;
      const length=isRow?w:h;
      const read=i=>isRow?index*w+i:i*w+index;
      const result=analyzeLine(Array.from({length},(_,i)=>board[read(i)]),isRow?rows[index]:cols[index]);
      if(!result) return {ok:false, line:{axis:isRow?'row':'col',index}};
      for(let i=0;i<length;i++) if(result[i] && board[read(i)]!==result[i]) {
        board[read(i)]=result[i];
        const other=isRow?h+i:i;
        if(!queued[other]) {queue.push(other);queued[other]=1;}
      }
    }
    return {ok:true, board};
  }

  function solve(rows,cols,initial,options={}) {
    const n=rows.length*cols.length, deadline=Date.now()+(options.ms??5000), maxModels=options.maxModels??2;
    const board=Int8Array.from(initial??Array(n).fill(0));
    const models=[]; let nodes=0, interrupted=false, limited=false;
    const start=propagate(rows,cols,board);
    if(!start.ok) return {status:'unsatisfiable',models,forced:Array.from(board),conflict:start.line,nodes};
    const forced=Array.from(board);
    const h=rows.length,w=cols.length;
    function search(state) {
      if(Date.now()>deadline || nodes>30000){interrupted=true;return;}
      if(models.length>=maxModels){limited=true;return;}
      nodes++;
      if(nodes%32===0) options.progress?.({nodes,models:models.length});
      let choice=-1, best=-1;
      let rowUnknown=new Int32Array(h), colUnknown=new Int32Array(w);
      for(let i=0;i<n;i++) if(!state[i]) {rowUnknown[Math.floor(i/w)]++;colUnknown[i%w]++;}
      for(let i=0;i<n;i++) if(!state[i]) {
        const r=Math.floor(i/w),c=i%w;
        const score=1/rowUnknown[r]+1/colUnknown[c];
        if(score>best){best=score;choice=i;}
      }
      if(choice<0){models.push(Array.from(state));return;}
      for(const value of [FILLED,EMPTY]) {
        if(interrupted||limited) return;
        const next=state.slice(); next[choice]=value;
        if(propagate(rows,cols,next).ok) search(next);
      }
    }
    search(board);
    const status=models.length>=2?'multiple':interrupted?'timeout':limited?'found':models.length===1?'unique':'unsatisfiable';
    return {status,models,forced:status==='unique'?models[0]:forced,nodes};
  }

  function check(rows,cols,observed,options={}) {
    const n=rows.length*cols.length, started=Date.now(), budget=options.ms??10000;
    const left=()=>Math.max(1,budget-(Date.now()-started));
    const base=solve(rows,cols,null,{ms:Math.max(1,budget*.55),progress:options.progress});
    if(base.status==='unsatisfiable') return {base,status:'invalid-puzzle',diff:[],marked:0};
    const marks=observed.map((v,i)=>v?i:-1).filter(i=>i>=0);
    const diff=[];
    for(const i of marks) if(base.forced[i] && base.forced[i]!==observed[i]) diff.push({index:i,from:observed[i],to:base.forced[i],kind:'definite'});
    let result;
    if(base.status==='unique') {
      result={status:diff.length?'unsatisfiable':'found',models:diff.length?[]:base.models};
    } else {
      result=solve(rows,cols,observed,{ms:Math.min(left(),Math.max(1,budget*.30)),maxModels:1});
    }
    const status=result.status==='unsatisfiable'?'conflict':result.models.length?'consistent':'unknown';
    if(status==='conflict' && base.status!=='unique' && left()>20) {
      // Prove individual mistakes, then build a compatible subset to suggest a repair.
      const accepted=Array(n).fill(0), definite=new Set(diff.map(d=>d.index));
      const individuallyPossible=[];
      for(const i of marks) {
        if(definite.has(i)) continue;
        if(left()<30) {individuallyPossible.push(i);continue;}
        const single=Array(n).fill(0);single[i]=observed[i];
        const probe=solve(rows,cols,single,{maxModels:1,ms:Math.min(150,left())});
        if(probe.status==='unsatisfiable'){diff.push({index:i,from:observed[i],to:-observed[i],kind:'definite'});}
        else individuallyPossible.push(i);
      }
      for(const i of individuallyPossible) {
        if(left()<30) break;
        accepted[i]=observed[i];
        const probe=solve(rows,cols,accepted,{maxModels:1,ms:Math.min(200,left())});
        if(probe.status==='unsatisfiable') {accepted[i]=0;diff.push({index:i,from:observed[i],to:0,kind:'joint'});}
        else if(!probe.models.length) accepted[i]=0;
      }
    }
    const model=result.models[0]??base.models[0]??null;
    const filled=observed.filter(v=>v===FILLED).length, empty=marks.length-filled;
    const correctFilled=model?observed.filter((v,i)=>v===FILLED&&model[i]===FILLED).length:0;
    const targetFilled=model?model.filter(v=>v===FILLED).length:0;
    return {base, status,diff, marked:marks.length,filled,empty,correctFilled,targetFilled,model};
  }

  function repairClues(ocrRows,ocrCols,options={}) {
    const rows=ocrRows.map(x=>x.values),cols=ocrCols.map(x=>x.values),h=rows.length,w=cols.length;
    const total=lines=>lines.flat().reduce((a,b)=>a+b,0);
    const delta=total(cols)-total(rows), edits=[];
    const validLine=(line,max)=>line.reduce((a,b)=>a+b,0)+Math.max(0,line.length-1)<=max;
    const consistent=(r,c)=>r.every(x=>validLine(x,w))&&c.every(x=>validLine(x,h))&&propagate(r,c,new Int8Array(w*h)).ok;
    if(delta===0&&consistent(rows,cols))return {rows:ocrRows,cols:ocrCols,changes:[]};
    for(const [axis,lines,max] of [['row',ocrRows,w],['col',ocrCols,h]])for(let i=0;i<lines.length;i++){
      const line=lines[i];
      for(let j=0;j<line.values.length;j++){
        const info=line.details?.[j];if(!info?.choices)continue;
        for(const [value,score] of info.choices){
          if(value===line.values[j])continue;
          const penalty=Math.max(0,score-info.score);
          if(penalty>.12)continue;
          const next=line.values.slice();next[j]=value;if(!validLine(next,max))continue;
          edits.push({axis,line:i,token:j,from:line.values[j],to:value,delta:(value-line.values[j])*(axis==='row'?1:-1),penalty});
        }
      }
    }
    edits.sort((a,b)=>a.penalty-b.penalty);const candidates=edits.slice(0,100),attempts=[];
    for(let i=0;i<candidates.length;i++){
      const a=candidates[i];if(a.delta===delta)attempts.push([a]);
      for(let j=i+1;j<candidates.length;j++){
        const b=candidates[j];if(a.delta+b.delta!==delta)continue;
        if(a.axis===b.axis&&a.line===b.line&&a.token===b.token)continue;
        attempts.push([a,b]);
      }
    }
    const cost=a=>a.reduce((s,x)=>s+x.penalty+.04,0);attempts.sort((a,b)=>cost(a)-cost(b));
    const deadline=Date.now()+(options.ms??3500);
    for(const attempt of attempts.slice(0,120)){
      if(Date.now()>deadline)break;
      const r=rows.map(x=>x.slice()),c=cols.map(x=>x.slice());
      for(const e of attempt)(e.axis==='row'?r:c)[e.line][e.token]=e.to;
      if(!consistent(r,c))continue;
      const result=solve(r,c,null,{maxModels:1,ms:Math.min(500,Math.max(1,deadline-Date.now()))});
      if(!result.models.length)continue;
      const update=(original,newLines,axis)=>original.map((line,i)=>attempt.some(e=>e.axis===axis&&e.line===i)?{...line,values:newLines[i],uncertain:true}:line);
      return {rows:update(ocrRows,r,'row'),cols:update(ocrCols,c,'col'),changes:attempt};
    }
    return {rows:ocrRows,cols:ocrCols,changes:[]};
  }

  const api={analyzeLine,propagate,solve,check,repairClues,UNKNOWN,FILLED,EMPTY};
  if(typeof module!=='undefined') module.exports=api;
  else root.Nonogram=api;
})(typeof self!=='undefined'?self:globalThis);
