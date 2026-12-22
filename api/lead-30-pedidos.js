export default async function handler(req,res){
 try{
  if(req.method!=='POST') return res.status(405).json({ok:false});
  let body=req.body; if(typeof body==='string') body=JSON.parse(body||'{}');
  const {nome,email,whatsapp}=body||{};
  if(!nome||!email||!whatsapp) return res.status(400).json({ok:false});
  const r=await fetch('https://formsubmit.co/ajax/andradesnegociosdigitais@gmail.com',{method:'POST',headers:{'Content-Type':'application/json','Accept':'application/json'},body:JSON.stringify({nome,email,whatsapp,origem:'Biblioteca 30 pedidos',_subject:'Novo lead - Biblioteca 30 pedidos',_template:'table'})});
  const txt=await r.text();
  if(!r.ok) return res.status(502).json({ok:false,error:txt.slice(0,200)});
  return res.status(200).json({ok:true,destino:'email'});
 }catch(e){return res.status(500).json({ok:false,error:String(e&&e.message||e).slice(0,200)})}
}
