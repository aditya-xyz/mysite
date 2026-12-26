import {sessionImages} from './session-images.js';
import {readResource} from './read-resource.js';
import {createPhotoSlide} from './photo-slide.js';
import {dismissPhotoToThumbnail,openPhotoFromThumbnail} from './photo-dismiss.js';
import {loadViewerPhoto,photoThumbnail} from './photo-image.js';
import {loadingPaw} from './loading.js';
import {installLocalization} from './localization.js';
import {watchGiftDeadline} from './gift-deadline.js';
import {codeEntryMarkup,invitationEntryMarkup} from './auth-entry.js';
import {installFocusModality} from './focus.js';
import {installButtonPressFeedback} from './buttons.js';
installFocusModality();
installButtonPressFeedback();
import {openingMarkup,sectionHeading,giftMarkup,footerMarkup,householdGiftLine} from './pixelbook.js';
import {mountPixelGift} from './pixelbook-gift.js';
import {mountScrapbookMotion} from './scrapbook-motion.js';
import {mountKeepsake} from './keepsake.js';
import {scrapbookConfig} from './config.js';
import {photoOrder,adjacentIndex,swipeStep,wheelNavigation,paginationDots,dismissDrag} from './photo-navigation.js';
const app = document.querySelector('#app');
const dialog = document.querySelector('#photo');
const save = document.querySelector('#save');
const previousPhoto=document.querySelector('#previous-photo'),nextPhoto=document.querySelector('#next-photo'),photoStage=dialog.querySelector('.photo-stage');
const photoSlide=createPhotoSlide(dialog.querySelector('.photo-image'),dialog.querySelector('img'),sessionImages.isUsableURL);
const viewerLoading={resolveSource:source=>sessionImages.url(source),isUsableURL:sessionImages.isUsableURL};
let photoOpening=null;
let viewerPhotos=[],viewerIndex=-1,viewerReturnFocus,keepsake,pixelGift,scrapbookMotion,stopGiftDeadline;
let preparedFile, selected, journal, generation = 0, originalRequest, downloadPending=false, imageObserver, layoutObserver, closeTimer;
const returnVisitInterval = 30 * 60 * 1000;
const reloaded = performance.getEntriesByType('navigation')[0]?.type === 'reload';
let journalShown=false, visitStarted=false, hiddenAt;
function recordVisibleVisit(verified=false) {
  if(!journalShown||document.visibilityState!=='visible')return;
  const resumed=hiddenAt!==undefined;
  const fullVisit=verified||(!visitStarted&&!reloaded)||(resumed&&Date.now()-hiddenAt>=returnVisitInterval);
  const checkDeviceChange=!fullVisit&&(resumed||!visitStarted);
  visitStarted=true;
  hiddenAt=undefined;
  if(fullVisit||checkDeviceChange)fetch(fullVisit?'/api/visit':'/api/visit?device-change-only=1',{method:'POST',keepalive:true}).catch(()=>{});
}
const escape = value => String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
async function api(path, data) {
  if(data===undefined){try{return await readResource('/api/'+path);}catch(error){if([401,403].includes(error.status))sessionImages.clear();throw error;}}
  const response = await fetch('/api/' + path, data === undefined ? {} : {method:'POST', headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
  const result = await response.json();
  if (!response.ok) {const error=new Error(result.error || 'Please try again.');error.code=result.code;throw error;}
  return result;
}
function applyBrand(authors='Aditya & Angela',year) {
  const signature=document.querySelector('.signature');
  signature.innerHTML=`<svg class="pb-header-paw" viewBox="0 0 32 32" width="18" height="18" fill="currentColor" aria-hidden="true"><ellipse cx="6" cy="12" rx="3.2" ry="4.3" transform="rotate(-24 6 12)"/><ellipse cx="12" cy="6.5" rx="3.1" ry="4.3" transform="rotate(-9 12 6.5)"/><ellipse cx="21" cy="6.5" rx="3.1" ry="4.3" transform="rotate(9 21 6.5)"/><ellipse cx="27" cy="12" rx="3.2" ry="4.3" transform="rotate(24 27 12)"/><path d="M8 21c2-2 3-7 8-7s6 5 8 7c5 7-2 9-5 7-2-1-4-1-6 0-4 2-10 0-5-7Z"/></svg>${year?`<span class="pb-header-volume">vol. ${escape(year)}</span>`:''}`;
  const volume=signature.querySelector('.pb-header-volume');
  document.querySelector('header > .pb-header-volume')?.remove();
  if(volume)signature.after(volume);
  signature.href='#';signature.setAttribute('aria-label','Pixelbook — back to the top');signature.hidden=false;
  document.title='pixelbook'+(year?' · '+year:'');
}
function clearBrand(){
  const signature=document.querySelector('.signature');
  document.querySelector('header > .pb-header-volume')?.remove();signature.hidden=true;signature.replaceChildren();signature.removeAttribute('href');signature.removeAttribute('aria-label');
  document.title='A private scrapbook';
}
function footerProfile(name,profileUrl){
  if(!profileUrl)return document.createTextNode(name);
  try{
    const url=new URL(profileUrl);
    if(url.protocol!=='https:'||!['instagram.com','www.instagram.com'].includes(url.hostname))return document.createTextNode(name);
    const link=document.createElement('a');link.textContent=name;link.href=url.href;
    link.target='_blank';link.rel='noopener noreferrer';link.setAttribute('aria-label',name+' on Instagram');return link;
  }catch{return document.createTextNode(name);}
}
function renderFooter(shareSocials=false){
  const footer=document.querySelector('footer');
  footer.innerHTML=footerMarkup(journal || {});
  const links=shareSocials?scrapbookConfig.instagram:{};
  footer.querySelector('.pb-footer-credits').replaceChildren('vibecoded by ',footerProfile('Pixel',links.pixel),', technical support & design by ',footerProfile('dad',links.aditya));
  footer.hidden=false;
}
function sharedHeading(title){return !title||['A little of our year','A little of our year.'].includes(title.trim())?'the group project.':title;}
function showOffline(){
  sessionImages.clear();
  clearBrand();const footer=document.querySelector('footer');footer.hidden=true;footer.replaceChildren();
  app.innerHTML='<section class="entry"><p class="kicker">A private edition</p><h1>This scrapbook has<br><em>been taken offline.</em></h1><p>It’s unavailable to guests right now. Please check back later.</p><button class="text-button" id="retry">Check again</button></section>';
  document.querySelector('#retry').onclick=start;
}
function message(error) { if(error.code==='SCRAPBOOK_OFFLINE'){showOffline();return;} app.innerHTML = `<section class="entry"><p class="kicker">A private edition</p><h1>Pixelbook is taking a nap.</h1><p>${escape(error.message)}</p><button class="text-button" id="retry">Try again</button></section>`; document.querySelector('#retry').onclick = start; }
async function start() {
  journalShown=false;
  clearBrand();
  const footer=document.querySelector('footer');footer.hidden=true;footer.replaceChildren();
  try {
    // Invitation secrets travel in the fragment, never the request URL or Referer.
    const raw = location.hash.slice(1);
    if (/^[a-f0-9]{64}$/.test(raw)) { sessionImages.clear();history.replaceState(null, '', location.pathname); const opened=await api('open', {token:raw}); if(opened.redirectUrl){location.replace(opened.redirectUrl);return;} if(opened.offline){showOffline();return;} }
    try { journal = await api('journal'); showJournal(); return; } catch(error) {if(error.code==='SCRAPBOOK_OFFLINE'){showOffline();return;}if(error.status!==401)throw error;}
    const invite = await api('invitation');
    installLocalization(invite);
    applyBrand(invite.authors,invite.year);
    app.innerHTML = invitationEntryMarkup(invite);
    document.querySelector('#send').onclick = async e => { e.target.disabled = true; try { await api('send', {}); showCode(invite); } catch (error) { if(error.code==='SCRAPBOOK_OFFLINE'){showOffline();return;} document.querySelector('#error').textContent = error.message; e.target.disabled = false; } };
  } catch (error) { message(error); }
}
function showCode(invite) {
  app.innerHTML = codeEntryMarkup(invite);
  const resend = document.querySelector('#resend');
  resend.onclick = async () => {resend.disabled=true; try {await api('send',{}); showCode(invite);} catch(error) {if(error.code==='SCRAPBOOK_OFFLINE'){showOffline();return;}document.querySelector('#error').textContent=error.message;resend.disabled=false;} };
  const form=app.querySelector('form'),input=form.querySelector('#code'),button=form.querySelector('[type=submit]');
  input.focus();
  input.oninput=()=>{input.value=input.value.replace(/\D/g,'').slice(0,6);if(input.value.length===6&&!button.disabled)form.requestSubmit();};
  form.onsubmit = async e => {e.preventDefault();if(button.disabled||!/^\d{6}$/.test(input.value))return;button.disabled=true;try {await api('verify',{code:input.value});journal=await api('journal');showJournal(true);} catch(error){if(error.code==='SCRAPBOOK_OFFLINE'){showOffline();return;}document.querySelector('#error').textContent=error.message;button.disabled=false;}};
}
function layoutPhotoGrid(grid){
  if(!grid)return;
  const style=getComputedStyle(grid),unit=parseFloat(style.gridAutoRows),gap=parseFloat(style.rowGap);
  if(!Number.isFinite(unit)){grid.querySelectorAll('.card').forEach(card=>card.style.removeProperty('grid-row-end'));return;}
  // Read all heights before writing spans to avoid a layout flush per card.
  const spans=[...grid.querySelectorAll('.card')].map(card=>[card,'span '+Math.ceil((card.getBoundingClientRect().height+gap)/(unit+gap))]);
  spans.forEach(([card,span])=>{if(card.style.gridRowEnd!==span)card.style.gridRowEnd=span;});
}
function showJournal(verified=false) {
  sessionImages.configure(journal.mediaCacheScope,[...journal.photos.flatMap(photo=>[photo.src,photo.viewerSrc]),...(journal.gift?.designs||[]).map(design=>design.src),...Object.values(journal.themeAssets||{})],journal.mediaCacheExpiresAt);

  installLocalization(journal);
  stopGiftDeadline?.();keepsake?.destroy();pixelGift?.destroy();scrapbookMotion?.destroy();
  renderFooter(journal.shareSocials===true);
  imageObserver?.disconnect();layoutObserver?.disconnect();
  applyBrand(journal.authors,journal.year);
  const cards = personal => journal.photos.filter(p=>p.personal===personal).map(p=>`<button class="card" data-photo="${escape(p.id)}" aria-label="Open photo: ${escape(p.caption)}"><img data-src="${escape(p.src)}" alt="${escape(p.alt)}" loading="eager" decoding="async" ${p.width&&p.height?`width="${p.width}" height="${p.height}"`:'class="pending-dimensions"'}/><span class="pb-photo-caption">${escape(p.caption)}</span>${p.shortLabel?`<span class="pb-photo-short-label" aria-hidden="true">${escape(p.shortLabel)}</span>`:''}</button>`).join('');
  const hasPersonal=journal.photos.some(p=>p.personal), sharedTitle=sharedHeading(journal.sharedTitle);
  const stories=(journal.stories || []).map(s=>`<section class="letter"><h2>${escape(s.title)}</h2><p class="prose">${escape(s.body)}</p></section>`).join('');
  app.innerHTML = `${openingMarkup(journal)}${hasPersonal?`<section class="personal-photos" aria-label="Photos selected for ${escape(journal.name)}">${sectionHeading('01','my humans’ friends','a few photos picked especially for you.','','my friends')}<div class="grid">${cards(true)}</div></section>`:''}<section class="shared-photos" aria-labelledby="shared-title">${sectionHeading(hasPersonal?'02':'',sharedTitle,'the adventures. the people. the photographic evidence.','shared-title')}<div class="grid">${cards(false)}</div></section>${stories}${giftMarkup(journal)}`;
  keepsake=mountKeepsake(journal,app.querySelector('.keepsake-section'));
  const pending=new Set(),dirtyGrids=new Set();let active=0,layoutFrame;
  const scheduleLayout=grid=>{
    if(grid)dirtyGrids.add(grid);
    if(!layoutFrame)layoutFrame=requestAnimationFrame(()=>{layoutFrame=null;dirtyGrids.forEach(layoutPhotoGrid);dirtyGrids.clear();});
  };
  const pumpImages=()=>{
    // Start a few previews ahead, without downloading the whole scrapbook.
    const distance=image=>{const r=image.getBoundingClientRect();return Math.max(0,r.top-innerHeight,-r.bottom);};
    const next=[...pending].filter(image=>image.isConnected).sort((a,b)=>distance(a)-distance(b));
    while(active<4&&next.length){
      const image=next.shift();pending.delete(image);imageObserver?.unobserve(image);active++;
      const src=image.dataset.src;delete image.dataset.src;let done=false,timer;
      const finish=()=>{if(done)return;done=true;clearTimeout(timer);active--;image.onload=null;image.onerror=null;scheduleLayout(image.closest('.grid'));pumpImages();};
      const unavailable=()=>{if(done)return;finish();image.removeAttribute('src');image.classList.add('is-ready');image.closest('.card')?.classList.add('pb-photo-unavailable');scrapbookMotion?.photoReady(image.closest('.card'));};
      image.fetchPriority=distance(image)===0?'high':'low';
      timer=setTimeout(unavailable,10000);
      sessionImages.url(src).then(url=>{
        if(done||!image.isConnected){finish();return;}
        const ready=()=>{image.dataset.loadedSrc=src;image.classList.remove('pending-dimensions');image.classList.add('is-ready');scrapbookMotion?.photoReady(image.closest('.card'));finish();};
        image.onload=ready;image.onerror=unavailable;image.src=url;
      }).catch(unavailable);
    }
  };
  const images=app.querySelectorAll('img[data-src]');
  if ('IntersectionObserver' in window) {
    imageObserver=new IntersectionObserver(entries=>{
      entries.forEach(({target,isIntersecting})=>{if(!target.dataset.src)return;if(isIntersecting)pending.add(target);else pending.delete(target);});
      pumpImages();
    },{rootMargin:'1200px 0px'});
    images.forEach(image=>imageObserver.observe(image));
  } else {images.forEach(image=>pending.add(image));pumpImages();}
  const grids=app.querySelectorAll('.grid');
  if('ResizeObserver' in window){
    const widths=new WeakMap();
    layoutObserver=new ResizeObserver(entries=>entries.forEach(({target,contentRect})=>{
      if(widths.get(target)!==contentRect.width){widths.set(target,contentRect.width);layoutPhotoGrid(target);}
    }));
    grids.forEach(grid=>layoutObserver.observe(grid));
  }
  // Reserve the gallery's full height before observing the gift cards below it.
  grids.forEach(layoutPhotoGrid);
  scrapbookMotion=mountScrapbookMotion(app);
  document.fonts?.ready.then(()=>{if(grids[0]?.isConnected)grids.forEach(layoutPhotoGrid);});
  app.querySelectorAll('[data-photo]').forEach(button => button.onclick=()=>openPhoto(journal.photos.find(p=>p.id===button.dataset.photo)));
  pixelGift=mountPixelGift(journal,app);
  sessionImages.bind(app);
  app.querySelector('.pb-gift-postscript a')?.addEventListener('click',event=>{
    if(event.metaKey||event.ctrlKey||event.shiftKey||event.altKey||!matchMedia('(max-width:760px)').matches)return;
    const mug=app.querySelector('#pb-gift');
    if(!mug)return;
    sessionImages.bind(mug,{eager:true});
    scrapbookMotion.revealGiftNow(mug);
  });
  stopGiftDeadline=!journal.giftWindow?.closed&&app.querySelector('.pb-presents')?watchGiftDeadline(journal.giftWindow,deadline=>{
    if(!deadline.mugCutoffExempt){
      pixelGift?.destroy();app.querySelector('#pb-gift')?.remove();
    }
    if(!deadline.postcardCutoffExempt&&!keepsake?.hasSavedPostcard?.()){
      keepsake?.destroy();app.querySelector('#pb-postcard')?.remove();
    }
    const mug=app.querySelector('#pb-gift'),postcard=app.querySelector('#pb-postcard');
    if(!mug&&!(deadline.postcardCutoffExempt&&postcard))app.querySelector('.pb-gift-postscript')?.remove();
    if(!mug&&!postcard)app.querySelector('.pb-presents')?.remove();
    const budget=app.querySelector('.pb-presents-budget');
    if(budget&&(!mug||!postcard))budget.textContent=householdGiftLine;
  },{refresh:()=>api('gift/deadline')}):null;
  window.scrollTo(0,0);
  journalShown=true;
  recordVisibleVisit(verified);
}
function galleryImage(photo){
  return [...app.querySelectorAll('.card')].find(card=>card.dataset.photo===photo.id)?.querySelector('img');
}
function openPhoto(photo) {
  if(dialog.open)return;
  viewerPhotos=photoOrder(journal.photos);viewerIndex=viewerPhotos.findIndex(p=>p.id===photo.id);
  if(viewerIndex<0)return;
  viewerReturnFocus=document.activeElement;
  clearTimeout(closeTimer);dialog.classList.remove('is-closing');
  const thumb=galleryImage(photo),preview=photoThumbnail(thumb,sessionImages.isUsableURL);
  showPhoto(photo,0,preview?{...preview,origin:thumb.getBoundingClientRect(),element:thumb.closest('.card')}:null);dialog.showModal();dialog.focus({preventScroll:true});
}
function showPhoto(photo,direction=0,thumbnail=null){
  originalRequest?.abort();originalRequest=null;
  selected=photo;preparedFile=null;const current=++generation;
  const image=dialog.querySelector('img'),frame=dialog.querySelector('.photo-image');
  photoSlide.cancel(!!direction);image.draggable=false;image.alt=photo.alt;
  if(!direction||!image.getAttribute('src')){image.style.visibility='hidden';image.removeAttribute('src');frame.style.setProperty('--photo-ratio',String(photo.width&&photo.height?photo.width/photo.height:1));}
  frame.setAttribute('aria-busy','true');
  let loader=frame.querySelector('.photo-loading');
  if(!loader){loader=document.createElement('div');loader.className='photo-loading';loader.setAttribute('role','status');frame.append(loader);}
  loader.hidden=false;loader.innerHTML=loadingPaw()+'<span>Loading photo…</span>';
  document.querySelector('#photo-caption').textContent=photo.caption;
  const ready=thumbnail||(direction&&photoSlide.ready(direction)),settled=direction&&!ready?photoSlide.settle():Promise.resolve();
  const viewerOptions={...viewerLoading,isCurrent:()=>current===generation&&!preparedFile,
    async reveal(src,width,height){await settled;if(current!==generation||preparedFile)return;const sliding=photoSlide.reveal(src,width,height,direction,photo.viewerSrc||photo.src);loader.hidden=true;frame.removeAttribute('aria-busy');await sliding;
      if(thumbnail&&current===generation&&dialog.open){photoOpening=openPhotoFromThumbnail(dialog,image,thumbnail.origin,thumbnail.element);await photoOpening.finished;}
      if(current!==generation||!dialog.open)return;
      for(const step of [-1,1]){
        const adjacent=viewerPhotos[viewerIndex+step];if(!adjacent)continue;
        const preview=photoThumbnail(galleryImage(adjacent),sessionImages.isUsableURL);
        if(preview)photoSlide.neighbor(step,preview.src,false);
        loadViewerPhoto(adjacent,{...viewerLoading,isCurrent:()=>current===generation&&dialog.open,reveal:source=>photoSlide.neighbor(step,source),fail(){}});
      }
    },
    fail(){photoSlide.cancel();image.style.visibility='hidden';frame.removeAttribute('aria-busy');loader.textContent='Couldn’t load this photo. ';const retry=document.createElement('button');retry.type='button';retry.textContent='Try again';retry.onclick=()=>showPhoto(photo);loader.append(retry);}
  };
  if(ready){const rendered=viewerOptions.reveal(ready.src,ready.width,ready.height);if(ready.preview)rendered.then(()=>{if(current!==generation)return;loadViewerPhoto(photo,{...viewerLoading,isCurrent:()=>current===generation&&dialog.open&&!preparedFile,reveal:src=>photoSlide.upgrade(src),fail(){}});});}else loadViewerPhoto(photo,viewerOptions);
  document.querySelector('#save-status').textContent='';save.hidden=!photo.canSave;save.disabled=false;save.removeAttribute('aria-busy');downloadPending=false;
  previousPhoto.disabled=viewerIndex===0;nextPhoto.disabled=viewerIndex===viewerPhotos.length-1;
  document.querySelector('#photo-count').textContent=`Photo ${viewerIndex+1} of ${viewerPhotos.length}`;
  previousPhoto.hidden=nextPhoto.hidden=viewerPhotos.length<2;
  const dots=dialog.querySelector('.photo-pagination');dots.hidden=viewerPhotos.length<2;dots.replaceChildren(...paginationDots(viewerIndex,viewerPhotos.length).map(dot=>{const marker=document.createElement('span');marker.className='photo-dot'+(dot.active?' is-current':'')+(dot.small?' is-small':'');return marker;}));

}
function movePhoto(step){
  if(!dialog.open||dialog.classList.contains('is-closing')||dialog.classList.contains('is-returning'))return;
  const next=adjacentIndex(viewerIndex,step,viewerPhotos.length);if(next===viewerIndex)return;
  photoOpening?.cancel();viewerIndex=next;showPhoto(viewerPhotos[next],step);
}
previousPhoto.onclick=()=>movePhoto(-1);nextPhoto.onclick=()=>movePhoto(1);
document.addEventListener('keydown',event=>{
  if(!dialog.open||dialog.classList.contains('is-closing')||dialog.classList.contains('is-returning'))return;
  if(event.altKey||event.ctrlKey||event.metaKey||event.shiftKey)return;
  if(event.key==='ArrowLeft'||event.key==='ArrowRight'){event.preventDefault();movePhoto(event.key==='ArrowRight'?1:-1);}
});
let swipeStart=null;const pointers=new Set();
function resetPhotoDrag(animate=false){
  const transform=photoStage.style.transform,opacity=photoStage.style.opacity;
  photoStage.style.transform='';photoStage.style.opacity='';dialog.classList.toggle('is-photo-dragging',false);dialog.style.removeProperty('--photo-backdrop-progress');
  if(animate&&transform&&!matchMedia('(prefers-reduced-motion: reduce)').matches)photoStage.animate([{transform,opacity},{transform:'none',opacity:1}],{duration:180,easing:'ease-out'});
}
function syncPhotoZoom(){const zoomed=(window.visualViewport?.scale||1)>1;dialog.classList.toggle('is-zoomed',zoomed);if(zoomed){photoSlide.cancel();swipeStart=null;resetPhotoDrag();}}
window.visualViewport?.addEventListener('resize',syncPhotoZoom);syncPhotoZoom();
photoStage.addEventListener('pointerdown',event=>{
  if(event.button!==0||event.target.closest('button')||(window.visualViewport?.scale||1)>1)return;
  pointers.add(event.pointerId);
  if(pointers.size>1){photoSlide.cancel();swipeStart=null;resetPhotoDrag();return;}
  photoOpening?.cancel();photoSlide.begin();photoStage.getAnimations().forEach(animation=>animation.cancel());resetPhotoDrag();
  swipeStart={id:event.pointerId,x:event.clientX,y:event.clientY,dismiss:event.pointerType==='touch'&&!!event.target.closest('.photo-image'),dragging:false,horizontal:false};photoStage.setPointerCapture(event.pointerId);
});
photoStage.addEventListener('pointermove',event=>{
  if(!swipeStart||swipeStart.id!==event.pointerId||!swipeStart.dismiss||pointers.size!==1)return;
  const dx=event.clientX-swipeStart.x,dy=event.clientY-swipeStart.y;
  if(!swipeStart.dragging&&Math.abs(dx)>8&&Math.abs(dx)>Math.abs(dy)*1.2)swipeStart.horizontal=true;
  if(!swipeStart.horizontal&&dy>8&&dy>Math.abs(dx)*1.2)swipeStart.dragging=true;
  if(swipeStart.horizontal){const step=dx<0?1:-1;photoSlide.drag(dx,adjacentIndex(viewerIndex,step,viewerPhotos.length)===viewerIndex);return;}
  if(!swipeStart.dragging)return;
  if(!matchMedia('(prefers-reduced-motion: reduce)').matches){dialog.classList.toggle('is-photo-dragging',true);const progress=Math.min(.65,Math.max(0,dy)/500);photoStage.style.transform=`translate3d(${dx*.35}px,${Math.max(0,dy)}px,0) scale(${1-progress*.45})`;dialog.style.setProperty('--photo-backdrop-progress',String(1-progress));}
});
photoStage.addEventListener('pointerup',event=>{
  pointers.delete(event.pointerId);
  if(!swipeStart||swipeStart.id!==event.pointerId)return;
  const dx=event.clientX-swipeStart.x,dy=event.clientY-swipeStart.y,dragging=swipeStart.dragging,dismiss=swipeStart.dismiss&&swipeStart.dragging&&!swipeStart.horizontal&&dismissDrag(dx,dy);swipeStart=null;
  if(dismiss){closePhoto();return;}
  resetPhotoDrag(true);
  if(!dragging){const step=swipeStep(dx,dy);if(step&&adjacentIndex(viewerIndex,step,viewerPhotos.length)!==viewerIndex)movePhoto(step);else photoSlide.settle();}
});
photoStage.addEventListener('pointercancel',event=>{photoSlide.settle();pointers.delete(event.pointerId);swipeStart=null;resetPhotoDrag();});
const wheelStep=wheelNavigation(movePhoto);
dialog.addEventListener('wheel',event=>{if((window.visualViewport?.scale||1)===1&&wheelStep(event))event.preventDefault();},{passive:false});

function downloadPhoto(url,name){
  const anchor=document.createElement('a');anchor.href=url;anchor.download=name;
  document.body.append(anchor);anchor.click();anchor.remove();
}
async function deliverOriginal(file,status){
  if(navigator.userActivation?.isActive&&navigator.canShare?.({files:[file]})){
    try{await navigator.share({files:[file]});return;}catch(error){if(error.name==='AbortError')return;}
  }
  const url=URL.createObjectURL(file);downloadPhoto(url,file.name);setTimeout(()=>URL.revokeObjectURL(url),60000);
  status.textContent='Photo downloaded.';
}
save.onclick=async()=>{
  if(!selected?.canSave||downloadPending)return;
  const photo=selected,current=generation,status=document.querySelector('#save-status');
  downloadPending=true;save.disabled=true;save.setAttribute('aria-busy','true');
  try{
    if(!preparedFile){
      status.textContent='Getting your photo…';originalRequest=new AbortController();
      const response=await fetch(photo.src+'/original',{signal:originalRequest.signal});
      if(current!==generation)return;
      if(response.status===429){
        downloadPhoto(photo.viewerSrc||photo.src,'photo-preview.jpg');
        status.textContent='Full-resolution limit reached. The preview was downloaded.';
        return;
      }
      if(!response.ok)throw new Error('Could not save your photo. Please try again.');
      const blob=await response.blob();if(current!==generation)return;
      const filename=response.headers.get('Content-Disposition')?.match(/filename="([^"]+)"/)?.[1]||'photo.jpg';
      preparedFile=new File([blob],filename,{type:blob.type});
    }
    status.textContent='';await deliverOriginal(preparedFile,status);
  }catch(error){
    if(current===generation&&error.name!=='AbortError')status.textContent='Could not save your photo. Please try again.';
  }finally{
    if(current===generation){downloadPending=false;save.disabled=false;save.removeAttribute('aria-busy');}
  }
};
function closePhoto(){
  photoOpening?.cancel();photoSlide.cancel();
  if(!dialog.open||dialog.classList.contains('is-closing')||dialog.classList.contains('is-returning'))return;
  generation++;originalRequest?.abort();downloadPending=false;preparedFile=null;save.disabled=true;
  if(window.matchMedia('(prefers-reduced-motion: reduce)').matches){dialog.close();return;}
  const thumbnail=[...app.querySelectorAll('.card')].find(card=>card.dataset.photo===selected?.id)?.querySelector('img');
  const closingGeneration=generation;
  if(dismissPhotoToThumbnail(dialog,dialog.querySelector('img'),thumbnail,()=>{if(closingGeneration===generation&&dialog.open)dialog.close();}))return;
  const appearance=getComputedStyle(dialog),backdrop=getComputedStyle(dialog,'::backdrop');
  dialog.style.setProperty('--photo-dismiss-opacity',appearance.opacity);
  dialog.style.setProperty('--photo-dismiss-transform',appearance.transform);
  dialog.style.setProperty('--photo-backdrop-opacity',backdrop.opacity);
  dialog.classList.add('is-closing');
  // Fallback if the browser suppresses animationend (for example, a hidden tab).
  closeTimer=setTimeout(()=>{if(dialog.open)dialog.close();},260);
}
dialog.querySelector('.close').onclick=closePhoto;
dialog.addEventListener('cancel',event=>{event.preventDefault();closePhoto();});
dialog.addEventListener('animationend',event=>{if(event.target===dialog&&event.animationName==='photo-exit'&&dialog.classList.contains('is-closing'))dialog.close();});
dialog.addEventListener('click',event=>{if(event.target===dialog){const rect=dialog.getBoundingClientRect();if(event.clientX<rect.left||event.clientX>rect.right||event.clientY<rect.top||event.clientY>rect.bottom)closePhoto();}});
dialog.addEventListener('close',()=>{photoOpening?.cancel();photoOpening=null;photoSlide.cancel();photoSlide.clearNeighbors();clearTimeout(closeTimer);dialog.classList.remove('is-closing','is-returning');resetPhotoDrag();generation++;originalRequest?.abort();downloadPending=false;preparedFile=null;selected=null;swipeStart=null;pointers.clear();viewerPhotos=[];viewerIndex=-1;dialog.querySelector('img').removeAttribute('src');const restore=viewerReturnFocus;viewerReturnFocus=null;restore?.focus({preventScroll:true});});
document.addEventListener('visibilitychange',()=>{
  if(document.visibilityState==='hidden')hiddenAt??=Date.now();
  else recordVisibleVisit();
});
window.addEventListener('pagehide',()=>{hiddenAt??=Date.now();journalShown=false;photoSlide.cancel();sessionImages.clear();});
window.addEventListener('pageshow',event=>{if(event.persisted)start();});
window.addEventListener('hashchange',()=>{if(/^[a-f0-9]{64}$/.test(location.hash.slice(1)))start();});
start();
