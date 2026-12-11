/** Horizon admin API helpers (pairs with horizon-backend). */

import { apiBase as resolvedApiBase, requireApiBase } from './apiBase.js';
import { downloadBlobResponse } from './hr/downloadCsv.js';

export function apiBase() {
  return resolvedApiBase();
}

/** Open PDF / file links from `/uploads/...` on the API origin. */
export function resolveClaimFileHref(urlOrDataUrl) {
  const u = String(urlOrDataUrl || '');
  if (!u || u.startsWith('data:') || u.startsWith('blob:')) return u || '#';
  if (u.startsWith('http://') || u.startsWith('https://')) return u;
  const base = apiBase();
  if (!base) return '#';
  return `${base}${u.startsWith('/') ? u : `/${u}`}`;
}

export class ApiAuthError extends Error {
  constructor(message = 'Session expired') {
    super(message);
    this.name = 'ApiAuthError';
  }
}

function authHdr(token) {
  return token ? { Authorization: `Bearer ${token}` } : {};
}

async function parseJson(res) {
  return res.json().catch(() => ({}));
}

async function handleResponse(res, data) {
  if (res.status === 401) throw new ApiAuthError(typeof data?.error === 'string' ? data.error : 'Session expired');
  if (!res.ok) throw new Error(typeof data?.error === 'string' ? data.error : `Request failed (${res.status})`);
  return data;
}

