importScripts('vision.js?v=2', 'templates.js?v=2', 'solver.js?v=2');
onmessage=({data})=>{
  try{
    const progress=(done,total)=>postMessage({type:'progress',done,total});
    const V=NonogramVision,S=Nonogram;
    if(data.action==='align'){
      const {frames,automatic,dim}=data;
      const result=automatic?V.autoStitch(frames,progress):V.stitch(frames,dim.w,dim.h,dim.side,dim.top,progress);
      postMessage({type:'result',result});
    }else if(data.action==='ocr'){
      const {merged,dim}=data;
      const clues=V.readClues(merged,dim.w,dim.h,dim.side,dim.top,DIGIT_TEMPLATES,progress);
      const result=S.repairClues(clues.rows,clues.cols);
      postMessage({type:'result',result});
    }
  }catch(error){postMessage({type:'error',message:error.message});}
};
