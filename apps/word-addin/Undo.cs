using System;
using Office=Microsoft.Office.Core;
using Word=Microsoft.Office.Interop.Word;

namespace YCore {
    internal sealed partial class WordEngine {
        string undoName,undoLabel;
        void BeginGroup(Word.UndoRecord record,string label){
            var unique="YCore "+label+" "+Guid.NewGuid().ToString("N").Substring(0,12);
            record.StartCustomRecord(unique);
            undoName=unique;
            undoLabel=label;
        }
        // Only the first list item is eligible. Never search through user edits.
        void RequireOwnGroup(){
            Editable();
            var app=doc.Application;
            if(undoName!=null&&app.ActiveWindow.Hwnd==hwnd&&app.ActiveDocument==doc&&!app.UndoRecord.IsRecordingCustomRecord){
                var control=app.CommandBars["Standard"].FindControl(Id:128) as Office.CommandBarComboBox;
                if(control!=null&&control.Enabled&&control.ListCount>0&&control.get_List(1)==undoName)return;
            }
            throw new InvalidOperationException("最近操作并非此窗口的助手修改，或 Word 无法确认撤销记录。请查看 Word 撤销列表。");
        }
        object InspectUndo(){
            RequireOwnGroup();
            return new {token=undoName,label=undoLabel};
        }
        object UndoOwnGroup(string token){
            RequireOwnGroup();
            if(token!=undoName)throw new InvalidOperationException("待撤销的操作已变化，请重新确认。");
            undoName=null;
            targets.Clear();plan=null;objectId=null;
            bool verified=doc.Undo(1);
            return new {verified,label=undoLabel};
        }
    }
}