export async function loginAdmin(email, password) {
  const res = await fetch(`${requireApiBase()}/v1/admin/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  const data = await parseJson(res);
  return handleResponse(res, data);
}

export async function getStaffMe(token) {
  const res = await fetch(`${requireApiBase()}/v1/admin/me`, {
    headers: { Accept: 'application/json', ...authHdr(token) },
  });
  const data = await parseJson(res);
  await handleResponse(res, data);
  return data.user;
}

export async function updateStaffMe(token, { displayName }) {
  const res = await fetch(`${requireApiBase()}/v1/admin/me`, {
    method: 'PATCH',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', ...authHdr(token) },
    body: JSON.stringify({ displayName }),
  });
  const data = await parseJson(res);
  await handleResponse(res, data);
  return data.user;
}

export async function changeStaffPassword(token, { currentPassword, newPassword }) {
  const res = await fetch(`${requireApiBase()}/v1/admin/me/password`, {
    method: 'PATCH',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', ...authHdr(token) },
    body: JSON.stringify({ currentPassword, newPassword }),
  });
  const data = await parseJson(res);
  await handleResponse(res, data);
  return data;
}

export async function listClaims(token, query = {}) {
  const qp = new URLSearchParams();
  if (query.status && query.status !== 'All') qp.set('status', query.status);
  if (query.q) qp.set('q', String(query.q).trim());
  if (query.paymentStatus) qp.set('paymentStatus', query.paymentStatus);
  if (query.page && query.page > 1) qp.set('page', String(query.page));
  if (query.limit) qp.set('limit', String(query.limit));
  const qs = qp.toString();
  const res = await fetch(`${requireApiBase()}/v1/admin/claims${qs ? `?${qs}` : ''}`, {
    headers: { Accept: 'application/json', ...authHdr(token) },
  });
  const data = await parseJson(res);
  await handleResponse(res, data);
  return {
    claims: (data.claims || []).map(claimFromApi),
    total: data.total ?? data.claims?.length ?? 0,
    page: data.page ?? 1,
    totalPages: data.totalPages ?? 1,
    statusTotals: data.statusTotals ?? {},
    pendingEditClaimCount: data.pendingEditClaimCount ?? 0,
  };
}

export async function getClaim(token, id) {
  const claimKey = String(id ?? '').trim();
  if (!claimKey) throw new Error('Invalid claim id');
  const res = await fetch(`${requireApiBase()}/v1/admin/claims/${encodeURIComponent(claimKey)}`, {
    headers: { Accept: 'application/json', ...authHdr(token) },
  });
  const data = await parseJson(res);
  await handleResponse(res, data);
  return data.claim;
}

/** Download full member-submission PDF (all fields + embedded images). */
export async function downloadClaimExportPdf(token, id, filename = 'claim-export.pdf') {
  const claimId = normalizeClaimId(id);
  if (!claimId) throw new Error('Invalid claim id');
  const res = await fetch(`${requireApiBase()}/v1/admin/claims/${encodeURIComponent(claimId)}/export-pdf`, {
    headers: { Accept: 'application/pdf', ...authHdr(token) },
  });
  if (res.status === 401) throw new ApiAuthError('Session expired');
  if (!res.ok) {
    const data = await parseJson(res);
    throw new Error(typeof data?.error === 'string' ? data.error : `Export failed (${res.status})`);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

/** Admin edit of member-submitted claim data (one section at a time). */
export async function patchMemberSubmission(token, id, section, data) {
  const claimId = normalizeClaimId(id);
  if (!claimId) throw new Error('Invalid claim id');
  const res = await fetch(`${requireApiBase()}/v1/admin/claims/${encodeURIComponent(claimId)}/member-submission`, {
    method: 'PATCH',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      ...authHdr(token),
    },
    body: JSON.stringify({ section, data }),
  });
  const body = await parseJson(res);
  await handleResponse(res, body);
  return body;
}

/** 24-char hex MongoDB ObjectId string for claim routes. */
export function normalizeClaimId(raw) {
  if (raw == null || raw === '') return '';
  if (typeof raw === 'string') {
    const s = raw.trim();
    if (/^[a-f\d]{24}$/i.test(s)) return s;
    return '';
  }
  if (typeof raw === 'object') {
    if (typeof raw.$oid === 'string') return normalizeClaimId(raw.$oid);
    if (typeof raw.toHexString === 'function') {
      const hex = raw.toHexString();
      if (/^[a-f\d]{24}$/i.test(hex)) return hex;
    }
    if (typeof raw.toString === 'function') {
      const s = raw.toString();
      if (/^[a-f\d]{24}$/i.test(s)) return s;
    }
  }
  return '';
}

export function claimFromApi(raw) {
  const { _id: _mongoId, id: _legacyId, ...rest } = raw && typeof raw === 'object' ? raw : {};
  const resolvedId =
    normalizeClaimId(raw?._id) ||
    normalizeClaimId(_mongoId) ||
    normalizeClaimId(raw?.id) ||
    normalizeClaimId(_legacyId);
  return {
    ...rest,
    _id: resolvedId || undefined,
    id: resolvedId,
    data: { ...(raw.data || {}) },
    payload: raw.payload && typeof raw.payload === 'object' ? raw.payload : null,
    caseFiles: Array.isArray(raw.caseFiles) ? raw.caseFiles : [],
    quoteOptions: Array.isArray(raw.quoteOptions) ? raw.quoteOptions : [],
    parts: Array.isArray(raw.parts) ? raw.parts : [],
    adminNote: raw.adminNote ?? '',
    paymentStatus: raw.paymentStatus ?? 'pending',
    quotePrice: raw.quotePrice ?? null,
    insuranceApprovedPrice: raw.insuranceApprovedPrice ?? null,
    updatedAt: raw.updatedAt ?? rest.updatedAt,
    createdAt: raw.createdAt ?? rest.createdAt,
  };
}

/**
 * All admin-editable workspace fields sent to PATCH /v1/admin/claims/:id.
 * (Claim status uses the same endpoint via patchClaimStatus. PDFs use POST/DELETE /files.)
 */
export function mapQuoteOptionsForApi(quoteOptions) {
  return (quoteOptions || []).map((q) => {
    const fileId = q.fileId == null || q.fileId === '' ? null : String(q.fileId).trim();
    return {
      id: String(q.id || '').trim() || `quote-${Date.now()}`,
      supplier: String(q.supplier ?? '').trim(),
      amount: typeof q.amount === 'number' && !Number.isNaN(q.amount) ? q.amount : Number(q.amount) || 0,
      reference: String(q.reference ?? '').trim(),
      notes: String(q.notes ?? '').trim(),
      fileId,
      fileName: String(q.fileName ?? '').trim(),
      fileUrl: String(q.fileUrl ?? '').trim(),
    };
  });
}

function mapPartDateForApi(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? '' : d.toISOString().slice(0, 10);
}

function mapPartInvoicesForApi(part) {
  const rows = Array.isArray(part?.invoices) ? part.invoices : [];
  if (rows.length > 0) {
    return rows.slice(0, 30).map((inv) => {
      const row = inv && typeof inv === 'object' ? inv : {};
      const fileId = row.fileId == null || row.fileId === '' ? null : String(row.fileId).trim();
      return {
        id: String(row.id || '').trim() || `inv-${Date.now()}`,
        invoiceNumber: String(row.invoiceNumber ?? '').trim(),
        fileId,
        fileName: String(row.fileName ?? '').trim(),
        fileUrl: String(row.fileUrl ?? '').trim(),
      };
    });
  }
  if (part?.invoiceFileId || part?.invoiceNumber || part?.invoiceFileName) {
    const fileId = part.invoiceFileId == null || part.invoiceFileId === '' ? null : String(part.invoiceFileId).trim();
    return [
      {
        id: `inv-${Date.now()}`,
        invoiceNumber: String(part.invoiceNumber ?? '').trim(),
        fileId,
        fileName: String(part.invoiceFileName ?? '').trim(),
        fileUrl: String(part.invoiceFileUrl ?? '').trim(),
      },
    ];
  }
  return [];
}

export function mapPartsForApi(parts) {
  return (parts || []).map((p) => {
    const invoices = mapPartInvoicesForApi(p);
    const first = invoices[0];
    const invoiceFileId = first?.fileId ?? null;
    return {
      id: String(p.id || '').trim() || `part-${Date.now()}`,
      company: String(p.company ?? '').trim(),
      partName: String(p.partName ?? '').trim(),
      amount: typeof p.amount === 'number' && !Number.isNaN(p.amount) ? p.amount : Number(p.amount) || 0,
      quotePrice:
        p.quotePrice === '' || p.quotePrice == null
          ? null
          : typeof p.quotePrice === 'number' && !Number.isNaN(p.quotePrice)
            ? p.quotePrice
            : Number(p.quotePrice) || null,
      orderDate: mapPartDateForApi(p.orderDate),
      tentativeReceivedDate: mapPartDateForApi(p.tentativeReceivedDate),
      receivedBy: String(p.receivedBy ?? '').trim(),
      invoices,
      invoiceNumber: first?.invoiceNumber ?? '',
      invoiceFileId,
      invoiceFileName: first?.fileName ?? '',
      invoiceFileUrl: first?.fileUrl ?? '',
      status: String(p.status || 'pending').toLowerCase() === 'completed' ? 'completed' : 'pending',
      notes: String(p.notes ?? '').trim(),
      supplierId: p.supplierId == null || p.supplierId === '' ? null : String(p.supplierId).trim(),
      supplierPartId:
        p.supplierPartId == null || p.supplierPartId === '' ? null : String(p.supplierPartId).trim(),
      listPriceSnapshot:
        p.listPriceSnapshot === '' || p.listPriceSnapshot == null
          ? null
          : typeof p.listPriceSnapshot === 'number' && !Number.isNaN(p.listPriceSnapshot)
            ? p.listPriceSnapshot
            : Number(p.listPriceSnapshot) || null,
    };
  });
}

export function buildAdminPersistBody(claim) {
  return {
    quotePrice: claim.quotePrice ?? null,
    insuranceApprovedPrice: claim.insuranceApprovedPrice ?? null,
    quoteOptions: mapQuoteOptionsForApi(claim.quoteOptions),
    primaryQuoteId: claim.primaryQuoteId ?? null,
    finalQuoteId: claim.finalQuoteId ?? null,
    paymentStatus: claim.paymentStatus ?? 'pending',
    adminNote: claim.adminNote ?? '',
    parts: mapPartsForApi(claim.parts),
  };
}

/** @deprecated Use buildAdminPersistBody */
export const buildWorkspacePatchBody = buildAdminPersistBody;

export async function patchClaimWorkspace(token, id, body) {
  const claimId = normalizeClaimId(id);
  if (!claimId) throw new Error('Invalid claim id');
  const res = await fetch(`${requireApiBase()}/v1/admin/claims/${encodeURIComponent(claimId)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...authHdr(token) },
    body: JSON.stringify(body),
  });
  const data = await parseJson(res);
  await handleResponse(res, data);
  return claimFromApi(data.claim);
}

