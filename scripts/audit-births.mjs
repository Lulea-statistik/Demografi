import {chromium} from 'playwright';
import {mkdir,writeFile,readFile} from 'node:fs/promises';
import {createServer} from 'node:http';
await mkdir('birth-audit',{recursive:true});
const base='https://statistikdatabasen.scb.se/api/v2/tables/';
const report={metadata:{},errors:[],charts:{}};
for(const id of ['TAB1264','TAB6401','TAB4646','TAB4804','TAB4805']){
 try{
  const res=await fetch(base+id+'/metadata?lang=sv',{signal:AbortSignal.timeout(60000)});
  if(!res.ok)throw Error('HTTP '+res.status);
  const j=await res.json();
  report.metadata[id]=j;
  console.log(id,JSON.stringify(Object.fromEntries(j.id.map(k=>{const d=j.dimension[k],cs=Array.isArray(d.category.index)?d.category.index:Object.keys(d.category.index);return [k,{count:cs.length,sample:cs.slice(0,k==='Region'?12:60).map(c=>[c,d.category.label[c]])}]}))));
 }catch(e){report.errors.push(id+': '+e.message)}
}
const server=createServer(async(req,res)=>{
 try{const path=new URL(req.url,'http://localhost').pathname;const local=path.startsWith('/data/births/');const body=await readFile(local?path.slice(1):'fodelsetal.html');res.setHeader('Content-Type',local?'application/json':'text/html; charset=utf-8');res.end(body)}catch(e){res.statusCode=500;res.end(String(e))}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
let browser;
try{
 browser=await chromium.launch();
 const page=await browser.newPage({viewport:{width:1440,height:1000}});
 await page.route('https://statistikdatabasen.scb.se/**',route=>{report.errors.push('Unexpected browser SCB request');return route.abort()});
 page.on('pageerror',e=>report.errors.push('JS: '+e.message));
 page.on('response',r=>{if(r.url().includes('statistikdatabasen.scb.se')&&!r.ok())report.errors.push('API '+r.status()+': '+r.url())});
 await page.goto('http://127.0.0.1:'+server.address().port);
 await page.waitForFunction(()=>['status','rateStatus','shareStatus','meanStatus','tfrStatus'].every(id=>{const e=document.getElementById(id);return e&&e.textContent&&!/Hämtar/.test(e.textContent)}),{},{timeout:180000}).catch(e=>report.errors.push('Wait: '+e.message));
 const inspect=()=>page.evaluate(()=>({year:document.getElementById('year').value,coverage:document.getElementById('coverage').textContent,status:document.getElementById('status').textContent,charts:Object.fromEntries(['rate','share','mean','tfr'].map(k=>[k,{status:document.getElementById(k+'Status').textContent,points:document.getElementById(k+'Canvas')._points?.length||0,tableRows:[...document.querySelectorAll('#'+k+'Table tbody tr')].filter(tr=>!/^Riket$/i.test(tr.cells[0].textContent)).length}]))}));
 report.latest=await inspect();
 const chartKinds=['birth','rate','share','mean','tfr'];
 const chartHeaders=()=>page.evaluate(()=>Object.fromEntries(['birth','rate','share','mean','tfr'].map(k=>[k,{summary:document.getElementById(k+'Title').textContent,hidden:document.getElementById(k+'Body').hidden,expanded:document.getElementById(k+'Collapse').getAttribute('aria-expanded')} ])));
 const initialHeaders=await chartHeaders();
 for(const k of chartKinds){if(initialHeaders[k].hidden||initialHeaders[k].expanded!=='true'||!initialHeaders[k].summary.includes('Luleå')||!initialHeaders[k].summary.includes('2025'))throw Error('Initial header '+k);await page.click('#'+k+'Collapse')}
 await page.selectOption('#highlight','0180');
 await page.selectOption('#sex','1');
 await page.selectOption('#parentSex','male');
 await page.waitForFunction(()=>extraData.tfr?.unit==='Barn per man'&&points.length>0&&!!extraData.share?.rows.length);
 const collapsedHeaders=await chartHeaders();
 for(const k of chartKinds){if(!collapsedHeaders[k].hidden||collapsedHeaders[k].expanded!=='false'||!collapsedHeaders[k].summary.includes('Stockholm')||((k==='birth'||k==='share')&&!collapsedHeaders[k].summary.includes('pojkar'))||!collapsedHeaders[k].summary.includes(({birth:'moderns',rate:'kvinnor',share:'moderns',mean:'fäder',tfr:'män'})[k]))throw Error('Collapsed header '+k);await page.click('#'+k+'Collapse')}
 await page.waitForFunction(()=>screen.length>0&&['rate','share','mean','tfr'].every(k=>document.getElementById(k+'Canvas')._points?.length>0));
 await page.selectOption('#highlight','2580');await page.selectOption('#sex','total');await page.selectOption('#parentSex','female');
 await page.waitForFunction(()=>extraData.tfr?.unit==='Barn per kvinna'&&points.length>0&&!!extraData.share?.rows.length);
 report.chartHeaders={initialHeaders,collapsedHeaders,restored:await chartHeaders()};console.log('Chart headers audit',JSON.stringify(report.chartHeaders));

 const parentState=()=>page.evaluate(()=>({parent:document.getElementById('parentSex').value,mean:extraData.mean?.rows.find(p=>p.region==='00'&&p.x===document.getElementById('year').value)?.value,tfr:extraData.tfr?.rows.find(p=>p.region==='00'&&p.x===document.getElementById('year').value)?.value,unit:extraData.tfr?.unit,births:points.length,share:extraData.share?.rows.length}));
 const mothers=await parentState();
 if(mothers.parent!=='female'||!Number.isFinite(mothers.mean)||!Number.isFinite(mothers.tfr))throw Error('Missing default mothers');
 await page.selectOption('#parentSex','male');
 await page.waitForFunction(()=>extraData.tfr?.unit==='Barn per man'&&!!extraData.mean?.rows.length);
 const fathers=await parentState();
 if(!Number.isFinite(fathers.mean)||!Number.isFinite(fathers.tfr)||fathers.mean===mothers.mean||fathers.tfr===mothers.tfr||fathers.births!==mothers.births||fathers.share!==mothers.share)throw Error('Father data or unaffected birth diagrams incorrect');
 await page.selectOption('#parentSex','female');
 await page.waitForFunction(()=>extraData.tfr?.unit==='Barn per kvinna'&&!!extraData.mean?.rows.length);
 const restored=await parentState();
 if(restored.mean!==mothers.mean||restored.tfr!==mothers.tfr)throw Error('Mother values not restored');
 report.parentSex={mothers,fathers,restored}; console.log('Parent sex audit',JSON.stringify(report.parentSex));

 const testNormalization=async()=>{
 const state=()=>page.evaluate(()=>({pressed:document.getElementById('normalizeBirth').getAttribute('aria-pressed'),disabled:document.getElementById('normalizeBirth').disabled,title:document.getElementById('birthTitle').textContent,rows:birthView().length,example:birthView().find(p=>p.region==='2580'&&p.age==='30'),national:birthView().find(p=>p.region==='00'&&p.age==='30'),headers:[...document.querySelectorAll('#details th')].map(e=>e.textContent)}));
 const before=await state();
 if(before.pressed!=='false'||before.disabled||!before.example)throw Error('Normalization default or denominator missing');
 await page.click('#normalizeBirth');
 const after=await state();
 if(after.pressed!=='true'||!after.example||!after.national||after.rows!==before.rows||!after.headers.includes('Folkmängd'))throw Error('Normalization incomplete');
 if(Math.abs(after.example.value-1000*before.example.value/after.example.denominator)>1e-10)throw Error('Normalization formula mismatch');
 if(Math.abs(after.national.value-1000*after.national.absolute/after.national.denominator)>1e-10)throw Error('National normalization mismatch');
 await page.click('#normalizeBirth');
 const restored=await state();
 if(restored.pressed!=='false'||restored.example.value!==before.example.value)throw Error('Absolute values not restored');
 return {before,after,restored};
 };
 report.normalization2025=await testNormalization();

 await page.screenshot({path:'birth-audit/latest.png',fullPage:true});
 if(!report.latest.coverage.includes('290 kommuner'))report.errors.push('Latest year birth coverage not 290 municipalities');
 for(const [k,v] of Object.entries(report.latest.charts)){if(!v.points||v.points!==v.tableRows)report.errors.push(k+': missing points or mismatch with table')}
 const has2024=await page.locator('#year option[value="2024"]').count();
 if(has2024){await page.selectOption('#year','2024');await page.waitForFunction(()=>document.getElementById('coverage').textContent.endsWith('2024')&&['rate','share','mean','tfr'].every(k=>{const e=document.getElementById(k+'Status');return e.textContent&&!/Hämtar/.test(e.textContent)}),{},{timeout:180000}).catch(e=>report.errors.push('2024: '+e.message));report.previous=await inspect();report.normalization2024=await testNormalization();for(const [k,v] of Object.entries(report.previous.charts)){if(!v.points)report.errors.push('2024 '+k+': missing points')}}
}catch(e){report.errors.push(e.message)}finally{await browser?.close();server.close();await writeFile('birth-audit/report.json',JSON.stringify(report,null,2));console.log(JSON.stringify({latest:report.latest,previous:report.previous,errors:report.errors},null,2));}
if(report.errors.length)process.exitCode=1;
