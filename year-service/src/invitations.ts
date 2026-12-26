export interface InvitationAudience { language?:string; id:string; person_id:string|null; edition_year:number; member_ids:string; addressed_to:string|null; name:string; share_socials?:number; allow_mug?:number; mug_cutoff_exempt?:number; postcard_cutoff_exempt?:number; allow_print?:number; allow_paperless?:number; print_address_key?:string|null }
export const invitationName = (invite: Pick<InvitationAudience,'addressed_to'|'name'>) => invite.addressed_to || invite.name;
export const invitationMembers = (invite: Pick<InvitationAudience,'member_ids'|'person_id'>):string[] =>
  invite.member_ids ? JSON.parse(invite.member_ids) : invite.person_id ? [invite.person_id] : [];
// Include aliases from old published manifests, restricted to this scrapbook.
export async function invitationAudience(db:D1Database, invite:InvitationAudience):Promise<string[]> {
  const members=invitationMembers(invite);
  const aliases=await db.prepare(`SELECT id FROM invites WHERE edition_year=?1 AND person_id IN (SELECT value FROM json_each(?2))`)
    .bind(invite.edition_year,JSON.stringify(members)).all<{id:string}>();
  return [...new Set([invite.id,...members,...aliases.results.map(p=>p.id)])];
}

async function invitationFullNames(db:D1Database, invite:InvitationAudience):Promise<string[]> {
  const members=invitationMembers(invite);
  if(!members.length)return [];
  const rows=await db.prepare(`SELECT p.name FROM json_each(?1) member JOIN people p ON p.id=member.value ORDER BY CAST(member.key AS INTEGER)`)
    .bind(JSON.stringify(members)).all<{name:string}>();
  return rows.results.map(person=>person.name.trim().replace(/\s+/g,' ')).filter(Boolean);
}

export async function invitationRecipientName(db:D1Database, invite:InvitationAudience, fallback:string):Promise<string> {
  return (await invitationFullNames(db,invite)).join(' & ') || fallback;
}