/** Save full admin workspace for a claim (pricing, quotes, parts, notes, payment). */
export async function persistAdminWorkspace(token, claim) {
  const claimId = normalizeClaimId(claim?.id ?? claim?._id);
  if (!claimId) throw new Error('Invalid claim id');
  return patchClaimWorkspace(token, claimId, buildAdminPersistBody(claim));
}

/** Save admin note only (PATCH /v1/admin/claims/:id). */
export async function persistAdminNote(token, claimId, adminNote) {
  return patchClaimWorkspace(token, claimId, { adminNote: adminNote ?? '' });
}

/** Save supplier part lines only. */
export async function persistParts(token, claimId, parts) {
  return patchClaimWorkspace(token, claimId, { parts: mapPartsForApi(parts) });
}

// ——— Parts registry (cross-claim) ———

async function handlePartsResponse(res, data) {
  if (res.status === 403) {
    throw new Error(typeof data?.error === 'string' ? data.error : 'Parts access required');
  }
  return handleResponse(res, data);
}

export async function listPartsRegistry(token, query = {}) {
  const qp = new URLSearchParams();
  if (query.q) qp.set('q', String(query.q).trim());
  if (query.status) qp.set('status', query.status);
  if (query.supplier) qp.set('supplier', String(query.supplier).trim());
  if (query.hasInvoice !== undefined && query.hasInvoice !== '') qp.set('hasInvoice', String(query.hasInvoice));
  if (query.claimId) qp.set('claimId', String(query.claimId));
  if (query.page) qp.set('page', String(query.page));
  if (query.limit) qp.set('limit', String(query.limit));
  if (query.receivedFrom) qp.set('receivedFrom', String(query.receivedFrom));
  if (query.receivedTo) qp.set('receivedTo', String(query.receivedTo));
  const qs = qp.toString();
  const res = await fetch(`${requireApiBase()}/v1/admin/parts${qs ? `?${qs}` : ''}`, {
    headers: { Accept: 'application/json', ...authHdr(token) },
  });
  const data = await parseJson(res);
  await handlePartsResponse(res, data);
  return {
    parts: data.parts || [],
    total: data.total ?? 0,
    page: data.page ?? 1,
    limit: data.limit ?? 50,
    totalPages: data.totalPages ?? 1,
  };
}

