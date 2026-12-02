export function applyEditMode(mode:'review'|'direct',name:string,properties:Record<string,unknown>,args:Record<string,unknown>,readOnly:boolean){
  if(readOnly)return;
  if(mode==='review'&&['word_set_page_margins','word_review_revisions','word_update_table_cells','word_insert_table'].includes(name))throw new Error('修订模式下此操作尚未验证可逐项拒绝；请保留现有修订，或切换“替我修改”后重试。');
  if('track_changes' in properties){args.track_changes=mode==='review';return}
  if(mode==='review'&&!['word_add_comment','word_save_document','word_export_pdf'].includes(name))throw new Error('此操作尚不支持可接受/拒绝的 Word 修订，本次未修改。请切换“替我修改”后重试。');
}
