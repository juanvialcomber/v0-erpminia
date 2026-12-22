import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';

export const NIGHTLY_LABEL='nightly-maintenance';
export const COPILOT_ASSIGNEE='copilot-swe-agent[bot]';
export const REPAIR_COMMANDS={
 build:'pnpm build'
};

export function failedSteps(outcomes={}){
 return Object.entries(outcomes).filter(([,outcome])=>outcome==='failure').map(([name])=>name).sort();
}

export function findingFingerprint(steps){
 return createHash('sha256').update([...steps].sort().join('\n')).digest('hex');
}

export function findingMarker(steps){
 return `<!-- nightly-fingerprint: ${findingFingerprint(steps)} -->`;
}

export function issueTitle(steps){
 return `[Nightly repair] ${steps.join(', ')} on main`;
}

export function issueBody({steps,sha,runUrl}){
 const commands=steps.map(step=>`- \`${REPAIR_COMMANDS[step]}\``).join('\n');
 return `${findingMarker(steps)}
## Nightly main audit

The scheduled engineering audit failed on commit \`${sha}\`.

**Failed checks:** ${steps.map(step=>`\`${step}\``).join(', ')}
**Evidence:** ${runUrl}

### Reproduce

${commands}

### Repair contract

- Reproduce first and repair the smallest evidence-backed cause; do not edit tests merely to conceal a runtime regression.
- Add focused regression coverage, then run \`pnpm build\` (which runs MOTIL’s prebuild and postbuild checks).
- Start from current \`main\`, use one branch and one pull request, and document the root cause, changed files, verification, and final head SHA.
- Do not merge, deploy, mutate production data, apply migrations, disable CI, weaken assertions, or add secrets. If a safe repair is not supported by the evidence, document the blocker instead of making a speculative change.
`;
}

export function agentAssignment(repo){
 return {
  target_repo:repo,
  base_branch:'main',
  custom_instructions:'Repair only the failed nightly-audit checks described in this issue. Reproduce first, make the smallest evidence-backed change, preserve all security and test requirements, run pnpm build, including MOTIL’s prebuild and postbuild checks, and open one pull request from current main. Never merge, deploy, mutate production data, apply migrations, disable CI, weaken assertions, or commit secrets. If the evidence does not support a safe repair, document the blocker without changing code.',
  custom_agent:'',
  model:''
 };
}

export const MOTIL_REPO='juanvialcomber/v0-erpminia';

export async function dispatchRepairs({outcomes,repo,sha,runUrl,token,api,enabled=false}){
 if(repo!==MOTIL_REPO)throw Error('MOTIL_NIGHTLY_WRONG_REPOSITORY');
 const steps=failedSteps({build:outcomes?.build});
 if(!steps.length)return {action:'no-findings',steps};
 if(!enabled)return {action:'report-only',steps};
 if(!token)throw Error('MOTIL_NIGHTLY_AGENT_TOKEN_REQUIRED');
 const marker=findingMarker(steps);
 const issues=await api.listOpenIssues(repo,NIGHTLY_LABEL);
 let issue=issues.find(candidate=>candidate.body?.includes(marker));
 const created=!issue;
 if(created){
  issue=await api.createIssue(repo,{title:issueTitle(steps),body:issueBody({steps,sha,runUrl}),labels:[NIGHTLY_LABEL]});
 }else{
  await api.comment(repo,issue.number,`The nightly audit reproduced the same failed checks on \`${sha}\`: ${steps.map(step=>`\`${step}\``).join(', ')}.\n\nEvidence: ${runUrl}`);
 }
 const assigned=(issue.assignees||[]).some(assignee=>assignee.login===COPILOT_ASSIGNEE);
 if(!assigned){
  try{
   await api.assignCopilot(repo,issue.number,agentAssignment(repo));
  }catch(error){
   await api.comment(repo,issue.number,`The audit issue was created, but Copilot could not be dispatched (API status ${error.status||'unknown'}). Verify the nightly agent token and Copilot coding-agent availability, then rerun the workflow.`);
   throw error;
  }
 }
 return {action:created?'created-and-assigned':assigned?'existing-assigned':'existing-and-assigned',issueNumber:issue.number,steps};
}

function githubApi(token){
 async function request(method,path,body){
  const response=await fetch('https://api.github.com'+path,{method,headers:{authorization:`Bearer ${token}`,accept:'application/vnd.github+json','x-github-api-version':'2022-11-28','user-agent':'motil-nightly-repair'},body:body===undefined?undefined:JSON.stringify(body)});
  const text=await response.text();
  let data=null;if(text){try{data=JSON.parse(text);}catch{data=text;}}
  if(!response.ok){const error=Error(`GITHUB_API_${response.status}`);error.status=response.status;throw error;}
  return data;
 }
 return {
  listOpenIssues(repo,label){return request('GET',`/repos/${repo}/issues?state=open&labels=${encodeURIComponent(label)}&per_page=100`);},
  createIssue(repo,body){return request('POST',`/repos/${repo}/issues`,body);},
  comment(repo,number,body){return request('POST',`/repos/${repo}/issues/${number}/comments`,{body});},
  assignCopilot(repo,number,assignment){return request('POST',`/repos/${repo}/issues/${number}/assignees`,{assignees:[COPILOT_ASSIGNEE],agent_assignment:assignment});}
 };
}

async function main(){
 const outcomes={build:process.env.OUTCOME_BUILD};
 const repo=process.env.GITHUB_REPOSITORY;
 const runUrl=`${process.env.GITHUB_SERVER_URL||'https://github.com'}/${repo}/actions/runs/${process.env.GITHUB_RUN_ID}`;
 const result=await dispatchRepairs({outcomes,repo,sha:process.env.GITHUB_SHA,runUrl,token:process.env.MOTIL_NIGHTLY_AGENT_TOKEN,api:githubApi(process.env.MOTIL_NIGHTLY_AGENT_TOKEN)});
 console.log(JSON.stringify(result));
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)await main();
