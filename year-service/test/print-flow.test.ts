import {test} from 'node:test';
import assert from 'node:assert/strict';
// @ts-expect-error Browser UI helper is plain JavaScript.
import {createPrintFlow} from '../web/print-flow.js';
const address={verified:true,version:1,recipientName:'Example Friend',address:{line1:'123 Example Lane',city:'Portland',state:'OR',postalCode:'97201',country:'US'}};
const printStatus={eligible:true,mode:'simulation',contentVersion:1,addressVersion:1,confirmationKey:'test'};
function fixture(t:import('node:test').TestContext,onDismiss=()=>{},personalized=false){
 const originalFetch=globalThis.fetch,originalDocument=Object.getOwnPropertyDescriptor(globalThis,'document');
 let sheet:any;
 Object.defineProperty(globalThis,'document',{configurable:true,value:{body:{append(node:any){node.isConnected=true;}},createElement(){
  const nodes=new Map(),events=new Map();
  const swap={addEventListener(_event:string,fn:()=>void){sheet.swap=fn;},focus(){},setAttribute(){}};
  const root={querySelectorAll(){return [];},querySelector(){return swap;}};
  const panels=(selector:string)=>personalized&&selector==='.fc-preview'?[root]:[];
  sheet={open:false,isConnected:false,innerHTML:'',querySelectorAll:panels,setAttribute(){},querySelector(selector:string){if(selector==='[data-swap-card]')return swap;if(!nodes.has(selector))nodes.set(selector,{innerHTML:'',textContent:'',disabled:false,focus(){},querySelectorAll:panels,querySelector(){return null;}});return nodes.get(selector);},addEventListener(name:string,handler:any){events.set(name,handler);},showModal(){this.open=true;},close(){this.open=false;events.get('close')?.();},remove(){this.isConnected=false;}};return sheet;
 }}});
 t.after(()=>{globalThis.fetch=originalFetch;if(originalDocument)Object.defineProperty(globalThis,'document',originalDocument);else Reflect.deleteProperty(globalThis,'document');});

 const button:any={disabled:false,isConnected:true,focused:false,removeAttribute(){},focus(){this.focused=true;}};
 const flow=createPrintFlow({onDismiss,getData:()=>({file:new File(['proof'],'proof.jpg',{type:'image/jpeg'}),cardCount:1,personalized,defaultSrc:'/default.jpg',recipe:{}}),onChange(){},onAvailabilityChange(){button.disabled=flow.isActive();}});
 t.after(()=>flow.close());
 flow.bind({querySelector:()=>button});
 return {flow,button,sheet:()=>sheet};
}
test('keepsake review opens from preloaded data but rechecks permissions before saving',async t=>{
 const {flow,button,sheet:getSheet}=fixture(t);
 const calls:string[]=[];let allowed=true;
 globalThis.fetch=async(input:any)=>{const path=String(input);calls.push(path);return Response.json(path==='/api/print/status'?{...printStatus,eligible:allowed}:address);};
 await flow.refresh();await new Promise(resolve=>setImmediate(resolve));
 assert.equal(calls.filter(p=>p==='/api/delivery-address').length,1);
 const before=calls.length,opened=button.onclick({currentTarget:button});
 const sheet=getSheet();assert.equal(sheet.open,true,'review opens synchronously');await opened;
 assert.equal(button.disabled,true,'the editor button stays disabled behind the review');
 await button.onclick({currentTarget:button});
 assert.equal(getSheet(),sheet,'a repeat tap cannot open another review');
 assert.equal(calls.length,before,'opening adds no network round trip');
 assert.equal(sheet.querySelector('#print-title').textContent,'Folded card preview');
 assert.equal(sheet.querySelector('[data-submit-print]').disabled,true);
 await sheet.querySelector('[data-submit-print]').onclick();
 assert.equal(calls.length,before);
 sheet.querySelector('[data-continue-print]').onclick();
 assert.match(sheet.querySelector('[data-delivery-address]').innerHTML,/Example Friend/);
 allowed=false;await sheet.querySelector('[data-submit-print]').onclick();
 assert.ok(calls.includes('/api/delivery-address/confirm'));
 assert.ok(calls.filter(p=>p==='/api/print/status').length>1);
 assert.ok(!calls.includes('/api/print/orders'),'revoked permission prevents saving');
 assert.match(sheet.querySelector('.ks-status').textContent,/permissions or scrapbook changed/);
});

