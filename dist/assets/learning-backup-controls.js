import {createLearningBackup,parseLearningBackup,stringifyLearningBackup,summarizeLearningBackup,prepareLearningRestore,applyLearningRestore,undoLearningRestore,hasLearningRestoreUndo,MAX_BACKUP_BYTES} from './learning-backup.js?v=20261217';
import {createLearningTransferControls} from './learning-transfer-controls.js?v=20261217';

/** JSON files stay local. Key transfer uploads encrypted whitelisted data only. */
export function createLearningBackupControls({storage,onRestored,stopSpeech}) {
  const $=selector=>document.querySelector(selector),dialog=$('#learning-restore-dialog');
  const fileInput=$('#learning-backup-file');
  let incoming=null,current=null,plan=null,transferReceipt=null,readSequence=0;
  const count=value=>Number(value||0).toLocaleString('ja-JP');
  const snapshot=()=>createLearningBackup(storage,{origin:location.origin});
  const transfer=createLearningTransferControls({snapshot,onIncoming:openPreview});
  function message(text,error=false) {
    const node=$('#backup-message');node.textContent=text;node.hidden=!text;node.classList.toggle('error',error);
  }
  function failure(error) {return error instanceof Error?error.message:'履歴を読み込めませんでした。';}
  function refresh() {
    try {
      const summary=summarizeLearningBackup(snapshot());
      $('#backup-current-count').textContent=`この端末：${count(summary.recordCount)}枚の記録`;
      $('#undo-learning-restore').hidden=!hasLearningRestoreUndo(storage);
      void transfer.refresh();
    } catch(error) {message(failure(error),true);}
  }
  function exportFile() {
    try {
      const text=stringifyLearningBackup(snapshot());
      const blob=new Blob([text],{type:'application/json;charset=utf-8'}),url=URL.createObjectURL(blob);
      const date=new Date(),pad=value=>String(value).padStart(2,'0');
      const stamp=`${date.getFullYear()}${pad(date.getMonth()+1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
      const anchor=document.createElement('a');anchor.href=url;anchor.download=`han-study-history-${stamp}.json`;
      document.body.append(anchor);anchor.click();anchor.remove();
      setTimeout(()=>URL.revokeObjectURL(url),60000);
      message('バックアップファイルを作成しました。保存したファイルを新しい端末へ移してください。');
    } catch(error) {message(failure(error),true);}
  }
  function preview() {
    if(!incoming||!current)return;
    const error=$('#learning-restore-error');error.hidden=true;error.textContent='';
    try {
      const strategy=$('input[name="learning-restore-strategy"]:checked').value;
      plan=prepareLearningRestore(current,incoming,{strategy,includeSettings:$('#learning-restore-settings').checked});
      const {summary}=plan;
      $('#learning-restore-current').textContent=`${count(summary.currentCount)}枚`;
      $('#learning-restore-incoming').textContent=`${count(summary.incomingCount)}枚`;
      $('#learning-restore-result').textContent=`取り込み後：${count(summary.recordCount)}枚の記録（追加 ${count(summary.added)}枚・更新 ${count(summary.updated)}枚）`;
      $('#learning-restore-warnings').textContent=(summary.warnings||[]).join('\n');
      $('#learning-restore-warnings').hidden=!summary.warnings?.length;
      $('#learning-restore-empty').hidden=!summary.clearsAllRecords;
      $('#apply-learning-restore').disabled=Boolean(summary.clearsAllRecords&&!$('#learning-restore-empty-confirm').checked);
    } catch(error) {
      plan=null;$('#apply-learning-restore').disabled=true;
      $('#learning-restore-error').textContent=failure(error);$('#learning-restore-error').hidden=false;
    }
  }
  function openPreview(backup,{label,receipt=null}) {
    stopSpeech();incoming=backup;current=snapshot();transferReceipt=receipt;
    $('#learning-restore-file').textContent=label;
    const exported=new Date(incoming.exportedAt);
    $('#learning-restore-date').textContent=Number.isFinite(exported.getTime())?`書き出し：${exported.toLocaleString('ja-JP')}`:'';
    $('input[name="learning-restore-strategy"][value="merge"]').checked=true;
    $('#learning-restore-settings').checked=true;$('#learning-restore-empty-confirm').checked=false;
    preview();dialog.showModal();$('#cancel-learning-restore').focus({preventScroll:true});
  }
  async function readFile() {
    const file=fileInput.files?.[0],sequence=++readSequence;fileInput.value='';
    if(!file)return;
    message('');stopSpeech();
    try {
      if(file.size>MAX_BACKUP_BYTES)throw new Error('ファイルが大きすぎます。10MB以下の履歴ファイルを選んでください。');
      const text=await file.text();
      if(sequence!==readSequence)return;
      openPreview(parseLearningBackup(text),{label:file.name});
    } catch(error) {incoming=null;current=null;plan=null;message(failure(error),true);}
  }
  function commit() {
    if(!plan||$('#apply-learning-restore').disabled)return;
    plan.allowEmptyReplace=$('#learning-restore-empty-confirm').checked;
    try {applyLearningRestore(storage,plan);}
    catch(error) {$('#learning-restore-error').textContent=failure(error);$('#learning-restore-error').hidden=false;return;}
    const receipt=transferReceipt;
    if(receipt)void transfer.finishRestore(receipt);
    dialog.close();message('');refresh();onRestored('restore');
  }
  function undo() {
    try {undoLearningRestore(storage);}
    catch(error) {message(failure(error),true);refresh();return;}
    message('');refresh();onRestored('undo');
  }
  $('#export-learning-backup').addEventListener('click',exportFile);
  $('#import-learning-backup').addEventListener('click',()=>{message('');fileInput.click();});
  fileInput.addEventListener('change',readFile);
  $('#apply-learning-restore').addEventListener('click',commit);
  $('#undo-learning-restore').addEventListener('click',undo);
  $('#cancel-learning-restore').addEventListener('click',()=>dialog.close());
  $('#close-learning-restore').addEventListener('click',()=>dialog.close());
  dialog.addEventListener('change',preview);
  dialog.addEventListener('close',()=>{incoming=null;current=null;plan=null;transferReceipt=null;});
  return {refresh,openTransferKey:transfer.openKey};
}
