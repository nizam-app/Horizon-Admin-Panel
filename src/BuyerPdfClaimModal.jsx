import { useRef, useState } from 'react';
import { FileText, Upload, X } from 'lucide-react';
import * as api from './api.js';

const emptyParty = () => ({
  plateNumber: '',
  make: '',
  model: '',
  color: '',
  driverName: '',
  ownerDetails: '',
  address: '',
  mobile: '',
  email: '',
  licenceNumber: '',
  insuranceCompany: '',
  claimNumber: '',
});

const emptyWitness = () => ({ name: '', address: '', mobile: '', email: '' });

const emptyDraft = () => ({
  memberVehicle: {
    memberNumber: '',
    claimType: 'Claim',
    plateNumber: '',
    kilometers: '',
    make: '',
    model: '',
    monthYear: '',
    ownerName: '',
    address: '',
    mobile: '',
    email: '',
  },
  driver: {
    isOwner: '',
    firstName: '',
    lastName: '',
    name: '',
    mobile: '',
    email: '',
    licenceNumber: '',
    expiryDate: '',
    dateOfBirth: '',
    yearOfHold: '',
    streetAddress: '',
    suburb: '',
    state: '',
    postcode: '',
    relationship: '',
    relationshipOther: '',
    policeReported: '',
    policeReportNumber: '',
    atFault: '',
    admittedLiability: '',
    otherDriverAdmittedLiability: '',
    alcoholOrDrug: '',
    breathTest: '',
  },
  incident: {
    date: '',
    time: '',
    streetName: '',
    suburb: '',
    addressDetailOptional: '',
    roadSurface: '',
    numberOfVehicles: '',
    coveredVehicleState: '',
    description: '',
    estimatedSpeed: '',
    estimatedOtherSpeed: '',
    trafficControls: [],
  },
  damage: {
    claimingDamage: '',
    towed: '',
    towCompany: '',
    towLocation: '',
    distanceTowed: '',
    currentVehicleLocation: '',
  },
  otherParties: [],
  witnessDetails: [],
});

const BUYER_VEHICLE_KEYS = [
  'memberNumber',
  'plateNumber',
  'kilometers',
  'make',
  'model',
  'monthYear',
  'ownerName',
  'address',
  'mobile',
  'email',
];
const BUYER_DRIVER_KEYS = [
  'isOwner',
  'firstName',
  'lastName',
  'name',
  'streetAddress',
  'suburb',
  'state',
  'postcode',
  'mobile',
  'email',
  'licenceNumber',
  'expiryDate',
  'dateOfBirth',
  'yearOfHold',
  'relationship',
  'relationshipOther',
];

function hasText(value) {
  return String(value ?? '').trim().length > 0;
}

function mergeDraft(raw) {
  const base = emptyDraft();
  const d = raw && typeof raw === 'object' ? raw : {};
  return {
    memberVehicle: { ...base.memberVehicle, ...(d.memberVehicle || {}) },
    driver: { ...base.driver, ...(d.driver || {}) },
    incident: {
      ...base.incident,
      ...(d.incident || {}),
      trafficControls: Array.isArray(d.incident?.trafficControls) ? d.incident.trafficControls : [],
    },
    damage: { ...base.damage, ...(d.damage || {}) },
    otherParties: Array.isArray(d.otherParties) ? d.otherParties.map((p) => ({ ...emptyParty(), ...p })) : [],
    witnessDetails: Array.isArray(d.witnessDetails) ? d.witnessDetails.map((w) => ({ ...emptyWitness(), ...w })) : [],
  };
}

/** Non-empty existing-buyer identity fields win over the AI read. */
function applyBuyerLock(draft, buyer) {
  if (!buyer) return draft;
  const next = mergeDraft(draft);
  for (const key of BUYER_VEHICLE_KEYS) {
    if (hasText(buyer.memberVehicle?.[key])) next.memberVehicle[key] = buyer.memberVehicle[key];
  }
  for (const key of BUYER_DRIVER_KEYS) {
    const value = buyer.driver?.[key];
    if (typeof value === 'boolean' || hasText(value)) next.driver[key] = value === true ? 'Yes' : value === false ? 'No' : value;
  }
  if (!hasText(next.driver.name)) {
    next.driver.name = [next.driver.firstName, next.driver.lastName].filter(hasText).join(' ');
  }
  return next;
}