export async function getPartsSummary(token) {
  const res = await fetch(`${requireApiBase()}/v1/admin/parts/summary`, {
    headers: { Accept: 'application/json', ...authHdr(token) },
  });
  const data = await parseJson(res);
  await handlePartsResponse(res, data);
  return data.summary || { total: 0, pending: 0, completed: 0, totalAmount: 0, missingInvoice: 0 };
}

/** Resolve claim by Mongo id, HRZ reference, or member code (Parts add modal). */
export async function lookupClaimForParts(token, key) {
  const qp = new URLSearchParams({ key: String(key ?? '').trim() });
  const res = await fetch(`${requireApiBase()}/v1/admin/parts/claim-lookup?${qp}`, {
    headers: { Accept: 'application/json', ...authHdr(token) },
  });
  const data = await parseJson(res);
  await handlePartsResponse(res, data);
  return data;
}

export async function getPartLine(token, claimId, partId) {
  const res = await fetch(
    `${requireApiBase()}/v1/admin/parts/${encodeURIComponent(claimId)}/${encodeURIComponent(partId)}`,
    { headers: { Accept: 'application/json', ...authHdr(token) } },
  );
  const data = await parseJson(res);
  await handlePartsResponse(res, data);
  return { part: data.part, claim: data.claim ? claimFromApi(data.claim) : null };
}

export async function patchPartLine(token, claimId, partId, body) {
  const res = await fetch(
    `${requireApiBase()}/v1/admin/parts/${encodeURIComponent(claimId)}/${encodeURIComponent(partId)}`,
    {
      method: 'PATCH',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', ...authHdr(token) },
      body: JSON.stringify(body),
    },
  );
  const data = await parseJson(res);
  await handlePartsResponse(res, data);
  return { part: data.part, claim: data.claim ? claimFromApi(data.claim) : null };
}

export async function createPartLine(token, claimId, body) {
  const res = await fetch(`${requireApiBase()}/v1/admin/parts/${encodeURIComponent(claimId)}`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', ...authHdr(token) },
    body: JSON.stringify(body),
  });
  const data = await parseJson(res);
  await handlePartsResponse(res, data);
  return { part: data.part, claim: data.claim ? claimFromApi(data.claim) : null };
}

export async function createCashPartJob(token, { customerName, vehicle, part }) {
  const res = await fetch(`${requireApiBase()}/v1/admin/parts/cash-jobs`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', ...authHdr(token) },
    body: JSON.stringify({ customerName, vehicle, part }),
  });
  const data = await parseJson(res);
  await handlePartsResponse(res, data);
  return data.part;
}

export async function addCashPartLine(token, jobId, part) {
  const res = await fetch(`${requireApiBase()}/v1/admin/parts/cash-jobs/${encodeURIComponent(jobId)}/lines`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', ...authHdr(token) },
    body: JSON.stringify({ part }),
  });
  const data = await parseJson(res);
  await handlePartsResponse(res, data);
  return data.part;
}

export async function getCashPartLine(token, jobId, partId) {
  const res = await fetch(
    `${requireApiBase()}/v1/admin/parts/cash-jobs/${encodeURIComponent(jobId)}/lines/${encodeURIComponent(partId)}`,
    { headers: { Accept: 'application/json', ...authHdr(token) } },
  );
  const data = await parseJson(res);
  await handlePartsResponse(res, data);
  return data.part;
}

export async function patchCashPartLine(token, jobId, partId, body) {
  const res = await fetch(
    `${requireApiBase()}/v1/admin/parts/cash-jobs/${encodeURIComponent(jobId)}/lines/${encodeURIComponent(partId)}`,
    {
      method: 'PATCH',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', ...authHdr(token) },
      body: JSON.stringify(body),
    },
  );
  const data = await parseJson(res);
  await handlePartsResponse(res, data);
  return data.part;
}

