import {put} from '@vercel/blob';
export default async function handler(req,res){
 try{
  if(req.method!=='POST') return res.status(405).json({ok:false});
  let body=req.body;
  if(typeof body==='string') body=JSON.parse(body||'{}');
  const {nome,email,whatsapp}=body||{};
  if(!nome||!email||!whatsapp) return res.status(400).json({ok:false,error:'campos'});
  const lead={nome:String(nome).slice(0,120),email:String(email).slice(0,160),whatsapp:String(whatsapp).slice(0,40),origem:'biblioteca-30-pedidos',criadoEm:new Date().toISOString()};
  const key='leads-30-pedidos/'+Date.now()+'-'+Math.random().toString(36).slice(2,8)+'.json';
  await put(key,JSON.stringify(lead,null,2),{access:'private',contentType:'application/json',addRandomSuffix:false,allowOverwrite:true});
  return res.status(200).json({ok:true});
 }catch(e){ console.error('lead30',e); return res.status(500).json({ok:false,error:String(e&&e.message||e).slice(0,200)}); }
}