function Field({ label, value, onChange, type = 'text', placeholder = '' }) {
  return (
    <label className="block min-w-0">
      <span className="mb-1 block text-2xs font-semibold uppercase tracking-wide text-zinc-500">{label}</span>
      {type === 'textarea' ? (
        <textarea
          value={value}
          onChange={(e) => onChange(e.target.value)}
          rows={3}
          placeholder={placeholder}
          className="w-full rounded-lg border border-zinc-200 bg-white px-2.5 py-2 text-[13px] text-zinc-900 shadow-sm outline-none focus:border-indigo-400 focus:ring-2 focus:ring-indigo-500/20"
        />
      ) : (
        <input
          type={type}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          className="h-9 w-full rounded-lg border border-zinc-200 bg-white px-2.5 text-[13px] text-zinc-900 shadow-sm outline-none focus:border-indigo-400 focus:ring-2 focus:ring-indigo-500/20"
        />
      )}
    </label>
  );
}

function Section({ title, children }) {
  return (
    <section>
      <h3 className="mb-2 text-2xs font-bold uppercase tracking-wider text-zinc-500">{title}</h3>
      <div className="grid gap-3 sm:grid-cols-2">{children}</div>
    </section>
  );
}

/**
 * Admin: optional existing-buyer lookup, upload scanned PDF, review AI fields, then create the claim.
 */
