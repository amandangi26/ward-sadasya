import React, { useEffect, useState } from 'react';
import { supabase, fetchAll, timeAgo, callFn, wardLabel } from './lib.js';

const SCOPE_LABELS = {
  media: 'Photos, videos & voice notes',
  messages: 'In-app messages',
  activity: 'Tasks, shares & activity',
  profile: 'Profile photo & optional info',
};

function parseRequest(reason) {
  const raw = String(reason || '').trim();
  const m = raw.match(/^\[DATA_ONLY:\s*([^\]]+)\]\s*(.*)$/s);
  if (!m) return { isDataOnly: false, scopes: [], note: raw };
  const scopes = m[1].split(',').map((s) => s.trim()).filter(Boolean);
  return { isDataOnly: true, scopes, note: m[2].trim() };
}

// Requests to delete an account or specific user data. They come from the app or /delete-account.
// Google Play needs both account deletion and optional partial data deletion to be honored cleanly.
export default function Deletions() {
  const [rows, setRows] = useState([]);
  const [who, setWho] = useState({});
  const [status, setStatus] = useState('pending');
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(null);
  const load = async () => {
    const list = await fetchAll('deletion_requests', '*', (q) => q.order('created_at', { ascending: false }));
    setRows(list);
    const mobiles = [...new Set(list.map((r) => r.mobile))];
    const info = {};
    for (let i = 0; i < mobiles.length; i += 200) {
      const part = mobiles.slice(i, i + 200);
      const [m, l] = await Promise.all([
        supabase.from('members').select('mobile, name, ward_no, block_no, is_applicant').in('mobile', part),
        supabase.from('leaders').select('mobile, name, role').in('mobile', part),
      ]);
      (m.data || []).forEach((x) => { (info[x.mobile] ||= {}).member = x; });
      (l.data || []).forEach((x) => { (info[x.mobile] ||= {}).leader = x; });
    }
    setWho(info);
  };
  useEffect(() => { load().catch((e) => setMsg({ ok: false, text: e.message })); }, []);

  const remove = async (r) => {
    const w = who[r.mobile] || {};
    const req = parseRequest(r.reason);
    const label = req.isDataOnly
      ? `Delete only the selected data (${req.scopes.map((s) => SCOPE_LABELS[s] || s).join(', ')}) for ${r.name || r.mobile} (${r.mobile})?\n\nTheir login account will stay active. This cannot be undone.`
      : `Delete the account of ${r.name || r.mobile} (${r.mobile}) and everything stored for it?\n\nThis removes the login, points, uploads, messages and files. It cannot be undone.`;
    if (!window.confirm(label)) return;
    setBusy(r.id); setMsg(null);
    const payload = req.isDataOnly
      ? { action: 'delete_data_only', request_id: r.id, scopes: req.scopes }
      : { action: 'delete_account', request_id: r.id };
    const { data, error } = await callFn('admin', payload);
    setBusy(null);
    setMsg(error
      ? { ok: false, text: 'Could not delete: ' + error }
      : req.isDataOnly
        ? { ok: true, text: `Selected data deleted (${(data.scopes || req.scopes).join(', ')}). ${data.files} files removed; login kept active.` }
        : { ok: true, text: `Deleted. ${data.files} files removed${w.leader ? ', leader login removed' : ''}${w.member ? ', ward member login removed' : ''}.` });
    load();
  };
  const reject = async (r) => {
    const { data: u } = await supabase.auth.getUser();
    await supabase.from('deletion_requests').update({ status: 'rejected', processed_at: new Date().toISOString(), processed_by: u?.user?.email || 'admin' }).eq('id', r.id);
    load();
  };
  const list = rows.filter((r) => status === 'all' || r.status === status);
  const n = (s) => rows.filter((r) => r.status === s).length;
  return (
    <section className="card">
      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 12, alignItems: 'center' }}>
        <div>
          <h2>Account &amp; data deletion requests</h2>
          <p className="sub">Sent from the app or from the public page congressdelhinetwork.com/delete-account. A web request is not verified, so call the number first and confirm it is really them before deleting.</p>
        </div>
        <div className="seg">
          {[['pending', `Waiting ${n('pending')}`], ['done', `Deleted ${n('done')}`], ['rejected', `Not deleted ${n('rejected')}`], ['all', 'All']].map(([k, l]) => (
            <button key={k} className={status === k ? 'on' : ''} onClick={() => setStatus(k)}>{l}</button>))}
        </div>
      </div>
      {msg && <div className={'notice' + (msg.ok ? ' ok' : '')} style={{ marginTop: 12 }}>{msg.text}</div>}
      <div className="tbl"><table>
        <thead><tr><th>Who</th><th>In the app as</th><th>Type &amp; source</th><th>Reason / requested data</th><th>When</th><th /></tr></thead>
        <tbody>{list.map((r) => { const w = who[r.mobile] || {}; const req = parseRequest(r.reason); return (
          <tr key={r.id}>
            <td><b>{r.name || '–'}</b><div className="muted" style={{ fontSize: 12.5 }}><a href={`tel:+91${r.mobile}`}>{r.mobile}</a></div></td>
            <td>{w.member && <div>{w.member.is_applicant !== false ? `Ward member · ${wardLabel(w.member.ward_no)}` : ''}{w.member.block_no != null ? ` Block President · ${w.member.block_no}` : ''}</div>}
              {w.leader && <div>Leader · {w.leader.role}</div>}
              {!w.member && !w.leader && <span className="muted">{r.status === 'done' ? 'Removed' : 'This number is not in the app'}</span>}</td>
            <td>
              <div style={{ marginBottom: 4 }}><span className={'tag ' + (req.isDataOnly ? 'live' : 'no')}>{req.isDataOnly ? 'Data only (keep account)' : 'Full account'}</span></div>
              <span className={'tag ' + (r.source === 'web' ? 'no' : 'live')}>{r.source === 'web' ? 'Web page (verify by call)' : 'Inside the app'}</span>
            </td>
            <td style={{ maxWidth: 320 }}>
              {req.isDataOnly && <div style={{ fontSize: 12.5, marginBottom: 4 }}><b>Scopes:</b> {req.scopes.map((s) => SCOPE_LABELS[s] || s).join(', ')}</div>}
              {req.note || <span className="muted">–</span>}
            </td>
            <td className="muted">{timeAgo(r.created_at)}</td>
            <td style={{ whiteSpace: 'nowrap' }}>{r.status === 'pending'
              ? <><button className="btn warn sm" disabled={busy === r.id} onClick={() => remove(r)}>{busy === r.id ? 'Deleting…' : req.isDataOnly ? 'Delete data only' : 'Delete account'}</button>{' '}<button className="btn ghost sm" onClick={() => reject(r)}>Do not delete</button></>
              : <span className={'tag ' + (r.status === 'done' ? 'ok' : 'mute')}>{r.status === 'done' ? 'Deleted' : 'Not deleted'}</span>}</td>
          </tr>); })}</tbody>
      </table></div>
      {!list.length && <p className="muted">Nothing here.</p>}
    </section>
  );
}
