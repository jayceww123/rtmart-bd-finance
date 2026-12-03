export const businesses = ['干仓','冷链','BD','VMI','代送','自提','三方配送','仓库租赁','设备租赁','供应链服务'];
export const types = ['实际','预算','季度预估'];
export const bdItems = businesses.slice(2);
export const groups = ['干仓','冷链','BD'];
export const key = r => [r.month,r.region,r.warehouse,r.business,r.type].join('\x1f');
export const n = value => value === '' || value == null ? null : Number(value);
export const rate = (a,b) => a == null || b == null || b === 0 ? null : 100*a/b;
export const moneyFields = ['revenue','cost','expense','boxes','orders','fulfilled'];
export const evidenceFields = ['source','basis','proof','conclusion','risk','pending','next'];
export const monthNow = () => new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit'}).format(new Date());
export const priorMonth = month => {
  const d = new Date(month+'-01T00:00:00Z');
  d.setUTCMonth(d.getUTCMonth()-1);
  return d.toISOString().slice(0,7);
};
export const groupFor = business => bdItems.includes(business) ? 'BD' : business;
export const uid = () => crypto.randomUUID();
export const empty = () => ({records:[],cases:[],mappings:[],plans:[],snapshots:[]});
export const validMonth = month => /^\d{4}-(0[1-9]|1[0-2])$/.test(month);
export function validateRecord(r) {
  if (!validMonth(r.month) || !r.region?.trim() || !r.warehouse?.trim() || [r.region,r.warehouse].some(v=>v.includes('\x1f')) || !businesses.includes(r.business) || !types.includes(r.type)) return '年月、区域、仓库、业务和数据类型必须有效';
  if (r.recordScope && (r.recordScope !== 'BD填报明细' || !bdItems.slice(1).includes(r.business))) return 'BD填报明细仅支持具体增值业务';
  if ([...moneyFields, 'reportedProfit'].some(field=>r[field]!=null && !Number.isFinite(r[field]))) return '数值字段格式无效';
  if (r.revenue==null) return '请填写收入，零收入请填 0';
  if (['boxes','orders','fulfilled'].some(field=>r[field]!=null && (!Number.isInteger(r[field]) || r[field]<0))) return '箱量及单量须为非负整数';
  if (r.fulfilled!=null && r.orders!=null && r.fulfilled>r.orders) return '履约单量超过应履约单量';
  return '';
}
export function totals(rows) {
  const fields = Object.fromEntries(moneyFields.map(f=>[f,rows.length && rows.every(r=>r[f]!=null) ? rows.reduce((s,r)=>s+r[f],0):null]));
  const {revenue,cost,expense,fulfilled,orders,boxes} = fields;
  const profits = rows.map(r => r.reportedProfit ?? (
    [r.revenue, r.cost, r.expense].some(v => v == null) ? null : r.revenue - r.cost - r.expense
  ));
  const profit = profits.length && profits.every(v => v != null) ? profits.reduce((s, v) => s + v, 0) : null;
  return {...fields,profit,margin:rate(profit,revenue),expenseRate:rate(expense,revenue),fulfillment:rate(fulfilled,orders),boxCost:boxes && cost!=null ? cost/boxes : null,count:rows.length};
}
export function sample() {
  const state = empty();
  const curves = {'干仓':[680,713,704,748,756,773,824],'冷链':[478,496,518,490,537,548,562],'代送':[145,158,171,193,186,207,219],'自提':[53,57,58,64,68,71,76]};
  for (let i=0;i<7;i++) for (const [business,curve] of Object.entries(curves)) for (const type of types) {
    const revenue=Math.round(curve[i]*10000*(type==='实际'?1:type==='预算'?(i===6?1.035:1.02):0.98));
    const cost=Math.round(revenue*({'干仓':.79,'冷链':i>=4?.95:.87,'代送':.66,'自提':.54}[business]));
    state.records.push({month:'2026-'+String(i+4).padStart(2,'0'),region:'华东',warehouse:'示例仓',type,business,revenue,cost,expense:Math.round(revenue*.075),boxes:Math.round(revenue/34),orders:Math.round(revenue/72),fulfilled:Math.round(revenue/72*.978),source:'演示数据',status:'待核实',basis:'人民币元，费用单列',demo:true});
  }
  state.cases=[
    {id:'demo-c1',month:'2026-10',business:'冷链',title:'共用车队与场地的成本归属',source:'WMS / 车队台账',basis:'车辆、线路、作业日期及使用量',risk:'冷链可能承担 BD 共用成本',pending:'请核实共用车辆趟次与装载量',next:'抽取同仓同月趟次，与代送和自提订单逐笔匹配',owner:'待指定',status:'待核实',demo:true},
    {id:'demo-c2',month:'2026-10',business:'BD',title:'内部结算划点及新客奖提成',source:'中台 / 历史手工账',basis:'合同服务项目、结算清单及提成计提凭证',risk:'内部收入归属与增量成本可能错配',pending:'确认划点对应的服务及提成承担方',next:'核对协议、客户清单及计提凭证',owner:'待指定',status:'待核实',demo:true},
    {id:'demo-c3',month:'2026-10',business:'代送',title:'海鼎、WMS 与中台单号匹配',source:'海鼎 / WMS / 中台',basis:'仓号、订单号、服务类型、月份',risk:'重复入账或跨月入账',pending:'确认订单主键与月末截点',next:'抽样核对来源并统计未匹配单据',owner:'待指定',status:'待核实',demo:true}
  ];
  state.mappings=[{id:'demo-m1',business:'代送',report:'物流增值服务',code:'待核实',source:'WMS / 中台',basis:'只归集有代送服务证据的订单',proof:'',status:'待核实',demo:true}];
  return state;
}
export function readCSV(text) {
  const rows=[]; let row=[], field='', quoted=false;
  for (let i=0;i<text.length;i++) {
    const c=text[i];
    if (quoted) {
      if(c==='"' && text[i+1]==='"') {field+='"';i++;}
      else if(c==='"') quoted=false;
      else field+=c;
    } else if(c==='"' && field==='') quoted=true;
    else if(c===',') {row.push(field);field='';}
    else if(c==='\n') {rows.push([...row,field.replace(/\r$/,'')]);row=[];field='';}
    else field+=c;
  }
  if(quoted) throw Error('CSV 双引号未闭合');
  if(row.length || field) rows.push([...row,field.replace(/\r$/,'')]);
  return rows;
}
export const columns = ['month','region','warehouse','business','type',...moneyFields,...evidenceFields,'status','recordScope','reportedProfit'];
export const headings = ['月份','区域','仓库','业务类型','数据类型','收入','成本','费用','箱量','应履约单量','实际履约单量','来源','口径','证据','当前结论','风险','待确认事项','下一步动作','状态','数据口径层级','管报税前利润'];
export function importRecords(text) {
  const [header,...lines] = readCSV(text.replace(/^\uFEFF/,''));
  if (!header) throw Error('CSV 没有表头');
  const indices = columns.map((k,i)=>header.findIndex(v=>[k,headings[i]].includes(v.trim())));
  if(indices.slice(0,6).includes(-1)) throw Error('CSV 至少需要月份、区域、仓库、业务类型、数据类型、收入');
  const seen = new Set();
  return lines.flatMap((values,i)=>{
    if(!values.some(v=>v.trim())) return [];
    const r=Object.fromEntries(columns.map((k,j)=>[k,(values[indices[j]]??'').trim()]));
    for (const k of [...moneyFields,'reportedProfit']) r[k]=n(r[k]);
    const issue=validateRecord(r);
    if(issue) throw Error('第 '+(i+2)+' 行：'+issue);
    if(seen.has(key(r))) throw Error('第 '+(i+2)+' 行：同一月份、仓库、业务和数据类型重复');
    seen.add(key(r));
    r.status = r.status==='已核实' && r.source && r.basis && r.proof ? '已核实' : '待核实';
    return [r];
  });
}
export function allocate(pool, coldQty, bdQty, shift=0) {
  const shifted=bdQty*(1+shift/100);
  const total=coldQty+shifted;
  if(![pool,coldQty,shifted].every(Number.isFinite) || pool<0 || coldQty<0 || shifted<0 || total<=0) return null;
  const bd = Math.round(pool*shifted/total*100)/100;
  return {bd,cold:Math.round((pool-bd)*100)/100,bdShare:shifted/total*100};
}
