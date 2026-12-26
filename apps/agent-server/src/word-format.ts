import {Type} from '@sinclair/typebox';
const optionalNumber=Type.Optional(Type.Number({minimum:0,maximum:200}));
const choice=(values:string[],description:string)=>Type.Optional(Type.Union(values.map(s=>Type.Literal(s)),{description}));
export const fontProps={
  color:Type.Optional(Type.String({pattern:'^(#[0-9A-Fa-f]{6}|auto)$',description:'文字颜色 #RRGGBB，纯黑用 #000000，auto 是自动色'})),
  italic:Type.Optional(Type.Boolean({description:'斜体'})),
  underline:choice(['none','single','double','words','dotted','dash','thick','wave'],'下划线'),
  strike:choice(['none','single','double'],'删除线'),
  script:choice(['normal','super','sub'],'正常、上标、下标'),
  highlight:choice(['none','black','blue','cyan','green','magenta','red','yellow','white','darkBlue','darkCyan','darkGreen','darkMagenta','darkRed','darkYellow','darkGray','lightGray'],'Word 文本突出显示，none 清除')
};
export const fontRule=Type.Object(fontProps,{additionalProperties:false,minProperties:1});
const style=Type.Object({
  ...fontProps,
  builtin:Type.Optional(Type.Boolean({description:'仅限 heading1/2/3。套用对应 Word 内置标题样式。需要自动章节页眉时对一级标题启用。'})),
  east:Type.Optional(Type.String({description:'中文字体'})),latin:Type.Optional(Type.String({description:'西文字体'})),
  size:optionalNumber,bold:Type.Optional(Type.Boolean()),spacing:optionalNumber,
  align:Type.Optional(Type.Union(['left','center','right','justify'].map(s=>Type.Literal(s)))),
  line:Type.Optional(Type.Union(['single','1.5','double','exact'].map(s=>Type.Literal(s)))),
  linePt:optionalNumber,indentChars:optionalNumber,pageBreak:Type.Optional(Type.Boolean()),before:optionalNumber,after:optionalNumber,
},{additionalProperties:false,minProperties:1});
const page=Type.Object(Object.fromEntries(['top','bottom','left','right','width','height','header','footer','gutter'].map(k=>[k,Type.Optional(Type.Number(k==='width'||k==='height'?{minimum:50,maximum:558}:{minimum:0,maximum:150}))])),{additionalProperties:false,minProperties:1});
export const formatRules=Type.Object({
  allText:Type.Optional(Type.Object(fontProps,{additionalProperties:false,minProperties:1,description:'主文档全文，包括标题、正文、表格、题注、文献。统一黑色用 allText.color=#000000。排除页眉页脚、脚注和文本框。'})),
  running:Type.Optional(Type.Object({
    firstSection:Type.Optional(Type.Integer({minimum:1,description:'开始添加页眉页脚的节号，多节时必填，跳过独立封面节'})),
    bodySection:Type.Optional(Type.Integer({minimum:1,description:'正文起始节号，多节时必填，之前的前置节用大写罗马数字，正文重新从1起编'})),
    header:Type.Optional(Type.String({description:'固定页眉文本，已有内容时保留并报告',maxLength:160})),
    chapter:Type.Optional(Type.Boolean({description:'右侧一级标题 STYLEREF 域'})),
    rule:Type.Optional(Type.Boolean({description:'页眉底部横线'})),
    pageNumber:Type.Optional(Type.Boolean({description:'居中小五号 Times New Roman PAGE 域'})),
    restart:Type.Optional(Type.Boolean({description:'首节从 1 开始'}))
  },{additionalProperties:false,minProperties:1})),
  page:Type.Optional(page),body:Type.Optional(style),heading1:Type.Optional(style),heading2:Type.Optional(style),
  heading3:Type.Optional(style),caption:Type.Optional(style),reference:Type.Optional(style),
},{additionalProperties:false,minProperties:1});
export const paragraphGroup=Type.Object({
  role:Type.Union(['body','heading1','heading2','heading3','caption','reference'].map(x=>Type.Literal(x))),
  ids:Type.Array(Type.Integer({minimum:1}),{minItems:1,maxItems:1000,description:'word_blocks 返回的段落编号，按上下文选择，省略的段落不修改'}),
},{additionalProperties:false});
export const auditRules=Type.Object({...formatRules.properties,
  groups:Type.Optional(Type.Array(paragraphGroup,{minItems:1,maxItems:6})),
  unverified:Type.Optional(Type.Array(Type.String({minLength:1,maxLength:100}),{maxItems:40,description:'逐条列出用户或附件要求中没有可用字段、没有覆盖对应范围或者无法确认的项目和原因。不可遗漏。'}))
},{additionalProperties:false,minProperties:1});
const names:Record<string,string>={allText:'主文档全文（含表格）',selection:'选中文字',color:'字体颜色',italic:'斜体',underline:'下划线',strike:'删除线',script:'上下标',highlight:'突出显示',
  auto:'自动色',none:'无',single:'单线',double:'双线',words:'仅字词',dotted:'点线',dash:'虚线',thick:'粗线',wave:'波浪线',normal:'正常',super:'上标',sub:'下标',
  black:'黑色',blue:'蓝色',cyan:'青色',green:'绿色',magenta:'洋红色',red:'红色',yellow:'黄色',white:'白色',darkBlue:'深蓝色',darkCyan:'深青色',darkGreen:'深绿色',darkMagenta:'深洋红色',darkRed:'深红色',darkYellow:'深黄色',darkGray:'深灰色',lightGray:'浅灰色',
  firstSection:'起始节',bodySection:'正文起始节',running:'页眉页脚',header:'页眉',chapter:'章节名',rule:'横线',pageNumber:'居中页码',restart:'首页从 1 开始',page:'页面（毫米）',body:'正文',heading1:'一级标题',heading2:'二级标题',heading3:'三级标题',caption:'题注',reference:'文献',
  builtin:'套用内置标题样式',east:'中文',latin:'西文',size:'字号（磅）',bold:'加粗',spacing:'字间距',align:'对齐',line:'行距',linePt:'固定磅值',indentChars:'缩进字符',before:'段前',after:'段后',pageBreak:'段前分页',
  width:'宽',height:'高',top:'上',bottom:'下',left:'左',right:'右',footer:'页脚距离',gutter:'装订线',exact:'固定',justify:'两端',center:'居中',true:'是',false:'否'};
