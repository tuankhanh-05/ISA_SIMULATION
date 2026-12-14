import express from 'express';
import { createRequire } from 'node:module';
import os from 'node:os';
import dotenv from 'dotenv';
dotenv.config();
const require = createRequire(import.meta.url);
const Nodes7 = require('nodes7');
const app = express();
app.use(express.json({ limit: '256kb' }));
const PORT = Number(process.env.GATEWAY_PORT || 3001);
const HOST = process.env.GATEWAY_HOST || '127.0.0.1';
let plc = null, connected = false, connecting = false, busy = false;
let plcQueue = Promise.resolve();
function enqueuePlc(task) {
  const operation = plcQueue.then(task, task);
  plcQueue = operation.catch(() => {});
  return operation;
}
let lastError = null, lastReadAt = null, latestValues = {};
const dynamicTranslations = Object.create(null);
const deployedTags = new Map(); // alias -> validated, deployed device tag
const snapshot = () => ({ connected, connecting, host:process.env.PLC_HOST || '', port:Number(process.env.PLC_PORT||102), rack:Number(process.env.PLC_RACK||0), slot:Number(process.env.PLC_SLOT||1), lastError, lastReadAt, values:latestValues, deployedTagCount:deployedTags.size });
function connect(host) {
  return new Promise((resolve,reject) => {
    if (connecting) return reject(new Error('Đang có yêu cầu kết nối.'));
    if (connected) return resolve();
    connecting = true; lastError = null;
    const client = new Nodes7();
    client.initiateConnection({ host, port:Number(process.env.PLC_PORT||102), rack:Number(process.env.PLC_RACK||0), slot:Number(process.env.PLC_SLOT||1), timeout:5000 }, err => {
      connecting = false;
      if (err) { lastError=String(err.message||err); try { client.dropConnection(()=>{}); } catch {} reject(new Error(lastError)); return; }
      plc=client; connected=true;
      client.setTranslationCB(name => dynamicTranslations[name]);
      // Only deployed device aliases are registered for reads/writes.
      // This keeps unrelated tags out of the PLC command read cycle.
      resolve();
    });
  });
}
function readItems(names) {
  return enqueuePlc(() => new Promise((resolve,reject) => {
    if (!connected || !plc) return reject(new Error('PLC chưa kết nối.'));
    const uniqueNames=[...new Set(names)];
    if (!uniqueNames.length) return resolve({});
    // NodeS7 groups nearby addresses into optimized S7 requests. Keep one
    // readAllItems call for up to 150 aliases per batch.
    plc.addItems(uniqueNames);
    busy=true;
    plc.readAllItems((bad,values) => {
      busy=false;
      try { if (typeof plc.removeItems === 'function') plc.removeItems(uniqueNames); } catch {}
      // nodes7 reports one group-level BAD flag when ANY item has bad quality.
      // Do not discard the other valid values: doing so prevents every device in
      // a 100-150 tag batch from receiving commands because of one bad address.
      const normalizedValues={...(values||{})};
      // Siemens TIME is a signed 32-bit millisecond value (DINT on the S7 wire).
      // Convert it to seconds for the simulator's elapsed-time/setpoint model.
      for (const alias of uniqueNames) {
        const tag=deployedTags.get(alias);
        if (tag?.type==='TIME' && normalizedValues[alias]!==undefined && normalizedValues[alias]!==null)
          normalizedValues[alias]=Number(normalizedValues[alias])/1000;
      }
      latestValues={...latestValues,...normalizedValues};
      lastReadAt=new Date().toISOString();
      if (bad) lastError='Một hoặc nhiều tag trong nhóm đọc có quality BAD; các giá trị đọc được vẫn được trả về.';
      else lastError=null;
      resolve({ values: normalizedValues, badQuality: Boolean(bad) });
    });
  }));
}
function validateWriteValue(tag,value) {
  if(tag.type==='BOOL'&&typeof value!=='boolean') throw new Error(`${tag.key}: BOOL chỉ nhận true/false.`);
  if(tag.type==='REAL'&&(typeof value!=='number'||!Number.isFinite(value)||Math.abs(value)>3.4e38)) throw new Error(`${tag.key}: REAL không hợp lệ.`);
  if(tag.type==='INT'&&(!Number.isInteger(value)||value < -32768||value>32767)) throw new Error(`${tag.key}: INT phải nằm trong -32768..32767.`);
  if(tag.type==='DINT'&&(!Number.isInteger(value)||value < -2147483648||value>2147483647)) throw new Error(`${tag.key}: DINT không hợp lệ.`);
  if(tag.type==='TIME'&&(!Number.isFinite(value)||value < 0||value > 2147483.647)) throw new Error(`${tag.key}: TIME phải là số giây trong khoảng 0..2147483.647.`);
}
function writeAliases(items) {
  return enqueuePlc(() => new Promise((resolve,reject)=>{
    if(!connected||!plc)return reject(new Error('PLC chưa kết nối.'));
    if(!items.length)return resolve({written:0});
    if(items.length>150)return reject(new Error('Mỗi nhóm ghi tối đa 150 tag.'));
    const aliases=items.map(x=>x.alias);
    const values=items.map(x=>{
      const tag=deployedTags.get(x.alias);
      return tag?.type==='TIME' ? Math.round(Number(x.value)*1000) : x.value;
    });
    plc.addItems(aliases); busy=true;
    const immediate=plc.writeItems(aliases,values,err=>{
      busy=false;
      try{if(typeof plc.removeItems==='function')plc.removeItems(aliases);}catch{}
      if(err){lastError='Ghi nhóm feedback PLC thất bại hoặc có tag quality không tốt.';reject(new Error(lastError));}
      else{lastError=null;resolve({written:items.length,writtenAt:new Date().toISOString()});}
    });
    if(immediate!==0){busy=false;try{if(typeof plc.removeItems==='function')plc.removeItems(aliases);}catch{}reject(new Error('Driver đang bận; nhóm ghi chưa được gửi.'));}
  }));
}

