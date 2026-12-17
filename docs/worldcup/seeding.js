let seedOrder=null;

function firstRoundRows(order){
  const rows=[];
  for(let i=0;i<order.length;i+=2)rows.push(order.slice(i,i+2));
  return rows;
}
function reconcileSeeds(){
  if(!seedOrder)return;
  const available=new Set(entries.map(candidate=>candidate.id));
  const kept=seedOrder.filter(id=>available.delete(id));
  seedOrder=kept.concat([...available]);
}
function ensureSeeds(random=false){
  if(!seedOrder){
    const ids=entries.map(entry=>entry.id);
    seedOrder=random?shuffle(ids):ids;
    save();
  }
}
function renderSeeding(){
  const list=$('seedRows');
  list.replaceChildren();
  const lookup=new Map(entries.map(entry=>[entry.id,entry]));
  const options=document.createDocumentFragment();
  entries.forEach((entry,index)=>{
    options.append(new Option((index+1)+'. '+(entry.name.trim()||fallbackName(entry)),entry.id));
  });
  let slot=0;
  for(const [rowNumber,row] of firstRoundRows(seedOrder).entries()){
    const match=document.createElement('fieldset');
    const legend=document.createElement('legend');
    legend.textContent=row.length===1?'부전승':(rowNumber+1)+'번째 대결';
    match.append(legend);
    row.forEach((id,side)=>{
      const position=slot++;
      const block=document.createElement('label');
      const image=document.createElement('img');
      image.src=thumbnail(lookup.get(id));image.alt='';image.loading='lazy';
      const select=document.createElement('select');
      select.setAttribute('aria-label',legend.textContent+' '+(side===0?'왼쪽':'오른쪽')+' 후보');
      select.append(options.cloneNode(true));select.value=id;
      select.onchange=()=>{
        const other=seedOrder.indexOf(select.value);
        [seedOrder[position],seedOrder[other]]=[seedOrder[other],seedOrder[position]];
        entries=seedOrder.map(candidateId=>lookup.get(candidateId));
        renderList();
        save();renderSeeding();
        list.querySelectorAll('select')[position].focus();
      };
      block.append(image,select);match.append(block);
    });
    list.append(match);
  }
}
function setupSeeding(){
  $('openSeeds').onclick=()=>{
    ensureSeeds();
    renderSeeding();$('seedError').textContent='';$('seedDialog').showModal();
  };
  $('shuffleSeeds').onclick=()=>{
    const shuffled=shuffle(seedOrder);
    if(shuffled.every((id,i)=>id===seedOrder[i]))[shuffled[0],shuffled[1]]=[shuffled[1],shuffled[0]];
    seedOrder=shuffled;save();renderSeeding();
  };
  $('manualSeeds').onclick=()=>{
    seedOrder=entries.map(entry=>entry.id);
    save();renderSeeding();
  };
  $('seedStart').onclick=()=>{$('seedDialog').close();start();};
  $('seedPdf').onclick=()=>savePdf($('seedError'));
}