export async function deleteCashPartLine(token, jobId, partId) {
  const res = await fetch(
    `${requireApiBase()}/v1/admin/parts/cash-jobs/${encodeURIComponent(jobId)}/lines/${encodeURIComponent(partId)}`,
    { method: 'DELETE', headers: { Accept: 'application/json', ...authHdr(token) } },
  );
  const data = await parseJson(res);
  await handlePartsResponse(res, data);
  return data;
}

export async function uploadCashJobFile(token, jobId, file) {
  const fd = new FormData();
  fd.append('pdf', file, file.name);
  const res = await fetch(`${requireApiBase()}/v1/admin/parts/cash-jobs/${encodeURIComponent(jobId)}/files`, {
    method: 'POST',
    headers: { ...authHdr(token) },
    body: fd,
  });
  const data = await parseJson(res);
  await handlePartsResponse(res, data);
  return data.file;
}

export async function deleteCashJobFile(token, jobId, fileId) {
  const res = await fetch(
    `${requireApiBase()}/v1/admin/parts/cash-jobs/${encodeURIComponent(jobId)}/files/${encodeURIComponent(fileId)}`,
    { method: 'DELETE', headers: { Accept: 'application/json', ...authHdr(token) } },
  );
  const data = await parseJson(res);
  await handlePartsResponse(res, data);
  return data;
}

export async function createQuotePart(token, body) {
  const res = await fetch(`${requireApiBase()}/v1/admin/parts/quotes`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', ...authHdr(token) },
    body: JSON.stringify(body),
  });
  const data = await parseJson(res);
  await handlePartsResponse(res, data);
  return data.part;
}

export async function getQuotePart(token, id) {
  const res = await fetch(`${requireApiBase()}/v1/admin/parts/quotes/${encodeURIComponent(id)}`, {
    headers: { Accept: 'application/json', ...authHdr(token) },
  });
  const data = await parseJson(res);
  await handlePartsResponse(res, data);
  return data.part;
}

export async function patchQuotePart(token, id, body) {
  const res = await fetch(`${requireApiBase()}/v1/admin/parts/quotes/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', ...authHdr(token) },
    body: JSON.stringify(body),
  });
  const data = await parseJson(res);
  await handlePartsResponse(res, data);
  return data.part;
}

export async function uploadQuoteFile(token, id, file) {
  const fd = new FormData();
  fd.append('pdf', file, file.name);
  const res = await fetch(`${requireApiBase()}/v1/admin/parts/quotes/${encodeURIComponent(id)}/file`, {
    method: 'POST',
    headers: { ...authHdr(token) },
    body: fd,
  });
  const data = await parseJson(res);
  await handlePartsResponse(res, data);
  return data.part;
}

export async function deleteQuotePart(token, id) {
  const res = await fetch(`${requireApiBase()}/v1/admin/parts/quotes/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: { Accept: 'application/json', ...authHdr(token) },
  });
  const data = await parseJson(res);
  await handlePartsResponse(res, data);
  return data;
}

export async function deletePartLine(token, claimId, partId) {
  const res = await fetch(
    `${requireApiBase()}/v1/admin/parts/${encodeURIComponent(claimId)}/${encodeURIComponent(partId)}`,
    { method: 'DELETE', headers: { Accept: 'application/json', ...authHdr(token) } },
  );
  const data = await parseJson(res);
  await handlePartsResponse(res, data);
  return data.claim ? claimFromApi(data.claim) : null;
}

export async function listSupplierNameSuggestions(token, query = {}) {
  const qp = new URLSearchParams();
  if (query.q) qp.set('q', String(query.q).trim());
  if (query.limit) qp.set('limit', String(query.limit));
  const qs = qp.toString();
  const res = await fetch(
    `${requireApiBase()}/v1/admin/parts/suggestions/suppliers${qs ? `?${qs}` : ''}`,
    { headers: { Accept: 'application/json', ...authHdr(token) } },
  );
  const data = await parseJson(res);
  await handlePartsResponse(res, data);
  return { suppliers: data.suppliers || [] };
}

export async function listPartSuggestionsForSupplier(token, query = {}) {
  const qp = new URLSearchParams();
  if (query.supplier) qp.set('supplier', String(query.supplier).trim());
  if (query.limit) qp.set('limit', String(query.limit));
  const qs = qp.toString();
  const res = await fetch(
    `${requireApiBase()}/v1/admin/parts/suggestions/parts${qs ? `?${qs}` : ''}`,
    { headers: { Accept: 'application/json', ...authHdr(token) } },
  );
  const data = await parseJson(res);
  await handlePartsResponse(res, data);
  return { parts: data.parts || [] };
}