function validateTag(tag) {
  if (!tag || typeof tag.key!=='string' || !/^[a-zA-Z][a-zA-Z0-9_]{0,50}$/.test(tag.key)) throw new Error('Tag key không hợp lệ.');
  if (!['BOOL','REAL','INT','DINT','TIME'].includes(tag.type)) throw new Error(`Kiểu dữ liệu ${tag.type} không hỗ trợ.`);
  if (!['read','write'].includes(tag.direction)) throw new Error('Quyền truy cập không hợp lệ.');
  const address=String(tag.address||'').toUpperCase().replace(/\s/g,'');
  const match=address.match(/^DB(\d+),(X\d+\.\d+|REAL\d+|INT\d+|DINT\d+)$/);
  if (!match || Number(match[1])<1) throw new Error(`Địa chỉ ${address||'(trống)'} không hợp lệ. Dùng DBn,Xbyte.bit / REALbyte / INTbyte / DINTbyte (TIME dùng vùng DINT).`);
  const area=match[2];
  // S7 TIME is stored as a 32-bit signed millisecond value; nodes7 addresses it as DINT.
  const compatible=(tag.type==='BOOL'&&/^X/.test(area))||(tag.type==='REAL'&&/^REAL/.test(area))||(tag.type==='INT'&&/^INT/.test(area))||((tag.type==='DINT'||tag.type==='TIME')&&/^DINT/.test(area));
  if (!compatible) throw new Error(`Địa chỉ ${address} không khớp kiểu ${tag.type}.`);
  if (tag.type==='BOOL' && (Number(area.split('.')[1])>7 || !Number.isInteger(Number(area.split('.')[0].slice(1))))) throw new Error('Bit BOOL phải có dạng Xbyte.bit, bit từ 0 đến 7.');
  return address;
}
function aliasFor(deviceId,key){return `d_${String(deviceId).replace(/[^a-zA-Z0-9_]/g,'_')}_${key}`;}
function sameTagRequest(deviceId, inputTag) {
  if (!inputTag || typeof inputTag.key!=='string') throw new Error('Tag không hợp lệ. Hãy Deploy project lại.');
  const alias=aliasFor(deviceId,inputTag.key);
  const deployed=deployedTags.get(alias);
  if (!deployed) throw new Error(`Tag ${deviceId}.${inputTag.key} chưa được Deploy. Hãy nhấn Deploy PLC Tags.`);
  const address=validateTag(inputTag);
  if (address!==deployed.address || inputTag.type!==deployed.type || inputTag.direction!==deployed.direction) throw new Error(`Cấu hình ${deviceId}.${inputTag.key} khác cấu hình đã Deploy. Hãy Deploy lại.`);
  return {alias,tag:deployed};
}
function writeAlias(alias,value,type){
  const tag=[...deployedTags.values()].find(x=>x.alias===alias);
  if(!tag)return Promise.reject(new Error(`Tag ${alias} chưa được Deploy.`));
  try{validateWriteValue(tag,value);}catch(e){return Promise.reject(e);}
  return writeAliases([{alias,value}]).then(result=>({alias,value,...result}));
}

