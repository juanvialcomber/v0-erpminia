export const dynamic = 'force-dynamic';

import { contractComparison } from '@/lib/legal/contract-control.mjs';
import { NextRequest, NextResponse } from 'next/server';
import { getOrganizationContext } from '@/lib/api/organization-context';
import { getModuleAccessLevel, MODULE_KEYS } from '@/lib/api/module-access';
import { exactLegalContractRows, readLegalContractFocus } from '@/lib/project-control/legal-contract-focus.mjs';

const headers={'Cache-Control':'private, no-store'};
const fail=(status:number,error:string)=>NextResponse.json({error},{status,headers});
const notAvailable=()=>fail(404,'El contrato no está disponible en esta revisión.');

function contractEvidenceStatus(value: unknown) {
  if (value === null) return 'not_registered';
  if (typeof value !== 'string' || !value.trim() || !/^https?:\/\//i.test(value) || /\s/.test(value)) return 'unverifiable';
  try {
    const metadata = new URL(value);
    return metadata.hostname && !metadata.username && !metadata.password ? 'registered' : 'unverifiable';
  } catch {
    return 'unverifiable';
  }
}

export async function GET(request: NextRequest) {
  const context = await getOrganizationContext(request);
  if (!context.ok) return context.response;

  const access = await getModuleAccessLevel(context.userId, context.role, MODULE_KEYS.LEGAL_MODULO);
  if (access !== 'ED' && access !== 'LEC') {
    return fail(403,'No tienes acceso al módulo Legal');
  }

  const focus=readLegalContractFocus(request.nextUrl.searchParams);
  if(focus.kind==='invalid')return fail(400,'El vínculo de revisión no es válido.');
  if(focus.kind==='contract'&&focus.projectId){
    const link=await context.supabase.from('project_control_contract_links')
      .select('id').eq('organization_id',context.organizationId)
      .eq('project_id',focus.projectId).eq('contract_id',focus.contractId).maybeSingle();
    if(link.error)return fail(503,'No se pudo verificar el vínculo contractual.');
    if(!link.data)return notAvailable();
  }

  const query=context.supabase
    .from('contracts')
    .select('id,contract_number,title,contract_type,status,contract_value,currency,paid_amount,execution_percentage,responsible_area,responsible_person,contractor_name,property_name,project_name,review_due_date,end_date,compliance_status,compliance_notes,file_url,updated_at', {count:'exact'})
    .eq('organization_id', context.organizationId);
  const {data,error,count}=await (focus.kind==='contract'?
    query.eq('id',focus.contractId).limit(2):
    query.order('updated_at',{ascending:false}).order('id').limit(500));
  if(error||!data)return fail(503,'No se pudo consultar el control contractual.');
  const exact=exactLegalContractRows(data,focus);
  if(!exact)return notAvailable();
  if(focus.kind==='contract'&&count!==1)return fail(503,'No se pudo verificar el registro contractual.');

  const items = exact.map((row) => {
    const {contractValue, paidAmount, executionPercentage, paidPercentage, delta: deltaPercentagePoints, attentionReason} = contractComparison(row);

    const evidenceStatus = contractEvidenceStatus(row.file_url);

    return {
      id: row.id,
      contract_number: row.contract_number,
      title: row.title,
      contract_type: row.contract_type,
      status: row.status,
      contractor_name: row.contractor_name,
      property_name: row.property_name,
      project_name: row.project_name,
      responsible_area: row.responsible_area,
      responsible_person: row.responsible_person,
      contract_value: contractValue,
      currency: row.currency || null,
      paid_amount: paidAmount,
      paid_percentage: paidPercentage,
      execution_percentage: executionPercentage,
      delta_percentage_points: deltaPercentagePoints,
      review_due_date: row.review_due_date,
      end_date: row.end_date,
      compliance_status: row.compliance_status,
      compliance_notes: row.compliance_notes,
      evidence_status: evidenceStatus,
      has_evidence: evidenceStatus === 'registered',
      attention_reason: attentionReason,
      updated_at: row.updated_at,
    };
  });

  return NextResponse.json({
    data: items,
    accessLevel: access,
    coverage: { available: items.length, total: count, complete: count === items.length },
    summary: {
      total: items.length,
      without_financial_comparison: items.filter(item => item.paid_percentage === null).length,
      without_execution: items.filter((item) => item.execution_percentage === null).length,
      payment_ahead_of_execution: items.filter((item) => (item.delta_percentage_points || 0) > 0).length,
      without_evidence: items.filter(item => item.evidence_status === 'not_registered').length,
      evidence_unverifiable: items.filter(item => item.evidence_status === 'unverifiable').length,
      with_attention: items.filter((item) => Boolean(item.attention_reason)).length,
    },
    policy: {
      comparison: 'Pago % = monto pagado / valor contractual. La diferencia se muestra en puntos porcentuales frente al avance físico informado.',
      interpretation: 'Que el pago supere el avance no se declara incumplimiento automáticamente; se presenta como señal para revisión.',
      evidence: 'El registro de respaldo no valida el contenido ni otorga conformidad. Los respaldos no verificables no se cuentan como faltantes.',
    },
  }, {headers});
}
