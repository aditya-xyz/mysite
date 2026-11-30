import {liveMugSource,tickLiveMugFulfillment} from './live-mug-fulfillment.ts';
import {translationPayload,localizeJournal} from './translations.ts';
import {tickCardFallback} from './card-fallback.ts';
import {giftWindow} from './gift-deadline.ts';
import {mugImageResponse} from './mug-images.ts';
import {digitalStatus,digitalImage,prepareDigitalPostcard,claimDigitalPostcard} from './digital-postcards.ts';
import {tickPrintFulfillment} from './handwrytten-fulfillment.ts';
import {reserveSmsSend,SmsBudgetError,type SmsBudgetEnv} from './sms-budget.ts';
import {cleanSmsTests, smsTestRoute, SmsTestProblem} from './sms-tests.ts';
import {handwryttenPreviewStatus,handwryttenPreviewImage} from './handwrytten-previews.ts';
import {keepsakeManifest,keepsakeDefaultImage} from './keepsake-defaults.ts';
import {preparedMugCatalog,preparedMugImage,preparedMugSource,tickPreparedMugs} from './prepared-mugs.ts';
import {deliveryAddressRoute} from './delivery-address.ts';
import type {AddressEnv} from '../admin/src/address-verification.ts';
import {themeAssetManifest,themeAssetResponse} from './theme-assets.ts';
import {mugStatus,createMugOrder,mugOrderArtwork,mugAllowed,mugQuote} from './mug-orders.ts';
import {printfulCatalog,printfulEnabled} from './printful.ts';
import {mugMockupSource,mugMockupResult,cleanMugMockups,lookupMugMockup} from './mug-mockups.ts';
import {clearExpiredAddressVerifications} from './address-state.ts';
import {printStatus,createPrintOrder,printOrderArtwork,PrintProblem,simulatedOrders} from './printing.ts';
import { now, token, digest, cookie, validToken, validCode, sameOrigin, sessionCookie } from "./security.ts";
import { reserveDownload,releaseDownload } from "./downloads.ts";
import { previewDimensions } from "./image-dimensions.ts";
import { invitationAudience, invitationName, invitationMembers, type InvitationAudience } from "./invitations.ts";
import { publishedEdition, clientEdition, visiblePhotos, publishedMugs, type Published } from "./edition.ts";

interface Env extends AddressEnv, SmsBudgetEnv {
  DB: D1Database;
  MEDIA: R2Bucket;
  ASSETS: Fetcher;
  SMS_ENABLED: string;
  PRINT_PROVIDER?:string;
  ORDER_MODE?:string;
  PRINTFUL_ENABLED?:string;
  PRINTFUL_API_TOKEN?:string;
  PRINTFUL_STORE_ID?:string;
  JOURNAL_ORIGIN?:string;
  SOCIAL_JOURNAL_ORIGIN?:string;
  SMS_TEST_ORIGIN?: string;
  TWILIO_ACCOUNT_SID: string;
  TWILIO_API_KEY_SID: string;
  TWILIO_API_KEY_SECRET: string;
  TWILIO_VERIFY_SERVICE_SID: string;
}
interface Invite extends InvitationAudience { version:number; person_id: string | null; edition_year: number; id: string; name: string; phone: string; expires_at: number; challenge_expires_at: number }
interface Photo { id: string; invite_id: string | null; preview_key: string; original_key: string | null; filename: string | null; caption: string; alt: string }
const INVITE = "__Host-year_invite", SESSION = "__Host-year_session";
const RETURN_VISIT_INTERVAL = 30 * 60;
const SMS_TEST_ASSETS = new Set(['/sms-test', '/sms-test/', '/sms-test/index.html', '/sms-test/styles.css', '/sms-test/test.js']);
class Failure extends Error { constructor(public status: number, message: string, public retryAfter?:number, public code?:string) { super(message); } }
const json = (data: unknown, status = 200, headers?: HeadersInit) =>
  Response.json(data, { status, headers });

function browserDevice(headers: Headers) {
  const agent=headers.get('User-Agent')||'';
  if (/iPad|Tablet|Kindle|Silk|PlayBook/i.test(agent)||(/Android/i.test(agent)&&!/Mobile/i.test(agent))) return 'tablet';
  if (headers.get('Sec-CH-UA-Mobile')==='?1'||/iPhone|iPod|Windows Phone|Mobile/i.test(agent)) return 'phone';
  if (/Windows NT|Macintosh|X11|CrOS/i.test(agent)) return 'desktop';
  return 'unknown';
}