test('preview stays visible while the address loads and Continue opens the appropriate step',async t=>{
 for(const verified of [true,false])await t.test(verified?'verified':'unverified',async child=>{
  const {flow,button,sheet}=fixture(child);
  let resolveAddress!:(response:Response)=>void,calls=0;
  globalThis.fetch=async input=>{
   if(String(input)==='/api/print/status')return Response.json(printStatus);
   calls++;return new Promise(resolve=>{resolveAddress=resolve;});
  };
  await flow.refresh();
  button.onclick({currentTarget:button});
  assert.equal(sheet().open,true);
  assert.match(sheet().innerHTML,/data-card-view="inside"/);
  assert.equal(sheet().querySelector('#print-title').textContent,'Folded card preview');
  resolveAddress(Response.json({...address,verified}));await new Promise(resolve=>setImmediate(resolve));
  assert.equal(sheet().querySelector('[data-delivery-address]').innerHTML,'');
  assert.equal(sheet().querySelector('[data-submit-print]').hidden,true);
  sheet().querySelector('[data-continue-print]').onclick();
  assert.equal(sheet().querySelector('#print-title').textContent,verified?'Mail this postcard?':'where’s home?');
  if(!verified){
   assert.match(sheet().querySelector('[data-delivery-address]').innerHTML,/delivery-form/);
   sheet().querySelector('[data-cancel-print]').onclick();
   assert.equal(sheet().querySelector('#print-title').textContent,'Folded card preview');
  }
  sheet().querySelector('[data-cancel-print]').onclick();
  assert.equal(button.disabled,false);
  assert.equal(button.focused,true);
  assert.equal(calls,1);
 });
});

test('address errors allow retry after preview without enabling checkout',async t=>{
 const {flow,button,sheet}=fixture(t);
 globalThis.fetch=async input=>String(input)==='/api/print/status'?Response.json(printStatus):Response.json({error:'Address lookup unavailable'},{status:503});
 await flow.refresh();await new Promise(resolve=>setImmediate(resolve));
 button.onclick({currentTarget:button});
 assert.equal(sheet().querySelector('#print-title').textContent,'Folded card preview');
 sheet().querySelector('[data-continue-print]').onclick();
 assert.match(sheet().querySelector('[data-delivery-address]').innerHTML,/Address lookup unavailable.*Try again/);
 assert.equal(sheet().querySelector('[data-submit-print]').disabled,true);
});

test('closing preview while the address loads prevents a late checkout dialog',async t=>{
 const {flow,button,sheet}=fixture(t);
 let resolveAddress!:(response:Response)=>void;
 globalThis.fetch=async input=>String(input)==='/api/print/status'?Response.json(printStatus):new Promise(resolve=>{resolveAddress=resolve;});
 await flow.refresh();
 button.onclick({currentTarget:button});
 flow.close();
 resolveAddress(Response.json(address));await new Promise(resolve=>setImmediate(resolve));
 assert.equal(sheet().open,false);
});

test('the top-right close exits the postcard flow and Not yet stays in the editor',async t=>{
 let dismissals=0;
 const {flow,button,sheet}=fixture(t,()=>dismissals++);
 globalThis.fetch=async input=>Response.json(String(input)==='/api/print/status'?printStatus:address);
 await flow.refresh();
 await button.onclick({currentTarget:button});
 sheet().querySelector('[data-cancel-print]').onclick();
 assert.equal(dismissals,0);
 await button.onclick({currentTarget:button});
 await sheet().querySelector('[data-close-print]').onclick();
 assert.equal(sheet().open,false);
 assert.equal(dismissals,1);
});

test('a swap before the address lookup finishes is submitted only on final confirmation',async t=>{
 const {flow,button,sheet}=fixture(t,()=>{},true);
 let resolveAddress!:(response:Response)=>void;
 const submitted:string[]=[];
 globalThis.fetch=async(input,options)=>{
  switch(String(input)){
   case '/api/print/status':return Response.json(printStatus);
   case '/api/delivery-address':return new Promise(resolve=>{resolveAddress=resolve;});
   case '/api/delivery-address/confirm':return Response.json(address);
   case '/api/print/orders':{
    const form=options!.body as FormData;
    submitted.push(JSON.parse(String(form.get('recipe'))).frontDesign);
    return Response.json({order:{status:'simulated'}});
   }
   default:throw new Error('Unexpected request');
  }
 };
 await flow.refresh();
 button.onclick({currentTarget:button});
 sheet().swap();
 assert.match(sheet().querySelector('[data-print-pictures]').innerHTML,/Front of your postcard: Pixel’s pick/);
 sheet().querySelector('[data-continue-print]').onclick();
 assert.equal(sheet().querySelector('[data-submit-print]').disabled,true);
 resolveAddress(Response.json(address));await new Promise(resolve=>setImmediate(resolve));
 assert.equal(sheet().querySelector('#print-title').textContent,'Mail this postcard?');
 assert.deepEqual(submitted,[]);
 await sheet().querySelector('[data-submit-print]').onclick();
 assert.deepEqual(submitted,['default']);
});