/** Save repair quote lines and optional primary/final selection. */
export async function persistQuoteWorkspace(token, claimId, { quoteOptions, primaryQuoteId, finalQuoteId }) {
  const body = {};
  if (quoteOptions !== undefined) body.quoteOptions = mapQuoteOptionsForApi(quoteOptions);
  if (primaryQuoteId !== undefined) body.primaryQuoteId = primaryQuoteId || null;
  if (finalQuoteId !== undefined) body.finalQuoteId = finalQuoteId || null;
  return patchClaimWorkspace(token, claimId, body);
}

/** Save payment status only. */
export async function persistPaymentStatus(token, claimId, paymentStatus) {
  return patchClaimWorkspace(token, claimId, { paymentStatus: paymentStatus ?? 'pending' });
}

/** Save one or both price fields (PATCH /v1/admin/claims/:id). Only keys present on `prices` are sent. */
export async function persistClaimPrices(token, claimId, prices) {
  const body = {};
  if (Object.prototype.hasOwnProperty.call(prices, 'quotePrice')) {
    body.quotePrice = prices.quotePrice ?? null;
  }
  if (Object.prototype.hasOwnProperty.call(prices, 'insuranceApprovedPrice')) {
    body.insuranceApprovedPrice = prices.insuranceApprovedPrice ?? null;
  }
  if (Object.keys(body).length === 0) throw new Error('No price fields to save');
  return patchClaimWorkspace(token, claimId, body);
}

export async function patchClaimStatus(token, id, status) {
  return patchClaimWorkspace(token, id, { status });
}

export async function uploadClaimPdf(token, claimId, file, { kind } = {}) {
  const id = normalizeClaimId(claimId);
  if (!id) throw new Error('Invalid claim id');
  const fd = new FormData();
  fd.append('pdf', file, file.name);
  const url = new URL(`${requireApiBase()}/v1/admin/claims/${encodeURIComponent(id)}/files`);
  if (kind) url.searchParams.set('kind', kind);
  const res = await fetch(url.toString(), {
    method: 'POST',
    headers: { ...authHdr(token) },
    body: fd,
  });
  const data = await parseJson(res);
  await handleResponse(res, data);
  return Array.isArray(data.caseFiles) ? data.caseFiles : [];
}

export async function deleteClaimPdf(token, claimId, fileId) {
  const id = normalizeClaimId(claimId);
  if (!id) throw new Error('Invalid claim id');
  const res = await fetch(
    `${requireApiBase()}/v1/admin/claims/${encodeURIComponent(id)}/files/${encodeURIComponent(fileId)}`,
    {
      method: 'DELETE',
      headers: { Accept: 'application/json', ...authHdr(token) },
    }
  );
  const data = await parseJson(res);
  await handleResponse(res, data);
  return Array.isArray(data.caseFiles) ? data.caseFiles : [];
}

/** Permanently delete a claim and all server-side files (admin only). */
export async function deleteClaim(token, id) {
  const claimId = normalizeClaimId(id);
  if (!claimId) throw new Error('Invalid claim id');
  const res = await fetch(`${requireApiBase()}/v1/admin/claims/${encodeURIComponent(claimId)}`, {
    method: 'DELETE',
    headers: { Accept: 'application/json', ...authHdr(token) },
  });
  const data = await parseJson(res);
  await handleResponse(res, data);
  return data;
}

/** AI-read a scanned buyer PDF — returns draft fields + uploadToken (does not create a claim). */
export async function parseBuyerPdf(token, file) {
  const fd = new FormData();
  fd.append('pdf', file, file.name || 'buyer.pdf');
  const res = await fetch(`${requireApiBase()}/v1/admin/claims/from-buyer-pdf`, {
    method: 'POST',
    headers: { ...authHdr(token) },
    body: fd,
  });
  const data = await parseJson(res);
  await handleResponse(res, data);
  return data;
}

/**
 * Create a claim from a reviewed AI draft + prior uploadToken.
 * Body: { claim: draft sections, uploadToken }
 */
export async function createClaimFromBuyer(token, { claim, uploadToken }) {
  const res = await fetch(`${requireApiBase()}/v1/admin/claims`, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      ...authHdr(token),
    },
    body: JSON.stringify({ claim, uploadToken }),
  });
  const data = await parseJson(res);
  await handleResponse(res, data);
  return data;
}