async function limited(env: Env, key: string, max: number, seconds: number) {
  // One atomic UPSERT: concurrent requests cannot each claim the final slot.
  const row = await env.DB.prepare(`INSERT INTO rate_limits(key,count,expires_at) VALUES(?1,1,?2)
    ON CONFLICT(key) DO UPDATE SET count=CASE WHEN expires_at<=?3 THEN 1 ELSE count+1 END,
    expires_at=CASE WHEN expires_at<=?3 THEN ?2 ELSE expires_at END RETURNING count,expires_at`)
    .bind(key, now() + seconds, now()).first<{ count: number; expires_at: number }>();
  if (!row || row.count > max) {
    const retryAfter=Math.max(1,(row?.expires_at||now()+seconds)-now()),minutes=Math.ceil(retryAfter/60);
    throw new Failure(429, `A few too many attempts. Please try again in ${minutes} ${minutes===1?'minute':'minutes'}.`,retryAfter);
  }
}
async function requireActive(env:Env,year:number){
  const row=await env.DB.prepare("SELECT is_active,taken_offline_at FROM editions WHERE year=?1").bind(year).first<{is_active:number;taken_offline_at:number|null}>();
  if(row?.taken_offline_at)throw new Failure(409,"This scrapbook has been taken offline. Please check back later.",undefined,"SCRAPBOOK_OFFLINE");
  if(!row?.is_active)throw new Failure(409,"This scrapbook is no longer active. Please ask for a current invitation.");
}
async function invitation(request: Request, env: Env) {
  const raw = cookie(request, INVITE);
  if (!validToken(raw)) throw new Failure(401, "Please open your original invitation link.");
  const row = await env.DB.prepare("SELECT * FROM invites WHERE token_hash=?1 AND revoked_at IS NULL AND expires_at>?2")
    .bind(await digest(raw), now()).first<Invite>();
  if (!row) throw new Failure(401, "This invitation has expired or is no longer available.");
  await requireActive(env,row.edition_year);
  return row;
}
// Hydrate read-only edition/audience context in the same current-session query.
// No authorization cache: revocations, membership and publication changes apply immediately.
async function authenticated(request: Request, env: Env, readContext=false) {
  const raw = cookie(request, SESSION);
  if (!validToken(raw)) throw new Failure(401, "Please verify your invitation to continue.");
  const row = await env.DB.prepare(`SELECT i.*,s.expires_at AS session_expires_at,e.published_version AS media_publication_version,e.is_active AS scrapbook_active,e.taken_offline_at AS scrapbook_offline${readContext?`,e.published_json AS read_edition_json,
    (SELECT json_group_array(alias.id) FROM invites alias WHERE alias.edition_year=i.edition_year
      AND alias.person_id IN (SELECT value FROM json_each(CASE WHEN i.member_ids!='' THEN i.member_ids WHEN i.person_id IS NOT NULL THEN json_array(i.person_id) ELSE '[]' END))) AS read_aliases_json`:''} FROM invites i JOIN sessions s ON s.invite_id=i.id LEFT JOIN editions e ON e.year=i.edition_year
    WHERE s.token_hash=?1 AND s.expires_at>?2 AND i.expires_at>?2 AND i.revoked_at IS NULL`)
    .bind(await digest(raw), now()).first<Invite&{session_expires_at:number;media_publication_version:number;scrapbook_active:number|null;scrapbook_offline:number|null;read_edition_json?:string|null;read_aliases_json?:string}>();
  if (!row) throw new Failure(401, "Your session has ended. Please open your invitation again.");
  if(row.scrapbook_offline)throw new Failure(409,"This scrapbook has been taken offline. Please check back later.",undefined,"SCRAPBOOK_OFFLINE");
  if(!row.scrapbook_active)throw new Failure(409,"This scrapbook is no longer active. Please ask for a current invitation.");
  return row;
}
function readEdition(invite:Awaited<ReturnType<typeof authenticated>>):Published|null {
  return invite.read_edition_json?JSON.parse(invite.read_edition_json):null;
}
function readAudience(invite:Awaited<ReturnType<typeof authenticated>>):string[] {
  return [...new Set([invite.id,...invitationMembers(invite),...JSON.parse(invite.read_aliases_json||'[]') as string[]])];
}
async function body(request: Request) {
  if (!request.headers.get("Content-Type")?.startsWith("application/json")) throw new Failure(415, "JSON required.");
  const text = await request.text();
  if (text.length > 1024) throw new Failure(413, "Request too large.");
  try { return JSON.parse(text) as Record<string, unknown>; }
  catch { throw new Failure(400, "Invalid request."); }
}
function twilioConfigured(env:Env){
  return /^SK[a-f0-9]{32}$/i.test(env.TWILIO_API_KEY_SID || "") && !!env.TWILIO_API_KEY_SECRET &&
    /^VA[a-f0-9]{32}$/i.test(env.TWILIO_VERIFY_SERVICE_SID || "");
}
async function twilio(env: Env, resource: string, params: Record<string, string>) {
  if (!twilioConfigured(env)) {
    throw new Failure(503, "Verification is not configured yet.");
  }
  let response: Response;
  try {
    response = await fetch(`https://verify.twilio.com/v2/Services/${env.TWILIO_VERIFY_SERVICE_SID}/${resource}`, {
      method: "POST",
      headers: { Authorization: "Basic " + btoa(`${env.TWILIO_API_KEY_SID}:${env.TWILIO_API_KEY_SECRET}`), "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(params), signal: AbortSignal.timeout(15000)
    });
  } catch { throw new Failure(503, "The verification service is unavailable. Please try again shortly."); }
  const data = await response.json() as { status?: string; code?: number; sid?: string };
  // Never log provider payloads: they can contain the recipient's phone number.
  if (!response.ok) {
    if (resource === "VerificationCheck" && [400, 404].includes(response.status))
      throw new Failure(400, "That code is incorrect or expired. Please try again or request a new one.");
    throw new Failure(503, "We couldn’t complete verification. Please try again later.");
  }
  return data;
}

// Hold the recipient lock only while Twilio is sending or checking a code.
async function withSmsOperation<T>(env:Env,phone:string,work:()=>Promise<T>):Promise<T>{
  const key='sms-in-flight:'+await digest(phone),stamp=now(),expiresAt=stamp+30;
  const lease=await env.DB.prepare(`INSERT INTO rate_limits(key,count,expires_at) VALUES(?1,1,?2)
    ON CONFLICT(key) DO UPDATE SET expires_at=?2 WHERE expires_at<=?3 RETURNING key`)
    .bind(key,expiresAt,stamp).first();
  if(!lease)throw new Failure(429,"A code request is already in progress. Please try again in a moment.");
  try{return await work();}
  finally{
    await env.DB.prepare('DELETE FROM rate_limits WHERE key=?1 AND expires_at=?2').bind(key,expiresAt).run().catch(()=>{});
  }
}

async function route(request: Request, env: Env, ctx:ExecutionContext, timings:string[]) {
  async function measured<T>(name:string,work:()=>Promise<T>):Promise<T>{
    const start=performance.now();try{return await work();}finally{timings.push(`${name};dur=${(performance.now()-start).toFixed(1)}`);}
  }
  const url = new URL(request.url), path = url.pathname;
  if (request.method === "POST" && !sameOrigin(request)) throw new Failure(403, "Please use this site's invitation page.");
  const smsTestApi = path.startsWith('/api/sms-test/');
  const smsTestAsset = SMS_TEST_ASSETS.has(path);
  if (env.SMS_TEST_ORIGIN) {
    if (url.origin === env.SMS_TEST_ORIGIN) {
      if (path === '/' && ['GET', 'HEAD'].includes(request.method)) return Response.redirect(new URL('/sms-test/', url).href, 302);
      if (!smsTestApi && !smsTestAsset) throw new Failure(404, 'Not found.');
    } else if (smsTestApi || smsTestAsset) {
      throw new Failure(404, 'Not found.');
    }
  }
  if (smsTestApi) {
    if (request.method === 'POST') {
      const hash = await digest(request.headers.get('CF-Connecting-IP') || 'local');
      await limited(env, 'sms-test-ip:' + hash, 60, 3600);
    }
    return smsTestRoute(request, path, env, () => body(request), (resource, params) => twilio(env, resource, params),twilioConfigured(env));
  }
  if (path.startsWith("/api/") && request.method === "POST") {
    const ip = request.headers.get("CF-Connecting-IP") || "local";
    const hash=await digest(ip);
    const interaction=['/api/gift/quote','/api/gift/claim','/api/gift/mockup','/api/gift/mockup/lookup','/api/print/orders','/api/visit'].includes(path)||path.startsWith('/api/delivery-address/');
    if(interaction){
      // Verified app activity has its own network budget; it cannot exhaust login protection.
      // Invalid/expired sessions still consume the original unauthenticated limit.
      try{await authenticated(request,env);}catch(error){await limited(env,'ip:'+hash,60,3600);throw error;}
      await limited(env,'activity-ip:'+hash,600,3600);
    }else await limited(env,'ip:'+hash,60,3600);
  }
  if (path === "/api/open" && request.method === "POST") {
    const data = await body(request);
    if (!validToken(data.token)) throw new Failure(401, "This invitation link is not valid.");
    const tokenHash=await digest(data.token);
    const row = await env.DB.prepare("SELECT id,name,addressed_to,edition_year FROM invites WHERE token_hash=?1 AND revoked_at IS NULL AND expires_at>?2")
      .bind(tokenHash,now()).first<{ id:string;name:string;addressed_to:string|null;edition_year:number }>();
    if (!row) throw new Failure(401, "This invitation link is not valid or has expired.");
    let offline=false;
    try{await requireActive(env,row.edition_year);}catch(error){
      if(error instanceof Failure && error.code==='SCRAPBOOK_OFFLINE')offline=true;
      else throw error;
    }
    const preferred=env.SOCIAL_JOURNAL_ORIGIN||env.JOURNAL_ORIGIN;
    if(preferred && new URL(preferred).origin!==url.origin)return json({redirectUrl:new URL(preferred).origin+"/#"+data.token});
    ctx.waitUntil(env.DB.prepare(`INSERT INTO invitation_activity(invite_id,kind,occurred_at,device)
      SELECT id,'link',?1,?2 FROM invites WHERE token_hash=?3 AND revoked_at IS NULL AND expires_at>?1`)
      .bind(now(),browserDevice(request.headers),tokenHash).run().catch(()=>console.error('Could not record invitation link activity.')));
    const sessionToken=cookie(request,SESSION);
    const sameSession=!offline&&validToken(sessionToken)&&await env.DB.prepare(
      'SELECT 1 FROM sessions WHERE token_hash=?1 AND invite_id=?2 AND expires_at>?3'
    ).bind(await digest(sessionToken),row.id,now()).first();
    const headers=new Headers();headers.append("Set-Cookie",sessionCookie(INVITE,data.token,86400));
    if(!sameSession)headers.append("Set-Cookie",sessionCookie(SESSION,"",0));
    if(offline)return json({offline:true},200,headers);
    return json({ name: invitationName(row) }, 200, headers);
  }
  if (path === "/api/invitation" && request.method === "GET") {
    const i = await invitation(request, env);
    const edition = await publishedEdition(env.DB,i.edition_year);
    if (!edition && i.edition_year !== 2026) throw new Failure(409,"This scrapbook hasn’t been published yet. Please check back later.");
    return json({ ...localizeJournal({photos:[]},await translationPayload(env.DB,i.edition_year,i.language)),year:i.edition_year,name: invitationName(i), verificationName:i.name, phoneHint: i.phone.slice(-4), smsEnabled: env.SMS_ENABLED === "true",
      ...(edition ? { title:edition.title,authors:edition.authors,intro:edition.intro } : {}) });
  }
  if (path === "/api/send" && request.method === "POST") {
    const i = await invitation(request, env);
    if (i.edition_year !== 2026 && !await publishedEdition(env.DB,i.edition_year)) throw new Failure(409,"This scrapbook hasn’t been published yet. Please check back later.");
    if (env.SMS_ENABLED !== "true") throw new Failure(503, "Your invitation is ready. Text verification will be enabled soon.");
    return withSmsOperation(env,i.phone,async()=>{
      await limited(env, `send:${i.id}`, 5, 3600);
      // A budget rejection preserves any code the guest already received.
      await reserveSmsSend(env);
      const stamp=now();
      const challenge=await env.DB.prepare(`UPDATE invites SET last_sent_at=max(last_sent_at+1,?1),challenge_expires_at=0,attempts=0
        WHERE id=?2 AND version=?3 AND revoked_at IS NULL AND expires_at>?1 RETURNING last_sent_at`)
        .bind(stamp,i.id,i.version).first<{last_sent_at:number}>();
      if(!challenge)throw new Failure(401,"This invitation changed. Please reopen your invitation.");
      const result = await twilio(env, "Verifications", { To: i.phone, Channel: "sms" });
      if (result.status !== "pending") throw new Failure(503, "The text could not be sent. Please try again later.");
      const sent=await env.DB.prepare(`UPDATE invites SET challenge_expires_at=?1,opened_at=coalesce(opened_at,?6),open_count=open_count+1
        WHERE id=?2 AND last_sent_at=?3 AND version=?4 AND revoked_at IS NULL AND expires_at>?5 RETURNING id`)
        .bind(stamp+600,i.id,challenge.last_sent_at,i.version,now(),stamp).first();
      if(!sent)throw new Failure(401,"This invitation changed. Please reopen your invitation.");
      return json({sent:true,retryAfter:0});
    });
  }
  if (path === "/api/verify" && request.method === "POST") {
    const i = await invitation(request, env), {code} = await body(request);
    if (!validCode(code)) throw new Failure(400, "Enter the six-digit code from your text.");
    return withSmsOperation(env,i.phone,async()=>{
      await limited(env, `check:${i.id}`, 15, 3600);
      const claim = await env.DB.prepare(`UPDATE invites SET attempts=attempts+1 WHERE id=?1 AND attempts<5
        AND challenge_expires_at>?2 AND revoked_at IS NULL AND expires_at>?2 AND version=?3 RETURNING last_sent_at`)
        .bind(i.id, now(),i.version).first<{ last_sent_at: number }>();
      if (!claim) throw new Failure(429, "Please request a fresh code before trying again.");
      const result = await twilio(env, "VerificationCheck", { To: i.phone, Code: code });
      if (result.status !== "approved") throw new Failure(400, "That code didn’t match. Please try again.");
      const consumed = await env.DB.prepare(`UPDATE invites SET challenge_expires_at=0
        WHERE id=?1 AND last_sent_at=?2 AND challenge_expires_at>?3 AND revoked_at IS NULL AND expires_at>?3 AND version=?4 RETURNING id`)
        .bind(i.id, claim.last_sent_at, now(),i.version).first();
      if (!consumed) throw new Failure(400, "This code has already been used or expired. Request a new code.");
      const raw = token(), expiry = Math.min(now() + 7 * 86400, i.expires_at);
      await env.DB.prepare("INSERT INTO sessions(token_hash,invite_id,expires_at) VALUES(?1,?2,?3)")
        .bind(await digest(raw), i.id, expiry).run();
      return json({ verified: true }, 200, { "Set-Cookie": sessionCookie(SESSION, raw, expiry - now()) });
    });
  }
  if (path === "/api/logout" && request.method === "POST") {
    const raw = cookie(request, SESSION);
    if (validToken(raw)) await env.DB.prepare("DELETE FROM sessions WHERE token_hash=?1").bind(await digest(raw)).run();
    return json({ loggedOut: true }, 200, { "Set-Cookie": sessionCookie(SESSION, "", 0) });
  }
  if (path === '/api/visit' && request.method === 'POST') {
    const invite = await authenticated(request,env);
    const stamp = now();
    const switchOnly=url.searchParams.get('device-change-only')==='1';
    // The first observed visit sets the baseline. A known device change bypasses the cooldown.
    // The condition and the activity trigger run in one write, including when multiple tabs report at once.
    await env.DB.prepare(`UPDATE invites
      SET return_visits=return_visits+(last_visit_at IS NOT NULL),last_visit_at=?1,last_visit_device=?5
      WHERE id=?2 AND version=?3 AND (
        (?6=0 AND (last_visit_at IS NULL OR last_visit_at<=?4))
        OR (last_visit_device IS NOT NULL AND last_visit_device<>'unknown' AND ?5<>'unknown' AND last_visit_device<>?5)
      )`)
      .bind(stamp,invite.id,invite.version,stamp-RETURN_VISIT_INTERVAL,browserDevice(request.headers),Number(switchOnly)).run();
    return new Response(null,{status:204});
  }
  if(path==='/api/delivery-address'||path.startsWith('/api/delivery-address/')){
    const invite=await authenticated(request,env);
    if(request.method==='POST')await limited(env,'delivery:'+invite.id+':'+path.split('/').pop(),path.endsWith('/verify')?5:30,600);
    const response=await deliveryAddressRoute(request,env,invite,path,()=>body(request));
    if(response)return response;
  }
  if(path==='/api/gift/deadline'&&request.method==='GET')return json(await giftWindow(env.DB,await authenticated(request,env)));
  if(path==='/api/gift/status'&&request.method==='GET')return json(await mugStatus(request,env,await authenticated(request,env)));
  const liveSource=/^\/api\/gift\/order-source\/([a-f0-9]{64})$/.exec(path);
  if(liveSource&&['GET','HEAD'].includes(request.method))return liveMugSource(env,liveSource[1]);
  const preparedSource=/^\/api\/gift\/prepared-source\/([a-f0-9]{64})$/.exec(path);
  if(preparedSource&&['GET','HEAD'].includes(request.method))return preparedMugSource(env,preparedSource[1]);
  const preparedImage=/^\/api\/gift\/previews\/([a-f0-9]{64})$/.exec(path);
  if(preparedImage&&request.method==='GET'){const invite=await authenticated(request,env);if(!await mugAllowed(env,invite))throw new PrintProblem(403,'Mug previews are unavailable.');return preparedMugImage(env,invite,preparedImage[1]);}
  const mockupSource=/^\/api\/gift\/mockup-source\/([a-f0-9]{64})$/.exec(path);
  if(mockupSource&&['GET','HEAD'].includes(request.method))return mugMockupSource(env,mockupSource[1]);
  if(path==='/api/gift/mockup'&&request.method==='POST')throw new PrintProblem(410,'Mug previews now use the prepared catalog.');
  if(path==='/api/gift/mockup/lookup'&&request.method==='POST'){
    const invite=await authenticated(request,env);await limited(env,'mug-cache:'+invite.id,120,600);
    return json(await lookupMugMockup(env,invite,await body(request)));
  }
  const mockup=/^\/api\/gift\/mockup\/([a-f0-9]{64})(\/image)?$/.exec(path);
  if(mockup&&request.method==='GET')return mugMockupResult(request,env,await authenticated(request,env),mockup[1],!!mockup[2]);
  if(path==='/api/gift/catalog'&&request.method==='GET'){
    const invite=await authenticated(request,env);if(!await mugAllowed(env,invite))throw new PrintProblem(403,'Complimentary mugs are not enabled for this invitation.');
    await limited(env,'mug-catalog:'+invite.id,30,600);return json(await preparedMugCatalog(env,invite.edition_year,true)||await printfulCatalog(env));
  }
  if((path==='/api/gift/quote'||path==='/api/gift/claim')&&request.method==='POST'){
    const invite=await authenticated(request,env);
    if(path.endsWith('/claim'))await limited(env,'mug-claim:'+invite.id,20,600);
    else if(printfulEnabled(env)){await limited(env,'mug-estimate:'+invite.id,20,600);await limited(env,'mug-estimate:global',12,60);}
    if(path.endsWith('/quote'))return json(await mugQuote(request,env,invite,await body(request)));
    const result=await createMugOrder(request,env,invite,await body(request));
    if(result.claim?.live&&!result.reused)ctx.waitUntil(tickLiveMugFulfillment(env,result.claim.id));
    return json(result);
  }
  const mugProof=/^\/api\/gift\/orders\/(mug-[a-z0-9]+)\/(artwork|mockup)$/.exec(path);
  if(mugProof&&request.method==='GET')return mugOrderArtwork(env,await authenticated(request,env),mugProof[1],mugProof[2]==='mockup');
  const defaultKeepsake=/^\/api\/keepsake\/default\/([a-f0-9]{32,64})\/(moss|classic|santa|starry-night|evergreen|winterlight)$/.exec(path);
  if(defaultKeepsake&&request.method==='GET')return keepsakeDefaultImage(env,await authenticated(request,env),defaultKeepsake[1],defaultKeepsake[2]);
  const printProof=/^\/api\/print\/orders\/(print-[a-z0-9-]+)\/(artwork|default-artwork)$/.exec(path);
  if(printProof&&request.method==='GET')return printOrderArtwork(env,await authenticated(request,env),printProof[1],printProof[2]==='default-artwork');
  if(path==='/api/print/previews'&&request.method==='POST'){await authenticated(request,env);throw new PrintProblem(410,'Postcard previews are now generated locally. Reopen your postcard.');}
  const pictureProof=/^\/api\/print\/previews\/([a-f0-9]{64})(?:\/(front|inside|back))?$/.exec(path);
  if(pictureProof&&request.method==='GET'){const invite=await authenticated(request,env);return pictureProof[2]?handwryttenPreviewImage(env,invite,pictureProof[1],pictureProof[2]):json(await handwryttenPreviewStatus(env,invite,pictureProof[1]));}
  if(path==='/api/print/digital/prepare'&&request.method==='POST'){
    const invite=await authenticated(request,env);
    await limited(env,'digital-postcard-prepare:'+invite.id,20,600);
    return json(await prepareDigitalPostcard(env,invite,(await body(request)).confirmed));
  }
  if(path==='/api/print/digital'){
    const invite=await authenticated(request,env);
    if(request.method==='GET')return json(await digitalStatus(env,invite));
    if(request.method==='POST'){await limited(env,'digital-postcard:'+invite.id,20,600);return json(await claimDigitalPostcard(request,env,invite));}
  }
  const digital=/^\/api\/print\/digital\/(image|default\/(starry-night|evergreen|winterlight))$/.exec(path);
  if(digital&&request.method==='GET')return digitalImage(env,await authenticated(request,env),digital[2]);
  if(path==='/api/print/status'&&request.method==='GET')return json(await printStatus(request,env,await authenticated(request,env)));
  if(path==='/api/print/orders'&&request.method==='POST'){const invite=await authenticated(request,env);await limited(env,'print-claim:'+invite.id,20,600);const result=await createPrintOrder(request,env,invite);return json(result);}
  const theme=/^\/api\/theme\/(welcome|gift|closing)$/.exec(path);
  if(theme&&request.method==='GET'){
    const invite=await authenticated(request,env);
    const response=await themeAssetResponse(env.MEDIA,invite.edition_year,theme[1]);
    if(!response)throw new Failure(404,'Theme photo not found.');
    return response;
  }
  if (path === "/api/journal" && request.method === "GET") {
    const i = await measured('auth',()=>authenticated(request, env,true));
    const edition = readEdition(i),audience=readAudience(i);
    if (edition) {
      const [translation,themeAssets,gifts]=await measured('journal',()=>Promise.all([
        translationPayload(env.DB,i.edition_year,i.language),measured('theme',()=>themeAssetManifest(env.MEDIA,i.edition_year)),
        measured('gifts',async()=>{const window=await giftWindow(env.DB,i);const [keepsake,giftStatus]=await Promise.all([
          keepsakeManifest(env,i,visiblePhotos(edition,i.id,audience).filter(p=>p.recipients.length).length,window),mugStatus(request,env,i,window)
        ]);return {window,keepsake,giftStatus};})
      ]));
      const {window,keepsake,giftStatus}=gifts;
      const data=localizeJournal(clientEdition(edition,i.id,invitationName(i),i.edition_year,audience),translation);
      Object.assign(data,{mediaCacheScope:await digest(JSON.stringify(["display",cookie(request,SESSION),i.id,i.version,i.media_publication_version,edition])),mediaCacheExpiresAt:Math.min(i.expires_at,i.session_expires_at),householdSize:new Set(invitationMembers(i)).size,shareSocials:!!i.share_socials,themeAssets,giftWindow:window});
      Object.assign(data,{keepsake});
      if(!giftStatus.eligible){data.gift.enabled=false;data.gift.designs=[];}
      const claim=giftStatus.claim;
      Object.assign(data.gift,{hasOrder:!!claim,claim:claim?{designId:claim.designId,status:claim.status,approvalRequired:claim.approvalRequired,configuration:claim.configuration,design:claim.design,...(claim.live?{live:true,fulfillment:claim.fulfillment,fulfillmentError:claim.fulfillmentError}: {})}:null,orderingEnabled:giftStatus.eligible&&(giftStatus.mode==='live'||simulatedOrders(request,env)),mode:giftStatus.mode,livePricing:printfulEnabled(env)});
      // Old publications remain unchanged; resolve missing preview dimensions read-only.
      for(let offset=0;offset<data.photos.length;offset+=8)await Promise.all(data.photos.slice(offset,offset+8).map(async photo=>{
        if(!photo.width||!photo.height)Object.assign(photo,await previewDimensions(env.MEDIA,edition.photos.find(p=>p.id===photo.id)!.preview_key));
      }));
      return json(data);
    }
    if (i.edition_year !== 2026) throw new Failure(409,"This scrapbook hasn’t been published yet. Please check back later.");
    const photos = await env.DB.prepare(`SELECT id,caption,alt,invite_id,preview_key,original_key FROM photos
      WHERE invite_id IS NULL OR invite_id IN (SELECT value FROM json_each(?1)) ORDER BY invite_id IS NULL,sort_order,id`).bind(JSON.stringify(audience)).all<Photo>();
    return json({ year:i.edition_year,householdSize:new Set(invitationMembers(i)).size,name: invitationName(i), verificationName:i.name,shareSocials:!!i.share_socials, photos: await Promise.all(photos.results.map(async p => ({ id: p.id, caption: p.caption, alt: p.alt,...await previewDimensions(env.MEDIA,p.preview_key),
      personal: p.invite_id !== null, src: `/api/media/${p.id}`,viewerSrc:`/api/media/${p.id}/viewer`, canSave: !!p.invite_id && !!p.original_key }))) });
  }
  const mug=/^\/api\/mugs\/([a-z0-9-]+)(\/display)?$/.exec(path);
  if(mug&&request.method==='GET'){
    const invite=await authenticated(request,env),edition=await publishedEdition(env.DB,invite.edition_year);
    const design=edition&&await mugAllowed(env,invite)?publishedMugs(edition).find(d=>d.id===mug[1]):null;
    if(!design||(url.searchParams.has('version')&&url.searchParams.get('version')!==design.cutoutVersion))throw new Failure(404,'Mug photo not found.');
    const image=await mugImageResponse(env.MEDIA,invite.edition_year,design,!!mug[2]);
    if(!image)throw new Failure(404,'Mug photo not found.');
    return image;
  }
  const media = /^\/api\/media\/([a-z0-9-]+)(\/(original|viewer))?$/.exec(path);
  if (media && request.method === "GET") {
    const i=await measured('auth',()=>authenticated(request,env,true)),edition=readEdition(i),original=media[3]==="original";
    let key:string|null,filename:string,mime:string;
    if(edition){
      const p=visiblePhotos(edition,i.id,readAudience(i)).find(p=>p.id===media[1]);
      if(!p||(original&&(!p.recipients.length||!p.original_key)))throw new Failure(404,"Photo not found.");
      key=original?p.original_key:media[3]==="viewer"?(p.viewer_key||p.preview_key):p.preview_key;
      filename=p.filename;mime=original?p.mime:"image/jpeg";
    }else{
      if(i.edition_year!==2026)throw new Failure(404,"Photo not found.");
      const p=await env.DB.prepare("SELECT * FROM photos WHERE id=?1 AND (invite_id IS NULL OR invite_id IN (SELECT value FROM json_each(?2)))")
        .bind(media[1],JSON.stringify(readAudience(i))).first<Photo>();
      if(!p||(original&&(!p.invite_id||!p.original_key)))throw new Failure(404,"Photo not found.");
      key=original?p.original_key:p.preview_key;filename=p.filename||"photo.jpg";mime=original?"":"image/jpeg";
    }
    if(!key)throw new Failure(404,"Photo not found.");
    const reservation=original?await reserveDownload(env.DB,i.id,media[1],now()):null;
    if(reservation&&!reservation.allowed)throw new Failure(429,"You’ve reached five original downloads for this photo. Your allowance resets within 24 hours.",reservation.retryAfter);
    let file:R2ObjectBody|null;
    try{file=await measured('storage',()=>env.MEDIA.get(key));}catch{
      if(reservation?.allowed)await releaseDownload(env.DB,i.id,media[1],reservation.windowStart);
      throw new Failure(503,"The original could not be retrieved. Please try again.");
    }
    if(!file){if(reservation?.allowed)await releaseDownload(env.DB,i.id,media[1],reservation.windowStart);throw new Failure(404,"Photo not found.");}
    const headers=new Headers({"Content-Type":mime||file.httpMetadata?.contentType||"image/jpeg"});
    if(original){headers.set("Content-Disposition",`attachment; filename="${filename.replace(/[^a-zA-Z0-9._-]/g,"_")}"`);if(reservation?.allowed)headers.set("X-Downloads-Remaining",String(reservation.remaining));}
    return new Response(file.body,{headers});
  }
  if (path.startsWith("/api/")) throw new Failure(404, "Not found.");
  if (!["GET", "HEAD"].includes(request.method)) throw new Failure(405, "Method not allowed.");
  // Assets contain only the app shell; no personal media or invitation data.
  return env.ASSETS.fetch(request);
}

export default {
  async fetch(request: Request, env: Env, ctx:ExecutionContext) {
    const requestStarted=performance.now(),timings:string[]=[];
    let response: Response;
    try { response = await route(request, env, ctx,timings); }
    catch (error) {
      if (error instanceof PrintProblem || error instanceof Failure || error instanceof SmsBudgetError || error instanceof SmsTestProblem) {
        const retryAfter = error.retryAfter;
        const code = error instanceof Failure || error instanceof SmsBudgetError ? error.code : undefined;
        response = json({error: error.message, ...(code ? {code} : {}), ...(retryAfter ? {retryAfter} : {})}, error.status,
          retryAfter ? {'Retry-After': String(retryAfter)} : undefined);
      } else {
        response = json({error: 'Something went wrong. Please try again later.'}, 500);
      }
    }
    const headers = new Headers(response.headers);
    headers.set("Server-Timing",[...timings,`app;dur=${(performance.now()-requestStarted).toFixed(1)}`].join(", "));
    const assetUrl=new URL(request.url),versionedShell=/^\/(app\.bundle\.js|app\.styles\.css|theme\.js|fonts\/(asap-variable\.woff2|caveat-400\.ttf))$/.test(assetUrl.pathname)&&/^[a-f0-9]{16}$/.test(assetUrl.searchParams.get('v')||'')&&response.status===200;
    headers.set("Cache-Control",versionedShell?"public, max-age=31536000, immutable":"no-store, private");
    headers.set("Referrer-Policy", "no-referrer");
    headers.set("X-Content-Type-Options", "nosniff");
    headers.set("X-Frame-Options", "DENY");
    headers.set("X-Robots-Tag", "noindex, nofollow, noarchive");
    headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
    headers.set("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' blob:; connect-src 'self'; font-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
    if (new URL(request.url).protocol === "https:") headers.set("Strict-Transport-Security", "max-age=31536000");
    return new Response(response.body, { status: response.status, headers });
  },
  async scheduled(_event: ScheduledEvent, env: Env) {
    const nightly=_event.cron==='23 9 * * *';
    const jobs:Array<[string,()=>Promise<unknown>]>=[
      ['card fallback',()=>tickCardFallback(env)],
      ['postcard fulfillment',()=>tickPrintFulfillment(env)],
      ['mug fulfillment',()=>tickLiveMugFulfillment(env)],
      ['prepared mug previews',()=>tickPreparedMugs(env,nightly)]
    ];
    if(nightly)jobs.unshift(
      ['address cleanup',()=>clearExpiredAddressVerifications(env.DB)],
      ['legacy mug cleanup',()=>cleanMugMockups(env)],
      ['SMS test cleanup',()=>cleanSmsTests(env.DB)],
      ['session cleanup',()=>env.DB.batch([
        env.DB.prepare('DELETE FROM contact_address_checks WHERE expires_at<=?1').bind(now()),
        env.DB.prepare('DELETE FROM sessions WHERE expires_at<=?1').bind(now()),
        env.DB.prepare('DELETE FROM rate_limits WHERE expires_at<=?1').bind(now())
      ])]
    );
    const errors:unknown[]=[];
    for(const [name,run] of jobs){
      try{await run();}catch(error){console.error('Scheduled task failed',name,error);errors.push(error);}
    }
    if(errors.length)throw new AggregateError(errors,'One or more scheduled tasks failed');
  }
};
