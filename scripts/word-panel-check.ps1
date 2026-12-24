param([int]$WindowHandle,[string]$Mode)
$ErrorActionPreference='Stop'
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
$word=[Windows.Automation.AutomationElement]::FromHandle([IntPtr]$WindowHandle)
$condition=[Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty,'YCore')
$desc=[Windows.Automation.TreeScope]::Descendants
function Invoke-PanelButton{
    $elements=$word.FindAll($desc,$condition)
    foreach($item in $elements){
        if($item.Current.ControlType -eq [Windows.Automation.ControlType]::Button) {
            $item.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()
            return
        }
    }
    throw 'YCore ribbon button missing'
}
Invoke-PanelButton
$label=[Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty,([string][char]0x6d88+[char]0x606f))
for($i=0;$i -lt 10;$i++){
    Start-Sleep -Milliseconds 350
    $inputBox=$word.FindFirst($desc,$label)
    if($inputBox -and $inputBox.Current.ControlType -eq [Windows.Automation.ControlType]::Edit){
        Write-Output "WebView2 chat input found, width $($inputBox.Current.BoundingRectangle.Width)"
        function Find-Element($name){
            $filter=[Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty,$name)
            for($j=0;$j -lt 35;$j++){
                $x=$word.FindFirst($desc,$filter)
                if($x){return $x}
                Start-Sleep -Milliseconds 300
            }
            throw "Missing $name"
        }
        $null=Find-Element 'YCoreFixture'
        if($Mode -eq 'layout'){exit 0}
        if($Mode -eq 'reopen'){
            Invoke-PanelButton
            Start-Sleep -Milliseconds 450
            Invoke-PanelButton
            $null=Find-Element 'YCoreFixture'
            exit 0
        }
        # These fixtures intentionally exercise pre-write approval in their isolated WebView profile.
        if($Mode -in @('normal','conflict','paragraphs')){
            $settings=Find-Element '设置'
            $settings.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()
            (Find-Element '请求批准').GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()
            $settings.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()
            Start-Sleep -Milliseconds 250
        }
        $message=if($Mode -eq 'formatting'){'把正文设置为 13 磅，固定行距 20 磅，A4 纸，上边距 30 毫米。'}elseif($Mode -eq 'paragraphs'){'润色选中段落，保持段落结构'}elseif($Mode -eq 'doi'){'联网核对文档中 DOI 的注册信息'}elseif($Mode -like 'audit-*'){'检查正文格式'}else{'replace alpha with bravo'}
        $inputBox.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern).SetValue($message)
        Start-Sleep -Milliseconds 350
        (Find-Element '发送').GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()
        if($Mode -eq 'doi'){
            $accept=Find-Element '允许查询'
            Start-Sleep -Milliseconds 500
            $accept.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()
            $null=Find-Element 'Fixture complete'
            exit 0
        }
        if($Mode -eq 'audit-stop'){
            $timer=[System.Diagnostics.Stopwatch]::StartNew()
            $null=Find-Element '已停止后续操作。已执行的修改请在 Word 中检查。'
            Write-Output "Send to stop confirmation in $($timer.ElapsedMilliseconds) ms"
            exit 0
        }
        if($Mode -eq 'audit-done'){
            $null=Find-Element 'Fixture complete'
            exit 0
        }
        if($Mode -eq 'formatting'){
            $null=Find-Element '另存排版副本'
            $accept=Find-Element '仅本次直接排版'
        }else{
            $accept=Find-Element '应用修改'
        }
        if($Mode -eq 'paragraphs'){
            $middle=Find-Element '应用第 2 处'
            $middle.GetCurrentPattern([Windows.Automation.TogglePattern]::Pattern).Toggle()
            Start-Sleep -Milliseconds 300
        }
        Write-Output 'approve ready'
        Start-Sleep -Milliseconds 800
        $accept.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()
        if($Mode -eq 'conflict'){
            $null=Find-Element '此前写操作未成功确认，本轮禁止继续写入，请先检查 Word'
        }else{
            $null=Find-Element 'Fixture complete'
        }
        Start-Sleep -Milliseconds 400
        Invoke-PanelButton
        exit 0
    }
}
$word.FindAll($desc,[Windows.Automation.Condition]::TrueCondition) | Select-Object -Last 45 | ForEach-Object {"$($_.Current.ClassName) $($_.Current.Name) $($_.Current.ControlType.ProgrammaticName)"}
throw 'No chat input in task pane'
