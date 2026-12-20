import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {ganttCommitmentHref,readGanttCommitmentId} from '../lib/gerencia/gantt-commitment-link.mjs';

const id='A2645D37-57BF-4F99-BCC3-32B9771DD5C5';
const lower=id.toLowerCase();
const source=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');

test('notification links normalize only exact UUIDs and otherwise retain the safe Actions destination',()=>{
 assert.equal(readGanttCommitmentId(id),lower);
 assert.equal(ganttCommitmentHref(id),'/dashboard/acciones?ganttCommitment='+lower);
 for(const malformed of [undefined,'',null,[id],` ${id}`,`${id}\n`,'../../dashboard',`${id}&scope=team`,`%20${id}`]){
  assert.equal(readGanttCommitmentId(malformed),null);
  assert.equal(ganttCommitmentHref(malformed),'/dashboard/acciones');
 }
});

test('the focus query remains scoped to this user and the Gantt read and write permissions',()=>{
 const route=source('app/api/actions/commitments/route.ts');
 assert.match(route,/focus.length!==1\|\|!commitmentId\|\|area!==null/);
 assert.match(route,/const showTeam = !commitmentId && isAdmin && params.get\('scope'\) === 'team'/);
 assert.match(route,/\.eq\('organization_id', ctx.organizationId\)/);
 assert.match(route,/if \(!showTeam\) query = query.eq\('assignee_profile_id', ctx.userId\)/);
 assert.match(route,/query.eq\('id',commitmentId\).like\('source_reference','gantt-review:%'\).limit\(1\)/);
 assert.match(route,/!await canAccessException\(ctx.userId,ctx.role,row.source_reference\)\)continue/);
 assert.match(route,/canAccessException\(ctx.userId,ctx.role,row.source_reference,true\)/);
 assert.match(source('components/messages/message-notifications.tsx'),/href=\{ganttCommitmentHref\(item.id\)\}/);
});
