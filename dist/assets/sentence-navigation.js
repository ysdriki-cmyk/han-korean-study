const number = value => Math.max(0, Math.floor(Number(value) || 0)).toLocaleString('ja-JP');
const collections = [
  {id:'extra',label:'追加の例文',unit:'枚'},
  {id:'conversation',label:'会話レッスン',unit:'レッスン'},
  {id:'variation',label:'一つの文を変形する',unit:'セット'},
];

export function renderSentenceNavigation({active='',available=false,extra=0,conversation=0,variation=0}={}) {
  const counts={extra,conversation,variation};
  return collections.map(item=>{
    const count=number(counts[item.id]);
    return `<button type="button" class="header-collection" data-sentence-collection="${item.id}" aria-pressed="${active===item.id}" aria-label="${item.id} ${item.label}、${count}${item.unit}" title="${item.label}"${available&&Number(counts[item.id])>0?'':' disabled'}><strong>${item.id}</strong><span>${count}${item.unit}</span></button>`;
  }).join('');
}
