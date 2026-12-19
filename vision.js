(function(root){
'use strict';
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
function grayImage(image){
  const {width:w,height:h,data}=image,gray=new Uint8Array(w*h);
  for(let i=0;i<gray.length;i++) gray[i]=Math.round(data[i*4]*.299+data[i*4+1]*.587+data[i*4+2]*.114);
  return {w,h,gray};
}
function projection(img,vertical){
  const {w,h,gray}=img, n=vertical?w:h, m=vertical?h:w, p=new Float64Array(n);
  const pixel=(i,j)=>vertical?gray[j*w+i]:gray[i*w+j];
  const start=Math.floor(m*.06),end=Math.ceil(m*.94);
  for(let i=3;i<n-3;i++){
    let score=0;
    for(let j=start;j<end;j+=3){
      const center=pixel(i,j),left=pixel(i-3,j),right=pixel(i+3,j);
      score+=Math.max(0, Math.min(left,right)-center);
    }
    p[i]=score/Math.ceil((end-start)/3);
  }
  return p;
}
function lattice(p,approx){
  const peaks=[];
  for(let i=3;i<p.length-3;i++) if(p[i]>=p[i-1]&&p[i]>p[i+1]&&p[i]>2) peaks.push(i);
  const maxPeriod=Math.min(100,p.length/5),minPeriod=7;
  let best={score:-Infinity};
  const periods=[];
  if(approx) for(let d=Math.max(minPeriod,approx*.85);d<=Math.min(maxPeriod,approx*1.15);d+=.05)periods.push(d);
  else for(let d=minPeriod;d<=maxPeriod;d+=.1)periods.push(d);
  for(const pitch of periods){
    const binCount=Math.round(pitch*2),bins=new Float64Array(binCount);let total=0;
    for(const i of peaks){const bin=Math.round((i%pitch)/pitch*binCount)%binCount; const v=Math.min(65,p[i]);bins[bin]+=v;total+=v;}
    for(let b=0;b<binCount;b++){
      const s=bins[b]+.9*(bins[(b+1)%binCount]+bins[(b+binCount-1)%binCount])+.55*(bins[(b+2)%binCount]+bins[(b+binCount-2)%binCount]);
      const score=(s-total*.10)/Math.sqrt(p.length/pitch);
      if(score>best.score)best={pitch,phase:b/binCount*pitch,score};
    }
  }
  if(!best.pitch)throw Error('Не удалось определить шаг сетки');
  // Fit the grid against the strongest nearby observed lines.
  const pairs=[];
  for(let k=-1;best.phase+k*best.pitch<p.length;k++){
    let i0=Math.round(best.phase+k*best.pitch),b=-1;
    for(let i=Math.max(3,i0-2);i<=Math.min(p.length-4,i0+2);i++) if(b<0||p[i]>p[b]) b=i;
    if(b>=0&&p[b]>4)pairs.push([k,b,p[b]]);
  }
  let sw=0,sx=0,sy=0,sxx=0,sxy=0;
  for(const [x,y,v] of pairs){const a=Math.min(v,40);sw+=a;sx+=a*x;sy+=a*y;sxx+=a*x*x;sxy+=a*x*y;}
  const pitch=(sw*sxy-sx*sy)/(sw*sxx-sx*sx),phase=(sy-pitch*sx)/sw;
  if(Number.isFinite(pitch)&&Math.abs(pitch-best.pitch)<1){best.pitch=pitch;best.phase=phase;}
  const lines=[];
  for(let k=-2;best.phase+k*best.pitch<p.length+best.pitch;k++){
    const x=best.phase+k*best.pitch,i=Math.round(x);
    if(i>2&&i<p.length-3){let strength=0;for(let j=i-1;j<=i+1;j++) strength=Math.max(strength,p[j]);lines.push({k,x,strength});}
  }
  best.lines=lines;return best;
}
function detectGrid(img){
  const py=projection(img,false),px=projection(img,true);
  let y=lattice(py),x=lattice(px,y.pitch);
  if(Math.abs(x.pitch/y.pitch-1)>.05){x=lattice(px);y=lattice(py,x.pitch);}
  return {x,y};
}
function cellPatch(img,x,y,pitchX,pitchY,size=24){
  if(x+pitchX*.08<0||y+pitchY*.08<0||x+pitchX*.92>img.w||y+pitchY*.92>img.h)return null;
  const patch=new Uint8Array(size*size);
  for(let j=0;j<size;j++)for(let i=0;i<size;i++){
    const px=x+(i+.5)*pitchX/size,py=y+(j+.5)*pitchY/size;
    const xx=clamp(px,0,img.w-1),yy=clamp(py,0,img.h-1),x0=Math.floor(xx),y0=Math.floor(yy),x1=Math.min(x0+1,img.w-1),y1=Math.min(y0+1,img.h-1);
    const dx=xx-x0,dy=yy-y0;
    patch[j*size+i]=Math.round((img.gray[y0*img.w+x0]*(1-dx)+img.gray[y0*img.w+x1]*dx)*(1-dy)+(img.gray[y1*img.w+x0]*(1-dx)+img.gray[y1*img.w+x1]*dx)*dy);
  }
  return patch;
}
function classify(patch,size=24){
  if(!patch)return {value:0,confidence:0,kind:'missing'};
  const central=[];
  for(let y=5;y<size-5;y++)for(let x=5;x<size-5;x++) central.push(patch[y*size+x]);
  const sorted=central.slice().sort((a,b)=>a-b),mid=sorted[Math.floor(sorted.length*.5)],hi=sorted[Math.floor(sorted.length*.88)],lo=sorted[Math.floor(sorted.length*.1)];
  if(hi<100)return {value:1,confidence:clamp((115-hi)/60,.4,1),kind:'filled',mid,hi,lo};
  let ink=0,diagInk=0,offInk=0;
  for(let y=6;y<18;y++)for(let x=6;x<18;x++){
    const v=patch[y*size+x],isInk=v<hi-32;
    if(isInk){ink++;if(Math.abs(x-y)<=2||Math.abs(x+y-23)<=2)diagInk++;else offInk++;}
  }
  if(ink>=10&&diagInk>=ink*.70&&hi-lo>28&&mid>100)return {value:-1,confidence:clamp((diagInk-offInk)/25,.45,1),kind:'cross',mid,hi,lo};
  return {value:0,confidence:hi-lo<32&&hi>130?.95:.35,kind:ink>=10?'ink':'blank',mid,hi,lo};
}
function patchDistance(a,b){
  if(!a||!b)return null;
  let sum=0,count=0;
  for(let y=4;y<20;y+=2)for(let x=4;x<20;x+=2){sum+=Math.abs(a[y*24+x]-b[y*24+x]);count++;}
  return sum/count;
}
function extract(img,grid){
  const x=grid.x,y=grid.y;
  const xMin=Math.ceil((0-x.phase)/x.pitch-.07), xMax=Math.floor((img.w-x.phase)/x.pitch+.07)-1;
  const yMin=Math.ceil((0-y.phase)/y.pitch-.07), yMax=Math.floor((img.h-y.phase)/y.pitch+.07)-1;
  const cells=new Map();
  for(let r=yMin;r<=yMax;r++)for(let c=xMin;c<=xMax;c++){
    const patch=cellPatch(img,x.phase+c*x.pitch,y.phase+r*y.pitch,x.pitch,y.pitch);
    if(patch)cells.set(`${r},${c}`,{r,c,patch,...classify(patch)});
  }
  return {grid,xMin,xMax,yMin,yMax,cells};
}
function extent(axis){
  const strong=axis.lines.filter(l=>l.strength>Math.max(14,Math.max(...axis.lines.map(l=>l.strength))*.16));
  if(strong.length<4)throw Error('Граница сетки не найдена');
  let groups=[],group=[];
  for(const line of strong){if(group.length&&line.k-group.at(-1).k>10){groups.push(group);group=[];}group.push(line);}
  groups.push(group);groups.sort((a,b)=>(b.at(-1).k-b[0].k)-(a.at(-1).k-a[0].k));
  return [groups[0][0].k,groups[0].at(-1).k-1];
}
function detectOverlays(img){
  const sx=img.w/589,sy=img.h/1280;if(Math.abs(sx/sy-1)>.14)return [];
  function mean(x0,y0,x1,y1){let sum=0,n=0;for(let y=Math.max(0,Math.round(y0*sy));y<Math.min(img.h,Math.round(y1*sy));y++)for(let x=Math.max(0,Math.round(x0*sx));x<Math.min(img.w,Math.round(x1*sx));x++){sum+=img.gray[y*img.w+x];n++;}return sum/Math.max(1,n);}
  const bars=[mean(530,115,557,120),mean(530,127,557,132),mean(530,139,557,143)],gaps=[mean(530,109,557,113),mean(530,121,557,124),mean(530,134,557,137),mean(530,146,557,150)];
  if(Math.min(...gaps)-Math.max(...bars)<24)return [];
  const boxes=[[499,82,589,177],[0,1144,91,1245]];
  // The navigation arrows are present only when the game is panned.
  const down=mean(37,133,51,140),downBg=mean(25,125,32,144);
  const right=mean(39,225,47,237),rightBg=mean(25,216,32,242);
  if(downBg-down>40)boxes.push([12,110,78,174]);
  if(rightBg-right>40)boxes.push([12,201,78,263]);
  return boxes.map(([x0,y0,x1,y1])=>[x0*sx,y0*sy,x1*sx,y1*sy]);
}
function annotateOverlays(frame,img){
  const boxes=detectOverlays(img),gx=frame.grid.x,gy=frame.grid.y;
  if(!boxes.length)return frame;
  for(const a of frame.cells.values()){
    const x=gx.phase+a.c*gx.pitch,y=gy.phase+a.r*gy.pitch;
    const overlap=boxes.some(([x0,y0,x1,y1])=>Math.max(0,Math.min(x+gx.pitch,x1)-Math.max(x,x0))*Math.max(0,Math.min(y+gy.pitch,y1)-Math.max(y,y0))>gx.pitch*gy.pitch*.23);
    if(overlap)a.occluded=true;
  }
  return frame;
}
function prepare(image){
  const img=grayImage(image),grid=detectGrid(img),frame=extract(img,grid);
  [frame.xMin,frame.xMax]=extent(grid.x);[frame.yMin,frame.yMax]=extent(grid.y);
  for(const [key,c] of frame.cells)if(c.c<frame.xMin||c.c>frame.xMax||c.r<frame.yMin||c.r>frame.yMax)frame.cells.delete(key);
  frame.imageWidth=img.w;frame.imageHeight=img.h;
  return annotateOverlays(frame,img);
}
const denseFrames=new WeakMap();
function denseFrame(frame){
  if(denseFrames.has(frame))return denseFrames.get(frame);
  const width=frame.xMax-frame.xMin+1,height=frame.yMax-frame.yMin+1,cells=Array(width*height).fill(null);
  for(const c of frame.cells.values()){
    const i=(c.r-frame.yMin)*width+c.c-frame.xMin;
    if(i<0||i>=cells.length)continue;
    const signature=[];for(const y of [6,12,18])for(const x of [6,12,18])signature.push(c.patch[y*24+x]);
    cells[i]={...c,signature};
  }
  const result={width,cells};denseFrames.set(frame,result);return result;
}
function compareFrames(a,b,maxW,maxH){
  const aw=a.xMax-a.xMin+1,bw=b.xMax-b.xMin+1,ah=a.yMax-a.yMin+1,bh=b.yMax-b.yMin+1;
  const minOverlapX=Math.min(5,Math.max(2,Math.floor(Math.min(aw,bw)*.3))),minOverlapY=Math.min(7,Math.max(2,Math.floor(Math.min(ah,bh)*.3)));
  const ad=denseFrame(a),bd=denseFrame(b);const coarse=[];
  const yFixed=ah===maxH&&bh===maxH;
  const range={y0:yFixed?a.yMin-b.yMin:a.yMin-b.yMax+minOverlapY-1,y1:yFixed?a.yMin-b.yMin:a.yMax-b.yMin-minOverlapY+1,x0:a.xMin-b.xMax+minOverlapX-1,x1:a.xMax-b.xMin-minOverlapX+1};
  function scoreShift(dx,dy,exact){
    const r0=Math.max(a.yMin,b.yMin+dy),r1=Math.min(a.yMax,b.yMax+dy),c0=Math.max(a.xMin,b.xMin+dx),c1=Math.min(a.xMax,b.xMax+dx);
    let count=0,score=0,information=0;
    const step=exact?1:2;
    for(let r=r0;r<=r1;r+=step){const ai=(r-a.yMin)*aw-a.xMin,bi=(r-dy-b.yMin)*bw-dx-b.xMin;
      for(let c=c0;c<=c1;c+=step){
        const ca=ad.cells[ai+c],cb=bd.cells[bi+c];if(!ca||!cb||ca.occluded||cb.occluded||(ca.kind==='blank'&&cb.kind==='blank'))continue;
        let distance=0;
        if(exact)distance=patchDistance(ca.patch,cb.patch);
        else{for(let k=0;k<9;k++)distance+=Math.abs(ca.signature[k]-cb.signature[k]);distance/=9;}
        score+=Math.min(90,distance);count++;if(distance<18)information++;
      }
    }
    if(count<(exact?20:5)||information<(exact?10:2))return null;
    return {dx,dy,cost:score/count+60/Math.sqrt(count*(exact?1:4)),count,information};
  }
  for(let dy=range.y0;dy<=range.y1;dy++){
    if(Math.max(a.yMax,b.yMax+dy)-Math.min(a.yMin,b.yMin+dy)+1>maxH)continue;
    for(let dx=range.x0;dx<=range.x1;dx++){
      if(Math.max(a.xMax,b.xMax+dx)-Math.min(a.xMin,b.xMin+dx)+1>maxW)continue;
      const entry=scoreShift(dx,dy,false);if(entry)coarse.push(entry);
    }
  }
  coarse.sort((a,b)=>a.cost-b.cost);
  const exact=coarse.slice(0,32).map(e=>scoreShift(e.dx,e.dy,true)).filter(Boolean).sort((a,b)=>a.cost-b.cost);
  const best=exact[0];if(!best)return null;
  best.separation=exact[1]?exact[1].cost-best.cost:Infinity;
  return best;
}
function alignFrames(frames,maxW=200,maxH=200,progress){
  if(!frames.length)throw Error('Нужен хотя бы один кадр.');
  const edges=[],pairCount=frames.length*(frames.length-1)/2;
  let done=0;
  for(let i=0;i<frames.length;i++)for(let j=i+1;j<frames.length;j++){
    const match=compareFrames(frames[i],frames[j],maxW,maxH);
    if(match&&match.cost<29&&match.separation>1.3&&match.information/match.count>.40)edges.push({i,j,...match});
    progress?.(++done,pairCount);
  }
  edges.sort((a,b)=>a.cost-b.cost);
  // Build a maximum-confidence spanning forest before assigning coordinates.
  // A weak direct match must never displace a chain of stronger matches.
  const parent=frames.map((_,i)=>i),find=i=>{while(parent[i]!==i){parent[i]=parent[parent[i]];i=parent[i];}return i;},treeEdges=[];
  for(const edge of edges){const a=find(edge.i),b=find(edge.j);if(a!==b){parent[b]=a;treeEdges.push(edge);}}
  const remaining=new Set(frames.map((_,i)=>i)),components=[];
  while(remaining.size){
    const start=remaining.values().next().value,positions=Array(frames.length).fill(null);positions[start]={x:0,y:0};
    let changed=true;
    while(changed){changed=false;for(const e of treeEdges){
      const a=positions[e.i],b=positions[e.j];
      if(a&&!b){positions[e.j]={x:a.x+e.dx,y:a.y+e.dy};changed=true;}
      else if(!a&&b){positions[e.i]={x:b.x-e.dx,y:b.y-e.dy};changed=true;}
    }}
    const used=positions.map((p,i)=>p?i:-1).filter(i=>i>=0);
    used.forEach(i=>remaining.delete(i));
    let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity;
    for(const i of used){const f=frames[i],p=positions[i];minX=Math.min(minX,p.x+f.xMin);maxX=Math.max(maxX,p.x+f.xMax);minY=Math.min(minY,p.y+f.yMin);maxY=Math.max(maxY,p.y+f.yMax);}
    const span={width:maxX-minX+1,height:maxY-minY+1};
    const normalized=positions.map(p=>p?{x:p.x-minX,y:p.y-minY}:null);
    let count=0;const covered=new Set();for(const i of used){const f=frames[i],p=normalized[i];for(const cell of f.cells.values())covered.add((cell.r+p.y)*span.width+cell.c+p.x);}
    count=covered.size;
    components.push({positions:normalized,span,used,count});
  }
  components.sort((a,b)=>b.count-a.count||b.used.length-a.used.length);
  const best=components[0];
  return {...best,edges,unmatched:frames.map((_,i)=>i).filter(i=>!best.used.includes(i))};
}
function stitch(frames,w,h,side,top,progress){
  const fullW=w+2*side,fullH=h+2*top,alignment=alignFrames(frames,fullW,fullH,progress);
  const {span}=alignment;
  const positions=alignment.positions.map(p=>p?{x:p.x-side,y:p.y-top}:null);
  return {...alignment,positions,complete:span.width===fullW&&span.height===fullH,error:alignment.unmatched.length&&!(span.width===fullW&&span.height===fullH)?'Некоторые кадры не удалось совместить. Нужны перекрывающиеся фрагменты или ручная привязка.':undefined};
}
function inferGeometry(frames,alignment){
  const {width:W,height:H}=alignment.span;
  if(W<5||H<5||W>200||H>200)throw Error('Размер общей сетки не определён.');
  const merged=merge(frames,alignment.positions,W,H);
  const text=new Float64Array(W*H),marks=new Float64Array(W*H),visible=new Uint8Array(W*H);
  for(let r=0;r<H;r++)for(let c=0;c<W;c++){
    const items=merged.cells.get(`${r},${c}`)||[];
    if(!items.length)continue;
    // Digits use substantially darker ink than the gray X marks in this game.
    const usable=items.filter(a=>!a.occluded);
    const evidence=(usable.length?usable:items).map(a=>({a,pitch:Math.min(frames[a.frame].grid.x.pitch,frames[a.frame].grid.y.pitch)})).sort((a,b)=>b.pitch-a.pitch);
    const best=evidence.slice(0,3),t=[],m=[];
    for(const {a} of best){const contrast=a.hi-a.lo;t.push(a.value===1?0:clamp((contrast-88)/32,0,1));m.push(a.value===1?1:a.kind==='cross'&&contrast<100?clamp((110-contrast)/30,0,1):0);}
    t.sort((a,b)=>a-b);m.sort((a,b)=>a-b);const i=r*W+c;text[i]=t[Math.floor(t.length/2)];marks[i]=m[Math.floor(m.length/2)];visible[i]=1;
  }
  function integral(values){const stride=W+1,p=new Float64Array((W+1)*(H+1));for(let r=0;r<H;r++)for(let c=0;c<W;c++)p[(r+1)*stride+c+1]=values[r*W+c]+p[r*stride+c+1]+p[(r+1)*stride+c]-p[r*stride+c];return p;}
  const t=integral(text),m=integral(marks),v=integral(visible),stride=W+1;
  const rect=(p,x0,y0,x1,y1)=>p[y1*stride+x1]-p[y0*stride+x1]-p[y1*stride+x0]+p[y0*stride+x0];
  const totalMarks=rect(m,0,0,W,H),totalText=rect(t,0,0,W,H),candidates=[];
  for(let side=1;side<=Math.min(50,Math.floor((W-1)/2));side++)for(let top=1;top<=Math.min(50,Math.floor((H-1)/2));top++){
    const w=W-side*2,h=H-top*2,x1=W-side,y1=H-top;
    if(w>100||h>100||w<3||h<3)continue;
    const insideText=rect(t,side,top,x1,y1),insideMarks=rect(m,side,top,x1,y1);
    const clueText=rect(t,0,top,side,y1)+rect(t,x1,top,W,y1)+rect(t,side,0,x1,top)+rect(t,side,y1,x1,H);
    const cornerText=totalText-insideText-clueText;
    const borderText=rect(t,side-1,top,side,y1)+rect(t,x1,top,x1+1,y1)+rect(t,side,top-1,x1,top)+rect(t,side,y1,x1,y1+1);
    const borderVisible=rect(v,side-1,top,side,y1)+rect(v,x1,top,x1+1,y1)+rect(v,side,top-1,x1,top)+rect(v,side,y1,x1,y1+1);
    const borderCoverage=borderText/Math.max(1,borderVisible);
    // The four bands meet the playing field at dense lines of numeric clues.
    const error=(insideText*1.35+(totalMarks-insideMarks)*1.6+cornerText*1.2)/Math.max(1,totalMarks+totalText);
    const edgePenalty=(1-borderCoverage)*.55;
    const coverage=rect(v,side,top,x1,y1)/(w*h);
    candidates.push({w,h,side,top,score:error+edgePenalty+(1-coverage)*.35,borderCoverage,coverage});
  }
  candidates.sort((a,b)=>a.score-b.score);
  const best=candidates[0];if(!best)throw Error('Не удалось определить размеры поля.');
  const confidence=(candidates[1]?.score??1)-best.score;
  return {...best,confidence,alternatives:candidates.slice(1,4)};
}
function autoStitch(frames,progress){
  const alignment=alignFrames(frames,200,200,progress);
  const geometry=inferGeometry(frames,alignment),{w,h,side,top}=geometry;
  const positions=alignment.positions.map(p=>p?{x:p.x-side,y:p.y-top}:null);
  return {...alignment,positions,geometry,complete:geometry.coverage>=.90&&geometry.borderCoverage>=.45&&geometry.score<.35,ambiguous:geometry.confidence<.035};
}
function merge(frames,positions,w,h){
  const cells=new Map();
  frames.forEach((f,i)=>{const p=positions[i];if(!p)return;for(const c of f.cells.values()){
    const r=c.r+p.y,col=c.c+p.x,key=`${r},${col}`;
    if(!cells.has(key))cells.set(key,[]);
    cells.get(key).push({...c,frame:i});
  }});
  const observed=[],coverage=[],disagreements=[],occluded=[];
  for(let r=0;r<h;r++)for(let c=0;c<w;c++){
    const choices=cells.get(`${r},${c}`)||[],visible=choices.filter(a=>!a.occluded),votes=new Map();
    for(const a of visible)votes.set(a.value,(votes.get(a.value)||0)+a.confidence);
    if(choices.length&&!visible.length)occluded.push(r*w+c);
    const ordered=[...votes.entries()].sort((a,b)=>b[1]-a[1]);
    observed.push(ordered[0]?.[0]??0);coverage.push(visible.length);
    if(ordered.length>1&&ordered[1][1]>.6)disagreements.push(r*w+c);
  }
  return {cells,observed,coverage,disagreements,occluded};
}
function inkFeature(patch){
  if(!patch)return null;
  const interior=[];for(let y=3;y<21;y++)for(let x=2;x<22;x++)interior.push(patch[y*24+x]);
  interior.sort((a,b)=>a-b);const bg=interior[Math.floor(interior.length*.86)];
  if(bg<110)return null;
  let x0=22,y0=21,x1=1,y1=2,count=0;
  const cutoff=Math.max(28,bg*.20);
  for(let y=3;y<21;y++)for(let x=2;x<22;x++)if(bg-patch[y*24+x]>cutoff){x0=Math.min(x0,x);y0=Math.min(y0,y);x1=Math.max(x1,x);y1=Math.max(y1,y);count++;}
  if(count<10||count>240||y1-y0<5)return null;
  const width=x1-x0+1,height=y1-y0+1;
  if(width<=3&&(x0<=3||x1>=20)&&height>=12)return null;
  const data=[];for(let y=0;y<18;y++)for(let x=0;x<18;x++){
    const px=x0+Math.min(width-1,Math.floor((x+.5)*width/18)),py=y0+Math.min(height-1,Math.floor((y+.5)*height/18));
    data.push(Math.round(clamp((bg-patch[py*24+px]-12)/(bg*.58),0,1)*9));
  }
  return {data,aspect:width/height,count,bounds:[x0,y0,x1,y1]};
}
function featureDistance(a,b){
  let dist=0;for(let i=0;i<a.data.length;i++)dist+=Math.abs(a.data[i]-b.data[i]);
  return dist/(a.data.length*9)+Math.abs(Math.log(a.aspect/b.aspect))*.16;
}
function subFeature(feature,start,end){
  let x0=end,y0=18,x1=start-1,y1=-1;
  for(let y=0;y<18;y++)for(let x=start;x<end;x++)if(feature.data[y*18+x]>=4){x0=Math.min(x0,x);y0=Math.min(y0,y);x1=Math.max(x1,x);y1=Math.max(y1,y);}
  if(x1-x0<2||y1-y0<6)return null;
  const width=x1-x0+1,height=y1-y0+1,data=[];
  for(let y=0;y<18;y++)for(let x=0;x<18;x++)data.push(feature.data[(y0+Math.min(height-1,Math.floor((y+.5)*height/18)))*18+x0+Math.min(width-1,Math.floor((x+.5)*width/18))]);
  return {data,aspect:feature.aspect*width/height};
}
function splitAt(feature){
  let chosen=9,min=Infinity;
  for(let cut=6;cut<=12;cut++){
    let ink=0;for(let y=0;y<18;y++)ink+=feature.data[y*18+cut-1]+feature.data[y*18+cut];
    const cost=ink+Math.abs(cut-9)*3;if(cost<min){min=cost;chosen=cut;}
  }
  return chosen;
}
const partsCache=new WeakMap();
function digitParts(templates){
  if(partsCache.has(templates))return partsCache.get(templates);
  const parts=[];
  for(const t of templates)if(t.value>0&&t.value<10&&t.aspect>=.3&&t.aspect<=.9)parts.push(t);
  for(const t of templates)if(t.value>=10&&t.value<=99){
    const cut=splitAt(t),a=subFeature(t,0,cut),b=subFeature(t,cut,18);
    if(a&&b){parts.push({value:Math.floor(t.value/10),...a});parts.push({value:t.value%10,...b});}
  }
  partsCache.set(templates,parts);return parts;
}
function combinedDigits(feature,templates,max){
  if(max<10||feature.aspect<.94)return null;
  const parts=digitParts(templates);if(!parts.length)return null;
  const scores=new Map(),middle=splitAt(feature);
  for(let cut=Math.max(6,middle-1);cut<=Math.min(12,middle+1);cut++){
    const a=subFeature(feature,0,cut),b=subFeature(feature,cut,18);if(!a||!b)continue;
    const left=Array(10).fill(Infinity),right=Array(10).fill(Infinity);
    for(const p of parts){left[p.value]=Math.min(left[p.value],featureDistance(a,p));right[p.value]=Math.min(right[p.value],featureDistance(b,p));}
    for(let i=1;i<=9;i++)for(let j=0;j<=9;j++)if(i*10+j<=max){const value=i*10+j,cost=(left[i]+right[j])*.5+.035;scores.set(value,Math.min(scores.get(value)??Infinity,cost));}
  }
  return [...scores].sort((a,b)=>a[1]-b[1])[0]??null;
}
function recognize(patch,templates,max){
  const f=inkFeature(patch);if(!f)return {value:null,score:0,blank:true};
  const scores=new Map();
  for(const t of templates)if(t.value<=max){
    if((f.aspect<.79&&t.value>=10)||(f.aspect>1.02&&t.value<10))continue;
    const d=featureDistance(f,t);scores.set(t.value,Math.min(scores.get(t.value)??Infinity,d));
  }
  let choices=[...scores].sort((a,b)=>a[1]-b[1]);
  if(choices[0]?.[1]>.11){const pair=combinedDigits(f,templates,max);if(pair&&pair[1]+.025<choices[0][1]){scores.set(pair[0],pair[1]);choices=[...scores].sort((a,b)=>a[1]-b[1]);}}
  if(!choices.length)return {value:null,score:1,blank:false};
  return {value:choices[0][0],score:choices[0][1],margin:(choices[1]?.[1]??1)-choices[0][1],blank:false,choices:choices.slice(0,8)};
}
function readClues(merged,w,h,side,top,templates,progress){
  function readCell(r,c,max){
    const sources=(merged.cells.get(`${r},${c}`)||[]).filter(o=>!o.occluded);
    const options=sources.map(o=>recognize(o.patch,templates,max));
    const ink=options.filter(o=>!o.blank&&o.value!=null).sort((a,b)=>a.score-b.score);
    if(!options.length)return {missing:true};
    if(!ink.length)return {blank:true};
    // A weak single detection in an otherwise blank cell is often a menu overlay.
    if(options.length>1&&ink.length<options.length&&ink[0].score>.18)return {blank:true};
    return ink[0];
  }
  function sideRead(coords,max,reverse=false){
    const all=coords.map(([r,c])=>readCell(r,c,max));
    const scan=reverse?all.slice().reverse():all;
    const values=[];let gap=false;
    for(const entry of scan){
      if(entry.value==null){gap=true;continue;}
      if(gap)break;
      values.push(entry);
    }
    if(reverse)values.reverse();
    return {all,values,missing:all.some(x=>x.missing)};
  }
  function combine(a,b,max){
    const av=a.values,bv=b.values,usable=x=>x.values.reduce((s,c)=>s+c.score,0)/(x.values.length||1)+(x.missing?.15:0);
    const valid=xs=>xs.reduce((s,x)=>s+x.value,0)+Math.max(0,xs.length-1)<=max;
    if(av.length===bv.length&&av.length){
      const chosen=av.map((x,i)=>x.score<=bv[i].score?x:bv[i]);
      return {values:chosen.map(x=>x.value), uncertain:chosen.some(x=>x.score>.22||x.margin<.025)||av.some((x,i)=>x.value!==bv[i].value),details:chosen};
    }
    let source=(!valid(av)&&valid(bv))?b:(!valid(bv)&&valid(av))?a:
      (av.length&&!bv.length)?a:(bv.length&&!av.length)?b:usable(a)<=usable(b)?a:b;
    return {values:source.values.map(x=>x.value),uncertain:true,details:source.values};
  }
  const rows=[],cols=[];
  for(let r=0;r<h;r++){rows.push(combine(sideRead(Array.from({length:side},(_,i)=>[r,i-side]),w,true),sideRead(Array.from({length:side},(_,i)=>[r,w+i]),w),w));progress?.(r+1,h+w);}
  for(let c=0;c<w;c++){cols.push(combine(sideRead(Array.from({length:top},(_,i)=>[i-top,c]),h,true),sideRead(Array.from({length:top},(_,i)=>[h+i,c]),h),h));progress?.(h+c+1,h+w);}
  return {rows,cols};
}
function recognizeScreenshots(images,options={}){
  if(!Array.isArray(images)||!images.length)throw Error('Нужен хотя бы один скриншот.');
  const {width,height,side,top,templates=[],progress}=options;
  const frames=images.map(prepare),manual=[width,height,side,top].every(Number.isInteger);
  const alignment=manual?stitch(frames,width,height,side,top,progress):autoStitch(frames,progress);
  if(alignment.error||!alignment.complete)return {frames,alignment};
  const dimension=manual?{w:width,h:height,side,top}:alignment.geometry;
  const merged=merge(frames,alignment.positions,dimension.w,dimension.h);
  return {frames,alignment,dimension,merged,clues:readClues(merged,dimension.w,dimension.h,dimension.side,dimension.top,templates,progress)};
}
const api={grayImage,projection,lattice,detectGrid,cellPatch,classify,patchDistance,extract,extent,prepare,compareFrames,detectOverlays,annotateOverlays,alignFrames,inferGeometry,autoStitch,stitch,merge,inkFeature,featureDistance,recognize,readClues,recognizeScreenshots};
if(typeof module!=='undefined')module.exports=api;else root.NonogramVision=api;
})(typeof self!=='undefined'?self:globalThis);