export function BuyerPdfClaimModal({ token, onClose, onCreated }) {
  const fileInputRef = useRef(null);
  const [step, setStep] = useState('upload');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [fileName, setFileName] = useState('');
  const [uploadToken, setUploadToken] = useState('');
  const [warnings, setWarnings] = useState([]);
  const [draft, setDraft] = useState(emptyDraft);
  const [memberQuery, setMemberQuery] = useState('');
  const [buyer, setBuyer] = useState(null);
  const [buyerNote, setBuyerNote] = useState('');

  const setMv = (key, value) =>
    setDraft((d) => ({ ...d, memberVehicle: { ...d.memberVehicle, [key]: value } }));
  const setDr = (key, value) => setDraft((d) => ({ ...d, driver: { ...d.driver, [key]: value } }));
  const setInc = (key, value) => setDraft((d) => ({ ...d, incident: { ...d.incident, [key]: value } }));
  const setDmg = (key, value) => setDraft((d) => ({ ...d, damage: { ...d.damage, [key]: value } }));

  const loadBuyer = async () => {
    if (busy) return;
    setError('');
    setBuyerNote('');
    setBusy(true);
    try {
      const prefill = await api.lookupBuyerByMemberNumber(token, memberQuery);
      if (!prefill) {
        setBuyer(null);
        setBuyerNote('No existing buyer found for that member number.');
        return;
      }
      setBuyer(prefill);
      setMemberQuery(prefill.memberVehicle?.memberNumber || memberQuery.trim());
      setBuyerNote(`${prefill.memberVehicle?.ownerName || 'Existing buyer'} loaded. Their details stay unless you edit them.`);
      setDraft((current) => applyBuyerLock(current, prefill));
    } catch (err) {
      setError(err?.message || 'Could not look up that member number');
    } finally {
      setBusy(false);
    }
  };

  const handleFile = async (file) => {
    if (!file || busy) return;
    setError('');
    setBusy(true);
    setFileName(file.name || 'buyer.pdf');
    try {
      const result = await api.parseBuyerPdf(token, file);
      setUploadToken(result.uploadToken || '');
      setDraft(applyBuyerLock(mergeDraft(result.draft), buyer));
      setWarnings(Array.isArray(result.warnings) ? result.warnings : []);
      setStep('review');
    } catch (err) {
      setError(err?.message || 'Could not process PDF');
      setStep('upload');
    } finally {
      setBusy(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleSubmit = async () => {
    if (busy || !uploadToken) return;
    setError('');
    const plate = String(draft.memberVehicle.plateNumber || '').trim();
    const driverName =
      String(draft.driver.name || '').trim() ||
      [draft.driver.firstName, draft.driver.lastName].map((s) => String(s || '').trim()).filter(Boolean).join(' ');
    const incidentDate = String(draft.incident.date || '').trim();
    if (!plate || !driverName || !incidentDate) {
      setError('Plate number, driver name, and incident date are required.');
      return;
    }
    setBusy(true);
    try {
      const claim = {
        ...draft,
        driver: {
          ...draft.driver,
          name: driverName,
          firstName: draft.driver.firstName || driverName.split(/\s+/)[0] || '',
          lastName: draft.driver.lastName || driverName.split(/\s+/).slice(1).join(' ') || '',
        },
        incident: {
          ...draft.incident,
          trafficControls: Array.isArray(draft.incident.trafficControls)
            ? draft.incident.trafficControls
            : String(draft.incident.trafficControls || '')
                .split(',')
                .map((s) => s.trim())
                .filter(Boolean),
        },
      };
      const result = await api.createClaimFromBuyer(token, { claim, uploadToken });
      onCreated?.(result);
      onClose?.();
    } catch (err) {
      setError(err?.message || 'Could not create claim');
    } finally {
      setBusy(false);
    }
  };

  const trafficText = Array.isArray(draft.incident.trafficControls) ? draft.incident.trafficControls.join(', ') : '';

  return (
    <div className="fixed inset-0 z-[80] flex items-end justify-center bg-zinc-950/50 p-0 sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-labelledby="buyer-pdf-claim-title">
      <button type="button" className="absolute inset-0 cursor-default" aria-label="Close" onClick={() => !busy && onClose?.()} />
      <div className="relative z-10 flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-t-2xl border border-zinc-200 bg-white shadow-2xl sm:rounded-2xl">
        <div className="flex items-center justify-between gap-3 border-b border-zinc-200 px-4 py-3 sm:px-5">
          <div className="min-w-0">
            <h2 id="buyer-pdf-claim-title" className="font-display text-base font-semibold text-zinc-950">
              New claim from buyer PDF
            </h2>
            <p className="text-2xs text-zinc-500">
              {step === 'upload'
                ? 'Load an existing buyer if you have their member number, then upload the claim form'
                : 'Review and correct the fields, then create the claim'}
            </p>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={() => onClose?.()}
            className="flex h-9 w-9 items-center justify-center rounded-lg border border-zinc-200 text-zinc-500 hover:bg-zinc-50 disabled:opacity-50"
            aria-label="Close"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-4 py-4 sm:px-5">
          {error ? (
            <div className="mb-4 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-900">{error}</div>
          ) : null}

          {step === 'upload' ? (
            <div className="space-y-4">
              <div className="rounded-xl border border-zinc-200 bg-zinc-50 px-4 py-4">
                <p className="text-sm font-semibold text-zinc-900">Existing buyer</p>
                <p className="mt-1 text-2xs text-zinc-500">
                  Enter the member number from a previous claim. Vehicle and driver details fill in and are kept ahead of the PDF read.
                </p>
                <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                  <input
                    value={memberQuery}
                    onChange={(e) => setMemberQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        void loadBuyer();
                      }
                    }}
                    placeholder="Member number"
                    className="h-10 flex-1 rounded-lg border border-zinc-200 bg-white px-3 text-sm text-zinc-900 outline-none focus:border-indigo-400 focus:ring-2 focus:ring-indigo-500/20"
                  />
                  <button
                    type="button"
                    disabled={busy || memberQuery.trim().length < 3}
                    onClick={() => void loadBuyer()}
                    className="h-10 rounded-lg border border-indigo-200 bg-white px-3 text-[13px] font-semibold text-indigo-800 hover:bg-indigo-50 disabled:opacity-50"
                  >
                    {busy ? 'Looking up…' : 'Load buyer'}
                  </button>
                </div>
                {buyerNote ? <p className="mt-2 text-2xs text-zinc-700">{buyerNote}</p> : null}
              </div>

              <div className="flex flex-col items-center justify-center gap-4 rounded-xl border border-dashed border-zinc-300 bg-zinc-50/80 px-4 py-10 text-center">
                <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-white shadow-sm ring-1 ring-zinc-200">
                  <Upload className="h-5 w-5 text-indigo-600" />
                </div>
                <div>
                  <p className="text-sm font-medium text-zinc-900">Drop or choose a buyer PDF</p>
                  <p className="mt-1 max-w-sm text-2xs text-zinc-500">
                    The form is read on the server. You will review every field before the claim is created.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex h-10 items-center gap-2 rounded-xl bg-indigo-600 px-4 text-[13px] font-semibold text-white shadow-sm hover:bg-indigo-500 disabled:opacity-60"
                >
                  <FileText className="h-4 w-4" />
                  {busy ? 'Reading claim form…' : 'Choose PDF'}
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="application/pdf,.pdf"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handleFile(f);
                  }}
                />
              </div>
            </div>
          ) : (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center gap-2 rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-2xs text-zinc-600">
                <FileText className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
                <span className="truncate font-medium text-zinc-800">{fileName || 'buyer.pdf'}</span>
                {buyer ? (
                  <span className="rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-emerald-800">
                    Existing buyer
                  </span>
                ) : null}
                <button
                  type="button"
                  disabled={busy}
                  className="ml-auto font-semibold text-indigo-700 hover:underline disabled:opacity-50"
                  onClick={() => {
                    setStep('upload');
                    setUploadToken('');
                    setWarnings([]);
                  }}
                >
                  Replace PDF
                </button>
              </div>

              {warnings.length ? (
                <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-2xs text-amber-950">
                  <p className="font-semibold">Check these fields</p>
                  <ul className="mt-1 list-inside list-disc">
                    {warnings.map((w) => (
                      <li key={w}>{w}</li>
                    ))}
                  </ul>
                </div>
              ) : null}

              <Section title="Member / vehicle">
                <Field label="Plate number *" value={draft.memberVehicle.plateNumber} onChange={(v) => setMv('plateNumber', v.replace(/\s+/g, ''))} />
                <Field label="Member number" value={draft.memberVehicle.memberNumber} onChange={(v) => setMv('memberNumber', v)} />
                <Field label="Claim type" value={draft.memberVehicle.claimType} onChange={(v) => setMv('claimType', v)} />
                <Field label="Odometer (km)" value={draft.memberVehicle.kilometers} onChange={(v) => setMv('kilometers', v)} />
                <Field label="Make" value={draft.memberVehicle.make} onChange={(v) => setMv('make', v)} />
                <Field label="Model" value={draft.memberVehicle.model} onChange={(v) => setMv('model', v)} />
                <Field label="Month / year" value={draft.memberVehicle.monthYear} onChange={(v) => setMv('monthYear', v)} />
                <Field label="Owner name" value={draft.memberVehicle.ownerName} onChange={(v) => setMv('ownerName', v)} />
                <Field label="Mobile" value={draft.memberVehicle.mobile} onChange={(v) => setMv('mobile', v)} />
                <Field label="Email" value={draft.memberVehicle.email} onChange={(v) => setMv('email', v)} type="email" />
                <div className="sm:col-span-2">
                  <Field label="Address" value={draft.memberVehicle.address} onChange={(v) => setMv('address', v)} />
                </div>
              </Section>

              <Section title="Driver">
                <Field label="First name" value={draft.driver.firstName} onChange={(v) => setDr('firstName', v)} />
                <Field label="Last name" value={draft.driver.lastName} onChange={(v) => setDr('lastName', v)} />
                <Field label="Full name *" value={draft.driver.name} onChange={(v) => setDr('name', v)} />
                <Field label="Owner? (Yes/No)" value={draft.driver.isOwner} onChange={(v) => setDr('isOwner', v)} />
                <Field label="Licence number" value={draft.driver.licenceNumber} onChange={(v) => setDr('licenceNumber', v)} />
                <Field label="Licence expiry" value={draft.driver.expiryDate} onChange={(v) => setDr('expiryDate', v)} />
                <Field label="Date of birth" value={draft.driver.dateOfBirth} onChange={(v) => setDr('dateOfBirth', v)} />
                <Field label="Years held" value={draft.driver.yearOfHold} onChange={(v) => setDr('yearOfHold', v)} />
                <Field label="Mobile" value={draft.driver.mobile} onChange={(v) => setDr('mobile', v)} />
                <Field label="Email" value={draft.driver.email} onChange={(v) => setDr('email', v)} type="email" />
                <Field label="Street" value={draft.driver.streetAddress} onChange={(v) => setDr('streetAddress', v)} />
                <Field label="Suburb" value={draft.driver.suburb} onChange={(v) => setDr('suburb', v)} />
                <Field label="State" value={draft.driver.state} onChange={(v) => setDr('state', v)} />
                <Field label="Postcode" value={draft.driver.postcode} onChange={(v) => setDr('postcode', v)} />
                <Field label="Relationship" value={draft.driver.relationship} onChange={(v) => setDr('relationship', v)} />
                <Field label="Police reported (Yes/No)" value={draft.driver.policeReported} onChange={(v) => setDr('policeReported', v)} />
                <Field label="Police report number" value={draft.driver.policeReportNumber} onChange={(v) => setDr('policeReportNumber', v)} />
                <Field label="At fault (Yes/No)" value={draft.driver.atFault} onChange={(v) => setDr('atFault', v)} />
              </Section>

              <Section title="Incident">
                <Field label="Date *" value={draft.incident.date} onChange={(v) => setInc('date', v)} type="date" />
                <Field label="Time" value={draft.incident.time} onChange={(v) => setInc('time', v)} />
                <Field label="Street" value={draft.incident.streetName} onChange={(v) => setInc('streetName', v)} />
                <Field label="Suburb" value={draft.incident.suburb} onChange={(v) => setInc('suburb', v)} />
                <Field label="Road surface" value={draft.incident.roadSurface} onChange={(v) => setInc('roadSurface', v)} />
                <Field label="Number of vehicles" value={draft.incident.numberOfVehicles} onChange={(v) => setInc('numberOfVehicles', v)} />
                <Field label="Your speed" value={draft.incident.estimatedSpeed} onChange={(v) => setInc('estimatedSpeed', v)} />
                <Field label="Other speed" value={draft.incident.estimatedOtherSpeed} onChange={(v) => setInc('estimatedOtherSpeed', v)} />
                <div className="sm:col-span-2">
                  <Field label="Address detail" value={draft.incident.addressDetailOptional} onChange={(v) => setInc('addressDetailOptional', v)} />
                </div>
                <div className="sm:col-span-2">
                  <Field
                    label="Traffic controls"
                    value={trafficText}
                    onChange={(v) =>
                      setInc(
                        'trafficControls',
                        v.split(',').map((s) => s.trim()).filter(Boolean),
                      )
                    }
                    placeholder="Comma-separated"
                  />
                </div>
                <div className="sm:col-span-2">
                  <Field label="Description" value={draft.incident.description} onChange={(v) => setInc('description', v)} type="textarea" />
                </div>
              </Section>

              <Section title="Damage">
                <Field label="Claiming damage (Yes/No)" value={draft.damage.claimingDamage} onChange={(v) => setDmg('claimingDamage', v)} />
                <Field label="Towed (Yes/No)" value={draft.damage.towed} onChange={(v) => setDmg('towed', v)} />
                <Field label="Tow company" value={draft.damage.towCompany} onChange={(v) => setDmg('towCompany', v)} />
                <Field label="Tow location" value={draft.damage.towLocation} onChange={(v) => setDmg('towLocation', v)} />
                <Field label="Distance towed" value={draft.damage.distanceTowed} onChange={(v) => setDmg('distanceTowed', v)} />
                <Field label="Vehicle location now" value={draft.damage.currentVehicleLocation} onChange={(v) => setDmg('currentVehicleLocation', v)} />
              </Section>

              <section>
                <div className="mb-2 flex items-center justify-between">
                  <h3 className="text-2xs font-bold uppercase tracking-wider text-zinc-500">Other parties</h3>
                  <button
                    type="button"
                    className="text-2xs font-semibold text-indigo-700 hover:underline"
                    onClick={() => setDraft((d) => ({ ...d, otherParties: [...d.otherParties, emptyParty()] }))}
                  >
                    Add party
                  </button>
                </div>
                {draft.otherParties.length === 0 ? (
                  <p className="text-2xs text-zinc-500">None read from the form.</p>
                ) : (
                  <div className="space-y-3">
                    {draft.otherParties.map((party, index) => (
                      <div key={`party-${index}`} className="grid gap-3 rounded-xl border border-zinc-200 p-3 sm:grid-cols-2">
                        <Field label="Plate" value={party.plateNumber} onChange={(v) => setDraft((d) => ({ ...d, otherParties: d.otherParties.map((p, i) => (i === index ? { ...p, plateNumber: v.replace(/\s+/g, '') } : p)) }))} />
                        <Field label="Driver" value={party.driverName} onChange={(v) => setDraft((d) => ({ ...d, otherParties: d.otherParties.map((p, i) => (i === index ? { ...p, driverName: v } : p)) }))} />
                        <Field label="Make" value={party.make} onChange={(v) => setDraft((d) => ({ ...d, otherParties: d.otherParties.map((p, i) => (i === index ? { ...p, make: v } : p)) }))} />
                        <Field label="Model" value={party.model} onChange={(v) => setDraft((d) => ({ ...d, otherParties: d.otherParties.map((p, i) => (i === index ? { ...p, model: v } : p)) }))} />
                        <Field label="Mobile" value={party.mobile} onChange={(v) => setDraft((d) => ({ ...d, otherParties: d.otherParties.map((p, i) => (i === index ? { ...p, mobile: v } : p)) }))} />
                        <Field label="Insurer" value={party.insuranceCompany} onChange={(v) => setDraft((d) => ({ ...d, otherParties: d.otherParties.map((p, i) => (i === index ? { ...p, insuranceCompany: v } : p)) }))} />
                      </div>
                    ))}
                  </div>
                )}
              </section>

              <section>
                <div className="mb-2 flex items-center justify-between">
                  <h3 className="text-2xs font-bold uppercase tracking-wider text-zinc-500">Witnesses</h3>
                  <button
                    type="button"
                    className="text-2xs font-semibold text-indigo-700 hover:underline"
                    onClick={() => setDraft((d) => ({ ...d, witnessDetails: [...d.witnessDetails, emptyWitness()] }))}
                  >
                    Add witness
                  </button>
                </div>
                {draft.witnessDetails.length === 0 ? (
                  <p className="text-2xs text-zinc-500">None read from the form.</p>
                ) : (
                  <div className="space-y-3">
                    {draft.witnessDetails.map((witness, index) => (
                      <div key={`witness-${index}`} className="grid gap-3 rounded-xl border border-zinc-200 p-3 sm:grid-cols-2">
                        <Field label="Name" value={witness.name} onChange={(v) => setDraft((d) => ({ ...d, witnessDetails: d.witnessDetails.map((w, i) => (i === index ? { ...w, name: v } : w)) }))} />
                        <Field label="Mobile" value={witness.mobile} onChange={(v) => setDraft((d) => ({ ...d, witnessDetails: d.witnessDetails.map((w, i) => (i === index ? { ...w, mobile: v } : w)) }))} />
                        <div className="sm:col-span-2">
                          <Field label="Address" value={witness.address} onChange={(v) => setDraft((d) => ({ ...d, witnessDetails: d.witnessDetails.map((w, i) => (i === index ? { ...w, address: v } : w)) }))} />
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-zinc-200 bg-zinc-50/80 px-4 py-3 sm:px-5">
          <button
            type="button"
            disabled={busy}
            onClick={() => onClose?.()}
            className="h-9 rounded-xl border border-zinc-200 bg-white px-3 text-[13px] font-semibold text-zinc-700 hover:bg-zinc-50 disabled:opacity-50"
          >
            Cancel
          </button>
          {step === 'review' ? (
            <button
              type="button"
              disabled={busy || !uploadToken}
              onClick={() => void handleSubmit()}
              className="h-9 rounded-xl bg-indigo-600 px-4 text-[13px] font-semibold text-white shadow-sm hover:bg-indigo-500 disabled:opacity-60"
            >
              {busy ? 'Submitting…' : 'Create claim'}
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}
