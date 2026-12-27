// Read-only inventory evidence. Workbook rows are not canonical asset identities.
// An absent value remains unknown; an imported amount never becomes a canonical cost.
const present = (value) => typeof value === 'string' && value.trim() !== '';
const knownNumber = (value) => (typeof value === 'number' || present(value)) && Number.isFinite(Number(value));
const validCost = (value) => knownNumber(value) && Number(value) >= 0;

export function buildAssetInventoryQuality(assets, financialRows, sourceAvailable) {
  // Compare all canonical codes, including inactive identities, before preparing a label.
  const codeKey = (value) => present(value) ? value.trim().normalize('NFC').toLowerCase() : null;
  const codeCounts = new Map();
  for (const asset of assets) {
    const key = codeKey(asset.asset_code);
    if (key !== null) codeCounts.set(key, (codeCounts.get(key) || 0) + 1);
  }
  const labelPreparation = { uniqueCodes: 0, missingCodes: 0, ambiguousCodes: 0, physicalVerification: 'not_evaluated' };
  const groups = new Map();
  const ids = new Set(assets.map((row) => row.id));
  if (ids.size !== assets.length) throw new Error('Duplicate canonical asset identity');
  if (new Set(financialRows.map((row) => row.id)).size !== financialRows.length) throw new Error('Duplicate financial source row');
  if (!sourceAvailable && financialRows.length) throw new Error('Financial rows without a source');
  const financial = sourceAvailable ? {
    sourceRows: financialRows.length, linkedRows: 0, unlinkedRows: 0, inactiveRows: 0, danglingRows: 0,
  } : null;
  if (financial) {
    const activeIds = new Set(assets.filter((row) => row.is_active === true).map((row) => row.id));
    for (const row of financialRows) {
      if (row.economic_identity_conflict !== null && typeof row.economic_identity_conflict !== 'boolean') throw new Error('Invalid financial conflict flag');
      if (!present(row.canonical_asset_id)) {
        financial.unlinkedRows++;
        continue;
      }
      financial.linkedRows++;
      if (!ids.has(row.canonical_asset_id)) financial.danglingRows++;
      else if (!activeIds.has(row.canonical_asset_id)) financial.inactiveRows++;
      const list = groups.get(row.canonical_asset_id) || [];
      list.push(row);
      groups.set(row.canonical_asset_id, list);
    }
  }
  const summary = {
    activeAssets: 0, missingLocation: 0, missingCostCenter: 0, missingAcquisitionDate: 0,
    missingCanonicalCost: 0, singleUnflagged: 0, conflicts: 0, noFinancialLink: 0,
    backedBookValue: 0, rowsToReview: 0,
  };
  const rows = [];
  for (const asset of assets) {
    if (asset.is_active !== true) continue;
    summary.activeAssets++;
    const issues = [];
    if (!present(asset.location)) { summary.missingLocation++; issues.push('location'); }
    if (!present(asset.cost_center_code)) { summary.missingCostCenter++; issues.push('cost_center'); }
    if (!present(asset.acquisition_date)) { summary.missingAcquisitionDate++; issues.push('acquisition_date'); }
    if (!validCost(asset.acquisition_cost)) { summary.missingCanonicalCost++; issues.push('canonical_cost'); }
    const linked = groups.get(asset.id) || [];
    let financeStatus = 'source_unavailable';
    let bookValue = null;
    let bookValueSource = null;
    const key = codeKey(asset.asset_code);
    const labelStatus = key === null ? 'missing_code' : codeCounts.get(key) === 1 ? 'unique_code' : 'ambiguous_code';
    if (labelStatus === 'missing_code') labelPreparation.missingCodes++;
    else if (labelStatus === 'ambiguous_code') labelPreparation.ambiguousCodes++;
    else labelPreparation.uniqueCodes++;
    if (sourceAvailable) {
      if (!linked.length) {
        financeStatus = 'unlinked'; summary.noFinancialLink++; issues.push('financial_identity');
      } else if (linked.length > 1 || linked.some((row) => row.economic_identity_conflict === true)) {
        financeStatus = 'conflict'; summary.conflicts++; issues.push('financial_conflict');
      } else {
        financeStatus = 'single_source';
        summary.singleUnflagged++;
        if (knownNumber(linked[0].net_book_value)) {
          bookValue = Number(linked[0].net_book_value);
          summary.backedBookValue++;
          const evidence = linked[0];
          if (present(evidence.source_sheet) && Number.isSafeInteger(evidence.source_row) && evidence.source_row > 0 &&
              typeof evidence.source_sha256 === 'string' && /^[a-f0-9]{64}$/i.test(evidence.source_sha256)) {
            bookValueSource = { sheet: evidence.source_sheet, row: evidence.source_row, sha256: evidence.source_sha256 };
          }
        } else issues.push('book_value');
      }
    }
    if (issues.length) summary.rowsToReview++;
    rows.push({
      assetId: asset.id, code: asset.asset_code, name: asset.name,
      location: present(asset.location) ? asset.location : null,
      costCenter: present(asset.cost_center_code) ? asset.cost_center_code : null,
      financeStatus, bookValue, bookValueSource, labelStatus, issues,
    });
  }
  return { summary, financial, labelPreparation, rows };
}

// Stable ordering and exact counts are required; never certify a truncated dataset.
export async function readInventoryPages(makeQuery, pageSize = 500, maxRows = 25000) {
  if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 1000 || !Number.isInteger(maxRows) || maxRows < pageSize) throw new Error('Invalid inventory pagination limits');
  const rows = [];
  let total = null;
  for (let offset = 0; offset < maxRows; offset += pageSize) {
    const { data, error, count } = await makeQuery(offset, Math.min(offset + pageSize - 1, maxRows - 1));
    if (error || !Array.isArray(data) || !Number.isInteger(count) || count < 0) throw new Error('Inventory page unavailable');
    if (total === null) total = count;
    if (total !== count || total > maxRows) throw new Error('Inventory source incomplete or changed while reading');
    if (data.length !== Math.min(pageSize, total - offset)) throw new Error('Inventory page incomplete');
    rows.push(...data);
    if (rows.length === total) return rows;
  }
  throw new Error('Inventory source exceeded read limit');
}
