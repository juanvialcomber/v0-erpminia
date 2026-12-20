export const HANDOFF_PILOT_ORG='2bd7fe06-8e4f-4a3a-b261-e3f5d8aa3dee';

// Links are filtered independently. Viewing a handoff never grants access to
// its source record or implies that the next team accepted it.
export function projectHandoffPilots(access) {
  if (!access || access.organizationId!==HANDOFF_PILOT_ORG) return [];
  const can=key=>access.matrix?.[key]==='LEC'||access.matrix?.[key]==='ED';
  const warehouse=access.admin||can('bodega_inventario');
  const procurement=access.admin||can('fin_compras');
  const maintenance=access.admin||can('mant_operaciones')||can('mant_gerencial');
  const finance=access.admin||can('fin_finanzas');
  // The Project Control portfolio uses these exact cargos (and its own SQL gate).
  const engineering=access.cargo==='JEFE INGENIERIA Y PROYECTOS'&&can('prod_topografia');
  const legal=access.cargo==='Responsable de Legal'&&can('legal_contratos');
  const cases=[];
  if (warehouse||procurement||maintenance||access.manager) cases.push({
    key:'com02',
    title:'De la OC al retiro para una OT',
    chain:'Compras → Bodega → Mantenimiento',
    nextOwner:'Esteban y responsable de la OT',
    nextAction:'Confirmar una OT real de Bodega Central, el material, la cantidad, la unidad y quién retira. No usar un vale de prueba.',
    state:'Selección del caso real por confirmar',
    closeProof:'La recepción, la línea de vale, el movimiento publicado y la asignación a la misma OT deben quedar vinculados. Que el vale diga entregado no prueba por sí solo la salida o la asignación.',
    canCompare:warehouse||procurement,
    stages:[
      {area:'Compras', title:'Identificar la línea de OC',proof:'Confirmar la OC de origen y qué cantidad se pidió y aceptó, sin mezclar OC históricas o de prueba.',
        link:procurement?{href:'/dashboard/compras/flujo#revision-recepcion-com02',label:'Consultar la OC en Compras'}:null},
      {area:'Bodega', title:'Contrastar recepción, vale y salida',proof:'Revisar la línea exacta del vale y su respaldo de stock. Una anotación de entrega no sustituye el movimiento.',
        link:warehouse?{href:'/dashboard/bodega/conciliar',label:'Revisar el vale en Bodega'}:null},
      {area:'Mantenimiento', title:'Comprobar la asignación',proof:'Verificar que el material y la cantidad efectivamente entregados correspondan a esa OT y a su receptor.',
        link:maintenance?{href:'/dashboard/mantenimiento/ordenes-trabajo',label:'Abrir órdenes de trabajo'}:null},
    ],
  });
  // No RPR case identifiers or links in the response outside these source roles.
  if (engineering||legal||finance) cases.push({
    key:'servicio',
    title:'Factura 55 de RPR',
    chain:'Ingeniería → Legal → Finanzas',
    nextOwner:'Ingeniería y área solicitante',
    nextAction:'Localizar el acta o el avance visado que respalda el servicio y confirmar el período y las partidas que cubre.',
    state:'Conformidad por verificar',
    closeProof:'Contrastar conformidad, contrato y factura; verificar el pago por separado. El pago anotado en Laudus no acredita aceptación del servicio ni conciliación bancaria.',
    canCompare:false,
    stages:[
      {area:'Ingeniería',title:'Aportar conformidad del servicio',proof:'Identificar el responsable que recibió el servicio, el documento de conformidad y el período comprobado.',
        link:engineering?{href:'/dashboard/ingenieria/proyectos',label:'Abrir proyectos de Ingeniería'}:null},
      {area:'Legal',title:'Revisar cláusula y respaldo contractual',proof:'Comprobar el contrato o anexo pertinente, sin sustituir la conformidad del área solicitante.',
        link:legal?{href:'/dashboard/legal/casos/rpr-f55',label:'Abrir el expediente en Legal'}:null},
      {area:'Finanzas',title:'Conciliar la factura y su pago',proof:'Revisar la factura exacta, su OC de origen y las aplicaciones de pago sin confundirlas con la recepción ni cerrar el caso sin respaldo.',
        link:finance?{href:'/dashboard/finanzas/compras?facturaId=49312#consulta-laudus',label:'Abrir factura 55 en Finanzas'}:null},
    ],
  });
  return cases;
}
