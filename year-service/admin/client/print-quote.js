const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function printQuoteMarkup(quote){
 if(!quote)return '<p class="hint">Get a pricing preview for one folded card, including postage and tax.</p>';
 const hint=quote.source==='handwrytten-live-basket'
  ?(quote.submitted?'Handwrytten live order submitted at this checkout total.':quote.submitAttempted?'Handwrytten live checkout total. Submission is awaiting confirmation.':'Handwrytten live checkout total.')
  :quote.source==='handwrytten-test-basket'
   ?(quote.submitted?'Handwrytten Test Mode order submitted at this checkout total. No physical mail; temporary payment authorization possible.':quote.quoteOnly?'Handwrytten destination-aware Test Mode quote. The unsent draft was removed; no order was submitted.':'Handwrytten destination-aware checkout total. No order submitted yet.')
   :'Handwrytten pricing preview. Final checkout pricing may change.';
 const money=value=>new Intl.NumberFormat(undefined,{style:'currency',currency:'USD'}).format(value/100),a=quote.amounts;
 return `<section class="print-quote" aria-label="Handwrytten checkout total"><h3>Checkout total <span class="badge">Pricing preview · USD</span></h3><dl>${[['Folded card',a.card],['Postage',a.postage],['Shipping',a.shipping],...(a.inserts?[['Inserts',a.inserts]]:[]),...(a.bundles?[['Bundles',a.bundles]]:[]),['Tax',a.tax]].map(([label,value])=>`<div><dt>${label}</dt><dd>${money(value)}</dd></div>`).join('')}<div class="print-quote-total"><dt>Total</dt><dd>${money(a.total)}</dd></div></dl><p class="hint">One card · ${quote.destination?'Standard mail to '+esc(quote.destination):'Standard US mail'}<br>Quoted ${esc(new Date(quote.quotedAt*1000).toLocaleString())}</p><p class="hint">Return address: ${esc([quote.sender.name,quote.sender.line1,`${quote.sender.city}, ${quote.sender.state} ${quote.sender.postalCode}`].join(' · '))}</p><p class="hint">${hint}</p></section>`;
}
