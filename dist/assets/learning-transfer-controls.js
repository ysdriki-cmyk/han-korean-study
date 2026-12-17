import {createLearningTransfer,receiveLearningTransfer,completeLearningTransfer,learningTransferAvailable,normalizeTransferKey,formatTransferKey,makeReceiverToken,transferURL} from './learning-transfer.js?v=20261217';

const RECEIVERS_KEY='han-hanja:transfer-receivers:v1';

/** Remove the secret before the application's ordinary hash navigation starts. */
export function takeLearningTransferLink() {
  if(!location.hash.startsWith('#transfer='))return '';
  const value=location.hash.slice(10);
  history.replaceState(history.state,'',`${location.pathname}${location.search}#home`);
  try {return decodeURIComponent(value);} catch {return value;}
}

export function createLearningTransferControls({snapshot,onIncoming}) {
  const $=selector=>document.querySelector(selector);
  let issued=null,busy=false,checking=null,qrSequence=0;
  const receivers=new Map();
  try {
    const saved=JSON.parse(sessionStorage.getItem(RECEIVERS_KEY)||'[]');
    if(Array.isArray(saved))for(const item of saved)if(item&&/^[a-f0-9]{64}$/.test(item.lookupHash)&&/^[A-Za-z0-9_-]{43}$/.test(item.receiverToken)&&Number(item.until)>Date.now())receivers.set(item.lookupHash,item);
  } catch { /* A fresh session can still receive after its own safe write succeeds. */ }
  function persistReceivers() {
    for(const [hash,item] of receivers)if(item.until<=Date.now())receivers.delete(hash);
    sessionStorage.setItem(RECEIVERS_KEY,JSON.stringify([...receivers.values()].slice(-8)));
  }
  function message(text,error=false) {
    const node=$('#learning-transfer-message');node.textContent=text;node.hidden=!text;node.classList.toggle('error',error);
  }
  function setBusy(value) {
    busy=value;$('#create-learning-transfer').disabled=value;$('#receive-learning-transfer').disabled=value;
    $('#learning-transfer-actions').setAttribute('aria-busy',String(value));
  }
  async function refresh() {
    if(checking)return checking;
    checking=(async()=>{
      const available=await learningTransferAvailable();
      $('#learning-transfer-unavailable').hidden=available;
      if(!busy){$('#create-learning-transfer').disabled=!available;$('#receive-learning-transfer').disabled=!available;}
      $('#retry-learning-transfer-completion').hidden=![...receivers.values()].some(item=>item.applied);
      return available;
    })().finally(()=>{checking=null;});
    return checking;
  }
  function updateExpiry() {
    if(!issued)return;
    const seconds=Math.max(0,Math.ceil((Date.parse(issued.expiresAt)-Date.now())/1000));
    $('#learning-transfer-expiry').textContent=seconds?`有効期限まで ${Math.floor(seconds/60)}分${String(seconds%60).padStart(2,'0')}秒`:'有効期限が切れました。もう一度キーを作成してください。';
    if(!seconds){issued=null;qrSequence++;$('#learning-transfer-key').textContent='';$('#learning-transfer-qr').hidden=true;$('#copy-learning-transfer-key').disabled=true;$('#copy-learning-transfer-link').disabled=true;}
  }
  async function drawQR(url) {
    const sequence=++qrSequence;
    try {
      const {default:qrcode}=await import('./vendor/qrcode-generator-2.0.4.js');
      if(sequence!==qrSequence||!issued)return;
      const qr=qrcode(0,'M');qr.addData(url,'Byte');qr.make();
      const canvas=$('#learning-transfer-qr'),context=canvas.getContext('2d'),count=qr.getModuleCount(),scale=5,pad=4;
      canvas.width=canvas.height=(count+pad*2)*scale;
      context.fillStyle='#fff';context.fillRect(0,0,canvas.width,canvas.height);context.fillStyle='#172d4d';
      for(let row=0;row<count;row++)for(let col=0;col<count;col++)if(qr.isDark(row,col))context.fillRect((col+pad)*scale,(row+pad)*scale,scale,scale);
      canvas.hidden=false;
    } catch {$('#learning-transfer-qr').hidden=true;}
  }
  async function create() {
    if(busy)return;setBusy(true);message('キーを作成しています…');
    try {
      issued=await createLearningTransfer(snapshot());
      $('#learning-transfer-issued').hidden=false;
      $('#learning-transfer-key').textContent=formatTransferKey(issued.key);
      $('#copy-learning-transfer-key').disabled=false;$('#copy-learning-transfer-link').disabled=false;
      updateExpiry();void drawQR(transferURL(issued.key,location.origin));message('');
    } catch(error){message(error.message||'キーを作成できませんでした。',true);}
    finally{setBusy(false);}
  }
  function readInput() {
    let value=$('#learning-transfer-input').value.trim();
    if(/^https?:\/\//i.test(value)){
      const url=new URL(value);
      if(url.origin!==location.origin||!url.hash.startsWith('#transfer='))throw new Error('このサイトの引き継ぎリンクを入力してください。');
      value=decodeURIComponent(url.hash.slice(10));
    }
    return normalizeTransferKey(value);
  }
  async function receive() {
    if(busy)return;
    let key;try {key=readInput();}catch(error){message(error.message,true);return;}
    setBusy(true);message('履歴を確認しています…');
    try {
      // Derive the lookup via the same client helper, then persist one receiver identity
      // before claiming. Keeping this identity makes a network retry safe.
      const {learningTransferLookupHash}=await import('./learning-transfer.js');
      const lookupHash=await learningTransferLookupHash(key);
      let receipt=receivers.get(lookupHash);
      if(receipt?.applied){await acknowledge(receipt);return;}
      if(!receipt)receipt={lookupHash,receiverToken:makeReceiverToken(),until:Date.now()+30*60*1000,applied:false};
      receivers.delete(lookupHash);receivers.set(lookupHash,receipt);
      try{persistReceivers();}catch{receivers.delete(lookupHash);throw new Error('このブラウザで引き継ぎ状態を保存できません。通常のブラウザで開いてください。');}
      const incoming=await receiveLearningTransfer(key,{receiverToken:receipt.receiverToken});
      receipt={...receipt,expiresAt:incoming.expiresAt,until:Date.parse(incoming.expiresAt)};receivers.set(lookupHash,receipt);persistReceivers();
      $('#learning-transfer-input').value='';message('');
      onIncoming(incoming.backup,{label:'引き継ぎキーの履歴',receipt});
    }catch(error){message(error.message||'履歴を取得できませんでした。',true);}
    finally{setBusy(false);}
  }
  async function acknowledge(receipt) {
    try {
      await completeLearningTransfer(receipt);
      receivers.delete(receipt.lookupHash);persistReceivers();
      $('#retry-learning-transfer-completion').hidden=![...receivers.values()].some(item=>item.applied);
      message('引き継ぎが完了しました。');
    } catch(error) {
      if(error.status===410){receivers.delete(receipt.lookupHash);try{persistReceivers();}catch{}$('#retry-learning-transfer-completion').hidden=![...receivers.values()].some(item=>item.applied);message('履歴は取り込み済みです。引き継ぎキーは利用できなくなりました。');return;}
      $('#retry-learning-transfer-completion').hidden=false;
      message('履歴は取り込み済みです。通信が戻ったら完了確認を再試行してください。',true);
    }
  }
  async function finishRestore(receipt) {
    if(!receipt)return;
    const applied={...receipt,applied:true};receivers.set(receipt.lookupHash,applied);
    try{persistReceivers();}catch{ /* The active learning data is already committed. */ }
    await acknowledge(applied);
  }
  async function retryCompletion() {
    if(busy)return;setBusy(true);
    try{for(const receipt of [...receivers.values()].filter(item=>item.applied))await acknowledge(receipt);}
    finally{setBusy(false);}
  }
  function openKey(key='') {
    $('#settings-backup').open=true;$('#learning-transfer-receive').hidden=false;
    try{$('#learning-transfer-input').value=key?formatTransferKey(key):'';}
    catch{$('#learning-transfer-input').value=key.slice(0,256);message('引き継ぎキーを確認してください。',true);}
    $('#learning-transfer-input').focus({preventScroll:false});void refresh();
  }
  async function copy(link=false) {
    if(!issued)return;updateExpiry();if(!issued)return;
    const value=link?transferURL(issued.key,location.origin):formatTransferKey(issued.key);
    try{await navigator.clipboard.writeText(value);message(link?'引き継ぎリンクをコピーしました。':'引き継ぎキーをコピーしました。');}
    catch{message('コピーできませんでした。表示されたキーを選択してコピーしてください。',true);}
  }
  $('#create-learning-transfer').addEventListener('click',()=>void create());
  $('#open-learning-transfer').addEventListener('click',()=>openKey());
  $('#receive-learning-transfer').addEventListener('click',()=>void receive());
  $('#learning-transfer-input').addEventListener('keydown',event=>{if(event.key==='Enter'){event.preventDefault();void receive();}});
  $('#copy-learning-transfer-key').addEventListener('click',()=>void copy());
  $('#copy-learning-transfer-link').addEventListener('click',()=>void copy(true));
  $('#retry-learning-transfer-completion').addEventListener('click',()=>void retryCompletion());
  setInterval(updateExpiry,1000);
  return {refresh,openKey,finishRestore};
}