/** Exact member-number lookup. Returns null when no previous buyer exists. */
export async function lookupBuyerByMemberNumber(token, memberNumber) {
  const value = String(memberNumber || '').trim();
  if (value.length < 3) throw new Error('Enter at least 3 characters of the member number');
  const res = await fetch(
    `${requireApiBase()}/v1/admin/claims/buyers/by-member-number?memberNumber=${encodeURIComponent(value)}`,
    {
    headers: { Accept: 'application/json', ...authHdr(token) },
  });
  const data = await parseJson(res);
  if (res.status === 404) return null;
  await handleResponse(res, data);
  return data.prefill || null;
}

/** Save a missing checklist file immediately (licence, photos, signature, and similar). */
export async function uploadClaimEvidence(token, claimId, kind, file) {
  const id = normalizeClaimId(claimId);
  if (!id) throw new Error('Invalid claim id');
  const fd = new FormData();
  fd.append('kind', kind);
  fd.append('file', file, file.name);
  const res = await fetch(`${requireApiBase()}/v1/admin/claims/${encodeURIComponent(id)}/evidence`, {
    method: 'POST',
    headers: { ...authHdr(token) },
    body: fd,
  });
  const data = await parseJson(res);
  await handleResponse(res, data);
  return data.claim;
}

export async function listClaimEditRequests(token, claimId) {
  const id = normalizeClaimId(claimId);
  if (!id) throw new Error('Invalid claim id');
  const res = await fetch(
    `${requireApiBase()}/v1/admin/claims/${encodeURIComponent(id)}/edit-requests?status=pending`,
    { headers: { Accept: 'application/json', ...authHdr(token) } },
  );
  const data = await parseJson(res);
  await handleResponse(res, data);
  return Array.isArray(data.requests) ? data.requests : [];
}

export async function approveClaimEdit(token, claimId, requestId) {
  const id = normalizeClaimId(claimId);
  if (!id) throw new Error('Invalid claim id');
  const res = await fetch(
    `${requireApiBase()}/v1/admin/claims/${encodeURIComponent(id)}/edit-requests/${encodeURIComponent(requestId)}/approve`,
    { method: 'POST', headers: { Accept: 'application/json', ...authHdr(token) } },
  );
  const data = await parseJson(res);
  await handleResponse(res, data);
  return data;
}

export async function rejectClaimEdit(token, claimId, requestId, note = '') {
  const id = normalizeClaimId(claimId);
  if (!id) throw new Error('Invalid claim id');
  const res = await fetch(
    `${requireApiBase()}/v1/admin/claims/${encodeURIComponent(id)}/edit-requests/${encodeURIComponent(requestId)}/reject`,
    {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', ...authHdr(token) },
      body: JSON.stringify({ note: String(note || '').slice(0, 500) }),
    },
  );
  const data = await parseJson(res);
  await handleResponse(res, data);
  return data;
}

// ——— Attendance (+ employee list for attendance forms) ———

async function handleHrResponse(res, data) {
  if (res.status === 403) {
    throw new Error(typeof data?.error === 'string' ? data.error : 'Attendance access required');
  }
  return handleResponse(res, data);
}

export async function listEmployees(token, query = {}) {
  const qp = new URLSearchParams();
  if (query.status) qp.set('status', query.status);
  if (query.q) qp.set('q', String(query.q).trim());
  const qs = qp.toString();
  const res = await fetch(`${requireApiBase()}/v1/admin/employees${qs ? `?${qs}` : ''}`, {
    headers: { Accept: 'application/json', ...authHdr(token) },
  });
  const data = await parseJson(res);
  await handleHrResponse(res, data);
  return { employees: data.employees || [], total: data.total ?? 0 };
}

export async function createEmployee(token, body) {
  const res = await fetch(`${requireApiBase()}/v1/admin/employees`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', ...authHdr(token) },
    body: JSON.stringify(body),
  });
  const data = await parseJson(res);
  await handleHrResponse(res, data);
  return data.employee;
}

export async function getEmployee(token, id) {
  const res = await fetch(`${requireApiBase()}/v1/admin/employees/${encodeURIComponent(id)}`, {
    headers: { Accept: 'application/json', ...authHdr(token) },
  });
  const data = await parseJson(res);
  await handleHrResponse(res, data);
  return data.employee;
}

export async function updateEmployee(token, id, body) {
  const res = await fetch(`${requireApiBase()}/v1/admin/employees/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', ...authHdr(token) },
    body: JSON.stringify(body),
  });
  const data = await parseJson(res);
  await handleHrResponse(res, data);
  return data.employee;
}

export async function deactivateEmployee(token, id) {
  const res = await fetch(`${requireApiBase()}/v1/admin/employees/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: { Accept: 'application/json', ...authHdr(token) },
  });
  const data = await parseJson(res);
  await handleHrResponse(res, data);
  return data.employee;
}

