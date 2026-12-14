import { useEffect, useState } from 'react';
import { Activity, Cable, RefreshCw, Unplug } from 'lucide-react';

type PLCStatus = { connected:boolean; connecting:boolean; host:string; port:number; rack:number; slot:number; lastError:string|null; lastReadAt:string|null; values:Record<string,unknown>; deployedTagCount:number };
async function api(path:string, options?:RequestInit) {
  const response = await fetch(path,{...options,headers:{'Content-Type':'application/json',...(options?.headers||{})}});
  const data = await response.json();
  if(!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
  return data;
}
export default function PLCPanel(){
  const [open,setOpen]=useState(false);
  const [host,setHost]=useState('192.168.0.1');
  const [status,setStatus]=useState<PLCStatus|null>(null);
  const [message,setMessage]=useState('Gateway chưa kiểm tra');
  const [loading,setLoading]=useState(false);
  const refresh=async()=>{try{const s=await api('/api/plc/status');setStatus(s);if(s.host)setHost(s.host);}catch(e){setMessage(e instanceof Error?e.message:'Không gọi được Gateway');}};
  useEffect(()=>{void refresh(); const timer=window.setInterval(()=>void refresh(),1500); return ()=>window.clearInterval(timer);},[]);
  const connect=async()=>{setLoading(true);try{await api('/api/plc/connect',{method:'POST',body:JSON.stringify({host})});setMessage('Đã kết nối PLC. Gateway sẽ tự đọc các tag chiều PLC → Web.');await refresh();}catch(e){setMessage(e instanceof Error?e.message:'Kết nối thất bại');}finally{setLoading(false);}};
  const disconnect=async()=>{setLoading(true);try{await api('/api/plc/disconnect',{method:'POST'});setMessage('Đã ngắt kết nối PLC.');await refresh();}catch(e){setMessage(e instanceof Error?e.message:'Lỗi ngắt kết nối');}finally{setLoading(false);}};
  return <section className="plc-stage-panel">
    <button className="plc-panel-toggle" onClick={()=>setOpen(v=>!v)}><Cable size={16}/> PLC GATEWAY <span className={status?.connected?'plc-dot online':'plc-dot'}/><b>{status?.connected?'CONNECTED':'DISCONNECTED'}</b><span className="plc-expand">{open?'Ẩn':'Stage 5.3 · Mở kết nối'}</span></button>
    {open&&<div className="plc-panel-body">
      <div className="plc-config">
        <label>PLC IP / Host<input value={host} onChange={e=>setHost(e.target.value)} placeholder="192.168.0.1"/></label>
        <div className="plc-meta">Port {status?.port??102} · Rack {status?.rack??0} · Slot {status?.slot??1} · S7 TCP</div>
        {!status?.connected?<button className="primary-btn" disabled={loading||!host.trim()} onClick={connect}><Activity size={14}/> {loading?'Đang xử lý':'Connect PLC'}</button>:<button className="toolbar-btn" disabled={loading} onClick={disconnect}><Unplug size={14}/> Disconnect</button>}
        <button className="toolbar-btn" disabled={loading} onClick={refresh}><RefreshCw size={14}/> Refresh</button>
      </div>
      <div className="plc-test-area">
        <div className="plc-test-title">ĐỒNG BỘ TAG THIẾT BỊ</div>
        <div className="plc-values">
          <span>Tag đã Deploy <b>{status?.deployedTagCount??0}</b></span>
          <span>Đọc PLC gần nhất <b>{status?.lastReadAt?new Date(status.lastReadAt).toLocaleTimeString():'—'}</b></span>
        </div>
        <p className="plc-meta">PLC → Web: Gateway tự đọc tag có Direction = READ, kể cả khi Simulation đang tạm dừng. Web → PLC: Gateway ghi tag feedback có Direction = WRITE theo chu kỳ mô phỏng.</p>
      </div>
      <div className="plc-message"><span>{message}</span>{status?.lastError&&<b>{status.lastError}</b>}</div>
      <div className="plc-warning">Chỉ cấu hình địa chỉ DB đã kiểm tra trong TIA Portal.</div>
    </div>}
  </section>;
}