export function formatSummary(rules:Record<string,object>,changes:Record<string,number>){
  return Object.entries(rules).map(([k,rule])=>names[k]+' · '+(changes[k]??'未统计')+(k==='page'||k==='running'?' 节':k==='selection'?' 个范围':' 段')+'\n'+
    Object.entries(rule).map(([field,value])=>names[field]+' '+(field==='line'&&value==='single'?'单倍':field==='line'&&value==='double'?'双倍':field==='color'&&value==='#000000'?'黑色 #000000':names[String(value)]??value)).join('，')).join('\n\n');
}

// Independent of the model's summary. Never count an absent category as a match.
const unsupported=/字符缩放|字符比例|字体缩放|字符位置|字符提升|字符降低|双行合一|着重号|拼音指南|带圈字符|艺术字|(?:文字|字体|字符)?阴影|发光效果|文字效果|文字轮廓|字距调整|字体间距缩放|字符宽度|阴影效果|文本效果|空心字|浮雕|阴文|阳文|小型大写字母|全部大写字母|隐藏文字|下划线颜色|文字底纹|段落底纹|段落边框|孤行控制|段中不分页|与下段同页|与下段保持同页|文档网格|对齐到网格|对齐网格|分栏|制表位|悬挂缩进|装订线位置|页码字体颜色|脚注格式|尾注格式|自动断字|镜像页边距|对称页边距|页眉字体颜色|页脚字体颜色|文字方向|kerning|small caps/gi;
const requested:[RegExp,string][]=[
  [/字体颜色|文字颜色|字色|黑色|纯黑|#[\da-f]{6}/i,'color'],[/斜体/,'italic'],[/下划线(?!颜色)/,'underline'],[/删除线/,'strike'],[/上标|下标/,'script'],[/突出显示|高亮/,'highlight'],
  [/行距/,'line'],[/首行缩进/,'indentChars'],[/段前\s*\d/,'before'],[/段后\s*\d/,'after'],[/字间距|字符间距/,'spacing'],[/字号|[小一二三四五六七八]号/,'size'],[/加粗/,'bold']
];
type Rules=Record<string,Record<string,unknown>>;
export class FormatCoverage {
  private fields=new Set<string>();
  private checked=new Map<string,Set<string>>();
  private notes=new Set<string>();
  private attempted=false;
  private issues=new Map<string,number>();
  private template?:Rules;
  constructor(private source:string,expected=false,template?:Rules,skipped:string[]=[]){
    for(const item of skipped)this.notes.add("模板未核验："+item);
    this.attempted=expected;
    this.template=template;
    if(template)this.notes.add('DOCX 样式仅取首节与各类代表段，主题色及其他段落未逐一比对');
  }
  readback(remaining?:Record<string,number>,copy=false){
    if(!remaining)return;
    for(const [key,count] of Object.entries(remaining)){
      const label=(copy?'副本':'')+(names[key]??key);
      if(count>0)this.issues.set(label,count);else this.issues.delete(label);
    }
  }
  audit(rules:Rules,result:any,extra:string[]=[]){
    this.attempted=true;
    this.readback(result.differences);
    for(const item of extra)this.notes.add(item.replace(/[\r\n]/g,' ').slice(0,100));
    for(const key of Object.keys(rules)){
      if(result.unmatched?.includes(key)){
        this.notes.add((names[key]??key)+'未找到匹配段落');
        continue;
      }
      const fields=Object.keys(rules[key]);
      for(const field of fields)this.fields.add(field);
      this.checked.set(key,new Set([...(this.checked.get(key)??[]),...fields]));
    }
    return this.limits();
  }
  limits(){
    const notes=new Set(this.notes);
    for(const item of this.source.match(unsupported)??[])notes.add(item+'（排版工具暂不支持）');
    for(const [pattern,key] of requested)if(pattern.test(this.source)&&!this.fields.has(key))notes.add(names[key]+'未纳入核验');
    if(this.checked.size&&this.fields.has('color')&&/统一|全文|整篇|全部/.test(this.source)&&
      !this.checked.get('allText')?.has('color')&&!this.checked.has('selection'))notes.add('未核验主文档全文的统一字色');
    for(const [scope,rule] of Object.entries(this.template??{})){
      const missing=Object.keys(rule).filter(key=>!this.checked.get(scope)?.has(key)&&!this.checked.get('allText')?.has(key));
      if(missing.length)notes.add((names[scope]??scope)+'未比对模板属性：'+missing.map(k=>names[k]??k).join('、'));
    }
    return [...notes];
  }
  get active(){return this.attempted}
  get verdict(){
    if(!this.checked.size)return '未取得可核验的排版结果';
    return this.issues.size?'差异情况见下方核验范围':'本次已核验项未发现差异';
  }
  report(){
    if(!this.attempted)return '';
    const limits=this.limits();
    const differences=[...this.issues].map(([name,n])=>name+' '+n).join('，');
    return '\n\n**排版核验范围**  '+[...this.checked].map(([scope,fields])=>(names[scope]??scope)+'（'+[...fields].map(k=>names[k]??k).join('、')+'）').join('；')+(this.checked.size?'。':'未核验任何格式属性。')+
      (differences?'\n\n**检测到差异的范围**  '+differences+'。':'')+
      (limits.length?'\n\n**未支持或未核验**  '+limits.join('；')+'。':'')+
      '\n\n差异统计只涵盖上述已检查项目。主文档字体检查不含页眉页脚、脚注、尾注及文本框。';
  }
}
