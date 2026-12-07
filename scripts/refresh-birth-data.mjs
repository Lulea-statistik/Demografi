import {chromium} from 'playwright';
import {mkdir,readFile,writeFile,readdir} from 'node:fs/promises';
import {createServer} from 'node:http';
const dir='data/births';await mkdir(dir,{recursive:true});
const server=createServer(async(req,res)=>{try{res.setHeader('Content-Type','text/html');res.end(await readFile('fodelsetal.html'))}catch(e){res.statusCode=500;res.end(String(e))}});await new Promise(r=>server.listen(0,'127.0.0.1',r));
const browser=await chromium.launch();
try{
const page=await browser.newPage();await page.goto('http://127.0.0.1:'+server.address().port+'/?build-data');
const info=await page.evaluate(async()=>{metas=await Promise.all(['TAB1264','TAB6401'].map(async id=>({id,meta:await json(api+id+'/metadata?lang=sv')})));const years=metas.flatMap(t=>codes(t.meta.dimension.Tid)).sort((a,b)=>b-a);const d=metas.find(t=>codes(t.meta.dimension.Tid).includes(years[0])).meta.dimension.Region;return {years,regions:codes(d).filter(c=>/^\d{4}$/.test(c)).map(c=>[c,d.category.label[c]])}});
const existing=new Set(await readdir(dir));const years=process.env.AUDIT_ONLY==='true'?info.years.slice(0,2):process.env.FULL_REFRESH==='true'?info.years:info.years.filter((y,i)=>i<2||!existing.has(y+'.json'));
for(const year of years){
 const pack=await page.evaluate(async year=>{const births={};for(const sex of ['total','1','2']){const d=await birthData(year,sex);births[sex]={points:d.points,labels:d.labels}}const rate=await municipalRate(year);return {births,rate}},year);
 if(Number(year)>=2000&&(!pack.births.total.points.some(p=>p.region==='00')||!pack.rate.rows.some(p=>p.region==='00')))throw Error('Riksvärde saknas '+year);
 if(!pack.births.total.points.length)throw Error('Tomt år '+year);
 await writeFile(dir+'/'+year+'.json',JSON.stringify(pack));console.log(year,pack.births.total.points.length,pack.rate.rows.length);
}
for(const [kind,id] of [['mean','TAB4804'],['tfr','TAB4805']]){for(const parent of ['female','male']){const data=await page.evaluate(async ({id,kind,year,parent})=>official(id,kind,year,parent),{id,kind,year:info.years[0],parent});if(!data.rows.some(p=>p.region==='00'))throw Error('Riket saknas '+kind+' '+parent);await writeFile(dir+'/'+kind+(parent==='male'?'-male':'')+'.json',JSON.stringify(data))}}
const totals=await page.evaluate(years=>annualPopulationTotals(years),process.env.AUDIT_ONLY==='true'?years:info.years);
await writeFile(dir+'/population-totals.json',JSON.stringify(totals));
await writeFile(dir+'/manifest.json',JSON.stringify({...info,years:process.env.AUDIT_ONLY==='true'?years:info.years,updated:new Date().toISOString()}));
}finally{await browser.close();server.close()}