export async function listSalaries(token, query = {}) {
  const qp = new URLSearchParams();
  if (query.employeeId) qp.set('employeeId', query.employeeId);
  if (query.weekStart) qp.set('weekStart', query.weekStart);
  if (query.from) qp.set('from', query.from);
  if (query.to) qp.set('to', query.to);
  if (query.year) qp.set('year', String(query.year));
  const qs = qp.toString();
  const res = await fetch(`${requireApiBase()}/v1/admin/salaries${qs ? `?${qs}` : ''}`, {
    headers: { Accept: 'application/json', ...authHdr(token) },
  });
  const data = await parseJson(res);
  await handleHrResponse(res, data);
  return { salaries: data.salaries || [], total: data.total ?? 0 };
}

export async function createSalary(token, body) {
  const res = await fetch(`${requireApiBase()}/v1/admin/salaries`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', ...authHdr(token) },
    body: JSON.stringify(body),
  });
  const data = await parseJson(res);
  await handleHrResponse(res, data);
  return data.salary;
}

export async function deleteSalary(token, id) {
  const res = await fetch(`${requireApiBase()}/v1/admin/salaries/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: { Accept: 'application/json', ...authHdr(token) },
  });
  if (res.status === 204) return;
  const data = await parseJson(res);
  await handleHrResponse(res, data);
}

export async function fetchPayrollSummary(token, query = {}) {
  const qp = new URLSearchParams();
  if (query.from) qp.set('from', query.from);
  if (query.to) qp.set('to', query.to);
  if (query.employeeId) qp.set('employeeId', query.employeeId);
  const qs = qp.toString();
  const res = await fetch(`${requireApiBase()}/v1/admin/payroll/summary${qs ? `?${qs}` : ''}`, {
    headers: { Accept: 'application/json', ...authHdr(token) },
  });
  const data = await parseJson(res);
  await handleHrResponse(res, data);
  return {
    summary: data.summary || [],
    totals: data.totals || {},
    byWeek: data.byWeek || [],
  };
}

async function downloadHrStatement(token, path, query, fallbackFilename) {
  const qp = new URLSearchParams({ format: 'csv' });
  if (query.from) qp.set('from', query.from);
  if (query.to) qp.set('to', query.to);
  if (query.employeeId) qp.set('employeeId', query.employeeId);
  if (query.q) qp.set('q', query.q);
  const res = await fetch(`${requireApiBase()}/v1/admin/${path}?${qp}`, {
    headers: { Accept: 'text/csv', ...authHdr(token) },
  });
  if (!res.ok) {
    const data = await parseJson(res);
    await handleHrResponse(res, data);
  }
  await downloadBlobResponse(res, fallbackFilename);
}

export async function downloadAttendanceStatement(token, query = {}) {
  return downloadHrStatement(token, 'statements/attendance', query, 'attendance-statement.csv');
}

export async function downloadPayrollStatement(token, query = {}) {
  return downloadHrStatement(token, 'statements/payroll', query, 'payroll-statement.csv');
}

export async function listAttendance(token, query = {}) {
  const qp = new URLSearchParams();
  if (query.employeeId) qp.set('employeeId', query.employeeId);
  if (query.q) qp.set('q', String(query.q).trim());
  if (query.from) qp.set('from', query.from);
  if (query.to) qp.set('to', query.to);
  const qs = qp.toString();
  const res = await fetch(`${requireApiBase()}/v1/admin/attendance${qs ? `?${qs}` : ''}`, {
    headers: { Accept: 'application/json', ...authHdr(token) },
  });
  const data = await parseJson(res);
  await handleHrResponse(res, data);
  return { attendance: data.attendance || [], total: data.total ?? 0 };
}

export async function createAttendance(token, body) {
  const res = await fetch(`${requireApiBase()}/v1/admin/attendance`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', ...authHdr(token) },
    body: JSON.stringify(body),
  });
  const data = await parseJson(res);
  await handleHrResponse(res, data);
  return data.attendance;
}

export async function updateAttendance(token, id, body) {
  const res = await fetch(`${requireApiBase()}/v1/admin/attendance/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', ...authHdr(token) },
    body: JSON.stringify(body),
  });
  const data = await parseJson(res);
  await handleHrResponse(res, data);
  return data.attendance;
}

export async function deleteAttendance(token, id) {
  const res = await fetch(`${requireApiBase()}/v1/admin/attendance/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: { Accept: 'application/json', ...authHdr(token) },
  });
  if (res.status === 204) return;
  const data = await parseJson(res);
  await handleHrResponse(res, data);
}
