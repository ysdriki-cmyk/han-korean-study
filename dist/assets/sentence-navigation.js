const number = value => Math.max(0, Math.floor(Number(value) || 0)).toLocaleString('ja-JP');
const collections = [
  {id:'core',label:'いつもの例文',unit:'枚'},
  {id:'extra',label:'追加の例文',unit:'枚'},
  {id:'conversation',label:'会話レッスン',unit:'レッスン'},
  {id:'variation',label:'一つの文を変形する',unit:'セット'},
  {id:'han-review',name:'han復習',label:'旅行で使った文を復習する',unit:'セット'},
];

export function renderSentenceNavigation({active='core',available=false,core=0,extra=0,conversation=0,variation=0,hanReview=0}={}) {
  const counts={core,extra,conversation,variation,'han-review':hanReview};
  const current=collections.find(item=>item.id===active)||collections[0];
  return `<details class="home-picker home-collection-picker" data-home-picker><summary aria-label="例文の種類を変更、現在 ${current.name||current.id}"><strong>${current.id==='core'?'基本':current.name||current.id}</strong></summary><div class="home-picker-options" role="group" aria-label="例文の種類">${collections.map(item=>{
    const count=number(counts[item.id]);
    return `<button type="button" class="header-collection" data-sentence-collection="${item.id}" aria-pressed="${current.id===item.id}" aria-label="${item.name||item.id} ${item.label}、${count}${item.unit}" title="${item.label}"${available&&Number(counts[item.id])>0?'':' disabled'}><strong>${item.id==='core'?'基本':item.name||item.id}</strong><span>${count}${item.unit}</span></button>`;
  }).join('')}</div></details>`;
}