function publicTagMap(){
  return [...deployedTags.values()].map(tag=>({name:`${tag.deviceId}.${tag.key}`,deviceId:tag.deviceId,key:tag.key,address:tag.address,type:tag.type,access:tag.direction,direction:tag.direction,flow:tag.direction==='read'?'PLC -> Web':'Web -> PLC',scope:'device'}));
}
app.get('/api/health',(_req,res)=>res.json({ok:true,service:'industrial-sim-s7-gateway',host:os.hostname(),stage:'5.3'}));
app.get('/api/plc/status',(_req,res)=>res.json(snapshot()));
app.get('/api/plc/tag-map',(_req,res)=>res.json({ok:true,tags:publicTagMap()}));
app.get('/api/plc/deployed-tags',(_req,res)=>res.json({ok:true,count:deployedTags.size,tags:publicTagMap().filter(t=>t.scope==='device')}));
app.post('/api/plc/deploy', (req,res)=>{
  try {
    const devices=req.body?.devices;
    if(!Array.isArray(devices)||devices.length>200) throw new Error('Danh sách thiết bị không hợp lệ (tối đa 200 thiết bị).');
    const next=new Map(); const seenAddresses=new Map(); let skipped=0;
    for(const device of devices){
      const deviceId=String(device?.id||'');
      if(!/^[a-zA-Z0-9_-]{1,64}$/.test(deviceId)) throw new Error(`Device ID không hợp lệ: ${deviceId||'(trống)'}.`);
      if(!Array.isArray(device.tags)||device.tags.length>150) throw new Error(`Danh sách tag của ${deviceId} không hợp lệ (tối đa 150 tag).`);
      const keys=new Set();
      for(const input of device.tags){
        if(!String(input?.address||'').trim()){skipped++;continue;}
        const address=validateTag(input);
        if(keys.has(input.key)) throw new Error(`${deviceId} có tag key bị trùng: ${input.key}.`);
        keys.add(input.key);
        const alias=aliasFor(deviceId,input.key);
        if(next.has(alias)) throw new Error(`Tag alias bị trùng: ${alias}.`);
        const tag={deviceId,key:input.key,label:String(input.label||input.key),address,type:input.type,direction:input.direction,alias};
        next.set(alias,tag);
        const collision=seenAddresses.get(address);
        if(collision && collision.type!==tag.type) throw new Error(`${address} được khai báo với nhiều kiểu dữ liệu khác nhau.`);
        seenAddresses.set(address,tag);
      }
    }
    if(next.size>500) throw new Error('Tối đa 500 tag được Deploy trong một project.');
    deployedTags.clear(); for(const [alias,tag] of next){deployedTags.set(alias,tag);dynamicTranslations[alias]=tag.address;}
    for(const alias of Object.keys(dynamicTranslations)) if(!deployedTags.has(alias)) delete dynamicTranslations[alias];
    res.json({ok:true,stage:'5.3',deployedCount:deployedTags.size,skippedEmptyAddress:skipped,tags:publicTagMap().filter(t=>t.scope==='device')});
  } catch(e){res.status(400).json({ok:false,error:e.message});}
});
app.post('/api/plc/connect',async(req,res)=>{const host=String(req.body?.host||process.env.PLC_HOST||'').trim();if(!host||host.length>253||/[\s;'"`]/.test(host))return res.status(400).json({ok:false,error:'IP/hostname không hợp lệ.'});try{await connect(host);res.json({ok:true,...snapshot()});}catch(e){res.status(502).json({ok:false,error:e.message,...snapshot()});}});
app.post('/api/plc/disconnect',(_req,res)=>{const old=plc;plc=null;connected=false;latestValues={};if(old){try{old.dropConnection(()=>{});}catch{}}res.json({ok:true,...snapshot()});});
app.post('/api/plc/batch/read',async(req,res)=>{
  if(!connected)return res.status(409).json({ok:false,error:'PLC chưa kết nối.'});
  try{
    const devices=req.body?.devices;
    if(!Array.isArray(devices)||devices.length>200)throw new Error('Danh sách thiết bị đọc không hợp lệ.');
    const entries=[];
    for(const device of devices){
      const id=String(device?.id||'');
      if(!/^[a-zA-Z0-9_-]{1,64}$/.test(id))throw new Error(`Device ID không hợp lệ: ${id||'(trống)'}.`);
      if(!Array.isArray(device.tags))continue;
      for(const input of device.tags){
        if(input.direction==='write'||!String(input.address||'').trim())continue;
        const {alias,tag}=sameTagRequest(id,input);
        entries.push({id,alias,key:tag.key});
      }
    }
    if(entries.length>500)throw new Error('Project vượt quá 500 tag đã cấu hình.');
    const allValues={};
    let anyBadQuality=false;
    for(let i=0;i<entries.length;i+=150){
      const chunk=entries.slice(i,i+150);
      const result=await readItems(chunk.map(x=>x.alias));
      anyBadQuality = anyBadQuality || result.badQuality;
      for(const entry of chunk){
        const value=result.values[entry.alias];
        // Omit missing values so the UI does not treat an unreadable tag as FALSE/0.
        if (value === undefined || value === null) continue;
        if(!allValues[entry.id])allValues[entry.id]={};
        allValues[entry.id][entry.key]=value;
      }
    }
    res.json({ok:true,deviceValues:allValues,readCount:entries.length,readAt:lastReadAt,qualityWarning:anyBadQuality});
  }catch(e){res.status(502).json({ok:false,error:e.message});}
});
app.post('/api/plc/batch/write',async(req,res)=>{
  if(!connected)return res.status(409).json({ok:false,error:'PLC chưa kết nối.'});
  try{
    const inputs=req.body?.items;
    if(!Array.isArray(inputs)||inputs.length>500)throw new Error('Danh sách feedback không hợp lệ.');
    const items=[];
    for(const input of inputs){
      const id=String(input?.deviceId||'');
      if(!/^[a-zA-Z0-9_-]{1,64}$/.test(id))throw new Error('Device ID không hợp lệ.');
      const {alias,tag}=sameTagRequest(id,input.tag);
      if(tag.direction==='read')throw new Error(`${id}.${tag.key} chỉ được phép đọc.`);
      validateWriteValue(tag,input.value);
      items.push({alias,value:input.value});
    }
    let written=0;
    for(let i=0;i<items.length;i+=150){
      const result=await writeAliases(items.slice(i,i+150));
      written+=result.written;
    }
    res.json({ok:true,written,writtenAt:new Date().toISOString()});
  }catch(e){res.status(400).json({ok:false,error:e.message});}
});
app.post('/api/plc/device/read',async(req,res)=>{if(!connected)return res.status(409).json({ok:false,error:'PLC chưa kết nối.'});try{const id=String(req.body?.deviceId||'');if(!/^[a-zA-Z0-9_-]{1,64}$/.test(id))throw new Error('Device ID không hợp lệ.');if(!Array.isArray(req.body?.tags))throw new Error('Thiếu danh sách tag.');const aliases=[];for(const input of req.body.tags){if(input.direction==='write'||!String(input.address||'').trim())continue;aliases.push(sameTagRequest(id,input));}const readResult=aliases.length?await readItems(aliases.map(x=>x.alias)):{values:{},badQuality:false};const result={};for(const {alias,tag} of aliases){const value=readResult.values[alias];if(value!==undefined&&value!==null)result[tag.key]=value;}res.json({ok:true,deviceId:id,values:result,readAt:lastReadAt,qualityWarning:readResult.badQuality});}catch(e){res.status(502).json({ok:false,error:e.message});}});
app.post('/api/plc/device/write',async(req,res)=>{if(!connected)return res.status(409).json({ok:false,error:'PLC chưa kết nối.'});try{const id=String(req.body?.deviceId||'');if(!/^[a-zA-Z0-9_-]{1,64}$/.test(id))throw new Error('Device ID không hợp lệ.');const {alias,tag}=sameTagRequest(id,req.body?.tag);if(tag.direction==='read')throw new Error('Tag này chỉ được phép đọc.');const result=await writeAlias(alias,req.body?.value,tag.type);res.json({ok:true,result});}catch(e){res.status(400).json({ok:false,error:e.message});}});
app.listen(PORT,HOST,()=>console.log(`S7 Gateway Stage 5.3 listening on http://${HOST}:${PORT}`));
function stop(){const old=plc;plc=null;connected=false;if(old){try{old.dropConnection(()=>process.exit(0));}catch{process.exit(0);}}else process.exit(0);}
process.on('SIGINT',stop);process.on('SIGTERM',stop);
