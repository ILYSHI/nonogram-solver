importScripts('solver.js?v=2');
onmessage=({data})=>{
  try {const result=Nonogram.check(data.rows,data.cols,data.observed,{ms:15000,progress:p=>postMessage({type:'progress',...p})});postMessage({type:'result',result});}
  catch(error){postMessage({type:'error',message:error.message});}
};
