'use strict';
const $=id=>document.getElementById(id);
const V=NonogramVision,S=Nonogram;
const state={files:[],frames:[],positions:[],merged:null,rows:null,cols:null,result:null,mode:'overlay',selected:-1,busy:false,worker:null,dimensions:null};
const canvas=$('board'),ctx=canvas.getContext('2d');
const labels={0:'не отмечена',1:'закрашена','-1':'пустая'};
const delay=()=>new Promise(resolve=>setTimeout(resolve,30));
function status(id,message,kind=''){const el=$(id);el.textContent=message;el.className='notice '+kind;}
function settings(){const values={w:Number($('width').value),h:Number($('height').value),side:Number($('side').value),top:Number($('top').value)};if(Object.values(values).some(v=>!Number.isInteger(v)||v<1)||values.w>100||values.h>100||values.side>50||values.top>50)throw Error('Проверьте размеры поля и зон подсказок.');return values;}
function syncGeometry(){const auto=$('autoGeometry').checked;for(const id of ['width','height','side','top'])$(id).disabled=auto||state.busy;$('autoGeometry').disabled=state.busy;}
function showDimensions(dim){for(const [id,key] of [['width','w'],['height','h'],['side','side'],['top','top']])$(id).value=dim?.[key]??'';syncGeometry();}
function busy(value){state.busy=value;$('recognize').disabled=value||!state.files.length;$('solve').disabled=value||!state.rows;$('demo').disabled=value;$('demoNew').disabled=value;$('editClues').disabled=value;$('files').disabled=value;$('clearFiles').disabled=value||!state.files.length;syncGeometry();}
function clearResult(){state.result=null;state.selected=-1;$('selection').hidden=true;$('export').disabled=!state.rows;updateStats();}
function setFiles(files,replace=false){
  if(replace){for(const f of state.files)URL.revokeObjectURL(f.url);state.files=[];}
  for(const file of files){if(!file.type.startsWith('image/'))continue;if(state.files.some(f=>f.file.name===file.name&&f.file.size===file.size))continue;state.files.push({file,url:URL.createObjectURL(file),stage:'Готов к обработке'});}
  displayFileList();$('recognize').disabled=state.busy||!state.files.length;if(state.merged)status('importStatus','Набор кадров изменён. Повторите распознавание.','warn');
}
function displayFileList(){
  $('clearFiles').disabled=state.busy||!state.files.length;$('fileList').replaceChildren();state.files.forEach((f,i)=>{const item=document.createElement('div');item.className='file-item';const img=document.createElement('img');img.src=f.url;img.alt='';const info=document.createElement('div');const name=document.createElement('strong');name.textContent=f.file.name;name.title=f.file.name;const label=document.createElement('small');label.textContent=f.stage;info.append(name,label);const remove=document.createElement('button');remove.className='remove';remove.textContent='×';remove.title='Убрать кадр';remove.disabled=state.busy;remove.onclick=()=>{URL.revokeObjectURL(f.url);state.files.splice(i,1);displayFileList();$('recognize').disabled=!state.files.length;if(state.merged)status('importStatus','Набор кадров изменён. Повторите распознавание.','warn');};item.append(img,info,remove);$('fileList').append(item);});
}
async function decode(file){const bitmap=await createImageBitmap(file);const c=document.createElement('canvas');c.width=bitmap.width;c.height=bitmap.height;const g=c.getContext('2d',{willReadFrequently:true});g.drawImage(bitmap,0,0);bitmap.close();return {canvas:c,data:g.getImageData(0,0,c.width,c.height)};}
function frameCalibration(frames,positions){
  $('frameSettings').replaceChildren();frames.forEach((f,i)=>{const pos=positions?.[i]??{x:0,y:0};const controls=document.createElement('div');controls.className='frame-fields';const title=document.createElement('strong');title.textContent=state.files[i].file.name;controls.append(title);const values={x:f.grid.x.phase-pos.x*f.grid.x.pitch,y:f.grid.y.phase-pos.y*f.grid.y.pitch,px:f.grid.x.pitch,py:f.grid.y.pitch};for(const [key,value] of Object.entries(values)){const label=document.createElement('label');label.textContent={x:'X поля',y:'Y поля',px:'Шаг X',py:'Шаг Y'}[key];const input=document.createElement('input');input.type='number';input.step='.01';input.value=value.toFixed(2);input.dataset.key=key;input.dataset.frame=i;label.append(input);controls.append(label);}$('frameSettings').append(controls);});$('calibration').hidden=false;
}
function visionJob(action,data,onProgress){
  const local=()=>{if(action==='align')return data.automatic?V.autoStitch(data.frames,onProgress):V.stitch(data.frames,data.dim.w,data.dim.h,data.dim.side,data.dim.top,onProgress);const {merged,dim}=data;const clues=V.readClues(merged,dim.w,dim.h,dim.side,dim.top,DIGIT_TEMPLATES,onProgress);return S.repairClues(clues.rows,clues.cols);};
  return new Promise((resolve,reject)=>{
    if(location.protocol==='file:'||!window.Worker){setTimeout(()=>{try{resolve(local());}catch(e){reject(e);}},25);return;}
    const worker=new Worker('vision-worker.js?v=2');
    worker.onmessage=e=>{const message=e.data;if(message.type==='progress'){onProgress?.(message.done,message.total);return;}worker.terminate();message.type==='result'?resolve(message.result):reject(Error(message.message));};
    worker.onerror=e=>{worker.terminate();reject(Error(e.message||'Ошибка распознавания'));};
    worker.postMessage({action,...data});
  });
}
async function runRecognition(){
  if(!state.files.length||state.busy)return;busy(true);state.rows=null;state.cols=null;state.merged=null;state.frames=[];state.positions=[];state.ocrChanges=[];state.alignment=null;clearResult();updateClueCount();render();displayFileList();
  try{
    const automatic=$('autoGeometry').checked,dim=automatic?null:settings();state.dimensions=dim;if(automatic)showDimensions(null);
    const valid=[],validIndices=[];
    for(let i=0;i<state.files.length;i++){
      const f=state.files[i];status('importStatus',`Поиск сетки — кадр ${i+1} из ${state.files.length}…`);await delay();
      f.source=await decode(f.file);
      try{const frame=V.prepare(f.source.data);valid.push(frame);validIndices.push(i);frame.source=f.source.canvas;state.frames.push(frame);f.stage=`Шаг ${frame.grid.x.pitch.toFixed(1)} px`;}
      catch(error){const pitch=Math.max(7,f.source.canvas.height/((dim?.h??35)+2*(dim?.top??9)+7));const grid={x:{phase:0,pitch},y:{phase:0,pitch}};const frame=V.extract(V.grayImage(f.source.data),grid);frame.source=f.source.canvas;state.frames.push(frame);f.stage='Сетка не найдена';}
      displayFileList();
    }
    if(!valid.length){frameCalibration(state.frames,[]);$('calibration').open=true;throw Error('Сетка не найдена ни на одном кадре. Уточните привязку.');}
    status('importStatus','Поиск пересечений между кадрами…');await delay();
    const stitched=await visionJob('align',{frames:valid.map(({source,...f})=>f),automatic,dim},(done,total)=>status('importStatus',`Сопоставление кадров: ${done} из ${total} пар…`));
    state.positions=state.frames.map(()=>null);validIndices.forEach((index,i)=>{state.positions[index]=stitched.positions?.[i]??null;});
    if(automatic&&stitched.geometry){const {w,h,side,top}=stitched.geometry;state.dimensions={w,h,side,top};showDimensions(state.dimensions);}
    state.alignment=stitched;state.files.forEach((f,i)=>{if(state.positions[i])f.stage=`Совмещён · ${state.frames[i].grid.x.pitch.toFixed(1)} px`;else f.stage='Не удалось привязать';});
    frameCalibration(state.frames,state.positions);displayFileList();
    if(stitched.error||!stitched.complete||!state.dimensions){status('importStatus',stitched.error||`Сетка ${stitched.span?.width??'—'} × ${stitched.span?.height??'—'}. Не хватает данных для надёжной привязки. Добавьте общий вид или поправьте координаты.`, 'warn');$('calibration').open=true;return;}
    await finishRecognition();
  }catch(error){status('importStatus',error.message,'bad');}
  finally{busy(false);displayFileList();}
}
async function finishRecognition(){
  const {w,h,side,top}=state.dimensions;
  state.merged=V.merge(state.frames,state.positions,w,h);const covered=state.merged.coverage.filter(Boolean).length,used=state.positions.filter(Boolean).length;
  const warnings=[used<state.files.length?`Не привязано: ${state.files.length-used}.`:'',state.merged.disagreements.length?`Расхождения между кадрами: ${state.merged.disagreements.length}.`:'',state.merged.occluded?.length?`Закрыто интерфейсом: ${state.merged.occluded.length}.`:'',state.alignment?.ambiguous?'Проверьте автоматически определённые размеры.':''].filter(Boolean).join(' ');
  status('importStatus',`Поле ${w} × ${h}. Совмещено ${used} из ${state.files.length} кадров. Покрытие ${covered} из ${w*h} клеток. ${warnings}`,covered===w*h&&!warnings?'good':'warn');
  render();fitBoard(false);status('solveStatus','Распознавание числовых подсказок…');await delay();
  const repaired=await visionJob('ocr',{merged:state.merged,dim:state.dimensions},(done,total)=>status('solveStatus',`Распознавание подсказок: ${done} из ${total} линий…`));
  state.rows=repaired.rows;state.cols=repaired.cols;state.ocrChanges=repaired.changes;updateClueCount();clearResult();render();fitBoard(false);
  status('solveStatus','Распознавание завершено. Проверяем решаемость…');
  await runSolve(true);
}
function manualCalibration(){
  if(state.busy||!state.frames.length)return;busy(true);clearResult();
  (async()=>{try{state.dimensions=settings();const {w,h,side,top}=state.dimensions;const frames=state.files.map((file,i)=>{const read=key=>Number(document.querySelector(`[data-frame="${i}"][data-key="${key}"]`).value);const px=read('px'),py=read('py');if(!Number.isFinite(px)||!Number.isFinite(py)||px<5||py<5)throw Error('Шаг сетки должен быть не меньше 5 пикселей.');const grid={x:{phase:read('x'),pitch:px},y:{phase:read('y'),pitch:py}};if(!Number.isFinite(grid.x.phase)||!Number.isFinite(grid.y.phase))throw Error('Введите координаты поля.');const frame=V.extract(V.grayImage(file.source.data),grid);for(const [key,c] of frame.cells)if(c.c<-side||c.c>=w+side||c.r<-top||c.r>=h+top)frame.cells.delete(key);frame.source=file.source.canvas;return frame;});state.frames=frames;state.positions=frames.map(()=>({x:0,y:0}));await finishRecognition();}catch(e){status('importStatus',e.message,'bad');}finally{busy(false);}})();
}
function updateClueCount(){const all=[...(state.rows||[]),...(state.cols||[])];const uncertain=all.filter(x=>x.uncertain).length;$('clueCount').textContent=all.length?`${all.length} линий`:'—';$('editClues').textContent=uncertain?`Подсказки · проверить ${uncertain}`:'Редактировать подсказки';}
function validateClueLine(values,axis,index){
  const max=axis==='row'?state.dimensions.w:state.dimensions.h;
  if(values.some(v=>!Number.isSafeInteger(v)||v<=0)||values.reduce((a,b)=>a+b,0)+Math.max(0,values.length-1)>max){
    throw Error(`${axis==='row'?'Строка':'Столбец'} ${index+1}: числа не помещаются в линию.`);
  }
}
function validateClues(rows,cols){
  rows.forEach((values,index)=>validateClueLine(values,'row',index));
  cols.forEach((values,index)=>validateClueLine(values,'col',index));
  const total=a=>a.flat().reduce((x,y)=>x+y,0);
  if(total(rows)!==total(cols))throw Error(`Подсказки расходятся: по строкам ${total(rows)}, по столбцам ${total(cols)} закрашенных клеток.`);
}
function compute(rows,cols,observed){return new Promise((resolve,reject)=>{
  if(location.protocol==='file:'||!window.Worker){setTimeout(()=>{try{resolve(S.check(rows,cols,observed,{ms:15000}));}catch(e){reject(e);}},25);return;}
  const worker=new Worker('worker.js?v=2');state.worker=worker;worker.onmessage=e=>{const d=e.data;if(d.type==='progress'){status('solveStatus',`Поиск решения · проверено ${d.nodes} вариантов…`);return;}worker.terminate();state.worker=null;d.type==='error'?reject(Error(d.message)):resolve(d.result);};worker.onerror=e=>{worker.terminate();state.worker=null;reject(Error(e.message||'Ошибка решателя'));};worker.postMessage({rows,cols,observed});
});}
async function runSolve(alreadyBusy=false){
  if((state.busy&&!alreadyBusy)||!state.rows)return;busy(true);clearResult();
  try{const rows=state.rows.map(x=>x.values),cols=state.cols.map(x=>x.values);validateClues(rows,cols);status('solveStatus','Поиск допустимых решений…');await delay();
    state.result=await compute(rows,cols,state.merged?.observed??Array(state.dimensions.w*state.dimensions.h).fill(0));
    const r=state.result;let message={unique:'Найдено единственное решение.',multiple:'Найдено несколько решений.',timeout:'Лимит поиска исчерпан; результат может быть неполным.',unsatisfiable:'Подсказки противоречат друг другу.'}[r.base.status]||'Найдено допустимое решение.';
    if(state.ocrChanges?.length)message+=` Уточнено по ограничениям: ${state.ocrChanges.length} подсказки. Проверьте выделенные линии.`;
    status('solveStatus',message,r.base.status==='unique'?'good':r.base.status==='unsatisfiable'?'bad':'warn');
  }catch(e){status('solveStatus',e.message+' Проверьте числа в редакторе подсказок.','bad');}
  finally{busy(false);updateStats();render();}
}
function formatPercent(n,d){return d?Math.round(n*1000/d)/10+' %':'—';}
function updateStats(){
  const m=state.merged,r=state.result;const total=state.dimensions?state.dimensions.w*state.dimensions.h:0;
  const marked=m?m.observed.filter(Boolean).length:0,covered=m?m.coverage.filter(Boolean).length:0;
  $('progressValue').textContent=m?formatPercent(marked,total):'—';$('progressBar').style.width=m?100*marked/total+'%':'0%';$('progressDetail').textContent=m?`${marked} из ${total} · покрытие ${covered}`:'По всем кадрам';
  const target=r?.targetFilled||0;$('filledValue').textContent=target?formatPercent(r.correctFilled,target):'—';$('filledBar').style.width=target?100*r.correctFilled/target+'%':'0%';$('filledDetail').textContent=target?`${r.correctFilled} из ${target} закрашенных`:'От полной картинки';
  const value=$('checkValue');value.classList.remove('bad');let detail='Решение ещё не найдено';value.textContent='—';
  if(r){if(r.status==='consistent'){value.textContent='Без ошибок';detail=r.base.status==='unique'?'Все отмеченные клетки верны':'Разметка допускает решение';}else if(r.status==='conflict'){value.textContent=r.diff.length?`${r.diff.length} расх.`:'Конфликт';value.classList.add('bad');detail='Разметка несовместима с подсказками';}else if(r.status==='invalid-puzzle'){value.textContent='Подсказки';value.classList.add('bad');detail='Система ограничений несовместна';}else{value.textContent='Не завершена';detail='Не удалось доказать совместимость';}}
  if(m&&covered<total)detail+=' · есть невидимые клетки';$('checkDetail').textContent=detail;$('export').disabled=!state.rows;$('download').disabled=!m;$('fit').disabled=!m;displayDiff();
}
function fitBoard(full){const g=state.geometry;if(!g)return;const board=$('boardScroll'),cols=g.w+g.left/g.s,rows=g.h+g.top/g.s;let size=(board.clientWidth-26)/cols;if(full)size=Math.min(size,(board.clientHeight-26)/rows);$('zoom').value=Math.max(8,Math.min(32,Math.floor(size)));render();}
function currentTargets(){const r=state.result;if(!r||r.base.status==='unsatisfiable')return null;return r.base.status==='unique'?r.model:r.base.forced;}
function render(){
  const m=state.merged,d=state.dimensions;if(!d||!m){canvas.hidden=true;$('emptyBoard').hidden=false;$('boardMeta').textContent='Размер пока не определён';return;}
  const {w,h}=d,s=Number($('zoom').value),left=Math.max(2,...(state.rows||[]).map(x=>x.values.length))*s,top=Math.max(2,...(state.cols||[]).map(x=>x.values.length))*s;
  canvas.width=left+w*s+1;canvas.height=top+h*s+1;state.geometry={left,top,s,w,h};canvas.hidden=false;$('emptyBoard').hidden=true;
  ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.fillStyle='#f2f5ef';ctx.fillRect(0,0,left,canvas.height);ctx.fillRect(left,0,w*s,top);ctx.textAlign='center';ctx.textBaseline='middle';ctx.font=`${Math.max(9,s*.63)}px -apple-system,Arial,sans-serif`;
  const clue=(item,x,y)=>{ctx.fillStyle=item.uncertain?'#aa7832':'#41574b';ctx.fillText(String(item.value),x,y);};
  (state.rows||[]).forEach((row,r)=>row.values.forEach((v,i)=>clue({value:v,uncertain:row.uncertain},left-(row.values.length-i-.5)*s,top+(r+.5)*s)));
  (state.cols||[]).forEach((col,c)=>col.values.forEach((v,i)=>clue({value:v,uncertain:col.uncertain},left+(c+.5)*s,top-(col.values.length-i-.5)*s)));
  const result=state.result,target=currentTargets(),model=result?.model;const errors=new Map((result?.diff||[]).map(x=>[x.index,x]));
  const drawCross=(x,y,color='#8f8272',line=1.6)=>{ctx.strokeStyle=color;ctx.lineWidth=line;ctx.beginPath();ctx.moveTo(x+s*.29,y+s*.29);ctx.lineTo(x+s*.71,y+s*.71);ctx.moveTo(x+s*.71,y+s*.29);ctx.lineTo(x+s*.29,y+s*.71);ctx.stroke();};
  for(let r=0;r<h;r++)for(let c=0;c<w;c++){
    const i=r*w+c,x=left+c*s,y=top+r*s,v=m.observed[i],vTarget=target?.[i]??0,err=errors.get(i),covered=m.coverage[i];
    ctx.fillStyle=covered?'#faf8f1':'#dedfdc';ctx.fillRect(x,y,s,s);
    if(state.mode==='overlay'||state.mode==='screens'){
      const choices=(m.cells.get(`${r},${c}`)||[]).filter(a=>!a.occluded);const item=choices.filter(a=>a.value===v).sort((a,b)=>b.confidence-a.confidence)[0]??choices[0];
      if(item){const frame=state.frames[item.frame],grid=frame.grid;ctx.imageSmoothingEnabled=false;ctx.drawImage(frame.source,grid.x.phase+item.c*grid.x.pitch,grid.y.phase+item.r*grid.y.pitch,grid.x.pitch,grid.y.pitch,x,y,s,s);}
      if(state.mode==='overlay'&&v===0&&vTarget&&covered){ctx.fillStyle=vTarget===1?'#378a6bbb':'#d7e8f4aa';ctx.fillRect(x,y,s,s);if(vTarget===-1)drawCross(x,y,'#397baa',1.8);}
      if(state.mode==='overlay'&&v&&!err&&item&&v!==item.value){if(v===1){ctx.fillStyle='#28322d';ctx.fillRect(x,y,s,s);}else drawCross(x,y);}
    }else if(state.mode==='solution'){
      const answer=model?.[i]??vTarget;ctx.fillStyle=answer===1?'#26372f':answer===-1?'#fff':'#e0e5e1';ctx.fillRect(x,y,s,s);
    }else{
      if(v===1){ctx.fillStyle='#b9c9bf';ctx.fillRect(x,y,s,s);}if(v===-1)drawCross(x,y,'#b3bdb5',1);
      if(v===0&&vTarget){ctx.fillStyle=vTarget===1?'#509579':'#dce9f8';ctx.fillRect(x,y,s,s);if(vTarget===-1)drawCross(x,y,'#4c7caf');}
    }
    if(state.mode!=='solution'&&state.mode!=='screens'&&err){ctx.fillStyle='#e64e476a';ctx.fillRect(x,y,s,s);ctx.strokeStyle='#c13b34';ctx.lineWidth=2;ctx.strokeRect(x+1,y+1,s-2,s-2);if(err.to===-1)drawCross(x,y,'#a72f2f',2);}
    if(state.mode==='screens'&&m.disagreements.includes(i)){ctx.strokeStyle='#b6872b';ctx.lineWidth=1.4;ctx.strokeRect(x+1,y+1,s-2,s-2);}
    if(i===state.selected){ctx.strokeStyle='#e69c32';ctx.lineWidth=2;ctx.strokeRect(x+1,y+1,s-2,s-2);}
  }
  ctx.strokeStyle='#7d8b7b';ctx.lineWidth=.55;ctx.beginPath();for(let c=0;c<=w;c++){ctx.moveTo(left+c*s+.5,top);ctx.lineTo(left+c*s+.5,top+h*s);}for(let r=0;r<=h;r++){ctx.moveTo(left,top+r*s+.5);ctx.lineTo(left+w*s,top+r*s+.5);}ctx.stroke();ctx.strokeStyle='#536655';ctx.lineWidth=1.35;ctx.beginPath();for(let c=0;c<=w;c+=5){ctx.moveTo(left+c*s+.5,top);ctx.lineTo(left+c*s+.5,top+h*s);}for(let r=0;r<=h;r+=5){ctx.moveTo(left,top+r*s+.5);ctx.lineTo(left+w*s,top+r*s+.5);}ctx.stroke();
  $('boardMeta').textContent=`${w} × ${h} клеток · ${state.positions.filter(Boolean).length} кадр(ов)${result?.base.status==='multiple'?' · несколько решений':''}`;$('zoomValue').textContent=s+' px';
}
function displayDiff(){
  const r=state.result,m=state.merged,list=$('diffList');list.replaceChildren();if(!r||!m){$('diffSummary').textContent='Список появится после проверки.';return;}
  if(r.status==='invalid-puzzle'){$('diffSummary').textContent='Уточните подсказки, чтобы сравнить разметку с решением.';return;}
  const targets=currentTargets()??[],actions=[];for(let i=0;i<targets.length;i++)if(m.coverage[i]&&m.observed[i]===0&&targets[i])actions.push({index:i,to:targets[i]});
  const adds=actions.filter(a=>a.to===1).length,empties=actions.length-adds;
  $('diffSummary').textContent=`Ошибки: ${r.diff.length} · закрасить: ${adds} · отметить пустыми: ${empties}${r.status==='conflict'&&!r.diff.length?' · есть совместный конфликт':''}`;
  const makeRow=(a,error)=>{const b=document.createElement('button');b.className='diff-row';const l=document.createElement('span');l.textContent=`Строка ${Math.floor(a.index/state.dimensions.w)+1}, столбец ${a.index%state.dimensions.w+1}`;const right=document.createElement(error?'strong':'span');right.textContent=a.to===1?'Закрасить':a.to===-1?'Отметить пустой':'Снять отметку для устранения конфликта';b.append(l,right);b.onclick=()=>selectCell(a.index,true);list.append(b);};
  for(const a of r.diff)makeRow(a,true);
  if(!r.diff.length){const p=document.createElement('p');p.className='muted';p.textContent=r.status==='consistent'?'Ошибок в отмеченных клетках нет.':'Ошибки отдельных клеток пока не подтверждены.';list.append(p);}
  for(const a of actions.slice(0,30))makeRow(a,false);
  if(actions.length>30){const b=document.createElement('button');b.className='button secondary';b.textContent=`Показать ещё ${actions.length-30} клеток`;b.onclick=()=>{b.remove();for(const a of actions.slice(30))makeRow(a,false);};list.append(b);}
}
function selectCell(i,scroll=false){state.selected=i;render();const g=state.geometry;if(i<0||!g)return;const r=Math.floor(i/g.w),c=i%g.w,v=state.merged.observed[i],t=currentTargets()?.[i]??0;const section=$('selection');section.hidden=false;section.replaceChildren();const title=document.createElement('strong');title.textContent=`Строка ${r+1}, столбец ${c+1}`;const info=document.createElement('span');info.textContent=`Снимок: ${labels[v]} · Решение: ${t?labels[t]:'не определено'}`;section.append(title,info);for(const [value,name] of [[1,'Закрашена'],[-1,'Пустая'],[0,'Не отмечена']]){const b=document.createElement('button');b.className='button secondary';b.textContent=name;b.disabled=state.busy||v===value;b.onclick=async()=>{state.merged.observed[i]=value;await runSolve();selectCell(i);};section.append(b);}if(scroll){const board=$('boardScroll');board.scrollLeft=Math.max(0,g.left+c*g.s-board.clientWidth/2);board.scrollTop=Math.max(0,g.top+r*g.s-board.clientHeight/2);}}
canvas.addEventListener('click',e=>{const g=state.geometry;if(!g)return;const rect=canvas.getBoundingClientRect();const c=Math.floor((e.clientX-rect.left-g.left)/g.s),r=Math.floor((e.clientY-rect.top-g.top)/g.s);if(c>=0&&c<g.w&&r>=0&&r<g.h)selectCell(r*g.w+c);});
function cluePreview(axis,index,line){
  if(!state.merged||!line)return null;
  const {w,h,side,top}=state.dimensions,n=axis==='row'?side:top,size=24,preview=document.createElement('canvas');preview.width=n*size;preview.height=size*2;preview.className='clue-preview';preview.title='Два экземпляра подсказки из склеенных скриншотов';
  const g=preview.getContext('2d');g.fillStyle='#eee';g.fillRect(0,0,preview.width,preview.height);
  for(let i=0;i<n;i++)for(let copy=0;copy<2;copy++){
    const [r,c]=axis==='row'?[index,copy?w+i:-n+i]:[copy?h+i:-n+i,index];
    const items=(state.merged.cells.get(`${r},${c}`)||[]).filter(a=>!a.occluded).sort((a,b)=>state.frames[b.frame].grid.x.pitch-state.frames[a.frame].grid.x.pitch);
    const a=items[0];if(!a)continue;const frame=state.frames[a.frame],grid=frame.grid;
    if(frame.source)g.drawImage(frame.source,grid.x.phase+a.c*grid.x.pitch,grid.y.phase+a.r*grid.y.pitch,grid.x.pitch,grid.y.pitch,i*size,copy*size,size,size);
  }
  return preview;
}
function formatClue(values){return values?.length?values.join(' '):'0';}
function parseClue(input,axis,index){
  const value=input.value.trim();
  if(!value||value==='0')return [];
  if(!/^\d+(?:[ ,]+\d+)*$/.test(value))throw Error(`${axis==='row'?'Строка':'Столбец'} ${index+1}: введите целые числа через пробел.`);
  const numbers=value.split(/[ ,]+/).map(Number);
  validateClueLine(numbers,axis,index);
  return numbers;
}
function clueList(axis){return axis==='row'?state.rows:state.cols;}
function ensureClueLists(){
  const {w,h}=state.dimensions;
  if(!state.rows)state.rows=Array.from({length:h},()=>({values:[],uncertain:true}));
  if(!state.cols)state.cols=Array.from({length:w},()=>({values:[],uncertain:true}));
  if(!state.merged)state.merged={cells:new Map(),observed:Array(w*h).fill(0),coverage:Array(w*h).fill(0),disagreements:[],occluded:[]};
}
function updateEditorCount(){
  const count=state.rows&&state.cols?[...state.rows,...state.cols].filter(line=>line.uncertain).length:state.dimensions.w+state.dimensions.h;
  $('clueReviewCount').textContent=count?`Осталось проверить ${count}`:'Все подсказки проверены';
  $('clueReviewCount').classList.toggle('good',count===0);
}
function commitClue(axis,index,values){
  ensureClueLists();
  const list=clueList(axis),previous=list[index];
  const changed=formatClue(previous.values)!==formatClue(values);
  list[index]={...previous,values,uncertain:false,confirmed:true};
  state.ocrChanges=(state.ocrChanges||[]).filter(change=>!(change.axis===axis&&change.line===index));
  return changed;
}
function refreshAfterClueSave(changed){
  if(changed){clearResult();status('solveStatus','Подсказки сохранены. Запустите проверку решения.');}
  updateClueCount();updateEditorCount();render();
  $('solve').disabled=state.busy||!state.rows;
}
function openClues(){
  if(!state.dimensions){try{state.dimensions=settings();}catch(e){status('solveStatus','Сначала загрузите скриншоты или отключите автоматический режим и задайте размеры.','bad');return;}}
  const {w,h}=state.dimensions;
  const populate=(id,list,count,axis)=>{
    const container=$(id);container.replaceChildren();
    for(let i=0;i<count;i++){
      const line=list?.[i],row=document.createElement('div');
      row.className='clue-input'+(line?.uncertain?' uncertain':'')+(line?.confirmed?' confirmed':'');
      const label=document.createElement('label'),input=document.createElement('input'),action=document.createElement('button');
      input.id=`clue-${axis}-${i}`;label.htmlFor=input.id;label.textContent=i+1;
      const description=`${axis==='row'?'Строка':'Столбец'} ${i+1}`;
      input.setAttribute('aria-label',description);input.value=formatClue(line?.values);input.dataset.index=i;input.dataset.axis=axis;input.placeholder='0';
      action.type='button';action.className='clue-save';
      const refreshAction=()=>{
        const saved=clueList(axis)?.[i],dirty=input.value.trim()!==formatClue(saved?.values);
        row.classList.toggle('uncertain',!!saved?.uncertain);
        row.classList.toggle('confirmed',!!saved?.confirmed&&!dirty);
        row.classList.toggle('dirty',dirty);
        action.hidden=!(dirty||saved?.uncertain||saved?.confirmed||!saved);
        action.disabled=!!saved?.confirmed&&!dirty;
        action.textContent=action.disabled?'✓ Сохранено':'Сохранить';
        action.setAttribute('aria-label',`${action.disabled?'Сохранено':'Сохранить'}: ${description}`);
      };
      const save=()=>{
        try{
          const values=parseClue(input,axis,i),changed=commitClue(axis,i,values);
          input.value=formatClue(values);row.classList.remove('bad');refreshAction();
          refreshAfterClueSave(changed);status('clueError',`${description} — сохранено.`,'good');
        }catch(error){row.classList.add('bad');status('clueError',error.message,'bad');}
      };
      input.addEventListener('input',()=>{row.classList.remove('bad');refreshAction();});
      input.addEventListener('keydown',event=>{if(event.key==='Enter'){event.preventDefault();save();}});
      action.addEventListener('click',save);row.append(label,input,action);
      if(line?.uncertain){const preview=cluePreview(axis,i,line);if(preview)row.append(preview);}
      container.append(row);refreshAction();
    }
  };
  populate('rowInputs',state.rows,h,'row');populate('colInputs',state.cols,w,'col');
  updateEditorCount();status('clueError','');$('clueDialog').showModal();
}
$('clueForm').addEventListener('submit',async e=>{
  if(e.submitter?.value!=='save')return;e.preventDefault();
  try{
    const hadClues=!!state.rows,edits=[];
    for(const input of $('clueForm').querySelectorAll('input[data-axis]')){
      const axis=input.dataset.axis,index=Number(input.dataset.index);
      const saved=clueList(axis)?.[index],values=parseClue(input,axis,index);
      if(!hadClues||!saved||formatClue(values)!==formatClue(saved.values))edits.push({axis,index,values});
    }
    let changed=!hadClues;
    for(const edit of edits)changed=commitClue(edit.axis,edit.index,edit.values)||changed;
    refreshAfterClueSave(changed);$('clueDialog').close();
    if(changed||!state.result)await runSolve();
  }catch(error){status('clueError',error.message,'bad');}
});
function download(name,url){const a=document.createElement('a');a.download=name;a.href=url;a.click();}
$('export').onclick=()=>{const r=state.result,m=state.merged;const target=currentTargets()??[];const pending=target.flatMap((v,i)=>v&&m.observed[i]===0?[{row:Math.floor(i/state.dimensions.w)+1,col:i%state.dimensions.w+1,value:v}]:[]);const data={dimensions:state.dimensions,rows:state.rows.map(x=>x.values),cols:state.cols.map(x=>x.values),observed:m.observed,coverage:m.coverage,disagreements:m.disagreements,occluded:m.occluded,solution:r?.model??null,definite:target,verification:r?.status??null,solutionStatus:r?.base.status??null,errors:r?.diff??[],pending};const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));download('nonogram-result.json',url);setTimeout(()=>URL.revokeObjectURL(url),2000);};
$('fit').onclick=()=>fitBoard(true);
$('download').onclick=()=>download(`nonogram-${state.mode}.png`,canvas.toDataURL());
$('files').addEventListener('change',e=>{setFiles(e.target.files);e.target.value='';});
$('dropzone').addEventListener('dragover',e=>{e.preventDefault();$('dropzone').classList.add('drag');});$('dropzone').addEventListener('dragleave',()=>$('dropzone').classList.remove('drag'));$('dropzone').addEventListener('drop',e=>{e.preventDefault();$('dropzone').classList.remove('drag');if(!state.busy)setFiles(e.dataTransfer.files);});
async function loadDemo(ids,folder,extension){if(state.busy)return;try{busy(true);status('importStatus','Загрузка примера…');const files=await Promise.all(ids.map(async id=>{const response=await fetch(`${folder}/${id}.${extension}`);if(!response.ok)throw Error('Файл примера недоступен.');return new File([await response.blob()],`Кадр ${id}.${extension}`,{type:'image/jpeg'});}));$('autoGeometry').checked=true;setFiles(files,true);busy(false);await runRecognition();}catch(e){busy(false);status('importStatus','Не удалось открыть пример. Загрузите изображения через кнопку выбора файлов.','bad');}}
$('demo').onclick=()=>loadDemo([37,40,41,45,46],'example','jpeg');
$('demoNew').onclick=()=>loadDemo(Array.from({length:10},(_,i)=>927123+i),'example-35x45','jpg');
$('autoGeometry').onchange=syncGeometry;
$('clearFiles').onclick=()=>{if(state.busy)return;for(const f of state.files)URL.revokeObjectURL(f.url);state.files=[];state.frames=[];state.positions=[];state.merged=null;state.rows=null;state.cols=null;state.dimensions=null;state.alignment=null;state.ocrChanges=[];clearResult();showDimensions(null);updateClueCount();render();displayFileList();$('calibration').hidden=true;busy(false);status('importStatus','Ожидаются скриншоты');status('solveStatus','Ожидаются подсказки');};
$('recognize').onclick=runRecognition;$('applyCalibration').onclick=manualCalibration;$('editClues').onclick=openClues;$('solve').onclick=()=>runSolve();$('zoom').oninput=render;document.querySelectorAll('.modes button').forEach(button=>button.onclick=()=>{state.mode=button.dataset.mode;document.querySelectorAll('.modes button').forEach(b=>b.classList.toggle('active',b===button));render();});syncGeometry();updateStats();
